// 설정에 적은 모델이 화면 코드로 넘어가는지 본다. 진짜 Vite는 tools/app/check-view.js가 실행한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MODEL_MODULE, modelFile } from '../../src/avatar/model-file.ts';
import viteConfig from '../../vite.config.ts';

/** 모델 두 개가 든 임시 프로젝트에서, 설정에 model을 적었을 때 화면 코드가 받는 내용. local이 있으면 내 컴퓨터용 설정도 적는다. */
function load(t, model, { local, command = 'build', isPreview = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'model-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'assets/models'), { recursive: true });
  writeFileSync(join(root, 'assets/a.vrm'), 'a');
  writeFileSync(join(root, 'assets/models/b.vrm'), 'b');
  writeFileSync(join(root, 'outside.vrm'), 'c');
  writeFileSync(join(root, 'avatar.config.json'), JSON.stringify({ model }));
  if (local !== undefined) {
    mkdirSync(join(root, 'local-models'));
    writeFileSync(join(root, 'local-models/내 모델.vrm'), 'd');
    writeFileSync(join(root, 'avatar.config.local.json'), local);
  }
  const plugin = modelFile(root);
  plugin.config?.({}, { command, isPreview });
  return plugin.load(plugin.resolveId(MODEL_MODULE));
}

test('the app gets the model written in the settings, and only that one', t => {
  assert.equal(load(t, 'a.vrm'), 'export { default } from "/assets/a.vrm?url";');
  assert.equal(load(t, 'models/b.vrm'), 'export { default } from "/assets/models/b.vrm?url";');
});

test('the app gets no model when none is chosen yet', t => {
  assert.equal(load(t, null), 'export default null;');
});

test('a model that is not a file in assets is refused by name', t => {
  for (const model of ['missing.vrm', '../outside.vrm', '', 3, undefined]) {
    assert.throws(() => load(t, model), error => error.message.includes('avatar.config.json') && error.message.includes(String(model)));
  }
});

const MINE = JSON.stringify({ model: '내 모델.vrm' });

test('the dev server shows the model on my computer instead of the one in the settings', t => {
  for (const model of ['a.vrm', null]) {
    assert.equal(load(t, model, { local: MINE, command: 'serve' }), `export default "/local-models/${encodeURIComponent('내 모델.vrm')}";`);
  }
  assert.equal(load(t, 'a.vrm', { command: 'serve' }), 'export { default } from "/assets/a.vrm?url";');
});

test('a built app never gets the model on my computer', t => {
  assert.equal(load(t, null, { local: MINE }), 'export default null;');
  assert.equal(load(t, 'a.vrm', { local: MINE }), 'export { default } from "/assets/a.vrm?url";');
});

test('the dev server does not start when the model on my computer cannot be found or the setting cannot be read', t => {
  for (const model of ['missing.vrm', '../outside.vrm', '', null, undefined]) {
    assert.throws(() => load(t, null, { local: JSON.stringify({ model }), command: 'serve' }),
      error => error.message.includes('avatar.config.local.json') && error.message.includes(String(model)));
  }
  assert.throws(() => load(t, null, { local: '{ model: a.vrm }', command: 'serve' }), /avatar\.config\.local\.json을 읽을 수 없습니다/);
});

test('a wrong setting for my computer does not stop a build or a look at the built app', t => {
  for (const options of [{ command: 'build' }, { command: 'serve', isPreview: true }]) {
    assert.doesNotThrow(() => load(t, null, { local: '{"model":"missing.vrm"}', ...options }));
  }
});

test('other imports are left alone', t => {
  const plugin = modelFile('/none');
  assert.equal(plugin.resolveId('three'), undefined);
  assert.equal(plugin.load('three'), undefined);
});

test('the app settings pass the chosen model to the screen', () => {
  assert.equal(viteConfig.plugins.some(plugin => plugin.name === 'avatar-model-file'), true);
});
