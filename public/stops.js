// Paradas: puntos en el mapa, ficha de llegadas y favoritas.
const Stops = (() => {
  const KEY = 'buses-gijon:favoritas';
  const byId = new Map();
  const answers = new Map(); // parada → { at, arrivals } o { error }
  let framed = true; // si ya se ha encuadrado el primer bus de la parada abierta
  let expected = new Set(); // buses que vienen a la parada abierta
  let served = new Map(), servedFrom = 0; // parada → [«1 Hospital Cabueñes», …]
  let favorites = [];
  try { favorites = JSON.parse(localStorage.getItem(KEY) ?? '[]').map(String); } catch { /* sin almacenamiento */ }

  map.createPane('allstops').style.zIndex = 440; // bajo los recorridos
  map.createPane('stopnames').style.zIndex = 470; // bajo los buses
  map.getPane('stopnames').style.pointerEvents = 'none';
  map.createPane('favorites').style.zIndex = 610; // sobre los buses: el pin se levanta y no tapa la parada
  const dots = L.layerGroup().addTo(map);
  const stars = new Map(); // favorita → pin con estrella, visible a cualquier zoom
  const chosen = L.circleMarker([0, 0], { pane: 'stops', interactive: false, radius: 9, color: '#fff', weight: 3, fillColor: '#17222b', fillOpacity: 1 });

  const same = (a, b) => normalize(a) === normalize(b);
  let before = []; // líneas elegidas antes de ver un trayecto desde la parada

  const api = {
    current: null,
    trip: null, // trayecto dibujado desde la ficha: { line, to, key }
    all: [],
    expects: (bus) => expected.has(bus),
    anyExpected: () => expected.size > 0,
    // Con un trayecto dibujado, solo sus buses; si ninguno tiene hora prevista aquí, todos los de ese sentido.
    awaits(bus) {
      const { trip } = api;
      if (!trip) return expected.has(bus.id);
      if (bus.line !== trip.line) return false;
      const timed = (answers.get(api.current.id)?.arrivals ?? []).some((a) => a.line === trip.line && same(a.to, trip.to));
      return timed ? expected.has(bus.id) : groupOf(bus)?.key === trip.key;
    },
    saved: () => favorites.map((id) => byId.get(id)).filter(Boolean),

    // Qué líneas paran aquí y hacia dónde: distingue las dos aceras de una misma calle.
    serves: (id) => servedBy(id).map((s) => `${s.line} ${readable(s.to)}`).join(', '),

    summary(id) {
      const a = answers.get(id);
      if (!a) return 'Consultando llegadas…';
      if (a.error) return 'Llegadas no disponibles';
      return a.arrivals.length ? a.arrivals.slice(0, 3).map((x) => `${x.line} ${x.minutes ? `en ${x.minutes} min` : 'llegando'}`).join(', ') : 'Sin buses previstos';
    },

    open(id, travel = false) {
      const stop = byId.get(String(id));
      if (!stop) return;
      if (typeof hotStop === 'string') markStop(null);
      hovered = null;
      api.current = stop;
      expected = new Set();
      chosen.setLatLng([stop.lat, stop.lng]).addTo(map);
      drawStars();
      framed = !!api.trip;
      drawPanel();
      Sheet.set('half');
      if (travel) Sheet.center([stop.lat, stop.lng], Math.max(map.getZoom(), 15.75));
      $('stop').scrollTop = 0;
      expect();
      drawPanel();
      $('back').focus({ focusVisible: false });
      refresh([stop.id]);
    },

    close() {
      const id = api.current?.id;
      hideTrip();
      api.current = null;
      drawStars();
      hovered = null;
      chosen.remove();
      expect();
      drawPanel();
      const from = (selected.size && !adding ? detailEl : linesEl).querySelector(`[data-key="stop:${id}"]`);
      (from ?? $('back')).focus({ focusVisible: false, preventScroll: true });
    },

    draw() {
      const stop = api.current, answer = answers.get(stop.id), saved = favorites.includes(stop.id);
      const known = (answer?.arrivals ?? []).map((a) => markers.has(a.bus));
      render($('stop'), JSON.stringify([stop.id, saved, answer?.error, answer?.arrivals, known, api.serves(stop.id), api.trip?.line, api.trip?.to, lines.size]), () => {
        const save = make('button', 'save', glyph(STAR), saved ? 'Guardada' : 'Guardar');
        save.dataset.key = 'save';
        save.setAttribute('aria-pressed', saved);
        save.addEventListener('click', () => toggle(stop.id));
        const head = make('div', 'stop-head', make('div', '', make('h2', '', readable(stop.name)), make('p', '', `Parada ${stop.id}`)), save);
        const coming = answer?.arrivals ?? [];
        const others = servedBy(stop.id).filter((s) => !coming.some((a) => a.line === s.line && same(a.to, s.to)));
        const rest = others.length ? [make('h3', '', coming.length ? 'También paran aquí' : 'Líneas que paran aquí'), ...others.map((s) => lineRow(s, 'Sin llegada prevista'))] : [];
        if (!answer) return [head, make('p', '', 'Consultando las próximas llegadas…')];
        if (answer.error) return [head, make('p', '', 'No se han podido consultar las llegadas. Se volverá a intentar en unos segundos.'), ...servedBy(stop.id).map((s) => lineRow(s, ''))];
        if (!coming.length) return [head, make('p', '', 'Ahora no hay buses previstos en esta parada.'), ...rest];
        return [head, ...coming.map(arrivalRow), ...rest];
      });
    },
  };

  function servedBy(id) {
    const loaded = [...routes.values()].filter((r) => r.groups);
    if (loaded.length !== servedFrom) {
      servedFrom = loaded.length;
      served = new Map();
      for (const { line, groups } of loaded) for (const g of groups) for (const r of g.routes) for (const s of r.stops) {
        if (!served.has(s.id)) served.set(s.id, new Map());
        served.get(s.id).set(`${line} ${normalize(r.to)}`, { line, to: r.to });
      }
    }
    return [...(served.get(id)?.values() ?? [])].sort((a, b) => a.line.localeCompare(b.line, 'es', { numeric: true }) || a.to.localeCompare(b.to, 'es'));
  }

  // Al pulsar una línea se dibuja su trayecto; al pulsarla otra vez, se quita.
  function lineRow({ line, to }, note, ...more) {
    const el = make('button', 'arrival', badge(line), make('span', '', make('strong', '', readable(to)), make('small', '', note)), ...more);
    el.dataset.key = `trip:${line}/${normalize(to)}`;
    el.disabled = !lines.has(line);
    el.setAttribute('aria-pressed', isShown(line, to));
    el.addEventListener('click', () => { if (isShown(line, to)) hideTrip(); else showTrip(line, to); });
    return el;
  }

  function arrivalRow(a) {
    const place = a.distance === null ? 'Aún no ha salido de cabecera'
      : a.distance < 1000 ? `A ${Math.round(a.distance / 10) * 10} m` : `A ${(a.distance / 1000).toLocaleString('es', { maximumFractionDigits: 1 })} km`;
    const time = a.minutes ? make('b', '', String(a.minutes), make('span', '', 'min')) : make('b', 'now', 'Llegando');
    const el = lineRow(a, place, time);
    el.dataset.key = `bus:${a.bus}`;
    if (markers.has(a.bus)) hoverable(el, `bus:${a.bus}`);
    return el;
  }

  const isShown = (line, to) => !!api.trip && api.trip.line === line && same(api.trip.to, to);

  function choose(codes) {
    selected.clear();
    for (const code of codes) selected.add(code);
    applyFilter();
    syncRoutes();
  }

  async function showTrip(line, to) {
    if (!api.trip) before = [...selected];
    const trip = api.trip = { line, to, key: null };
    framed = true;
    choose([line]);
    await loadRoute(line);
    if (api.trip !== trip) return;
    // El sentido que va a ese destino y pasa por esta parada.
    const score = (r) => 2 * same(r.to, to) + r.stops.some((s) => s.id === api.current.id);
    const best = (routes.get(line)?.groups ?? []).flatMap((g) => g.routes.map((r) => ({ key: g.key, path: r.path, score: score(r) }))).sort((a, b) => b.score - a.score)[0];
    if (!best) return;
    trip.key = best.key;
    if (Sheet.state === 'full') Sheet.set('half');
    Sheet.limitZoom(L.latLngBounds(best.path));
    highlight();
    Sheet.fit(L.latLngBounds(best.path));
  }

  function hideTrip() {
    if (!api.trip) return;
    api.trip = null;
    if (pinned && !before.includes(pinned.split('/')[0])) pinned = null;
    choose(before);
    Sheet.limitZoom(selectedBounds());
  }

  function frameBus(bus) {
    const { lat, lng } = api.current;
    Sheet.fit(L.latLngBounds([markers.get(bus)?.pos ?? [lat, lng], [lat, lng]]), 70, 16.5);
  }

  // Al abrir una parada, si no se ve ninguno de los buses que vienen, aleja hasta el primero.
  function frameFirst() {
    const answer = answers.get(api.current.id);
    if (framed || !answer?.arrivals) return;
    framed = true;
    const coming = answer.arrivals.map((a) => a.bus).filter((id) => markers.has(id));
    if (coming.length && !coming.some((id) => Sheet.inSight(markers.get(id).pos))) frameBus(coming[0]);
  }

  function toggle(id) {
    favorites = favorites.includes(id) ? favorites.filter((f) => f !== id) : [...favorites, id];
    try { localStorage.setItem(KEY, JSON.stringify(favorites)); } catch { /* solo dura esta visita */ }
    drawStars();
    drawDots();
    drawPanel();
  }

  function expect() {
    const answer = api.current && answers.get(api.current.id);
    expected = new Set((answer?.arrivals ?? []).map((a) => a.bus));
    applyFilter();
  }

  async function refresh(ids) {
    await Promise.all(ids.map(async (id) => {
      try {
        answers.set(id, await Data.arrivals(id));
      } catch (e) {
        console.error(e);
        // Un dato de más de un minuto engaña: mejor decir que no hay.
        if (!(Date.now() - answers.get(id)?.at < 60_000)) answers.set(id, { error: true });
      }
    }));
    if (api.current) expect();
    if (api.current && ids.includes(api.current.id)) frameFirst();
    drawPanel();
  }

  // Lo que se está viendo: la parada abierta o, en la lista, las favoritas.
  function tick() {
    if (document.hidden || !window.Data?.signedIn) return;
    if (api.current) refresh([api.current.id]);
    else if (!linesEl.hidden && favorites.length) refresh(favorites.filter((id) => byId.has(id)));
  }

  function drawStars() {
    for (const [id, marker] of stars) if (!favorites.includes(id)) { marker.remove(); stars.delete(id); }
    for (const s of api.saved()) {
      if (!stars.has(s.id)) {
        const icon = L.divIcon({ className: 'star', html: make('span', '', glyph(STAR)), iconSize: [30, 38], iconAnchor: [15, 38] });
        const marker = L.marker([s.lat, s.lng], { icon, pane: 'favorites' }).addTo(map)
          .bindTooltip(make('b', '', readable(s.name)), { direction: 'top', offset: [0, -38] })
          .on('click', () => api.open(s.id));
        marker.getElement().setAttribute('aria-label', `Parada favorita ${readable(s.name)}. Ver llegadas`);
        stars.set(s.id, marker);
      }
      stars.get(s.id).getElement().classList.toggle('current', api.current?.id === s.id);
    }
  }

  // De lejos no se dibujan; de cerca, puntos; a nivel de calle, también los nombres.
  function drawDots() {
    dots.clearLayers();
    const zoom = map.getZoom();
    if (zoom < 14.25 || selected.size) return; // con una línea elegida ya se ven las suyas
    const area = map.getBounds().pad(0.1), named = [];
    for (const s of api.all) {
      if (!area.contains([s.lat, s.lng])) continue;
      const near = zoom >= 15.25;
      L.circleMarker([s.lat, s.lng], { pane: 'allstops', interactive: false, radius: near ? 5 : 3, color: '#51636f', weight: near ? 2 : 1.5, fillColor: '#fff', fillOpacity: 1 }).addTo(dots);
      const name = readable(s.name);
      // Zona invisible más amplia, para acertar con el dedo.
      const hit = L.circleMarker([s.lat, s.lng], { pane: 'allstops', className: 'stop-hit', radius: near ? 14 : 9, opacity: 0, fillOpacity: 0 }).addTo(dots)
        .on('click', (e) => { L.DomEvent.stopPropagation(e); api.open(s.id); });
      const at = map.latLngToContainerPoint([s.lat, s.lng]), half = name.length * 3.4 + 6;
      const free = zoom >= 16 && named.every((n) => Math.abs(n.x - at.x) > n.half + half || Math.abs(n.y - at.y) > 18);
      if (free) named.push({ x: at.x, y: at.y, half });
      hit.bindTooltip(make('span', '', name), free ? { pane: 'stopnames', permanent: true, direction: 'bottom', offset: [0, 5], className: 'stop-name' } : { direction: 'top', offset: [0, -8] });
    }
  }

  let until = 0;
  async function loadAll() {
    if (api.all.length || Date.now() < until || document.hidden || !window.Data?.signedIn) return;
    until = Date.now() + 30_000;
    try {
      api.all = await Data.stops();
      for (const s of api.all) byId.set(s.id, s);
      drawStars();
      drawDots();
      drawPanel();
      tick();
    } catch (e) { console.error('Sin paradas:', e); }
  }

  let filtered = false;
  map.on('moveend', drawDots);
  setInterval(() => {
    loadAll();
    if (filtered !== !!selected.size) { filtered = !!selected.size; drawDots(); }
  }, 250);
  setInterval(tick, 15_000);
  document.addEventListener('visibilitychange', tick);
  loadAll();
  return api;
})();
