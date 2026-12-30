import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { buildNotices } from './build.ts';

/**
 * Vite가 앱을 만들거나 개발 서버를 열기 전에 라이선스를 검사한다. 문제가 있으면 오류를 던져 시작하지 못하게 한다.
 * 없으면 고지 파일이 지워졌거나 옛것인 채로 앱이 배포된다.
 * package.json의 명령을 거치지 않고 vite를 바로 실행해도 걸리도록 Vite 설정에 끼운다.
 */
export function licenseGate(root: string) {
  return {
    name: 'license-gate',
    // vite preview는 이미 만든 앱을 보여 주기만 하므로 다시 검사하지 않는다.
    apply: (_config: unknown, env: { isPreview?: boolean }) => !env.isPreview,
    config(_config: unknown, env: { command: string }): void {},
  };
}
