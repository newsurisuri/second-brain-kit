#!/usr/bin/env node
// 실행: node server.mjs [보여 줄 폴더] [--port 4820]
import http from 'node:http';
import fs from 'node:fs/promises';
import { existsSync, createReadStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { scan, search, readText } from './scan.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, '../..');
const { values, positionals } = parseArgs({ allowPositionals: true, options: { port: { type: 'string', default: '4820' } } });

const nested = path.join(project, 'second-brain');
const root = positionals[0] ? path.resolve(positionals[0].replace(/^~(?=\/|$)/, os.homedir())) : existsSync(nested) ? nested : project;
const port = Number(values.port);
if (!(await fs.stat(root).catch(() => null))?.isDirectory()) {
  console.error(`폴더를 찾을 수 없어요: ${root}`);
  process.exit(1);
}

let graph = await scan(root, { ownDir: here });

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.pdf': 'application/pdf' };
const PAGES = { '/': 'index.html', '/app.js': 'app.js', '/layout.js': 'layout.js', '/markdown.js': 'markdown.js', '/style.css': 'style.css' };
const PAGE_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src 'self'; base-uri 'none'; form-action 'none'";

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}
const json = (res, data, status = 200) => send(res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8' });

const server = http.createServer(async (req, res) => {
  try {
    // 이 컴퓨터의 브라우저에서 직접 연 요청만 받는다.
    if (![`localhost:${port}`, `127.0.0.1:${port}`].includes(req.headers.host)) return send(res, 403, 'Forbidden');
    if (req.method !== 'GET') return send(res, 405, 'Method Not Allowed');
    const url = new URL(req.url, 'http://localhost');

    if (url.pathname === '/api/graph') {
      if (url.searchParams.has('rescan')) graph = await scan(root, { ownDir: here });
      const nodes = [...graph.nodes.values()];
      return json(res, { root: graph.root, nodes, edges: graph.edges, fields: graph.fields, skipped: graph.skipped });
    }
    if (url.pathname === '/api/search') return json(res, search(graph, (url.searchParams.get('q') ?? '').slice(0, 200)));
    if (url.pathname === '/api/file' || url.pathname === '/api/raw') {
      const node = graph.nodes.get(url.searchParams.get('id')); // 목록에 있는 문서만 열 수 있다
      if (!node || node.kind !== 'doc') return json(res, { error: '목록에 없는 문서예요.' }, 404);
      if (!(await fs.lstat(node.abs).catch(() => null))?.isFile()) return json(res, { error: '파일이 없어졌어요. 새로 읽기를 눌러 주세요.' }, 404);
      if (url.pathname === '/api/file') {
        if (!['markdown', 'text'].includes(node.preview)) return json(res, { error: '글로 볼 수 없는 파일이에요.' }, 415);
        return json(res, await readText(node.abs, 200 * 1024));
      }
      if (!['image', 'pdf'].includes(node.preview)) return json(res, { error: '미리보기를 지원하지 않는 형식이에요.' }, 415);
      const ext = path.extname(node.name).toLowerCase();
      res.writeHead(200, { 'Content-Type': TYPES[ext], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(ext === '.svg' && { 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" }) });
      const stream = createReadStream(node.abs);
      stream.on('error', () => res.destroy());
      res.on('close', () => stream.destroy());
      return stream.pipe(res);
    }
    const page = PAGES[url.pathname];
    if (!page) return send(res, 404, 'Not Found');
    return send(res, 200, await fs.readFile(path.join(here, 'public', page)), { 'Content-Type': TYPES[path.extname(page)], 'Content-Security-Policy': PAGE_CSP });
  } catch (error) {
    console.error(error);
    if (!res.headersSent) json(res, { error: '읽는 중에 문제가 생겼어요.' }, 500);
    else res.destroy();
  }
});
server.on('error', (error) => {
  console.error(error.code === 'EADDRINUSE' ? `${port}번 포트를 이미 쓰고 있어요. --port 4821처럼 다른 번호로 실행해 주세요.` : error.message);
  process.exit(1);
});
server.listen(port, '127.0.0.1', () => {
  console.log(`보여 주는 폴더: ${graph.root}`);
  console.log(`브라우저에서 열기: http://localhost:${port}`);
  console.log('끄기: Ctrl+C');
});
