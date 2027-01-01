import type { AvatarControlFrame } from '../control-core.ts';

/** 이름이 붙은 신호의 세기. 적지 않은 이름은 0이다. */
export type Signals = Record<string, number>;

export function signalFrame(signals: Signals, timestampMs: number): AvatarControlFrame {
  return {
    timestampMs, source: 'mock',
    headPose: { pitch: 0, yaw: 0, roll: 0, x: 0, y: 0, z: 0 },
    expressions: { vowels: { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 }, blink: 0, emotion: {} },
  };
}
