// Vite를 설치하지 않고, Vite가 부르는 자리에서 검사가 멈추는지만 본다. 진짜 Vite는 tools/app/check-gate.js가 실행한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { licenseGate } from '../../src/licenses/vite-gate.ts';
import viteConfig from '../../vite.config.ts';

/** 지난번에 만든 앱이 남아 있는 임시 프로젝트. unlisted가 있으면 목록에 없는 에셋을 하나 넣는다. */
function makeProject(t, { unlisted = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'gate-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['assets/parts', 'dist']) mkdirSync(join(root, dir), { recursive: true });
  writeFileSync(join(root, 'assets/licenses.manifest.json'), '[]');
  writeFileSync(join(root, 'dist/old.js'), 'old');
  if (unlisted) writeFileSync(join(root, 'assets/parts/new.png'), 'png');
  return root;
}
const start = (root, command) => licenseGate(root).config({}, { command });

test('an asset without a license record stops the build and removes the previous app', t => {
  const root = makeProject(t, { unlisted: true });
  assert.throws(() => start(root, 'build'), /parts\/new\.png/);
  assert.equal(existsSync(join(root, 'dist')), false);
});

test('an asset without a license record stops the dev server but leaves the built app alone', t => {
  const root = makeProject(t, { unlisted: true });
  assert.throws(() => start(root, 'serve'), /parts\/new\.png/);
  assert.equal(existsSync(join(root, 'dist/old.js')), true);
});

test('an unreadable manifest also removes the previous app', t => {
  const root = makeProject(t);
  writeFileSync(join(root, 'assets/licenses.manifest.json'), '[');
  assert.throws(() => start(root, 'build'), SyntaxError);
  assert.equal(existsSync(join(root, 'dist')), false);
});

test('a build that keeps running is refused, because only the first build would be checked', t => {
  const root = makeProject(t);
  const startWith = watch => licenseGate(root).config({ build: { watch } }, { command: 'build' });
  assert.throws(() => startWith({}), /watch/);
  assert.equal(existsSync(join(root, 'dist/old.js')), true);
  assert.doesNotThrow(() => startWith(null));
});

test('a clean project starts with freshly made notices', t => {
  for (const command of ['build', 'serve']) {
    const root = makeProject(t);
    assert.doesNotThrow(() => start(root, command));
    assert.equal(existsSync(join(root, 'public/licenses/NOTICE.txt')), true);
    assert.equal(existsSync(join(root, 'public/licenses/credits.json')), true);
  }
});

/**
 * 완성된 앱에 파일을 넣고 마지막 검사를 돌린다. recorded는 매니페스트에 적을 파일 내용이고,
 * bundle은 Vite 8.4.6이 넘겨주는 산출물 목록이다(2026-12-30에 실제 빌드에서 본 모양).
 */
function finish(t, files, recorded = [], bundle = {}) {
  const root = makeProject(t);
  const manifest = recorded.map(text => ({ sha256: createHash('sha256').update(text).digest('hex') }));
  writeFileSync(join(root, 'assets/licenses.manifest.json'), JSON.stringify(manifest));
  rmSync(join(root, 'dist/old.js')); // 빌드를 시작할 때 이미 지워진다
  mkdirSync(join(root, 'dist/licenses'), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, 'dist', name), text);
  return { root, check: () => licenseGate(root).writeBundle({}, bundle) };
}

test('a file without a record in the finished app fails the build and removes the app', t => {
  for (const name of ['hat-1a2b.png', 'hat.js.png', 'NOTICE.txt', 'licenses/avatar.vrm']) {
    const { root, check } = finish(t, { [name]: 'hat' }, ['shoes']);
    assert.throws(check, error => error.message.includes(`dist/${name}: `));
    assert.equal(existsSync(join(root, 'dist')), false);
    assert.equal(existsSync(join(root, 'assets/licenses.manifest.json')), true); // 앱만 지우고 프로젝트는 남긴다
  }
});

test('code, notices and recorded files may be in the finished app', t => {
  const files = { 'index.html': 'h', 'app.js': 'j', 'app.css': 'c', 'licenses/NOTICE.txt': 'n', 'licenses/credits.json': '[]', 'hat-1a2b.png': 'hat' };
  const bundle = {
    'index.html': { type: 'asset', originalFileNames: ['/app/index.html'] },
    'app.js': { type: 'chunk' },
    'app.css': { type: 'asset', originalFileNames: ['index.html'] },
    'hat-1a2b.png': { type: 'asset', originalFileNames: ['assets/hat.png'] },
  };
  const { root, check } = finish(t, files, ['hat'], bundle);
  assert.doesNotThrow(check);
  assert.equal(existsSync(join(root, 'dist/hat-1a2b.png')), true);
});

test('a file recorded only on this computer may be in the finished app', t => {
  const { root, check } = finish(t, { 'hat-1a2b.png': 'hat' });
  mkdirSync(join(root, 'assets/local'));
  writeFileSync(join(root, 'assets/local/licenses.manifest.json'), JSON.stringify([{ sha256: createHash('sha256').update('hat').digest('hex') }]));
  assert.doesNotThrow(check);
});

test('a file that only looks like code by its name is not taken for code', t => {
  for (const [name, originalFileNames] of [['hat.js', ['src/hat.js']], ['hat.css', ['src/hat.css', 'src/a.png']], ['hat.css', []], ['hat.html', ['src/hat.html']]]) {
    const { root, check } = finish(t, { [name]: 'hat' }, [], { [name]: { type: 'asset', originalFileNames } });
    assert.throws(check, error => error.message.includes(`dist/${name}: `));
    assert.equal(existsSync(join(root, 'dist')), false);
  }
});

test('an app that could not be checked is removed', t => {
  const { root, check } = finish(t, { 'index.html': 'h' });
  writeFileSync(join(root, 'assets/licenses.manifest.json'), '[');
  assert.throws(check, SyntaxError);
  assert.equal(existsSync(join(root, 'dist')), false);
});

test('small files stay separate files and the app always goes to dist', t => {
  assert.deepEqual(start(makeProject(t), 'build'), { build: { assetsInlineLimit: 0, outDir: 'dist' } });
});

test('the app settings check licenses for building and developing, not for previewing', () => {
  const gate = viteConfig.plugins.find(plugin => plugin.name === 'license-gate');
  assert.notEqual(gate, undefined);
  assert.equal(gate.apply({}, { command: 'build' }), true);
  assert.equal(gate.apply({}, { command: 'serve', isPreview: false }), true);
  assert.equal(gate.apply({}, { command: 'serve', isPreview: true }), false);
});
