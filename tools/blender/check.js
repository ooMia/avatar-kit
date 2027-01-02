// 실제 Blender로 변환기를 시험한다. Blender와 VRM Add-on이 설치된 컴퓨터에서만 돌린다: node --run check:blender
// BLENDER=/경로/blender 가 없으면 Windows의 Blender 5.2 설치 위치를, 그 밖에는 PATH의 blender를 쓴다.
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin } from '@pixiv/three-vrm';
import { modelProblems, VOWELS } from '../../src/avatar/model-check.ts';
import { buildNotices, sha256 } from '../../src/licenses/build.ts';
import { readGltf } from '../../src/licenses/glb.ts';
import { makeModel } from '../app/make-model.js';

const BLENDER = process.env.BLENDER ?? (process.platform === 'win32'
  ? join(process.env.ProgramFiles, 'Blender Foundation/Blender 5.2/blender.exe') : 'blender');
const HERE = import.meta.dirname;
const work = mkdtempSync(join(tmpdir(), 'blender-check-'));

/** 종료 코드와 화면 출력을 돌려준다. Blender를 실행하지 못하면 통과가 아니라 실패다. */
function blender(...args) {
  const run = spawnSync(BLENDER, args, { encoding: 'utf8', timeout: 120_000 });
  assert.equal(run.error, undefined, 'Blender를 실행할 수 없음: ' + BLENDER);
  return { status: run.status, log: run.stdout + run.stderr };
}

/** 도형 모델로 입력 .blend를 만들고, approve면 그 해시를 임시 승인 기록에 적는다. */
function input(name, bytes, { approve = true } = {}) {
  const dir = join(work, name);
  mkdirSync(join(dir, 'assets'), { recursive: true });
  const [model, blend] = [join(dir, 'in.vrm'), join(dir, 'in.blend')];
  writeFileSync(model, bytes);
  const made = blender('-b', '--python-exit-code', '1', '-P', join(HERE, 'fixture.py'), '--', model, blend);
  assert.equal(made.status, 0, made.log);
  const record = { sha256: sha256(readFileSync(blend)), commercial_use: 'allow', modification: 'allow' };
  writeFileSync(join(dir, 'assets/licenses.manifest.json'), JSON.stringify(approve ? [record] : []));
  return { dir, blend, output: join(dir, 'out.vrm'), assets: join(dir, 'assets') };
}

/** 이슈 #6의 명령 모양 그대로다. --python-exit-code가 -P보다 앞에 있다. */
const build = ({ blend, output, assets }) =>
  blender('-b', blend, '--python-exit-code', '1', '-P', join(HERE, 'build.py'), '--', output, '--assets', assets);

function assertRefused(target, word) {
  const run = build(target);
  assert.notEqual(run.status, 0, run.log);
  assert.equal(run.log.includes(word), true, run.log);
  assert.equal(existsSync(target.output), false);
}

let good;
before(() => {
  good = input('good', makeModel());
});
test.after(() => rmSync(work, { recursive: true, force: true }));

test('an approved input exits 0 and writes the model', t => {
  const run = build(good);
  assert.equal(run.status, 0, run.log);
  assert.equal(existsSync(good.output), true);
  t.diagnostic(run.log.split('\n')[0]);
});

test('three-vrm reloads the output with five bound vowels, neutral, an open mouth and meta', async () => {
  const bytes = readFileSync(good.output);
  const loader = new GLTFLoader().register(parser => new VRMLoaderPlugin(parser));
  const { userData: { vrm } } = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
  const expressions = vrm.expressionManager;
  assert.deepEqual(modelProblems(expressions), []);
  for (const name of VOWELS) assert.equal(expressions.getExpression(name).binds.length > 0, true, name);
  for (const name of ['neutral', ...VOWELS]) assert.equal(expressions.getExpression(name).overrideMouth, 'none', name);
  assert.equal(vrm.meta.metaVersion, '1');
  assert.deepEqual([vrm.meta.name, vrm.meta.authors, vrm.meta.avatarPermission, vrm.meta.commercialUsage],
    ['Test Box', ['avatar-kit'], 'everyone', 'corporation']);
});

/** 결과물을 에셋 폴더에 넣고 #3의 검사를 돌린다. */
function gate(file) {
  const root = mkdtempSync(join(work, 'gate-'));
  mkdirSync(join(root, 'assets'));
  copyFileSync(file, join(root, 'assets/model.vrm'));
  writeFileSync(join(root, 'assets/licenses.manifest.json'), JSON.stringify([{
    asset_id: 'converted-test-model', file: 'model.vrm', sha256: sha256(readFileSync(file)), source_tool: 'tools/app/make-model.js',
    commercial_use: 'allow', modification: 'allow', redistribution: 'allow', modifications: ['Blender에서 다시 내보냄'],
    third_party_parts: [], credit_required: false, license: 'VRM Public License 1.0',
    license_url: 'https://vrm.dev/licenses/1.0/', license_evidence_ref: 'TEST',
  }]));
  return buildNotices(root);
}

test('the converted model passes the license gate', () => {
  assert.deepEqual(gate(good.output), []);
});

test('conversion keeps restrictive meta, so the license gate still refuses the result', () => {
  const target = input('restricted', makeModel({ meta: { avatarPermission: 'onlyAuthor' } }));
  assert.equal(build(target).status, 0);
  assert.equal(readGltf(readFileSync(target.output)).extensions.VRMC_vrm.meta.avatarPermission, 'onlyAuthor');
  assert.equal(gate(target.output).some(problem => problem.includes('avatarPermission')), true);
});

test('an unapproved input exits nonzero and writes nothing', () => {
  assertRefused(input('unapproved', makeModel(), { approve: false }), '승인 기록에 없음');
});

test('a model whose aa has no shape exits nonzero and leaves no draft', () => {
  const target = input('mute', makeModel({ leaveOut: ['aa'] }));
  assertRefused(target, 'aa: 움직이는 모양이 없음');
  assert.equal(existsSync(join(target.dir, 'out.draft.vrm')), false);
});

test('a model whose smile covers the mouth exits nonzero', () => {
  assertRefused(input('covered', makeModel({ overrideMouth: { happy: 'blend' } })), 'happy: overrideMouth');
});

test('a broken or missing input file exits nonzero', () => {
  const broken = { ...good, blend: join(work, 'broken.blend'), output: join(work, 'broken.vrm') };
  writeFileSync(broken.blend, 'not a blend file');
  assert.notEqual(build(broken).status, 0);
  assert.notEqual(build({ ...broken, blend: join(work, 'nope.blend') }).status, 0);
  assert.equal(existsSync(broken.output), false);
});

test('a script exception exits nonzero, and only because --python-exit-code is given', () => {
  const script = join(HERE, 'build.py'); // 출력 경로 없이 실행하면 예외가 난다.
  assert.equal(blender('-b', good.blend, '--python-exit-code', '1', '-P', script).status, 1);
  assert.equal(blender('-b', good.blend, '-P', script).status, 0);
});
