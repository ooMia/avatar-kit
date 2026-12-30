import test from 'node:test';
import assert from 'node:assert/strict';
import { createState, stepControlCore as step, quaternionYXZ, outputExpressions, fixedDt } from '../src/control-core.ts';

const bones = ['head', 'neck', 'upperChest'];
const limits = [Math.PI, .26, .16];
const gains = [2.45, .77, .28];
const vowels = v => ({ aa:v, ih:v, ou:v, ee:v, oh:v });
function mock(timestampMs, pose = {}) {
  return {
    source: 'mock', timestampMs,
    headPose: { pitch:0, yaw:0, roll:0, x:0, y:0, z:0, ...pose },
    expressions: { vowels:vowels(0), blink:.3, emotion:{} },
  };
}

function trace(hz, seconds, axis, signal) {
  let state = createState();
  const series = bones.map(() => []);
  for (let n = 0; n < hz * seconds; n++) {
    const frame = mock(n * 1000 / hz, { [axis]:signal(n / hz) });
    const result = step(state, frame, 1 / hz);
    state = result.state;
    bones.forEach((bone, i) => {
      const value = result.rotation[bone][axis === 'pitch' ? 0 : 1];
      assert.ok(Math.abs(value) <= limits[i]);
      series[i].push(value);
    });
  }
  return series;
}

test('T1 nod settling and overshoot', () => {
  trace(60, 2, 'pitch', () => .1).forEach((xs, i) => {
    const goal = gains[i] * .1;
    assert.ok(Math.max(...xs) <= 1.1 * goal);
    const deadline = [.3, .6, 1][i];
    assert.ok(xs.slice(deadline * 60 - 1).every(x => Math.abs(x - goal) < .02 * goal));
  });
});

test('T2 rapid turn at 120/60/30 Hz', () => {
  const runs = [120,60,30].map(hz => trace(hz, 1, 'yaw', () => .35));
  bones.forEach((_, i) => {
    const goal = Math.min(limits[i], .35 * gains[i]);
    const ends = runs.map(run => {
      assert.ok(Math.max(...run[i]) <= 1.1 * goal);
      assert.ok(Math.abs(run[i].at(-1) - goal) < .001);
      return run[i].at(-1);
    });
    assert.ok(Math.max(...ends) - Math.min(...ends) <= .001);
  });
});

test('T3 instant vowels, silence threshold and emotion isolation', () => {
  const frame = mock(0);
  for (const aa of [0,1,0]) {
    frame.expressions.vowels.aa = aa;
    assert.deepEqual(outputExpressions(frame), frame.expressions);
  }
  frame.emotionTag = 'happy';
  for (const v of [1,0,.0001,.0002]) {
    frame.expressions.vowels = vowels(v);
    assert.deepEqual(outputExpressions(frame), {
      vowels:vowels(v <= .0001 ? 0 : v), blink:.3, emotion:{ happy:1 },
    });
    assert.deepEqual(frame.expressions.vowels, vowels(v));
  }
});

test('T4 sine correlation peaks and amplitude', () => {
  const sine = t => .08 * Math.sin(Math.PI * t);
  const series = trace(60, 10, 'yaw', sine);
  const lags = series.map((xs, i) => {
    assert.ok(Math.max(...xs.map(Math.abs)) <= gains[i] * .08);
    // Four complete cycles after warm-up, equal window for every lag.
    const scores = Array.from({length:61}, (_, j) =>
      xs.slice(120).reduce((sum, x, n) => sum + x * sine((120+n-(j-30))/60), 0));
    return scores.indexOf(Math.max(...scores)) - 30;
  });
  assert.ok(0 < lags[0] && lags[0] < lags[1] && lags[1] < lags[2]);
});

test('T5 dt guards, recovery and fractional carry', () => {
  const frame = mock(1, { yaw:4, x:1, y:NaN, roll:Infinity });
  const start = createState();
  for (const dt of [.5, 1e9, -1, NaN, Infinity]) {
    const out = step(start, frame, dt);
    assert.deepEqual(out, step(start, frame, dt > 0 && isFinite(dt) ? 1/30 : 0));
    assert.deepEqual(out.translation, [.1,0,0]);
    bones.forEach((bone,i) => {
      for (const axis of out.state.axes[bone]) {
        assert.ok(Object.values(axis).every(Number.isFinite));
        assert.ok(Math.abs(axis.value) <= limits[i]);
      }
    });
    assert.ok(step(out.state, mock(2,{yaw:4}), fixedDt).rotation.head[1] > out.rotation.head[1]);
  }
  const half = step(start, frame, fixedDt/2);
  assert.deepEqual(half.state.axes, start.axes);
  assert.deepEqual(step(half.state, {...frame,timestampMs:2}, fixedDt/2).rotation,
    step(start, frame, fixedDt).rotation);
});

test('T6 deterministic, immutable, monotonic and local YXZ', () => {
  const state = createState(), frame = mock(0, {pitch:.2,yaw:.1,roll:-.3});
  const before = structuredClone({state,frame});
  const out = step(state, frame, fixedDt);
  assert.deepEqual(out, step(state, frame, fixedDt));
  assert.deepEqual({state,frame}, before);
  for (const t of [0,-1,NaN]) assert.equal(step(out.state, mock(t), fixedDt), null);
  const h = Math.PI/2;
  // qY(90) qX(90) qZ(90) cancels yaw and roll at the pitch pole.
  quaternionYXZ([h,h,h]).forEach((x,i) =>
    assert.ok(Math.abs(x - [Math.SQRT1_2,0,0,Math.SQRT1_2][i]) < 1e-12));
});
