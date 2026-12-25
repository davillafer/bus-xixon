import test from 'node:test';
import assert from 'node:assert/strict';
import { createCatalog, createRoutes, joinLegs } from '../public/data/routes.js';

const A = [43.54, -5.70], B = [43.54, -5.69], C = [43.54, -5.68];
const memory = (saved = new Map()) => ({ get: async (p) => saved.get(JSON.stringify(p)) ?? null, set: async (p, shape) => { saved.set(JSON.stringify(p), shape); } });
const leg = (distance, ...points) => ({ distance, steps: [{ geometry: { coordinates: points.map(([a, b]) => [b, a]) } }] });
const stop = (id, [lat, lng]) => ({ idParada: id, descripcion: ` P${id} `, latitud: String(lat), longitud: String(lng) });
const client = { get: async (p) => (p.startsWith('lineas') ? [{ trayectos: [{ idtrayecto: 5 }] }] : { idtrayecto: 5, destino: 'FIN', direccion: 2, paradas: [stop(1, A), stop(2, B), stop(3, C)] }) };

test('sigue las calles, pero no acepta rodeos absurdos', () => {
  const mid = [43.541, -5.695];
  assert.deepEqual(joinLegs([leg(900, A, mid, B), leg(9000, B, [43.6, -5.6], C)], [A, B, C]), { path: [A, mid, B, C], straight: 1 });
  assert.throws(() => joinLegs([], [A, B]));
});

test('guarda el trazado y no repite la consulta', async () => {
  const store = memory();
  let calls = 0;
  const fetch = async () => { calls++; return Response.json({ routes: [{ legs: [leg(800, A, B), leg(800, B, C)] }] }); };
  const make = () => createRoutes({ client, store, fetch, gap: 0 });
  const [r] = await make()(1);
  assert.deepEqual([r.to, r.direction, r.stops[0].name, r.path.length, r.temporary], ['FIN', 2, 'P1', 3, false]);
  await make()(1);
  assert.equal(calls, 1);
});

test('sin OSRM une las paradas y lo reintenta más tarde', async () => {
  const store = memory();
  let calls = 0, time = Date.UTC(2026, 11, 25, 10);
  const routes = createRoutes({ client, store, now: () => time, gap: 0, fetch: async () => { calls++; throw new Error('red'); } });
  const [r] = await routes(1);
  assert.deepEqual(r.path, [A, B, C]);
  assert.equal(r.temporary, true);
  await routes(1);
  assert.equal(calls, 1);
  time += 6 * 60_000;
  await routes(1);
  assert.equal(calls, 2);
});

test('el catálogo incluye las líneas que hoy no circulan', async () => {
  const lines = { 1: { idlinea: 1, codigo: '1', descripcion: 'A - B   ', colorhex: '169CD8' }, 71: { idlinea: 71, codigo: '71', descripcion: 'C - D', colorhex: '' } };
  const get = async (p) => (p === 'lineas/lineas' ? { lineas: lines } : p.endsWith('/1') ? [{ trayectos: [{ expediciones: [{ horaIni: '2026-12-25 10:50:00' }, { horaIni: '2026-12-25 10:30:00' }] }] }] : [{}]);
  const list = await createCatalog({ client: { get } })();
  assert.deepEqual(list.map((l) => [l.code, l.name, l.departures]), [['1', 'A - B', ['2026-12-25 10:30', '2026-12-25 10:50']], ['71', 'C - D', []]]);
});

test('busca el recorrido de una línea que hoy no sale', async () => {
  const store = memory();
  const get = async (p) => (p.startsWith('lineas') ? [{}] : p.endsWith('/12') ? { idtrayecto: 12, destino: 'X', paradas: [stop(1, A), stop(2, B)] } : { destino: null });
  const fetch = async () => Response.json({ routes: [{ legs: [leg(800, A, B)] }] });
  const list = await createRoutes({ client: { get }, store, fetch, gap: 0 })(71);
  assert.deepEqual(list.map((r) => [r.id, r.today]), [[12, false]]);
});
