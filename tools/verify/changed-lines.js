import { stripTypeScriptTypes } from 'node:module';
import { git } from './work-copy.js';

/**
 * 이번 변경으로 새로 생기거나 바뀐 src/ 줄 가운데, 지웠을 때 의미가 있는 줄만 고른다.
 * 없으면 주석이나 괄호까지 지워 보느라 쓸모없는 경고가 쌓인다.
 */
export function findChangedLines(repo, base, head) {
  const files = git(repo, 'diff', '--name-only', '--diff-filter=AMR', '-z', base, head, '--', 'src')
    .split('\0').filter(name => /\.(ts|js)$/.test(name));
  return files.flatMap(file => {
    const code = withoutTypes(file, git(repo, 'show', `${head}:${file}`)).split('\n');
    return changedNumbers(repo, base, head, file)
      .filter(line => isCode(code[line - 1]))
      .map(line => ({ file, line, text: code[line - 1].trim() }));
  });
}

/** git이 "@@ -10,0 +11,2 @@"로 알려 주는 새 줄 번호를 11, 12로 펼친다. */
function changedNumbers(repo, base, head, file) {
  const diff = git(repo, 'diff', '--unified=0', base, head, '--', file);
  return [...diff.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)].flatMap(([, start, count = '1']) =>
    Array.from({ length: Number(count) }, (_, i) => Number(start) + i));
}

/** 타입은 실행할 때 사라지므로 빈칸으로 바꾼다. 줄 번호는 그대로다. */
function withoutTypes(file, text) {
  return file.endsWith('.ts') ? stripTypeScriptTypes(text) : text;
}

/** 빈 줄, 주석, 괄호만 있는 줄은 코드로 보지 않는다. */
function isCode(line) {
  return !/^\s*(\/\/|\/\*|\*|[\s{}()[\];,]*$)/.test(line);
}
