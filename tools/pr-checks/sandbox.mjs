import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const REPORTER = join(import.meta.dirname, 'reporter.mjs');
const TESTS = 'test/**/*.test.{js,mjs,cjs,ts,mts,cts}';

export const git = (root, ...args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 2 ** 28, stdio: ['ignore', 'pipe', 'pipe'] });

/**
 * 저장소를 임시 폴더에 복사한다. commit을 주면 지금 파일 대신 그 커밋의 파일을 쓴다.
 * 없으면 코드를 망가뜨리는 검사가 작업 중인 파일을 건드린다.
 */
export function createSandbox(root, commit) {
  const dir = mkdtempSync(join(tmpdir(), 'pr-checks-'));
  if (commit) extract(root, dir, commit);
  else copyWorkingFiles(root, dir);
  if (existsSync(join(root, 'node_modules'))) symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
  return dir;
}

/** 추적하거나 새로 만든 파일만 복사한다. .gitignore에 적힌 파일은 빠진다. */
function copyWorkingFiles(root, dir) {
  const files = git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard').split('\0');
  for (const file of new Set(files)) {
    const from = join(root, file);
    if (!file || !lstatSync(from, { throwIfNoEntry: false })) continue;
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    cpSync(from, join(dir, file), { recursive: true });
  }
}

/** 커밋에 있던 파일을 폴더에 푼다. */
function extract(root, dir, commit, ...paths) {
  const archive = execFileSync('git', ['archive', commit, ...paths], { cwd: root, maxBuffer: 2 ** 30 });
  execFileSync('tar', ['-x', '-C', dir], { input: archive });
}

export const removeSandbox = dir => rmSync(dir, { recursive: true, force: true });

/** 복사본의 src만 이전 커밋의 것으로 되돌린다. 새 테스트가 구현 전에 실패했는지 여기서 확인한다. */
export function useOldSource(root, dir, base) {
  rmSync(join(dir, 'src'), { recursive: true, force: true });
  if (git(root, 'ls-tree', base, '--', 'src')) extract(root, dir, base, 'src');
}

/** 파일 하나를 잠시 바꿔 테스트를 돌리고 되돌린다. */
export async function runWithEdit(dir, { file, text }, timeoutMs) {
  const path = join(dir, file);
  const original = readFileSync(path);
  writeFileSync(path, text);
  try {
    return await runTests(dir, timeoutMs);
  } finally {
    writeFileSync(path, original);
  }
}

/** 테스트를 돌려 이름별 결과를 모은다. 무한 반복에 빠지면 자식 프로세스까지 한꺼번에 끝낸다. */
export function runTests(dir, timeoutMs) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // 테스트 안에서 부르면 이 값 때문에 안쪽 테스트가 실행되지 않는다.
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--test', `--test-reporter=${REPORTER}`, TESTS],
      { cwd: dir, env, detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
    let output = '', timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      process.kill(-child.pid, 'SIGKILL');
    }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
    child.on('error', reject);
    child.on('close', exitCode => {
      clearTimeout(timer);
      const tests = output.split('\n').filter(line => line.endsWith('}')).map(line => JSON.parse(line));
      resolve({ tests, timedOut, exitCode });
    });
  });
}
