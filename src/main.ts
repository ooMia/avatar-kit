import modelUrl from 'virtual:avatar-model';
import { createState, outputExpressions, stepControlCore } from './control-core.ts';
import type { AvatarControlFrame, EmotionTag } from './control-core.ts';
import { createSpeaker } from './audio/speaker.ts';
import { createSpeech } from './audio/speech.ts';
import type { Timing } from './audio/speech.ts';
import { createViewer } from './avatar/viewer.ts';

const canvas = document.querySelector('canvas')!;
const status = document.querySelector('[role=status]')!;

const form = document.querySelector('form')!;
const speech = createSpeech(createSpeaker(), text => { status.textContent = text; }, showTiming);

/** 이전 음성의 마지막 출력은 나중에 올 수 있다. 같은 발화의 행만 바꿔 시험음과 실제 음성을 섞지 않는다. */
function showTiming(row: Timing) {
  const table = document.querySelector('tbody')!;
  let line = Array.from(table.rows).find(tr => tr.dataset.id === row.id);
  if (!line) {
    line = table.insertRow(0);
    line.dataset.id = row.id;
    if (table.rows.length > 5) table.deleteRow(-1);
  }
  const label = row.backend === 'fixture' ? '시험음' : row.backend === 'windows_ko' ? 'Windows 개발용' : '컨트롤러';
  if (row.backend !== 'fixture') {
    document.querySelector('#voice-note')!.textContent = row.backend === 'windows_ko'
      ? 'Windows 한국어 음성은 개발 전용입니다. 상업 이용 권리는 확인하지 않았습니다.'
      : '서버에서 선택한 엔진으로 합성합니다.';
  }
  const ms = (value: number | null) => value === null ? '—' : value.toFixed(1);
  line.replaceChildren();
  for (const cell of [row.id, label, ms(row.ttfbMs), ms(row.firstPlaybackMs), ms(row.cancelToLastMs)]) {
    line.insertCell().textContent = cell;
  }
}

/** 화면의 조절 막대와 지금 들리는 음성을 모델에 줄 입력 하나로 모은다. */
function readFrame(timestampMs: number): AvatarControlFrame {
  const values = new FormData(form);
  const slider = (name: string) => Number(values.get(name));
  return {
    timestampMs,
    source: 'webaudio',
    headPose: { pitch: slider('pitch'), yaw: slider('yaw'), roll: slider('roll'), x: slider('x'), y: 0, z: slider('z') },
    expressions: { vowels: speech.vowels(), blink: 0, emotion: {} },
    emotionTag: values.get('emotion') as EmotionTag,
  };
}

/** 고른 음성 파일을 재생한다. 재생할 수 없으면 이유를 화면에 적는다. */
function play(): void {
  const file = form.querySelector<HTMLInputElement>('[name=voice]')!.files?.[0];
  if (file) void speech.play(file);
  else status.textContent = '음성 파일을 먼저 골라 주세요.';
}

/** 문장만 같은 출처로 보낸다. 폼 기본 동작은 대본을 주소에 넣으므로 막는다. */
form.addEventListener('submit', event => {
  event.preventDefault();
  const text = form.querySelector('textarea')!.value.trim();
  if (text) void speech.speak(text);
  else status.textContent = '말할 문장을 입력해 주세요.';
});
form.querySelector('[name=play]')!.addEventListener('click', play);
form.querySelector('[name=stop]')!.addEventListener('click', speech.stop);
window.addEventListener('pagehide', speech.stop);

/** 모델을 띄우고 화면이 바뀔 때마다 다음 자세를 계산해 그린다. */
async function start(url: string): Promise<void> {
  const viewer = await createViewer(canvas, url);
  const fit = () => viewer.resize(canvas.clientWidth, canvas.clientHeight, devicePixelRatio);
  new ResizeObserver(fit).observe(canvas);
  fit();
  status.textContent = '';

  let state = createState();
  let lastMs = performance.now();
  requestAnimationFrame(function next(nowMs) {
    requestAnimationFrame(next);
    const deltaSec = (nowMs - lastMs) / 1000;
    const frame = readFrame(nowMs);
    const step = stepControlCore(state, frame, deltaSec);
    if (!step) return;
    state = step.state;
    lastMs = nowMs;
    viewer.draw({ ...step, expressions: outputExpressions(frame) }, deltaSec);
  });
}

if (modelUrl) start(modelUrl).catch(error => { status.textContent = error.message; });
else status.textContent = '쓸 모델이 아직 정해지지 않았습니다. avatar.config.json의 model에 적어 주세요.';
