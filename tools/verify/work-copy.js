import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function git(repo, ...args) {
  return execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/**
 * 커밋 하나를 임시 폴더에 풀어 일을 시키고, 끝나면 지운다.
 * 없으면 코드를 망가뜨리는 검사가 작업 중인 파일을 건드린다.
 */
export async function withCopy(repo, ref, work) {
  const dir = mkdtempSync(join(tmpdir(), 'verify-'));
  try {
    unpack(repo, ref, dir);
    return await work(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** 임시 폴더의 src/만 다른 커밋의 것으로 바꾼다. 그 커밋에 src/가 없으면 없는 채로 둔다. */
export function swapSource(repo, ref, dir) {
  rmSync(join(dir, 'src'), { recursive: true, force: true });
  if (git(repo, 'ls-tree', '--name-only', ref, 'src').trim()) unpack(repo, ref, dir, 'src');
}

function unpack(repo, ref, dir, ...paths) {
  const tar = execFileSync('git', ['-C', repo, 'archive', ref, ...paths], { maxBuffer: 1 << 30 });
  execFileSync('tar', ['-x', '-C', dir], { input: tar });
}
