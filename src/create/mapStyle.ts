import type { StyleSpecification } from 'maplibre-gl';

// The map in the game's own colours: near black, quiet greys and white names.

const width = (small: number, big: number) => ['interpolate', ['exponential', 1.5], ['zoom'], 11, small, 18, big] as never;
const road = (id: string, classes: string[], color: string, small: number, big: number, minzoom = 0) => ({
  id,
  type: 'line' as const,
  source: 'map',
  'source-layer': 'transportation',
  minzoom,
  filter: ['in', ['get', 'class'], ['literal', classes]] as never,
  layout: { 'line-cap': 'round' as const, 'line-join': 'round' as const },
  paint: { 'line-color': color, 'line-width': width(small, big) },
});
const name = ['coalesce', ['get', 'name:latin'], ['get', 'name']] as never;

export const mapStyle: StyleSpecification = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    map: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a>' },
  },
  layers: [
    { id: 'land', type: 'background', paint: { 'background-color': '#121417' } },
    { id: 'green', type: 'fill', source: 'map', 'source-layer': 'landcover', filter: ['in', ['get', 'class'], ['literal', ['grass', 'wood']]], paint: { 'fill-color': '#18211b' } },
    { id: 'park', type: 'fill', source: 'map', 'source-layer': 'park', paint: { 'fill-color': '#18211b' } },
    { id: 'water', type: 'fill', source: 'map', 'source-layer': 'water', paint: { 'fill-color': '#1d2b36' } },
    { id: 'buildings', type: 'fill', source: 'map', 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': '#1b1e22' } },
    { id: 'rail', type: 'line', source: 'map', 'source-layer': 'transportation', minzoom: 13, filter: ['in', ['get', 'class'], ['literal', ['rail', 'transit']]], paint: { 'line-color': '#4a4f56', 'line-width': 1, 'line-dasharray': [4, 3] } },
    road('road-service', ['service'], '#2a2e33', 0.2, 7, 14),
    road('road-minor', ['minor'], '#393e45', 0.4, 14, 12),
    road('road-mid', ['tertiary', 'secondary'], '#545a63', 1, 20),
    road('road-major', ['primary', 'trunk', 'motorway'], '#747b85', 1.6, 24),
    {
      id: 'road-names',
      type: 'symbol',
      source: 'map',
      'source-layer': 'transportation_name',
      minzoom: 13,
      layout: { 'symbol-placement': 'line', 'text-field': name, 'text-font': ['Noto Sans Regular'], 'text-size': 12 },
      paint: { 'text-color': '#c9ced5', 'text-halo-color': '#121417', 'text-halo-width': 1.6 },
    },
    {
      id: 'place-names',
      type: 'symbol',
      source: 'map',
      'source-layer': 'place',
      maxzoom: 16,
      filter: ['!', ['in', ['get', 'class'], ['literal', ['continent', 'country', 'state', 'province']]]],
      layout: { 'text-field': name, 'text-font': ['Noto Sans Bold'], 'text-size': ['match', ['get', 'class'], 'city', 18, 'town', 15, 13] },
      paint: { 'text-color': '#ffffff', 'text-halo-color': '#121417', 'text-halo-width': 1.8 },
    },
  ],
};
