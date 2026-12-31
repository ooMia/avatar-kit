import type { EmotionTag, VowelWeights } from '../control-core.ts';

export const VOWELS: (keyof VowelWeights)[] = ['aa', 'ih', 'ou', 'ee', 'oh'];
export const EMOTIONS: EmotionTag[] = ['neutral', 'happy', 'angry', 'sad', 'relaxed', 'surprised'];

/** 모델의 표정 목록에서 이 검사가 읽는 부분. three-vrm의 VRMExpressionManager가 이 모양이다. */
export interface ExpressionList { getExpression(name: string): { overrideMouth: string } | null }

export function modelProblems(expressions: ExpressionList | undefined): string[] {
  return [];
}
