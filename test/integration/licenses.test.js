// 우리가 정하지 않은 약속(GLB 파일 형식, VRM 메타, 디스크)과 만나는 곳을 확인한다.
// GLB 형식: https://github.com/KhronosGroup/glTF/blob/748284ce8a88a147e7369ac404963d561a80b44f/specification/2.0/Specification.adoc (2026-12-30)
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { readGltf } from '../../src/licenses/glb.ts';
import { buildNotices } from '../../src/licenses/build.ts';

const readFixture = name => JSON.parse(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));
const { creditNotNeeded, creditNeeded } = readFixture('assets.json');
/** 저작자 표시가 필요한 모델의 기록. 라이선스 주소는 모델에 적힌 것과 같다. */
const creditedModel = { ...creditNeeded, credit: { ...creditNeeded.credit, license: creditNotNeeded.license, license_url: creditNotNeeded.license_url } };
const real = readFixture('vrm-extensions.json');
const CLI = join(import.meta.dirname, '../../src/licenses/cli.ts');

const JSON_CHUNK = 0x4E4F534A;
const BIN_CHUNK = 0x004E4942;

/** 모델 없이 파일 형식만 갖춘 작은 GLB를 만든다. */
function makeGlb(chunks, { magic = 0x46546C67, version = 2, extraLength = 0 } = {}) {
  const parts = chunks.map(([type, data]) => {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(data.length, 0);
    head.writeUInt32LE(type, 4);
    return Buffer.concat([head, data]);
  });
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(magic, 0);
  head.writeUInt32LE(version, 4);
  head.writeUInt32LE(12 + body.length + extraLength, 8);
  return Buffer.concat([head, body]);
}

/** JSON 길이가 4의 배수가 되도록 공백으로 채운다. GLB가 요구한다. */
function jsonBytes(value) {
  const text = Buffer.from(JSON.stringify(value));
  return Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, ' ')]);
}
const glbOf = value => makeGlb([[JSON_CHUNK, jsonBytes(value)], [BIN_CHUNK, Buffer.alloc(8)]]);
const vrmWith = change => ({ VRMC_vrm: { specVersion: '1.0', meta: { ...real['Seed-san.vrm'].extensions.VRMC_vrm.meta, creditNotation: 'unnecessary', ...change } } });
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

/** 에셋 폴더와 매니페스트가 있는 임시 프로젝트를 만든다. files는 { 이름: 내용 }이다. */
function makeProject(t, manifest, files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'licenses-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [name, bytes] of Object.entries({ 'licenses.manifest.json': JSON.stringify(manifest), ...files })) {
    mkdirSync(dirname(join(root, 'assets', name)), { recursive: true });
    writeFileSync(join(root, 'assets', name), bytes);
  }
  return root;
}

/** 모델 하나만 있는 프로젝트를 검사한다. change로 매니페스트를 바꾼다. */
function checkModel(t, extensions, change = {}, file = 'avatar.vrm') {
  const bytes = glbOf({ extensions });
  const asset = { ...creditNotNeeded, file, sha256: sha256(bytes), ...change };
  return buildNotices(makeProject(t, [asset], { [file]: bytes }));
}

function assertOneProblem(problems, reason) {
  assert.equal(problems.length, 1, JSON.stringify(problems));
  assert.match(problems[0], reason);
}

test('reads the JSON of a GLB with padding and a binary chunk', () => {
  for (const name of ['a', 'ab', 'abc', '아바타']) assert.deepEqual(readGltf(glbOf({ name })), { name });
  assert.deepEqual(readGltf(makeGlb([[JSON_CHUNK, jsonBytes({ a: 1 })], [BIN_CHUNK, Buffer.alloc(0)]])), { a: 1 });
});

test('damaged or disguised GLB files are refused, each for its own reason', () => {
  const json = [JSON_CHUNK, jsonBytes({ a: 1 })];
  const whole = makeGlb([json]);
  const hugeChunk = Buffer.from(whole);
  hugeChunk.writeUInt32LE(0xFFFFFFFC, 12);
  const cases = [
    [Buffer.alloc(0), /헤더/],
    [whole.subarray(0, 11), /헤더/],
    [makeGlb([json], { magic: 0 }), /GLB가 아님/],
    [makeGlb([json], { version: 1 }), /버전/],
    [whole.subarray(0, whole.length - 4), /길이/],
    [makeGlb([json], { extraLength: 4 }), /길이/],
    [hugeChunk, /청크/],
    [makeGlb([[JSON_CHUNK, Buffer.from('{} ')]]), /청크/],
    [Buffer.concat([makeGlb([json], { extraLength: 4 }), Buffer.alloc(4)]), /청크/],
    [Buffer.concat([makeGlb([json], { extraLength: 2 }), Buffer.alloc(2)]), /청크/],
    [makeGlb([]), /JSON/],
    [makeGlb([[BIN_CHUNK, Buffer.alloc(4)], json]), /JSON/],
    [makeGlb([json, json]), /JSON/],
    [makeGlb([[JSON_CHUNK, Buffer.from([0x22, 0xFF, 0x22, 0x20])]]), /UTF-8/],
    [makeGlb([[JSON_CHUNK, Buffer.from('{a: ')]]), /JSON/],
  ];
  for (const [bytes, reason] of cases) {
    let message = 'accepted';
    try { readGltf(bytes); } catch (error) { message = error.message; }
    assert.match(message, reason);
  }
});

test('real VRM 1.0 metadata passes with a matching record', t => {
  const { otherLicenseUrl } = real['AvatarSample_B.vrm'].extensions.VRMC_vrm.meta;
  assert.deepEqual(checkModel(t, real['AvatarSample_B.vrm'].extensions,
    { other_license: { url: otherLicenseUrl, checked_on: '2026-12-30', restrictions: ['No CC0 redistribution'] } }), []);
  assert.deepEqual(checkModel(t, real['Seed-san.vrm'].extensions, creditedModel), []);
});

test('the recorded license address must be the one written in the model', t => {
  assertOneProblem(checkModel(t, real['Seed-san.vrm'].extensions, creditNeeded), /license_url/);
  assertOneProblem(checkModel(t, vrmWith({}), { license_url: 'https://example.com/license' }), /license_url/);
});

test('a familiar file name does not hide VRM 0.x metadata', t => {
  assertOneProblem(checkModel(t, real['AvatarSample_A.vrm'].extensions, {}, 'AvatarSample_A.vrm'), /0\.x/);
  assertOneProblem(checkModel(t, { ...vrmWith({}), ...real['AvatarSample_A.vrm'].extensions }), /0\.x/);
});

test('a model is recognized by its content, not by its extension', t => {
  assertOneProblem(checkModel(t, vrmWith({ commercialUsage: 'personalNonProfit' }), {}, 'avatar.bin'), /commercialUsage/);
  assertOneProblem(checkModel(t, {}, {}, 'avatar.vrm'), /라이선스 정보가 없음/);
  assert.deepEqual(checkModel(t, {}, {}, 'avatar.vrm.glb'), []);
  const note = { ...creditNotNeeded, file: 'avatar.vrm.txt', sha256: sha256('note') };
  assert.deepEqual(buildNotices(makeProject(t, [note], { 'avatar.vrm.txt': 'note' })), []);
});

test('an unknown VRM version is rejected', t => {
  for (const specVersion of ['1.1', '1.0-beta', undefined]) {
    assertOneProblem(checkModel(t, { VRMC_vrm: { ...vrmWith({}).VRMC_vrm, specVersion } }), /specVersion/);
  }
});

test('the model itself must allow everyone, companies and the standard license', t => {
  const refused = {
    avatarPermission: ['onlyAuthor', 'onlySeparatelyLicensedPerson', undefined],
    commercialUsage: ['personalNonProfit', 'personalProfit', undefined],
    licenseUrl: ['https://example.com/', '', undefined],
  };
  for (const [field, values] of Object.entries(refused)) {
    for (const value of values) assertOneProblem(checkModel(t, vrmWith({ [field]: value })), new RegExp(field));
  }
});

test('the record cannot allow more than the model does', t => {
  for (const modification of ['prohibited', undefined]) {
    assertOneProblem(checkModel(t, vrmWith({ modification })), /modification/);
    assert.deepEqual(checkModel(t, vrmWith({ modification }), { modification: 'disallow' }), []);
  }
  assert.deepEqual(checkModel(t, vrmWith({ modification: 'allowModification' })), []);
  for (const allowRedistribution of [false, undefined]) {
    assertOneProblem(checkModel(t, vrmWith({ allowRedistribution })), /allowRedistribution/);
    assert.deepEqual(checkModel(t, vrmWith({ allowRedistribution }), { redistribution: 'disallow' }), []);
  }
  for (const creditNotation of ['required', undefined]) {
    assertOneProblem(checkModel(t, vrmWith({ creditNotation })), /creditNotation/);
  }
});

test('redistributing a changed model needs its own permission', t => {
  const changed = { modifications: ['Recolored'] };
  const model = vrmWith({ modification: 'allowModification' });
  assertOneProblem(checkModel(t, model, changed), /allowModificationRedistribution/);
  assert.deepEqual(checkModel(t, model), []);
  assert.deepEqual(checkModel(t, model, { ...changed, redistribution: 'disallow' }), []);
  assert.deepEqual(checkModel(t, vrmWith({ modification: 'allowModificationRedistribution' }), changed), []);
});

test('extra license fields that are not text are rejected, not ignored', t => {
  for (const field of ['otherLicenseUrl', 'thirdPartyLicenses']) {
    for (const value of [['https://example.com/terms'], {}, 7, null]) {
      assertOneProblem(checkModel(t, vrmWith({ [field]: value })), new RegExp(`모델의 ${field}`));
    }
    assert.deepEqual(checkModel(t, vrmWith({ [field]: '' })), []);
  }
});

test('a separate license needs a dated record of the same address and its restrictions', t => {
  const url = 'https://example.com/terms';
  const model = vrmWith({ otherLicenseUrl: url });
  const record = { url, checked_on: '2026-12-30', restrictions: ['No resale'] };
  assert.deepEqual(checkModel(t, model, { other_license: record }), []);
  assert.deepEqual(checkModel(t, model, { other_license: { ...record, restrictions: [] } }), []);
  const refused = [
    undefined, { ...record, url: `${url}/old` },
    ...[undefined, 'yesterday', '2026', '2026-13-01', '2026-02-30'].map(checked_on => ({ ...record, checked_on })),
    ...[undefined, 'No resale', [''], ['unknown']].map(restrictions => ({ ...record, restrictions })),
  ];
  for (const other_license of refused) assertOneProblem(checkModel(t, model, { other_license }), /otherLicenseUrl/);
});

test('a model that mentions third party licenses needs a list of parts', t => {
  const model = vrmWith({ thirdPartyLicenses: 'Hat: CC BY 4.0' });
  assertOneProblem(checkModel(t, model), /thirdPartyLicenses/);
  assert.deepEqual(checkModel(t, model, { third_party_parts: [creditNeeded] }), []);
});

test('a file that changed after it was checked is rejected', t => {
  assertOneProblem(checkModel(t, vrmWith({}), { sha256: sha256('old') }), /sha256/);
  assertOneProblem(checkModel(t, vrmWith({}), { sha256: undefined }), /sha256/);
});

test('files and records must match one to one', t => {
  const asset = { ...creditNotNeeded, file: 'textures/skin.png', sha256: sha256('png') };
  const files = { 'textures/skin.png': 'png' };
  assert.deepEqual(buildNotices(makeProject(t, [asset], files)), []);
  assertOneProblem(buildNotices(makeProject(t, [asset], { ...files, 'textures/new.png': 'png' })), /^textures\/new\.png: /);
  const twin = { ...asset, asset_id: 'twin' };
  assertOneProblem(buildNotices(makeProject(t, [asset, twin], files)), /^textures\/skin\.png: .*file/);
  assertOneProblem(buildNotices(makeProject(t, [asset, { ...asset, file: 'b.png' }], { ...files, 'b.png': 'png' })), /^avatar-base: .*asset_id/);
  assert.deepEqual(buildNotices(makeProject(t, [asset, { ...twin, file: 'b.png' }], { ...files, 'b.png': 'png' })), []);
  assertOneProblem(buildNotices(makeProject(t, [asset])), /파일이 없음/);
  assertOneProblem(buildNotices(makeProject(t, [{ ...asset, file: undefined }])), /파일이 없음/);
  assertOneProblem(buildNotices(makeProject(t, [{ ...asset, file: '../assets/textures/skin.png' }], {})), /파일이 없음/);
});

test('files put straight into public are rejected, except the two notices', t => {
  const root = makeProject(t, []);
  const put = name => {
    mkdirSync(dirname(join(root, 'public', name)), { recursive: true });
    writeFileSync(join(root, 'public', name), 'x');
  };
  put('licenses/NOTICE.txt');
  put('licenses/credits.json');
  assert.deepEqual(buildNotices(root), []);
  for (const name of ['avatar.vrm', 'textures/skin.png', 'licenses/avatar.vrm', 'models/NOTICE.txt']) {
    put(name);
    const problems = buildNotices(root);
    assert.equal(problems.length, 1);
    assert.ok(problems[0].startsWith(`public/${name}: `), problems[0]);
    rmSync(join(root, 'public', name));
  }
});

test('a damaged model file is reported with its name', t => {
  const asset = { ...creditNotNeeded, sha256: sha256('glTF') };
  assertOneProblem(buildNotices(makeProject(t, [asset], { 'avatar.vrm': 'glTF' })), /^avatar-base: avatar\.vrm.*헤더/);
  const plain = { ...creditNotNeeded, sha256: sha256('text') };
  assertOneProblem(buildNotices(makeProject(t, [plain], { 'avatar.vrm': 'text' })), /^avatar-base: avatar\.vrm/);
});

test('a manifest that is not a list is rejected', t => {
  assertOneProblem(buildNotices(makeProject(t, { assets: [] })), /목록/);
});

test('a missing manifest stops the check instead of counting as an empty list', t => {
  const root = makeProject(t, [], {});
  rmSync(join(root, 'assets/licenses.manifest.json'));
  assert.throws(() => buildNotices(root), { code: 'ENOENT' });
});

test('a failed check leaves no notice from an earlier run', t => {
  const asset = { ...creditNotNeeded, file: 'hat.png', sha256: sha256('png') };
  const root = makeProject(t, [asset], { 'hat.png': 'png' });
  const left = () => ['NOTICE.txt', 'credits.json'].filter(name => existsSync(join(root, 'public/licenses', name)));
  const rewrite = text => writeFileSync(join(root, 'assets/licenses.manifest.json'), text);

  assert.deepEqual(buildNotices(root), []);
  assert.deepEqual(left(), ['NOTICE.txt', 'credits.json']);
  rewrite(JSON.stringify([{ ...asset, commercial_use: 'unknown' }]));
  assert.equal(buildNotices(root).length, 1);
  assert.deepEqual(left(), []);

  rewrite(JSON.stringify([asset]));
  assert.deepEqual(buildNotices(root), []);
  rewrite('[');
  assert.throws(() => buildNotices(root));
  assert.deepEqual(left(), []);
});

test('the command writes both files only when every asset passes', t => {
  const run = root => spawnSync(process.execPath, [CLI], { cwd: root, encoding: 'utf8' });
  const output = (root, name) => join(root, 'public/licenses', name);

  const empty = makeProject(t, []);
  assert.equal(run(empty).status, 0);
  assert.equal(readFileSync(output(empty, 'NOTICE.txt'), 'utf8'), '');
  assert.equal(readFileSync(output(empty, 'credits.json'), 'utf8'), '[]\n');

  const asset = { ...creditNotNeeded, file: 'hat.png', sha256: sha256('png'), third_party_parts: [creditNeeded] };
  const good = makeProject(t, [asset], { 'hat.png': 'png' });
  assert.equal(run(good).status, 0);
  assert.match(readFileSync(output(good, 'NOTICE.txt'), 'utf8'), /^Hat © Hat Studio/);
  assert.deepEqual(JSON.parse(readFileSync(output(good, 'credits.json'), 'utf8')), [{ ...creditNeeded.credit, modifications: creditNeeded.modifications }]);

  const bad = makeProject(t, [{ ...asset, commercial_use: 'unknown' }], { 'hat.png': 'png' });
  const refused = run(bad);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /- avatar-base: commercial_use[^]*문제 1개/);
  assert.equal(existsSync(output(bad, 'NOTICE.txt')), false);
});

test('a file kept only on this computer passes with its own record and appears in the notices', t => {
  const hat = { ...creditNotNeeded, ...creditNeeded, asset_id: 'local-hat', file: 'local/hat.png', sha256: sha256('png') };
  const files = { 'local/hat.png': 'png', 'local/avatar.config.json': '{}' };
  const root = makeProject(t, [], { ...files, 'local/licenses.manifest.json': JSON.stringify([hat]) });
  assert.deepEqual(buildNotices(root), []);
  assert.match(readFileSync(join(root, 'public/licenses/NOTICE.txt'), 'utf8'), /Hat Studio/);
});

test('a file kept only on this computer is rejected without a good record', t => {
  const hat = { ...creditNotNeeded, ...creditNeeded, asset_id: 'local-hat', file: 'local/hat.png', sha256: sha256('png') };
  const check = local => buildNotices(makeProject(t, [], { 'local/hat.png': 'png', ...(local && { 'local/licenses.manifest.json': JSON.stringify(local) }) }));
  for (const [local, reason] of [[null, /local\/hat\.png/], [[], /local\/hat\.png/], [[{ ...hat, commercial_use: 'disallow' }], /local-hat: commercial_use/], [{}, /local\/licenses\.manifest\.json/]]) {
    const problems = check(local);
    assert.equal(problems.length > 0, true);
    assert.match(problems.join('\n'), reason);
  }
});
