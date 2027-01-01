/** 음성을 재생하고 지금 입을 얼마나 벌릴지 알려 준다. */
export function createSpeaker() {
  return {
    async play(wav: ArrayBuffer): Promise<void> {},
    stop(): void {},
    mouth: (): number => 0,
  };
}
