import meterCode from './output-meter.js?raw';
import type { Observe } from './speech.ts';

/** 출력 장치가 해당 샘플까지 도달한 뒤에만 성능 시계로 환산한다. 출력 시계를 못 읽으면 추측하지 않는다. */
async function outputTime(context: AudioContext, frame: number | null): Promise<number | null> {
  if (frame === null || !context.getOutputTimestamp) return null;
  const second = frame / context.sampleRate;
  const deadline = performance.now() + 2000;
  while (performance.now() < deadline) {
    const { contextTime, performanceTime } = context.getOutputTimestamp();
    if (performanceTime && contextTime !== undefined && contextTime >= second) {
      return performanceTime - (contextTime - second) * 1000;
    }
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  return null;
}

/** 실제 출력을 관찰하는 모듈을 한 번만 올린다. 발화마다 새로 불러오면 재생이 늦어진다. */
async function installMeter(context: AudioContext) {
  const url = URL.createObjectURL(new Blob([meterCode], { type: 'text/javascript' }));
  try {
    await context.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** 소스마다 다른 측정기를 쓴다. 취소 직후 다음 음성이 나와도 앞 음성의 끝에 섞이지 않는다. */
function start(context: AudioContext, buffer: AudioBuffer, observe: Observe) {
  const source = new AudioBufferSourceNode(context, { buffer });
  const meter = new AudioWorkletNode(context, 'output-meter', { outputChannelCount: [buffer.numberOfChannels] });
  source.connect(meter).connect(context.destination);
  source.onended = () => meter.port.postMessage('ended');
  let ordered = Promise.resolve();
  meter.port.onmessage = ({ data: { edge, frame } }) => {
    if (edge === 'last') {
      meter.port.close();
      meter.disconnect();
    }
    ordered = ordered.then(async () => observe(edge, await outputTime(context, frame)));
  };
  const started = context.currentTime;
  source.start();
  return {
    stop: () => source.stop(),
    elapsed: () => context.state === 'running' ? context.currentTime - context.outputLatency - started : 0,
  };
}

/** 클릭하는 순간 오디오를 허용받는다. 합성 응답을 기다렸다가 열면 브라우저가 재생을 막을 수 있다. */
export function createSpeaker() {
  let context: AudioContext;
  let ready: Promise<void> | undefined;
  return {
    async resume() {
      context ??= new AudioContext();
      ready ??= installMeter(context);
      await Promise.all([context.resume(), ready]);
    },
    decode: (audio: ArrayBuffer) => context.decodeAudioData(audio),
    start: (buffer: AudioBuffer, observe: Observe) => start(context, buffer, observe),
  };
}
