// 진짜 Vite로 앱을 만들어, 라이선스 문제가 있으면 멈추고 없으면 고지가 앱에 들어가는지 본다.
// 사용법: pnpm install --frozen-lockfile 뒤에 node --run check:app
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = join(import.meta.dirname, '../..');
const VITE = join(REPO, 'node_modules/vite/bin/vite.js');

/** 저장소의 앱을 임시 폴더에 복사한다. 없으면 잘못된 에셋을 넣는 시험이 작업 중인 파일을 건드린다. */
function copyApp(t) {
  const root = mkdtempSync(join(tmpdir(), 'app-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  for (const name of ['assets', 'index.html', 'package.json', 'src', 'vite.config.ts']) {
    cpSync(join(REPO, name), join(root, name), { recursive: true });
  }
  symlinkSync(join(REPO, 'node_modules'), join(root, 'node_modules'), 'junction');
  return root;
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

/** 서버를 끝내고 정말 끝날 때까지 기다린다. 없으면 시험이 끝나도 서버가 남아 CI가 멈춘다. */
function stop(server) {
  if (server.exitCode !== null) return;
  return new Promise(done => {
    server.once('close', done);
    server.kill();
  });
}

/** 서버가 화면에 적는 주소를 기다린다. 먼저 끝나 버리면 바로 실패한다. */
function findAddress(server) {
  return new Promise((resolve, reject) => {
    let output = '';
    server.stdout.setEncoding('utf8').on('data', text => {
      output += text.replaceAll(/\x1b\[[0-9;]*m/g, '');
      const found = output.match(/http:\/\/127\.0\.0\.1:\d+\//);
      if (found) resolve(found[0]);
    });
    server.once('close', () => reject(new Error(`개발 서버가 열리지 않음\n${output}`)));
  });
}
