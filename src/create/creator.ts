import { type GeoJSONSource, Map as MapView, Marker, setWorkerUrl } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { finishPlan, NoRoadError, type Plan, RoutePlanner } from '../maps/plan';
import type { LngLat } from '../maps/geo';
import { type CustomLook, type CustomTrack, MAX_LENGTH, MIN_LENGTH } from '../sim/custom';
import { rating } from './rating';
import { mapStyle } from './mapStyle';

// The track creator: pick a place on a real map, tap a ride along its roads, choose a look and a name.
// Loaded only when it is opened, as the map is as big as the rest of the game's code.

setWorkerUrl(workerUrl);

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const MOST_STOPS = 25;
const LOOKS: { id: CustomLook; name: string; about: string }[] = [
  { id: 'street', name: 'Real street', about: 'The real buildings, side streets, parks and water around your roads.' },
  { id: 'city', name: 'Night city', about: 'Your roads through downtown towers after dark.' },
  { id: 'forest', name: 'Forest', about: 'Your roads through misty pines.' },
  { id: 'alpine', name: 'Snow', about: 'Your roads over a frozen pass.' },
];
type Finished = Awaited<ReturnType<typeof finishPlan>>;

export interface CreatorHost {
  load(key: string): string | null;
  save(key: string, value: string): void;
  /** The player is happy with the track: keep it and show it. */
  finish(track: CustomTrack): void;
  close(): void;
}

let map: MapView | null = null;
let host: CreatorHost;
let planner = new RoutePlanner();
let stops: LngLat[] = [];
let undo: LngLat[][] = [];
let markers: Marker[] = [];
let trouble: Marker | null = null;
let flag: Marker | null = null;
let plan: Plan | null = null;
let ready: Finished | null = null;
let look: CustomLook = 'street';
let editing: CustomTrack | null = null;
let nameTyped = false;
/** Counts changes, so an answer that comes late is dropped. */
let turn = 0;

const show = (id: string, on: boolean) => $(id).classList.toggle('hidden', !on);
const say = (text: string, bad = false) => {
  $('mk-say').textContent = text;
  $('mk-say').classList.toggle('bad', bad);
};

export function openCreator(h: CreatorHost, edit: CustomTrack | null = null) {
  host = h;
  editing = edit;
  planner = new RoutePlanner();
  undo = [];
  stops = edit ? edit.stops.map(([lng, lat]) => ({ lng, lat })) : [];
  look = edit?.look ?? 'street';
  nameTyped = !!edit;
  $<HTMLInputElement>('mk-name').value = edit?.name ?? '';
  $<HTMLInputElement>('mk-search').value = '';
  $('mk-found').innerHTML = '';
  step('draw');
  setUp();
  start(edit);
  void changed();
}

function closeMap() {
  turn++;
  map?.remove();
  map = null;
  markers = [];
  trouble = flag = null;
  plan = ready = null;
}

function start(edit: CustomTrack | null) {
  let view = { lng: 77.61, lat: 12.972, zoom: 13.6 };
  try {
    const last = JSON.parse(host.load('racex-map') ?? '') as typeof view;
    if ([last.lng, last.lat, last.zoom].every(Number.isFinite)) view = last;
  } catch {
    // First visit: begin in the middle of Bengaluru.
  }
  if (edit) view = { ...edit.origin, zoom: 13.5 };
  map = new MapView({ container: 'mk-map', style: mapStyle, center: [view.lng, view.lat], zoom: view.zoom, minZoom: 2, maxZoom: 18, dragRotate: false, pitchWithRotate: false, touchPitch: false, attributionControl: { compact: false } });
  map.touchZoomRotate.disableRotation();
  map.keyboard.disableRotation();
  const mine = map;
  map.on('moveend', () => {
    const c = mine.getCenter();
    host.save('racex-map', JSON.stringify({ lng: +c.lng.toFixed(4), lat: +c.lat.toFixed(4), zoom: +mine.getZoom().toFixed(2) }));
  });
  map.on('load', () => {
    const line = { 'line-cap': 'round', 'line-join': 'round' } as const;
    mine.addSource('ride', { type: 'geojson', data: rideLine() });
    mine.addLayer({ id: 'ride-edge', type: 'line', source: 'ride', layout: line, paint: { 'line-color': '#ffffff', 'line-width': 9 } }, 'road-names');
    mine.addLayer({ id: 'ride', type: 'line', source: 'ride', layout: line, paint: { 'line-color': '#e10f21', 'line-width': 5.5 } }, 'road-names');
    if (edit) fit();
  });
  // One message is enough, and none once some of the map is there.
  let quiet = false;
  map.on('data', (e) => {
    if (e.dataType === 'source' && e.sourceId === 'map' && e.tile) quiet = true;
  });
  map.on('error', (e) => {
    console.warn(e.error);
    if (quiet) return;
    quiet = true;
    say("The map can't load. Check your internet connection.", true);
  });
  map.on('click', (e) => void tapped({ lng: e.lngLat.lng, lat: e.lngLat.lat }, e.point));
}

function fit() {
  if (!plan || !map) return;
  const at = plan.line.filter((_, i) => i % 50 === 0).map((p) => plan!.frame.toLngLat(p.x, p.z));
  const lng = at.map((p) => p.lng);
  const lat = at.map((p) => p.lat);
  map.fitBounds([Math.min(...lng), Math.min(...lat), Math.max(...lng), Math.max(...lat)], { padding: 60, duration: 600, maxZoom: 15 });
}

const rideLine = () => ({
  type: 'Feature' as const,
  properties: {},
  geometry: { type: 'LineString' as const, coordinates: plan ? plan.line.slice(0, plan.length + 1).filter((_, i, all) => i % 4 === 0 || i === all.length - 1).map((p) => plan!.frame.toLngLat(p.x, p.z)).map((p) => [p.lng, p.lat]) : [] },
});

// ---------- Drawing ----------

function remember() {
  undo.push([...stops]);
  if (undo.length > 60) undo.shift();
}

async function tapped(at: LngLat, px: { x: number; y: number }) {
  if (!map || $('mk-draw').classList.contains('hidden')) return;
  if (map.getZoom() < 11.5) {
    // Too far out to tell roads apart: go closer first.
    map.easeTo({ center: [at.lng, at.lat], zoom: 14 });
    return;
  }
  if (stops.length >= MOST_STOPS) return say(`A ride can have ${MOST_STOPS} points. Move one instead.`, true);
  const now = turn;
  const between = onRide(px);
  say('Finding the road');
  try {
    const road = await planner.snap(at);
    if (now !== turn) return;
    if (!road) return say('No road there. Tap closer to one.', true);
    remember();
    if (between) stops.splice(between, 0, road);
    else stops.push(road);
    void changed();
  } catch (err) {
    console.error(err);
    if (now === turn) say("The roads here can't load. Check your internet connection and tap again.", true);
  }
}

/** A tap on the ride itself adds a point in the middle of it: which place in the list, or 0. */
function onRide(px: { x: number; y: number }) {
  if (!plan || !map || stops.length < 2) return 0;
  const near = (p: { x: number; y: number }, reach: number) => Math.hypot(p.x - px.x, p.y - px.y) < reach;
  const at = (p: LngLat) => map!.project([p.lng, p.lat]);
  let hit = -1;
  for (let i = 0; i < plan.length && hit < 0; i += 5) if (near(at(plan.frame.toLngLat(plan.line[i]!.x, plan.line[i]!.z)), 11)) hit = i;
  if (hit < 0) return 0;
  // How far along each point lies tells which two the tap falls between.
  let from = 0;
  for (let k = 1; k < stops.length; k++) {
    const g = at(stops[k]!);
    let best = Infinity;
    let along = from;
    for (let i = from; i < plan.line.length; i += 5) {
      const q = at(plan.frame.toLngLat(plan.line[i]!.x, plan.line[i]!.z));
      const d = Math.hypot(q.x - g.x, q.y - g.y);
      if (d < best) {
        best = d;
        along = i;
      }
    }
    if (hit <= along) return k;
    from = along;
  }
  return 0;
}

function pins() {
  markers.forEach((m) => m.remove());
  markers = !map
    ? []
    : stops.map((p, i) => {
        const el = document.createElement('button');
        el.className = `mk-pin${i ? '' : ' first'}`;
        el.textContent = String(i + 1);
        el.setAttribute('aria-label', `Point ${i + 1}: drag to move, press to remove`);
        const m = new Marker({ element: el, draggable: true }).setLngLat([p.lng, p.lat]).addTo(map!);
        let moved = false;
        m.on('dragstart', () => (moved = true));
        m.on('dragend', async () => {
          setTimeout(() => (moved = false), 0);
          const to = m.getLngLat();
          const now = turn;
          const road = await planner.snap({ lng: to.lng, lat: to.lat }).catch(() => null);
          if (now !== turn) return;
          if (!road) {
            m.setLngLat([p.lng, p.lat]);
            return say('No road there. Drop the point closer to one.', true);
          }
          remember();
          stops[i] = road;
          void changed();
        });
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          if (moved) return;
          remember();
          stops.splice(i, 1);
          void changed();
        });
        return m;
      });
}

/** The points changed: follow the roads again and say how the ride looks. */
async function changed() {
  const now = ++turn;
  ready = null;
  trouble?.remove();
  flag?.remove();
  trouble = flag = null;
  pins();
  if (stops.length < 2) {
    plan = null;
    draw();
    say(stops.length ? 'Now tap where the ride should go next.' : 'Find a place, then tap a road to set the start.');
    return;
  }
  draw();
  say('Following the roads');
  try {
    const next = await planner.plan(stops);
    if (now !== turn || !map) return;
    plan = next;
    draw();
    const end = next.frame.toLngLat(next.line[next.length]!.x, next.line[next.length]!.z);
    const el = document.createElement('div');
    el.className = 'mk-flag';
    el.textContent = 'FINISH';
    flag = new Marker({ element: el, anchor: 'bottom', offset: [0, -12] }).setLngLat([end.lng, end.lat]).addTo(map);
    const problem = next.problems[0];
    if (problem) {
      say(problem.text, true);
      if (problem.at) {
        const spot = document.createElement('div');
        spot.className = 'mk-trouble';
        trouble = new Marker({ element: spot }).setLngLat([problem.at.lng, problem.at.lat]).addTo(map);
      }
      return;
    }
    say('Measuring the hills');
    const done = await finishPlan(next);
    if (now !== turn) return;
    ready = done;
    draw();
    say('Ready to ride. Keep going, drag points to change it, or carry on.');
  } catch (err) {
    if (now !== turn) return;
    plan = null;
    draw();
    if (err instanceof NoRoadError) say(err.message, true);
    else {
      console.error(err);
      say("The roads here can't load. Check your internet connection and try again.", true);
    }
  }
}

function draw() {
  (map?.getSource('ride') as GeoJSONSource | undefined)?.setData(rideLine());
  const km = (plan?.length ?? 0) / 1000;
  $('mk-km').textContent = km.toFixed(1);
  $('mk-corners').textContent = plan ? String(plan.corners) : '0';
  $('mk-climb').textContent = ready ? `${Math.round(ready.climb)} m` : '-';
  $('mk-hard').textContent = plan && ready ? rating(plan.length, plan.corners, ready.climb) : '-';
  const bar = $('mk-bar');
  bar.style.width = `${Math.min(100, (km * 1000 * 100) / MAX_LENGTH)}%`;
  bar.classList.toggle('ok', km * 1000 >= MIN_LENGTH && km * 1000 <= MAX_LENGTH);
  $('mk-min').style.left = `${(MIN_LENGTH / MAX_LENGTH) * 100}%`;
  $<HTMLButtonElement>('mk-undo').disabled = !undo.length;
  $<HTMLButtonElement>('mk-clear').disabled = !stops.length;
  $<HTMLButtonElement>('mk-next').disabled = !ready;
}

// ---------- Finding a place ----------

interface Found {
  display_name: string;
  name: string;
  lon: string;
  lat: string;
  address?: Record<string, string>;
}
const SEARCH = 'https://nominatim.openstreetmap.org';

/** Only when the player asks: the free search service does not allow looking up every key press. */
async function search() {
  const field = $<HTMLInputElement>('mk-search');
  const text = field.value.trim();
  const list = $('mk-found');
  list.innerHTML = '';
  if (!text || !map) return;
  field.blur();
  const c = map.getCenter();
  const note = (t: string) => {
    list.innerHTML = '';
    const p = document.createElement('p');
    p.textContent = t;
    list.append(p);
  };
  note('Searching');
  try {
    const box = [c.lng - 0.6, c.lat + 0.6, c.lng + 0.6, c.lat - 0.6].map((v) => v.toFixed(3)).join(',');
    const res = await fetch(`${SEARCH}/search?format=jsonv2&limit=5&accept-language=en&viewbox=${box}&q=${encodeURIComponent(text)}`);
    if (!res.ok) throw new Error(`Search answered ${res.status}`);
    const found = (await res.json()) as Found[];
    if (!found.length) return note('Nothing found. Try the area and the city, such as "Indiranagar, Bengaluru".');
    list.innerHTML = '';
    for (const f of found) {
      const b = document.createElement('button');
      const title = document.createElement('b');
      title.textContent = f.name || f.display_name.split(',')[0]!;
      const rest = document.createElement('small');
      rest.textContent = f.display_name.split(',').slice(1, 4).join(',').trim();
      b.append(title, rest);
      b.addEventListener('click', () => {
        list.innerHTML = '';
        map?.flyTo({ center: [Number(f.lon), Number(f.lat)], zoom: 14.5, duration: 1400 });
      });
      list.append(b);
    }
  } catch (err) {
    console.error(err);
    note('Search is not available right now. You can still move the map by hand.');
  }
}

function nearMe() {
  if (!navigator.geolocation) return say("This browser can't tell where you are.", true);
  say('Finding where you are');
  navigator.geolocation.getCurrentPosition(
    (p) => {
      map?.flyTo({ center: [p.coords.longitude, p.coords.latitude], zoom: 15, duration: 1400 });
      say(stops.length ? 'Tap where the ride should go next.' : 'Tap a road to set the start.');
    },
    () => say('Your location is switched off for this page. Search for a place instead.', true),
    { timeout: 10000, maximumAge: 60000 },
  );
}

/** The area's name, such as "Indiranagar, Bengaluru", or nothing. */
async function placeName(p: LngLat) {
  try {
    const res = await fetch(`${SEARCH}/reverse?format=jsonv2&zoom=14&accept-language=en&lat=${p.lat.toFixed(4)}&lon=${p.lng.toFixed(4)}`, { signal: AbortSignal.timeout(4000) });
    const a = ((await res.json()) as Found).address ?? {};
    const area = a.suburb ?? a.neighbourhood ?? a.city_district ?? a.village ?? a.quarter;
    const city = a.city ?? a.town ?? a.county ?? a.state;
    return [...new Set([area, city].filter(Boolean))].join(', ');
  } catch {
    return '';
  }
}

// ---------- Look and name ----------

function step(name: 'draw' | 'dress') {
  show('mk-draw', name === 'draw');
  show('mk-dress', name === 'dress');
  if (name === 'draw') return;
  if (!nameTyped) $<HTMLInputElement>('mk-name').value = longestStreet() || 'My track';
  looks();
  fit();
}
function longestStreet() {
  if (!plan) return '';
  const sum = new Map<string, number>();
  plan.streets.forEach(([from, name], i) => sum.set(name, (sum.get(name) ?? 0) + (plan!.streets[i + 1]?.[0] ?? plan!.length) - from));
  return ([...sum].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '').slice(0, 28);
}
function looks() {
  const list = $('mk-looks');
  list.innerHTML = '';
  for (const l of LOOKS) {
    const b = document.createElement('button');
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(l.id === look));
    b.textContent = l.name;
    b.addEventListener('click', () => {
      look = l.id;
      looks();
    });
    list.append(b);
  }
  $('mk-look-about').textContent = LOOKS.find((l) => l.id === look)!.about;
}

async function build() {
  if (!plan || !ready) return;
  const [p, r] = [plan, ready];
  const button = $<HTMLButtonElement>('mk-build');
  button.disabled = true;
  button.textContent = 'BUILDING';
  try {
    const place = await placeName(p.frame.toLngLat(p.line[p.length >> 1]!.x, p.line[p.length >> 1]!.z));
    const round = (v: number) => Math.round(v * 1e6) / 1e6;
    const made: CustomTrack = {
      id: editing?.id ?? `my-${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`,
      name: $<HTMLInputElement>('mk-name').value.replace(/\s+/g, ' ').trim().slice(0, 28) || 'My track',
      place: place || editing?.place || '',
      look,
      origin: { lng: p.origin.lng, lat: p.origin.lat },
      stops: stops.map((q) => [round(q.lng), round(q.lat)]),
      road: r.road,
      heights: r.heights,
      widths: p.widths,
      posts: p.posts,
      streets: p.streets.map(([s, n]) => [s, n.slice(0, 40)]),
      corners: p.corners,
      made: editing?.made ?? Date.now(),
    };
    closeMap();
    host.finish(made);
  } finally {
    button.disabled = false;
    button.textContent = 'BUILD TRACK';
  }
}

let wired = false;
function setUp() {
  if (wired) return;
  wired = true;
  const on = (id: string, fn: () => void) => $(id).addEventListener('click', fn);
  $('mk-find').addEventListener('submit', (e) => {
    e.preventDefault();
    void search();
  });
  on('mk-near', nearMe);
  on('mk-undo', () => {
    const last = undo.pop();
    if (!last) return;
    stops = last;
    void changed();
  });
  on('mk-clear', () => {
    remember();
    stops = [];
    void changed();
  });
  on('mk-next', () => step('dress'));
  on('mk-back', () => step('draw'));
  on('mk-build', () => void build());
  on('mk-close', () => {
    closeMap();
    host.close();
  });
  $('mk-name').addEventListener('input', () => (nameTyped = true));
}
