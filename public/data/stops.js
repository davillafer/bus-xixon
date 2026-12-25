import { parseStops } from './routes.js';

const text = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);

export function parseArrivals(rows) {
  return (Array.isArray(rows) ? rows : [])
    .filter((a) => Number.isFinite(a?.minutos) && a.minutos >= 0)
    .map((a) => ({
      bus: String(a.idautobus ?? ''),
      line: text(a.linea?.codigo),
      to: text(a.trayecto?.destino),
      minutes: a.minutos,
      // EMTUSA usa una distancia negativa cuando el bus aún no ha salido de cabecera.
      distance: a.distancia >= 0 ? a.distancia : null,
    }))
    .sort((a, b) => a.minutes - b.minutes);
}

export function createStops({ client, now = Date.now, ttl = 15_000 }) {
  let list = null, listUntil = 0;
  const arrivals = new Map();

  return {
    all() {
      if (list && now() < listUntil) return list;
      listUntil = now() + 24 * 3_600_000;
      list = client.get('paradas/todasParadas').then((rows) => {
        const stops = parseStops((Array.isArray(rows) ? rows : []).map((p) => ({ ...p, idParada: p.idparada })));
        if (!stops.length) throw new Error('EMTUSA no ha devuelto las paradas');
        return stops;
      }).catch((e) => { listUntil = now() + 30_000; throw e; });
      return list;
    },

    // Varias pestañas o favoritas repetidas comparten la misma consulta.
    arrivals(id) {
      const known = arrivals.get(id);
      if (known && now() < known.until) return known.promise;
      for (const [key, entry] of arrivals) if (now() >= entry.until) arrivals.delete(key);
      const entry = { until: now() + ttl };
      entry.promise = client.get(`paradas/parada/${id}`).then((d) => ({ at: now(), arrivals: parseArrivals(d?.llegadas) }));
      arrivals.set(id, entry);
      return entry.promise;
    },
  };
}
