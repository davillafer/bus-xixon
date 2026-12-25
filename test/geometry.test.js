import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const Geometry = new Function(readFileSync(new URL('../public/geometry.js', import.meta.url), 'utf8') + '; return Geometry;')();
const line = (...p) => p.map(([x, y]) => ({ x, y }));

test('cada sentido se dibuja por su derecha', () => {
  assert.deepEqual(Geometry.offset(line([0, 0], [100, 0]), 4).map((p) => p.y), [4, 4]);
  assert.deepEqual(Geometry.offset(line([100, 0], [0, 0]), 4).map((p) => p.y), [-4, -4]);
  for (const p of Geometry.offset(line([0, 0], [50, 0], [50, 0], [0, 0], [0, 50]), 4)) assert.ok(Number.isFinite(p.x + p.y));
});

test('las flechas apuntan hacia donde va el bus y no se amontonan', () => {
  const east = Geometry.arrows([line([0, 0], [400, 0])]);
  assert.ok(east.length >= 5 && east.every(([a, tip, b]) => tip.x > a.x && tip.x > b.x));
  assert.ok(Geometry.arrows([line([400, 0], [0, 0])]).every(([a, tip]) => tip.x < a.x));
  assert.equal(Geometry.arrows([line([0, 0], [400, 0]), line([0, 0], [400, 0])]).length, east.length);
});

test('los dos tonos de cada línea se distinguen', () => {
  for (const c of ['#144D29', '#00A6D6', '#F58FC7', '#2905A1', '#910045', '#4F2926', '#ffdd00', '#777700']) {
    const [a, b] = [c, Geometry.secondTone(c)].map(Geometry.luminance).sort((x, y) => y - x);
    assert.ok((a + 0.05) / (b + 0.05) > 1.8, c);
  }
});

test('sitúa el bus entre sus paradas y descarta los que van por otra calle', () => {
  const path = [[43.54, -5.70], [43.54, -5.69], [43.54, -5.68]];
  const stops = path.map(([lat, lng]) => ({ lat, lng }));
  const marks = Geometry.stopMarks(path, stops);
  assert.ok(Math.abs(Geometry.progress(path, marks, { lat: 43.5401, lng: -5.685 }) - 1.5) < 0.01);
  assert.equal(Geometry.progress(path, marks, { lat: 43.56, lng: -5.685 }), null);
  assert.equal(Geometry.progress(path, marks, { lat: 43.54, lng: -5.679 }), 2);
});

test('las paradas avanzan aunque el recorrido vuelva por la misma calle', () => {
  const path = [[43.54, -5.70], [43.54, -5.68], [43.54, -5.70]];
  const marks = Geometry.stopMarks(path, [-5.70, -5.69, -5.68, -5.69, -5.70].map((lng) => ({ lat: 43.54, lng })));
  assert.ok(marks.every((m, i) => !i || m > marks[i - 1] + 700), marks.join());
});

const track = Geometry.track([[43.54, -5.70], [43.54, -5.68], [43.55, -5.68]]);

test('la predicción sigue la calle, dobla la esquina y no pasa del final', () => {
  const fix = { track, along: track.sum[1] - 50, cruise: 5 };
  const p = Geometry.at(track, Geometry.predict(fix, 20));
  assert.ok(Math.abs(p[1] + 5.68) < 1e-6 && p[0] > 43.54, 'ya ha girado');
  assert.equal(Geometry.predict(fix, 500), Geometry.predict(fix, 45), 'sin datos nuevos deja de suponer');
  assert.equal(Geometry.predict({ ...fix, along: track.length - 10 }, 30), track.length);
  assert.equal(Geometry.cruise(0, { track, along: 5 }), 0, 'en cabecera no se inventa la salida');
});

// Simula 30 s a 30 imágenes por segundo con el bus visto a `gap` metros de la predicción.
function run(gap, cruise) {
  let shown = 0, target = gap, speed = 4, min = Infinity, jerk = 0;
  for (let i = 0; i < 900; i++) {
    const next = Geometry.chase(speed, target - shown, cruise, 1 / 30);
    jerk = Math.max(jerk, Math.abs(next - speed));
    speed = next; min = Math.min(min, speed);
    shown += speed / 30; target += cruise / 30;
  }
  return { error: Math.abs(target - shown), min, jerk };
}

test('acelera o frena para igualar la predicción, sin tirones ni marcha atrás', () => {
  for (const [gap, cruise] of [[120, 4], [250, 6], [-60, 4], [-90, 5], [0, 0], [40, 0]]) {
    const r = run(gap, cruise);
    // El tope de velocidad impide borrar del todo un desfase enorme en un solo ciclo.
    assert.ok(r.error < Math.max(12, Math.abs(gap) * 0.1), `desfase ${gap}: quedan ${r.error.toFixed(1)} m`);
    assert.ok(r.min >= 0 && r.jerk < 0.09, `desfase ${gap}`);
  }
});

test('sitúa el GPS en el recorrido teniendo en cuenta el dato anterior', () => {
  const loop = Geometry.track([[43.54, -5.70], [43.54, -5.68], [43.54, -5.70]]);
  const a = Geometry.locate([loop], [43.54, -5.69], { track: loop, along: 2300 });
  assert.ok(a.along > 2300, 'elige la vuelta, no la ida');
  assert.equal(Geometry.locate([loop], [43.56, -5.69]), null);
});
