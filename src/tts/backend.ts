/** 합성 경로가 준비되기 전에는 발화를 거절한다. */
export function createBackend() {
  return { async synthesize() { throw new Error('unavailable'); } };
}
