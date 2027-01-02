// Web Audio 렌더 스레드에서 발화마다 새로 만든다. 무음 구간은 첫 소리와 마지막 소리에서 뺀다.
class OutputMeter extends AudioWorkletProcessor {
  constructor() {
    super();
    // 소스가 끝났다는 통지는 마지막 샘플을 보고할 계기일 뿐 그 샘플의 시각은 아니다.
    this.port.onmessage = () => {
      this.port.postMessage({ edge: 'last', frame: this.last ?? null });
      this.done = true;
    };
  }

  /** 원래 파형을 그대로 통과시키고 소리가 있는 양 끝 프레임만 기억한다. 블록 길이는 고정하지 않는다. */
  process([input], [output]) {
    if (this.done) return false;
    let first = Infinity, last = -1;
    for (let c = 0; c < input.length; c++) {
      output[c].set(input[c]);
      for (let i = 0; i < input[c].length; i++) {
        if (input[c][i] !== 0) {
          first = Math.min(first, i);
          last = Math.max(last, i);
        }
      }
    }
    if (last >= 0) {
      if (this.last === undefined) this.port.postMessage({ edge: 'first', frame: currentFrame + first });
      this.last = currentFrame + last;
    }
    return true;
  }
}

registerProcessor('output-meter', OutputMeter);
