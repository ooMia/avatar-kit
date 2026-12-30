import { spawn } from 'node:child_process';
import { join } from 'node:path';

const REPORTER = join(import.meta.dirname, 'reporter.js');
const TIME_LIMIT_MS = 10_000; // 코드를 망가뜨리면 끝나지 않는 반복이 생길 수 있다.

/**
 * 폴더 하나의 test/를 실행하고 테스트마다 pass, assertion, error, ignored 중 무엇인지 돌려준다.
 * 없으면 아래의 모든 검사가 테스트 결과를 읽을 수 없다.
 */
export async function runTests(dir, timeLimitMs = TIME_LIMIT_MS) {
  const { exitCode, output, timedOut } = await runNode(dir, timeLimitMs, [
    '--test', `--test-reporter=${REPORTER}`, 'test/**/*.test.js',
  ]);
  return { ok: exitCode === 0, timedOut, results: timedOut ? new Map() : readResults(output) };
}

/**
 * node를 따로 실행하고, 제한 시간이 지나면 그것이 띄운 프로세스까지 함께 끝낸다.
 * node의 --test-timeout은 쉬지 않고 도는 반복문을 멈추지 못해서 밖에서 끝내야 한다.
 */
function runNode(cwd, timeLimitMs, args) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT; // 남겨 두면 테스트 안에서 부른 node --test가 결과를 내지 않는다.
  const child = spawn(process.execPath, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'ignore'] });
  let output = '';
  let timedOut = false;
  child.stdout.setEncoding('utf8').on('data', text => { output += text; });
  const timer = setTimeout(() => {
    timedOut = true;
    process.kill(-child.pid, 'SIGKILL'); // 음수는 "이 프로세스와 그 자식 모두"라는 뜻이다.
  }, timeLimitMs);
  return new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('close', exitCode => {
      clearTimeout(timer);
      resolve({ exitCode, output, timedOut });
    });
  });
}

/** 전체 이름까지 같은 테스트가 또 나오면 "(2)"를 붙인다. 없으면 하나가 다른 하나에 가려진다. */
function readResults(output) {
  const results = new Map();
  for (const text of output.split('\n').filter(Boolean)) {
    const { name, result } = JSON.parse(text);
    let unique = name;
    for (let n = 2; results.has(unique); n++) unique = `${name} (${n})`;
    results.set(unique, result);
  }
  return results;
}
