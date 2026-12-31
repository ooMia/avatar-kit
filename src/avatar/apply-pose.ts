import { quaternionYXZ } from '../control-core.ts';
import type { ChainBone, ExpressionWeights } from '../control-core.ts';
import { EMOTIONS, VOWELS } from './model-check.ts';

const BONES: ChainBone[] = ['head', 'neck', 'upperChest'];
const MAX_DELTA_SEC = 1 / 30;

type Vector = [number, number, number];

/** 한 화면에 그릴 자세와 표정. 제어 코어의 결과를 모은 것이다. */
export interface Pose {
  rotation: Record<ChainBone, Vector>; // 축별 회전(rad)
  translation: Vector;                 // 머리 이동(m)
  expressions: ExpressionWeights;
}

export type BoneName = ChainBone | 'spine' | 'chest';

/** 여기서 쓰는 모델의 기능. 화면 없이도 시험할 수 있게 three-vrm에서 쓰는 부분만 적는다. */
export interface Avatar {
  bone(name: BoneName): { quaternion: { set(x: number, y: number, z: number, w: number): unknown } } | null;
  leverM: number; // 허리뼈와 가슴뼈에서 머리뼈까지의 높이를 더한 값. 기울기 1rad에 머리가 옮겨 가는 거리다
  setExpression(name: string, weight: number): void;
  update(deltaSec: number): void;
}

/**
 * 자세와 표정을 모델에 넣고 한 번 갱신한다. 모두 기본 자세에서 새로 정하므로 여러 번 불러도 쌓이지 않는다.
 * 갱신은 반드시 마지막이다. 갱신한 뒤에 넣은 값은 다음 화면에야 보인다.
 */
export function applyPose(avatar: Avatar, pose: Pose, deltaSec: number): void {
  for (const name of BONES) avatar.bone(name)?.quaternion.set(...quaternionYXZ(pose.rotation[name]));

  const { vowels, blink, emotion } = pose.expressions;
  for (const name of VOWELS) avatar.setExpression(name, vowels[name]);
  avatar.setExpression('blink', blink);
  // 입력에 없는 감정도 0으로 적는다. 적지 않으면 방금 끝난 웃음이 얼굴에 남는다.
  for (const name of EMOTIONS) avatar.setExpression(name, emotion[name] ?? 0);

  avatar.update(limitDelta(deltaSec));
}

/** 머리카락과 옷의 흔들림에 넘기는 시간을 1/30초까지로 줄인다. 없으면 탭을 오래 떠났다 돌아올 때 머리카락이 튄다. */
function limitDelta(deltaSec: number): number {
  return Number.isFinite(deltaSec) ? Math.max(0, Math.min(deltaSec, MAX_DELTA_SEC)) : 0;
}
