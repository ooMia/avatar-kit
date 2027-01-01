import test from 'node:test';
import assert from 'node:assert/strict';
import { createState, stepControlCore as step, quaternionYXZ, outputExpressions, fixedDt } from '../../src/control-core.ts';

const bones = ['head', 'neck', 'upperChest'];
const limits = [Math.PI / 6, .26, .16];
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

test('T2 irregular frame splits advance the same substeps and remainder', () => {
  // Totals end half a substep past a boundary, so float rounding cannot change the step count.
  const run = pattern => {
    const total = 12.5 * fixedDt;
    let state = createState(), left = total;
    for (let n = 0; left > 1e-12; n++) {
      const dt = Math.min(left, pattern[n % pattern.length]);
      state = step(state, mock(n, {pitch:.1,yaw:.35}), dt).state;
      left -= dt;
    }
    return state;
  };
  const whole = run([1/30]);
  for (const pattern of [[1/60], [1/90], [1/144], [1/240], [1/1000], [1/47,1/210,1/90,1/333]]) {
    const split = run(pattern);
    assert.deepEqual(split.axes, whole.axes);
    assert.ok(Math.abs(split.remainderSec - fixedDt/2) < 1e-9);
  }
});

test('T3 explicit emotion weight wins and tag fills only a missing one', () => {
  for (const [emotion, happy] of [
    [{}, 1], [{ happy:undefined }, 1], [{ happy:0 }, 0], [{ happy:.4 }, .4], [{ happy:NaN }, 0],
    [{ happy:-.5 }, 0], [{ happy:2 }, 1],
  ]) {
    const frame = mock(0);
    frame.emotionTag = 'happy';
    frame.expressions.emotion = { sad:.2, ...emotion };
    const before = structuredClone(frame);
    assert.deepEqual(outputExpressions(frame).emotion, { sad:.2, happy });
    assert.deepEqual(frame, before);
  }
});

test('T3 every emotion tag leaves vowels alone and silence is positive zero', () => {
  const frame = mock(0);
  frame.expressions.vowels = { aa:-0, ih:-1e-9, ou:1e-4, ee:1.01e-4, oh:NaN };
  for (const tag of [undefined, 'neutral', 'happy', 'angry', 'sad', 'relaxed', 'surprised']) {
    frame.emotionTag = tag;
    // Strict deepEqual uses Object.is, so -0 would fail here.
    assert.deepEqual(outputExpressions(frame).vowels, { aa:0, ih:0, ou:0, ee:1.01e-4, oh:0 });
  }
});

test('T5 invalid input while moving does not contaminate state', () => {
  let moving = createState();
  for (let n = 0; n < 7; n++) moving = step(moving, mock(n,{yaw:.35}), 1/90).state;
  assert.ok(moving.remainderSec > 0 && moving.axes.head[1].velocity > 0);
  for (const dt of [NaN, Infinity, -Infinity, -1]) {
    assert.deepEqual(step(moving, mock(7,{yaw:.35}), dt).state, { ...moving, lastTimestampMs:7 });
  }
  for (const bad of [NaN, Infinity, -Infinity]) {
    const pose = { pitch:bad, yaw:bad, roll:bad, x:bad, y:bad, z:bad };
    assert.deepEqual(step(moving, mock(7,pose), 1/60), step(moving, mock(7), 1/60));
  }
});

test('T6 per-axis limits are not a total rotation limit', () => {
  const angle = rotation => 2 * Math.acos(quaternionYXZ(rotation)[3]);
  let state = createState(), out;
  for (let n = 0; n < 240; n++) {
    out = step(state, mock(n,{pitch:1,yaw:1}), 1/60);
    state = out.state;
  }
  [['neck',.26,.367], ['upperChest',.16,.226]].forEach(([bone, limit, total]) => {
    assert.ok(out.rotation[bone].every(v => Math.abs(v) <= limit));
    assert.ok(Math.abs(angle(out.rotation[bone]) - total) < .001);
  });
});

test('T1 attack limits how fast the target itself moves', () => {
  const { target } = step(createState(), mock(0,{yaw:1.2}), fixedDt).state.axes.head[1];
  assert.ok(Math.abs(target - 2 * Math.PI * fixedDt / .2) < 1e-12);
});

test('T2 a joint limit drops outward velocity and keeps inward velocity', () => {
  const atLimit = velocity => {
    const state = createState();
    state.axes.neck[1] = { target:.26, value:.26, velocity };
    return step(state, mock(0,{yaw:.35}), fixedDt).state.axes.neck[1];
  };
  assert.deepEqual(atLimit(1), { target:.26, value:.26, velocity:0 });
  const inward = atLimit(-1);
  assert.ok(inward.velocity < 0 && inward.value < .26);
});

test('T5 one frame runs at most four substeps and carries the rest', () => {
  const start = createState();
  const out = step({ ...start, remainderSec:fixedDt }, mock(0,{yaw:.35}), 1/30);
  assert.deepEqual(out.state.axes, step(start, mock(0,{yaw:.35}), 1/30).state.axes);
  assert.ok(Math.abs(out.state.remainderSec - fixedDt) < 1e-12);
});

test('T3 blink is limited to 0..1 and invalid values become 0', () => {
  for (const [input, expected] of [[0,0], [.3,.3], [1,1], [-.5,0], [2,1], [NaN,0], [Infinity,0], [-Infinity,0]]) {
    const frame = mock(0);
    frame.expressions.blink = input;
    assert.equal(outputExpressions(frame).blink, expected);
  }
});

test('T5 a first frame without a finite time is rejected', () => {
  for (const time of [NaN, Infinity, -Infinity]) {
    assert.equal(step(createState(), mock(time), fixedDt), null);
  }
  assert.equal(step(createState(), mock(0), fixedDt).state.lastTimestampMs, 0);
});

test('T2 turning the other way mirrors the motion within the same limits', () => {
  for (const axis of ['yaw', 'pitch']) {
    const right = trace(60, 2, axis, () => .35), left = trace(60, 2, axis, () => -.35);
    bones.forEach((bone, i) => {
      assert.ok(left[i].every(value => Math.abs(value) <= limits[i]));
      assert.ok(left[i].every((value, n) => value === -right[i][n]), bone);
    });
  }
  assert.deepEqual(step(createState(), mock(0,{x:-1}), fixedDt).translation, [-.1,0,0]);
  const atLimit = createState();
  atLimit.axes.neck[1] = { target:-.26, value:-.26, velocity:-1 };
  assert.equal(step(atLimit, mock(0,{yaw:-.35}), fixedDt).state.axes.neck[1].velocity, 0);
});

test('T2 the face never turns as far as the angle the owner called grotesque', () => {
  // 저장소 주인이 "45도 이상으로는 기괴해진다"고 본 그림(#4, 2027-01-01)에서 세 뼈가 돌아간 각도의 합. 약 64도다.
  const grotesque = Math.PI / 4 + Math.PI / 4 * (gains[1] + gains[2]) / gains[0];
  ['pitch', 'yaw', 'roll'].forEach((axis, i) => {
    for (const input of [4, -4]) {
      let state = createState(), face;
      for (let n = 0; n < 240; n++) {
        const out = step(state, mock(n, { [axis]:input }), 1/60);
        state = out.state;
        face = bones.reduce((sum, bone) => sum + out.rotation[bone][i], 0);
        assert.ok(Math.abs(face) < grotesque - .1, `${axis} ${input}: ${face}`);
      }
      assert.ok(face * input > 0);
    }
  });
});
