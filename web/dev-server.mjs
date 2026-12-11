/**
 * Local production-parity dev/test server that executes the exact Cloudflare Worker
 * (`worker/index.js`) against `dist/` (or `public/`), reading local APP_PASSWORD and
 * local ../mapping/mapping proj.csv for 100% realistic E2E testing.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from './worker/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, 'dist');
const PORT = Number(process.env.PORT || 8787);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.csv': 'text/csv; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

const localMappingPath = path.resolve(__dirname, '..', 'mapping', 'mapping proj.csv');
const localMappingCsv = fs.existsSync(localMappingPath)
  ? fs.readFileSync(localMappingPath, 'utf-8')
  : '';

const env = {
  APP_PASSWORD: process.env.APP_PASSWORD || '',
  SESSION_SECRET: process.env.SESSION_SECRET || '',
  MAPPING_CSV: process.env.MAPPING_CSV ?? localMappingCsv,
  ASSETS: {
    async fetch(req) {
      const u = new URL(req.url);
      let rel = decodeURIComponent(u.pathname);
      if (rel === '/') rel = '/index.html';
      const candidate = path.normalize(path.join(DIST_DIR, rel));
      if (!candidate.startsWith(DIST_DIR)) {
        return new Response('Forbidden', { status: 403 });
      }
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        const ext = path.extname(candidate).toLowerCase();
        const data = fs.readFileSync(candidate);
        return new Response(data, {
          status: 200,
          headers: { 'Content-Type': MIME[ext] || 'application/octet-stream' },
        });
      }
      return new Response('Not Found', { status: 404 });
    },
  },
};

const server = http.createServer(async (req, res) => {
  try {
    const url = `http://127.0.0.1:${PORT}${req.url || '/'}`;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length > 0 && req.method !== 'GET' && req.method !== 'HEAD'
      ? Buffer.concat(chunks)
      : undefined;

    const webReq = new Request(url, {
      method: req.method,
      headers: req.headers,
      body,
    });
    const webRes = await worker.fetch(webReq, env);

    const headers = {};
    webRes.headers.forEach((v, k) => {
      headers[k] = v;
    });
    res.writeHead(webRes.status, headers);
    const buf = Buffer.from(await webRes.arrayBuffer());
    res.end(buf);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end(String(err));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`CloudKitchen Admin Tool local Worker server listening on http://127.0.0.1:${PORT}`);
});
