// 사용법: node tools/verify/verify.js <이전 커밋> <새 커밋> [계약 목록.json]
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkChangedLines, checkContracts, checkNewTests } from './checks.js';
import { runTests } from './run-tests.js';
import { withCopy } from './work-copy.js';

const [base = 'HEAD^1', head = 'HEAD', list = join(import.meta.dirname, 'contracts.json')] = process.argv.slice(2);
const contracts = JSON.parse(readFileSync(list, 'utf8'));
const repo = process.cwd();

/** 화면과 GitHub 실행 요약에 같은 글을 남긴다. */
function report(text) {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
}

const section = (title, lines) => report(`\n### ${title}\n\n${lines.length ? lines.join('\n') : '- 해당 없음'}`);

/** 막을 일은 계약뿐이다. 바뀐 줄과 새 테스트는 사람이 읽을 경고로만 남긴다. */
async function main() {
  const untouched = await withCopy(repo, head, runTests);
  if (!untouched.ok) {
    report('**실패**: 망가뜨리기 전부터 테스트가 실패합니다. 테스트부터 고쳐 주세요.');
    return false;
  }

  const contractResults = await checkContracts(repo, head, contracts);
  section('핵심 계약 (놓치면 병합을 막음)', contractResults.map(describeContract));

  const lines = await checkChangedLines(repo, base, head);
  section(`바뀐 줄 ${lines.length}개 중 지워도 테스트가 통과한 줄 (경고)`,
    lines.filter(l => l.status === 'missed').map(l => `- ⚠️ \`${l.file}:${l.line}\` \`${l.text}\``));

  const caughtBy = new Set([...contractResults, ...lines].flatMap(result => result.caughtBy));
  section('새 테스트가 실패하는 것을 확인했나 (경고)',
    (await checkNewTests(repo, base, head, caughtBy)).map(describeTest));

  return contractResults.every(({ status }) => status === 'caught');
}

function describeContract({ id, rule, status, caughtBy }) {
  if (status === 'caught') return `- ✅ ${id} ${rule}: 망가뜨리자 테스트 ${caughtBy.length}개가 실패`;
  if (status === 'missed') return `- ❌ ${id} ${rule}: 망가뜨려도 틀린 값을 알아챈 테스트가 없음`;
  return `- ❌ ${id} ${rule}: 망가뜨릴 코드를 한 곳으로 찾지 못함. contracts.json을 코드에 맞춰 고쳐 주세요`;
}

function describeTest({ name, status }) {
  if (status === 'red') return `- ✅ ${name}: 이전 코드에서 값이 틀려 실패`;
  if (status === 'broken-code') return `- ✅ ${name}: 이전 코드에서는 실패가 확인되지 않았지만, 일부러 망가뜨린 코드에서 실패`;
  return `- ⚠️ ${name}: 값이 틀려 실패하는 것을 한 번도 확인하지 못함`;
}

process.exitCode = (await main()) ? 0 : 1;
