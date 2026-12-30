import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runTests } from './run-tests.js';
import { checkChangedLines, checkContracts, checkNewTests } from './checks.js';

const VERIFY = join(import.meta.dirname, 'verify.js');

// 작은 예제: 값을 0 이상으로 막고(half), 그 절반을 돌려준다.
const SRC = `export function half(v: number) {
  v = Math.max(0, v);
  return v / 2;
}
`;
const testFile = (...bodies) => `import test from 'node:test';
import assert from 'node:assert/strict';
import { half } from '../src/half.ts';
${bodies.join('\n')}
`;
const HALVES = `test('halves', () => assert.equal(half(4), 2));`;
const CLAMPS = `test('clamps', () => assert.equal(half(-4), 0));`;
const CLAMP_CONTRACT = {
  id: 'K1', rule: '음수는 0이 된다', file: 'src/half.ts', find: 'v = Math.max(0, v);', replace: '',
};

/** 커밋마다 파일 묶음 하나를 담은 임시 저장소를 만든다. 테스트가 끝나면 지운다. */
function makeRepo(t, ...commits) {
  const repo = mkdtempSync(join(tmpdir(), 'verify-test-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args]);
  git('init', '-q');
  for (const files of commits) {
    for (const [path, text] of Object.entries({ 'package.json': '{"type":"module"}', ...files })) {
      mkdirSync(dirname(join(repo, path)), { recursive: true });
      writeFileSync(join(repo, path), text);
    }
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', 'step');
  }
  return repo;
}

function runVerify(repo, contracts) {
  const list = join(repo, 'contracts.json');
  writeFileSync(list, JSON.stringify(contracts));
  const env = { ...process.env, GITHUB_STEP_SUMMARY: '' };
  return spawnSync('node', [VERIFY, 'HEAD~1', 'HEAD', list], { cwd: repo, encoding: 'utf8', env });
}

test('runTests separates passes, value mismatches and other errors', async t => {
  const repo = makeRepo(t, {
    'src/half.ts': SRC,
    'test/half.test.js': testFile(HALVES,
      `test('wrong value', () => assert.equal(half(4), 3));`,
      `test('crash', () => half.missing.call());`),
  });
  const { results } = await runTests(repo);
  assert.deepEqual(Object.fromEntries(results), { halves: 'pass', 'wrong value': 'assertion', crash: 'error' });
});

test('runTests reports a file that cannot load as an error, not a value mismatch', async t => {
  const repo = makeRepo(t, { 'test/half.test.js': testFile(HALVES) });
  const run = await runTests(repo);
  assert.equal(run.ok, false);
  assert.deepEqual([...run.results.values()], ['error']);
});

test('runTests keeps the failure when two tests share a name', async t => {
  const repo = makeRepo(t, {
    'src/half.ts': SRC,
    'test/half.test.js': testFile(`test('same', () => assert.equal(half(4), 3));`, `test('same', () => {});`),
  });
  assert.equal((await runTests(repo)).results.get('same'), 'assertion');
});

test('a contract is caught only when some test sees a wrong value', async t => {
  const check = async (tests, contract) => {
    const repo = makeRepo(t, { 'src/half.ts': SRC, 'test/half.test.js': testFile(...tests) });
    const [result] = await checkContracts(repo, 'HEAD', [contract]);
    return result.status;
  };
  assert.equal(await check([HALVES, CLAMPS], CLAMP_CONTRACT), 'caught');
  assert.equal(await check([HALVES], CLAMP_CONTRACT), 'missed');
  assert.equal(await check([HALVES, CLAMPS], { ...CLAMP_CONTRACT, replace: 'nope();' }), 'missed');
  assert.equal(await check([HALVES, CLAMPS], { ...CLAMP_CONTRACT, find: 'not in the file' }), 'outdated');
});

test('checkChangedLines deletes only changed code lines and lists the unnoticed ones', async t => {
  const before = SRC.replace('  v = Math.max(0, v);\n', '');
  const after = SRC.replace('  v =', '  // 음수를 막는다\n  v =').replace('export', 'type Unused = number;\nexport');
  const repo = makeRepo(t,
    { 'src/half.ts': before, 'test/half.test.js': testFile(HALVES) },
    { 'src/half.ts': after });
  const lines = await checkChangedLines(repo, 'HEAD~1', 'HEAD');
  assert.deepEqual(lines.map(({ file, line, status }) => ({ file, line, status })),
    [{ file: 'src/half.ts', line: 4, status: 'missed' }]);
});

test('checkNewTests replays new tests on the old source', async t => {
  const buggy = SRC.replace('v / 2', 'v / 3');
  const repo = makeRepo(t,
    { 'src/half.ts': buggy, 'test/half.test.js': testFile(CLAMPS) },
    { 'src/half.ts': SRC, 'test/half.test.js': testFile(CLAMPS, HALVES, `test('zero', () => assert.equal(half(0), 0));`) });
  const found = await checkNewTests(repo, 'HEAD~1', 'HEAD', new Set());
  assert.deepEqual(found, [{ name: 'halves', status: 'red' }, { name: 'zero', status: 'unproven' }]);
});

test('checkNewTests accepts a test that failed on broken code, and never counts a missing file as red', async t => {
  const repo = makeRepo(t, {}, { 'src/half.ts': SRC, 'test/half.test.js': testFile(HALVES, CLAMPS) });
  const found = await checkNewTests(repo, 'HEAD~1', 'HEAD', new Set(['clamps']));
  assert.deepEqual(found, [{ name: 'halves', status: 'unproven' }, { name: 'clamps', status: 'broken-code' }]);
});

test('verify fails when a contract is missed or outdated', t => {
  const repo = makeRepo(t, {}, { 'src/half.ts': SRC, 'test/half.test.js': testFile(HALVES) });
  const missed = runVerify(repo, [CLAMP_CONTRACT]);
  assert.equal(missed.status, 1);
  assert.match(missed.stdout, /K1/);
  assert.equal(runVerify(repo, [{ ...CLAMP_CONTRACT, find: 'gone' }]).status, 1);
});

test('verify only warns about unnoticed lines and unproven tests', t => {
  const repo = makeRepo(t, {}, { 'src/half.ts': SRC, 'test/half.test.js': testFile(HALVES) });
  const run = runVerify(repo, []);
  assert.equal(run.status, 0);
  assert.match(run.stdout, /src\/half\.ts:2/);
});

test('verify fails when the unbroken code already fails its tests', t => {
  const repo = makeRepo(t, {}, { 'src/half.ts': SRC, 'test/half.test.js': testFile(`test('bad', () => assert.equal(half(4), 9));`) });
  assert.equal(runVerify(repo, [CLAMP_CONTRACT]).status, 1);
});
