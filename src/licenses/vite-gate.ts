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
    config(config: { build?: { watch?: unknown } }, env: { command: string }): void {
      // --watch는 켜진 채로 다시 빌드하는데, 이 검사는 켤 때 한 번만 돈다. 나중에 넣은 에셋이 검사 없이 들어가므로 아예 받지 않는다.
      if (config.build?.watch) throw new Error('vite build --watch는 쓸 수 없습니다. 개발할 때는 node --run dev, 배포할 때는 node --run build를 쓰세요.');
      // 검사보다 먼저 지운다. 이번 빌드가 실패했는데 지난번 앱이 남아 있으면 새 앱으로 착각해 배포할 수 있다.
      if (env.command === 'build') rmSync(join(root, 'dist'), { recursive: true, force: true });
      const problems = buildNotices(root);
      if (problems.length) throw new Error(['에셋 라이선스 문제로 시작하지 않았습니다.', ...problems].join('\n- '));
    },
    writeBundle(): void {},
  };
}
