import test from 'node:test';
import assert from 'node:assert/strict';
import { signalFrame } from '../../src/avatar/signals.ts';

/** 프레임 안의 모든 값을 이름과 함께 한 겹으로 편다. */
const flat = ({ headPose, expressions: { vowels, blink, emotion } }) => ({ ...headPose, ...vowels, blink, ...emotion });

test('no signal means a still face looking straight ahead', () => {
  const frame = signalFrame({}, 7);
  assert.equal(frame.timestampMs, 7);
  assert.deepEqual(new Set(Object.values(flat(frame))), new Set([0]));
});

test('each signal changes only the value of the same name', () => {
  const names = ['aa', 'ih', 'ou', 'ee', 'oh', 'blink', 'happy', 'angry', 'sad', 'relaxed', 'surprised', 'neutral', 'pitch', 'yaw', 'roll', 'x', 'y', 'z'];
  for (const name of names) {
    const changed = Object.entries(flat(signalFrame({ [name]: 0.5 }, 0))).filter(([, value]) => value !== 0);
    assert.deepEqual(changed, [[name, 0.5]]);
  }
});
