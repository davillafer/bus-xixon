import { readdirSync } from 'node:fs';

// Lista cerrada de lo que se sirve: ningún otro archivo del proyecto es público.
const js = 'text/javascript; charset=utf-8', css = 'text/css; charset=utf-8';
export const files = {
  '/': ['public/index.html', 'text/html; charset=utf-8'],
  '/style.css': ['public/style.css', css],
  ...Object.fromEntries(['app', 'geometry', 'basemap', 'sheet', 'stops', 'data/index', 'data/emtusa', 'data/routes', 'data/stops', 'data/cache'].map((n) => [`/${n}.js`, [`public/${n}.js`, js]])),
  '/leaflet.js': ['node_modules/leaflet/dist/leaflet.js', js],
  '/leaflet.css': ['node_modules/leaflet/dist/leaflet.css', css],
  '/maplibre.js': ['node_modules/maplibre-gl/dist/maplibre-gl-csp.js', js],
  '/maplibre-worker.js': ['node_modules/maplibre-gl/dist/maplibre-gl-csp-worker.js', js],
  '/leaflet-maplibre.js': ['node_modules/@maplibre/maplibre-gl-leaflet/leaflet-maplibre-gl.js', js],
  '/fonts/figtree.woff2': ['node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2', 'font/woff2'],
  ...Object.fromEntries(readdirSync(new URL('../recorridos/', import.meta.url)).filter((f) => /^(lista|[0-9a-f]{24})\.json$/.test(f)).map((f) => [`/recorridos/${f}`, [`recorridos/${f}`, 'application/json']])),
};
// El navegador solo puede hablar con EMTUSA, el mapa de fondo y el trazador de calles.
export const headers = {
  'X-Robots-Tag': 'noindex, nofollow', // abierta, pero fuera de los buscadores
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; connect-src 'self' https://emtusasiri.pub.gijon.es https://tiles.openfreemap.org https://router.project-osrm.org; worker-src 'self'; style-src 'self' 'unsafe-inline'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
};
