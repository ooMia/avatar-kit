import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as flush } from 'node:timers/promises';
import { createSpeech } from '../../src/audio/speech.ts';

const closed = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };

/** 응답과 디코딩이 끝날 순서를 시험에서 정한다. 없으면 늦게 도착하는 A를 재현할 수 없다. */
function setup() {
  const requests = [], decoded = [], started = [], events = [], reports = [], statuses = [];
  let time = 100;
  const request = (url, init) => {
    const pending = Promise.withResolvers();
    const id = new Headers(init.headers).get('X-Utterance-Id');
    init.signal.addEventListener('abort', () => events.push('abort'));
    requests.push({ url, ...init, id, ...pending });
    return pending.promise;
  };
  const output = {
    resume: async () => {},
    decode(data) {
      const pending = Promise.withResolvers();
      decoded.push({ data, ...pending });
      return pending.promise;
    },
    start(buffer, observe) {
      const source = {
        buffer, observe, elapsed: () => 0.25,
        stop() {
          events.push('stop');
          observe('last', time + 32);
        },
      };
      started.push(source);
      return source;
    },
  };
  const speech = createSpeech(output, status => statuses.push(status), row => reports.push({ ...row }), request, () => time);
  return { speech, output, requests, decoded, started, reports, events, statuses, tick: ms => { time += ms; } };
}

/** 합성한 소리 대신 지정한 숫자를 내려 준다. A와 B를 바꿔 재생하면 값으로 드러난다. */
function reply(request, value, backend = 'fixture', id = request?.id) {
  request?.resolve(new Response(Uint8Array.of(value), { headers: {
    'Content-Type': 'audio/wav', 'X-Utterance-Id': id, 'X-TTS-Backend': backend,
  } }));
}

/** 한 채널의 크기가 일정한 소리다. 입이 열려 있다가 취소로 닫히는지 본다. */
function buffer(name) {
  return { name, sampleRate: 1000, numberOfChannels: 1, getChannelData: () => new Float32Array(1000).fill(0.4) };
}

/** 한 발화를 실제로 시작할 때까지 응답과 디코딩을 차례로 풀어 준다. */
async function begin(h, name) {
  const playing = h.speech.speak(name);
  await flush();
  reply(h.requests.at(-1), 1);
  await flush();
  h.decoded.at(-1)?.resolve(buffer(name));
  await playing;
}

test('cancel invalidates callbacks before abort, stops, clears analysis and closes all vowels', async () => {
  const h = setup();
  await begin(h, 'A');
  assert.equal(h.speech.vowels().aa > 0, true);
  assert.deepEqual(h.statuses, ['음성을 요청하는 중입니다.']);
  h.started[0].observe('first', 110);
  assert.equal(h.statuses.at(-1), '재생 중입니다.');
  const before = h.statuses.length;
  h.requests[0].signal.addEventListener('abort', () => {
    h.started[0].observe('last', 120);
    h.events.push(h.statuses.length === before ? 'invalidated' : 'still current');
  });
  h.speech.stop();
  h.speech.stop();
  assert.equal(h.statuses.at(-1), '발화를 취소했습니다.');
  assert.equal(h.statuses.length, before + 1);
  assert.deepEqual(h.events, ['abort', 'invalidated', 'stop']);
  assert.deepEqual(h.speech.vowels(), closed);
  assert.deepEqual(h.speech.vowels(), closed);
});

for (const phase of ['response', 'decode', 'error']) {
  test('late A ' + phase + ' after cancel and B cannot start A or change B', async () => {
    const h = setup();
    const a = h.speech.speak('A');
    await flush();
    if (phase === 'decode') {
      reply(h.requests[0], 3);
      await flush();
    }
    h.speech.stop();
    await begin(h, 'B');
    const before = h.statuses.slice();
    const reports = h.reports.slice();
    if (phase === 'decode') h.decoded[0]?.resolve(buffer('A'));
    if (phase === 'response') reply(h.requests[0], 3);
    if (phase === 'error') h.requests[0]?.reject(new Error('late'));
    await flush();
    assert.equal(h.decoded.length, phase === 'decode' ? 2 : 1);
    await a;
    assert.deepEqual(h.started.map(v => v.buffer.name), ['B']);
    assert.deepEqual(h.statuses, before);
    assert.deepEqual(h.reports, reports);
    assert.equal(h.speech.vowels().aa > 0, true);
    assert.equal(h.requests[0].signal.aborted, true);
    assert.notEqual(h.requests[0].id, h.requests[1].id);
  });
}

test('a late end from playing A and a pending local file cannot reset B', async () => {
  const h = setup();
  await begin(h, 'A');
  const pending = Promise.withResolvers();
  const file = h.speech.play({ arrayBuffer: () => pending.promise });
  assert.equal(h.statuses.at(-1), '파일을 읽는 중입니다.');
  await begin(h, 'B');
  const before = h.statuses.slice();
  pending.resolve(new ArrayBuffer(1));
  h.started[0]?.observe('last', 500);
  await flush();
  assert.equal(h.decoded.length, 2);
  await file;
  assert.deepEqual(h.started.map(v => v.buffer.name), ['A', 'B']);
  assert.deepEqual(h.statuses, before);
  assert.equal(h.speech.vowels().aa > 0, true);
  h.started[1].observe('last', 600);
  assert.deepEqual(h.speech.vowels(), closed);
  assert.equal(h.statuses.at(-1), '재생이 끝났습니다.');
  assert.equal(h.reports.at(-1).cancelToLastMs, null);
  assert.equal(h.reports.at(-1).firstPlaybackMs, null);
});

test('observes first WAV byte, first rendered sound and last output under the same id even above 500 ms', async () => {
  const h = setup();
  const playing = h.speech.speak('문장');
  await flush();
  assert.equal(h.requests.length, 1);
  const { id, resolve } = h.requests[0];
  assert.equal(id, '1');
  let writer;
  const stream = new ReadableStream({ start(controller) { writer = controller; } });
  resolve(new Response(stream, { headers: { 'Content-Type': 'audio/wav', 'X-Utterance-Id': id, 'X-TTS-Backend': 'fixture' } }));
  await flush();
  h.tick(650);
  writer.enqueue(Uint8Array.of(1));
  await flush();
  h.tick(80);
  writer.enqueue(Uint8Array.of(2));
  writer.close();
  await flush();
  assert.deepEqual([...new Uint8Array(h.decoded[0].data)], [1, 2]);
  h.decoded[0].resolve(buffer('A'));
  await playing;
  assert.equal(h.reports.at(-1)?.firstPlaybackMs, null);
  h.started[0].observe('first', 900);
  h.tick(200);
  h.speech.stop();
  assert.deepEqual(h.reports.at(-1), { id, backend: 'fixture', ttfbMs: 650, firstPlaybackMs: 800, cancelToLastMs: 32 });
});

test('the browser sends text to the same origin only and refuses an unrelated response', async () => {
  const h = setup();
  const task = h.speech.speak('안녕');
  await flush();
  assert.equal(h.requests.length, 1);
  const req = h.requests[0];
  assert.deepEqual([req.url, req.method, req.mode, req.redirect], ['/api/speech', 'POST', 'same-origin', 'error']);
  assert.deepEqual(JSON.parse(req.body), { text: '안녕' });
  assert.deepEqual([...new Headers(req.headers).keys()], ['content-type', 'x-utterance-id']);
  assert.equal(new Headers(req.headers).get('content-type'), 'application/json');
  reply(req, 1, 'fixture', '9999');
  await flush();
  assert.equal(h.decoded.length, 0);
  await task;
  assert.match(h.statuses.at(-1), /502/);
  for (const [status, type, backend] of [[206, 'audio/wav', 'fixture'], [200, 'text/html', 'fixture'], [200, 'audio/wav', '']]) {
    const next = h.speech.speak('검사');
    const { id, resolve } = h.requests.at(-1);
    resolve(new Response('invalid', { status, headers: { 'Content-Type': type, 'X-TTS-Backend': backend, 'X-Utterance-Id': id } }));
    await flush();
    assert.equal(h.decoded.length, 0);
    await next;
  }
});

for (const status of [401, 403, 502]) {
  test(status + ' closes the mouth, reports a safe status and never retries', async () => {
    const h = setup();
    await begin(h, 'A');
    const next = h.speech.speak('비공개 문장');
    await flush();
    h.requests[1]?.resolve(Response.json({ error: { code: 'commercial_use_denied', message: '비공개 문장' } }, { status }));
    await next;
    assert.equal(h.requests.length, 2);
    assert.equal(h.started.length, 1);
    assert.deepEqual(h.events, ['abort', 'stop']);
    assert.deepEqual(h.speech.vowels(), closed);
    assert.match(h.statuses.at(-1), new RegExp(String(status)));
    assert.doesNotMatch(h.statuses.at(-1), /비공개/);
  });
}

test('file playback mixes channels, handles bad files and keeps file events out of TTS measurements', async () => {
  const h = setup();
  const file = h.speech.play(new Blob(['wave']));
  await flush();
  assert.equal(h.decoded.length, 1);
  h.decoded[0].resolve({ ...buffer('stereo'), numberOfChannels: 2,
    getChannelData: channel => new Float32Array(1000).fill(channel ? 0.008 : 0) });
  await file;
  assert.equal(h.started.length, 1);
  h.started[0].observe('first', 300);
  assert.deepEqual(h.speech.vowels(), closed);
  h.started[0].observe('last', 400);
  assert.deepEqual(h.reports, []);
  assert.equal(h.requests.length, 0);
  await h.speech.play({ arrayBuffer: async () => { throw new Error('PRIVATE'); } });
  assert.match(h.statuses.at(-1), /파일은 재생할 수 없습니다/);
});

test('failure to resume audio cancels an outstanding request without exposing text', async () => {
  const h = setup();
  h.output.resume = async () => { throw new Error('PRIVATE'); };
  await h.speech.speak('테스트');
  assert.deepEqual(h.events, ['abort']);
  assert.deepEqual(h.speech.vowels(), closed);
  assert.doesNotMatch(h.statuses.at(-1), /PRIVATE/);
});

test('an unmeasured output is not counted as zero or attributed to the next voice', async () => {
  const h = setup();
  await begin(h, 'A');
  assert.equal(h.started.length, 1);
  h.started[0].stop = () => {};
  h.speech.stop();
  await begin(h, 'B');
  h.started[0].observe('first', 180);
  h.started[0].observe('last', null);
  assert.deepEqual(h.reports.at(-1), { id: '1', backend: 'fixture', ttfbMs: 0, firstPlaybackMs: 80, cancelToLastMs: null });
  h.started[1].observe('first', null);
  assert.equal(h.reports.at(-1).firstPlaybackMs, null);
  assert.equal(h.speech.vowels().aa > 0, true);
});

test('stopping after an utterance already ended or failed leaves its status on screen', async () => {
  const h = setup();
  await begin(h, 'A');
  h.started[0].observe('last', 200);
  h.speech.stop();
  assert.equal(h.statuses.at(-1), '재생이 끝났습니다.');
  const next = h.speech.speak('B');
  await flush();
  h.requests[1].resolve(new Response('', { status: 502 }));
  await next;
  h.speech.stop();
  assert.match(h.statuses.at(-1), /502/);
});
