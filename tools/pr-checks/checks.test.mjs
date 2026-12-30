import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { runChecks } from './checks.mjs';
import { toAnnotations, toMarkdown } from './report.mjs';

const CLAMP = 'export const clamp = (v: number) => {\n  if (v > 1) return 1;\n  return v;\n};\n';
const clampTest = (name, body) =>
  `test('${name}', () => { ${body} });\n`;
const HEAD = `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { clamp } from '../src/a.ts';\n`;
const LIMIT_TEST = clampTest('limit', 'assert.equal(clamp(2), 1);');
const SAME_TEST = clampTest('same', 'assert.equal(clamp(0.5), 0.5);');
const LIMIT = { id: 'limit', promise: '1을 넘지 않는다', file: 'src/a.ts', find: '  if (v > 1) return 1;\n', replace: '' };

/** 이전 커밋과 지금 파일로 작은 저장소를 만들고 검사를 돌린다. */
function repo(t, before, after) {
  const root = mkdtempSync(join(tmpdir(), 'pr-checks-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root });
  const write = files => {
    for (const [path, text] of Object.entries({ 'package.json': '{"type":"module"}', ...files })) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text);
    }
  };
  git('init', '-q');
  write(before);
  git('add', '-A');
  git('commit', '-qm', 'before');
  write(after);
  git('add', '-A');
  git('commit', '-qm', 'after', '--allow-empty');
  return root;
}
const check = (root, options = {}) => runChecks({ root, base: 'HEAD~1', contracts: [], ...options });
const statuses = items => items.map(({ name, id, line, status }) => [name ?? id ?? line, status]);

test('지키던 약속을 테스트가 잡으면 막지 않는다', async t => {
  const files = { 'src/a.ts': CLAMP, 'test/a.test.js': HEAD + LIMIT_TEST };
  const result = await check(repo(t, files, {}), { contracts: [LIMIT] });
  assert.deepEqual(statuses(result.contracts), [['limit', 'caught']]);
  assert.deepEqual(result.contracts[0].failedTests, ['limit']);
  assert.equal(result.blocked, false);
});

test('약속을 지키던 테스트가 사라지면 막는다', async t => {
  const root = repo(t,
    { 'src/a.ts': CLAMP, 'test/a.test.js': HEAD + LIMIT_TEST + SAME_TEST },
    { 'test/a.test.js': HEAD + SAME_TEST });
  const result = await check(root, { contracts: [LIMIT] });
  assert.deepEqual(statuses(result.contracts), [['limit', 'survived']]);
  assert.equal(result.blocked, true);
});

test('약속이 가리키는 코드가 없거나 여러 곳이면 확인하지 못한 것으로 보고 막는다', async t => {
  const root = repo(t, { 'src/a.ts': CLAMP, 'test/a.test.js': HEAD + LIMIT_TEST }, {});
  const result = await check(root, { contracts: [
    { ...LIMIT, id: 'gone', find: 'if (v > 9)' },
    { ...LIMIT, id: 'twice', find: 'return' },
    { ...LIMIT, id: 'no-file', file: 'src/b.ts' },
  ] });
  assert.deepEqual(statuses(result.contracts), [['gone', 'stale'], ['twice', 'stale'], ['no-file', 'stale']]);
  assert.equal(result.blocked, true);
});

test('값 비교가 아닌 오류나 멈춤은 약속을 지킨 증거로 치지 않는다', async t => {
  const root = repo(t, { 'src/a.ts': CLAMP, 'test/a.test.js': HEAD + LIMIT_TEST }, {});
  const result = await check(root, { timeoutMs: 3000, contracts: [
    { ...LIMIT, id: 'crash', replace: '  missing();\n' },
    { ...LIMIT, id: 'syntax', replace: '  if (\n' },
    { ...LIMIT, id: 'hang', replace: '  while (true);\n' },
  ] });
  assert.deepEqual(statuses(result.contracts), [['crash', 'error'], ['syntax', 'error'], ['hang', 'timeout']]);
  assert.equal(result.blocked, true);
});

test('원래 코드에서 테스트가 실패하거나 하나도 없으면 막는다', async t => {
  const failing = repo(t, { 'src/a.ts': CLAMP, 'test/a.test.js': HEAD + LIMIT_TEST },
    { 'test/a.test.js': HEAD + clampTest('wrong', 'assert.equal(clamp(2), 5);') });
  const red = await check(failing);
  assert.equal(red.blocked, true);
  assert.deepEqual(red.baseline, ['wrong']);
  assert.equal((await check(repo(t, { 'src/a.ts': CLAMP }, {}))).blocked, true);
});

test('이전 src에서 새 테스트의 진짜 Red와 가짜 Red를 가른다', async t => {
  const old = 'export const clamp = (v: number) => v;\n';
  const root = repo(t, { 'src/a.ts': old, 'test/a.test.js': HEAD + SAME_TEST }, {
    'src/a.ts': CLAMP + 'export const added = 1;\n',
    'test/a.test.js': HEAD + SAME_TEST + LIMIT_TEST
      + clampTest('crash', "if (clamp(2) !== 1) throw Object.assign(new TypeError('x'), { code: 'ERR_X' });")
      + clampTest('idle', 'assert.ok(true);'),
    'test/b.test.js': `import test from 'node:test';\nimport { added } from '../src/a.ts';\ntest('import', () => {});\n`,
  });
  const result = await check(root);
  assert.deepEqual(statuses(result.newTests).sort(),
    [['crash', 'fake-red'], ['idle', 'never-failed'], ['import', 'fake-red'], ['limit', 'red']]);
  assert.equal(result.blocked, false);
});

test('이미 있던 동작의 새 테스트는 망가뜨린 코드에서 실패하면 인정한다', async t => {
  const root = repo(t, { 'src/a.ts': CLAMP, 'test/a.test.js': HEAD + SAME_TEST },
    { 'test/a.test.js': HEAD + SAME_TEST + LIMIT_TEST });
  const result = await check(root, { contracts: [LIMIT] });
  assert.deepEqual(statuses(result.newTests), [['limit', 'guards']]);
});

test('바뀐 줄을 하나씩 지우고, 살아남은 줄은 막지 않고 알린다', async t => {
  const root = repo(t, { 'src/a.ts': 'export const clamp = (v: number) => {\n  return v;\n};\n', 'test/a.test.js': HEAD + SAME_TEST }, {
    'src/a.ts': 'export const clamp = (v: number) => {\n  // 설명\n\n  if (v > 1) return 1;\n  if (v < 0) return 0;\n  return v;\n};\ninterface Unused { a: number }\nexport type T = number; // 설명\n',
    'test/a.test.js': HEAD + SAME_TEST + LIMIT_TEST,
  });
  const result = await check(root);
  assert.deepEqual(statuses(result.lines), [[4, 'caught'], [5, 'survived']]);
  assert.equal(result.lines[1].file, 'src/a.ts');
  assert.equal(result.blocked, false);
});

test('시간이 모자라 지워 보지 못한 줄은 확인 안 함으로 남긴다', async t => {
  const root = repo(t, { 'src/a.ts': 'export const clamp = (v: number) => {\n  return v;\n};\n', 'test/a.test.js': HEAD + SAME_TEST },
    { 'src/a.ts': CLAMP });
  const result = await check(root, { lineBudgetMs: 0 });
  assert.deepEqual(statuses(result.lines), [[2, 'unchecked']]);
  assert.match(toMarkdown(result), /src\/a\.ts:2.*확인 안 함/);
});

test('한 줄만 지우면 문법이 깨지는 줄은 시험하지 못했다고 센다', async t => {
  const root = repo(t, { 'src/b.ts': 'export {};\n', 'test/a.test.js': HEAD.replace(/import \{ clamp.*\n/, '') + clampTest('any', 'assert.ok(true);') },
    { 'src/a.ts': CLAMP });
  const result = await check(root);
  assert.deepEqual(result.unparsable.map(({ line }) => line), [1, 4]);
  assert.match(toMarkdown(result), /시험하지 못한 줄 2개/);
});

test('계약 실패만 오류로, 나머지 의심은 경고로 띄운다', () => {
  const annotations = toAnnotations({
    baseline: [],
    contracts: [{ promise: '약속', file: 'src/a.ts', status: 'survived' }, { promise: '지킴', file: 'src/a.ts', status: 'caught' }],
    newTests: [{ name: '100%\n새', status: 'never-failed' }, { name: '진짜', status: 'red' }],
    lines: [{ file: 'src/a.ts', line: 3, status: 'survived' }, { file: 'src/a.ts', line: 4, status: 'caught' }],
  });
  assert.deepEqual(annotations.map(text => text.split('::')[1]), ['error file=src/a.ts', 'warning', 'warning file=src/a.ts,line=3']);
  assert.match(annotations[1], /100%25%0A새/);
});

test('명령은 막을 때 1로 끝나고 이유를 출력한다', t => {
  const root = repo(t, { 'src/a.ts': CLAMP, 'test/a.test.js': HEAD + LIMIT_TEST }, { 'test/a.test.js': HEAD + SAME_TEST });
  writeFileSync(join(root, 'contracts.mjs'), `export default ${JSON.stringify([LIMIT])};`);
  const cli = args => spawnSync(process.execPath, [join(import.meta.dirname, 'cli.mjs'), ...args],
    { cwd: root, encoding: 'utf8', env: { ...process.env, GITHUB_STEP_SUMMARY: '', GITHUB_ACTIONS: '' } });
  const blocked = cli(['HEAD~1', 'contracts.mjs']);
  assert.equal(blocked.status, 1);
  assert.match(blocked.stdout, /1을 넘지 않는다/);
  writeFileSync(join(root, 'contracts.mjs'), 'export default [];');
  assert.equal(cli(['HEAD~1', 'contracts.mjs']).status, 0);
});
