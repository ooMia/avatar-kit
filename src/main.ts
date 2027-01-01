import modelUrl from 'virtual:avatar-model';
import { createState, outputExpressions, stepControlCore } from './control-core.ts';
import type { AvatarControlFrame } from './control-core.ts';
import { createViewer } from './avatar/viewer.ts';

const canvas = document.querySelector('canvas')!;
const status = document.querySelector('[role=status]')!;

/** 입을 다물고 정면을 보는 입력. 음성을 연결하기 전까지 매 화면에 이것을 넣는다. */
const stillFrame = (timestampMs: number): AvatarControlFrame => ({
  timestampMs,
  source: 'mock',
  headPose: { pitch: 0, yaw: 0, roll: 0, x: 0, y: 0, z: 0 },
  expressions: { vowels: { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 }, blink: 0, emotion: {} },
});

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
    const frame = stillFrame(nowMs);
    const step = stepControlCore(state, frame, deltaSec);
    if (!step) return;
    state = step.state;
    lastMs = nowMs;
    viewer.draw({ ...step, expressions: outputExpressions(frame) }, deltaSec);
  });
}

if (modelUrl) start(modelUrl).catch(error => { status.textContent = error.message; });
else status.textContent = '쓸 모델이 아직 정해지지 않았습니다. avatar.config.json의 model에 적어 주세요.';
