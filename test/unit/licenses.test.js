import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkAsset } from '../../src/licenses/manifest.ts';
import { collectCredits, creditsJson, noticeText } from '../../src/licenses/notice.ts';

const { creditNotNeeded, creditNeeded } = JSON.parse(readFileSync(new URL('../fixtures/assets.json', import.meta.url)));
const without = (item, key) => Object.fromEntries(Object.entries(item).filter(([name]) => name !== key));
/** 고지에 나가야 하는 모양. 바꾼 내용은 credit 밖에 적혀 있다. */
const publicCredit = { ...creditNeeded.credit, modifications: creditNeeded.modifications };
const withCredit = change => ({ ...creditNeeded, credit: { ...creditNeeded.credit, ...change } });

const noCreditHat = { ...creditNotNeeded, name: 'hat' };

/** 같은 기록을 본체로도, 부품으로도 넣어 본다. 이유는 정확히 하나여야 한다. */
function assertRejected(item, reason) {
  const asBody = { ...creditNotNeeded, license_evidence_ref: undefined, source_tool: undefined, ...item };
  const asPart = { ...creditNotNeeded, third_party_parts: [item] };
  for (const [asset, label] of [[asBody, 'avatar-base'], [asPart, 'avatar-base › hat']]) {
    const problems = checkAsset(asset);
    assert.equal(problems.length, 1, `${label}: ${JSON.stringify(problems)}`);
    assert.ok(problems[0].startsWith(`${label}: `), problems[0]);
    assert.match(problems[0], reason);
  }
}

test('complete records pass, with or without credit', () => {
  assert.deepEqual(checkAsset(creditNotNeeded), []);
  assert.deepEqual(checkAsset({ ...creditNotNeeded, third_party_parts: [creditNeeded, { ...creditNotNeeded, name: 'shoes' }] }), []);
  assert.deepEqual(checkAsset(withBody({ ...creditNeeded, modifications: [] })), []);
});
const withBody = item => ({ ...creditNotNeeded, ...item });

test('commercial use passes only when it says allow', () => {
  for (const value of ['disallow', 'unknown', '', null, true, undefined]) {
    assertRejected({ ...creditNeeded, commercial_use: value }, /commercial_use/);
  }
});

test('modification and redistribution must be decided', () => {
  for (const field of ['modification', 'redistribution']) {
    assert.deepEqual(checkAsset({ ...creditNotNeeded, [field]: 'disallow' }), []);
    for (const value of ['unknown', null, undefined]) {
      assertRejected({ ...creditNeeded, modifications: [], [field]: value }, new RegExp(field));
    }
  }
});

test('changing an asset that forbids changes is rejected', () => {
  assertRejected({ ...creditNeeded, modification: 'disallow' }, /modifications/);
  const noCredit = { ...creditNotNeeded, name: 'hat', modification: 'disallow' };
  assert.deepEqual(checkAsset(noCredit), []);
  assertRejected({ ...noCredit, modifications: ['Recolored'] }, /modifications/);
});

test('what was changed must be listed even when no credit is needed', () => {
  for (const value of ['Recolored', [''], null, undefined]) {
    assertRejected({ ...creditNeeded, modifications: value }, /modifications/);
    assertRejected({ ...creditNotNeeded, name: 'hat', modifications: value }, /modifications/);
  }
});

test('assets and parts need a name to be traced', () => {
  for (const value of [undefined, null, '', 'unknown', 7]) {
    const body = checkAsset({ ...creditNotNeeded, asset_id: value });
    assert.equal(body.length, 1);
    assert.match(body[0], /asset_id/);
    const part = checkAsset({ ...creditNotNeeded, third_party_parts: [creditNeeded, { ...creditNeeded, name: value }] });
    assert.equal(part.length, 1);
    assert.match(part[0], /^avatar-base › 2번째 부품: name/);
  }
});

test('an asset without any source is rejected', () => {
  const item = without(creditNeeded, 'source_url');
  assert.match(checkAsset({ ...creditNotNeeded, third_party_parts: [item] }).join(), /^avatar-base › hat: source_url/);
  assert.match(checkAsset({ ...creditNotNeeded, source_tool: ' ' }).join(), /^avatar-base: source_url/);
});

test('writing unknown is the same as leaving a text empty', () => {
  for (const value of ['unknown', ' Unknown ']) {
    assert.match(checkAsset({ ...creditNotNeeded, source_tool: value }).join(), /^avatar-base: source_url/);
    assertRejected({ ...noCreditHat, license_evidence_ref: value }, /license_evidence_ref/);
    assertRejected(withCredit({ license: value }), /credit\.license/);
    assertRejected(withCredit({ copyright_notice: value }), /credit\.copyright_notice/);
    assertRejected({ ...creditNeeded, modifications: [value] }, /modifications/);
  }
});

test('credit_required must be a real boolean', () => {
  for (const value of ['false', 'true', 0, 1, null, undefined]) {
    assertRejected({ ...creditNeeded, credit_required: value }, /credit_required/);
  }
});

test('no credit needs a reference to the evidence', () => {
  for (const value of ['', '  ', null, undefined]) {
    assertRejected({ ...noCreditHat, license_evidence_ref: value }, /license_evidence_ref/);
  }
});

test('the license must be known even when no credit is needed', () => {
  for (const field of ['license', 'license_url']) {
    for (const value of ['', 'unknown', null, undefined]) {
      // 본체의 칸이 부품을 채워 주지 않는지도 assertRejected가 함께 본다.
      assertRejected({ ...noCreditHat, [field]: value }, new RegExp(`false인데 ${field}`));
    }
  }
});

/** 같은 라이선스를 저작자 표시가 필요한 기록과 필요 없는 기록에 적어 본다. */
const bothWays = (license, license_url, change) => [
  { ...withCredit({ license, license_url }), ...change },
  { ...noCreditHat, license, license_url, ...change },
];
const CC = 'https://creativecommons.org/licenses';
const SITE = 'https://example.com/hat';
/** CC 라이선스는 저작자 표시를 요구하므로 표시가 필요한 기록으로만 시험한다. */
const withCC = (license, address, change) => ({ ...withCredit({ license, license_url: address }), ...change });

test('a non-commercial CC license cannot be recorded as commercial', () => {
  for (const [license, address] of [['CC-BY-NC-4.0', `${CC}/by-nc/4.0/`], ['CC-BY-NC-SA-2.0-UK', `${CC}/by-nc-sa/2.0/uk/`]]) {
    assertRejected(withCC(license, address), /NC/);
    // 상업 이용이 안 된다고 바르게 적으면 모순은 없고, 상업 이용 불가라는 이유 하나만 남는다.
    assertRejected(withCC(license, address, { commercial_use: 'disallow' }), /"allow"가 아님/);
  }
  assert.deepEqual(checkAsset(withBody(withCC('CC-BY-SA-4.0', `${CC}/by-sa/4.0/deed.ko`))), []);
});

test('a CC license that forbids sharing changes cannot be recorded with changes', () => {
  const item = withCC('CC-BY-ND-4.0', `${CC}/by-nd/4.0/`);
  assertRejected(item, /ND/);
  assert.deepEqual(checkAsset(withBody({ ...item, modifications: [] })), []);
});

test('a CC license must use its standard name and matching address', () => {
  const names = [
    'CC BY Non Commercial', 'Creative Commons Attribution Non Commercial 4.0', 'CC BY No Derivatives', 'cc_by_nc_sa',
    'CCBY-NC', 'Licensed under CC BY-NC', 'CreativeCommons BY-NC', 'Licensed under CCBY', 'CC-BY', 'CC-BY-4.0',
  ];
  for (const license of names) for (const item of bothWays(license, SITE)) assertRejected(item, /표준 이름/);
  for (const [license, address] of [['CC-BY-4.0', `${CC}/by-nc/4.0/`], ['CC-BY-4.0', `${CC}/by/3.0/`], ['Free', `${CC}/by-nc/4.0/`],
    ['CC-BY-4.0 or MIT', `${CC}/by/4.0/`], ['My CC-BY-4.0', `${CC}/by/4.0/`], ['CC-BY-2.0-UK', `${CC}/by/2.0/`]]) {
    for (const item of bothWays(license, address)) assertRejected(item, /표준 이름/);
  }
  for (const license of ['NC Studio License', 'Accord NC', 'CCTV NC']) {
    for (const item of bothWays(license, SITE)) assert.deepEqual(checkAsset(withBody(item)), []);
  }
});

// SPDX v3.29.0 · https://github.com/spdx/license-list-data/blob/v3.29.0/json/licenses.json (2026-12-30)
test('CC identifiers must exist in the supported SPDX list', () => {
  for (const [id, path] of [['CC-BY-9.9', 'by/9.9/'], ['CC-BY-4.0-US', 'by/4.0/us/']]) {
    assertRejected(withCC(id, CC + '/' + path), /표준 이름/);
  }
});

test('CC BY-NC-ND 1.0 uses its historical ND-NC URL but still forbids commercial use', () => {
  const item = withCC('CC-BY-NC-ND-1.0', CC + '/by-nd-nc/1.0/legalcode', { modifications: [] });
  assertRejected(item, /금지함\(NC\)/);
});

test('a CC address must select the declared jurisdiction and license', () => {
  for (const suffix of ['de/', 'de/legalcode', '../../by-nc/4.0/', '../4.0/', 'other']) {
    assertRejected(withCC('CC-BY-3.0', CC + '/by/3.0/' + suffix), /표준 이름/);
  }
  for (const suffix of ['', 'legalcode', 'deed.ko', 'legalcode.de#s3']) {
    const item = withCC('CC-BY-3.0-DE', CC + '/by/3.0/de/' + suffix);
    assert.deepEqual(checkAsset(withBody(item)), []);
  }
});

test('a CC license that asks for credit cannot be recorded as needing none', () => {
  assertRejected({ ...noCreditHat, license: 'CC-BY-4.0', license_url: `${CC}/by/4.0/` }, /저작자 표시/);
  for (const item of bothWays('CC0-1.0', 'https://creativecommons.org/publicdomain/zero/1.0/')) assert.deepEqual(checkAsset(withBody(item)), []);
});

test('addresses must be web addresses', () => {
  for (const value of ['not a url', 'example.com', 'ftp://example.com/a', 'https://', 'see https://example.com', ' https://example.com', 'https://example.com/a b']) {
    assertRejected({ ...noCreditHat, license_url: value }, /license_url/);
    assertRejected(withCredit({ source_url: value }), /credit\.source_url/);
    assertRejected({ ...creditNeeded, source_url: value }, /source_url/);
  }
  assert.deepEqual(checkAsset({ ...creditNotNeeded, license_url: 'http://example.com/a' }), []);
});

test('credit needs every field that the notice must show', () => {
  for (const field of ['title', 'author', 'source_url', 'license', 'license_url', 'attribution_text']) {
    for (const value of ['', null, undefined]) assertRejected(withCredit({ [field]: value }), new RegExp(`credit\\.${field}`));
  }
  for (const value of ['yes', undefined]) assertRejected(withCredit({ non_affiliation: value }), /credit\.non_affiliation/);
});

test('a missing copyright or disclaimer notice must be written as null', () => {
  for (const field of ['copyright_notice', 'disclaimer_notice']) {
    assert.deepEqual(checkAsset(withBody(withCredit({ [field]: 'text' }))), []);
    assert.deepEqual(checkAsset(withBody(withCredit({ [field]: null }))), []);
    for (const value of ['', undefined]) assertRejected(withCredit({ [field]: value }), new RegExp(`credit\\.${field}`));
  }
});

test('the list of parts must be written even when it is empty', () => {
  for (const value of [undefined, null, {}]) {
    const problems = checkAsset({ ...creditNotNeeded, third_party_parts: value });
    assert.equal(problems.length, 1);
    assert.match(problems[0], /^avatar-base: third_party_parts/);
  }
});

test('records that are not objects are rejected instead of crashing', () => {
  for (const value of [null, 'avatar', []]) assert.match(checkAsset(value).join(), /^이름 없는 에셋: /);
  assert.match(checkAsset({ ...creditNotNeeded, third_party_parts: [null] }).join(), /^avatar-base › 1번째 부품: /);
});

test('only assets that need credit are listed, body before parts, in manifest order', () => {
  const body = { ...creditNotNeeded, ...withCredit({ title: 'Body' }) };
  const parts = [withCredit({ title: 'Part 1' }), creditNotNeeded, withCredit({ title: 'Part 2' })];
  const assets = [{ ...body, third_party_parts: parts }, creditNotNeeded, { ...body, credit: { ...body.credit, title: 'Last' } }];
  assert.deepEqual(collectCredits(assets).map(({ title }) => title), ['Body', 'Part 1', 'Part 2', 'Last']);
});

test('public files carry the credit fields and nothing else', () => {
  const leaky = withCredit({ license_evidence_ref: 'PRIVATE-3', receipt: 'PRIVATE-4' });
  const credits = collectCredits([{ ...creditNotNeeded, third_party_parts: [leaky] }]);
  assert.deepEqual(credits, [publicCredit]);
  assert.deepEqual(JSON.parse(creditsJson(credits)), [publicCredit]);
  assert.doesNotMatch(creditsJson(credits) + noticeText(credits), /PRIVATE|license_evidence_ref/);
});

test('the notice shows author, source, license and changes', () => {
  assert.equal(noticeText([publicCredit]), `Hat © Hat Studio, licensed under CC BY 4.0. Changes were made.
Title: Hat
Author: Hat Studio
Source: https://example.com/hat
License: CC-BY-4.0 (https://creativecommons.org/licenses/by/4.0/)
Changes: Recolored; Resized
Copyright: © 2026 Hat Studio
`);
  const unchanged = { ...publicCredit, modifications: [], copyright_notice: null, disclaimer_notice: 'No warranty' };
  const lines = noticeText([publicCredit, unchanged]).split('\n');
  assert.equal(lines.filter(line => line === '').length, 2); // 항목 사이 한 줄, 파일 끝 한 줄
  assert.deepEqual(lines.slice(-4), ['License: CC-BY-4.0 (https://creativecommons.org/licenses/by/4.0/)', 'Changes: none', 'Disclaimer: No warranty', '']);
});

test('nothing to credit gives an empty notice and an empty list', () => {
  assert.equal(noticeText([]), '');
  assert.equal(creditsJson([]), '[]\n');
});
