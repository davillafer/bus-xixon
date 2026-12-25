const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
// Todas las paradas de EMTUSA, con algo de margen. El mapa no sale de aquí.
const GIJON = L.latLngBounds([43.455, -5.79], [43.61, -5.54]);
const map = L.map('map', { zoomControl: false, maxBounds: GIJON, maxBoundsViscosity: 1, maxZoom: 17, zoomSnap: 0.25, zoomDelta: 0.75 });
map.setView([43.532, -5.662], 13);
L.control.zoom({ position: 'topright', zoomInTitle: 'Acercar', zoomOutTitle: 'Alejar' }).addTo(map);
map.attributionControl.setPrefix(false).addAttribution('<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://openmaptiles.org">OpenMapTiles</a> <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, EMTUSA, <a href="https://project-osrm.org">OSRM</a>');
Basemap.add(map);
map.createPane('routes').style.zIndex = 450; // bajo los buses
map.createPane('stops').style.zIndex = 460;

const $ = (id) => document.getElementById(id);
const linesEl = $('lines'), detailEl = $('detail'), toolsEl = $('tools'), noticeEl = $('notice'), statusEl = $('status');

const lines = new Map(); // código → { id, code, name, color, departures }
const routes = new Map(); // código → { line, groups, layer, parts, bounds, until, loading, error }
const markers = new Map(); // autobús → { bus, marker, fix (último dato), pos, along, speed (lo que se ve) … }
const selected = new Set(); // vacío = todas las líneas
let data = null, offline = false;
let adding = false; // eligiendo otra línea para comparar
let hovered = null, pinned = null, leaving = 0;
let openKey = null; // sentido cuyas paradas se muestran
let hotStop = null; // parada señalada en el panel: «sentido|parada»

// ---------- Texto y elementos ----------

const normalize = (s) => s.normalize('NFD').replace(/[^a-z0-9]/gi, '').toUpperCase();
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// EMTUSA escribe todo en mayúsculas.
const SMALL = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'a', 'en']);
const KEEP = new Set(['inem', 'fidma', 'drt']);
const readable = (s) => s.toLocaleLowerCase('es').trim().split(/\s+/)
  .map((w, i) => (KEEP.has(w) ? w.toUpperCase() : i && SMALL.has(w) ? w : w.replace(/(^|[^\p{L}])(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase('es')))).join(' ');

// «M1 - MUSELÍN - CAMPA TORRES» → «Muselín – Campa Torres»
function lineName({ code, name }) {
  const parts = name.split(name.includes(' - ') ? /\s+-\s+/ : '-').filter((p) => ![code, `E${code}`].includes(p) && !/^BUHO \d+$/.test(p));
  return parts.map(readable).join(' – ');
}

function make(tag, className, ...children) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (tag === 'button') el.type = 'button';
  el.append(...children);
  return el;
}

function glyph(path) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', path);
  svg.append(shape);
  return svg;
}
const DOWN = 'M5 7.5l5 5 5-5', FORWARD = 'M4 10h12M11 5l5 5-5 5', CLOSE = 'M5.5 5.5l9 9M14.5 5.5l-9 9';
const STAR = 'M10 2.8l2.2 4.6 5 .7-3.6 3.5.9 5L10 14.2l-4.5 2.4.9-5L2.8 8.1l5-.7z', POST = 'M10 17.5V9.5M5 2.5h10v7H5z';

const onColor = (hex) => (Geometry.luminance(hex) > 0.3 ? '#17222b' : '#fff');
function tint(el, color) {
  el.style.setProperty('--c', color);
  el.style.setProperty('--on', onColor(color));
  return el;
}

// ---------- Buses en el mapa ----------

const visible = (b) => !selected.size || selected.has(b.line) || Stops.expects(b.id);
const colorOf = (bus) => groupOf(bus)?.color ?? lines.get(bus.line)?.color ?? bus.color;

function icon(bus) {
  return L.divIcon({ className: 'bus', html: make('span', '', bus.line), iconSize: [32, 32] });
}

function busTip(bus) {
  return make('div', '', make('b', '', `${bus.line} hacia ${readable(bus.to || 'destino desconocido')}`), `Autobús ${bus.id}`);
}

// Leaflet redondea a píxeles enteros, y eso a esta velocidad se ve como un temblor.
const SmoothMarker = L.Marker.extend({
  update() {
    if (!this._icon || !this._map) return this;
    const p = this._map.project(this._latlng).subtract(this._map.getPixelOrigin());
    L.DomUtil.setPosition(this._icon, p);
    this._zIndex = Math.round(p.y) + this.options.zIndexOffset;
    this._resetZIndex();
    return this;
  },
});

const tracksOf = (bus) => (directionOf(bus)?.routes ?? []).map((r) => (r.track ??= Geometry.track(r.path)));
const sinceFix = (fix, now) => (now - fix.at) / 1000;

// Llega un dato nuevo: corrige la predicción. El bus que se ve no salta: la persigue.
function update(entry, direct) {
  const gps = [entry.bus.lat, entry.bus.lng], last = entry.fix;
  const found = Geometry.locate(tracksOf(entry.bus), gps, last);
  if (!found) return drive(entry, gps, direct);

  const at = performance.now() - (data.now - data.changedAt);
  const seconds = last && last.track === found.track ? (at - last.at) / 1000 : 0;
  const observed = seconds > 5 ? (found.along - last.along) / seconds : seconds ? last.observed : null;
  const fix = { ...found, at, observed, cruise: Geometry.cruise(observed, found) };
  entry.fix = fix;
  entry.trip = null;
  const target = Geometry.predict(fix, sinceFix(fix, performance.now()));

  if (!direct && entry.track !== fix.track) {
    // Cambia de sentido o entra en su recorrido: empieza en el punto de este que tiene más cerca.
    const near = Geometry.nearest(fix.track.path, entry.pos);
    const start = near && near.distance < 70 && Math.abs(near.along - target) < 1200 ? near.along : target;
    entry.track = fix.track;
    entry.along = start;
    setDrift(entry);
  }
  const gap = target - entry.along;
  const lost = driftMeters(entry) > 250;
  if (direct) settle(entry, target);
  else if (gap > 1200 || gap < -400 || lost) relocate(entry, () => settle(entry, Geometry.predict(fix, sinceFix(fix, performance.now()))));
}

// Diferencia entre lo que se ve y la calle: se corrige poco a poco, sin tirones.
function setDrift(entry) {
  const p = Geometry.at(entry.track, entry.along);
  entry.drift = [entry.pos[0] - p[0], entry.pos[1] - p[1]];
}

const driftMeters = ({ drift }) => Math.hypot(drift[0] * 111320, drift[1] * 80700);

function settle(entry, along) {
  Object.assign(entry, { track: entry.fix.track, along, speed: entry.fix.cruise, drift: [0, 0], angle: Geometry.heading(entry.fix.track, along) });
  entry.pos = Geometry.at(entry.track, along);
  show(entry);
}

// Un error enorme: se desvanece y aparece en su sitio, sin cruzar la ciudad volando.
function relocate(entry, put) {
  entry.marker.getElement()?.classList.add('gone');
  setTimeout(() => { put(); entry.marker.getElement()?.classList.remove('gone'); }, 300);
}

// Fuera de su recorrido no hay calle que seguir: se desliza hasta el dato, sin predecir.
function drive(entry, gps, direct) {
  const far = Geometry.meters(entry.pos, gps);
  Object.assign(entry, { fix: null, track: null, speed: 0, trip: null });
  const put = () => { entry.pos = gps; show(entry); };
  if (direct) put();
  else if (far > 1200) relocate(entry, put);
  else entry.trip = { start: performance.now(), a: entry.pos, b: gps, angle: far > 25 ? Geometry.bearing(entry.pos, gps) : null };
}

function show(entry) {
  if (!map.hasLayer(entry.marker)) return;
  entry.marker.setLatLng(entry.pos);
  aim(entry);
}

function aim(entry) {
  const el = entry.marker.getElement();
  if (!el) return;
  el.classList.toggle('aimed', entry.angle !== null);
  if (entry.angle !== null) el.style.setProperty('--dir', `${entry.angle.toFixed(1)}deg`);
}

function advance(entry, now, dt) {
  let wanted = null;
  if (entry.track) {
    const { fix, track } = entry, seconds = sinceFix(fix, now);
    const target = Geometry.predict(fix, seconds);
    const cruise = seconds < 45 && target < track.length ? fix.cruise : 0;
    entry.speed = Geometry.chase(entry.speed, target - entry.along, cruise, dt);
    entry.along = Math.min(entry.along + entry.speed * dt, track.length);
    const size = driftMeters(entry), fade = size ? 1 - Math.min(size / 5, 6) * dt / size : 0, p = Geometry.at(track, entry.along);
    entry.drift = entry.drift.map((d) => d * fade);
    entry.pos = [p[0] + entry.drift[0], p[1] + entry.drift[1]];
    wanted = Geometry.heading(track, entry.along);
  } else {
    const { trip } = entry, k = Math.min((now - trip.start) / 20_000, 1);
    entry.pos = [trip.a[0] + (trip.b[0] - trip.a[0]) * k, trip.a[1] + (trip.b[1] - trip.a[1]) * k];
    wanted = trip.angle;
    if (k === 1) entry.trip = null;
  }
  if (wanted !== null) {
    // Gira por el lado corto y con suavidad.
    const turn = entry.angle === null ? 0 : ((wanted - entry.angle + 540) % 360 + 360) % 360 - 180;
    entry.angle = entry.angle === null ? wanted : entry.angle + turn * Math.min(dt / 0.35, 1);
  }
  show(entry);
}

let lastFrame = 0;
function frame(now) {
  requestAnimationFrame(frame);
  // 30 imágenes por segundo bastan: entre una y otra el bus no llega a moverse un píxel.
  if (now - lastFrame < 30 || map._animatingZoom || reduceMotion.matches) return;
  const dt = Math.min((now - lastFrame) / 1000, 0.25);
  lastFrame = now;
  for (const entry of markers.values()) if (entry.track || entry.trip) advance(entry, now, dt);
}
requestAnimationFrame(frame);

function paint(entry) {
  const el = entry.marker.getElement();
  if (!el) return;
  if (!el.querySelector('i')) el.prepend(make('i'));
  tint(el, colorOf(entry.bus));
  aim(entry);
  el.setAttribute('aria-label', `Línea ${entry.bus.line} hacia ${readable(entry.bus.to)}, autobús ${entry.bus.id}. Ver recorrido`);
}

function applyFilter() {
  for (const entry of markers.values()) {
    if (visible(entry.bus)) {
      if (!map.hasLayer(entry.marker)) entry.marker.addTo(map);
      paint(entry);
    } else entry.marker.remove();
  }
  highlight();
}

let away = false; // la pestaña ha estado oculta: nadie ha visto el trayecto

function drawBuses() {
  const ids = new Set(data.buses.map((b) => b.id));
  for (const [id, entry] of markers) {
    if (ids.has(id)) continue;
    entry.marker.remove();
    markers.delete(id);
  }
  for (const bus of data.buses) {
    const entry = markers.get(bus.id);
    if (!entry) {
      const added = { bus, pos: [bus.lat, bus.lng], angle: null, fix: null, track: null, along: 0, speed: 0, drift: [0, 0], trip: null, marker: new SmoothMarker([bus.lat, bus.lng], { icon: icon(bus), riseOnHover: true }).bindTooltip(busTip(bus), { direction: 'top', offset: [0, -16] }) };
      listen(added.marker, () => groupOf(added.bus)?.key ?? null).on('click', () => openBus(added.bus));
      markers.set(bus.id, added);
      update(added, true);
      continue;
    }
    const old = entry.bus;
    entry.bus = bus;
    if (old.line !== bus.line) entry.marker.setIcon(icon(bus));
    if (old.line !== bus.line || old.to !== bus.to) entry.marker.setTooltipContent(busTip(bus));
    if (away || old.lat !== bus.lat || old.lng !== bus.lng) update(entry, away || reduceMotion.matches);
  }
  away = false;
  applyFilter();
}

// Pulsar un bus abre su línea con su sentido destacado.
async function openBus(bus) {
  if (Stops.current) Stops.close();
  if (!selected.has(bus.line)) {
    selected.clear();
    selected.add(bus.line);
    selectionChanged();
    await loadRoute(bus.line);
  }
  const key = groupOf(bus)?.key;
  if (key) pin(key);
}

// ---------- Recorridos ----------

// Agrupa los trayectos de una línea por sentido y da un tono a cada uno.
function groupRoutes(list, line, color) {
  const groups = new Map();
  for (const r of [...list].sort((a, b) => a.direction - b.direction)) {
    if (!groups.has(r.direction)) {
      groups.set(r.direction, { key: `${line}/${r.direction}`, line, color: groups.size % 2 ? Geometry.secondTone(color) : color, to: new Set(), ids: new Set(), routes: [] });
    }
    const g = groups.get(r.direction);
    g.to.add(r.to);
    g.ids.add(normalize(r.to));
    g.routes.push(r);
  }
  return [...groups.values()];
}

// EMTUSA no indica el sentido del bus, pero su destino coincide con el del trayecto.
function directionOf(bus) {
  const to = normalize(bus.to);
  const found = (routes.get(bus.line)?.groups ?? []).filter((g) => g.ids.has(to));
  return found.length === 1 ? found[0] : null;
}
const groupOf = (bus) => (selected.has(bus.line) ? directionOf(bus) : null);

const longest = (g) => g.routes.reduce((a, b) => (b.stops.length > a.stops.length ? b : a));

// La separación entre sentidos y las flechas se miden en píxeles: se rehacen con cada zoom.
function routeLayer(entry) {
  const layer = L.layerGroup();
  const zoom = map.getZoom();
  const project = (p) => map.project(p, zoom);
  const unproject = ({ x, y }) => map.unproject([x, y], zoom);
  const shift = entry.groups.length > 1 ? 4.5 : 0; // cada sentido, por su derecha
  const close = zoom >= 14.5;
  entry.parts = [];
  entry.stopShapes = new Map();
  const add = (shape, key) => { shape.addTo(layer); entry.parts.push({ shape, key }); return shape; };
  const base = { pane: 'routes', interactive: false, lineJoin: 'round', lineCap: 'round' };
  const drawn = entry.groups.map((g) => {
    const pixels = g.routes.map((r) => Geometry.offset(L.LineUtil.simplify(r.path.map(project), 1.5), shift));
    return { g, pixels, paths: pixels.map((path) => path.map(unproject)) };
  });
  for (const { g, paths } of drawn) {
    // Los colores muy claros llevan un borde de su propio tono para verse sobre el mapa.
    const light = Geometry.luminance(g.color) > 0.5;
    add(L.polyline(paths, { ...base, color: light ? Geometry.shade(g.color, -0.28) : '#fff', weight: light ? 9 : 10 }), g.key);
  }
  for (const { g, paths } of drawn) add(L.polyline(paths, { ...base, color: g.color, weight: 7 }), g.key);
  for (const { g, pixels } of drawn) {
    const arrows = Geometry.arrows(pixels).map((a) => a.map(unproject));
    if (arrows.length) add(L.polyline(arrows, { ...base, className: 'arrow', color: onColor(g.color), weight: 1.8 }), g.key);
  }
  // Zonas invisibles para el ratón; las estrechas, encima, separan bien los dos sentidos.
  for (const weight of [20, 9]) for (const { g, paths } of drawn) {
    listen(add(L.polyline(paths, { ...base, interactive: true, className: 'hit', weight, opacity: 0 }), g.key), () => g.key)
      .on('click', (e) => { L.DomEvent.stopPropagation(e); togglePin(g.key); });
  }
  for (const { g, pixels } of drawn) {
    const seen = new Set();
    g.routes.forEach((r, i) => r.stops.forEach((s) => {
      if (seen.has(s.id)) return;
      seen.add(s.id);
      // La parada se dibuja sobre su línea, no en la acera.
      const at = project([s.lat, s.lng]);
      const snapped = Geometry.snap(pixels[i], at);
      const dot = add(L.circleMarker(unproject(Math.hypot(snapped.x - at.x, snapped.y - at.y) < 30 ? snapped : at), {
        pane: 'stops', interactive: close, radius: close ? 4 : 1.8, color: Geometry.shade(g.color, -0.18), weight: close ? 1.5 : 0, fillColor: '#fff', fillOpacity: 1,
      }), g.key).bindTooltip(make('div', '', make('b', '', readable(s.name)), `${g.line} hacia ${readable(r.to)}`), { direction: 'top', offset: [0, -6] });
      if (close) listen(dot, () => g.key).on('click', (e) => { L.DomEvent.stopPropagation(e); Stops.open(s.id); });
      entry.stopShapes.set(`${g.key}|${s.id}`, { dot, radius: close ? 4 : 1.8, weight: close ? 1.5 : 0 });
    }));
  }
  return layer;
}

async function loadRoute(line) {
  const info = lines.get(line);
  const entry = routes.get(line) ?? { line, layer: null };
  routes.set(line, entry);
  if (entry.loading) return entry.loading;
  if (Date.now() < (entry.until ?? 0) || info?.id == null) return;
  entry.loading = (async () => {
    try {
      const list = await Data.routes(info.id);
      entry.fit = !entry.groups;
      entry.layer?.remove();
      entry.layer = null;
      entry.list = list;
      entry.groups = groupRoutes(list, line, lines.get(line).color);
      entry.bounds = L.latLngBounds(list.flatMap((r) => r.path));
      entry.otherDay = list.length > 0 && !list[0].today;
      entry.approximate = list.some((r) => r.temporary);
      entry.error = false;
      entry.until = Date.now() + (!list.length || entry.approximate ? 5 : 30) * 60_000;
    } catch (e) {
      console.error(e);
      entry.error = true;
      entry.until = Date.now() + 60_000;
    }
    entry.loading = null;
    syncRoutes();
    if (entry.fit && selected.has(line) && !Stops.current) fitRoutes();
    entry.fit = false;
    drawRoutes();
    // Los buses que esperaban su recorrido se colocan en él sin saltar.
    for (const e of markers.values()) if (e.bus.line === line && !e.track) update(e, false);
    applyFilter(); // y toman el tono de su sentido
  })();
  return entry.loading;
}

function drawRoutes() {
  for (const [line, entry] of routes) {
    if (!selected.has(line)) { entry.layer?.remove(); entry.layer = null; }
    else if (entry.groups) {
      entry.layer ??= routeLayer(entry);
      if (!map.hasLayer(entry.layer)) entry.layer.addTo(map);
    }
  }
  drawPanel();
  highlight();
}

function selectedBounds() {
  const bounds = L.latLngBounds([]);
  for (const line of selected) if (routes.get(line)?.bounds?.isValid()) bounds.extend(routes.get(line).bounds);
  return bounds;
}
function fitRoutes() {
  const bounds = selectedBounds();
  Sheet.limitZoom(bounds);
  if (bounds.isValid()) Sheet.fit(bounds);
}

// También los de las líneas en la calle: los buses circulan por ellos aunque no se dibujen.
function syncRoutes() {
  for (const line of selected) loadRoute(line);
  // El navegador solo abre seis conexiones a la vez: el resto se carga de tres en tres
  // para no retrasar las posiciones ni las llegadas.
  for (const line of new Set((data?.buses ?? []).map((b) => b.line))) {
    if ([...routes.values()].filter((r) => r.loading).length >= 3) break;
    loadRoute(line);
  }
  drawRoutes();
}

// ---------- Resaltado ----------

function hover(key) {
  clearTimeout(leaving);
  // La espera evita parpadeos al pasar de un elemento a otro del mismo sentido.
  if (!key) leaving = setTimeout(() => { hovered = null; highlight(); }, 80);
  else if (hovered !== key) { hovered = key; highlight(); }
}

function listen(layer, key) {
  return layer.on('mouseover', () => hover(key())).on('mouseout', () => hover(null));
}

function pin(key) {
  pinned = key;
  if (key) openKey = key;
  drawPanel();
  highlight();
}
const togglePin = (key) => pin(pinned === key ? null : key);

function highlight() {
  const fixed = Stops.current ? Stops.trip?.key ?? null : pinned;
  const active = hovered ?? fixed;
  const route = /^(line|bus):/.test(active) ? fixed : active; // señalar un bus no cambia el recorrido destacado
  const waiting = !hovered && (Stops.anyExpected() || !!Stops.trip); // con una parada abierta, destacan los buses que vienen
  for (const [line, { parts }] of routes) {
    if (!parts || !selected.has(line)) continue;
    for (const { shape, key } of parts) shape.getElement()?.classList.toggle('dim', !!route && key !== route);
  }
  for (const entry of markers.values()) {
    const el = entry.marker.getElement();
    if (!el) continue;
    const hot = waiting ? Stops.awaits(entry.bus) : !!active && ([`line:${entry.bus.line}`, `bus:${entry.bus.id}`].includes(active) || groupOf(entry.bus)?.key === active);
    el.classList.toggle('hot', hot);
    el.classList.toggle('dim', (waiting || !!active) && !hot);
    entry.marker.setZIndexOffset(hot ? 1000 : 0);
  }
  for (const el of detailEl.querySelectorAll('.way')) {
    el.classList.toggle('active', el.dataset.key === active);
    el.classList.toggle('dim', !!active && el.dataset.key !== active);
  }
}

function hoverable(el, key) {
  el.addEventListener('mouseenter', () => hover(key));
  el.addEventListener('mouseleave', () => hover(null));
  el.addEventListener('focus', () => { if (el.matches(':focus-visible')) hover(key); });
  el.addEventListener('blur', () => hover(null));
}

// ---------- Panel ----------

const madridNow = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid', dateStyle: 'short', timeStyle: 'short' }).format(Date.now());

function lineState(line, count) {
  if (count) return { group: 0, text: `${plural(count, 'bus', 'buses')} en camino` };
  if (!line.departures) return { group: 2, text: 'Horario no disponible' };
  const now = madridNow(), next = line.departures.find((t) => t >= now);
  if (next) return { group: 1, text: `Próxima salida a las ${next.slice(11)}` };
  return { group: 2, text: line.departures.length ? 'Ya no circula hoy' : 'Hoy no circula' };
}

const countBuses = (line) => (data?.buses ?? []).filter((b) => b.line === line).length;

function badge(line) {
  return tint(make('span', 'badge', line), lines.get(line)?.color ?? '#475569');
}

function drawPanel() {
  const stop = !!Stops.current, listing = !stop && (!selected.size || adding);
  toolsEl.hidden = !selected.size && !stop;
  $('back').querySelector('span').textContent = stop || adding ? 'Volver' : 'Todas las líneas';
  $('add').hidden = adding || stop;
  $('search').hidden = !listing;
  $('stop').hidden = !stop;
  linesEl.hidden = !listing;
  detailEl.hidden = listing || stop;
  if (stop) Stops.draw(); else if (listing) drawList(); else drawDetail();
}

// Solo rehace el contenido si ha cambiado, para no perder el foco ni el desplazamiento.
function render(el, signature, build) {
  if (el.dataset.signature === signature) return;
  el.dataset.signature = signature;
  const focused = el.contains(document.activeElement) ? document.activeElement.dataset.key : null;
  const scroll = el.scrollTop;
  el.replaceChildren(...build());
  el.scrollTop = scroll;
  if (focused) el.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
}

function drawList() {
  if (!lines.size) return;
  const query = $('query').value.trim();
  linesEl.classList.toggle('grid', !query); // sin buscar, las líneas van en cuadrícula
  if (query) return drawResults(query);
  const items = [...lines.values()].map((line) => ({ line, ...lineState(line, countBuses(line.code)) }))
    .sort((a, b) => a.group - b.group || a.line.code.localeCompare(b.line.code, 'es', { numeric: true }));
  const saved = adding ? [] : Stops.saved();
  render(linesEl, JSON.stringify([adding, [...selected], saved.map((s) => [s.id, Stops.summary(s.id)]), items.map((i) => [i.line.code, i.line.color, i.group, i.text])]), () =>
    [...(saved.length ? [make('h2', '', 'Tus paradas'), ...saved.map((s) => stopRow(s, Stops.summary(s.id), true))] : []),
    ...['En la calle ahora', 'Más tarde', 'No circulan'].flatMap((title, group) => {
      const own = items.filter((i) => i.group === group);
      return own.length ? [make('h2', '', title), ...own.map(row)] : [];
    }), ...(adding ? [] : [signOut()])]);
}

function signOut() {
  const el = make('button', 'sign-out', 'Cerrar sesión');
  el.dataset.key = 'sign-out';
  el.addEventListener('click', () => Data.signOut());
  return el;
}

function drawResults(query) {
  const words = query.split(/\s+/).map(normalize).filter(Boolean);
  const has = (s) => { const t = normalize(s); return words.length > 0 && words.every((w) => t.includes(w)); };
  const code = normalize(query);
  const foundLines = [...lines.values()].filter((l) => normalize(l.code).startsWith(code) || has(l.name))
    .sort((a, b) => (normalize(b.code) === code) - (normalize(a.code) === code) || a.code.localeCompare(b.code, 'es', { numeric: true }));
  const foundStops = adding ? [] : Stops.all.filter((s) => s.id === query || has(s.name))
    .sort((a, b) => (b.id === query) - (a.id === query) || normalize(b.name).startsWith(code) - normalize(a.name).startsWith(code) || a.name.localeCompare(b.name, 'es')).slice(0, 40);
  const items = foundLines.map((line) => ({ line, ...lineState(line, countBuses(line.code)) }));
  render(linesEl, JSON.stringify([adding, [...selected], query, items.map((i) => [i.line.code, i.text]), foundStops.map((s) => [s.id, Stops.serves(s.id)])]), () => [
    ...(items.length ? [make('h2', '', 'Líneas'), ...items.map(row)] : []),
    ...(foundStops.length ? [make('h2', '', 'Paradas'), ...foundStops.map((s) => stopRow(s, Stops.serves(s.id) || `Parada ${s.id}`))] : []),
    ...(items.length || foundStops.length ? [] : [make('p', 'empty', `No hay ninguna línea${adding ? '' : ' ni parada'} que coincida con «${query}».`)]),
  ]);
}

function stopRow(stop, note, saved = false) {
  const sign = make('span', `sign${saved ? ' saved' : ''}`, glyph(saved ? STAR : POST));
  const el = make('button', 'row', sign, make('span', '', make('strong', '', readable(stop.name)), make('small', '', note)));
  el.dataset.key = `stop:${stop.id}`;
  el.addEventListener('click', () => Stops.open(stop.id, true));
  return el;
}

function row({ line, text }) {
  const el = make('button', 'row', badge(line.code), make('span', '', make('strong', '', lineName(line)), make('small', '', text)));
  el.dataset.key = `line:${line.code}`;
  el.dataset.line = line.code;
  el.title = lineName(line);
  if (adding) el.setAttribute('aria-pressed', selected.has(line.code));
  else hoverable(el, `line:${line.code}`);
  el.addEventListener('click', () => {
    if (adding && selected.has(line.code)) selected.delete(line.code); else selected.add(line.code);
    adding = false;
    $('query').value = '';
    drawPanel();
    Sheet.set('peek'); // en el móvil deja ver el recorrido
    selectionChanged();
    detailEl.scrollTop = 0;
    if (selected.size) $('back').focus({ focusVisible: false });
  });
  return el;
}

function drawDetail() {
  const shown = [...selected].map((line) => ({ line, entry: routes.get(line), groups: routes.get(line)?.groups ?? [] }));
  const groups = shown.flatMap((s) => s.groups);
  // Con una sola línea se abre un sentido; con varias, solo el que se pulse.
  if (!groups.some((g) => g.key === openKey)) openKey = selected.size === 1 ? groups[0]?.key ?? null : null;
  const signature = JSON.stringify([openKey, shown.map(({ line, entry, groups }) => [line, message(line, entry), groups.map((g) => [g.key, g.color, longest(g).id, longest(g).stops.length, ...g.to])])]);
  render(detailEl, signature, () => shown.map(({ line, entry, groups }) => {
    const head = make('div', 'route-head', badge(line), make('h2', '', lineName(lines.get(line))));
    if (selected.size > 1) {
      const remove = make('button', '', glyph(CLOSE));
      remove.setAttribute('aria-label', `Quitar la línea ${line}`);
      remove.addEventListener('click', () => { selected.delete(line); selectionChanged(); });
      head.append(remove);
    }
    const note = message(line, entry);
    return make('section', 'route', head, ...(note ? [make('p', '', note)] : []), ...groups.flatMap((g) => (g.key === openKey ? [way(g), stopList(g)] : [way(g)])));
  }));
  updateDetail();
}

function message(line, entry) {
  if (!entry?.groups) return entry?.error ? 'No se ha podido cargar el recorrido. Se volverá a intentar en un minuto.' : 'Cargando el recorrido…';
  if (!entry.groups.length) return 'EMTUSA no publica el recorrido de esta línea.';
  const state = lineState(lines.get(line), countBuses(line));
  return [
    state.group ? `${state.text}.` : '',
    entry.otherDay ? 'Este es su recorrido de otros días.' : '',
    entry.approximate ? 'El trazado es aproximado: une las paradas en línea recta.' : '',
  ].filter(Boolean).join(' ');
}

function way(g) {
  const names = [...new Map([...g.to].map((t) => [normalize(t), readable(t)])).values()];
  const el = tint(make('button', 'way', make('i', '', glyph(FORWARD)), make('span', '', make('strong', '', `Hacia ${names.join(' / ')}`), make('small')), glyph(DOWN)), g.color);
  el.dataset.key = g.key;
  el.setAttribute('aria-expanded', g.key === openKey);
  hoverable(el, g.key);
  el.addEventListener('click', () => togglePin(g.key));
  return el;
}

function stopList(g) {
  const { stops, path } = longest(g);
  g.marks ??= Geometry.stopMarks(path, stops);
  const list = tint(make('ol', 'stops'), g.color);
  list.style.setProperty('--n', stops.length);
  for (const s of stops) {
    const el = make('button', '', make('span', '', readable(s.name)));
    const show = () => markStop(`${g.key}|${s.id}`);
    const hide = () => markStop(null);
    el.addEventListener('mouseenter', show);
    el.addEventListener('mouseleave', hide);
    el.addEventListener('focus', show);
    el.addEventListener('blur', hide);
    el.dataset.key = `stop:${s.id}`;
    el.addEventListener('click', () => Stops.open(s.id, true));
    list.append(make('li', '', el));
  }
  return list;
}

function markStop(key) {
  const find = (k) => k && routes.get(k.split('/')[0])?.stopShapes?.get(k);
  const old = find(hotStop);
  if (old && hotStop !== key) old.dot.setRadius(old.radius).setStyle({ weight: old.weight }).closeTooltip();
  hotStop = key;
  find(key)?.dot.setRadius(7).setStyle({ weight: 3 }).openTooltip();
}

function updateDetail() {
  for (const g of [...selected].flatMap((line) => routes.get(line)?.groups ?? [])) {
    const el = detailEl.querySelector(`.way[data-key="${CSS.escape(g.key)}"]`);
    if (!el) continue;
    const buses = [...markers.values()].map((e) => e.bus).filter((b) => groupOf(b)?.key === g.key);
    const text = `${buses.length ? plural(buses.length, 'bus', 'buses') : 'Ningún bus'}, ${plural(longest(g).stops.length, 'parada', 'paradas')}`;
    const small = el.querySelector('small');
    if (small.textContent !== text) small.textContent = text;
    if (g.key !== openKey) continue;
    const list = detailEl.querySelector('.stops');
    const old = new Map([...list.querySelectorAll('.rider')].map((r) => [r.dataset.bus, r]));
    for (const bus of buses) {
      const [lat, lng] = markers.get(bus.id).pos;
      const at = Geometry.progress(longest(g).path, g.marks, { lat, lng });
      if (at === null) continue; // va por una variante que se aleja de este recorrido
      const rider = old.get(bus.id) ?? make('div', 'rider', glyph(DOWN));
      rider.dataset.bus = bus.id;
      rider.style.setProperty('--at', at.toFixed(3));
      if (!old.delete(bus.id)) list.append(rider);
    }
    for (const r of old.values()) r.remove();
  }
}

function selectionChanged() {
  hotStop = null;
  hovered = null;
  if (pinned && !selected.has(pinned.split('/')[0])) pinned = null;
  applyFilter();
  syncRoutes();
  fitRoutes();
}

$('query').addEventListener('input', () => { linesEl.scrollTop = 0; drawPanel(); });
$('back').addEventListener('click', () => {
  if (Stops.current) return Stops.close();
  if (adding) adding = false; else selected.clear();
  if (!selected.size) Sheet.set('half');
  selectionChanged();
  if (!selected.size) linesEl.querySelector('.row')?.focus({ focusVisible: false, preventScroll: true });
});
$('add').addEventListener('click', () => { adding = true; Sheet.set('half'); drawPanel(); linesEl.scrollTop = 0; $('back').focus({ focusVisible: false }); });

function drawStatus() {
  if (!data && !offline) return;
  const age = data?.changedAt ? Math.max(0, Math.round((Date.now() - data.changedAt) / 1000)) : null;
  const ago = age === null ? '' : age < 90 ? `hace ${age} s` : `hace ${Math.round(age / 60)} min`;
  const problem = offline ? 'Sin conexión con EMTUSA' : data.error;
  let state = 'live', message = `${plural(data?.buses.length ?? 0, 'bus', 'buses')}, actualizado ${ago}`;
  if (problem) { state = 'stale'; message = problem + (ago ? `. Datos de ${ago}` : ''); }
  else if (!data.buses.length) { state = 'loading'; message = 'No hay buses en circulación ahora'; }
  else if (age > 90) { state = 'stale'; message = `Posiciones sin cambios desde ${ago}`; }
  statusEl.dataset.state = state;
  $('status-text').textContent = message;
}

// ---------- Datos ----------

let catalogUntil = 0;
async function loadCatalog() {
  if (Date.now() < catalogUntil) return;
  catalogUntil = Date.now() + 60_000;
  try {
    for (const line of await Data.lines()) {
      const before = lines.get(line.code)?.color, entry = routes.get(line.code);
      lines.set(line.code, line);
      // El recorrido pudo llegar antes, con el color provisional.
      if (entry?.groups && before !== line.color) {
        entry.groups = groupRoutes(entry.list, line.code, line.color);
        entry.layer?.remove();
        entry.layer = null;
      }
    }
    catalogUntil = Date.now() + 15 * 60_000;
    noticeEl.hidden = true;
  } catch (e) {
    console.error(e);
    noticeEl.textContent = 'No se ha podido cargar la lista completa de líneas. Se volverá a intentar en un minuto.';
    noticeEl.hidden = false;
  }
  if (data) drawBuses();
  syncRoutes();
}

let loading = false;
async function load() {
  if (loading || document.hidden || !window.Data?.signedIn) return;
  loading = true;
  loadCatalog();
  try {
    data = await Data.buses();
    offline = false;
    // Si falta el catálogo, al menos aparecen las líneas que están en la calle.
    for (const b of data.buses) if (!lines.has(b.line)) lines.set(b.line, { id: b.lineId, code: b.line, name: b.name, color: b.color, departures: null });
    drawBuses();
    syncRoutes();
  } catch (e) {
    console.error(e);
    offline = true;
  } finally {
    loading = false;
    drawStatus();
  }
}

// De cerca, los buses se ven como buses.
const drawNear = () => map.getContainer().classList.toggle('near', map.getZoom() >= 14.75);
drawNear();
map.on('zoomend', () => {
  drawNear();
  for (const entry of routes.values()) { entry.layer?.remove(); entry.layer = null; }
  drawRoutes();
  if (hotStop) markStop(hotStop);
});
map.on('click', () => { if (pinned) pin(null); });

setInterval(load, 3000); // solo pregunta a EMTUSA cuando toca un dato nuevo
setInterval(() => { drawStatus(); if (!detailEl.hidden) updateDetail(); }, 1000);
document.addEventListener('visibilitychange', () => { if (document.hidden) away = true; else load(); });
// La primera carga la lanza data/index.js, cuando hay sesión.
