/**
 * 핵심 계약 목록. 각 항목은 약속 하나와, 그 약속을 지키는 코드 한 곳을 망가뜨리는 방법이다.
 * 망가뜨렸을 때 값 비교에서 실패하는 테스트가 없으면 PR 검사가 실패한다.
 * find는 파일에 정확히 한 번만 나와야 한다. 코드를 옮기거나 고쳐 어긋나면 이 목록도 같은 PR에서 고친다.
 * 약속의 출처는 이슈 #2의 불변식 1~3이다.
 */
const file = 'src/control-core.ts';

export default [
  // 불변식 1: 말이 끝나면 입 신호가 0이 되고, 감정은 입을 움직이지 않는다.
  { id: 'silence', promise: '무음에 가까운 모음은 정확히 0이 된다', file,
    find: 'value <= 1e-4 ? 0 : value', replace: 'value' },
  { id: 'emotion-mouth', promise: '감정 태그는 입을 움직이지 않는다', file,
    find: 'if (emotionTag) result.emotion[emotionTag] ??= 1;',
    replace: 'if (emotionTag) { result.emotion[emotionTag] ??= 1; result.vowels.aa = 1; }' },

  // 불변식 2: 관절은 한계보다 꺾이지 않고, 잘못된 값이 자세나 눈을 망가뜨리지 않는다.
  { id: 'blink-range', promise: '눈 깜빡임은 0~1을 벗어나지 않는다', file,
    find: '  result.blink = weight(result.blink);\n', replace: '' },
  { id: 'neck-limit', promise: '목은 축마다 0.26 rad보다 꺾이지 않는다', file,
    find: 'limitRad: 0.26', replace: 'limitRad: 0.40' },
  { id: 'chest-limit', promise: '가슴은 축마다 0.16 rad보다 꺾이지 않는다', file,
    find: 'limitRad: 0.16', replace: 'limitRad: 0.25' },
  { id: 'invalid-pose', promise: '숫자가 아닌 각도는 자세를 망가뜨리지 않는다', file,
    find: 'finite(inputRad)', replace: 'inputRad' },
  { id: 'invalid-first-time', promise: '첫 프레임의 시각이 숫자가 아니면 거절한다', file,
    find: '  if (!Number.isFinite(timestampMs)) return false;\n', replace: '' },

  // 불변식 3: 화면 주사율이 달라도 같은 속도로 움직이고, 옛 신호가 자세를 되돌리지 않는다.
  { id: 'frame-rate', promise: '쓰고 남은 시간을 다음 프레임으로 넘긴다', file,
    find: 'remainderSec: total - substeps * fixedDt', replace: 'remainderSec: 0' },
  { id: 'long-gap', promise: '긴 공백은 정해진 시간까지만 반영한다', file,
    find: 'Math.min(finite(dtRawSec), maxDtSec)', replace: 'finite(dtRawSec)' },
  { id: 'old-frame', promise: '이미 지난 시각의 프레임은 거절한다', file,
    find: 'timestampMs > lastTimestampMs', replace: 'true' },
];
