/**
 * 테스트 결과를 한 줄에 하나씩 JSON으로 내보낸다.
 * 없으면 "값이 틀려서 실패"와 "오류로 멈춤"을 글자 모양으로 추측해야 한다.
 */
export default async function* reporter(events) {
  for await (const { type, data } of events) {
    if (type === 'test:pass') yield line(data.name, 'pass');
    if (type === 'test:fail') yield line(data.name, whyFailed(data.details.error));
  }
}

const line = (name, result) => `${JSON.stringify({ name, result })}\n`;

/** 값이 기대와 달랐을 때만 'assertion'이다. 파일을 못 읽거나 함수가 없으면 'error'다. */
function whyFailed(error) {
  return error.cause?.code === 'ERR_ASSERTION' ? 'assertion' : 'error';
}
