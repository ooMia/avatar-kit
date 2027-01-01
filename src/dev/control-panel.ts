import type { Signals } from '../avatar/signals.ts';

const DEGREE = Math.PI / 180;
const CENTIMETER = 0.01;

/** 막대 하나. unit은 막대의 1이 신호로 얼마인지다. 사람은 도와 cm로 보고, 제어 코어는 rad과 m로 받는다. */
interface Slider { name: string; label: string; min: number; max: number; step: number; unit: number }

const weight = (name: string, label: string): Slider => ({ name, label, min: 0, max: 1, step: 0.01, unit: 1 });
const angle = (name: string, label: string): Slider => ({ name, label, min: -45, max: 45, step: 1, unit: DEGREE });
const move = (name: string, label: string): Slider => ({ name, label, min: -10, max: 10, step: 0.5, unit: CENTIMETER });

const SLIDERS: Slider[] = [
  weight('aa', '입 아 (aa)'), weight('ih', '입 이 (ih)'), weight('ou', '입 우 (ou)'), weight('ee', '입 에 (ee)'), weight('oh', '입 오 (oh)'),
  weight('blink', '눈 깜빡임'),
  weight('happy', '웃음'), weight('angry', '화남'), weight('sad', '슬픔'), weight('relaxed', '편안함'), weight('surprised', '놀람'),
  angle('pitch', '고개 숙임 신호 (도)'), angle('yaw', '고개 돌림 신호 (도)'), angle('roll', '고개 기울임 신호 (도)'),
  move('x', '머리 옆으로 (cm)'), move('z', '머리 앞뒤로 (cm)'),
];

/**
 * 표정과 머리를 손으로 움직여 보는 조절 막대를 화면에 붙인다. 개발 화면에서만 부른다.
 * 없으면 머리를 어디까지 돌릴지처럼 사람이 보고 정할 값을 볼 방법이 없다.
 */
export function addControlPanel(parent: HTMLElement) {
  const form = document.createElement('form');
  form.style.cssText = 'position: fixed; top: 0; right: 0; max-height: 100vh; overflow: auto; box-sizing: border-box; padding: 0.75rem; background: #fffc; font-size: 0.8rem';
  const inputs = SLIDERS.map(slider => addSlider(form, slider));

  const reset = document.createElement('button');
  reset.textContent = '모두 0으로';
  reset.type = 'reset'; // 막대마다 처음에 적은 값(0)으로 돌아간다.
  const angles = document.createElement('p');
  form.append(reset, angles);
  parent.append(form);

  return {
    /** 지금 막대들이 가리키는 신호. */
    signals: (): Signals => Object.fromEntries(SLIDERS.map(({ name, unit }, i) => [name, inputs[i].valueAsNumber * unit])),
    /** 머리뼈가 실제로 돌아간 각도를 적는다. 신호가 커져 관절에 나뉘므로 막대의 숫자와 다르다. */
    showHead([pitch, yaw, roll]: [number, number, number]): void {
      const [down, side, tilt] = [pitch, yaw, roll].map(radian => Math.round(radian / DEGREE));
      angles.textContent = `머리뼈 각도: 숙임 ${down}° · 돌림 ${side}° · 기울임 ${tilt}°`;
    },
  };
}

/** 이름표가 붙은 막대 하나를 만든다. */
function addSlider(form: HTMLFormElement, { name, label, min, max, step }: Slider): HTMLInputElement {
  const input = document.createElement('input');
  // value는 범위를 정한 뒤에 적는다. 먼저 적으면 브라우저가 기본 범위(0~100)에 맞춰 바꿀 수 있다.
  for (const [key, value] of Object.entries({ type: 'range', name, min, max, step, value: 0 })) input.setAttribute(key, String(value));
  const row = document.createElement('label');
  row.style.cssText = 'display: flex; justify-content: space-between; gap: 0.5rem';
  row.append(label, input);
  form.append(row);
  return input;
}
