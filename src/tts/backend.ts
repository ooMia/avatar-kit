import { fixtureTone, readWav } from './wav.ts';
import { windowsVoice } from './windows.ts';

export class CommercialDenied extends Error {}

type Input = { text: string; voiceId: string; signal: AbortSignal };
type Engine = { engine_id: string; license?: { commercial_use: string; credit_required: boolean } };

// 내부 시험음만 allow다. 운영체제 음성의 상업 이용 권리는 확인하지 않았다.
const LOCAL_ENGINES: Engine[] = [
  { engine_id: 'fixture', license: { commercial_use: 'allow', credit_required: false } },
  { engine_id: 'windows_ko', license: { commercial_use: 'unknown', credit_required: false } },
];

/** 전송 길이 헤더를 믿지 않고 읽은 양을 제한한다. 잘못된 응답이 서버 메모리를 채우지 못하게 한다. */
async function readLimited(response: Response, limit: number): Promise<ArrayBuffer> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of response.body!) {
    total += chunk.length;
    if (total > limit) throw new Error('oversized response');
    chunks.push(chunk);
  }
  return new Blob(chunks).arrayBuffer();
}

/** 승인 목록만으로는 현재 엔진의 권리를 알 수 없다. 고지가 필요한 엔진도 근거와 고지를 연결하기 전까지 보류한다. */
function requireApproval(engines: Engine[], engine: string) {
  const matches = engines.filter(item => item.engine_id === engine);
  const license = matches[0]?.license;
  if (matches.length !== 1 || license?.commercial_use !== 'allow' || license.credit_required !== false) {
    throw new CommercialDenied();
  }
}

/** 컨트롤러 주소와 인증은 서버가 정한다. 브라우저의 요청 헤더, 옵션, 리다이렉트로 인증 정보가 다른 곳으로 가지 않는다. */
function controller(token: string, request: typeof fetch) {
  if (!token) throw new Error('TTS_CONTROLLER_TOKEN required');
  return async ({ text, voiceId, signal }: Input) => {
    const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    const options = { headers, redirect: 'error' as const, signal };
    const base = 'http://127.0.0.1:9880';
    const response = await request(base + '/api/engines', { ...options, method: 'GET' });
    if (response.status !== 200) {
      await response.body?.cancel();
      throw new Error('catalog unavailable');
    }
    const catalog = JSON.parse(new TextDecoder().decode(await readLimited(response, 1024 * 1024)));
    requireApproval(catalog.engines, voiceId);
    signal.throwIfAborted();
    return request(base + '/v1/synthesize', {
      ...options, method: 'POST', body: JSON.stringify({ text, engine: voiceId }),
    });
  };
}

/** 로컬 음성도 같은 응답 검사를 받는다. fixture의 allow는 오직 이 코드가 직접 만든 시험음에만 해당한다. */
function local(korean: typeof windowsVoice) {
  return async ({ text, voiceId, signal }: Input) => {
    const bytes = voiceId === 'fixture' ? fixtureTone() : await korean(text, signal);
    return new Response(bytes, { headers: { 'Content-Type': 'audio/wav', 'X-TTS-Engine': voiceId } });
  };
}

/** 서버가 고른 엔진과 다른 응답은 폐기한다. 403이나 502에서 다른 목소리로 다시 요청하지 않는다. */
async function checkedAudio(response: Response, voiceId: string) {
  if (response.status !== 200 || response.headers.get('X-TTS-Engine') !== voiceId
      || response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'audio/wav') {
    await response.body?.cancel();
    if (response.status === 403) throw new CommercialDenied();
    throw new Error('unexpected synthesis response');
  }
  return readWav(await readLimited(response, 16 * 1024 * 1024));
}

/** 서버 설정 하나로 합성기를 고른다. 오타나 허용 목록 누락으로 미승인 엔진을 대신 호출하지 않는다. */
export function createBackend(env: NodeJS.ProcessEnv, request = fetch, korean = windowsVoice) {
  const name = env.TTS_BACKEND ?? 'fixture';
  if (!['fixture', 'controller', 'windows_ko'].includes(name)) throw new Error('unknown TTS_BACKEND');
  const engine = name === 'controller' ? env.TTS_ENGINE : name;
  if (!engine) throw new Error('TTS_ENGINE required');
  // 같은 이름의 엔진이라도 컨트롤러에는 로컬 시험용 허가를 물려주지 않는다.
  const defaults = name === 'controller' ? [] : [name];
  const allowed = env.TTS_ALLOWED_ENGINES?.split(',').map(id => id.trim()) ?? defaults;
  const commercialOnly = env.NODE_ENV === 'production' || env.TTS_COMMERCIAL_ONLY !== 'false';
  const send = name === 'controller' ? controller(env.TTS_CONTROLLER_TOKEN ?? '', request) : local(korean);
  return {
    name, engine,
    /** 음성을 받기 전후로 취소 신호를 검사한다. 늦게 끝난 백엔드 결과가 연결로 돌아가는 것을 막는다. */
    async synthesize(input: Input) {
      const { voiceId, signal } = input;
      if (voiceId !== engine || !allowed.includes(voiceId)) throw new CommercialDenied();
      if (name !== 'controller' && commercialOnly) requireApproval(LOCAL_ENGINES, voiceId);
      signal.throwIfAborted();
      const sound = await checkedAudio(await send(input), voiceId);
      signal.throwIfAborted();
      return sound;
    },
  };
}
