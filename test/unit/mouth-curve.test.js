// 소리 크기를 입 모양으로 바꾸는 계산만 본다. 진짜 재생은 tools/app/check-view.js가 브라우저에서 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_OPEN, mouthAt, mouthCurve } from '../../src/audio/mouth-curve.ts';

const RATE = 24_000;
/** [초, 크기]를 이어 붙인 200Hz 소리. 크기 0은 조용한 구간이다. */
function sound(...parts) {
  return Float32Array.from(parts.flatMap(([sec, size]) =>
    Array.from({ length: Math.round(sec * RATE) }, (_, i) => size * Math.sin(2 * Math.PI * 200 * i / RATE))));
}
const curveOf = (...parts) => mouthCurve(sound(...parts), RATE);
const range = (from, to) => Array.from({ length: Math.round((to - from) * 100) }, (_, i) => from + i / 100);

test('the mouth opens while there is sound and is exactly closed in silence', () => {
  const curve = curveOf([0.3, 0], [0.5, 0.5], [0.5, 0]);
  for (const sec of range(0, 0.15)) assert.equal(mouthAt(curve, sec), 0);
  for (const sec of range(0.45, 0.7)) assert.equal(mouthAt(curve, sec) > 0.5, true);
  for (const sec of range(0.95, 1.3)) assert.equal(mouthAt(curve, sec), 0);
});

test('the mouth closes within 0.15 seconds even when the sound is cut off at the end of the file', () => {
  const curve = curveOf([0.5, 0.5]);
  assert.equal(mouthAt(curve, 0.45) > 0.5, true);
  for (const sec of [0.65, 0.7, 10, 1e9]) assert.equal(mouthAt(curve, sec), 0);
});

test('a short pause between sentences closes the mouth', () => {
  assert.equal(mouthAt(curveOf([0.5, 0.5], [0.3, 0], [0.5, 0.5]), 0.66), 0);
});

test('a pause of 0.1 seconds between words already makes the mouth smaller', () => {
  const curve = curveOf([0.5, 0.5], [0.1, 0], [0.5, 0.5]);
  assert.equal(Math.min(...range(0.5, 0.65).map(sec => mouthAt(curve, sec))) < 0.3, true);
});

test('a quiet recording moves the mouth as much as a loud one', () => {
  const [quiet, loud] = [curveOf([0.5, 0.05]), curveOf([0.5, 0.8])];
  for (const sec of range(0, 0.6)) assert.equal(Math.abs(mouthAt(quiet, sec) - mouthAt(loud, sec)) < 0.01, true);
});

test('faint noise alone never opens the mouth, and neither does noise between words', () => {
  for (const sec of range(0, 1)) assert.equal(mouthAt(curveOf([1, 0.002]), sec), 0);
  assert.equal(mouthAt(curveOf([0.5, 0.5], [0.4, 0.01], [0.5, 0.5]), 0.7), 0);
});

test('a louder part opens the mouth wider, up to the limit', () => {
  const curve = curveOf([0.5, 0.2], [0.5, 0.5]);
  const [soft, loud] = [mouthAt(curve, 0.3), mouthAt(curve, 0.8)];
  assert.equal(soft > 0 && soft < loud, true);
  assert.equal(Math.max(...curve) <= MAX_OPEN + 1e-6 && loud > MAX_OPEN - 0.05, true);
});

test('the mouth never jumps: opening or closing fully takes about 0.1 seconds', () => {
  const curve = curveOf([0.2, 0], [0.3, 0.5], [0.2, 0]);
  for (let sec = 0; sec < 0.8; sec += 1 / 60) {
    assert.equal(Math.abs(mouthAt(curve, sec + 1 / 60) - mouthAt(curve, sec)) <= MAX_OPEN / 6 + 1e-6, true);
  }
});

test('before the sound, without a sound or at a broken time the mouth is closed', () => {
  const curve = curveOf([0.5, 0.5]);
  for (const sec of [-1, -0.001, NaN, Infinity]) assert.equal(mouthAt(curve, sec), 0);
  assert.equal(mouthAt(mouthCurve(new Float32Array(), RATE), 0), 0);
  assert.equal(mouthAt(mouthCurve(new Float32Array([NaN, 1]), RATE), 0) >= 0, true);
});
