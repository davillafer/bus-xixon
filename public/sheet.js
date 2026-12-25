// Panel deslizable del móvil y encuadre del mapa en la zona que el panel deja libre.
const Sheet = (() => {
  const panel = $('panel'), grab = $('grab');
  const narrow = matchMedia('(max-width: 800px)');
  const LEFT = 372; // panel flotante en pantallas anchas
  let state = 'half', height = 0;

  const top = (el) => el.getBoundingClientRect().top - panel.getBoundingClientRect().top;
  const bottom = (el) => top(el) + el.offsetHeight;

  // Recogido enseña lo justo: buscador y primera favorita, nombre de la línea o parada y su próximo bus.
  function peek() {
    const area = [linesEl, detailEl, $('stop')].find((el) => !el.hidden);
    const last = area === linesEl ? (!$('query').value && linesEl.querySelector('[data-key^="stop:"]')) || $('search')
      : area === detailEl ? detailEl.querySelector('.route-head') ?? toolsEl
      : area.querySelector('.arrival') ?? area.querySelector('.stop-head') ?? toolsEl;
    return Math.round(bottom(last) + (area.contains(last) ? area.scrollTop : 0) + 12);
  }
  const heights = () => {
    const full = innerHeight - 56, half = Math.round(innerHeight * 0.54);
    return { peek: Math.min(peek(), half), half, full };
  };

  function apply() {
    if (!narrow.matches) { height = 0; panel.style.height = ''; return; }
    const login = $('login');
    height = login.hidden ? heights()[state] : Math.min(innerHeight - 56, Math.round(top(login)) + login.scrollHeight);
    panel.dataset.state = state;
    panel.style.height = `${height}px`;
    document.documentElement.style.setProperty('--sheet', `${Math.min(height, heights().half)}px`);
    grab.setAttribute('aria-label', { peek: 'Ampliar el panel', half: 'Ver el panel completo', full: 'Recoger el panel' }[state]);
  }
  function set(next) {
    if (next === 'peek') for (const el of [linesEl, detailEl, $('stop')]) el.scrollTop = 0;
    state = next;
    apply();
  }

  // ---------- Arrastre ----------

  let drag = null, swallow = false;
  panel.addEventListener('pointerdown', (e) => {
    swallow = false;
    if (!narrow.matches || !e.isPrimary || e.button || !$('login').hidden) return;
    if (state !== 'peek' && !e.target.closest('#grab, header')) return; // el resto desplaza la lista
    drag = { id: e.pointerId, y: e.clientY, from: height, moved: false, last: e.clientY, time: e.timeStamp, speed: 0 };
  });
  addEventListener('pointermove', (e) => {
    if (drag?.id !== e.pointerId) return;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.abs(dy) < 7) return;
    if (!drag.moved) { drag.moved = true; panel.setPointerCapture(e.pointerId); panel.classList.add('dragging'); }
    if (e.timeStamp > drag.time) drag.speed = (e.clientY - drag.last) / (e.timeStamp - drag.time);
    drag.last = e.clientY;
    drag.time = e.timeStamp;
    const h = heights();
    panel.style.height = `${Math.max(h.peek, Math.min(h.full, drag.from - dy))}px`;
  });
  function release(e) {
    if (drag?.id !== e.pointerId) return;
    const { moved, speed, last, time } = drag;
    drag = null;
    if (!moved) return;
    swallow = true;
    panel.classList.remove('dragging');
    const now = panel.offsetHeight, h = heights(), order = ['peek', 'half', 'full'];
    const flick = Math.abs(speed) > 0.35 && e.timeStamp - time < 80;
    const next = !flick ? order.reduce((a, b) => (Math.abs(h[b] - now) < Math.abs(h[a] - now) ? b : a))
      : speed < 0 ? order.find((s) => h[s] > now) ?? 'full' : order.findLast((s) => h[s] < now) ?? 'peek';
    set(next);
  }
  addEventListener('pointerup', release);
  addEventListener('pointercancel', release);
  // Soltar el panel sobre un botón no es pulsarlo.
  panel.addEventListener('click', (e) => { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); } }, true);
  grab.addEventListener('click', () => set({ peek: 'half', half: 'full', full: 'peek' }[state]));
  $('query').addEventListener('focus', () => { if (narrow.matches) set('full'); });

  // ---------- Encuadre ----------

  const covered = () => (narrow.matches ? { left: 0, bottom: Math.min(height, heights().half) } : { left: LEFT, bottom: 0 });
  const motion = () => ({ animate: !reduceMotion.matches });

  // Los límites de Gijón se aplican a la parte visible: lo que tapa el panel no cuenta.
  function limit(zoom = map.getZoom()) {
    const { left, bottom: under } = covered();
    const sw = map.project(GIJON.getSouthWest(), zoom);
    map.options.maxBounds = L.latLngBounds(map.unproject(sw.add([-left, under]), zoom), GIJON.getNorthEast());
  }

  const padding = (n) => {
    const { left, bottom: under } = covered();
    return { paddingTopLeft: [n + left, n], paddingBottomRight: [n, n + under] };
  };

  // Leaflet ignora un movimiento pedido durante otro zoom: se guarda el último para después.
  let zooming = false, pending = null;
  function move(go) { if (zooming) pending = go; else go(); }
  map.on('zoomstart', () => { zooming = true; });
  map.on('zoomend', () => {
    zooming = false;
    const go = pending;
    pending = null;
    if (go) setTimeout(go);
  });

  // El zoom mínimo llena la ventana; solo baja de ahí si un recorrido no cabe.
  function limitZoom(bounds) {
    const before = map.options.minZoom;
    map.options.minZoom = 0;
    let min = Math.min(map.getBoundsZoom(GIJON, true), 15);
    if (bounds?.isValid()) {
      const { paddingTopLeft: a, paddingBottomRight: b } = padding(36);
      min = Math.min(min, map.getBoundsZoom(bounds, false, L.point(a).add(b)));
    }
    map.options.minZoom = before;
    limit(Math.max(min, map.getZoom()));
    if (bounds?.isValid()) { map.options.minZoom = min; map.fire('zoomlevelschange'); } // después se encuadra
    else map.setMinZoom(min);
  }

  const fit = (bounds, n = 36, maxZoom = 17) => move(() => {
    const pad = padding(n);
    const zoom = Math.min(maxZoom, map.getBoundsZoom(bounds, false, L.point(pad.paddingTopLeft).add(pad.paddingBottomRight)));
    limit(zoom);
    map.fitBounds(bounds, { ...pad, maxZoom, ...motion() });
  });
  const center = (point, zoom, options = motion()) => move(() => {
    const { left, bottom: under } = covered();
    limit(zoom);
    map.setView(map.unproject(map.project(point, zoom).add([-left / 2, under / 2]), zoom), zoom, options);
  });
  function inSight(point) {
    const { left, bottom: under } = covered(), p = map.latLngToContainerPoint(point), size = map.getSize();
    return p.x > left && p.x < size.x && p.y > 0 && p.y < size.y - under;
  }

  map.on('zoomend', () => limit());
  map.on('dragstart', () => limit());
  map.on('resize', () => { apply(); limitZoom(selectedBounds()); });
  narrow.addEventListener('change', apply);
  // La altura «recogido» depende de lo que enseñe el panel.
  new MutationObserver(() => { if (narrow.matches && state === 'peek' && !drag) apply(); }).observe(panel, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  document.fonts.ready.then(apply);

  apply();
  limitZoom();
  center([43.532, -5.662], 13, { animate: false });
  return { set, refresh: apply, fit, center, inSight, limitZoom, covered, get state() { return state; }, get narrow() { return narrow.matches; } };
})();
