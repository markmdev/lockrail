import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, flag('dir', 'dist'));
const port = Number(flag('port', process.env.PORT ?? '4173'));
const HOST = '127.0.0.1';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

const MISSING = new Set(['ENOENT', 'ENOTDIR']);

async function statIfPresent(path) {
  try {
    return await stat(path);
  } catch (err) {
    if (MISSING.has(err.code)) return null;
    throw err;
  }
}

function decodePath(urlPath) {
  try {
    return decodeURIComponent(urlPath.split('?')[0]);
  } catch (err) {
    if (err instanceof URIError) return null;
    throw err;
  }
}

async function resolveFile(urlPath) {
  const decoded = decodePath(urlPath);
  if (decoded === null) return null;
  const target = normalize(join(root, decoded));
  if (target !== root && !target.startsWith(root + sep)) return null;
  const info = await statIfPresent(target);
  if (info?.isFile()) return target;
  if (info?.isDirectory()) {
    const index = join(target, 'index.html');
    if ((await statIfPresent(index))?.isFile()) return index;
  }
  return null;
}

async function handle(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const file = await resolveFile(req.url ?? '/');
  if (!file) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
    return;
  }
  const body = await readFile(file);
  res.writeHead(200, {
    'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': file.endsWith('.html') ? 'no-cache' : 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

const server = createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error(`Failed to serve ${req.url}:`, err);
    if (res.headersSent) res.destroy();
    else res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Internal error');
  });
});

const sockets = new Set();
server.on('connection', (s) => {
  sockets.add(s);
  s.on('close', () => sockets.delete(s));
});

server.listen(port, HOST, () => {
  const { port: actual } = server.address();
  console.log(`Lockrail kiosk ready at http://${HOST}:${actual}/`);
});

const stop = () => {
  server.close(() => process.exit(0));
  for (const s of sockets) s.destroy();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
