import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { files, headers } from './files.js';

const root = new URL('../', import.meta.url);
const port = Number(process.env.PORT ?? 4321);

// Solo para desarrollo: sirve los mismos archivos que se publican.
export const createServer = () => http.createServer(async (req, res) => {
  const send = (status, type, body) => {
    res.writeHead(status, { ...headers, 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(body);
  };
  try {
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host ?? '')) return send(403, 'text/plain', 'Prohibido');
    if (req.method !== 'GET') return send(405, 'text/plain', 'Método no permitido');
    const path = req.url.split('?')[0];
    if (!Object.hasOwn(files, path)) return send(404, 'text/plain', 'No encontrado');
    send(200, files[path][1], await readFile(new URL(files[path][0], root)));
  } catch {
    if (!res.headersSent) send(500, 'text/plain', 'Error interno');
  }
});

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createServer().listen(port, '127.0.0.1', () => console.log(`Mapa en http://localhost:${port}`));
}
