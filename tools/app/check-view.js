// 진짜 브라우저에 모델을 그리고, 신호를 넣었을 때 화면의 픽셀이 바뀌는지 본다.
// 사용법: pnpm install --frozen-lockfile 뒤에 node --run check:view
//   MODELS=/경로/a.vrm:/경로/b.vrm 을 붙이면 저장소에 없는 모델로도 같은 시험을 한다(Windows는 ;로 나눈다).
//   CHROME_PATH=/경로/chrome 이 없으면 컴퓨터에 설치된 Chrome을 쓴다.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, delimiter, join } from 'node:path';
import { chromium } from 'playwright-core';
import { readGltf } from '../../src/licenses/glb.ts';
import { copyApp, findAddress, stop, VITE } from './app-copy.js';
import { makeModel } from './make-model.js';
import { serveApp } from './serve.js';

const VOWELS = ['aa', 'ih', 'ou', 'ee', 'oh'];
const models = [
  ['시험용 모델', () => makeModel()],
  ['가슴 뼈가 없는 시험용 모델', () => makeModel({ leaveOut: ['upperChest'] })],
  ['허리 위 뼈가 하나뿐인 시험용 모델', () => makeModel({ leaveOut: ['chest', 'upperChest'] })],
  ...(process.env.MODELS ?? '').split(delimiter).filter(Boolean).map(path => [basename(path), () => readFileSync(path)]),
];

let browser;
before(async () => {
  const { CHROME_PATH } = process.env;
  browser = await chromium.launch({
    ...(CHROME_PATH ? { executablePath: CHROME_PATH } : { channel: 'chrome' }),
    args: ['--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'], // GPU가 없는 CI와 같은 방법으로 그린다.
  });
});
after(() => browser?.close());

/** 모델 안에 적힌 라이선스를 그대로 옮긴 매니페스트 항목. 임시 폴더에서만 쓴다. */
function recordOf(bytes) {
  const { meta } = readGltf(bytes).extensions.VRMC_vrm;
  const credited = meta.creditNotation === 'required';
  const license = { license: 'VRM Public License 1.0', license_url: 'https://vrm.dev/licenses/1.0/' };
  return {
    asset_id: 'test-model', file: 'model.vrm', sha256: createHash('sha256').update(bytes).digest('hex'), source_url: 'https://example.com/model',
    commercial_use: 'allow', modification: 'allow', redistribution: 'allow', modifications: [], third_party_parts: [],
    ...(credited
      ? { credit_required: true, credit: { ...license, title: meta.name, author: meta.authors[0], source_url: 'https://example.com/model', attribution_text: meta.name, copyright_notice: meta.copyrightInformation ?? null, disclaimer_notice: null, non_affiliation: true } }
      : { credit_required: false, license_evidence_ref: 'TEST', ...license }),
    ...(meta.otherLicenseUrl && { other_license: { url: meta.otherLicenseUrl, checked_on: '2026-12-30', restrictions: [] } }),
  };
}

/** 시험용 앱 한 개만 빌드한다. 로컬 모델과 비밀값이 시험 자료에 섞이지 않게 한다. */
function buildApp(t, bytes, probe, env = process.env) {
  const root = copyApp(t);
  if (bytes) {
    writeFileSync(join(root, 'assets/model.vrm'), bytes);
    writeFileSync(join(root, 'assets/licenses.manifest.json'), JSON.stringify([recordOf(bytes)]));
  }
  writeFileSync(join(root, 'avatar.config.json'), JSON.stringify({ model: bytes ? 'model.vrm' : null }));
  if (probe) {
    writeFileSync(join(root, 'index.html'), '<script type="module" src="/src/probe.js"></script>');
    writeFileSync(join(root, 'src/probe.js'), PROBE);
  }
  const built = spawnSync(process.execPath, [VITE, 'build'], { cwd: root, env, encoding: 'utf8' });
  if (env !== process.env) {
    const log = built.stdout + built.stderr;
    assert.equal(log.includes(env.TTS_CONTROLLER_TOKEN) || log.includes(env.AVATAR_BFF_PASSWORD), false);
  }
  assert.equal(built.status, 0, built.stdout + built.stderr);
  return root;
}

/** Windows에서도 임시 폴더를 지우기 전에 그 폴더에서 실행 중인 서버를 먼저 닫는다. */
async function openApp(t, bytes, { probe, before }) {
  let server;
  t.after(() => server && stop(server));
  const root = buildApp(t, bytes, probe);
  server = spawn(process.execPath, [VITE, 'preview', '--host', '127.0.0.1', '--port', '0'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
  const page = await browser.newPage({ viewport: { width: 640, height: 640 } });
  t.after(() => page.close());
  if (before) await page.addInitScript(before);
  await page.goto(await findAddress(server));
  return page;
}

/** 브라우저 안에서 도는 시험 코드. 앱과 같은 createViewer를 부르고, 그린 직후의 픽셀을 읽는다. */
const PROBE = `
import modelUrl from 'virtual:avatar-model';
import { Quaternion, Vector3 } from 'three';
import { createViewer, loadModel, toAvatar } from './avatar/viewer.ts';
import { applyPose } from './avatar/apply-pose.ts';

const SIZE = 256;
const canvas = document.createElement('canvas');
const copy = new OffscreenCanvas(SIZE, SIZE).getContext('2d', { willReadFrequently: true });
window.ready = createViewer(canvas, modelUrl).then(viewer => {
  viewer.resize(SIZE, SIZE);
  const zero = () => [0, 0, 0];
  /** 바꿀 값만 받아 times번 그리고 마지막 픽셀을 돌려준다. */
  window.shot = ({ bones = {}, translation = zero(), vowels = {}, emotion = {}, blink = 0 } = {}, times = 1) => {
    const rotation = { head: zero(), neck: zero(), upperChest: zero(), ...bones };
    const expressions = { vowels: { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0, ...vowels }, blink, emotion };
    for (let n = 0; n < times; n++) viewer.draw({ rotation, translation, expressions }, 0);
    copy.drawImage(canvas, 0, 0);
    return copy.getImageData(0, 0, SIZE, SIZE).data;
  };
  /** 두 화면에서 RGB 차이의 합이 12보다 큰 픽셀 수. */
  window.changed = (a, b) => {
    let count = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 12) count++;
    }
    return count;
  };
}).then(() => null, error => error.message);

/** 신호마다 목뼈에서 머리뼈까지 거리가 처음과 달라진 비율, 그리고 머리가 옮겨 간 거리(m)와 방향이 바뀐 각도(rad). */
window.measureNeck = async signals => {
  const vrm = await loadModel(modelUrl);
  const avatar = toAvatar(vrm);
  const zero = () => [0, 0, 0];
  const read = ({ bones = {}, translation = zero() }) => {
    const expressions = { vowels: { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 }, blink: 0, emotion: {} };
    applyPose(avatar, { rotation: { head: zero(), neck: zero(), upperChest: zero(), ...bones }, translation, expressions }, 0);
    vrm.scene.updateMatrixWorld(true);
    const [head, neck] = ['head', 'neck'].map(name => vrm.humanoid.getRawBoneNode(name));
    const at = head.getWorldPosition(new Vector3());
    return { at, length: at.distanceTo(neck.getWorldPosition(new Vector3())), facing: head.getWorldQuaternion(new Quaternion()) };
  };
  const rest = read({});
  return signals.map(signal => {
    const now = read(signal);
    return { stretch: now.length / rest.length - 1, moved: now.at.clone().sub(rest.at).toArray(), turned: now.facing.angleTo(rest.facing) };
  });
};
`;

for (const [name, read] of models) {
  test(name, async t => {
    const bytes = read();
    const page = await openApp(t, bytes, { probe: true });
    assert.equal(await page.evaluate(() => window.ready), null);
    const hasChest = 'upperChest' in readGltf(bytes).extensions.VRMC_vrm.humanoid.humanBones;

    /** 신호 하나를 넣은 화면(on), 0으로 돌린 화면(back), 30번 반복한 화면(again)이 처음이나 한 번 넣은 화면과 다른 픽셀 수. */
    const measure = signal => page.evaluate(signal => {
      const neutral = window.shot();
      const on = window.shot(signal);
      const again = window.shot(signal, 30);
      const back = window.shot();
      return { on: window.changed(neutral, on), again: window.changed(on, again), back: window.changed(neutral, back) };
    }, signal);
    const assertMoves = async (label, signal) => {
      const { on, again, back } = await measure(signal);
      t.diagnostic(`${name} | ${label}: 바뀐 픽셀 ${on}`);
      assert.equal(on > 0, true, `${label}: 화면이 바뀌지 않음`);
      assert.equal(again, 0, `${label}: 같은 신호를 반복하자 더 움직임`);
      assert.equal(back, 0, `${label}: 0으로 돌렸는데 처음 화면과 다름`);
    };

    await t.test(`${name}: each vowel shows on screen and goes away at zero`, async () => {
      for (const vowel of VOWELS) await assertMoves(vowel, { vowels: { [vowel]: 1 } });
    });

    // CAPTURE_DIR을 주면 그린 화면을 PNG로 남긴다. 사람이 결과물의 모양을 확인할 때 쓴다.
    if (process.env.CAPTURE_DIR) {
      await t.test(`${name}: saves what was drawn`, async () => {
        mkdirSync(process.env.CAPTURE_DIR, { recursive: true });
        for (const shot of ['rest', ...VOWELS]) {
          const url = await page.evaluate(vowel => {
            const pixels = window.shot(vowel === 'rest' ? {} : { vowels: { [vowel]: 1 } });
            const side = Math.sqrt(pixels.length / 4); // 화면은 정사각형이다.
            const canvas = Object.assign(document.createElement('canvas'), { width: side, height: side });
            canvas.getContext('2d').putImageData(new ImageData(pixels, side), 0, 0);
            return canvas.toDataURL('image/png');
          }, shot);
          writeFileSync(join(process.env.CAPTURE_DIR, `${basename(name, '.vrm')}-${shot}.png`), Buffer.from(url.split(',')[1], 'base64'));
        }
      });
    }

    await t.test(`${name}: speaking still shows while smiling`, async () => {
      const count = await page.evaluate(() => {
        const happy = window.shot({ emotion: { happy: 1 } });
        return window.changed(happy, window.shot({ emotion: { happy: 1 }, vowels: { aa: 1 } }));
      });
      t.diagnostic(`${name} | happy=1에서 aa: 바뀐 픽셀 ${count}`);
      assert.equal(count > 0, true);
    });

    await t.test(`${name}: each bone turns on its own axis and comes back`, async () => {
      for (const bone of hasChest ? ['head', 'neck', 'upperChest'] : ['head', 'neck']) {
        for (const [axis, angles] of Object.entries({ pitch: [0.1, 0, 0], yaw: [0, 0.1, 0], roll: [0, 0, 0.1] })) {
          await assertMoves(`${bone} ${axis}`, { bones: { [bone]: angles } });
        }
      }
    });

    await t.test(`${name}: the head moves sideways and forward by leaning, and comes back`, async () => {
      for (const [axis, translation] of Object.entries({ x: [0.05, 0, 0], z: [0, 0, 0.05] })) {
        await assertMoves(`머리 이동 ${axis}`, { translation });
      }
      assert.equal((await measure({ translation: [0, 0.1, 0] })).on, 0, '위아래 이동은 받지 않는다');
    });

    await t.test(`${name}: the neck never stretches and leaning keeps the face level`, async () => {
      const moves = [[0.02, 0, 0], [0.05, 0, 0], [-0.1, 0.1, 0], [0, -0.1, 0.1], [0, 0, -0.1], [0.1, 0.1, 0.1]].map(translation => ({ translation }));
      const turns = { head: [0.5, 0.5, 0.5], neck: [0.26, -0.26, 0.26], upperChest: [0.16, 0.16, -0.16] };
      const results = await page.evaluate(signals => window.measureNeck(signals), [...moves, ...moves.map(move => ({ ...move, bones: turns }))]);
      for (const { stretch } of results) assert.equal(Math.abs(stretch) < 1e-4, true, `목 길이가 ${(stretch * 100).toFixed(1)}% 달라짐`);
      for (const { turned } of results.slice(0, moves.length)) assert.equal(turned < 1e-3, true, `얼굴이 ${turned}rad 돌아감`);
      t.diagnostic(`${name} | 머리 이동 2, 5, 10cm(왼쪽) 신호에 실제로 간 거리: ${results.slice(0, 3).map(({ moved }) => (moved[0] * 100).toFixed(1)).join(', ')}cm`);
    });

    if (!hasChest) {
      await t.test(`${name}: only the chest signal is skipped`, async () => {
        assert.equal((await measure({ bones: { upperChest: [0, 0.1, 0] } })).on, 0);
      });
    }
  });
}

test('the head moves in the direction of the signal', async t => {
  const page = await openApp(t, makeModel(), { probe: true });
  assert.equal(await page.evaluate(() => window.ready), null);
  /** 얼굴색 픽셀의 가운데 위치와 개수. */
  const face = translation => page.evaluate(translation => {
    const data = window.shot({ translation });
    let [x, y, count] = [0, 0, 0];
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 240 || data[i + 2] > 200) continue;
      x += i / 4 % 256; y += Math.floor(i / 4 / 256); count++;
    }
    return { x: x / count, y: y / count, count };
  }, translation);
  const still = await face([0, 0, 0]);
  const [right, near] = [await face([0.02, 0, 0]), await face([0, 0, 0.05])];
  // 보이는 높이가 256픽셀에 약 0.725m이므로 0.02m는 약 7픽셀이다. 얼굴 앞면은 카메라에 더 가까워 조금 더 움직인다.
  assert.equal(right.x - still.x > 5.5 && right.x - still.x < 9, true, `${right.x - still.x}픽셀`);
  assert.equal(Math.abs(right.y - still.y) < 1, true);
  assert.equal(near.count > still.count, true);
});

test('the face turns to its left for a positive yaw and down for a positive pitch', async t => {
  const page = await openApp(t, makeModel(), { probe: true });
  assert.equal(await page.evaluate(() => window.ready), null);
  /** 눈과 입, 즉 화면 위쪽 절반에 있는 어두운 픽셀의 가운데 위치. 아래쪽의 목은 고개를 숙이면 가려지므로 뺀다. */
  const features = head => page.evaluate(head => {
    const data = window.shot({ bones: { head } });
    let [x, y, count] = [0, 0, 0];
    for (let i = 0; i < data.length / 2; i += 4) {
      if (data[i] + data[i + 1] + data[i + 2] > 200 || data[i + 2] > 90) continue;
      x += i / 4 % 256; y += Math.floor(i / 4 / 256); count++;
    }
    return { x: x / count, y: y / count };
  }, head);
  const still = await features([0, 0, 0]);
  // 모델이 우리를 마주 보므로, 모델의 왼쪽은 화면의 오른쪽이다.
  assert.equal((await features([0, 0.2, 0])).x - still.x > 1, true);
  assert.equal((await features([0.2, 0, 0])).y - still.y > 1, true);
});

/** 불러오기가 끝난 뒤 화면에 적힌 안내. 잘 끝났으면 비어 있다. */
async function finalStatus(page) {
  await page.waitForFunction(() => !document.querySelector('[role=status]').textContent.includes('불러오는 중'), null, { timeout: 15_000 });
  return page.locator('[role=status]').textContent();
}

test('the app shows the chosen model', async t => {
  const page = await openApp(t, makeModel(), { probe: false });
  assert.equal(await finalStatus(page), '');
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))); // 첫 화면이 그려질 때까지
  const { data } = await page.evaluate(async png => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    return { data: new Set(Array.from({ length: pixels.length / 4 }, (_, i) => pixels.slice(i * 4, i * 4 + 3).join())).size };
  }, (await page.locator('canvas').screenshot()).toString('base64'));
  assert.equal(data > 4, true, `색이 ${data}개뿐임`); // 배경, 피부, 눈과 입, 옷
});

test('a model that cannot speak is not shown and the reason is', async t => {
  for (const [options, reason] of [
    [{ leaveOut: ['oh'] }, /oh:/],
    [{ overrideMouth: { happy: 'blend' } }, /happy:.*blend/],
  ]) {
    const page = await openApp(t, makeModel(options), { probe: false });
    assert.match(await finalStatus(page), reason);
  }
});

test('the app says so when no model is chosen', async t => {
  const page = await openApp(t, null, { probe: false });
  assert.match(await finalStatus(page), /avatar\.config\.json/);
});

const RATE = 24_000;
/** [초, 크기]를 이어 붙인 200Hz 소리를 WAV 파일로 만든다. 크기 0은 조용한 구간이다. */
function wav(...parts) {
  const samples = parts.flatMap(([sec, size]) => Array.from({ length: sec * RATE }, (_, i) => Math.round(size * 32767 * Math.sin(2 * Math.PI * 200 * i / RATE))));
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + samples.length * 2, 4); head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22); head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(samples.length * 2, 40);
  return { name: 'voice.wav', mimeType: 'audio/wav', buffer: Buffer.concat([head, Buffer.from(Int16Array.from(samples).buffer)]) };
}

/** 앱이 시작한 소리를 적어 두고, 화면 한 장마다 처음 화면과 달라진 픽셀 수를 소리의 시각과 함께 적는다. */
function watch() {
  window.sounds = [];
  window.frames = [];
  const { start } = AudioBufferSourceNode.prototype;
  AudioBufferSourceNode.prototype.start = function (...args) {
    const sound = { startedAt: this.context.currentTime, context: this.context, ended: false };
    this.addEventListener('ended', () => { sound.ended = true; });
    window.sounds.push(sound);
    return start.apply(this, args);
  };
  window.beginWatch = () => {
    const canvas = document.querySelector('canvas');
    const copy = new OffscreenCanvas(canvas.width, canvas.height).getContext('2d', { willReadFrequently: true });
    const read = () => { copy.drawImage(canvas, 0, 0); return copy.getImageData(0, 0, canvas.width, canvas.height).data; };
    return new Promise(ready => {
      let still;
      requestAnimationFrame(function next() {
        requestAnimationFrame(next);
        const now = read();
        if (!still) { still = now; ready(); return; }
        let changed = 0;
        for (let i = 0; i < now.length; i += 4) if (Math.abs(now[i] - still[i]) > 12) changed++;
        const sound = window.sounds.at(-1);
        window.frames.push({ changed, sound: window.sounds.length, sec: sound ? sound.context.currentTime - sound.startedAt : -1 });
      });
    });
  };
}

/** 모델이 뜬 앱을 열고 화면을 지켜보기 시작한다. */
async function openTalker(t) {
  const page = await openApp(t, makeModel(), { probe: false, before: watch });
  assert.equal(await finalStatus(page), '');
  await page.evaluate(() => window.beginWatch());
  return page;
}
async function speak(page, file) {
  await page.setInputFiles('[name=voice]', file);
  await page.click('[name=play]');
}
const waitForSound = (page, count, sec) => page.waitForFunction(([count, sec]) => {
  const sound = window.sounds[count - 1];
  return sound && sound.context.currentTime - sound.startedAt > sec;
}, [count, sec], { timeout: 10_000 }).then(() => true, () => false);

test('the mouth moves while a WAV is heard and is back within 0.2 seconds', async t => {
  const page = await openTalker(t);
  await speak(page, wav([0.5, 0], [0.8, 0.5], [0.6, 0], [0.5, 0.5]));
  assert.equal(await waitForSound(page, 1, 3), true, '소리가 재생되지 않음');
  const frames = await page.evaluate(() => window.frames);
  const between = (from, to) => frames.filter(({ sec }) => sec > from && sec < to).map(({ changed }) => changed);
  const [before, during, pause, again, after] = [between(0, 0.35), between(0.75, 1.25), between(1.5, 1.8), between(2.15, 2.35), between(2.6, 3)];
  for (const part of [before, during, pause, again, after]) assert.equal(part.length > 2, true, '화면이 너무 드물게 그려짐');
  for (const part of [during, again]) assert.equal(part.every(changed => changed > 0), true, `소리가 나는데 입이 닫힘: ${part}`);
  for (const part of [before, pause, after]) assert.equal(part.every(changed => changed === 0), true, `조용한데 입이 벌어짐: ${part}`);
});

test('stopping silences the voice and closes the mouth', async t => {
  const page = await openTalker(t);
  await speak(page, wav([5, 0.5]));
  assert.equal(await waitForSound(page, 1, 0.4), true, '소리가 재생되지 않음');
  assert.equal(await page.evaluate(() => window.frames.at(-1).changed > 0), true);
  await page.click('[name=stop]');
  await page.waitForTimeout(200);
  const { frames, sounds } = await page.evaluate(() => ({ frames: window.frames.slice(-3), sounds: window.sounds.map(({ ended }) => ended) }));
  assert.deepEqual(frames.map(({ changed }) => changed), [0, 0, 0]);
  assert.deepEqual(sounds, [true]);
});

test('a new voice leaves nothing of the previous one', async t => {
  const page = await openTalker(t);
  await speak(page, wav([5, 0.5]));
  assert.equal(await waitForSound(page, 1, 0.4), true, '소리가 재생되지 않음');
  await speak(page, wav([1, 0]));
  assert.equal(await waitForSound(page, 2, 0.5), true, '두 번째 소리가 재생되지 않음');
  const { frames, sounds } = await page.evaluate(() => ({ frames: window.frames.filter(({ sound, sec }) => sound === 2 && sec > 0.05), sounds: window.sounds.map(({ ended }) => ended) }));
  assert.equal(frames.every(({ changed }) => changed === 0), true);
  assert.deepEqual(sounds, [true, false]);

  // 재생을 연달아 누르면 앞 파일을 읽는 동안 다음 재생이 시작된다. 늦게 읽힌 앞 소리가 겹치면 안 된다.
  await page.evaluate(() => { for (let n = 0; n < 5; n++) document.querySelector('[name=play]').click(); });
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.sounds.filter(({ ended }) => !ended).length), 1);
});

test('a file that is not sound is explained on the screen', async t => {
  const page = await openTalker(t);
  await speak(page, { name: 'voice.wav', mimeType: 'audio/wav', buffer: Buffer.from('not sound') });
  // "읽는 중"은 중간 상태다. 최종 설명이 나올 때까지 기다린다.
  await page.waitForFunction(() => document.querySelector('[role=status]').textContent.includes('재생할 수 없습니다'), null, { timeout: 5_000 }).catch(() => {});
  assert.match(await page.locator('[role=status]').textContent(), /재생할 수 없습니다/);
});

test('the sliders and the emotion menu move the avatar', async t => {
  const page = await openTalker(t);
  /** 화면이 처음과 달라지거나(true) 처음으로 돌아올 때까지(false) 기다린다. */
  const waitForChange = wanted => page.waitForFunction(wanted => window.frames.at(-1).changed > 0 === wanted, wanted, { timeout: 5_000 }).then(() => true, () => false);
  await page.evaluate(() => { document.querySelector('details').open = true; });
  for (const name of ['pitch', 'yaw', 'roll', 'x', 'z']) {
    await page.locator(`[name=${name}]`).evaluate(input => { input.value = input.max; });
    assert.equal(await waitForChange(true), true, name);
    await page.click('[type=reset]');
    assert.equal(await waitForChange(false), true, `${name}: 처음으로 돌아오지 않음`);
  }
  await page.selectOption('[name=emotion]', 'happy');
  assert.equal(await waitForChange(true), true, 'happy');
});

/** 인증은 브라우저가 맡는다. 서버 자격 증명은 번들, 브라우저 요청, 빌드 로그에 하나도 나오면 안 된다. */
async function openSpeech(t, backend) {
  const password = randomBytes(24).toString('hex');
  const token = randomBytes(24).toString('hex');
  const env = { AVATAR_BFF_PASSWORD: password, TTS_CONTROLLER_TOKEN: token, TTS_BACKEND: backend };
  if (backend === 'windows_ko') env.TTS_COMMERCIAL_ONLY = 'false';
  const root = buildApp(t, makeModel(), false, { ...process.env, ...env });
  const dist = join(root, 'dist');
  for (const file of readdirSync(dist, { recursive: true }).filter(name => /\.(js|html|css)$/.test(name))) {
    const js = readFileSync(join(dist, file), 'utf8');
    assert.equal([token, password, 'TTS_CONTROLLER_TOKEN', '127.0.0.1:9880', '/v1/synthesize'].some(value => js.includes(value)), false);
  }
  const server = serveApp(dist, env);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  assert.equal((await fetch(origin)).status, 401);
  const page = await browser.newPage({ viewport: { width: 1040, height: 720 }, httpCredentials: { username: 'avatar', password, origin } });
  t.after(() => page.close());
  const requests = [], errors = [];
  page.on('request', req => {
    const url = new URL(req.url());
    if (url.protocol === 'blob:' || url.protocol === 'data:') return;
    requests.push({ local: url.origin === origin, leaked: JSON.stringify([req.url(), req.headers(), req.postData()]).includes(token),
      post: req.method() === 'POST', speech: url.pathname === '/api/speech' && !url.search });
  });
  page.on('pageerror', () => errors.push('runtime'));
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.location().url.endsWith('/favicon.ico') ? 'favicon' : 'console');
  });
  await page.addInitScript(watch);
  assert.equal((await page.goto(origin)).status(), 200);
  assert.equal(await finalStatus(page), '');
  await page.evaluate(() => window.beginWatch());
  await page.fill('textarea', '안녕하세요. 아바타의 목소리를 확인합니다.');
  return { page, requests, errors };
}

/** 요청을 보낸 시각과 실제 0이 아닌 PCM 출력, 입 움직임, 취소 후 복귀를 각각 확인한다. */
async function measureSpeech(t, backend) {
  const { page, requests, errors } = await openSpeech(t, backend);
  const number = Number(process.env.S4_SAMPLES ?? 1);
  assert.equal(Number.isSafeInteger(number) && number >= 1 && number <= 10, true);
  const capture = async name => {
    if (!process.env.S4_CAPTURE) return;
    mkdirSync('reports/s4', { recursive: true });
    await page.screenshot({ path: 'reports/s4/' + backend + '-' + name + '.png' });
  };
  const row = () => page.locator('tbody tr').first().locator('td').allTextContents();
  for (let i = 1; i <= number; i++) {
    await page.click('[name=speak]');
    await page.waitForFunction(n => window.sounds.length === n && window.frames.at(-1).changed > 0 &&
      document.querySelector('tbody tr')?.cells[3].textContent !== '—', i);
    assert.equal((await row())[0], String(i));
    assert.equal((await row())[1], backend === 'fixture' ? '시험음' : 'Windows 개발용');
    if (i === 1) await capture('playing');
    await page.click('[name=stop]');
    await page.waitForFunction(() => document.querySelector('tbody tr').cells[4].textContent !== '—' && window.sounds.at(-1).ended);
    await page.waitForTimeout(200);
    const values = await row();
    t.diagnostic(backend + ' | id, source, TTFB, first, cancel (ms) | ' + values.join(' '));
    assert.equal(values.slice(2).every(v => Number.isFinite(Number(v)) && Number(v) >= 0), true);
    assert.equal(Number(values[3]) >= Number(values[2]), true);
    assert.equal(await page.evaluate(() => window.frames.at(-1).changed), 0);
    if (i === 1) await capture('cancelled');
  }
  // 중간에 끊지 않은 한 문장도 실제로 끝까지 재생하고 입이 처음 화면으로 돌아오는지 본다.
  await page.click('[name=speak]');
  await page.waitForFunction(n => window.sounds.length === n && window.frames.at(-1).changed > 0, number + 1);
  await page.waitForFunction(() => window.sounds.at(-1).ended);
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => window.frames.at(-1).changed), 0);
  assert.equal((await row())[4], '—');
  t.diagnostic(backend + ' | completed | ' + (await row()).join(' '));
  assert.equal(requests.every(r => r.local && !r.leaked), true);
  assert.equal(requests.filter(r => r.post).length, number + 1);
  assert.equal(requests.filter(r => r.speech).length, number + 1);
  assert.deepEqual(errors, []);
}

test('S4 same-origin fixture plays, moves pixels and cancels in Chrome', t => measureSpeech(t, 'fixture'));

test('S4 a delayed decode cannot replay A over B and a 502 closes the rendered mouth', async t => {
  const { page, requests } = await openSpeech(t, 'fixture');
  // 실제 디코딩된 A를 붙들어 뒀다가 B가 재생되는 도중에 돌려준다.
  await page.evaluate(() => {
    const decode = AudioContext.prototype.decodeAudioData;
    AudioContext.prototype.decodeAudioData = async function (audio) {
      AudioContext.prototype.decodeAudioData = decode;
      const buffer = await decode.call(this, audio);
      return new Promise(resolve => { window.releaseA = () => resolve(buffer); });
    };
  });
  await page.click('[name=speak]');
  await page.waitForFunction(() => !!window.releaseA);
  await page.click('[name=stop]');
  await page.click('[name=speak]');
  await page.waitForFunction(() => window.sounds.length === 1 && window.frames.at(-1).changed > 0);
  await page.evaluate(() => window.releaseA());
  await page.waitForTimeout(100);
  assert.deepEqual(await page.evaluate(() => window.sounds.map(s => s.ended)), [false]);
  assert.equal(await page.evaluate(() => window.frames.at(-1).changed > 0), true);
  await page.route('**/api/speech', route => route.fulfill({ status: 502, body: 'PRIVATE' }));
  await page.click('[name=speak]');
  await page.waitForFunction(() => document.querySelector('[role=status]').textContent.includes('502'));
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => window.frames.at(-1).changed), 0);
  assert.deepEqual(await page.evaluate(() => window.sounds.map(s => s.ended)), [true]);
  assert.doesNotMatch(await page.locator('[role=status]').textContent(), /PRIVATE/);
  assert.equal(requests.filter(r => r.post).length, 3);
});
if (process.env.S4_WINDOWS_VOICE === '1') {
  test('S4 temporary Windows Korean voice plays and cancels in Chrome', t => measureSpeech(t, 'windows_ko'));
}
