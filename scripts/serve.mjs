/* 本地预览：node scripts/serve.mjs 后打开 http://localhost:4173 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const PORT = 4173;

const MIME = { '.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };

createServer(async (req, res) => {
  let p = decodeURIComponent((req.url || '/').split('?')[0]);
  if (p === '/') p = '/index.html';
  const file = path.join(DIST, path.normalize(p).replace(/^([.][.][/\\])+/, ''));
  if (!file.startsWith(DIST) || !existsSync(file)) {
    res.writeHead(404).end('Not Found');
    return;
  }
  const data = await readFile(file);
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  res.end(data);
}).listen(PORT, () => {
  console.log(`✓ 预览地址 http://localhost:${PORT}`);
});
