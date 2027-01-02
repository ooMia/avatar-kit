// node --run build 후 node --run serve. 브라우저에는 인증을 거친 dist/와 발화 경로만 제공한다.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { listFiles } from '../../src/licenses/build.ts';
import { createBff } from '../../src/tts/bff.ts';

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.vrm': 'application/octet-stream' };

/** 경로를 요청에서 조립하지 않는다. 그렇지 않으면 빌드 밖의 설정이나 로컬 파일도 내려받을 수 있다. */
export function serveApp(root, env, request) {
  const bff = createBff(env, request);
  const files = new Map(listFiles(root)
    .filter(name => ['index.html', 'licenses/NOTICE.txt', 'licenses/credits.json'].includes(name)
      || /^assets\/[^/]+\.(js|css|vrm|glb)$/i.test(name))
    .map(name => ['/' + encodeURI(name), name]));
  return createServer((req, res) => bff(req, res, async () => {
    const name = files.get(req.url === '/' ? '/index.html' : req.url);
    if (req.method !== 'GET' || !name) return res.writeHead(404).end();
    try {
      const data = await readFile(join(root, name));
      res.writeHead(200, { 'Content-Type': types[extname(name)] ?? 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404).end();
    }
  }));
}

if (import.meta.main) {
  const app = serveApp(join(import.meta.dirname, '../../dist'), process.env);
  app.listen(4173, '127.0.0.1', () => console.log('Avatar Kit · http://127.0.0.1:4173'));
}
