import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { findViolations } from '../../tools/boundary/check.js';

const clean = {
  'package.json': JSON.stringify({ dependencies: { three: '0.188.0' }, scripts: { build: 'vite build' } }),
  'pnpm-lock.yaml': "packages:\n  three@0.188.0:\n    resolution: {integrity: sha512-ab+bpy/cd==}\n",
  'src/main.ts': "export const note = 'Blender로 만든 모델';\n",
  'dist/index.html': '<script src="/assets/app.js"></script>',
  'dist/assets/app.js': 'const subpy=1,bpyx=2;',
  'dist/assets/model.vrm': 'binary bpy noise',
};

/** 깨끗한 저장소 흉내에 파일을 덮어써서 위반 하나씩을 만든다. null은 파일을 뺀다. */
function check(t, changes = {}) {
  const root = mkdtempSync(join(tmpdir(), 'boundary-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, text] of Object.entries({ ...clean, ...changes })) {
    if (text === null) continue;
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return findViolations(root);
}

test('an app with no Blender code passes, including lookalike words and model bytes', t => {
  assert.deepEqual(check(t), []);
});

for (const [name, path, text] of [
  ['bpy in app source', 'src/deep/tool.ts', 'import bpy'],
  ['a tools/blender path in app source', 'src/main.ts', "import '../tools/blender/build.py'"],
  ['a Windows style path in the bundle', 'dist/assets/app.js', 'x="tools\\\\blender\\\\build.py"'],
  ['bpy in the bundle', 'dist/assets/app.js', 'bpy.data.objects'],
  ['a bpy dependency', 'package.json', '{"dependencies":{"bpy":"1.0.0"}}'],
  ['a bpy development dependency', 'package.json', '{"devDependencies":{"fake-bpy-module":"1.0.0"}}'],
  ['a dependency that points into the Blender folder', 'package.json', '{"optionalDependencies":{"x":"file:tools/blender"}}'],
  ['a bpy entry in the lockfile', 'pnpm-lock.yaml', 'packages:\n  bpy@1.0.0:\n'],
  ['a Python script in the bundle', 'dist/assets/build.py', 'print(1)'],
  ['a Blender project in the bundle', 'dist/assets/base.blend', 'BLENDER'],
]) {
  test('blocks ' + name, t => {
    const found = check(t, { [path]: text });
    assert.equal(found.length, 1, found.join());
    assert.equal(found[0].startsWith(path + ':'), true, found[0]);
  });
}

test('a missing build or source folder is not a pass', t => {
  assert.deepEqual(check(t, { 'dist/index.html': null, 'dist/assets/app.js': null, 'dist/assets/model.vrm': null }), ['dist: missing']);
  assert.deepEqual(check(t, { 'src/main.ts': null }), ['src: missing']);
});
