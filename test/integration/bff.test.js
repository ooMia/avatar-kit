// HTTP fixture 출처: ooMia/korean-tts-kit@717466a7ce6bf63de1f36a8400be399d4a9882b7
// docs/avatar-integration-contract.md, 2027-01-02 조회. allow는 이 시험만의 가정이다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { createBff } from '../../src/tts/bff.ts';
import { createBackend } from '../../src/tts/backend.ts';
import { readWav } from '../../src/tts/wav.ts';
import { serveApp } from '../../tools/app/serve.js';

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
      cookie: headers.has('Cookie'), body: init.body && JSON.parse(init.body), mime: headers.get('Content-Type'),
    });
    if (url.endsWith('/api/engines')) return Response.json({ engines });
    if (status >= 400) return Response.json({ error: { code: 'commercial_use_denied', message: 'PRIVATE' } }, { status });
    return new Response(body, { status, headers: { ...(type && { 'Content-Type': type }), ...(engine && { 'X-TTS-Engine': engine }) } });
  };
  return { calls, request };
}

/** 브라우저 쪽 HTTP 요청도 실제로 보낸다. 함수를 직접 부르면 Origin 누락과 연결 종료를 놓친다. */
async function serve(t, env = {}, request) {
  const bff = createBff({ AVATAR_BFF_PASSWORD: password, ...env }, request);
  const closed = Promise.withResolvers();
  const server = createServer((req, res) => {
    res.once('close', () => closed.resolve());
    return bff(req, res, () => res.end('page'));
  });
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
    return fetch(origin + path, { method, signal: signal ?? AbortSignal.timeout(3000), headers: fields, body: method === 'POST' ? body : undefined });
  };
  send.origin = origin;
  send.closed = closed.promise;
  return send;
}

test('only the authenticated local origin can reach speech, without CORS opt-in', async t => {
  const fake = upstream();
  const send = await serve(t, controller, fake.request);
  const wrong = 'Basic ' + Buffer.from('avatar:' + randomBytes(24).toString('hex')).toString('base64');
  for (const headers of [{ Authorization: null }, { Authorization: 'Basic invalid' }, { Authorization: wrong }]) {
    const res = await send({ headers });
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('Content-Type'), 'application/json');
    assert.equal((await res.json()).error.code, 'authentication_required');
  }
  const home = await send({ path: '/', method: 'GET', headers: { Origin: null, Authorization: null } });
  assert.equal(home.status, 401);
  assert.match(home.headers.get('www-authenticate'), /^Basic /);
  assert.equal(await (await send({ path: '/', method: 'GET', headers: { Origin: null } })).text(), 'page');
  for (const Origin of [null, 'null', 'https://example.org', 'http://127.0.0.1:1']) {
    const res = await send({ headers: { Origin } });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error.code, 'origin_denied');
    assert.equal(res.headers.has('access-control-allow-origin'), false);
  }
  assert.equal((await send({ path: '/', method: 'GET', headers: { Origin: 'https://example.org' } })).status, 403);
  const forged = httpRequest(send.origin + '/api/speech', { method: 'POST', headers: { Host: 'example.org', Origin: send.origin, Authorization: auth } });
  forged.end();
  const [res] = await once(forged, 'response');
  res.resume();
  assert.equal(res.statusCode, 403);
  assert.equal((await send({ method: 'OPTIONS' })).status, 405);
  assert.equal((await (await send({ method: 'GET' })).json()).error.code, 'post_required');
  assert.equal(fake.calls.length, 0);
});

test('refuses absent credentials and unrecognised backends instead of starting open', () => {
  assert.throws(() => createBff({}), /AVATAR_BFF_PASSWORD/);
  assert.throws(() => createBff({ AVATAR_BFF_PASSWORD: '' }), /AVATAR_BFF_PASSWORD/);
  assert.throws(() => createBff({ AVATAR_BFF_PASSWORD: '   ' }), /AVATAR_BFF_PASSWORD/);
  assert.throws(() => createBff({ AVATAR_BFF_PASSWORD: password, TTS_BACKEND: 'oops' }), /TTS_BACKEND/);
  assert.throws(() => createBackend({ ...controller, TTS_CONTROLLER_TOKEN: '' }), /TTS_CONTROLLER_TOKEN/);
  assert.throws(() => createBackend({ ...controller, TTS_ENGINE: '' }), /TTS_ENGINE/);
  assert.throws(() => createBff({ ...controller, AVATAR_BFF_PASSWORD: token }), /AVATAR_BFF_PASSWORD/);
});

test('rejects invalid input, oversized text and client selection of engine or options before synthesis', async t => {
  const fake = upstream();
  const send = await serve(t, controller, fake.request);
  const rejected = async (opts, status, code) => {
    const res = await send(opts);
    assert.equal(res.status, status);
    assert.equal((await res.json()).error.code, code);
  };
  const broken = Buffer.from('{"text":"a"}');
  broken[9] = 255;
  for (const body of ['{', broken]) await rejected({ body }, 400, 'invalid_json');
  for (const body of ['null', '{}', '{"text":5}', '{"text":" "}']) await rejected({ body }, 400, 'invalid_text');
  for (const body of ['{"text":"hi","engine":"other"}', '{"text":"hi","options":{}}', '{"text":"hi","emotionTag":"happy"}']) {
    await rejected({ body }, 400, 'unknown_field');
  }
  for (const id of [null, '0', '01', '3x', '12345678901234567']) await rejected({ headers: { 'X-Utterance-Id': id } }, 400, 'invalid_id');
  for (const type of ['text/plain', null]) await rejected({ headers: { 'Content-Type': type }, body: wav() }, 415, 'json_required');
  await rejected({ body: JSON.stringify({ text: 'a'.repeat(501) }) }, 413, 'too_large');
  await rejected({ body: 'a'.repeat(4097) }, 413, 'too_large');
  assert.equal(fake.calls.length, 0);
  const exact = JSON.stringify({ text: 'a'.repeat(500) }).padEnd(4096);
  const headers = { 'Content-Type': 'Application/JSON ; charset=utf-8', 'X-Utterance-Id': '1' };
  assert.equal((await send({ body: exact, headers })).status, 200);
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
  assert.equal(bytes.readInt16LE(44 + 30 * 2), 4000);
  assert.equal(bytes.readInt16LE(44 + 90 * 2), -4000);
});

test('BFF pins the controller, authorizes server-side and sends only text and engine', async t => {
  const fake = upstream({ type: 'Audio/Wav ; codecs=1', engines: [{ engine_id: 'unrelated' }, entry()] });
  const send = await serve(t, { ...controller, TTS_ALLOWED_ENGINES: 'other, sample' }, fake.request);
  const res = await send({ headers: { Cookie: 'ignored', 'X-TTS-Engine': 'other' } });
  assert.equal(res.status, 200);
  assert.deepEqual(fake.calls, [
    { url: 'http://127.0.0.1:9880/api/engines', method: 'GET', redirect: 'error', serverAuth: true, cookie: false, body: undefined, mime: 'application/json' },
    { url: 'http://127.0.0.1:9880/v1/synthesize', method: 'POST', redirect: 'error', serverAuth: true, cookie: false, body: { text: '안녕하세요', engine: 'sample' }, mime: 'application/json' },
  ]);
  assert.equal(res.headers.get('X-Utterance-Id'), '42');
  assert.equal(res.headers.get('X-TTS-Engine'), 'sample');
  assert.equal(res.headers.get('X-TTS-Backend'), 'controller');
  assert.equal(res.headers.get('content-type'), 'audio/wav');
  assert.match(res.headers.get('cache-control'), /no-store/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('content-security-policy'), "connect-src 'self' blob: data:; form-action 'none'; base-uri 'none'");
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
  for (const engine of ['fixture', 'controller']) {
    const fake = upstream({ engines: [{ ...entry(), engine_id: engine }], engine });
    const send = await serve(t, { ...controller, TTS_ENGINE: engine, TTS_ALLOWED_ENGINES: undefined }, fake.request);
    assert.equal((await send()).status, 403);
    assert.equal(fake.calls.length, 0);
  }
});

test('the temporary Korean voice stays blocked by default and on malformed flags', async t => {
  for (const flag of [undefined, 'true', 'False', '0', '']) {
    const send = await serve(t, { TTS_BACKEND: 'windows_ko', TTS_COMMERCIAL_ONLY: flag, TTS_ALLOWED_ENGINES: 'windows_ko' });
    assert.equal((await send()).status, 403);
  }
  const signal = new AbortController().signal;
  const calls = [];
  const dev = createBackend({ TTS_BACKEND: 'windows_ko', TTS_COMMERCIAL_ONLY: 'false' }, undefined, async (text, received) => {
    calls.push([text, received === signal]);
    return wav();
  });
  const result = await dev.synthesize({ text: '문장', voiceId: dev.engine, signal });
  assert.deepEqual(calls, [['문장', true]]);
  assert.equal(result.durationSec, 1 / 24000);
  const production = createBackend({
    NODE_ENV: 'production', TTS_BACKEND: 'windows_ko', TTS_COMMERCIAL_ONLY: 'false',
  }, undefined, async () => wav());
  await assert.rejects(production.synthesize({ text: '문장', voiceId: production.engine, signal }));
});

test('missing or wrong engine, wrong MIME, invalid WAV or partial response releases no audio', async t => {
  for (const options of [{ engine: '' }, { engine: 'other' }, { type: null }, { type: 'text/plain' }, { body: 'PRIVATE' }, { status: 206 }]) {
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
  // 실제 컨트롤러 포트는 건드리지 않는다. 합성 요청을 받은 뒤 소켓이 먼저 닫히는지 본다.
  const mock = createServer((req, res) => {
    if (req.url === '/api/engines') return res.end(JSON.stringify({ engines: [entry()] }));
    req.resume();
    res.on('close', () => stopped.resolve(!res.writableFinished));
    ready.resolve(req.url === '/v1/synthesize' && req.method === 'POST');
  });
  mock.listen(0, '127.0.0.1');
  await once(mock, 'listening');
  t.after(() => { mock.close(); mock.closeAllConnections(); });
  let upstreamSignal;
  const send = await serve(t, controller, (url, init) => {
    upstreamSignal = init.signal;
    return fetch('http://127.0.0.1:' + mock.address().port + new URL(url).pathname, init);
  });
  const client = new AbortController();
  const done = send({ signal: client.signal }).then(() => false, () => false);
  const waiting = await Promise.race([ready.promise, done]);
  client.abort();
  assert.equal(waiting, true);
  await send.closed;
  assert.equal(upstreamSignal?.aborted, true);
  assert.equal(await stopped.promise, true);
  await done;
});

test('a late catalog or WAV cannot complete a cancelled synthesis or switch voices', async () => {
  for (const phase of ['before', 'catalog', 'audio']) {
    const abort = new AbortController();
    const fake = upstream();
    const adapter = createBackend(controller, async (url, init) => {
      const response = await fake.request(url, init);
      if (phase === (init.method === 'GET' ? 'catalog' : 'audio')) abort.abort();
      return response;
    });
    if (phase === 'before') abort.abort();
    await assert.rejects(adapter.synthesize({ text: '가', voiceId: 'sample', signal: abort.signal }), { name: 'AbortError' });
    assert.equal(fake.calls.length, ['before', 'catalog', 'audio'].indexOf(phase));
  }
  const fake = upstream();
  const adapter = createBackend(controller, fake.request);
  await assert.rejects(adapter.synthesize({ text: '가', voiceId: 'other', signal: new AbortController().signal }));
  assert.equal(fake.calls.length, 0);
});

test('catalog failure and excess bytes cannot be mistaken for an approved deployment', async () => {
  const catalog = JSON.stringify({ engines: [entry()] });
  for (const [length, status, result] of [[1048576, 200, 'ok'], [1048577, 200, 'oversized response'], [200, 500, 'catalog unavailable']]) {
    const fake = upstream();
    const adapter = createBackend(controller, (url, init) => init.method === 'GET'
      ? new Response(catalog.padEnd(length), { status }) : fake.request(url, init));
    const input = { text: '가', voiceId: 'sample', signal: new AbortController().signal };
    const outcome = await adapter.synthesize(input).then(() => 'ok', error => error.message);
    assert.equal(outcome, result);
    assert.equal(fake.calls.length, result === 'ok' ? 1 : 0);
  }
});

// https://learn.microsoft.com/en-us/windows/win32/api/mmeapi/ns-mmeapi-waveformatex
// Win32 WAVEFORMATEX, 2027-01-02 조회. Windows 출력의 fmt 길이는 18이다.
test('PCM16 checks chunk bounds, format and padding before reporting duration', () => {
  const parse = bytes => readWav(Uint8Array.from(bytes).buffer);
  const stereo = wav();
  stereo.writeUInt16LE(2, 22);
  stereo.writeUInt16LE(4, 32);
  stereo.writeUInt32LE(96000, 28);
  stereo.writeUInt32LE(4, 40);
  const extended = Buffer.concat([stereo.subarray(0, 36), Buffer.alloc(2), Buffer.from('4a554e4b010000000000', 'hex'), stereo.subarray(36), Buffer.alloc(2)]);
  extended.writeUInt32LE(18, 16);
  extended.writeUInt32LE(extended.length - 8, 4);
  assert.equal(parse(extended).durationSec, 1 / 24000);
  for (const [offset, value] of [[0, 210], [4, 37], [8, 0], [20, 3], [22, 2], [24, 1], [28, 1], [32, 4], [34, 8], [36, 0], [40, 1], [40, 4]]) {
    const broken = wav();
    broken[offset] = value;
    assert.throws(() => parse(broken), offset < 12 ? /invalid WAV/ : /expected PCM16/);
  }
  const silentRate = wav();
  silentRate.fill(0, 24, 32);
  assert.throws(() => parse(silentRate), /expected PCM16/);
  const shortFormat = wav();
  shortFormat.writeUInt32LE(15, 16);
  assert.throws(() => parse(shortFormat), /expected PCM16/);
});

test('the app server hands out only built page files, even to an authenticated user', async t => {
  const root = mkdtempSync(join(tmpdir(), 'serve-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const built = ['index.html', 'assets/app.js', 'assets/app.css', 'assets/model.vrm', 'licenses/NOTICE.txt', 'licenses/credits.json'];
  const other = ['.env', 'avatar.config.json', 'licenses.manifest.json', 'local/model.vrm', 'assets/notes.txt', 'assets/local/model.vrm'];
  for (const name of [...built, ...other]) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), name);
  }
  const server = serveApp(root, { AVATAR_BFF_PASSWORD: password });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const get = name => fetch('http://127.0.0.1:' + server.address().port + '/' + name, { headers: { Authorization: auth } });
  for (const name of built) assert.equal((await get(name)).status, 200, name);
  for (const name of other) assert.equal((await get(name)).status, 404, name);
});
