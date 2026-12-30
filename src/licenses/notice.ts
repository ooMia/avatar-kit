import { asObject, partsOf } from './manifest.ts';
import type { Json } from './manifest.ts';

/** 공개해도 되는 칸. 앱의 크레딧 화면이 읽는다. */
export interface Credit {
  title: string; author: string; source_url: string;
  license: string; license_url: string;
  modifications: string[];
  attribution_text: string;         // 원저작자가 원하는 표기 문장
  copyright_notice: string | null;  // 원저작자가 주지 않았으면 null
  disclaimer_notice: string | null;
  non_affiliation: boolean;         // 원저작자와 제휴한 관계가 아님을 밝히는지
}

/** 저작자를 밝혀야 하는 항목만 매니페스트 순서대로, 본체 다음에 부품을 모은다. 없으면 부품의 저작자가 고지에서 빠진다. */
export function collectCredits(assets: unknown[]): Credit[] {
  return assets.map(asObject)
    .flatMap(asset => [asset, ...partsOf(asset)])
    .filter(item => item.credit_required === true)
    .map(item => publicFields(item));
}

/** 공개할 칸을 하나씩 골라 새로 담는다. 통째로 복사하면 나중에 추가한 비공개 칸까지 함께 공개된다. */
function publicFields(item: Json): Credit {
  const modifications = item.modifications as string[];
  const {
    title, author, source_url, license, license_url,
    attribution_text, copyright_notice, disclaimer_notice, non_affiliation,
  } = item.credit as Credit;
  return {
    title, author, source_url, license, license_url, modifications,
    attribution_text, copyright_notice, disclaimer_notice, non_affiliation,
  };
}

/** 사람이 읽는 고지문을 만든다. 항목 사이는 한 줄을 비운다. 밝힐 것이 없으면 빈 글이다. */
export function noticeText(credits: Credit[]): string {
  return credits.map(describe).join('\n');
}

/** 표기 문장에 빠진 내용이 있어도 저작자, 원본, 라이선스, 바꾼 내용은 항상 나오도록 칸에서 다시 적는다. */
function describe(credit: Credit): string {
  const lines = [
    credit.attribution_text,
    `Title: ${credit.title}`,
    `Author: ${credit.author}`,
    `Source: ${credit.source_url}`,
    `License: ${credit.license} (${credit.license_url})`,
    `Changes: ${credit.modifications.join('; ') || 'none'}`,
  ];
  if (credit.copyright_notice) lines.push(`Copyright: ${credit.copyright_notice}`);
  if (credit.disclaimer_notice) lines.push(`Disclaimer: ${credit.disclaimer_notice}`);
  return `${lines.join('\n')}\n`;
}

/** 앱이 읽는 목록을 만든다. 밝힐 것이 없어도 []를 남겨 "없음"과 "만들지 못함"을 구분한다. */
export function creditsJson(credits: Credit[]): string {
  return `${JSON.stringify(credits, null, 2)}\n`;
}
