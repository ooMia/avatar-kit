/** 테스트마다 이름과 결과를 JSON 한 줄로 쓴다. 없으면 값 비교 실패와 다른 오류를 구별할 수 없다. */
export default async function* reporter(events) {
  for await (const { type, data } of events) {
    if (type !== 'test:pass' && type !== 'test:fail') continue;
    if (data.details?.type === 'suite') continue;
    yield `${JSON.stringify({ name: data.name, status: statusOf(type, data) })}\n`;
  }
}

function statusOf(type, { skip, todo, details }) {
  if (skip !== undefined || todo !== undefined) return 'skipped';
  if (type === 'test:pass') return 'passed';
  if (details.error?.failureType === 'subtestsFailed') return 'subtest';
  return details.error?.cause?.code === 'ERR_ASSERTION' ? 'assertion' : 'error';
}
