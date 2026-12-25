const OSRM = 'https://router.project-osrm.org/route/v1/driving/';
const day = (t) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(t);
const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
const meters = (a, b) => Math.hypot((a[0] - b[0]) * 111_320, (a[1] - b[1]) * 80_700);

export function parseStops(rows) {
  return (Array.isArray(rows) ? rows : [])
    .map((p) => ({ id: String(p.idParada), name: clean(p.descripcion), lat: Number(p.latitud), lng: Number(p.longitud) }))
    .filter((p) => p.lat > 43.3 && p.lat < 43.7 && p.lng > -6 && p.lng < -5.3);
}

// Une los tramos de OSRM. Si uno da un rodeo absurdo (p. ej. por un carril bus
// que un coche no puede usar), ese tramo se dibuja recto.
export function joinLegs(legs, points) {
  if (legs?.length !== points.length - 1) throw new Error('Respuesta inesperada de OSRM');
  const path = [];
  let straight = 0;
  legs.forEach((leg, i) => {
    const direct = meters(points[i], points[i + 1]);
    if (leg.distance > direct * 2.5 + 250) {
      straight++;
      path.push(points[i], points[i + 1]);
    } else {
      for (const step of leg.steps) for (const [lng, lat] of step.geometry.coordinates) path.push([lat, lng]);
    }
  });
  return { path: path.filter((p, i) => !i || p[0] !== path[i - 1][0] || p[1] !== path[i - 1][1]), straight };
}

// Todas las líneas, circulen hoy o no, con sus horas de salida de hoy (hora de Madrid).
export function createCatalog({ client, now = Date.now }) {
  let cached = null;

  async function build() {
    const rows = Object.values((await client.get('lineas/lineas')).lineas ?? {}).filter((l) => Number.isInteger(l.idlinea));
    if (!rows.length) throw new Error('EMTUSA no ha devuelto las líneas');
    const queue = rows.map((l) => ({
      id: l.idlinea, code: clean(l.codigo), name: clean(l.descripcion),
      color: /^[0-9a-f]{6}$/i.test(l.colorhex) ? `#${l.colorhex}` : '#475569', departures: null,
    }));
    const lines = [...queue];
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let line; (line = queue.shift());) {
        try {
          const detail = await client.get(`lineas/lineas/${line.id}`);
          const trips = (Array.isArray(detail) ? detail[0] : detail)?.trayectos ?? [];
          line.departures = [...new Set(trips.flatMap((t) => t.expediciones ?? []).map((e) => String(e.horaIni).slice(0, 16)))].sort();
        } catch { /* se muestra la línea sin horario */ }
      }
    }));
    return lines;
  }

  return function get() {
    if (cached && cached.day === day(now()) && now() < cached.until) return cached.promise;
    const entry = { day: day(now()), until: Infinity };
    entry.promise = build().then((lines) => {
      entry.until = now() + (lines.some((l) => !l.departures) ? 60_000 : 3 * 3_600_000);
      return lines;
    }, (e) => { entry.until = now() + 30_000; throw e; });
    cached = entry;
    return entry.promise;
  };
}

export function createRoutes({ client, store, fetch = (...a) => globalThis.fetch(...a), now = Date.now, gap = 1100 }) {
  const lines = new Map();
  let queue = Promise.resolve();

  // El servidor público de OSRM pide un máximo de una consulta por segundo.
  function osrm(points) {
    const run = queue.then(async () => {
      const coords = points.map(([lat, lng]) => `${lng},${lat}`).join(';');
      const res = await fetch(`${OSRM}${coords}?overview=false&steps=true&geometries=geojson&continue_straight=true`, { signal: AbortSignal.timeout(12_000) });
      if (!res.ok) throw new Error(`OSRM ${res.status}`);
      return joinLegs((await res.json()).routes?.[0]?.legs, points);
    });
    queue = run.catch(() => {}).then(() => new Promise((r) => setTimeout(r, gap)));
    return run;
  }

  async function geometry(points) {
    const saved = await store.get(points).catch(() => null);
    if (saved) return saved;
    let shape;
    try { shape = await osrm(points); } catch { return { path: points, straight: points.length - 1, temporary: true }; }
    await store.set(points, shape).catch(() => {}); // si no se guarda, se volverá a pedir
    return shape;
  }

  async function build(lineId) {
    const detail = await client.get(`lineas/lineas/${lineId}`);
    const trips = (Array.isArray(detail) ? detail[0] : detail)?.trayectos ?? [];
    const load = (id) => client.get(`trayectos/trayectos/${lineId}/${Number(id)}`);
    const today = trips.length > 0;
    let found = await Promise.all(trips.map((t) => load(t.idtrayecto)));
    // La API solo enumera los trayectos de hoy. Si no hay, se buscan por número.
    for (let id = 1; !today && id <= 20; id += 5) {
      const batch = await Promise.all([0, 1, 2, 3, 4].map((n) => load(id + n)));
      found.push(...batch.filter((t) => t?.paradas?.length));
    }
    const routes = await Promise.all(found.map(async (trip) => {
      const stops = parseStops(trip.paradas);
      if (stops.length < 2) return null;
      const { path, straight, temporary } = await geometry(stops.map((s) => [s.lat, s.lng]));
      return { id: trip.idtrayecto, today, direction: Number(trip.direccion) || 1, to: clean(trip.destino), stops, path, straight, temporary: !!temporary };
    }));
    return routes.filter(Boolean);
  }

  return function get(lineId) {
    const known = lines.get(lineId);
    if (known && known.day === day(now()) && now() < known.until) return known.promise;
    const entry = { day: day(now()), until: Infinity };
    entry.promise = build(lineId).then((routes) => {
      // Vuelve a pedirlos pronto si OSRM falló o si aún no hay trayectos.
      entry.until = now() + (!routes.length || routes.some((r) => r.temporary) ? 5 * 60_000 : 6 * 3_600_000);
      return routes;
    }, (e) => { entry.until = now() + 30_000; throw e; });
    lines.set(lineId, entry);
    return entry.promise;
  };
}
