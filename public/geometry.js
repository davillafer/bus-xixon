// Cálculos en píxeles para dibujar los recorridos. No depende del mapa.
const Geometry = {
  luminance(hex) {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  },

  // Cambia solo la claridad (en OKLab), así el matiz de la línea se conserva.
  shade(hex, delta) {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const v = parseInt(hex.slice(i, i + 2), 16) / 255;
      return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const L = Math.min(Math.max(0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s + delta, 0), 1);
    const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    const [x, y, z] = [L + 0.3963377774 * A + 0.2158037573 * B, L - 0.1055613458 * A - 0.0638541728 * B, L - 0.0894841775 * A - 1.291485548 * B].map((v) => v ** 3);
    return '#' + [4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z, -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z, -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z]
      .map((v) => Math.min(Math.max(v, 0), 1)).map((v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055))
      .map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
  },

  // El otro sentido: el mismo color, más oscuro si es claro y más claro si es oscuro.
  secondTone(hex) {
    const base = Geometry.luminance(hex), step = base > 0.2 ? -0.02 : 0.02;
    for (let delta = step * 8; Math.abs(delta) < 0.5; delta += step) {
      const tone = Geometry.shade(hex, delta), [a, b] = [base, Geometry.luminance(tone)].sort((x, y) => y - x);
      if ((a + 0.05) / (b + 0.05) >= 2) return tone;
    }
    return Geometry.shade(hex, step * 24);
  },

  // Desplaza la línea hacia la derecha de su avance (con la Y hacia abajo).
  offset(points, distance) {
    const pts = points.filter((p, i) => !i || p.x !== points[i - 1].x || p.y !== points[i - 1].y);
    if (!distance || pts.length < 2) return pts;
    const normals = pts.slice(1).map((p, i) => {
      const dx = p.x - pts[i].x, dy = p.y - pts[i].y, len = Math.hypot(dx, dy);
      return { x: -dy / len, y: dx / len };
    });
    return pts.map((p, i) => {
      const a = normals[i - 1] ?? normals[i], b = normals[i] ?? a;
      const sx = a.x + b.x, sy = a.y + b.y, len = Math.hypot(sx, sy);
      if (len < 0.3) return { x: p.x + a.x * distance, y: p.y + a.y * distance }; // cambio de sentido
      const reach = Math.min((2 * distance) / len, distance * 1.6) / len;
      return { x: p.x + sx * reach, y: p.y + sy * reach };
    });
  },

  // Punto del recorrido más cercano a `point`, en metros. `from` impide retroceder.
  nearest(path, point, from = 0, drift = 0) {
    const xy = (p) => [(p[1] - path[0][1]) * 80700, (p[0] - path[0][0]) * 111320];
    const [px, py] = xy(point);
    let walked = 0, best = null;
    for (let i = 1; i < path.length; i++) {
      const [ax, ay] = xy(path[i - 1]), [bx, by] = xy(path[i]);
      const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
      const t = len ? Math.min(Math.max(((px - ax) * dx + (py - ay) * dy) / len ** 2, 0), 1) : 0;
      const along = Math.max(walked + t * len, from);
      if (along <= walked + len + 0.01) {
        const k = len ? (along - walked) / len : 0;
        const distance = Math.hypot(ax + dx * k - px, ay + dy * k - py);
        const cost = distance + (along - from) * drift; // ante la duda, el paso más próximo
        if (!best || cost < best.cost) best = { along, distance, cost, angle: (Math.atan2(dx, dy) * 180) / Math.PI };
      }
      walked += len;
    }
    return best;
  },

  // Recorrido con la distancia acumulada en cada vértice, para avanzar por él.
  track(path) {
    const sum = [0];
    for (let i = 1; i < path.length; i++) sum.push(sum[i - 1] + Geometry.meters(path[i - 1], path[i]));
    return { path, sum, length: sum.at(-1) };
  },

  meters: (a, b) => Math.hypot((a[1] - b[1]) * 80700, (a[0] - b[0]) * 111320),
  bearing: (a, b) => (Math.atan2((b[1] - a[1]) * 80700, (b[0] - a[0]) * 111320) * 180) / Math.PI,

  // Punto a `s` metros del inicio.
  at({ path, sum, length }, s) {
    const d = Math.min(Math.max(s, 0), length);
    let low = 1, high = path.length - 1;
    while (low < high) { const mid = (low + high) >> 1; if (sum[mid] < d) low = mid + 1; else high = mid; }
    const a = path[low - 1], b = path[low], size = sum[low] - sum[low - 1], k = size ? (d - sum[low - 1]) / size : 0;
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  },

  // Rumbo a `s` metros, tomado entre un poco antes y un poco después para redondear las curvas.
  heading(track, s) {
    const a = Geometry.at(track, s - 8), b = Geometry.at(track, s + 12);
    return Geometry.meters(a, b) > 1 ? Geometry.bearing(a, b) : null;
  },

  // En qué punto de su recorrido está el GPS. `last` es el dato anterior: { track, along }.
  locate(tracks, point, last = null) {
    if (last && tracks.includes(last.track)) {
      const near = Geometry.nearest(last.track.path, point, Math.max(0, last.along - 150), 0.02);
      if (near && near.distance < 70 && near.along - last.along < 1200) return { track: last.track, along: near.along };
    }
    let best = null;
    for (const track of tracks) {
      const near = Geometry.nearest(track.path, point);
      if (near && near.distance < 70 && (!best || near.distance < best.distance)) best = { track, along: near.along, distance: near.distance };
    }
    return best && { track: best.track, along: best.along };
  },

  // Velocidad prevista (m/s) hasta el siguiente dato. Ajustada con posiciones reales de EMTUSA:
  // la última por sí sola engaña (semáforos, paradas); mezclada con la habitual falla menos.
  cruise(observed, { track, along }) {
    const usual = 4, terminal = along < 40 || along > track.length - 40;
    if (terminal && (observed ?? 0) < 0.5) return 0; // espera en cabecera
    return Math.min(0.35 * Math.max(observed ?? usual, 0) + 0.65 * usual, 20);
  },

  // Dónde estará `seconds` después del dato. Pasados 45 s sin noticias, deja de suponer.
  predict: ({ track, along, cruise }, seconds) => Math.min(along + cruise * Math.min(Math.max(seconds, 0), 45), track.length),

  // Velocidad del bus que se ve para alcanzar la predicción: acelera si va por detrás,
  // frena si se ha adelantado, y nunca da marcha atrás ni cambia de golpe.
  chase(speed, gap, cruise, dt) {
    let wanted = cruise + gap / 6;
    if (gap < 0) wanted = Math.max(wanted, gap > -80 ? cruise * 0.2 : 0);
    wanted = Math.min(wanted, gap > 300 ? 25 : 16);
    return Math.max(0, speed + Math.min(Math.max(wanted - speed, -2.5 * dt), 1.5 * dt));
  },

  // Punto de la línea más cercano, en píxeles.
  snap(points, p) {
    let best = points[0], least = Infinity;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], dx = points[i].x - a.x, dy = points[i].y - a.y, size = dx * dx + dy * dy;
      const t = size ? Math.min(Math.max(((p.x - a.x) * dx + (p.y - a.y) * dy) / size, 0), 1) : 0;
      const q = { x: a.x + dx * t, y: a.y + dy * t }, d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d < least) { least = d; best = q; }
    }
    return best;
  },

  // Metros recorridos al llegar a cada parada, siempre hacia delante.
  stopMarks(path, stops) {
    let from = 0;
    return stops.map((s) => (from = Geometry.nearest(path, [s.lat, s.lng], from, 0.03)?.along ?? from));
  },

  // Posición del bus en paradas: 2.5 es a medio camino entre la tercera y la cuarta.
  progress(path, marks, bus) {
    const found = Geometry.nearest(path, [bus.lat, bus.lng]);
    if (!found || found.distance > 200) return null;
    const next = marks.findIndex((m) => m > found.along);
    if (next === 0) return 0;
    if (next < 0) return marks.length - 1;
    return next - 1 + (found.along - marks[next - 1]) / (marks[next] - marks[next - 1]);
  },

  // Puntas de flecha en el sentido de la marcha, sin amontonarse entre variantes.
  arrows(paths, every = 64, apart = 44) {
    const placed = [], result = [];
    for (const path of paths) {
      let next = every / 2, walked = 0;
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i], len = Math.hypot(b.x - a.x, b.y - a.y);
        // En tramos muy cortos (curvas) la orientación no sería fiable.
        while (len && next <= walked + len) {
          if (len < 10) { next = walked + len + 0.01; break; }
          const t = Math.min(Math.max(next - walked, 5), len - 5);
          const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
          const x = a.x + ux * t, y = a.y + uy * t;
          if (placed.every((p) => Math.hypot(p.x - x, p.y - y) >= apart)) {
            placed.push({ x, y });
            result.push([
              { x: x - ux * 1.6 - uy * 3, y: y - uy * 1.6 + ux * 3 },
              { x: x + ux * 1.8, y: y + uy * 1.8 },
              { x: x - ux * 1.6 + uy * 3, y: y - uy * 1.6 - ux * 3 },
            ]);
          }
          next += every;
        }
        walked += len;
      }
    }
    return result;
  },
};
