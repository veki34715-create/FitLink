import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, site } from './files.mjs';

// A small development server, not a production upload service.
export function createPreview(directory = root, prefix = '/') {
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const { port } = server.address();
    if (req.headers.host !== '127.0.0.1:' + port && req.headers.host !== 'localhost:' + port) {
      return res.writeHead(403).end();
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    }
    const path = req.url.split('?', 1)[0];
    const name = path === prefix ? 'index.html' : path.slice(prefix.length);
    if (!path.startsWith(prefix) || !site.has(name)) return res.writeHead(404).end();
    try {
      const file = await readFile(new URL(name, directory));
      res.writeHead(200, {
        'Content-Type': site.get(name),
        'Content-Length': file.length,
      });
      res.end(req.method === 'HEAD' ? undefined : file);
    } catch {
      res.writeHead(404).end();
    }
  });
  return server;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const port = Number(process.env.PORT ?? 4173);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be between 1 and 65535.');
  }
  const server = createPreview();
  server.on('error', (err) => {
    console.error(err.code === 'EADDRINUSE'
      ? 'Port ' + port + ' is busy. Set PORT to another number and try again.'
      : 'FitLink preview could not start: ' + err.code);
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => {
    console.log('FitLink preview: http://127.0.0.1:' + port + '/');
  });
}
