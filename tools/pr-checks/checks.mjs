import { existsSync, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { lineDeletions } from './lines.mjs';
import { createSandbox, removeSandbox, runTests, runWithEdit, useOldSource } from './sandbox.mjs';

/**
 * PR 하나를 검사한다. 막는 것은 둘뿐이다: 원래 테스트가 통과하지 않을 때, 핵심 계약을 테스트가 지키지 못할 때.
 * 새 테스트의 Red와 바뀐 줄 삭제는 결과만 알린다(이슈 #9의 X1, X3, X4).
 */
export async function runChecks({ root, base, contracts, timeoutMs = 20_000, lineBudgetMs = 45_000 }) {
  const sandboxes = Array.from({ length: availableParallelism() }, () => createSandbox(root));
  try {
    const head = await runTests(sandboxes[0], timeoutMs);
    const baseline = baselineProblems(head);
    if (baseline.length) return { blocked: true, baseline, contracts: [], newTests: [], lines: [], unparsable: [] };

    const contractResults = await inParallel(sandboxes, contracts, (dir, contract) => checkContract(root, dir, contract, timeoutMs));
    const { deletions, unparsable } = lineDeletions(root, base);
    const deadline = Date.now() + lineBudgetMs;
    const lines = await inParallel(sandboxes, deletions, async (dir, { file, line, code, text }) => {
      const result = Date.now() < deadline
        ? judgeBroken(await runWithEdit(dir, { file, text }, timeoutMs))
        : { status: 'unchecked', failedTests: [] };
      return { file, line, code, ...result };
    });
    const guarding = new Set([...contractResults, ...lines].flatMap(({ failedTests }) => failedTests));
    const newTests = await checkNewTests({ root, base, head, guarding, dir: sandboxes[0], timeoutMs });
    const blocked = contractResults.some(({ status }) => status !== 'caught');
    return { blocked, baseline, contracts: contractResults, newTests, lines, unparsable };
  } finally {
    sandboxes.forEach(removeSandbox);
  }
}

/** 원래 코드의 문제를 찾는다. 이미 실패하는 테스트가 있으면 망가뜨린 코드의 실패도 증거가 되지 못한다. */
function baselineProblems({ tests, timedOut, exitCode }) {
  if (timedOut) return ['시간 초과'];
  const failed = tests.filter(({ status }) => status !== 'passed' && status !== 'skipped').map(({ name }) => name);
  if (failed.length) return failed;
  if (!tests.some(({ status }) => status === 'passed')) return ['통과한 테스트가 없음'];
  return exitCode === 0 ? [] : [`종료 코드 ${exitCode}`];
}

/** 약속을 지키는 코드 한 곳을 망가뜨려 테스트가 알아채는지 본다. 가리키는 코드가 정확히 한 곳이 아니면 stale이다. */
async function checkContract(root, dir, { id, promise, file, find, replace }, timeoutMs) {
  const source = existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : '';
  const parts = source.split(find);
  if (parts.length !== 2) return { id, promise, file, status: 'stale', failedTests: [] };
  return { id, promise, file, ...judgeBroken(await runWithEdit(dir, { file, text: parts.join(replace) }, timeoutMs)) };
}

/** 망가뜨린 코드의 테스트 결과를 판정한다. 값 비교에서 난 실패만 잡은 것으로 친다. */
function judgeBroken({ tests, timedOut, exitCode }) {
  const failedTests = tests.filter(({ status }) => status === 'assertion').map(({ name }) => name);
  if (failedTests.length) return { status: 'caught', failedTests };
  if (timedOut) return { status: 'timeout', failedTests };
  return { status: exitCode === 0 ? 'survived' : 'error', failedTests };
}

/** 이전 src에 지금 테스트를 얹어, 이전 커밋에 없던 이름의 테스트가 정말 실패했는지 분류한다. */
async function checkNewTests({ root, base, head, guarding, dir, timeoutMs }) {
  const oldNames = await testNamesAt(root, base, timeoutMs);
  const added = [...new Set(head.tests.map(({ name }) => name))].filter(name => !oldNames.has(name));
  if (!added.length) return [];
  useOldSource(root, dir, base);
  const { tests } = await runTests(dir, timeoutMs);
  const onOldSource = new Map(tests.map(({ name, status }) => [name, status]));
  const statusOf = name => {
    const status = onOldSource.get(name);
    if (status === 'assertion') return 'red';
    if (guarding.has(name)) return 'guards';
    return status === 'passed' || status === 'skipped' ? 'never-failed' : 'fake-red';
  };
  // 하위 테스트가 실패해서 함께 실패한 상위 테스트는 뺀다. 하위 테스트가 따로 분류된다.
  return added.filter(name => onOldSource.get(name) !== 'subtest').map(name => ({ name, status: statusOf(name) }));
}

/** 이전 커밋을 통째로 돌려 그때 있던 테스트 이름을 모은다. */
async function testNamesAt(root, base, timeoutMs) {
  const dir = createSandbox(root, base);
  try {
    return new Set((await runTests(dir, timeoutMs)).tests.map(({ name }) => name));
  } finally {
    removeSandbox(dir);
  }
}

/** 작업들을 복사본 수만큼 동시에 돌린다. 결과 순서는 입력 순서와 같다. */
async function inParallel(sandboxes, items, work) {
  const results = [];
  let next = 0;
  await Promise.all(sandboxes.map(async dir => {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(dir, items[index]);
    }
  }));
  return results;
}
