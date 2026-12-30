import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { git } from './work-copy.js';

const FIELDS = ['id', 'rule', 'file', 'find', 'replace'];

/**
 * 계약 목록을 읽고, 목록 자체의 문제를 모은다.
 * 없으면 목록이 비거나 계약이 빠져도 "검사할 것이 없으니 통과"가 된다.
 */
export function readContracts(repo, base, path) {
  const contracts = JSON.parse(readFileSync(join(repo, path), 'utf8'));
  if (!Array.isArray(contracts)) return { active: [], retired: [], edited: [], problems: ['목록이 배열이 아님'] };
  const before = contractsAt(repo, base, path);
  const active = contracts.filter(contract => !contract.retired);
  return {
    active,
    retired: contracts.filter(contract => contract.retired),
    edited: active.filter(contract => isEdited(contract, before)),
    problems: [
      ...(active.length ? [] : ['검사할 계약이 하나도 없음']),
      ...contracts.flatMap(findMistakes),
      ...repeatedIds(contracts).map(id => `${id}: 같은 id가 두 번 나옴`),
      ...missingIds(before, contracts).map(id => `${id}: 이전 목록에 있던 계약이 사라짐. 그만둔다면 지우지 말고 "retired"에 이유를 적기`),
    ],
  };
}

/** 이전 커밋의 목록. 그때 파일이 없었다면 빈 목록이다. */
function contractsAt(repo, ref, path) {
  if (!git(repo, 'ls-tree', '--name-only', ref, path).trim()) return [];
  return JSON.parse(git(repo, 'show', `${ref}:${path}`));
}

/** 빠진 칸이 있거나, 망가뜨려도 코드가 그대로인 계약을 찾는다. */
function findMistakes(contract) {
  const mistakes = FIELDS.filter(field => typeof contract[field] !== 'string' || (field !== 'replace' && !contract[field]))
    .map(field => `${contract.id}: "${field}" 칸이 없거나 비어 있음`);
  if (contract.find === contract.replace) mistakes.push(`${contract.id}: find와 replace가 같아 아무것도 망가뜨리지 않음`);
  if ('retired' in contract && !contract.retired) mistakes.push(`${contract.id}: "retired"에 이유가 없음`);
  return mistakes;
}

function repeatedIds(contracts) {
  const ids = contracts.map(contract => contract.id);
  return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
}

/** 이미 retired로 남긴 계약은 다음 PR에서 지워도 된다. */
function missingIds(before, contracts) {
  const now = new Set(contracts.map(contract => contract.id));
  return before.filter(({ id, retired }) => !retired && !now.has(id)).map(({ id }) => id);
}

/** 같은 id인데 내용이 달라졌는지 본다. 없으면 약해진 계약이 이름만 남아 통과할 수 있다. */
function isEdited(contract, before) {
  const old = before.find(({ id }) => id === contract.id);
  return old !== undefined && FIELDS.some(field => old[field] !== contract[field]);
}
