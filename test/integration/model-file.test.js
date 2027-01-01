// 설정에 적은 모델이 화면 코드로 넘어가는지 본다. 진짜 Vite는 tools/app/check-view.js가 실행한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MODEL_MODULE, modelFile } from '../../src/avatar/model-file.ts';
import viteConfig from '../../vite.config.ts';

/** 모델 두 개가 든 임시 프로젝트에서, 설정에 model을 적었을 때 화면 코드가 받는 내용. */
function load(t, model) {
  const root = mkdtempSync(join(tmpdir(), 'model-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'assets/models'), { recursive: true });
  writeFileSync(join(root, 'assets/a.vrm'), 'a');
  writeFileSync(join(root, 'assets/models/b.vrm'), 'b');
  writeFileSync(join(root, 'outside.vrm'), 'c');
  writeFileSync(join(root, 'avatar.config.json'), JSON.stringify({ model }));
  const plugin = modelFile(root);
  return plugin.load(plugin.resolveId(MODEL_MODULE));
}

test('the app gets the model written in the settings, and only that one', t => {
  assert.equal(load(t, 'a.vrm'), 'export { default } from "/assets/a.vrm?url";');
  assert.equal(load(t, 'models/b.vrm'), 'export { default } from "/assets/models/b.vrm?url";');
});

test('a choice kept only on this computer wins over the shared one', t => {
  const root = mkdtempSync(join(tmpdir(), 'model-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'assets/local'), { recursive: true });
  writeFileSync(join(root, 'assets/local/mine.vrm'), 'a');
  writeFileSync(join(root, 'avatar.config.json'), '{ "model": null }');
  writeFileSync(join(root, 'assets/local/avatar.config.json'), '{ "model": "local/mine.vrm" }');
  assert.equal(modelFile(root).load(MODEL_MODULE), 'export { default } from "/assets/local/mine.vrm?url";');
});

test('the app gets no model when none is chosen yet', t => {
  assert.equal(load(t, null), 'export default null;');
});

test('a model that is not a file in assets is refused by name', t => {
  for (const model of ['missing.vrm', '../outside.vrm', '', 3, undefined]) {
    assert.throws(() => load(t, model), error => error.message.includes('avatar.config.json') && error.message.includes(String(model)));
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
