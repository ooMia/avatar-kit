import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findChangedLines } from './changed-lines.js';
import { runTests } from './run-tests.js';
import { git, swapSource, withCopy } from './work-copy.js';

/**
 * 핵심 계약마다 그 코드를 일부러 망가뜨리고, 테스트가 틀린 값을 알아채는지 본다.
 * 없으면 blink 제한처럼 중요한 줄이 사라져도 테스트가 모두 통과할 수 있다.
 */
export function checkContracts(repo, head, contracts) {
  return inParallel(contracts, async contract => {
    const source = git(repo, 'show', `${head}:${contract.file}`);
    if (source.split(contract.find).length !== 2) return { ...contract, status: 'outdated', caughtBy: [] };
    const run = await runBroken(repo, head, contract.file, text => text.replace(contract.find, () => contract.replace));
    const caughtBy = wrongValueTests(run);
    return { ...contract, status: caughtBy.length ? 'caught' : run.timedOut ? 'timeout' : 'missed', caughtBy };
  });
}

/**
 * 이번에 바뀐 줄을 하나씩 지워 보고, 테스트가 그대로 통과하는 줄을 찾는다.
 * 없으면 핵심 계약 목록에 아직 없는 새 코드의 빈틈을 알 수 없다.
 */
export function checkChangedLines(repo, base, head) {
  return inParallel(findChangedLines(repo, base, head), async changed => {
    const run = await runBroken(repo, head, changed.file, text => removeLine(text, changed.line));
    const caughtBy = wrongValueTests(run);
    const status = run.ok ? 'missed' : caughtBy.length ? 'caught' : run.timedOut ? 'timeout' : 'crashed';
    return { ...changed, status, caughtBy };
  });
}

/**
 * 새 테스트를 이전 src/에서 다시 실행해, 고치기 전에는 정말 실패했는지 본다.
 * 이전 코드에서 통과했더라도 망가뜨린 코드를 잡았다면(caughtBy) 쓸모가 증명된 것이다.
 */
export async function checkNewTests(repo, base, head, caughtBy) {
  const testsAt = ref => withCopy(repo, ref, dir => runTests(dir));
  const [before, after] = [await testsAt(base), await testsAt(head)];
  const onOldSource = await withCopy(repo, head, dir => {
    swapSource(repo, base, dir);
    return runTests(dir);
  });
  return [...after.results.keys()].filter(name => !before.results.has(name)).map(name => {
    if (onOldSource.results.get(name) === 'assertion') return { name, status: 'red' };
    return { name, status: caughtBy.has(name) ? 'broken-code' : 'unproven' };
  });
}

function runBroken(repo, head, file, breakIt) {
  return withCopy(repo, head, dir => {
    const path = join(dir, file);
    writeFileSync(path, breakIt(readFileSync(path, 'utf8')));
    return runTests(dir);
  });
}

const removeLine = (text, line) => text.split('\n').toSpliced(line - 1, 1, '').join('\n');

/** 틀린 값을 알아챈 테스트들. todo와 skip은 reporter.js가 이미 뺐다. */
const wrongValueTests = run => [...run.results].filter(([, result]) => result === 'assertion').map(([name]) => name);

/** 네 개씩 동시에 처리하고 순서는 지킨다. 없으면 줄마다 테스트를 돌리는 시간이 그대로 더해진다. */
async function inParallel(items, work) {
  const results = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return results;
}
