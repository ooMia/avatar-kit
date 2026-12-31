import type { ChainBone, ExpressionWeights } from '../control-core.ts';

type Vector = [number, number, number];

/** 한 화면에 그릴 자세와 표정. 제어 코어의 결과를 모은 것이다. */
export interface Pose {
  rotation: Record<ChainBone, Vector>; // 축별 회전(rad)
  translation: Vector;                 // 머리 이동(m)
  expressions: ExpressionWeights;
}

/** 여기서 쓰는 모델의 기능. 화면 없이도 시험할 수 있게 three-vrm에서 쓰는 부분만 적는다. */
export interface Avatar {
  bone(name: ChainBone): { quaternion: { set(x: number, y: number, z: number, w: number): unknown } } | null;
  moveHead(offset: Vector): void;
  setExpression(name: string, weight: number): void;
  update(deltaSec: number): void;
}

export function applyPose(avatar: Avatar, pose: Pose, deltaSec: number): void {
  avatar.update(deltaSec);
}
