// HTTP fixture 출처: ooMia/korean-tts-kit@717466a7ce6bf63de1f36a8400be399d4a9882b7
// docs/avatar-integration-contract.md, 2027-01-02 조회. allow는 이 시험만의 가정이다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { createBff } from '../../src/tts/bff.ts';
import { createBackend } from '../../src/tts/backend.ts';

const password = randomBytes(24).toString('hex');
const token = randomBytes(24).toString('hex');
const auth = 'Basic ' + Buffer.from('avatar:' + password).toString('base64');
const controller = {
  TTS_BACKEND: 'controller', TTS_ENGINE: 'sample', TTS_ALLOWED_ENGINES: 'other,sample', TTS_CONTROLLER_TOKEN: token,
};
const entry = (commercial_use = 'allow') => ({ engine_id: 'sample', license: { commercial_use, credit_required: false } });

/** 한 샘플짜리 PCM16 WAV. 실제 음성이나 외부 파일을 시험에 싣지 않는다. */
function wav() {
  return Buffer.from('524946462600000057415645666d74201000000001000100c05d000080bb00000200100064617461020000003412', 'hex');
}

/** 컨트롤러의 두 경로에서 본 요청만 메모리에 남긴다. 인증값 자체는 실패 로그에도 남기지 않는다. */
function upstream({ engines = [entry()], engine = 'sample', status = 200, type = 'audio/wav', body = wav() } = {}) {
  const calls = [];
  const request = async (url, init) => {
    const headers = new Headers(init.headers);
    calls.push({
      url, method: init.method, redirect: init.redirect,
      serverAuth: headers.get('Authorization') === 'Bearer ' + token,
      cookie: headers.has('Cookie'), body: init.body && JSON.parse(init.body),
    });
    if (url.endsWith('/api/engines')) return Response.json({ engines });
    if (status !== 200) return Response.json({ error: { code: 'commercial_use_denied', message: 'PRIVATE' } }, { status });
    return new Response(body, { headers: { 'Content-Type': type, ...(engine && { 'X-TTS-Engine': engine }) } });
  };
  return { calls, request };
}

/** 브라우저 쪽 HTTP 요청도 실제로 보낸다. 함수를 직접 부르면 Origin 누락과 연결 종료를 놓친다. */
async function serve(t, env = {}, request) {
  const bff = createBff({ AVATAR_BFF_PASSWORD: password, ...env }, request);
  const server = createServer((req, res) => bff(req, res, () => res.end('page')));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  const send = ({ path = '/api/speech', method = 'POST', headers, body = '{"text":"안녕하세요"}', signal } = {}) => {
    const fields = new Headers({ Origin: origin, Authorization: auth, 'Content-Type': 'application/json', 'X-Utterance-Id': '42' });
    for (const [name, value] of Object.entries(headers ?? {})) {
      if (value === null) fields.delete(name);
      else fields.set(name, value);
    }
    return fetch(origin + path, { method, signal, headers: fields, body: method === 'POST' ? body : undefined });
  };
  return send;
}

test('only the authenticated local origin can reach speech, without CORS opt-in', async t => {
  const fake = upstream();
  const send = await serve(t, controller, fake.request);
  for (const headers of [{ Authorization: null }, { Authorization: 'Basic invalid' }]) {
    assert.equal((await send({ headers })).status, 401);
  }
  const home = await send({ path: '/', method: 'GET', headers: { Origin: null, Authorization: null } });
  assert.equal(home.status, 401);
  assert.match(home.headers.get('www-authenticate'), /^Basic /);
  assert.equal(await (await send({ path: '/', method: 'GET', headers: { Origin: null } })).text(), 'page');
  for (const Origin of [null, 'null', 'https://example.org', 'http://127.0.0.1:1']) {
    const res = await send({ headers: { Origin } });
    assert.equal(res.status, 403);
    assert.equal(res.headers.has('access-control-allow-origin'), false);
  }
  assert.equal((await send({ method: 'OPTIONS' })).status, 405);
  assert.equal((await send({ method: 'GET' })).status, 405);
  assert.equal(fake.calls.length, 0);
});

test('refuses absent credentials and unrecognised backends instead of starting open', () => {
  for (const env of [{}, { AVATAR_BFF_PASSWORD: '' }, { AVATAR_BFF_PASSWORD: password, TTS_BACKEND: 'oops' },
    { ...controller, AVATAR_BFF_PASSWORD: password, TTS_CONTROLLER_TOKEN: '' }]) {
    assert.throws(() => createBff(env));
  }
});

test('rejects invalid input, oversized text and client selection of engine or options before synthesis', async t => {
  const fake = upstream();
  const send = await serve(t, controller, fake.request);
  for (const body of ['{', 'null', '{}', '{"text":5}', '{"text":" "}', '{"text":"hi","engine":"other"}',
    '{"text":"hi","options":{}}', '{"text":"hi","emotionTag":"happy"}']) {
    assert.equal((await send({ body })).status, 400);
  }
  for (const id of [null, '0', 'not-an-id']) assert.equal((await send({ headers: { 'X-Utterance-Id': id } })).status, 400);
  assert.equal((await send({ headers: { 'Content-Type': 'text/plain' } })).status, 415);
  assert.equal((await send({ body: JSON.stringify({ text: 'a'.repeat(501) }) })).status, 413);
  assert.equal((await send({ body: 'a'.repeat(5000) })).status, 413);
  assert.equal(fake.calls.length, 0);
});

test('the allow fixture alone returns a deterministic tone and WAV measurements', async t => {
  const send = await serve(t);
  const res = await send();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('X-TTS-Backend'), 'fixture');
  assert.equal(res.headers.get('X-TTS-Engine'), 'fixture');
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  const sound = await createBackend({ TTS_BACKEND: 'fixture' }).synthesize({ text: '테스트', voiceId: 'fixture', signal: new AbortController().signal });
  assert.equal(sound.sampleRate, 24000);
  assert.equal(sound.durationSec, 2);
  assert.equal(bytes.equals(Buffer.from(sound.audio)), true);
  assert.equal(bytes.readInt16LE(46) !== 0, true);
});

test('BFF pins the controller, authorizes server-side and sends only text and engine', async t => {
  const fake = upstream();
  const send = await serve(t, controller, fake.request);
  const res = await send({ headers: { Cookie: 'ignored', 'X-TTS-Engine': 'other' } });
  assert.equal(res.status, 200);
  assert.deepEqual(fake.calls, [
    { url: 'http://127.0.0.1:9880/api/engines', method: 'GET', redirect: 'error', serverAuth: true, cookie: false, body: undefined },
    { url: 'http://127.0.0.1:9880/v1/synthesize', method: 'POST', redirect: 'error', serverAuth: true, cookie: false, body: { text: '안녕하세요', engine: 'sample' } },
  ]);
  assert.equal(res.headers.get('X-Utterance-Id'), '42');
  assert.equal(res.headers.get('X-TTS-Engine'), 'sample');
  assert.equal(res.headers.get('X-TTS-Backend'), 'controller');
  assert.equal(res.headers.get('content-type'), 'audio/wav');
  assert.match(res.headers.get('cache-control'), /no-store/);
  assert.equal(JSON.stringify([...res.headers]).includes(token), false);
  assert.equal(wav().equals(Buffer.from(await res.arrayBuffer())), true);
});

test('commercial mode defaults closed for missing, unknown, duplicate and unlisted engines', async t => {
  for (const engines of [[], [entry('unknown')], [entry('disallow')], [entry(), entry()], [{ engine_id: 'sample' }],
    [{ ...entry(), license: { commercial_use: 'allow', credit_required: true } }]]) {
    const fake = upstream({ engines });
    const send = await serve(t, controller, fake.request);
    const res = await send();
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error.code, 'commercial_use_denied');
    assert.equal(fake.calls.length, 1);
  }
  for (const allowed of ['', undefined, 'sample2']) {
    const fake = upstream();
    const send = await serve(t, { ...controller, TTS_ALLOWED_ENGINES: allowed }, fake.request);
    assert.equal((await send()).status, 403);
    assert.equal(fake.calls.length, 0);
  }
});

test('the temporary Korean voice stays blocked by default and on malformed flags', async t => {
  for (const flag of [undefined, 'true', 'False', '0']) {
    const send = await serve(t, { TTS_BACKEND: 'windows_ko', TTS_COMMERCIAL_ONLY: flag, TTS_ALLOWED_ENGINES: 'windows_ko' });
    assert.equal((await send()).status, 403);
  }
});

test('missing or wrong engine, wrong MIME, invalid WAV or partial response releases no audio', async t => {
  for (const options of [{ engine: '' }, { engine: 'other' }, { type: 'text/plain' }, { body: 'PRIVATE' }, { status: 206 }]) {
    const fake = upstream(options);
    const send = await serve(t, controller, fake.request);
    const res = await send();
    assert.equal(res.status, 502);
    assert.deepEqual(await res.json(), { error: { code: 'synthesis_failed' } });
    assert.equal(fake.calls.length, 2);
  }
});

test('403 and 502 do not trigger retries or reflect a private upstream message', async t => {
  for (const status of [403, 502]) {
    const fake = upstream({ status });
    const send = await serve(t, controller, fake.request);
    const res = await send();
    assert.equal(res.status, status);
    const value = await res.text();
    assert.equal(value.includes('PRIVATE'), false);
    assert.equal(JSON.parse(value).error.code, status === 403 ? 'commercial_use_denied' : 'synthesis_failed');
    assert.equal(fake.calls.length, 2);
  }
  const send = await serve(t, controller, async () => { throw new Error('PRIVATE'); });
  const res = await send();
  assert.equal(res.status, 502);
  assert.equal((await res.text()).includes('PRIVATE'), false);
});

test('closing the browser request aborts the in-flight controller call', async t => {
  const ready = Promise.withResolvers();
  const stopped = Promise.withResolvers();
  const send = await serve(t, controller, (url, { signal }) => {
    if (url.endsWith('/api/engines')) return Response.json({ engines: [entry()] });
    signal.addEventListener('abort', () => stopped.resolve(true));
    ready.resolve(true);
    return stopped.promise.then(() => new Response());
  });
  const client = new AbortController();
  const done = send({ signal: client.signal }).then(() => false, () => false);
  assert.equal(await Promise.race([ready.promise, done]), true);
  client.abort();
  const timer = setTimeout(() => stopped.resolve(false), 1500);
  assert.equal(await stopped.promise, true);
  clearTimeout(timer);
  await done;
});
