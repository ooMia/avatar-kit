import type { EmotionTag, VowelWeights } from '../control-core.ts';

export const VOWELS: (keyof VowelWeights)[] = ['aa', 'ih', 'ou', 'ee', 'oh'];
export const EMOTIONS: EmotionTag[] = ['neutral', 'happy', 'angry', 'sad', 'relaxed', 'surprised'];

/** 모델의 표정 목록에서 이 검사가 읽는 부분. three-vrm의 VRMExpressionManager가 이 모양이다. */
export interface ExpressionList { getExpression(name: string): { overrideMouth: string } | null }

/**
 * 말하는 입을 보여 줄 수 없는 모델인지 보고, 이유를 모두 돌려준다. 문제가 없으면 빈 목록이다.
 * 없으면 three-vrm이 없는 표정을 조용히 무시해서, 입이 움직이지 않는 이유를 알 수 없다.
 * overrideMouth가 none이 아닌 감정은 켜는 순간 말하는 입 모양을 줄이거나 없앤다.
 */
export function modelProblems(expressions: ExpressionList | undefined): string[] {
  const find = (name: string) => expressions?.getExpression(name) ?? null;
  return [
    ...VOWELS.filter(name => !find(name)).map(name => `${name}: 이 입 모양이 모델에 없음`),
    ...EMOTIONS.filter(name => (find(name)?.overrideMouth ?? 'none') !== 'none')
      .map(name => `${name}: 이 감정을 켜면 말하는 입이 가려짐 (overrideMouth가 ${find(name)!.overrideMouth})`),
  ];
}
