export type Json = Record<string, unknown>;

const CREDIT_TEXTS = ['title', 'author', 'license', 'attribution_text'];
const CREDIT_ADDRESSES = ['source_url', 'license_url'];
const CREDIT_NOTICES = ['copyright_notice', 'disclaimer_notice'];

/** 객체가 아닌 값은 빈 객체로 본다. 없으면 빈칸이 섞인 목록에서 이유를 말하지 못하고 멈춘다. */
export function asObject(value: unknown): Json {
  return typeof value === 'object' && value !== null ? value as Json : {};
}

/** 글자가 실제로 적혀 있는지 본다. 없으면 공백만 적힌 칸도 채운 것으로 센다. */
export function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

/** 매니페스트의 글자 칸에 확인한 내용이 있는지 본다. 없으면 "unknown"이라고 적은 칸이 확인한 것으로 넘어간다. */
export function isKnown(value: unknown): value is string {
  return hasText(value) && value.trim().toLowerCase() !== 'unknown';
}

/** 웹 주소 모양인지 본다. 접속해 보지는 않는다. 없으면 "나중에 확인" 같은 글이 주소로 고지에 나간다. */
function isWebAddress(value: unknown): value is string {
  return hasText(value) && /^https?:\/\/\S+$/.test(value) && URL.canParse(value);
}

/**
 * 에셋 하나를 본체와 부품으로 나눠 각각 검사하고, 문제를 "이름: 이유"로 모은다.
 * 없으면 본체만 허락받고 부품의 조건은 아무도 확인하지 않게 된다.
 */
export function checkAsset(value: unknown): string[] {
  const asset = asObject(value);
  const problems = checkTerms(asset);
  if (!isKnown(asset.asset_id)) problems.push('asset_id가 없음');
  // 부품이 없으면 []라고 적게 한다. 칸 이름을 잘못 적어 부품 검사를 건너뛰는 일을 막는다.
  if (!Array.isArray(asset.third_party_parts)) problems.push('third_party_parts가 목록이 아님. 부품이 없으면 []로 적기');

  const label = isKnown(asset.asset_id) ? asset.asset_id : '이름 없는 에셋';
  return [
    ...problems.map(problem => `${label}: ${problem}`),
    ...partsOf(asset).flatMap((part, index) => checkPart(part, index).map(problem => `${label} › ${problem}`)),
  ];
}

/** 부품 하나를 검사한다. 이름이 없으면 몇 번째인지로 알려 준다. 없으면 어느 부품을 고쳐야 하는지 알 수 없다. */
function checkPart(part: Json, index: number): string[] {
  const named = isKnown(part.name);
  const problems = named ? checkTerms(part) : ['name이 없음', ...checkTerms(part)];
  return problems.map(problem => `${named ? part.name : `${index + 1}번째 부품`}: ${problem}`);
}

/** 에셋에 들어간 부품 목록. 검사와 고지가 같은 목록을 읽게 한다. */
export function partsOf(asset: Json): Json[] {
  return Array.isArray(asset.third_party_parts) ? asset.third_party_parts.map(asObject) : [];
}

/**
 * 본체나 부품 하나의 출처와 허락 범위를 본다. 자기 칸만 읽으므로 본체 값이 부품에 이어지지 않는다.
 * 없으면 "모름"으로 남겨 둔 에셋이 허락받은 것처럼 섞인다.
 */
function checkTerms(item: Json): string[] {
  const problems: string[] = [];
  if (!isWebAddress(item.source_url) && !isKnown(item.source_tool)) problems.push('source_url(웹 주소)이나 source_tool에 출처가 없음');
  if (item.commercial_use !== 'allow') problems.push('commercial_use가 "allow"가 아님');
  for (const field of ['modification', 'redistribution']) {
    if (item[field] !== 'allow' && item[field] !== 'disallow') problems.push(`${field}이 "allow"나 "disallow"가 아님`);
  }
  return [...problems, ...checkChanges(item), ...checkCredit(item), ...checkCreativeCommons(item)];
}

/**
 * 우리가 바꾼 내용을 적었는지, 바꿔도 되는 에셋인지 본다. 바꾸지 않았으면 []로 적게 한다.
 * 저작자 표시가 필요 없는 에셋에도 묻는다. 없으면 수정하거나 수정본을 배포하면 안 되는 에셋을 알아채지 못한다.
 */
function checkChanges(item: Json): string[] {
  const changes = item.modifications;
  if (!Array.isArray(changes) || !changes.every(isKnown)) return ['modifications가 바꾼 내용의 목록이 아님. 바꾸지 않았으면 []로 적기'];
  return changes.length && item.modification === 'disallow' ? ['modifications에 바꾼 내용이 있지만 수정이 허락되지 않음'] : [];
}

/**
 * 저작자 표시가 필요한지에 따라 있어야 할 기록이 다르다. 필요하면 고지에 쓸 내용, 필요 없으면 그렇게 판단한 증빙이다.
 * 없으면 확인하지 않은 에셋이 "표시할 필요 없음"으로 조용히 넘어간다.
 */
function checkCredit(item: Json): string[] {
  if (item.credit_required === true) return checkCreditFields(asObject(item.credit));
  if (item.credit_required !== false) return ['credit_required가 true나 false가 아님'];
  const problems = ['license', 'license_evidence_ref'].filter(field => !isKnown(item[field])).map(field => `credit_required가 false인데 ${field}이 없음`);
  return isWebAddress(item.license_url) ? problems : [...problems, 'credit_required가 false인데 license_url이 웹 주소가 아님'];
}

/** 라이선스 이름과 주소를 적은 곳. 고지에 나갈 에셋은 credit 안에, 나머지는 바로 적는다. */
export function licenseOf(item: Json): Json {
  return item.credit_required === true ? asObject(item.credit) : item;
}

/**
 * CC 라이선스가 금지하거나 요구하는 것과 우리 기록이 어긋나는지 본다. NC는 상업 이용 금지, ND는 수정본 배포 금지, BY는 저작자 표시다.
 * 없으면 이름에 "상업 불가"라고 적힌 에셋도 commercial_use를 잘못 적으면 통과한다. CC가 아닌 라이선스는 사람이 읽는다.
 */
function checkCreativeCommons(item: Json): string[] {
  const { license, license_url } = licenseOf(item);
  if (!isKnown(license) || !isWebAddress(license_url)) return []; // 빠진 칸은 다른 검사가 알려 준다.
  if (!/(?<![a-z])cc(?![a-z])|(?<![a-z])ccby|creative[\s_-]*commons/i.test(`${license} ${license_url}`)) return [];

  const address = ccAddress(license);
  if (!address || !matchesCcAddress(license_url, address)) {
    return ['CC 라이선스는 "CC-BY-4.0" 같은 표준 이름과 그에 맞는 creativecommons.org 주소로 적기'];
  }
  const problems: string[] = [];
  if (license.includes('-NC') && item.commercial_use === 'allow') problems.push('commercial_use는 "allow"인데 라이선스가 상업 이용을 금지함(NC)');
  if (license.includes('-ND') && hasChanges(item)) problems.push('바꾼 내용이 있는데 라이선스가 수정본 배포를 금지함(ND)');
  if (license.includes('-BY') && item.credit_required === false) problems.push('credit_required가 false인데 라이선스가 저작자 표시를 요구함(BY)');
  return problems;
}

// SPDX v3.29.0의 CC-BY 계열. 이름 모양만 보면 존재하지 않는 버전과 지역 조합도 통과한다.
// https://github.com/spdx/license-list-data/blob/v3.29.0/json/licenses.json
const CC_EDITIONS: Record<string, string[]> = {
  'BY': ['1.0', '2.0', '2.5', '2.5-AU', '3.0', '3.0-AT', '3.0-AU', '3.0-DE', '3.0-IGO', '3.0-NL', '3.0-US', '4.0'],
  'BY-NC': ['1.0', '2.0', '2.5', '3.0', '3.0-DE', '3.0-IGO', '4.0'],
  'BY-NC-ND': ['1.0', '2.0', '2.5', '3.0', '3.0-DE', '3.0-IGO', '4.0'],
  'BY-NC-SA': ['1.0', '2.0', '2.0-DE', '2.0-FR', '2.0-UK', '2.5', '3.0', '3.0-DE', '3.0-IGO', '4.0'],
  'BY-ND': ['1.0', '2.0', '2.5', '3.0', '3.0-DE', '4.0'],
  'BY-SA': ['1.0', '2.0', '2.0-UK', '2.1-JP', '2.5', '3.0', '3.0-AT', '3.0-DE', '3.0-IGO', '4.0'],
};

/** 등록된 판본의 공식 주소를 만든다. 예를 들어 3.0-DE는 3.0/de/에 해당한다. */
function ccAddress(license: string): string | undefined {
  if (license === 'CC0-1.0') return 'https://creativecommons.org/publicdomain/zero/1.0/';
  // 1.0의 공식 경로에만 ND와 NC가 식별자와 반대 순서로 나온다.
  if (license === 'CC-BY-NC-ND-1.0') return 'https://creativecommons.org/licenses/by-nd-nc/1.0/';
  const [, kind, edition] = license.match(/^CC-(BY[A-Z-]*)-(\d.*)$/) ?? [];
  if (!CC_EDITIONS[kind]?.includes(edition)) return undefined;
  const path = edition.toLowerCase().replace('-', '/');
  return `https://creativecommons.org/licenses/${kind.toLowerCase()}/${path}/`;
}

/** 기본 주소와 번역된 요약·법문만 허용한다. 접두사만 비교하면 다른 지역판 주소도 일치한다. */
function matchesCcAddress(url: string, address: string): boolean {
  if (!url.startsWith(address)) return false;
  const { origin, pathname } = new URL(url);
  const page = origin + pathname;
  if (!page.startsWith(address)) return false;
  const suffix = page.slice(address.length);
  return suffix === '' || /^(deed|legalcode)(?:\.[a-zA-Z0-9_-]+)?$/.test(suffix);
}

/** 우리가 바꾼 내용이 하나라도 적혀 있는지 본다. */
export function hasChanges(item: Json): boolean {
  return Array.isArray(item.modifications) && item.modifications.length > 0;
}

/**
 * 고지에 나갈 칸이 모두 채워졌는지 본다. 원저작자가 고지를 주지 않았다면 null이라고 적게 한다.
 * 없으면 빠뜨린 것과 원래 없는 것을 구분하지 못한 채 불완전한 고지가 나간다.
 */
function checkCreditFields(credit: Json): string[] {
  const problems = CREDIT_TEXTS.filter(field => !isKnown(credit[field])).map(field => `credit.${field}이 비어 있음`);
  for (const field of CREDIT_ADDRESSES) {
    if (!isWebAddress(credit[field])) problems.push(`credit.${field}이 웹 주소가 아님`);
  }
  for (const field of CREDIT_NOTICES) {
    if (credit[field] !== null && !isKnown(credit[field])) problems.push(`credit.${field}이 없음. 원저작자가 주지 않았다면 null로 적기`);
  }
  if (typeof credit.non_affiliation !== 'boolean') problems.push('credit.non_affiliation이 true나 false가 아님');
  return problems;
}
