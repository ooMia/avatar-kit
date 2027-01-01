import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { isGlb, readGltf } from './glb.ts';
import { asObject, checkAsset, isKnown } from './manifest.ts';
import type { Json } from './manifest.ts';
import { collectCredits, creditsJson, noticeText } from './notice.ts';
import { checkVrm } from './vrm.ts';

export const MANIFEST = 'licenses.manifest.json';
/** 저장소에 올리지 않고 이 컴퓨터에만 두는 폴더. 여기 든 에셋은 폴더 안의 매니페스트에 적는다. */
const LOCAL = 'local';
const MANIFESTS = [MANIFEST, `${LOCAL}/${MANIFEST}`];
/** 이 컴퓨터에서만 쓸 모델을 적는 설정. 에셋이 아니므로 기록이 없어도 된다. */
export const LOCAL_CONFIG = `${LOCAL}/avatar.config.json`;
export const NOTICE = 'NOTICE.txt';
export const CREDITS = 'credits.json';

/**
 * assets/를 검사하고, 문제가 하나도 없을 때만 public/licenses/에 고지 파일 두 개를 만든다. 찾은 문제를 돌려준다.
 * 없으면 검사에 실패한 에셋의 고지가 정상처럼 배포된다.
 */
export function buildNotices(root: string): string[] {
  const outputDir = join(root, 'public', 'licenses');
  // 먼저 지운다. 검사가 실패하거나 도중에 멈춰도 지난번 고지가 남지 않는다.
  for (const name of [NOTICE, CREDITS]) rmSync(join(outputDir, name), { force: true });

  const assetsDir = join(root, 'assets');
  const { assets, problems: unreadable } = readRecords(assetsDir);
  if (unreadable.length) return unreadable;

  const items = assets.map(asObject);
  const problems = [...assets.flatMap(checkAsset), ...checkRepeats(items), ...checkFiles(assetsDir, items), ...checkPublic(join(root, 'public'))];
  if (problems.length) return problems;

  const credits = collectCredits(assets);
  mkdirSync(outputDir, { recursive: true });
  writeFileSync(join(outputDir, NOTICE), noticeText(credits));
  writeFileSync(join(outputDir, CREDITS), creditsJson(credits));
  return [];
}

/**
 * 저장소의 매니페스트와 이 컴퓨터에만 있는 매니페스트를 하나의 목록으로 읽는다. 뒤의 것은 없어도 된다.
 * 없으면 저장소에 올리지 않은 모델은 기록할 곳이 없어 항상 거절된다.
 */
export function readRecords(assetsDir: string): { assets: unknown[]; problems: string[] } {
  const lists = MANIFESTS.filter(name => name === MANIFEST || existsSync(join(assetsDir, name)))
    .map(name => ({ name, list: JSON.parse(readFileSync(join(assetsDir, name), 'utf8')) as unknown }));
  return {
    assets: lists.flatMap(({ list }) => list),
    problems: lists.filter(({ list }) => !Array.isArray(list)).map(({ name }) => `${name}이 에셋 목록([])이 아님`),
  };
}

/** 같은 파일이나 같은 이름이 두 번 적혔는지 본다. 없으면 고지가 두 번 나오고, 서로 다르게 적힌 기록 중 무엇이 맞는지 알 수 없다. */
function checkRepeats(assets: Json[]): string[] {
  return ['file', 'asset_id'].flatMap(field => {
    const values = assets.map(asset => asset[field]).filter(isKnown);
    const repeated = new Set(values.filter((value, index) => values.indexOf(value) !== index));
    return [...repeated].map(value => `${value}: 같은 ${field}이 두 번 이상 적혀 있음`);
  });
}

/** 폴더의 파일과 목록을 서로 맞춰 본다. 없으면 목록에 적지 않고 넣은 파일을 아무도 알아채지 못한다. */
function checkFiles(assetsDir: string, assets: Json[]): string[] {
  const files = listFiles(assetsDir).filter(file => ![...MANIFESTS, LOCAL_CONFIG].includes(file));
  const listed = new Set(assets.map(asset => asset.file));
  return [
    ...assets.flatMap(asset => (files.includes(asset.file as string)
      ? checkFile(readFileSync(join(assetsDir, asset.file as string)), asset)
      : [`파일이 없음 (${asset.file})`]).map(problem => `${asset.asset_id}: ${problem}`)),
    ...files.filter(file => !listed.has(file)).map(file => `${file}: ${MANIFEST}에 적혀 있지 않은 파일`),
  ];
}

/**
 * public/에 파일이 있는지 본다. 이전 고지 두 개는 buildNotices가 먼저 지웠으므로, 여기 남은 것은 모두 사람이 넣은 파일이다.
 * 없으면 Vite가 public/의 파일을 앱에 그대로 복사해, 모델을 여기에 넣는 것만으로 검사를 피하게 된다.
 */
function checkPublic(publicDir: string): string[] {
  if (!existsSync(publicDir)) return [];
  return listFiles(publicDir).map(file => `public/${file}: 검사 없이 앱에 들어가는 위치. assets/로 옮기고 ${MANIFEST}에 적기`);
}

/** 하위 폴더까지 모든 파일의 경로를 모은다. Windows에서도 매니페스트처럼 "/"로 적는다. */
export function listFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => !entry.isDirectory())
    .map(entry => relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
}

/** 파일 내용으로 만드는 고유한 번호. 이름이나 위치가 바뀌어도 내용이 같으면 같다. */
export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** 파일 하나가 확인했던 그 파일인지 해시로 보고, 3D 모델이면 안에 적힌 라이선스까지 본다. */
function checkFile(bytes: Uint8Array, asset: Json): string[] {
  const actual = sha256(bytes);
  if (asset.sha256 !== actual) return [`sha256이 다름. 라이선스를 다시 확인한 뒤 고치기 (실제 값 ${actual})`];

  const file = asset.file as string;
  if (!isGlb(bytes) && !/\.(vrm|vrma|glb)$/i.test(file)) return []; // 이미지처럼 안에 라이선스 칸이 없는 파일
  try {
    return checkVrm(readGltf(bytes), asset, /\.vrm$/i.test(file));
  } catch (error) {
    return [`${file}을 읽을 수 없음. ${(error as Error).message}`];
  }
}
