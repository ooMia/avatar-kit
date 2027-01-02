import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CommercialDenied, createBackend } from './backend.ts';

/** 브라우저의 기본 인증 창만 쓴다. 대본과 인증값을 오류 응답에 되돌려 주지 않는다. */
function fail(res: ServerResponse, status: number, code: string) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: { code } }));
}

/** 쿠키나 전달받은 Host를 근거로 출처를 허용하지 않는다. 같은 포트의 로컬 화면에서 보낸 요청만 받는다. */
function authenticate(req: IncomingMessage, res: ServerResponse, expected: Buffer) {
  const host = '127.0.0.1:' + req.socket.localPort;
  const origin = req.headers.origin;
  if (req.headers.host !== host || ((req.method === 'POST' || origin !== undefined) && origin !== 'http://' + host)) {
    fail(res, 403, 'origin_denied');
    return false;
  }
  const provided = Buffer.from(req.headers.authorization ?? '');
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    res.setHeader('WWW-Authenticate', 'Basic realm="Avatar Kit"');
    fail(res, 401, 'authentication_required');
    return false;
  }
  return true;
}

/** 문장만 받는다. 본문 전체와 문장 길이를 따로 제한해 추가 필드나 긴 요청이 합성기로 넘어가지 않게 한다. */
async function readText(req: IncomingMessage, res: ServerResponse) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    return fail(res, 415, 'json_required');
  }
  let bytes = Buffer.alloc(0);
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    if (bytes.length + chunk.length > 4096) return fail(res, 413, 'too_large');
    bytes = Buffer.concat([bytes, chunk]);
  }
  let body;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return fail(res, 400, 'invalid_json');
  }
  if (typeof body?.text !== 'string' || !body.text.trim()) return fail(res, 400, 'invalid_text');
  if (Object.keys(body).length !== 1) return fail(res, 400, 'unknown_field');
  if (body.text.length > 500) return fail(res, 413, 'too_large');
  return body.text;
}

/** 화면과 합성 경로 모두 같은 인증으로 보호한다. 요청 연결이 닫히면 합성 중에도 즉시 신호를 보낸다. */
export function createBff(env: NodeJS.ProcessEnv, request = fetch) {
  if (!env.AVATAR_BFF_PASSWORD?.trim() || env.AVATAR_BFF_PASSWORD === env.TTS_CONTROLLER_TOKEN) {
    throw new Error('distinct AVATAR_BFF_PASSWORD required');
  }
  const expected = Buffer.from('Basic ' + Buffer.from('avatar:' + env.AVATAR_BFF_PASSWORD).toString('base64'));
  const backend = createBackend(env, request);
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "connect-src 'self' blob: data:; form-action 'none'; base-uri 'none'");
    if (!authenticate(req, res, expected)) return;
    if (req.url !== '/api/speech') return next();
    if (req.method !== 'POST') return fail(res, 405, 'post_required');
    const id = req.headers['x-utterance-id'];
    if (typeof id !== 'string' || !/^[1-9][0-9]{0,15}$/.test(id)) return fail(res, 400, 'invalid_id');
    const client = new AbortController();
    res.once('close', () => { if (!res.writableFinished) client.abort(); });
    try {
      const text = await readText(req, res);
      if (!text) return;
      const signal = AbortSignal.any([client.signal, AbortSignal.timeout(30000)]);
      const sound = await backend.synthesize({ text, voiceId: backend.engine, signal });
      if (res.destroyed) return;
      res.writeHead(200, {
        'Content-Type': 'audio/wav', 'X-TTS-Engine': backend.engine,
        'X-TTS-Backend': backend.name, 'X-Utterance-Id': id,
      });
      res.end(new Uint8Array(sound.audio));
    } catch (error) {
      if (res.destroyed) return;
      if (error instanceof CommercialDenied) return fail(res, 403, 'commercial_use_denied');
      fail(res, 502, 'synthesis_failed');
    }
  };
}
