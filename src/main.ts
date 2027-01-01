import modelUrl from 'virtual:avatar-model';
import { createState, outputExpressions, stepControlCore } from './control-core.ts';
import type { AvatarControlFrame, EmotionTag } from './control-core.ts';
import { createSpeaker } from './audio/speaker.ts';
import { createViewer } from './avatar/viewer.ts';

const canvas = document.querySelector('canvas')!;
const status = document.querySelector('[role=status]')!;

const form = document.querySelector('form')!;
const speaker = createSpeaker();

/** 화면의 조절 막대와 지금 들리는 음성을 모델에 줄 입력 하나로 모은다. */
function readFrame(timestampMs: number): AvatarControlFrame {
  const values = new FormData(form);
  const slider = (name: string) => Number(values.get(name));
  return {
    timestampMs,
    source: 'webaudio',
    headPose: { pitch: slider('pitch'), yaw: slider('yaw'), roll: slider('roll'), x: slider('x'), y: 0, z: slider('z') },
    expressions: { vowels: { aa: speaker.mouth(), ih: 0, ou: 0, ee: 0, oh: 0 }, blink: 0, emotion: {} },
    emotionTag: values.get('emotion') as EmotionTag,
  };
}

/** 고른 음성 파일을 재생한다. 재생할 수 없으면 이유를 화면에 적는다. */
async function play(): Promise<void> {
  const file = form.querySelector<HTMLInputElement>('[name=voice]')!.files?.[0];
  status.textContent = file ? '' : '음성 파일을 먼저 골라 주세요.';
  if (file) await speaker.play(await file.arrayBuffer()).catch(() => { status.textContent = `${file.name}은 재생할 수 없습니다.`; });
}
form.querySelector('[name=play]')!.addEventListener('click', play);
form.querySelector('[name=stop]')!.addEventListener('click', () => speaker.stop());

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
