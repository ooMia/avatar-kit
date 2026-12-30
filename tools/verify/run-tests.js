import { spawn } from 'node:child_process';
import { join } from 'node:path';

const REPORTER = join(import.meta.dirname, 'reporter.js');
const TIME_LIMIT_MS = 30_000; // 코드를 망가뜨리면 끝나지 않는 반복이 생길 수 있다.

/**
 * 폴더 하나의 test/를 실행하고 테스트마다 pass, assertion, error 중 무엇인지 돌려준다.
 * 없으면 아래의 모든 검사가 테스트 결과를 읽을 수 없다.
 */
export async function runTests(dir) {
  const { exitCode, output } = await runNode(dir, [
    '--test', `--test-timeout=${TIME_LIMIT_MS}`, `--test-reporter=${REPORTER}`, 'test/**/*.test.js',
  ]);
  return { ok: exitCode === 0, results: readResults(output) };
}

function runNode(cwd, args) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // 남겨 두면 테스트 안에서 부른 node --test가 결과를 내지 않는다.
  const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'ignore'] });
  let output = '';
  child.stdout.setEncoding('utf8').on('data', text => { output += text; });
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', exitCode => resolve({ exitCode, output }));
  });
}

/** 이름이 같은 테스트가 둘이면 실패한 쪽을 남긴다. 없으면 실패가 통과에 가려진다. */
function readResults(output) {
  const results = new Map();
  for (const text of output.split('\n').filter(Boolean)) {
    const { name, result } = JSON.parse(text);
    if ((results.get(name) ?? 'pass') === 'pass') results.set(name, result);
  }
  return results;
}
