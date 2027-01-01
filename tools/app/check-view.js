// 진짜 브라우저에 모델을 그리고, 신호를 넣었을 때 화면의 픽셀이 바뀌는지 본다.
// 사용법: pnpm install --frozen-lockfile 뒤에 node --run check:view
//   MODELS=/경로/a.vrm:/경로/b.vrm 을 붙이면 저장소에 없는 모델로도 같은 시험을 한다(Windows는 ;로 나눈다).
//   CHROME_PATH=/경로/chrome 이 없으면 컴퓨터에 설치된 Chrome을 쓴다.
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, delimiter, join } from 'node:path';
import { chromium } from 'playwright-core';
import { readGltf } from '../../src/licenses/glb.ts';
import { copyApp, findAddress, stop, VITE } from './app-copy.js';
import { makeModel } from './make-model.js';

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
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'], // GPU가 없는 CI와 같은 방법으로 그린다.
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

/** Vite 서버를 열고 그 주소를 브라우저로 본다. */
async function openServer(t, root, ...args) {
  const server = spawn(process.execPath, [VITE, ...args, '--host', '127.0.0.1', '--port', '0'], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => stop(server));
  const page = await browser.newPage({ viewport: { width: 640, height: 640 } });
  t.after(() => page.close());
  await page.goto(await findAddress(server));
  return page;
}

/** 모델을 assets/에 넣고, 매니페스트와 설정에 적는다. */
function chooseModel(root, bytes) {
  writeFileSync(join(root, 'assets/model.vrm'), bytes);
  writeFileSync(join(root, 'assets/licenses.manifest.json'), JSON.stringify([recordOf(bytes)]));
  writeFileSync(join(root, 'avatar.config.json'), JSON.stringify({ model: 'model.vrm' }));
}

/** 모델 하나를 설정에 적은 앱을 만들고, 만든 앱을 브라우저에서 연다. probe면 화면 대신 시험용 페이지를 넣는다. */
async function openApp(t, bytes, { probe }) {
  const root = copyApp(t);
  if (bytes) chooseModel(root, bytes);
  if (probe) {
    writeFileSync(join(root, 'index.html'), '<script type="module" src="/src/probe.js"></script>');
    writeFileSync(join(root, 'src/probe.js'), PROBE);
  }
  const built = spawnSync(process.execPath, [VITE, 'build'], { cwd: root, encoding: 'utf8' });
  assert.equal(built.status, 0, built.stdout + built.stderr);

  return openServer(t, root, 'preview');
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

/** 내 컴퓨터에 모델을 둔 앱. 모델 설정은 저장소에 있는 그대로(없음) 둔다. */
function copyAppWithMyModel(t) {
  const root = copyApp(t);
  mkdirSync(join(root, 'local-models'));
  writeFileSync(join(root, 'local-models/내 모델.vrm'), makeModel());
  writeFileSync(join(root, 'avatar.config.local.json'), JSON.stringify({ model: '내 모델.vrm' }));
  return root;
}

/** 아바타만 찍은 화면. 막대가 움직인 것을 아바타가 움직인 것으로 세지 않도록 조절 막대는 숨긴다. */
const picture = async page => (await page.locator('canvas').screenshot({ style: 'form { visibility: hidden }' })).toString('base64');

/** 화면이 picture와 같아지거나(same) 달라질 때까지 5초 동안 기다린다. 머리는 용수철로 따라가므로 바로 바뀌지 않는다. */
async function becomes(page, before, same) {
  for (const end = Date.now() + 5000; Date.now() < end; await new Promise(done => setTimeout(done, 50))) {
    if ((await picture(page) === before) === same) return true;
  }
  return false;
}

test('on the development screen my model follows the sliders and comes back at zero', async t => {
  const page = await openServer(t, copyAppWithMyModel(t));
  assert.equal(await finalStatus(page), '');
  assert.equal(await page.getByRole('slider').count(), 16);
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))); // 첫 화면이 그려질 때까지
  const neutral = await picture(page);
  for (const slider of await page.getByRole('slider').all()) {
    const name = await slider.getAttribute('name');
    await slider.fill(await slider.getAttribute('max'));
    // 시험용 모델의 표정은 입 모양, 눈 깜빡임, 웃음뿐이라 나머지 감정은 화면이 바뀌지 않는다.
    if (!['angry', 'sad', 'relaxed', 'surprised'].includes(name)) assert.equal(await becomes(page, neutral, false), true, `${name}: 화면이 바뀌지 않음`);
    await page.getByRole('button', { name: '모두 0으로' }).click();
    assert.equal(await slider.inputValue(), '0');
    assert.equal(await becomes(page, neutral, true), true, `${name}: 0으로 돌렸는데 처음 화면과 다름`);
  }
});

test('the built app has neither my model nor the sliders', async t => {
  for (const recorded of [null, makeModel({ leaveOut: ['upperChest'] })]) {
    const root = copyAppWithMyModel(t);
    if (recorded) chooseModel(root, recorded);
    const built = spawnSync(process.execPath, [VITE, 'build'], { cwd: root, encoding: 'utf8' });
    assert.equal(built.status, 0, built.stdout + built.stderr);
    const files = readdirSync(join(root, 'dist'), { recursive: true }).map(String);
    const models = files.filter(file => file.endsWith('.vrm')).map(file => readFileSync(join(root, 'dist', file)));
    assert.deepEqual(models, recorded ? [recorded] : []);

    const page = await openServer(t, root, 'preview');
    assert.match(await finalStatus(page), recorded ? /^$/ : /모델이 아직 정해지지 않았습니다/);
    assert.equal(await page.getByRole('slider').count(), 0);
    const code = files.filter(file => file.endsWith('.js')).map(file => readFileSync(join(root, 'dist', file), 'utf8')).join();
    for (const text of ['모두 0으로', 'local-models']) assert.equal(code.includes(text), false, text);
  }
});
