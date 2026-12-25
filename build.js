// Copia a dist/ los archivos públicos, para publicarlos en Vercel.
import { cp, mkdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { files } from './src/files.js';

await rm('dist', { recursive: true, force: true });
for (const [path, [file]] of Object.entries(files)) {
  const to = join('dist', path === '/' ? 'index.html' : path);
  await mkdir(dirname(to), { recursive: true });
  await cp(file, to);
}
