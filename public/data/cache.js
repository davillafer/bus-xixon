// Las líneas, los trayectos y las paradas apenas cambian en el día: se guardan en el navegador
// para no volver a pedírselos a EMTUSA en cada visita.
const day = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' }).format(Date.now());
const open = async (name) => { try { return await caches.open(name); } catch { return null; } };
const json = (value) => new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } });

// Como mucho «slots» a la vez: el navegador abre pocas conexiones, y así las posiciones y las llegadas no esperan.
// El límite de tiempo de cada consulta empieza a contar cuando le toca.
export function queued(run, slots = 4) {
  const waiting = [];
  let busy = 0;
  const next = () => {
    if (busy >= slots || !waiting.length) return;
    busy++;
    const { args, resolve, reject } = waiting.shift();
    Promise.resolve().then(() => run(...args)).then(resolve, reject).finally(() => { busy--; next(); });
  };
  return (...args) => new Promise((resolve, reject) => { waiting.push({ args, resolve, reject }); next(); });
}

export function dailyCache(client, hours = 3) {
  const ask = queued((path) => client.get(path));
  return {
    async get(path) {
      const cache = await open('emtusa'), key = `/emtusa/${path}`;
      try {
        const { at, on, value } = await (await cache.match(key)).json();
        if (on === day() && Date.now() - at < hours * 3_600_000) return value;
      } catch { /* aún no está guardado */ }
      const value = await ask(path);
      try { await cache.put(key, json({ at: Date.now(), on: day(), value })); } catch { /* sin espacio o sin caché */ }
      return value;
    },
  };
}

// Trazados por calles: primero los que ya trae la web y, si falta alguno, los calculados en este navegador.
export function shapeStore() {
  const name = async (points) => {
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(points)));
    return `/recorridos/${[...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 24)}.json`;
  };
  let known = null;
  return {
    async get(points) {
      const path = await name(points), saved = await (await open('recorridos'))?.match(path);
      if (saved) return saved.json();
      known ??= fetch('/recorridos/lista.json').then((r) => r.json()).catch(() => []);
      if (!(await known).includes(path.slice(12, -5))) return null;
      const res = await fetch(path);
      return res.ok ? res.json() : null;
    },
    async set(points, shape) { await (await open('recorridos'))?.put(await name(points), json(shape)); },
  };
}
