/** 발화를 시작하기 전의 기본 상태. */
export function createSpeech() {
  return {
    async speak() {},
    async play() {},
    stop() {},
    vowels: () => ({ aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 }),
  };
}
