import { mouthAt, mouthCurve } from './mouth-curve.ts';
import type { VowelWeights } from '../control-core.ts';

export type Observe = (edge: 'first' | 'last', atMs: number | null) => void;
interface Source { stop(): void; elapsed(): number }
interface Playback {
  resume(): Promise<void>;
  decode(audio: ArrayBuffer): Promise<AudioBuffer>;
  start(buffer: AudioBuffer, observe: Observe): Source;
}
export interface Timing {
  id: string;
  backend: string;
  ttfbMs: number | null;
  firstPlaybackMs: number | null;
  cancelToLastMs: number | null;
}

const closed = (): VowelWeights => ({ aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 });

/** 여러 채널을 섞는다. 없으면 오른쪽에만 소리가 있는 파일에서 입이 움직이지 않는다. */
function mixDown(buffer: AudioBuffer): Float32Array {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  return channels[0].map((_, i) => channels.reduce((sum, channel) => sum + channel[i], 0) / channels.length);
}

/** 응답 헤더나 전체 다운로드가 끝난 시각과 구별해 첫 WAV 바이트를 읽은 시각을 남긴다. */
async function fetchSpeech(request: typeof fetch, text: string, signal: AbortSignal, id: string, first: (backend: string) => void) {
  const res = await request('/api/speech', {
    method: 'POST', mode: 'same-origin', redirect: 'error', signal,
    headers: { 'Content-Type': 'application/json', 'X-Utterance-Id': id },
    body: JSON.stringify({ text }),
  });
  const backend = res.headers.get('X-TTS-Backend');
  if (res.status !== 200 || !backend || res.headers.get('X-Utterance-Id') !== id || res.headers.get('Content-Type') !== 'audio/wav') {
    await res.body?.cancel();
    throw new Error(String(res.status));
  }
  const reader = res.body!.getReader();
  const chunks: Uint8Array[] = [];
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if (!chunks.length) first(backend);
    chunks.push(value);
  }
  return new Blob(chunks).arrayBuffer();
}

/** 본문이나 예외에 들어 있는 대본은 표시하지 않는다. 사용자에게는 다음에 할 수 있는 일만 알린다. */
function failure(error: unknown): string {
  if (error instanceof Error && error.message === '403') return '403 · 허용되지 않은 음성 요청입니다. 다른 엔진으로 재시도하지 않습니다.';
  if (error instanceof Error && error.message === '401') return '401 · 화면을 다시 열어 인증해 주세요.';
  return '502 · 음성을 재생할 수 없습니다. 발화 서버를 확인해 주세요.';
}

/** 파일과 합성 음성 모두 대기 자리가 하나다. 그래야 늦게 읽은 파일도 새 합성을 밀어내지 않는다. */
export function createSpeech(output: Playback, status: (text: string) => void, report: (value: Timing) => void,
  request = fetch, now = () => performance.now()) {
  let nextId = 0;
  let current: string | undefined;
  let pending: AbortController | undefined;
  let voice: { source: Source; curve: Float32Array } | undefined;
  let vowels = closed();

  /** 재생과 대기, 입 모양 분석 결과를 함께 비운다. 남겨 두면 다음 프레임에 이전 입 모양이 보인다. */
  function clear() {
    pending = undefined;
    voice = undefined;
    vowels = closed();
  }

  /** 연결을 끊는 순간에도 종료 콜백이 올 수 있다. 발화 번호부터 무효로 만든다. */
  function stop() {
    if (!current) return;
    current = undefined;
    pending?.abort();
    voice?.source.stop();
    clear();
    status('발화를 취소했습니다.');
  }

  /** 읽기와 디코딩은 각각 늦어질 수 있다. 두 경계 모두 통과한 현재 발화만 소리를 시작한다. */
  async function play(input: string | Blob) {
    stop();
    const id = String(++nextId);
    current = id;
    const started = now();
    const timing: Timing = { id, backend: '', ttfbMs: null, firstPlaybackMs: null, cancelToLastMs: null };
    const controller = new AbortController();
    pending = controller;
    let cancelled: number | undefined;
    controller.signal.addEventListener('abort', () => { cancelled = now(); });
    status(typeof input === 'string' ? '음성을 요청하는 중입니다.' : '파일을 읽는 중입니다.');

    /** 취소된 소리의 마지막 출력도 원래 번호에만 기록하고 새 발화 상태는 건드리지 않는다. */
    const observe: Observe = (edge, at) => {
      if (at !== null && edge === 'first') timing.firstPlaybackMs = Math.max(0, at - started);
      if (at !== null && edge === 'last' && cancelled !== undefined) timing.cancelToLastMs = Math.max(0, at - cancelled);
      if (timing.backend) report({ ...timing });
      if (current !== id) return;
      if (edge === 'first') status('재생 중입니다.');
      else {
        current = undefined;
        clear();
        status('재생이 끝났습니다.');
      }
    };

    try {
      const load = typeof input === 'string' ? fetchSpeech(request, input, controller.signal, id, backend => {
        if (current !== id) return;
        timing.backend = backend;
        timing.ttfbMs = now() - started;
        report({ ...timing });
      }) : input.arrayBuffer();
      // 브라우저가 출력을 허용하지 않으면 진행 중인 합성도 그만둔다.
      const ready = output.resume().catch(error => { controller.abort(); throw error; });
      const [audio] = await Promise.all([load, ready]);
      if (current !== id) return;
      const buffer = await output.decode(audio);
      if (current !== id) return;
      const curve = mouthCurve(mixDown(buffer), buffer.sampleRate);
      voice = { source: output.start(buffer, observe), curve };
    } catch (error) {
      if (current !== id) return;
      current = undefined;
      clear();
      status(typeof input === 'string' ? failure(error) : '이 파일은 재생할 수 없습니다.');
    }
  }

  return {
    speak: (text: string) => play(text),
    play: (file: Blob) => play(file),
    stop,
    /** 소리가 없는 동안은 마지막 분석값을 다시 쓰지 않는다. */
    vowels(): VowelWeights {
      if (voice) vowels.aa = mouthAt(voice.curve, voice.source.elapsed());
      return vowels;
    },
  };
}
