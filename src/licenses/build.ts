import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isGlb, readGltf } from './glb.ts';
import { asObject, checkAsset } from './manifest.ts';
import type { Json } from './manifest.ts';
import { collectCredits, creditsJson, noticeText } from './notice.ts';
import { checkVrm } from './vrm.ts';

const MANIFEST = 'licenses.manifest.json';

/**
 * assets/를 검사하고, 문제가 하나도 없을 때만 public/licenses/에 고지 파일 두 개를 만든다. 찾은 문제를 돌려준다.
 * 없으면 검사에 실패한 에셋의 고지가 정상처럼 배포된다.
 */
export function buildNotices(root: string): string[] {
  const assetsDir = join(root, 'assets');
  const assets: unknown = JSON.parse(readFileSync(join(assetsDir, MANIFEST), 'utf8'));
  if (!Array.isArray(assets)) return [`${MANIFEST}이 에셋 목록([])이 아님`];

  const problems = [...assets.flatMap(checkAsset), ...checkFiles(assetsDir, assets.map(asObject))];
  if (problems.length) return problems;

  const credits = collectCredits(assets);
  const outputDir = join(root, 'public', 'licenses');
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, 'NOTICE.txt'), noticeText(credits));
  writeFileSync(join(outputDir, 'credits.json'), creditsJson(credits));
  return [];
}

/** 폴더의 파일과 목록을 서로 맞춰 본다. 없으면 목록에 적지 않고 넣은 파일을 아무도 알아채지 못한다. */
function checkFiles(assetsDir: string, assets: Json[]): string[] {
  const files = listFiles(assetsDir).filter(file => file !== MANIFEST);
  const listed = new Set(assets.map(asset => asset.file));
  return [
    ...assets.flatMap(asset => (files.includes(asset.file as string)
      ? checkFile(readFileSync(join(assetsDir, asset.file as string)), asset)
      : [`파일이 없음 (${asset.file})`]).map(problem => `${asset.asset_id}: ${problem}`)),
    ...files.filter(file => !listed.has(file)).map(file => `${file}: ${MANIFEST}에 적혀 있지 않은 파일`),
  ];
}

/** 하위 폴더까지 모든 파일의 경로를 모은다. Windows에서도 매니페스트처럼 "/"로 적는다. */
function listFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => !entry.isDirectory())
    .map(entry => relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
}

/** 파일 하나가 확인했던 그 파일인지 해시로 보고, 3D 모델이면 안에 적힌 라이선스까지 본다. */
function checkFile(bytes: Uint8Array, asset: Json): string[] {
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (asset.sha256 !== actual) return [`sha256이 다름. 라이선스를 다시 확인한 뒤 고치기 (실제 값 ${actual})`];

  const file = asset.file as string;
  if (!isGlb(bytes) && !/\.(vrm|vrma|glb)$/i.test(file)) return []; // 이미지처럼 안에 라이선스 칸이 없는 파일
  try {
    return checkVrm(readGltf(bytes), asset, /\.vrm$/i.test(file));
  } catch (error) {
    return [`${file}을 읽을 수 없음. ${(error as Error).message}`];
  }
}
