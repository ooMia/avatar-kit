import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CREDITS, listFiles, MANIFEST, NOTICE, sha256 } from './build.ts';
import type { Json } from './manifest.ts';

const NOTICES = [NOTICE, CREDITS].map(name => `licenses/${name}`);

/** Vite가 만든 파일 하나의 정보. chunk는 코드를 묶은 결과이고, asset은 나머지다. originalFileNames는 재료가 된 원본이다. */
export interface Output { type: 'chunk' | 'asset'; originalFileNames?: string[] }

/**
 * 완성된 dist/에 매니페스트에 없는 파일이 있는지 본다. Vite가 만든 코드와 고지 두 개는 뺀다.
 * 빌드가 파일 이름과 위치를 바꾸므로 내용(sha256)으로 맞춰 본다.
 * 없으면 assets/ 밖에 두고 화면 코드에서 불러온 에셋이 라이선스 확인 없이 앱에 들어간다.
 */
export function checkBuiltApp(root: string, bundle: Record<string, Output>): string[] {
  const assets: Json[] = JSON.parse(readFileSync(join(root, 'assets', MANIFEST), 'utf8'));
  const recorded = new Set(assets.map(asset => asset.sha256));
  return listFiles(join(root, 'dist'))
    .filter(file => !NOTICES.includes(file) && !isMadeCode(file, bundle[file]))
    .filter(file => !recorded.has(sha256(readFileSync(join(root, 'dist', file)))))
    .map(file => `dist/${file}: 라이선스 기록이 없는 파일. 원본을 assets/로 옮기고 ${MANIFEST}에 적기`);
}

/**
 * Vite가 직접 만든 코드인지 본다. 확장자만 보면 이름을 hat.js로 바꾼 이미지도 코드로 여기게 된다.
 * 화면은 index.html 하나다. Vite가 만든 CSS는 그것을 불러온 html이나 js를 원본으로 적고, 그대로 복사한 CSS는 자기 자신을 적는다.
 * 어느 쪽인지 모르면 코드로 보지 않아 빌드가 실패한다.
 */
function isMadeCode(file: string, output?: Output): boolean {
  if (!output) return false;
  if (output.type === 'chunk' || file === 'index.html') return true;
  const sources = output.originalFileNames ?? [];
  return file.endsWith('.css') && sources.length > 0 && !sources.some(name => name.endsWith('.css'));
}
