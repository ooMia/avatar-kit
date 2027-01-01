const STEP_SEC = 0.01;    // 입 모양을 계산하는 간격
const WINDOW_SEC = 0.03;  // 소리 크기를 재는 구간. 짧으면 목소리의 떨림마다 입이 떨린다
const MOVE_SEC = 0.1;     // 다 벌린 입을 완전히 닫는 데 걸리는 시간
const SILENT_RMS = 0.005; // 가장 큰 곳도 이보다 작으면 녹음 전체를 조용한 것으로 본다
const QUIET_RATIO = 0.1;  // 가장 큰 소리의 이 비율 아래는 숨소리나 잡음으로 보고 입을 닫는다

/** 가장 큰 소리에서 입을 벌리는 정도. 1은 모델이 낼 수 있는 가장 큰 입이라 소리치는 것처럼 보인다. */
export const MAX_OPEN = 0.7;

/**
 * 음성 전체를 미리 들어 보고 0.01초마다 입을 얼마나 벌릴지 정한다.
 * 재생하면서 소리를 재면 화면이 밀릴 때 입도 밀린다. 미리 계산하면 시각으로 찾기만 하면 된다.
 * 가장 큰 소리를 기준으로 삼으므로 작게 녹음한 음성에서도 입이 똑같이 움직인다.
 */
export function mouthCurve(samples: Float32Array, sampleRate: number): Float32Array {
  // 소리가 파일 끝에서 뚝 끊겨도 입을 닫을 시간을 뒤에 더한다.
  const curve = new Float32Array(Math.ceil((samples.length / sampleRate + WINDOW_SEC + MOVE_SEC) / STEP_SEC) + 1);
  const volumes = curve.map((_, i) => volumeAt(samples, sampleRate, i * STEP_SEC));
  const loudest = volumes.reduce((a, b) => Math.max(a, b), 0);
  if (!(loudest >= SILENT_RMS)) return curve;

  const maxChange = MAX_OPEN * STEP_SEC / MOVE_SEC;
  let open = 0;
  return curve.map((_, i) => {
    const level = Math.max(0, volumes[i] / loudest - QUIET_RATIO) / (1 - QUIET_RATIO);
    // 제곱근을 쓰면 보통 크기의 소리에서도 입이 눈에 띄게 벌어진다.
    const goal = MAX_OPEN * Math.sqrt(level);
    open += Math.max(-maxChange, Math.min(maxChange, goal - open)); // 입이 튀지 않게 천천히 옮긴다
    return open;
  });
}

/** sec 앞뒤 0.015초의 소리 크기(RMS). 음성이 없는 곳은 0으로 친다. */
function volumeAt(samples: Float32Array, sampleRate: number, sec: number): number {
  const half = Math.round(WINDOW_SEC / 2 * sampleRate);
  const center = Math.round(sec * sampleRate);
  let sum = 0;
  for (let i = Math.max(0, center - half); i < Math.min(samples.length, center + half); i++) sum += samples[i] ** 2;
  return Math.sqrt(sum / (2 * half));
}

/** 재생을 시작하고 sec초가 지났을 때 입을 벌릴 정도. 시작 전이나 끝난 뒤, 잘못된 시각이면 닫힌 입(0)이다. */
export function mouthAt(curve: Float32Array, sec: number): number {
  const at = sec / STEP_SEC;
  const index = Math.floor(at);
  const from = curve[index] ?? 0;
  const to = curve[index + 1] ?? 0;
  return sec >= 0 && from + to > 0 ? from + (to - from) * (at - index) : 0;
}
