// 사용법: node --run build 후 node --run boundary. GPL인 Blender 쪽 코드가 배포물에 섞이면 종료 코드 1로 끝난다.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';

const FORBIDDEN = /\bbpy\b|tools[\\/]+blender/i;
// 모델 같은 이진 파일은 우연히 같은 글자가 나올 수 있어 내용을 읽지 않는다.
const TEXT = new Set(['.ts', '.js', '.mjs', '.html', '.css', '.json', '.txt', '.map']);
const BLENDER_FILES = new Set(['.py', '.pyc', '.blend']);
const DEPENDENCIES = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];

/** 폴더의 파일을 하나씩 본다. 폴더가 없거나 비면 검사하지 못한 것이므로 통과시키지 않는다. */
function checkFolder(root, folder) {
  const dir = join(root, folder);
  const files = existsSync(dir)
    ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()) : [];
  if (!files.length) return [folder + ': missing'];
  return files.flatMap(entry => {
    const path = join(entry.parentPath, entry.name);
    const name = path.slice(root.length + 1).replaceAll('\\', '/');
    const type = extname(entry.name).toLowerCase();
    if (BLENDER_FILES.has(type)) return [name + ': Blender file'];
    return TEXT.has(type) && FORBIDDEN.test(readFileSync(path, 'utf8')) ? [name + ': Blender reference'] : [];
  });
}

/** 설치 목록을 본다. 앱이 bpy를 의존성으로 받으면 소스에 글자가 없어도 GPL 코드가 따라온다. */
function checkPackages(root) {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const listed = DEPENDENCIES.flatMap(field => Object.entries(manifest[field] ?? {}).map(pair => pair.join('@')));
  // 무결성 해시는 임의의 글자라서 제외한다.
  const locked = readFileSync(join(root, 'pnpm-lock.yaml'), 'utf8').split('\n').filter(line => !line.includes('integrity:'));
  return [['package.json', listed], ['pnpm-lock.yaml', locked]]
    .filter(([, lines]) => lines.some(line => FORBIDDEN.test(line)))
    .map(([name]) => name + ': Blender dependency');
}

/** 배포에 들어가는 세 곳을 모두 본다. 빈 목록이면 경계가 지켜진 것이다. */
export function findViolations(root) {
  return [...checkFolder(root, 'src'), ...checkFolder(root, 'dist'), ...checkPackages(root)];
}

if (import.meta.main) {
  const found = findViolations(join(import.meta.dirname, '../..'));
  console.log(found.length ? found.join('\n') : 'Blender boundary: 0 references in src/, dist/, dependencies');
  process.exitCode = found.length ? 1 : 0;
}
