// Vite를 설치하지 않고, Vite가 부르는 자리에서 검사가 멈추는지만 본다. 진짜 Vite는 tools/app/check-gate.js가 실행한다.
import test from 'node:test';
import assert from 'node:assert/strict';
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

test('the app settings check licenses for building and developing, not for previewing', () => {
  const gate = viteConfig.plugins.find(plugin => plugin.name === 'license-gate');
  assert.notEqual(gate, undefined);
  assert.equal(gate.apply({}, { command: 'build' }), true);
  assert.equal(gate.apply({}, { command: 'serve', isPreview: false }), true);
  assert.equal(gate.apply({}, { command: 'serve', isPreview: true }), false);
});
