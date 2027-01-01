import type { AvatarControlFrame } from '../control-core.ts';
import { EMOTIONS } from './model-check.ts';

/** 이름이 붙은 신호의 세기. 적지 않은 이름은 0이다. 각도는 rad, 이동은 m이다. */
export type Signals = Record<string, number>;

/**
 * 이름으로 적은 신호를 제어 코어가 받는 프레임으로 옮긴다. 신호가 없으면 입을 다물고 정면을 보는 입력이다.
 * 없으면 조절 막대마다 프레임의 어느 칸에 넣을지 따로 적어야 하고, 잘못 이으면 엉뚱한 표정이 움직인다.
 */
export function signalFrame(signals: Signals, timestampMs: number): AvatarControlFrame {
  const of = (name: string) => signals[name] ?? 0;
  return {
    timestampMs,
    source: 'mock',
    headPose: { pitch: of('pitch'), yaw: of('yaw'), roll: of('roll'), x: of('x'), y: of('y'), z: of('z') },
    expressions: {
      vowels: { aa: of('aa'), ih: of('ih'), ou: of('ou'), ee: of('ee'), oh: of('oh') },
      blink: of('blink'),
      emotion: Object.fromEntries(EMOTIONS.map(name => [name, of(name)])),
    },
  };
}
