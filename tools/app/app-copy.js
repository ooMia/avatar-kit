// 진짜 Vite로 앱을 돌려 보는 시험들이 함께 쓰는 도구.
import { cpSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const REPO = join(import.meta.dirname, '../..');
export const VITE = join(REPO, 'node_modules/vite/bin/vite.js');

/** 저장소의 앱을 임시 폴더에 복사한다. 없으면 잘못된 에셋을 넣는 시험이 작업 중인 파일을 건드린다. */
export function copyApp(t) {
  const root = mkdtempSync(join(tmpdir(), 'app-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  for (const name of ['assets', 'avatar.config.json', 'index.html', 'package.json', 'src', 'vite.config.ts']) {
    // 이 컴퓨터에만 둔 모델은 빼고 복사한다. 넣으면 시험 결과가 컴퓨터마다 달라진다.
    cpSync(join(REPO, name), join(root, name), { recursive: true, filter: path => path !== join(REPO, 'assets/local') });
  }
  symlinkSync(join(REPO, 'node_modules'), join(root, 'node_modules'), 'junction');
  return root;
}

/** 서버를 끝내고 정말 끝날 때까지 기다린다. 없으면 시험이 끝나도 서버가 남아 CI가 멈춘다. */
export function stop(server) {
  if (server.exitCode !== null) return;
  return new Promise(done => {
    server.once('close', done);
    server.kill();
  });
}

/** 서버가 화면에 적는 주소를 기다린다. 먼저 끝나 버리면 바로 실패한다. */
export function findAddress(server) {
  return new Promise((resolve, reject) => {
    let output = '';
    server.stdout.setEncoding('utf8').on('data', text => {
      output += text.replaceAll(/\x1b\[[0-9;]*m/g, '');
      const found = output.match(/http:\/\/127\.0\.0\.1:\d+\//);
      if (found) resolve(found[0]);
    });
    server.once('close', () => reject(new Error(`서버가 열리지 않음\n${output}`)));
  });
}
