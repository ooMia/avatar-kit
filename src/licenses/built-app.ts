import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CREDITS, listFiles, MANIFEST, NOTICE, sha256 } from './build.ts';
import type { Json } from './manifest.ts';

const NOTICES = [NOTICE, CREDITS].map(name => `licenses/${name}`);

/**
 * 완성된 dist/에 매니페스트에 없는 파일이 있는지 본다. 코드(html, js, css)와 고지 두 개는 뺀다.
 * 빌드가 파일 이름과 위치를 바꾸므로 내용(sha256)으로 맞춰 본다.
 * 없으면 assets/ 밖에 두고 화면 코드에서 불러온 에셋이 라이선스 확인 없이 앱에 들어간다.
 */
export function checkBuiltApp(root: string): string[] {
  const assets: Json[] = JSON.parse(readFileSync(join(root, 'assets', MANIFEST), 'utf8'));
  const recorded = new Set(assets.map(asset => asset.sha256));
  return listFiles(join(root, 'dist'))
    .filter(file => !/\.(html|js|css)$/.test(file) && !NOTICES.includes(file))
    .filter(file => !recorded.has(sha256(readFileSync(join(root, 'dist', file)))))
    .map(file => `dist/${file}: 라이선스 기록이 없는 파일. 원본을 assets/로 옮기고 ${MANIFEST}에 적기`);
}
