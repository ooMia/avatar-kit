// VRM 1.0 모델 안에 적힌 라이선스를 매니페스트와 맞춰 본다.
// 값의 뜻: https://github.com/vrm-c/vrm-specification/blob/94e82dd346fa6cf0337c4421728640e5252dd38e/specification/VRMC_vrm-1.0/meta.md
import { asObject, hasChanges, hasText, isKnown, licenseOf, partsOf } from './manifest.ts';
import type { Json } from './manifest.ts';

const VRM_LICENSE = 'https://vrm.dev/licenses/1.0/';

/**
 * 모델 설명에서 VRM 라이선스 정보를 찾아 검사한다. mustBeVrm은 .vrm 파일이라는 뜻이다.
 * 없으면 이름은 유명한 샘플인데 내용은 상업 이용이 금지된 모델을 들여온다.
 */
export function checkVrm(gltf: unknown, asset: Json, mustBeVrm: boolean): string[] {
  const extensions = asObject(asObject(gltf).extensions);
  // 0.x는 칸 이름과 뜻이 달라 1.0 기준으로 판단할 수 없다.
  if (extensions.VRM) return ['VRM 0.x 라이선스 정보가 들어 있음. VRM 1.0으로 바꾼 모델만 받음'];
  if (!extensions.VRMC_vrm) return mustBeVrm ? ['.vrm 파일인데 VRM 라이선스 정보가 없음'] : [];

  const vrm = asObject(extensions.VRMC_vrm);
  if (vrm.specVersion !== '1.0') return ['VRM specVersion이 1.0이 아님'];
  const meta = asObject(vrm.meta);
  return [...checkPermissions(meta), ...checkClaims(meta, asset), ...checkExtraLicenses(meta, asset)];
}

/**
 * 누구나, 회사도 쓸 수 있는 모델인지 본다. 적혀 있지 않으면 규격의 기본값이 "금지"이므로 허용이라고 적힌 값만 받는다.
 * 없으면 제작자 본인만 쓸 수 있는 모델이 서비스에 들어간다.
 */
function checkPermissions(meta: Json): string[] {
  const problems: string[] = [];
  if (meta.avatarPermission !== 'everyone') problems.push('모델의 avatarPermission이 everyone이 아님');
  if (meta.commercialUsage !== 'corporation') problems.push('모델의 commercialUsage가 corporation이 아님');
  if (meta.licenseUrl !== VRM_LICENSE) problems.push(`모델의 licenseUrl이 ${VRM_LICENSE}이 아님`);
  return problems;
}

/** 매니페스트가 VRM 라이선스 주소를 적었고, 모델보다 많이 허락한다고 적지 않았는지 본다. 없으면 사람이 잘못 옮겨 적은 허락을 그대로 믿는다. */
function checkClaims(meta: Json, asset: Json): string[] {
  const problems: string[] = [];
  if (licenseOf(asset).license_url !== VRM_LICENSE) problems.push(`매니페스트의 license_url이 VRM 모델의 라이선스 주소(${VRM_LICENSE})가 아님`);
  const canModify = meta.modification === 'allowModification' || meta.modification === 'allowModificationRedistribution';
  if (asset.modification === 'allow' && !canModify) problems.push('매니페스트는 수정을 허용하지만 모델의 modification은 아님');
  if (asset.redistribution === 'allow' && meta.allowRedistribution !== true) {
    problems.push('매니페스트는 재배포를 허용하지만 모델의 allowRedistribution은 아님');
  }
  // 원본을 나눠 줄 권리와 고친 것을 나눠 줄 권리는 따로 적혀 있다.
  if (hasChanges(asset) && asset.redistribution === 'allow' && meta.modification !== 'allowModificationRedistribution') {
    problems.push('바꾼 모델을 재배포하려면 모델의 modification이 allowModificationRedistribution이어야 함');
  }
  if (asset.credit_required !== true && meta.creditNotation !== 'unnecessary') {
    problems.push('매니페스트는 저작자 표시가 필요 없다고 하지만 모델의 creditNotation은 아님');
  }
  return problems;
}

/**
 * 모델이 별도 약관이나 다른 사람의 라이선스를 언급하면 그것을 확인한 기록을 요구한다.
 * 없으면 표준 라이선스만 읽고 추가 조건을 놓친다. 사람이 정말 읽었는지는 코드가 알 수 없다.
 */
function checkExtraLicenses(meta: Json, asset: Json): string[] {
  // 글자가 아니면 뜻을 알 수 없다. 규격은 글자만 허용하므로 "없음"으로 넘기지 않고 거절한다.
  const problems = ['otherLicenseUrl', 'thirdPartyLicenses']
    .filter(field => meta[field] !== undefined && typeof meta[field] !== 'string')
    .map(field => `모델의 ${field}이 글자가 아님`);
  if (hasText(meta.otherLicenseUrl) && !isReviewed(meta.otherLicenseUrl, asObject(asset.other_license))) {
    problems.push(`모델의 otherLicenseUrl(${meta.otherLicenseUrl})을 확인한 주소, 날짜, 금지 사항이 other_license에 없음`);
  }
  if (hasText(meta.thirdPartyLicenses) && partsOf(asset).length === 0) {
    problems.push('모델에 thirdPartyLicenses가 적혀 있지만 third_party_parts가 비어 있음');
  }
  return problems;
}

/**
 * 별도 약관의 확인 기록에 같은 주소, 날짜, 금지 사항 목록이 있는지 본다. 금지 사항이 없으면 []로 적게 한다.
 * 없으면 모델 안의 정보보다 엄격한 조건을 읽고도 남기지 않아 다음 사람이 모른다. 앱이 그것을 지키는지는 사람이 판단한다.
 */
function isReviewed(url: string, review: Json): boolean {
  const { restrictions } = review;
  return review.url === url && isDate(review.checked_on) && Array.isArray(restrictions) && restrictions.every(isKnown);
}

/** "2026-12-30"처럼 달력에 있는 날짜인지 본다. 없으면 "나중에" 같은 글도 확인한 날짜로 센다. */
function isDate(value: unknown): boolean {
  const date = new Date(value as string);
  // 2월 30일은 오류 없이 3월 2일이 되므로, 다시 글로 바꿨을 때 같은지 본다.
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
