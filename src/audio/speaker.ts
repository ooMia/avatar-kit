import { mouthAt, mouthCurve } from './mouth-curve.ts';

interface Voice { source: AudioBufferSourceNode; startedAt: number; curve: Float32Array }

/**
 * 음성을 재생하고, 지금 들리는 소리에 맞춰 입을 얼마나 벌릴지 알려 준다. 한 번에 한 음성만 재생한다.
 * 없으면 소리와 입이 서로 다른 시계를 써서 점점 어긋난다.
 */
export function createSpeaker() {
  let context: AudioContext | undefined;
  let voice: Voice | undefined;
  let turn = 0; // 재생하거나 멈출 때마다 커진다. 늦게 준비된 옛 음성을 알아보는 번호다

  /** 소리와 입을 바로 멈춘다. 아직 준비 중인 음성도 나중에 재생되지 않는다. */
  function stop(): void {
    turn++;
    voice?.source.stop();
    voice = undefined;
  }

  return {
    stop,
    /** 음성 파일을 처음부터 재생한다. 읽을 수 없는 파일이면 오류를 던진다. 사용자가 누른 뒤에 불러야 브라우저가 소리를 허락한다. */
    async play(file: ArrayBuffer): Promise<void> {
      stop();
      const mine = turn;
      context ??= new AudioContext();
      const [buffer] = await Promise.all([context.decodeAudioData(file), context.resume()]);
      if (mine !== turn) return; // 준비하는 동안 다른 음성을 재생했거나 멈췄다

      const source = new AudioBufferSourceNode(context, { buffer });
      source.connect(context.destination);
      const curve = mouthCurve(mixDown(buffer), buffer.sampleRate); // 시간이 걸리므로 재생하기 전에 끝낸다
      source.start();
      voice = { source, startedAt: context.currentTime, curve };
    },
    /** 지금 귀에 들리는 순간의 입 모양(0~1). 재생이 잠시 멈춰 있으면 닫힌 입이다. */
    mouth(): number {
      if (!voice || context?.state !== 'running') return 0;
      return mouthAt(voice.curve, context.currentTime - context.outputLatency - voice.startedAt);
    },
  };
}

/** 여러 채널을 하나로 섞는다. 없으면 오른쪽에만 소리가 있는 파일에서 입이 움직이지 않는다. */
function mixDown(buffer: AudioBuffer): Float32Array {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  return channels[0].map((_, i) => channels.reduce((sum, channel) => sum + channel[i], 0) / channels.length);
}
