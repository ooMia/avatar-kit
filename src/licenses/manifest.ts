export type Json = Record<string, unknown>;

const CREDIT_TEXTS = ['title', 'author', 'source_url', 'license', 'license_url', 'attribution_text'];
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
export function isKnown(value: unknown): boolean {
  return hasText(value) && value.trim().toLowerCase() !== 'unknown';
}

/**
 * 에셋 하나를 본체와 부품으로 나눠 각각 검사하고, 문제를 "이름: 이유"로 모은다.
 * 없으면 본체만 허락받고 부품의 조건은 아무도 확인하지 않게 된다.
 */
export function checkAsset(value: unknown): string[] {
  const asset = asObject(value);
  const problems = checkTerms(asset);
  // 부품이 없으면 []라고 적게 한다. 칸 이름을 잘못 적어 부품 검사를 건너뛰는 일을 막는다.
  if (!Array.isArray(asset.third_party_parts)) problems.push('third_party_parts가 목록이 아님. 부품이 없으면 []로 적기');

  const label = String(asset.asset_id ?? '이름 없는 에셋');
  return [
    ...problems.map(problem => `${label}: ${problem}`),
    ...partsOf(asset).flatMap((part, index) =>
      checkTerms(part).map(problem => `${label} › ${part.name ?? `${index + 1}번째 부품`}: ${problem}`)),
  ];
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
  if (!isKnown(item.source_url) && !isKnown(item.source_tool)) problems.push('source_url이나 source_tool에 출처가 없음');
  if (item.commercial_use !== 'allow') problems.push('commercial_use가 "allow"가 아님');
  for (const field of ['modification', 'redistribution']) {
    if (item[field] !== 'allow' && item[field] !== 'disallow') problems.push(`${field}이 "allow"나 "disallow"가 아님`);
  }
  return [...problems, ...checkCredit(item)];
}

/**
 * 저작자 표시가 필요한지에 따라 있어야 할 기록이 다르다. 필요하면 고지에 쓸 내용, 필요 없으면 그렇게 판단한 증빙이다.
 * 없으면 확인하지 않은 에셋이 "표시할 필요 없음"으로 조용히 넘어간다.
 */
function checkCredit(item: Json): string[] {
  if (item.credit_required === true) return checkCreditFields(asObject(item.credit), item.modification);
  if (item.credit_required !== false) return ['credit_required가 true나 false가 아님'];
  return isKnown(item.license_evidence_ref) ? [] : ['credit_required가 false인데 license_evidence_ref가 없음'];
}

/**
 * 고지에 나갈 칸이 모두 채워졌는지 본다. 원저작자가 고지를 주지 않았다면 null이라고 적게 한다.
 * 없으면 빠뜨린 것과 원래 없는 것을 구분하지 못한 채 불완전한 고지가 나간다.
 */
function checkCreditFields(credit: Json, modification: unknown): string[] {
  const problems = CREDIT_TEXTS.filter(field => !isKnown(credit[field])).map(field => `credit.${field}이 비어 있음`);
  for (const field of CREDIT_NOTICES) {
    if (credit[field] !== null && !isKnown(credit[field])) problems.push(`credit.${field}이 없음. 원저작자가 주지 않았다면 null로 적기`);
  }
  if (typeof credit.non_affiliation !== 'boolean') problems.push('credit.non_affiliation이 true나 false가 아님');

  const changes = credit.modifications;
  if (!Array.isArray(changes) || !changes.every(isKnown)) problems.push('credit.modifications가 바꾼 내용의 목록이 아님');
  else if (changes.length && modification === 'disallow') problems.push('credit.modifications에 바꾼 내용이 있지만 수정이 허락되지 않음');
  return problems;
}
