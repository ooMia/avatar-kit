import { relative } from 'node:path';

/**
 * 테스트 결과를 한 줄에 하나씩 JSON으로 내보낸다.
 * 없으면 "값이 틀려서 실패"와 "오류로 멈춤"을 글자 모양으로 추측해야 한다.
 */
export default async function* reporter(events) {
  const openNames = new Map(); // 파일마다 지금 들어와 있는 묶음(describe)의 이름들
  for await (const { type, data } of events) {
    if (type === 'test:start') openNames.set(data.file, [...groupsOf(openNames, data), data.name]);
    if (data.details?.type === 'suite') continue; // 묶음은 테스트가 아니다.
    if (type === 'test:pass') yield line(openNames, data, 'pass');
    if (type === 'test:fail') yield line(openNames, data, whyFailed(data.details.error));
  }
}

const groupsOf = (openNames, { file, nesting }) => (openNames.get(file) ?? []).slice(0, nesting);

/**
 * "파일 › 묶음 › 이름"을 그 테스트의 전체 이름으로 쓴다. 없으면 파일이 달라도 이름이 같은 테스트를 하나로 본다.
 * todo와 skip은 실패해도 CI를 막지 못하므로 결과와 관계없이 'ignored'다.
 */
function line(openNames, data, result) {
  const file = relative(process.cwd(), data.file ?? '').replaceAll('\\', '/');
  const name = [file, ...groupsOf(openNames, data), data.name].join(' › ');
  return `${JSON.stringify({ name, result: data.todo || data.skip ? 'ignored' : result })}\n`;
}

/** 값이 기대와 달랐을 때만 'assertion'이다. 파일을 못 읽거나 함수가 없으면 'error'다. */
function whyFailed(error) {
  return error.cause?.code === 'ERR_ASSERTION' ? 'assertion' : 'error';
}
