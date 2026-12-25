// Datos de EMTUSA, pedidos desde el navegador con la cuenta de quien usa la web.
// La contraseña solo viaja a EMTUSA; aquí se conserva únicamente el permiso temporal que devuelve.
import { createClient, createFeed } from './emtusa.js';
import { createCatalog, createRoutes } from './routes.js';
import { createStops } from './stops.js';
import { dailyCache, shapeStore } from './cache.js';

const KEY = 'bus-xixon:sesion';
const storages = [localStorage, sessionStorage];
const session = {
  read() {
    for (const s of storages) try { const v = JSON.parse(s.getItem(KEY)); if (v?.token && v.until > Date.now()) return v; } catch { /* sesión ilegible */ }
    return null;
  },
  write(value, remember) { this.clear(); (remember ? localStorage : sessionStorage).setItem(KEY, JSON.stringify(value)); },
  clear() { for (const s of storages) s.removeItem(KEY); },
};

let expired = false;
const client = createClient({ session, onExpired: () => { expired = true; gate('Tu sesión ha caducado. Vuelve a entrar.'); } });
const cached = dailyCache(client);
const catalog = createCatalog({ client: cached }), stops = createStops({ client: { get: (path) => (path === 'paradas/todasParadas' ? cached : client).get(path) } });

window.Data = {
  get signedIn() { return client.signedIn; },
  buses: createFeed({ client }), lines: catalog, routes: createRoutes({ client: cached, store: shapeStore() }), stops: stops.all, arrivals: stops.arrivals,
  signOut() { session.clear(); location.reload(); },
};

// ---------- Entrada ----------

const form = document.getElementById('login'), problem = document.getElementById('login-error'), submit = form.querySelector('button');
function gate(message = '') {
  const out = !client.signedIn;
  document.body.classList.toggle('signed-out', out);
  form.hidden = !out;
  problem.textContent = message;
  Sheet.refresh();
}
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (submit.disabled) return; // un intento cada vez: varios fallos seguidos podrían bloquear la cuenta
  const { username, password, remember } = form.elements;
  submit.disabled = true;
  submit.textContent = 'Entrando…';
  problem.textContent = '';
  try {
    await client.login(username.value.trim(), password.value, remember.checked);
    password.value = '';
    if (expired) return location.reload(); // empieza de cero con la sesión nueva
    document.activeElement?.blur();
    gate();
    load();
  } catch (error) {
    gate(error.message);
    password.select();
  }
  submit.disabled = false;
  submit.textContent = 'Entrar';
});

gate();
load();
