import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Ce serveur est volontairement séparé de Next.js et ne sert que le prototype.
const root = fileURLToPath(new URL('public', import.meta.url));
const sharedAppearanceRoot = fileURLToPath(new URL('../patisgest-app/public/appearance', import.meta.url));
const port = Number(process.env.PORT ?? 4173);
const mime = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};

async function readStudioAsset(pathname) {
  const localFile = resolve(root, pathname === '/' ? 'index.html' : `.${pathname}`);
  const type = mime[extname(localFile)];
  if (!localFile.startsWith(`${root}${sep}`) || !type) throw new Error('Absent');
  try {
    return { body: await readFile(localFile), type };
  } catch (err) {
    if (!pathname.startsWith('/assets/')) throw err;
    const sharedFile = resolve(sharedAppearanceRoot, pathname.slice('/assets/'.length));
    if (!sharedFile.startsWith(`${sharedAppearanceRoot}${sep}`)) throw new Error('Absent');
    return { body: await readFile(sharedFile), type };
  }
}

createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' }).end();
    return;
  }
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://studio.local').pathname);
    const { body, type } = await readStudioAsset(pathname);
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': body.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'none'; form-action 'none'; object-src 'none'; base-uri 'none'",
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Aperçu : fichier introuvable.');
  }
}).listen(port, '0.0.0.0', () => console.log(`Studio de maquettes PâtisGest : port ${port}`));
