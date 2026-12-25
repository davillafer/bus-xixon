import test from 'node:test';
import assert from 'node:assert/strict';
import { createStops, parseArrivals } from '../public/data/stops.js';

const arrival = (minutos, distancia = 100) => ({ idautobus: 7, linea: { codigo: '1' }, trayecto: { destino: 'SOMIÓ (LA  PIPA)' }, minutos, distancia });

test('ordena las llegadas y reconoce los buses que siguen en cabecera', () => {
  const list = parseArrivals([arrival(9, -9), arrival(2), arrival(null), null]);
  assert.deepEqual(list.map((a) => [a.minutes, a.distance, a.to]), [[2, 100, 'SOMIÓ (LA PIPA)'], [9, null, 'SOMIÓ (LA PIPA)']]);
  assert.deepEqual(parseArrivals(undefined), []);
});

test('comparte las consultas de una parada durante 15 s', async () => {
  let calls = 0, time = 0;
  const stops = createStops({ client: { get: async () => { calls++; return { llegadas: [arrival(1)] }; } }, now: () => time });
  await Promise.all([stops.arrivals(8), stops.arrivals(8)]);
  assert.equal(calls, 1);
  time = 16_000;
  await stops.arrivals(8);
  assert.equal(calls, 2);
});

test('si falla la lista de paradas, la vuelve a pedir más tarde', async () => {
  let calls = 0, time = 0;
  const get = async () => { if (!calls++) throw new Error('x'); return [{ idparada: 2, descripcion: 'EL MUSELÍN', latitud: '43.55', longitud: '-5.70' }]; };
  const stops = createStops({ client: { get }, now: () => time });
  await assert.rejects(stops.all());
  time = 31_000;
  assert.deepEqual(await stops.all(), [{ id: '2', name: 'EL MUSELÍN', lat: 43.55, lng: -5.7 }]);
});
