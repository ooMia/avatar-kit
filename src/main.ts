import modelUrl from 'virtual:avatar-model';
import { createState, outputExpressions, stepControlCore } from './control-core.ts';
import { signalFrame } from './avatar/signals.ts';
import { createViewer } from './avatar/viewer.ts';

const canvas = document.querySelector('canvas')!;
const status = document.querySelector('[role=status]')!;

/** 모델을 띄우고 화면이 바뀔 때마다 다음 자세를 계산해 그린다. */
async function start(url: string): Promise<void> {
  const viewer = await createViewer(canvas, url);
  const fit = () => viewer.resize(canvas.clientWidth, canvas.clientHeight, devicePixelRatio);
  new ResizeObserver(fit).observe(canvas);
  fit();
  status.textContent = '';
  // 빌드할 때 DEV는 false가 되어 이 줄과 조절 막대 코드가 앱에서 빠진다.
  const panel = import.meta.env.DEV ? (await import('./dev/control-panel.ts')).addControlPanel(document.body) : null;

  let state = createState();
  let lastMs = performance.now();
  requestAnimationFrame(function next(nowMs) {
    requestAnimationFrame(next);
    const deltaSec = (nowMs - lastMs) / 1000;
    const frame = signalFrame(panel?.signals() ?? {}, nowMs); // 음성을 연결하기 전까지 신호는 조절 막대뿐이다.
    const step = stepControlCore(state, frame, deltaSec);
    if (!step) return;
    state = step.state;
    lastMs = nowMs;
    viewer.draw({ ...step, expressions: outputExpressions(frame) }, deltaSec);
    panel?.showHead(step.rotation.head);
  });
}

if (modelUrl) start(modelUrl).catch(error => { status.textContent = error.message; });
else status.textContent = '쓸 모델이 아직 정해지지 않았습니다. avatar.config.json의 model에 적어 주세요. 내 컴퓨터에만 둔 모델은 avatar.config.local.json에 적습니다.';
