import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createClient, createFeed, parseBuses } from '../public/data/emtusa.js';
import { createServer } from '../src/server.js';

const row = (o = {}) => ({ numBus: '418', codigo: '4', colorhex: '144D29', nombreLinea: 'L', origen: 'A', destino: 'B', latitud: 43.54, longitud: -5.69, ...o });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

function setup(handler, signedIn = true) {
  let time = 1_000_000, saved = signedIn ? { token: 't' } : null, expired = 0;
  const calls = [];
  const fetch = async (url, options) => {
    const path = url.split('/emtusasiri/')[1];
    calls.push(path);
    assert.ok(!url.includes('clave'), 'la contraseña no debe ir en la URL');
    return handler(path, calls.filter((c) => c === path).length, options);
  };
  const now = () => time;
  const session = { read: () => saved, write: (v, remember) => { saved = { ...v, remember }; }, clear: () => { saved = null; } };
  const client = createClient({ session, onExpired: () => { expired++; }, fetch, now });
  return { client, session, feed: createFeed({ client, now }), calls, expired: () => expired, tick: (ms) => { time += ms; } };
}

test('descarta coordenadas inválidas y colores no válidos', () => {
  const buses = parseBuses([row(), row({ numBus: '1', latitud: 0, longitud: 0 }), row({ numBus: '2', latitud: null }), row({ numBus: '3', colorhex: 'red;x' })]);
  assert.deepEqual(buses.map((b) => b.id), ['418', '3']);
  assert.equal(buses[1].color, '#475569');
  assert.throws(() => parseBuses({}));
});

test('comparte peticiones y solo pregunta cuando toca un dato nuevo', async () => {
  const { feed, calls, tick } = setup(() => json([row()]));
  await Promise.all([feed(), feed()]);
  await feed();
  assert.equal(calls.length, 1);
  tick(29_000);
  await feed();
  assert.equal(calls.length, 1, 'aún no toca dato nuevo');
  tick(1_000);
  const s = await feed();
  assert.equal(calls.length, 2);
  assert.equal(s.now - s.changedAt, 30_000);
  tick(5_000);
  await feed();
  assert.equal(calls.length, 3, 'el dato se retrasa: insiste a los 5 s');
});

test('si falla conserva los datos, avisa y espera antes de reintentar', async () => {
  const { feed, calls, tick } = setup((p, n) => (n === 2 ? json({}, 503) : json([row()])));
  await feed();
  tick(30_000);
  const s = await feed();
  assert.match(s.error, /503/);
  assert.equal(s.buses.length, 1);
  tick(30_000);
  await feed();
  assert.equal(calls.length, 2);
  tick(31_000);
  assert.equal((await feed()).error, null);
});

test('al entrar guarda solo el permiso, nunca la contraseña', async () => {
  const { client, session } = setup(() => json({ access_token: 'permiso', expires_in: 3600 }), false);
  assert.equal(client.signedIn, false);
  await client.login('u', 'clave', true);
  assert.equal(client.signedIn, true);
  assert.deepEqual([session.read().token, session.read().remember], ['permiso', true]);
  assert.ok(!JSON.stringify(session.read()).includes('clave'));
});

test('una cuenta rechazada no se reintenta ni abre sesión', async () => {
  const { client, calls } = setup(() => json({}, 400), false);
  await assert.rejects(client.login('u', 'clave'), /no reconoce/);
  await assert.rejects(client.get('a'), /Entra con tu cuenta/);
  assert.equal(client.signedIn, false);
  assert.deepEqual(calls, ['login']);
});

test('si caduca la sesión, vuelve a pedir la cuenta una sola vez', async () => {
  const { client, expired } = setup(() => json({}, 401));
  await Promise.allSettled([client.get('a'), client.get('b')]);
  assert.equal(client.signedIn, false);
  assert.equal(expired(), 1);
});

test('el servidor solo sirve los archivos públicos y no acepta otros hosts', async (t) => {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const { port } = server.address();
  const status = (path, host = 'localhost') => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path, headers: { host }, agent: false }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject);
  });
  assert.equal(await status('/'), 200);
  for (const p of ['/package.json', '/../package.json', '/%2e%2e/package.json', '/src/server.js', '/.env']) assert.equal(await status(p), 404);
  assert.equal(await status('/', 'malo.example'), 403);
});

test('entiende las respuestas que no vienen en UTF-8', async () => {
  const { client } = setup((p) => new Response(Buffer.from('{"n":"CABUEÑES"}', 'latin1')));
  assert.equal((await client.get('x')).n, 'CABUEÑES');
});
