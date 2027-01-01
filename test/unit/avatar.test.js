// 모델에 어떤 값을 어떤 순서로 넘기는지만 본다. 화면이 정말 바뀌는지는 tools/app/check-view.js가 픽셀로 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPose } from '../../src/avatar/apply-pose.ts';
import { leanRotation, MAX_LEAN_RAD } from '../../src/avatar/lean.ts';
import { modelProblems } from '../../src/avatar/model-check.ts';
import { quaternionYXZ } from '../../src/control-core.ts';

const VOWELS = ['aa', 'ih', 'ou', 'ee', 'oh'];

/** 받은 값을 순서대로 적어 두는 가짜 모델. missing에 적은 뼈는 없는 것으로 한다. */
function recorder(missing = []) {
  const calls = [];
  return {
    calls,
    leverM: 0.5,
    bone: name => (missing.includes(name) ? null : { quaternion: { set: (...q) => calls.push([name, q]) } }),
    setExpression: (name, weight) => calls.push([name, weight]),
    update: deltaSec => calls.push(['update', deltaSec]),
  };
}
const pose = (change = {}) => ({
  rotation: { head: [0.1, 0.2, 0.3], neck: [0.01, 0.02, 0.03], upperChest: [0, 0.05, 0] },
  translation: [0, 0, 0],
  expressions: { vowels: { aa: 0.1, ih: 0.2, ou: 0.3, ee: 0.4, oh: 0.5 }, blink: 0.6, emotion: { happy: 0.7 } },
  ...change,
});
const valueOf = (calls, name) => calls.find(call => call[0] === name)?.[1];

test('each vowel, blink and emotion weight reaches the expression of the same name', () => {
  const avatar = recorder();
  applyPose(avatar, pose(), 0.01);
  const names = [...VOWELS, 'blink', 'happy'];
  assert.deepEqual(names.map(name => valueOf(avatar.calls, name)), [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7]);
});

test('an emotion that is no longer given goes back to zero', () => {
  const avatar = recorder();
  applyPose(avatar, pose(), 0.01);
  for (const name of ['neutral', 'angry', 'sad', 'relaxed', 'surprised']) assert.equal(valueOf(avatar.calls, name), 0, name);
});

test('head, neck and chest each get their own rotation', () => {
  const avatar = recorder();
  const { rotation } = pose();
  applyPose(avatar, pose(), 0.01);
  for (const bone of ['neck', 'upperChest']) assert.deepEqual(valueOf(avatar.calls, bone), quaternionYXZ(rotation[bone]));
  near(valueOf(avatar.calls, 'head'), quaternionYXZ(rotation.head));
});

const near = (actual, expected) => actual.forEach((value, i) => assert.equal(Math.abs(value - expected[i]) < 1e-9, true, `${actual} ≠ ${expected}`));
/** 쿼터니언 v로 점을 돌린다. */
function turn([x, y, z, w], [a, b, c]) {
  const [tx, ty, tz] = [2 * (y * c - z * b), 2 * (z * a - x * c), 2 * (x * b - y * a)];
  return [a + w * tx + y * tz - z * ty, b + w * ty + z * tx - x * tz, c + w * tz + x * ty - y * tx];
}
/** 허리부터 머리까지 이어 돌린 뒤 얼굴 앞쪽과 정수리 쪽이 향하는 방향. */
function facing(calls) {
  const chain = ['head', 'neck', 'upperChest', 'chest', 'spine'].map(name => valueOf(calls, name)).filter(Boolean);
  return [[0, 0, 1], [0, 1, 0]].flatMap(axis => chain.reduce((v, q) => turn(q, v), axis));
}

test('leaning the body does not change where the face points, with or without the optional bones', () => {
  for (const missing of [[], ['chest'], ['upperChest'], ['neck'], ['chest', 'upperChest', 'neck']]) {
    const [still, leaning] = [recorder(missing), recorder(missing)];
    applyPose(still, pose(), 0.01);
    applyPose(leaning, pose({ translation: [0.05, 0, 0.03] }), 0.01);
    assert.deepEqual(valueOf(leaning.calls, 'spine'), leanRotation([0.05, 0, 0.03], 0.5));
    if (!missing.includes('chest')) assert.deepEqual(valueOf(leaning.calls, 'chest'), leanRotation([0.05, 0, 0.03], 0.5));
    near(facing(leaning.calls), facing(still.calls));
  }
});

/** 기울기의 크기(rad)와, 똑바로 선 막대의 끝이 기우는 방향. */
const angleOf = ([x, y, z, w]) => 2 * Math.atan2(Math.hypot(x, y, z), w);
const tip = q => turn(q, [0, 1, 0]);

test('the body leans toward the signal, and small signals are followed almost fully', () => {
  for (const [x, z] of [[0.01, 0], [-0.01, 0], [0, 0.01], [0, -0.01], [0.006, 0.008]]) {
    const lean = leanRotation([x, 0, z], 0.5);
    const ratio = angleOf(lean) * 0.5 / 0.01; // 기울기 × 0.5m = 옮겨 간 거리
    assert.equal(ratio > 0.97 && ratio <= 1, true, `${ratio}`);
    const [tx, , tz] = tip(lean);
    near([tx / Math.hypot(tx, tz), tz / Math.hypot(tx, tz)], [x / 0.01, z / 0.01]);
  }
});

test('the lean grows with the signal but never passes its limit, also diagonally', () => {
  const angles = [0.01, 0.03, 0.05, 0.1, 10].map(d => angleOf(leanRotation([d, 0, d], 0.5)));
  for (const [i, angle] of angles.entries()) assert.equal(angle > (angles[i - 1] ?? 0) && angle <= MAX_LEAN_RAD + 1e-9, true, `${angles}`);
});

test('no sideways signal means no lean, and moving up or down is ignored', () => {
  for (const translation of [[0, 0, 0], [0, 0.1, 0], [0, -0.1, 0], [NaN, 0, 0]]) assert.deepEqual(leanRotation(translation, 0.5), [0, 0, 0, 1]);
});

test('a model without the optional chest bone still gets everything else', () => {
  const avatar = recorder(['upperChest']);
  assert.doesNotThrow(() => applyPose(avatar, pose(), 0.01));
  assert.notEqual(valueOf(avatar.calls, 'head'), undefined);
  assert.equal(valueOf(avatar.calls, 'aa'), 0.1);
});

test('the model is updated once, after every value is in place', () => {
  const avatar = recorder();
  applyPose(avatar, pose(), 0.01);
  assert.equal(avatar.calls.length > 1, true);
  assert.deepEqual(avatar.calls.map(([name]) => name).indexOf('update'), avatar.calls.length - 1);
});

test('hair and clothes never receive more than 1/30 second, a negative time or a time that is not a number', () => {
  for (const [given, expected] of [[0.01, 0.01], [1 / 30, 1 / 30], [10, 1 / 30], [-1, 0], [NaN, 0], [Infinity, 0]]) {
    const avatar = recorder();
    applyPose(avatar, pose(), given);
    assert.equal(valueOf(avatar.calls, 'update'), expected, String(given));
  }
});

/** 표정 이름마다 overrideMouth를 적은 가짜 표정 목록. three-vrm처럼 없는 표정에는 null을 준다. */
const list = overrides => ({ getExpression: name => (name in overrides ? { overrideMouth: overrides[name] } : null) });
const allVowels = Object.fromEntries(VOWELS.map(name => [name, 'none']));

test('a model with all five vowels passes, even without emotions', () => {
  assert.deepEqual(modelProblems(list(allVowels)), []);
  assert.deepEqual(modelProblems(list({ ...allVowels, happy: 'none' })), []);
});

test('a model that lacks a vowel is rejected by name', () => {
  for (const vowel of VOWELS) {
    const { [vowel]: _, ...rest } = allVowels;
    const problems = modelProblems(list(rest));
    assert.equal(problems.length, 1);
    assert.match(problems[0], new RegExp(`^${vowel}:`));
  }
  assert.equal(modelProblems(undefined).length, 5);
});

test('a model whose emotion hides the speaking mouth is rejected by name', () => {
  for (const emotion of ['neutral', 'happy', 'angry', 'sad', 'relaxed', 'surprised']) {
    for (const override of ['blend', 'block']) {
      const problems = modelProblems(list({ ...allVowels, [emotion]: override }));
      assert.equal(problems.length, 1);
      assert.match(problems[0], new RegExp(`^${emotion}:.*${override}`));
    }
  }
});
