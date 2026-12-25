const BASE = 'https://emtusasiri.pub.gijon.es/emtusasiri/';
// Identificador público de la app oficial; no es una cuenta de usuario.
const CLIENT = 'Basic ' + btoa('api:api');

// Unas respuestas llegan en UTF-8 y otras (el catálogo de líneas) en Windows-1252.
function decode(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

const text = (v) => (typeof v === 'string' ? v.trim().slice(0, 120) : '');

export function parseBuses(rows) {
  if (!Array.isArray(rows)) throw new Error('Respuesta inesperada de EMTUSA');
  const buses = new Map();
  for (const r of rows) {
    const { latitud: lat, longitud: lng } = r ?? {};
    const id = String(r?.numBus ?? '').trim();
    // Descarta posiciones ausentes o fuera de la zona de Gijón (p. ej. 0,0).
    if (!id || !(lat > 43.3 && lat < 43.7) || !(lng > -6 && lng < -5.3)) continue;
    buses.set(id, {
      id, lat, lng,
      lineId: Number.isInteger(r.idlinea) ? r.idlinea : null,
      line: String(r.codigo ?? '?').trim().slice(0, 8),
      name: text(r.nombreLinea),
      from: text(r.origen),
      to: text(r.destino),
      color: /^[0-9a-f]{6}$/i.test(r.colorhex) ? `#${r.colorhex}` : '#475569',
    });
  }
  return [...buses.values()];
}

// «session» guarda el permiso (token) que da EMTUSA al entrar; la contraseña no se conserva.
export function createClient({ session, onExpired = () => {}, fetch = (...a) => globalThis.fetch(...a), now = Date.now }) {
  const request = (path, options) =>
    fetch(BASE + path, { ...options, signal: AbortSignal.timeout(12_000), redirect: 'error', credentials: 'omit' });

  return {
    get signedIn() { return !!session.read(); },

    async login(username, password, remember = false) {
      let res;
      try {
        res = await request('login', {
          method: 'POST',
          headers: { Authorization: CLIENT, Accept: 'application/json' },
          body: new URLSearchParams({ grant_type: 'password', username, password }),
        });
      } catch { throw new Error('No se puede conectar con EMTUSA. Inténtalo de nuevo en un momento.'); }
      if ([400, 401, 403].includes(res.status)) throw new Error('EMTUSA no reconoce ese usuario o esa contraseña.');
      const data = res.ok ? await res.json().catch(() => null) : null;
      if (!data?.access_token) throw new Error('EMTUSA no responde bien. Inténtalo de nuevo en un momento.');
      session.write({ token: data.access_token, until: now() + Math.max((data.expires_in ?? 3600) - 60, 60) * 1000 }, remember);
    },

    async get(path) {
      const token = session.read()?.token;
      if (!token) throw new Error('Entra con tu cuenta de EMTUSA');
      const res = await request(path, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
      if (res.status === 401) {
        if (session.read()?.token === token) { session.clear(); onExpired(); }
        throw new Error('La sesión de EMTUSA ha caducado');
      }
      if (!res.ok) throw new Error(`EMTUSA no responde bien (${res.status})`);
      return JSON.parse(decode(await res.arrayBuffer()));
    },
  };
}

export const publicError = (e) => (e?.message?.includes('EMTUSA') ? e.message : 'No se puede conectar con EMTUSA');

export function createFeed({ client, now = Date.now, period = 30_000, retry = 5_000, idle = 15_000, backoff = 60_000 }) {
  let nextAt = 0, retryAt = 0, inflight = null, error = null, signature = '';
  let state = { buses: [], fetchedAt: null, changedAt: null };

  async function refresh() {
    const buses = parseBuses(await client.get('autobuses/coordenadas'));
    const sig = JSON.stringify(buses.map((b) => [b.id, b.lat, b.lng]).sort());
    const t = now();
    state = { buses, fetchedAt: t, changedAt: sig === signature ? state.changedAt : t };
    signature = sig;
    // Tras un cambio, el siguiente llega a los 30 s. Si se retrasa insiste, y de noche afloja.
    nextAt = t + (state.changedAt === t ? period : t - state.changedAt < 2 * period ? retry : idle);
  }

  // Solo consulta a EMTUSA si alguien mira el mapa, y solo cuando se espera un dato nuevo.
  return async function snapshot() {
    const fresh = now() < nextAt;
    if (!fresh && now() >= retryAt) {
      inflight ??= refresh()
        .then(() => { error = null; })
        .catch((e) => {
          error = publicError(e);
          retryAt = now() + backoff;
        })
        .finally(() => { inflight = null; });
      await inflight;
    }
    return { ...state, now: now(), error };
  };
}
