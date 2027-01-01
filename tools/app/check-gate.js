// 진짜 Vite로 앱을 만들어, 라이선스 문제가 있으면 멈추고 없으면 고지가 앱에 들어가는지 본다.
// 사용법: pnpm install --frozen-lockfile 뒤에 node --run check:app
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyApp, findAddress, REPO, stop, VITE } from './app-copy.js';

/** 저작자를 밝혀야 하는 에셋 하나를 매니페스트에 적는다. change로 기록을 바꾼다. */
function listHat(root, change = {}) {
  const { creditNotNeeded, creditNeeded } = JSON.parse(readFileSync(join(REPO, 'test/fixtures/assets.json'), 'utf8'));
  const sha256 = createHash('sha256').update('png').digest('hex');
  const hat = { ...creditNotNeeded, ...creditNeeded, asset_id: 'hat', file: 'hat.png', sha256, ...change };
  writeFileSync(join(root, 'assets/hat.png'), 'png');
  writeFileSync(join(root, 'assets/licenses.manifest.json'), JSON.stringify([hat]));
  return hat;
}

function addUnlistedAsset(root) {
  mkdirSync(join(root, 'assets/parts'), { recursive: true });
  writeFileSync(join(root, 'assets/parts/new.png'), 'png');
}

/** 끝나야 하는 명령을 실행한다. 검사가 빠져 서버가 열려 버리면 15초 뒤에 끝내고 실패로 본다. */
function run(root, ...args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', timeout: 15_000 });
  return { status, output: stdout + stderr };
}

test('the built app carries the notices made in the same run', t => {
  const root = copyApp(t);
  const { status, output } = run(root, '--run', 'build');
  assert.equal(status, 0, output);
  assert.equal(existsSync(join(root, 'dist/index.html')), true);
  for (const name of ['NOTICE.txt', 'credits.json']) {
    assert.equal(existsSync(join(root, 'dist/licenses', name)), true);
    assert.equal(readFileSync(join(root, 'dist/licenses', name), 'utf8'), readFileSync(join(root, 'public/licenses', name), 'utf8'));
  }
});

test('a rebuilt app credits the current author and not the previous one', t => {
  const root = copyApp(t);
  const { credit, license_evidence_ref } = listHat(root);
  const notices = () => ['NOTICE.txt', 'credits.json'].map(name => readFileSync(join(root, 'dist/licenses', name), 'utf8'));
  assert.equal(run(root, '--run', 'build').status, 0);
  for (const text of notices()) assert.match(text, /Hat Studio/);

  const changed = { author: 'New Maker', attribution_text: 'Hat by New Maker', copyright_notice: null };
  listHat(root, { credit: { ...credit, ...changed } });
  assert.equal(run(root, '--run', 'build').status, 0);
  for (const text of notices()) {
    assert.match(text, /New Maker/);
    assert.equal(text.includes('Hat Studio'), false);
    assert.equal(text.includes(license_evidence_ref), false);
  }
});

test('a record that forbids commercial use stops both the build and the dev server', t => {
  const root = copyApp(t);
  listHat(root, { commercial_use: 'disallow' });
  for (const command of ['build', 'dev']) {
    const { status, output } = run(root, '--run', command);
    assert.equal(status, 1, output);
    assert.match(output, /hat: commercial_use/);
  }
});

test('a file put straight into public never reaches the app', t => {
  const root = copyApp(t);
  mkdirSync(join(root, 'public/models'), { recursive: true });
  writeFileSync(join(root, 'public/models/extra.vrm'), 'x');
  const { status, output } = run(root, '--run', 'build');
  assert.equal(status, 1, output);
  assert.match(output, /public\/models\/extra\.vrm/);
  assert.equal(existsSync(join(root, 'dist')), false);
});

test('a file loaded from outside assets needs a record before it can be in the app', t => {
  const uses = {
    html: root => writeFileSync(join(root, 'index.html'), '<img src="/src/hat.png">'),
    css: root => {
      writeFileSync(join(root, 'src/app.css'), 'body { background: url("./hat.png") }');
      writeFileSync(join(root, 'index.html'), '<link rel="stylesheet" href="/src/app.css">');
    },
    js: root => {
      writeFileSync(join(root, 'src/app.js'), 'document.title = new URL("./hat.png", import.meta.url)');
      writeFileSync(join(root, 'index.html'), '<script type="module" src="/src/app.js"></script>');
    },
  };
  for (const [kind, use] of Object.entries(uses)) {
    const root = copyApp(t);
    use(root);
    writeFileSync(join(root, 'src/hat.png'), 'png');
    // 작은 파일을 코드에 심거나 다른 폴더에 만들라고 해도 검사를 피하지 못해야 한다.
    const { status, output } = run(root, VITE, 'build', '--assetsInlineLimit', '100000', '--outDir', 'other');
    assert.equal(status, 1, `${kind}: ${output}`);
    assert.match(output, /dist\/assets\/hat-.*\.png/);
    for (const dir of ['dist', 'other']) assert.equal(existsSync(join(root, dir)), false);

    listHat(root); // 같은 내용의 파일을 assets/에 넣고 기록한다.
    const recorded = run(root, '--run', 'build');
    assert.equal(recorded.status, 0, `${kind}: ${recorded.output}`);
  }
});

test('an image renamed to look like code needs a record too', t => {
  for (const name of ['hat.js', 'hat.css', 'hat.html']) {
    const root = copyApp(t);
    writeFileSync(join(root, 'src', name), 'png');
    writeFileSync(join(root, 'index.html'), `<img src="/src/${name}">`);
    const { status, output } = run(root, '--run', 'build');
    assert.equal(status, 1, `${name}: ${output}`);
    assert.match(output, /dist\/assets\/hat-/);
    assert.equal(existsSync(join(root, 'dist')), false);
  }
});

test('code made by Vite needs no record', t => {
  const root = copyApp(t);
  writeFileSync(join(root, 'index.html'), '<link rel="stylesheet" href="/src/app.css"><script type="module" src="/src/app.ts"></script>');
  writeFileSync(join(root, 'src/app.css'), 'h1 { color: red }');
  writeFileSync(join(root, 'src/app.ts'), 'import("./later.ts").then(({ name }) => console.log(name as string));');
  writeFileSync(join(root, 'src/later.ts'), 'import "./later.css"; export const name: string = "later";');
  writeFileSync(join(root, 'src/later.css'), 'p { color: blue }');
  const { status, output } = run(root, '--run', 'build');
  assert.equal(status, 0, output);
  assert.match(output, /later-.*\.css/);
});

test('vite build --watch is refused', t => {
  const { status, output } = run(copyApp(t), VITE, 'build', '--watch');
  assert.equal(status, 1, output);
  assert.match(output, /watch/);
});

test('a license problem fails the build and leaves no app, with or without the package script', t => {
  const root = copyApp(t);
  assert.equal(run(root, '--run', 'build').status, 0);
  addUnlistedAsset(root);
  for (const args of [['--run', 'build'], [VITE, 'build']]) {
    mkdirSync(join(root, 'dist'), { recursive: true });
    const { status, output } = run(root, ...args);
    assert.equal(status, 1, output);
    assert.match(output, /parts\/new\.png/);
    assert.equal(existsSync(join(root, 'dist')), false);
  }
});

test('a license problem keeps the dev server from starting', t => {
  const root = copyApp(t);
  addUnlistedAsset(root);
  const { status, output } = run(root, '--run', 'dev');
  assert.equal(status, 1, output);
  assert.match(output, /parts\/new\.png/);
});

test('the dev server does not start when the model chosen for my computer is missing', t => {
  const root = copyApp(t);
  writeFileSync(join(root, 'avatar.config.local.json'), JSON.stringify({ model: 'missing.vrm' }));
  const { status, output } = run(root, '--run', 'dev');
  assert.equal(status, 1, output);
  assert.match(output, /missing\.vrm/);
});

test('the dev server opens and serves the notices when every asset passes', async t => {
  let server;
  // 폴더를 지우기 전에 서버부터 끝낸다. Windows는 실행 중인 프로그램이 쓰는 폴더를 지우지 못한다.
  t.after(() => stop(server));
  server = spawn(process.execPath, [VITE, '--host', '127.0.0.1', '--port', '0'], { cwd: copyApp(t), stdio: ['ignore', 'pipe', 'inherit'] });
  const address = await findAddress(server);
  const response = await fetch(new URL('/licenses/credits.json', address));
  assert.equal(response.status, 200);
  assert.equal(Array.isArray(await response.json()), true);
});
