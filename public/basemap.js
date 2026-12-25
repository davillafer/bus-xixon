// Mapa de fondo propio: tenue y con pocas etiquetas, para que destaquen los buses.
const Basemap = (() => {
  const C = { land: '#eff1ee', road: '#ffffff', major: '#dadfe1', ink: '#5a6972', street: '#6b7981', green: '#dce8d9', park: '#d5e5d3', sand: '#f4ead0', water: '#bcd7e3', building: '#e3e6e3', rail: '#d0d5d6' };
  const LAND = C.land, ROAD = C.road, INK = C.ink;
  const source = { source: 'omt' };
  const cls = (...names) => ['match', ['get', 'class'], names, true, false];
  const width = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
  const road = (id, classes, color, w, minzoom = 0) => ({
    id, type: 'line', ...source, 'source-layer': 'transportation', minzoom, filter: cls(...classes),
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': w },
  });
  const label = (id, classes, size, font, minzoom, maxzoom = 24) => ({
    id, type: 'symbol', ...source, 'source-layer': 'place', minzoom, maxzoom, filter: cls(...classes),
    layout: { 'text-field': ['get', 'name'], 'text-font': [font], 'text-size': size, 'text-max-width': 7, 'text-padding': 12 },
    paint: { 'text-color': INK, 'text-halo-color': LAND, 'text-halo-width': 1.6 },
  });
  const style = {
    version: 8,
    glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    sources: { omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' } },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': LAND } },
      { id: 'green', type: 'fill', ...source, 'source-layer': 'landcover', filter: cls('grass', 'wood', 'farmland'), paint: { 'fill-color': C.green, 'fill-opacity': 0.6 } },
      { id: 'park', type: 'fill', ...source, 'source-layer': 'park', paint: { 'fill-color': C.park, 'fill-opacity': 0.5 } },
      { id: 'sand', type: 'fill', ...source, 'source-layer': 'landcover', filter: cls('sand'), paint: { 'fill-color': C.sand } },
      { id: 'water', type: 'fill', ...source, 'source-layer': 'water', filter: ['!=', ['get', 'class'], 'swimming_pool'], paint: { 'fill-color': C.water } },
      { id: 'river', type: 'line', ...source, 'source-layer': 'waterway', paint: { 'line-color': C.water, 'line-width': width(12, 0.8, 17, 5) } },
      { id: 'building', type: 'fill', ...source, 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': C.building, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15, 1] } },
      road('rail', ['rail'], C.rail, width(11, 0.8, 17, 3)),
      road('minor', ['minor', 'service'], ROAD, width(12, 0.4, 14, 2, 17, 12), 12),
      road('middle', ['tertiary', 'secondary'], ROAD, width(11, 1, 14, 4, 17, 18)),
      road('major', ['primary', 'trunk', 'motorway'], C.major, width(10, 1.4, 14, 5, 17, 20)),
      {
        id: 'street-names', type: 'symbol', ...source, 'source-layer': 'transportation_name', minzoom: 14.5,
        layout: { 'symbol-placement': 'line', 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 11 },
        paint: { 'text-color': C.street, 'text-halo-color': LAND, 'text-halo-width': 1.4 },
      },
      label('quarters', ['suburb', 'quarter', 'neighbourhood', 'village', 'hamlet'], 12, 'Noto Sans Regular', 12.5),
    ],
  };

  return {
    add(map) {
      try {
        maplibregl.setWorkerUrl('/maplibre-worker.js');
        L.maplibreGL({ style, attributionControl: false }).addTo(map);
      } catch (e) { console.error('Sin mapa de fondo:', e); }
    },
  };
})();
