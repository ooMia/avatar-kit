// Blender 없이 도는 부분만 시험한다. 실제 Blender 실행은 tools/blender/check.js가 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { makeModel } from '../../tools/app/make-model.js';

const QA = join(import.meta.dirname, '../../tools/blender');
const DRIVER = 'import json,sys; sys.path.insert(0, sys.argv[1]); import qa; print(json.dumps(getattr(qa, sys.argv[2])(*sys.argv[3:])))';

/** qa.py의 함수 하나를 실제 Python으로 부른다. */
function call(name, ...args) {
  const run = spawnSync(process.platform === 'win32' ? 'python' : 'python3', ['-B', '-c', DRIVER, QA, name, ...args], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

function folder(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'qa-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, data] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), data);
  }
  return root;
}

const source = Buffer.from('BLENDER input');
const record = { sha256: createHash('sha256').update(source).digest('hex'), commercial_use: 'allow', modification: 'allow' };

for (const [name, lists, approved] of [
  ['a recorded input', { 'licenses.manifest.json': [record] }, true],
  ['an input recorded only on this computer', { 'licenses.manifest.json': [], 'local/licenses.manifest.json': [record] }, true],
  ['an unrecorded input', { 'licenses.manifest.json': [] }, false],
  ['a changed file', { 'licenses.manifest.json': [{ ...record, sha256: '0'.repeat(64) }] }, false],
  ['an input that may not be modified', { 'licenses.manifest.json': [{ ...record, modification: 'disallow' }] }, false],
  ['an input without commercial permission', { 'licenses.manifest.json': [{ ...record, commercial_use: 'unknown' }] }, false],
]) {
  test((approved ? 'approves ' : 'refuses ') + name, t => {
    const root = folder(t, { 'in.blend': source, ...Object.fromEntries(Object.entries(lists).map(([file, list]) => [file, JSON.stringify(list)])) });
    assert.equal(call('approval_problems', join(root, 'in.blend'), root).length === 0, approved);
  });
}

/** 시험 모델의 설명을 고쳐 다시 묶는다. neutral은 Blender 애드온이 내보내는 것처럼 빈 표정으로 넣는다. */
function model(change = () => {}) {
  const bytes = makeModel();
  const length = bytes.readUInt32LE(12);
  const json = JSON.parse(bytes.subarray(20, 20 + length));
  json.extensions.VRMC_vrm.expressions.preset.neutral = {};
  change(json.extensions.VRMC_vrm);
  const text = Buffer.from(JSON.stringify(json));
  const padded = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, ' ')]);
  const out = Buffer.concat([bytes.subarray(0, 20), padded, bytes.subarray(20 + length)]);
  out.writeUInt32LE(out.length, 8);
  out.writeUInt32LE(padded.length, 12);
  return out;
}

const check = (t, bytes) => call('output_problems', join(folder(t, { 'out.vrm': bytes }), 'out.vrm'));

test('passes an output with five bound vowels, neutral and meta', t => {
  assert.deepEqual(check(t, model()), []);
});

for (const [name, change, word] of [
  ...['aa', 'ih', 'ou', 'ee', 'oh'].map(vowel => [`an empty ${vowel}`, vrm => { vrm.expressions.preset[vowel].morphTargetBinds = []; }, vowel]),
  ['a missing neutral', vrm => { delete vrm.expressions.preset.neutral; }, 'neutral'],
  ['an emotion that covers the mouth', vrm => { vrm.expressions.preset.happy.overrideMouth = 'blend'; }, 'happy'],
  ['missing meta', vrm => { delete vrm.meta; }, 'meta'],
  ['another spec version', vrm => { vrm.specVersion = '0.0'; }, 'specVersion'],
]) {
  test('rejects an output with ' + name, t => {
    const found = check(t, model(change));
    assert.equal(found.length, 1, found.join());
    assert.equal(found[0].includes(word), true, found[0]);
  });
}

test('rejects an output that is not a VRM file', t => {
  assert.equal(check(t, Buffer.from('not a model')).length, 1);
});
