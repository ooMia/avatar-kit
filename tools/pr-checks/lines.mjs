import { stripTypeScriptTypes } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { git } from './sandbox.mjs';

const CODE = /\.[cm]?[jt]s$/;

/** 이번 변경으로 새로 생기거나 바뀐 src의 줄 번호를 찾는다. */
function changedLines(root, base) {
  const diff = git(root, '-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', '--no-renames',
    '--src-prefix=a/', '--dst-prefix=b/', '-U0', base, '--', 'src');
  const found = [];
  let file = null;
  for (const row of diff.split('\n')) {
    if (row.startsWith('+++ ')) file = row.startsWith('+++ b/') ? row.slice(6).replace(/\t$/, '') : null;
    const hunk = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(row);
    if (!hunk || !file || !CODE.test(file)) continue;
    const start = Number(hunk[1]), count = Number(hunk[2] ?? 1);
    for (let line = start; line < start + count; line++) found.push({ file, line });
  }
  return found;
}

/** 줄 전체가 주석이거나 비어 있는 줄 번호를 모은다. 지워도 동작이 같아 검사할 필요가 없다. */
function silentLines(rows) {
  const silent = new Set();
  let inBlock = false;
  rows.forEach((row, index) => {
    const text = row.trim();
    if (!inBlock && (text === '' || text.startsWith('//'))) silent.add(index + 1);
    if (inBlock || text.startsWith('/*')) {
      const end = text.indexOf('*/', inBlock ? 0 : 2);
      if (end < 0 || end + 2 === text.length) silent.add(index + 1);
      inBlock = end < 0;
    }
  });
  return silent;
}

/** 타입을 지운 실행 코드를 돌려준다. 지운 자리는 공백이 되어 줄 번호가 그대로다. 문법이 틀리면 null이다. */
function withoutTypes(text) {
  try {
    return stripTypeScriptTypes(text);
  } catch {
    return null;
  }
}

/**
 * 바뀐 줄을 하나씩 지운 코드를 만든다. 주석만 있거나 타입뿐인 줄은 뺀다.
 * 여러 줄에 걸친 식처럼 한 줄만 지우면 문법이 깨지는 줄은 시험할 수 없어 unparsable에 센다.
 */
export function lineDeletions(root, base) {
  const deletions = [], unparsable = [];
  for (const { file, line } of changedLines(root, base)) {
    const text = readFileSync(join(root, file), 'utf8');
    const rows = text.split('\n');
    if (silentLines((withoutTypes(text) ?? text).split('\n')).has(line)) continue;
    const mutated = rows.toSpliced(line - 1, 1).join('\n');
    if (withoutTypes(mutated) === null) unparsable.push({ file, line });
    else deletions.push({ file, line, code: rows[line - 1].trim(), text: mutated });
  }
  return { deletions, unparsable };
}
