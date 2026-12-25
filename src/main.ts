import { Audio } from './audio';
import { Input } from './input/input';
import { loadAssets } from './render/assets';
import { View, type GraphicsLevel } from './render/view';
import { BIKES, DIFFICULTY, MAX_LEVEL, NO_UPGRADES, RaceSim, TOP_SPEED, UPGRADE_ORDER, UPGRADES, seatColor, tunedBike, type Upgrades } from './sim/sim';
import { TRACKS, type Track, type TrackInfo, type TrackTheme } from './sim/track';
import { type CustomTrack, customTrack, readCustom } from './sim/custom';
import { facts } from './create/rating';
import { type PhotoFronts, photoFronts, photosOn } from './maps/photos';
import { surroundingsOf } from './maps/surroundings';
import { setSurroundings } from './render/street';
import { RaceLink } from './net/race';
import { cleanCode, cleanName, makeCode, Room, validCode, type RaceStart } from './net/room';
import type { BikeKind, Difficulty, SimEvent } from './sim/types';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const input = new Input();
if (input.isTouch) document.body.classList.add('touch');
const mobile = input.isTouch || Math.min(screen.width, screen.height) < 600;

const load = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // Storage can be blocked in embedded pages.
  }
};
const save = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Not saved; it still applies to this visit.
  }
};
/** Tracks the player made, after the built-in ones. */
interface Course extends TrackInfo {
  custom?: CustomTrack;
}
const MINE = 'racex-mine';
const MOST_MINE = 40;
let mine: CustomTrack[] = [];
try {
  const saved = JSON.parse(load(MINE) ?? '[]') as unknown;
  if (Array.isArray(saved)) mine = saved.map(readCustom).filter((t) => t !== null);
} catch {
  // Unreadable save: only the built-in tracks.
}
const courseOf = (custom: CustomTrack): Course => {
  const f = facts(custom);
  return { id: custom.id, name: custom.name, blurb: [custom.place, f.hard].filter(Boolean).join(' · '), build: () => customTrack(custom), custom };
};
let courses: Course[] = [...TRACKS, ...mine.map(courseOf)];
/** The built-in track whose music and prize level suit a made one. */
const STAND_IN: Record<TrackTheme, string> = { coast: 'coast', forest: 'forest', canyon: 'canyon', alpine: 'alpine', city: 'city', street: 'city' };
const songFor = (c: Course) => (c.custom ? STAND_IN[c.custom.look] : c.id);
const builtTracks = new Map<string, Track>();
const trackFor = (i: number) => {
  const info = courses[i]!;
  let t = builtTracks.get(info.id);
  if (!t) builtTracks.set(info.id, (t = info.build()));
  return t;
};
const wantedId = new URLSearchParams(location.search).get('track') ?? load('racex-track');
/** A made track chosen last time. It needs the map, so a built-in one stands in until it is ready. */
const wantedMade = courses.find((c) => c.custom && c.id === wantedId);
let trackIdx = Math.max(0, TRACKS.findIndex((t) => t.id === (wantedMade ? songFor(wantedMade) : wantedId)));
let track = trackFor(trackIdx);
/** Prize money per finishing place. Harder tracks pay more. */
const PRIZES = [1500, 1000, 700, 400, 250, 100];
const PAY: Record<string, number> = { coast: 1, forest: 1.1, canyon: 1.3, alpine: 1.5, city: 1.4 };
const payFor = (c: Course) => (c.custom ? facts(c.custom).pay : (PAY[c.id] ?? 1));
let cash = Math.max(0, Number(load('racex-cash')) || 0);
const DIFF_ORDER: Difficulty[] = ['easy', 'normal', 'hard'];
let difficulty: Difficulty = (DIFF_ORDER as string[]).includes(load('racex-diff') ?? '') ? (load('racex-diff') as Difficulty) : 'normal';
/** Money taken when the police catch you. */
let lastFine = 0;
/** Parts bought for each bike. */
const garage: Record<BikeKind, Upgrades> = { super: { ...NO_UPGRADES }, naked: { ...NO_UPGRADES }, tourer: { ...NO_UPGRADES } };
try {
  const saved = JSON.parse(load('racex-upgrades') ?? '{}') as Partial<Record<BikeKind, Partial<Upgrades>>>;
  for (const kind of Object.keys(garage) as BikeKind[])
    for (const k of UPGRADE_ORDER) garage[kind][k] = Math.max(0, Math.min(MAX_LEVEL, Math.floor(Number(saved[kind]?.[k]) || 0)));
} catch {
  // Unreadable save: start with stock bikes.
}
let seed = 7;
const BIKE_ORDER: BikeKind[] = ['super', 'naked', 'tourer'];
let bikeChoice: BikeKind = 'super';
try {
  const saved = localStorage.getItem('racex-bike') as BikeKind | null;
  if (saved && saved in BIKES) bikeChoice = saved;
} catch {
  // Storage can be blocked in embedded pages; the default bike is fine.
}
let sim = new RaceSim(track, seed, bikeChoice, garage[bikeChoice], difficulty);
const audio = new Audio();

type Mode = 'loading' | 'menu' | 'create' | 'flight' | 'lobby' | 'shop' | 'settings' | 'racing' | 'paused' | 'finishing' | 'finished';
let mode: Mode = 'loading';
const STEP = 1 / 60;
let acc = 0;
let last = performance.now();
let finishDelay = 0;
let lastCount = 4;
let view: View;
/** The online room you are in, and the race being ridden there. */
let room: Room | null = null;
let link: RaceLink | null = null;

// ---------- HUD ----------
const hud = {
  pos: $('pos'),
  posOf: $('pos-of'),
  speed: $('speed'),
  stamina: $('stamina'),
  damage: $('damage'),
  weapon: $('weapon'),
  countdown: $('countdown'),
  toast: $('toast'),
  toastText: $('toast').querySelector('span')!,
  track: $('progress-track'),
  plates: $('plates'),
  speedArc: $('speed-arc') as unknown as SVGPathElement,
  nitroArc: $('nitro-arc') as unknown as SVGPathElement,
};
const speedLen = hud.speedArc.getTotalLength();
const nitroLen = hud.nitroArc.getTotalLength();
const hex = (c: number) => '#' + c.toString(16).padStart(6, '0');

let dots: HTMLElement[] = [];
let plates: { el: HTMLElement; bar: HTMLElement; tag: HTMLElement }[] = [];
function buildHud() {
  hud.track.innerHTML = '';
  dots = sim.riders.map((r) => {
    const d = document.createElement('div');
    d.className = 'dot' + (r.isPlayer ? ' me' : r.isCop ? ' cop' : r.human ? ' friend' : '');
    d.style.background = hex(r.color);
    hud.track.appendChild(d);
    return d;
  });
  hud.plates.innerHTML = '';
  plates = sim.riders.map((r) => {
    const el = document.createElement('div');
    el.className = 'plate hidden';
    const name = document.createElement('span');
    name.textContent = r.name.toUpperCase();
    const tag = document.createElement('em');
    const bar = document.createElement('div');
    bar.className = 'bar';
    const fill = document.createElement('i');
    fill.style.background = hex(r.color);
    bar.appendChild(fill);
    el.append(name, tag, bar);
    hud.plates.appendChild(el);
    return { el, bar: fill, tag };
  });
}
buildHud();

let toastTimer = 0;
function toast(text: string, color = '#f2f3f4') {
  hud.toastText.textContent = text;
  hud.toast.style.setProperty('--tone', color);
  hud.toast.classList.add('show');
  toastTimer = 1.5;
}

function ordinal(n: number) {
  return n + (['TH', 'ST', 'ND', 'RD'][n % 10 > 3 || Math.floor(n / 10) === 1 ? 0 : n % 10] ?? 'TH');
}

function updateHud(dt: number) {
  const p = sim.player;
  const standings = sim.standings();
  hud.pos.textContent = String(standings.indexOf(p) + 1);
  hud.posOf.textContent = String(standings.length);
  hud.speed.textContent = String(Math.round(p.speed * 3.6));
  hud.speedArc.style.strokeDasharray = `${Math.min(1, p.speed / (TOP_SPEED + 14)) * speedLen} 1000`;
  hud.nitroArc.style.strokeDasharray = `${p.nitro * nitroLen} 1000`;
  const burning = p.nitroOn && p.state === 'riding';
  if (burning !== document.body.classList.contains('nitro-on')) {
    document.body.classList.toggle('nitro-on', burning);
    if (burning) audio.nitro();
    else audio.nitroEnd();
  }
  hud.stamina.style.width = `${Math.max(0, p.stamina)}%`;
  hud.damage.style.width = `${100 - p.damage}%`;
  hud.weapon.textContent = p.weapon === 'none' ? '' : `ARMED: ${p.weapon.toUpperCase()}`;
  sim.riders.forEach((r, i) => {
    dots[i]!.style.left = `${Math.max(0, Math.min(1, r.s / track.finishLine)) * 100}%`;
  });
  // The police: a flashing dot on the progress bar and a siren that grows as they close in.
  const chasing = sim.copPhase === 'chasing';
  const cop = sim.cop;
  dots[cop.id]!.style.display = chasing ? '' : 'none';
  audio.siren(chasing && mode === 'racing' ? Math.max(0.15, 1 - Math.abs(cop.s - p.s) / 220) : 0);
  document.body.classList.toggle('cop-chase', chasing && sim.quarry === p);

  // Name plates: only the two nearest rivals, skip any that would overlap. Friends show from further off.
  const range = (r: { human: boolean }) => (r.human ? 160 : 45);
  const cand = sim.riders
    .map((r, i) => ({ r, i, sp: !r.isPlayer && r.state === 'riding' && Math.abs(r.s - p.s) < range(r) ? view.screenPos(i) : null }))
    .filter((c) => c.sp && c.sp.dist <= range(c.r))
    .sort((a, b) => a.sp!.dist - b.sp!.dist);
  const shown: { x: number; y: number }[] = [];
  const visible = new Set<number>();
  for (const c of cand) {
    if (shown.length >= 2) break;
    if (shown.some((q) => Math.abs(q.x - c.sp!.x) < 110 && Math.abs(q.y - c.sp!.y) < 40)) continue;
    shown.push({ x: c.sp!.x, y: c.sp!.y });
    visible.add(c.i);
    const pl = plates[c.i]!;
    pl.el.classList.remove('hidden');
    pl.el.style.left = `${c.sp!.x}px`;
    pl.el.style.top = `${c.sp!.y}px`;
    pl.el.style.opacity = String(Math.min(1, (range(c.r) - c.sp!.dist) / 15));
    pl.bar.style.width = `${Math.max(0, c.r.stamina)}%`;
    pl.tag.textContent = c.r.weapon !== 'none' ? c.r.weapon.toUpperCase() : '';
  }
  plates.forEach((pl, i) => { if (!visible.has(i)) pl.el.classList.add('hidden'); });

  // Countdown
  const cd = sim.countdown;
  if (link?.held) hud.countdown.textContent = '';
  else if (cd > 0) {
    const n = Math.ceil(cd);
    if (n !== lastCount) {
      hud.countdown.textContent = String(n);
      hud.countdown.classList.remove('go', 'pop');
      void hud.countdown.offsetWidth;
      hud.countdown.classList.add('pop');
      audio.beep(false);
      lastCount = n;
    }
  } else if (sim.time < 0.9) {
    if (lastCount !== 0) {
      audio.beep(true);
      lastCount = 0;
      hud.countdown.textContent = 'GO';
      hud.countdown.classList.remove('pop');
      void hud.countdown.offsetWidth;
      hud.countdown.classList.add('go', 'pop');
    }
  } else hud.countdown.textContent = '';

  if (toastTimer > 0) {
    toastTimer -= dt;
    if (toastTimer <= 0) hud.toast.classList.remove('show');
  }
}

function handleEvent(e: SimEvent) {
  const p = sim.player;
  switch (e.type) {
    case 'swing':
      if (e.attacker === p.id) audio.swing();
      break;
    case 'hit': {
      const involved = e.attacker === p.id || e.target === p.id;
      if (involved) {
        audio.hit(e.kind === 'kick' || e.weapon !== 'none');
        view.addShake(e.target === p.id ? 0.5 : 0.25);
        if (e.target === p.id) navigator.vibrate?.(30);
      }
      break;
    }
    case 'crash':
      if (e.rider === p.id) {
        audio.crash();
        view.addShake(1.2);
        navigator.vibrate?.([60, 40, 80]);
        toast(e.cause === 'knockdown' ? 'KNOCKED OFF' : 'CRASHED');
      } else if (Math.abs(sim.riders[e.rider]!.s - p.s) < 30) {
        audio.crash();
        if (e.cause === 'knockdown') toast(`${sim.riders[e.rider]!.name.toUpperCase()} IS DOWN`);
      }
      break;
    case 'weapon':
      if (e.rider === p.id) toast(`YOU TOOK THE ${e.weapon.toUpperCase()}`);
      break;
    case 'finish':
      if (e.rider === p.id) {
        toast(e.place <= 3 ? `${ordinal(e.place)} PLACE` : `FINISHED ${ordinal(e.place)}`);
        view.celebrate();
        finishDelay = 4;
        setMode('finishing');
      }
      break;
    case 'cop':
      if (e.rider !== p.id) {
        const name = sim.riders[e.rider]!.name.toUpperCase();
        if (e.phase !== 'lost') toast(e.phase === 'chase' ? `POLICE ARE AFTER ${name}` : `${name} GOT BUSTED`, '#4d8bff');
      } else if (e.phase === 'chase') toast('POLICE: OUTRUN THEM', '#4d8bff');
      else if (e.phase === 'lost') toast('YOU LOST THE POLICE');
      else {
        lastFine = Math.min(cash, Math.max(300, Math.round(cash * 0.1)));
        cash -= lastFine;
        save('racex-cash', String(cash));
        showCash();
        audio.crash();
        toast('BUSTED', '#4d8bff');
        finishDelay = 2.5;
        setMode('finishing');
      }
      break;
    case 'wrecked':
      if (e.rider === p.id) {
        toast('BIKE WRECKED');
        finishDelay = 2.5;
        setMode('finishing');
      }
      break;
  }
}

// ---------- Screens ----------
function show(id: string, on: boolean) {
  $(id).classList.toggle('hidden', !on);
}

/** Where the settings screen returns to. */
let settingsFrom: Mode = 'menu';
function setMode(m: Mode) {
  mode = m;
  // A focused button must not also react to the keys that drive the next screen.
  (document.activeElement as HTMLElement | null)?.blur();
  $('loading').classList.toggle('gone', m !== 'loading');
  show('start', m === 'menu');
  show('create', m === 'create');
  show('flight', m === 'flight');
  show('lobby', m === 'lobby');
  show('shop', m === 'shop');
  show('settings', m === 'settings');
  show('pause', m === 'paused');
  show('finish', m === 'finished');
  show('hud', m === 'racing' || m === 'paused' || m === 'finishing');
  show('touch', input.isTouch && m === 'racing');
  if (m === 'paused') showPause();
  if (view) view.cameraMode = m === 'flight' ? 'flight' : m === 'menu' || m === 'lobby' || m === 'shop' || m === 'create' || (m === 'settings' && settingsFrom === 'menu') ? 'attract' : m === 'finishing' || m === 'finished' ? 'finish' : 'chase';
  if (m !== 'racing' && m !== 'finishing') audio.engine(0, 0, false, false);
  const riding = m === 'racing' || m === 'finishing';
  audio.setMusic(songFor(courses[trackIdx]!), riding || m === 'paused' || (m === 'settings' && settingsFrom === 'paused'), riding ? 0.7 : m === 'menu' || m === 'flight' || m === 'lobby' || m === 'shop' ? 1 : 0.5);
  if (m !== 'racing') audio.siren(0);
  if (m !== 'racing' && m !== 'finishing') document.body.classList.remove('cop-chase');
}

function showResults() {
  const p = sim.player;
  link?.rank();
  const busted = sim.busted && sim.quarry === p;
  const wrecked = p.state === 'wrecked';
  $('finish-kicker').textContent = wrecked ? 'RACE OVER' : p.place <= 3 ? 'QUALIFIED' : 'RACE COMPLETE';
  $('finish-title').textContent = busted ? 'BUSTED' : wrecked ? 'WRECKED' : `${ordinal(p.place)} PLACE`;
  const prize = wrecked || !p.place ? 0 : Math.round((PRIZES[p.place - 1] ?? 0) * payFor(courses[trackIdx]!) * DIFFICULTY[difficulty].prize);
  cash += prize;
  save('racex-cash', String(cash));
  showCash();
  $('finish-sub').textContent = busted
    ? `The police caught you. Fined ${money(lastFine)}.`
    : wrecked
    ? 'Your bike is too damaged to go on. No prize money.'
    : p.place <= 3
      ? 'Podium finish. Spend it in the bike shop.'
      : 'Finish higher for a bigger prize.';
  $('prize-won').textContent = prize ? `+${money(prize)}` : '$0';
  $('prize-won').classList.toggle('none', !prize);
  $('prize-bank').textContent = money(cash);
  for (const id of ['again-btn', 'shop-btn2', 'garage-btn']) show(id, !link);
  show('room-btn', !!link);
  listResults();
  setMode('finished');
}

/** The finishing order. Online it fills in as the others arrive. */
function listResults() {
  const list = $('results');
  list.innerHTML = '';
  sim.standings().forEach((r, i) => {
    const li = document.createElement('li');
    if (r.isPlayer) li.className = 'me';
    const pos = document.createElement('span');
    pos.className = 'p';
    pos.textContent = String(i + 1);
    const sw = document.createElement('span');
    sw.className = 'sw';
    sw.style.background = hex(r.color);
    const name = document.createElement('span');
    name.textContent = r.name;
    const bk = document.createElement('small');
    bk.textContent = ` ${r.bike.label}`;
    name.appendChild(bk);
    const t = document.createElement('span');
    t.className = 't';
    t.textContent = r.place ? formatTime(r.finishTime) : r.state === 'wrecked' ? 'wrecked' : `${Math.round(track.finishLine - r.s)} m to go`;
    li.append(pos, sw, name, t);
    list.appendChild(li);
  });
}

function money(n: number) {
  return '$' + Math.round(n).toLocaleString('en-US');
}
function showCash() {
  $('cash').textContent = money(cash);
}

function formatTime(t: number) {
  const m = Math.floor(t / 60);
  const s = (t % 60).toFixed(2).padStart(5, '0');
  return `${m}:${s}`;
}

async function enterFullscreenLandscape() {
  if (!input.isTouch) return;
  try {
    await document.documentElement.requestFullscreen?.({ navigationUI: 'hide' });
    const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    await o.lock?.('landscape');
  } catch {
    // iPhone Safari and embedded pages cannot lock orientation; the rotate screen covers it.
  }
}

function newRace() {
  seed += 1;
  setRace(new RaceSim(track, seed, bikeChoice, garage[bikeChoice], difficulty));
}

/** Put a fresh race on screen. */
function setRace(next: RaceSim) {
  sim = next;
  lastFine = 0;
  view.reset(sim);
  buildHud();
  finishDelay = 0;
  lastCount = 4;
  acc = 0;
  hud.toast.classList.remove('show');
  hud.countdown.textContent = '';
  input.recalibrateTilt();
}

/** Sound, tilt and full screen: browsers only allow these from a tap or key press. */
async function readyControls() {
  audio.start();
  const pads = $<HTMLInputElement>('opt-pads').checked;
  if (input.isTouch) {
    if (!pads) await input.enableTilt();
    applySteerMode(pads || input.steerMode === 'pads');
  }
  void enterFullscreenLandscape();
}

let started = false;
async function startGame() {
  if (mode !== 'menu') return;
  const waiting = raising;
  await readyControls();
  // A made track may still be going up: ride it as soon as it stands.
  if (waiting && courses[trackIdx] === waiting.course) {
    show('building', true);
    await waiting.done.catch(() => false);
    show('building', false);
  }
  await view.busy;
  if (mode !== 'menu') return;
  if (started || sim.player.bike.kind !== bikeChoice) newRace();
  started = true;
  settleTilt();
  setMode('racing');
}

function settleTilt() {
  setTimeout(() => input.recalibrateTilt(), 400);
  // Some browsers and embedded pages never deliver motion data: fall back to pads.
  if (input.isTouch && input.steerMode === 'tilt') {
    setTimeout(() => {
      if (!input.tiltAvailable) {
        applySteerMode(true);
        toast('TILT UNAVAILABLE · USING PADS');
      }
    }, 1500);
  }
}

function applySteerMode(pads: boolean) {
  input.steerMode = pads ? 'pads' : 'tilt';
  show('steer-pads', pads);
  $<HTMLInputElement>('opt-pads').checked = pads;
  $<HTMLInputElement>('opt-pads2').checked = pads;
}

function raceAgain() {
  newRace();
  setMode('racing');
}

// ---------- Bike shop ----------
function saveGarage() {
  save('racex-upgrades', JSON.stringify(garage));
}
function renderShop() {
  const up = garage[bikeChoice];
  $('shop-bike').textContent = BIKES[bikeChoice].label.toUpperCase();
  $('shop-cash').textContent = money(cash);
  const list = $('shop-list');
  list.innerHTML = '';
  for (const k of UPGRADE_ORDER) {
    const info = UPGRADES[k];
    const level = up[k];
    const row = document.createElement('div');
    row.className = 'part';
    const text = document.createElement('div');
    const name = document.createElement('b');
    name.textContent = info.label;
    const eff = document.createElement('small');
    eff.textContent = info.effect;
    const pips = document.createElement('span');
    pips.className = 'pips';
    for (let i = 0; i < MAX_LEVEL; i++) {
      const pip = document.createElement('i');
      if (i < level) pip.className = 'on';
      pips.appendChild(pip);
    }
    text.append(name, pips, eff);
    const buy = document.createElement('button');
    buy.className = 'buy';
    if (level >= MAX_LEVEL) {
      buy.textContent = 'MAXED';
      buy.disabled = true;
    } else {
      const price = info.costs[level]!;
      buy.textContent = money(price);
      buy.disabled = cash < price;
      buy.title = cash < price ? 'Not enough money yet' : `Fit level ${level + 1}`;
      buy.addEventListener('click', () => {
        if (cash < price || garage[bikeChoice][k] !== level) return;
        cash -= price;
        garage[bikeChoice][k] = level + 1;
        save('racex-cash', String(cash));
        saveGarage();
        showCash();
        fillStats(cards[BIKE_ORDER.indexOf(bikeChoice)]!, bikeChoice);
        renderShop();
        audio.start();
        audio.buy();
      });
    }
    row.append(text, buy);
    list.appendChild(row);
  }
}
function openShop() {
  if (mode === 'finished') newRace();
  renderShop();
  setMode('shop');
}
function closeShop() {
  // Rebuild the grid so the next race uses the new parts.
  newRace();
  setMode('menu');
}
$('shop-btn').addEventListener('click', openShop);
$('shop-btn2').addEventListener('click', openShop);
$('shop-done').addEventListener('click', closeShop);

// ---------- Track picker ----------
let deleteAsked = 0;
function showTrack() {
  const info = courses[trackIdx]!;
  $('trk-name').textContent = info.name.toUpperCase();
  $('trk-name').classList.toggle('long', info.name.length > 18);
  const km = (info.custom ? facts(info.custom).metres : track.finishLine) / 1000;
  $('trk-info').textContent = `${km.toFixed(1)} km · ${info.blurb}`;
  show('trk-edit', !!info.custom);
  show('trk-delete', !!info.custom);
  deleteAsked = 0;
  $('trk-delete').textContent = 'DELETE';
  $('trk-delete').classList.remove('sure');
}
function chooseTrack(step: number) {
  showTrackAt((trackIdx + step + courses.length) % courses.length);
  save('racex-track', courses[trackIdx]!.id);
}
function showTrackAt(i: number) {
  trackIdx = i;
  const course = courses[i]!;
  audio.setMusic(songFor(course), false);
  if (course.custom && !builtTracks.has(course.id)) {
    showTrack();
    $('trk-info').textContent += ' · Building';
    void raise(course);
    return;
  }
  track = trackFor(i);
  showTrack();
  // Every built-in track was built while the game loaded, so this is instant.
  if ((mode === 'menu' || mode === 'lobby') && view) newRace();
}

/** The made track whose scenery is in memory. One at a time: phones have little to spare. */
let raised: { id: string; track: Track } | null = null;
let raising: { course: Course; done: Promise<boolean> } | null = null;
/** Photos of the real building fronts, or null to draw them all: a slow or missing photo service must not stop a race. */
async function streetPhotos(course: Course, next: Track, map: Awaited<ReturnType<typeof surroundingsOf>>): Promise<PhotoFronts | null> {
  if (!photosOn()) return null;
  let over = false;
  const say = (share: number) => {
    const text = `Street photos ${Math.round(share * 100)}%`;
    if (over || courses[trackIdx] !== course) return;
    $('trk-info').textContent = text;
    $('building-step').textContent = text;
  };
  say(0);
  try {
    return await Promise.race([
      photoFronts(course.custom!, next, map, { small: mobile, say }),
      new Promise<never>((_, no) => setTimeout(() => no(new Error('The street photos took too long')), 45000)),
    ]);
  } catch (err) {
    console.error(err);
    toast('NO STREET PHOTOS: FRONTS ARE DRAWN');
    return null;
  } finally {
    over = true;
    $('building-step').textContent = '';
  }
}
/** Build a made track and put it on screen, if it is still the chosen one by then. */
function raise(course: Course) {
  if (raising?.course === course) return raising.done;
  const work = async () => {
    const next = course.build();
    if (course.custom!.look === 'street') {
      try {
        const map = await Promise.race([surroundingsOf(course.custom!, next), new Promise<never>((_, no) => setTimeout(() => no(new Error('The map took too long')), 15000))]);
        if (courses[trackIdx] !== course) return false;
        map.photos = await streetPhotos(course, next, map);
        setSurroundings(next, map);
      } catch (err) {
        console.error(err);
        toast('NO MAP: BUILDINGS LEFT OUT');
      }
    }
    // Quick taps through the list must not build every track on the way.
    await new Promise((r) => setTimeout(r, 250));
    if (courses[trackIdx] !== course) return false;
    await nextFrame();
    await nextFrame();
    await view.prepare(next);
    if (courses[trackIdx] !== course) {
      view.forget(next);
      return false;
    }
    const old = raised;
    raised = { id: course.id, track: next };
    builtTracks.set(course.id, next);
    track = next;
    showTrack();
    newRace();
    if (old) {
      builtTracks.delete(old.id);
      if (old.id === course.id) builtTracks.set(course.id, next);
      view.forget(old.track);
    }
    return true;
  };
  const job = { course, done: work().finally(() => raising === job && (raising = null)) };
  raising = job;
  return job.done;
}

// ---------- Tracks of your own ----------
function keepMine() {
  try {
    localStorage.setItem(MINE, JSON.stringify(mine));
    return true;
  } catch {
    return false;
  }
}
async function openCreator(edit: CustomTrack | null = null) {
  if (mode !== 'menu') return;
  if (!edit && mine.length >= MOST_MINE) return toast(`YOU HAVE ${MOST_MINE} TRACKS: DELETE ONE FIRST`);
  const button = $('create-btn');
  button.textContent = 'OPENING THE MAP';
  try {
    const creator = await import('./create/creator');
    if (mode !== 'menu') return;
    setMode('create');
    creator.openCreator({ load, save, close: () => setMode('menu'), finish: (made) => void finishTrack(made) }, edit);
  } catch (err) {
    console.error(err);
    if ((mode as Mode) === 'create') setMode('menu');
    toast("THE MAP CAN'T OPEN HERE");
  } finally {
    button.textContent = 'CREATE A TRACK';
  }
}
/** A finished track: keep it, build it and fly over it. */
async function finishTrack(made: CustomTrack) {
  const at = mine.findIndex((t) => t.id === made.id);
  if (at >= 0) mine[at] = made;
  else mine.push(made);
  const kept = keepMine();
  courses = [...TRACKS, ...mine.map(courseOf)];
  trackIdx = courses.findIndex((c) => c.id === made.id);
  save('racex-track', made.id);
  builtTracks.delete(made.id);
  show('building', true);
  const course = courses[trackIdx]!;
  let up = false;
  try {
    up = await raise(course);
  } catch (err) {
    console.error(err);
  }
  show('building', false);
  if (!up) {
    showTrackAt(0);
    setMode('menu');
    return toast("THAT TRACK COULDN'T BE BUILT");
  }
  const f = facts(made);
  $('flight-name').textContent = made.name;
  $('flight-info').textContent = [made.place, `${(f.metres / 1000).toFixed(1)} km`, `${made.corners} bends`, `${Math.round(f.climb)} m climb`, f.hard, '© OpenStreetMap contributors', made.look === 'street' && photosOn() ? 'Street photos: Mapillary contributors, CC BY-SA 4.0' : ''].filter(Boolean).join(' · ');
  setMode('flight');
  view.fly();
  if (!kept) toast("STORAGE IS FULL: THIS TRACK WON'T BE KEPT");
}
$('create-btn').addEventListener('click', () => void openCreator());
$('trk-edit').addEventListener('click', () => void openCreator(courses[trackIdx]!.custom ?? null));
$('trk-delete').addEventListener('click', () => {
  const course = courses[trackIdx]!;
  if (!course.custom) return;
  if (performance.now() - deleteAsked > 4000) {
    deleteAsked = performance.now();
    $('trk-delete').textContent = 'TAP AGAIN TO DELETE';
    $('trk-delete').classList.add('sure');
    return;
  }
  mine = mine.filter((t) => t !== course.custom);
  keepMine();
  courses = courses.filter((c) => c !== course);
  showTrackAt(Math.min(trackIdx, courses.length - 1));
  save('racex-track', courses[trackIdx]!.id);
  if (raised?.id === course.id && raised.track !== track) {
    view.forget(raised.track);
    builtTracks.delete(raised.id);
    raised = null;
  }
});
$('flight-menu').addEventListener('click', () => setMode('menu'));
$('flight-ride').addEventListener('click', () => {
  setMode('menu');
  void startGame();
});

function showDifficulty() {
  document.querySelectorAll<HTMLButtonElement>('#diff button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.diff === difficulty)));
  $('diff-blurb').textContent = DIFFICULTY[difficulty].blurb;
}
document.querySelectorAll<HTMLButtonElement>('#diff button').forEach((b) =>
  b.addEventListener('click', () => {
    difficulty = b.dataset.diff as Difficulty;
    save('racex-diff', difficulty);
    showDifficulty();
    if (mode === 'menu' && view) newRace();
  }),
);
showDifficulty();
$('trk-prev').addEventListener('click', () => chooseTrack(-1));
$('trk-next').addEventListener('click', () => chooseTrack(1));
showTrack();
showCash();

// ---------- Bike picker ----------
const BLURBS: Record<BikeKind, string> = {
  super: 'Fastest flat out. Takes longest to stop.',
  naked: 'Explodes off the line and darts through traffic. Lower top speed.',
  tourer: 'Slow to pick up, but heavy, hard to shove and built to survive crashes.',
};
const ref = { top: 80, accel: 1.5, steer: 1.35, armour: 0.5, mass: 1.7 };
function statsOf(kind: BikeKind): [string, number][] {
  const b = tunedBike(BIKES[kind], garage[kind]);
  return [
    ['Speed', (b.top - 50) / (ref.top - 50)],
    ['Accel', b.accel / ref.accel],
    ['Handling', b.steer / ref.steer],
    ['Toughness', (ref.armour / b.armour) * 0.6 + (b.mass / ref.mass) * 0.4],
  ];
}
const cards = BIKE_ORDER.map((kind) => {
  const b = BIKES[kind];
  const card = document.createElement('button');
  card.className = 'bike-card';
  card.setAttribute('role', 'radio');
  const h = document.createElement('h3');
  h.textContent = b.label.toUpperCase();
  const blurb = document.createElement('p');
  blurb.className = 'blurb';
  blurb.textContent = BLURBS[kind];
  card.append(h, blurb);
  fillStats(card, kind);
  card.addEventListener('click', () => chooseBike(kind));
  $('garage').appendChild(card);
  return card;
});
function fillStats(card: HTMLElement, kind: BikeKind) {
  card.querySelectorAll('.stat').forEach((el) => el.remove());
  for (const [name, v] of statsOf(kind)) {
    const row = document.createElement('div');
    row.className = 'stat';
    const label = document.createElement('span');
    label.textContent = name;
    const bar = document.createElement('div');
    bar.className = 'bar';
    const fill = document.createElement('i');
    fill.style.width = `${Math.round(Math.max(0.12, Math.min(1, v)) * 100)}%`;
    bar.appendChild(fill);
    row.append(label, bar);
    card.appendChild(row);
  }
  const lv = UPGRADE_ORDER.reduce((n, k) => n + garage[kind][k], 0);
  card.dataset.tuned = lv ? `+${lv}` : '';
}
function markChoice() {
  cards.forEach((c, i) => c.setAttribute('aria-checked', String(BIKE_ORDER[i] === bikeChoice)));
}
function chooseBike(kind: BikeKind) {
  if (kind === bikeChoice) return;
  bikeChoice = kind;
  markChoice();
  save('racex-bike', kind);
  // Swap the bike shown behind the menu straight away.
  if ((mode === 'menu' || mode === 'lobby') && view) newRace();
}
markChoice();

// Drag anywhere on the title screen (outside the cards) to turn the bike.
{
  const start = $('start');
  let dragX: number | null = null;
  start.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('button, label, input')) return;
    dragX = e.clientX;
  });
  addEventListener('pointermove', (e) => {
    if (dragX === null || mode !== 'menu') return;
    view?.turnShowroom(-(e.clientX - dragX) * 0.012);
    dragX = e.clientX;
  });
  addEventListener('pointerup', () => (dragX = null));
  addEventListener('pointercancel', () => (dragX = null));
}

$('start-btn').addEventListener('click', () => void startGame());
$('again-btn').addEventListener('click', raceAgain);
$('garage-btn').addEventListener('click', () => {
  newRace();
  setMode('menu');
});
$('resume-btn').addEventListener('click', () => setMode('racing'));
$('restart-btn').addEventListener('click', () => (link ? backToRoom() : raceAgain()));
$('pause-btn').addEventListener('click', () => setMode('paused'));
$('opt-pads2').addEventListener('change', async (e) => {
  const pads = (e.target as HTMLInputElement).checked;
  if (!pads && !input.tiltAvailable) await input.enableTilt();
  // Motion data arrives a moment after it is switched on.
  if (!pads && !input.tiltAvailable) await new Promise((r) => setTimeout(r, 400));
  applySteerMode(pads || !input.tiltAvailable);
  save('racex-pads', pads ? '1' : '0');
});
$('opt-pads').addEventListener('change', (e) => save('racex-pads', (e.target as HTMLInputElement).checked ? '1' : '0'));
if (load('racex-pads') === '1') applySteerMode(true);

// ---------- Settings ----------
{
  const slider = (id: string, key: string, initial: number, apply: () => void) => {
    const el = $<HTMLInputElement>(id);
    const stored = load(key);
    const v = stored === null ? NaN : Number(stored);
    el.value = String(Number.isFinite(v) ? v : initial);
    el.addEventListener('input', () => {
      save(key, el.value);
      apply();
    });
    return el;
  };
  const volumes = () => audio.setVolumes(Number(sound.value) / 100, Number(music.value) / 100);
  const sound = slider('opt-sound', 'racex-sound', 100, volumes);
  const music = slider('opt-music', 'racex-music', 60, volumes);
  volumes();
  const tilt = slider('opt-tilt', 'racex-tilt', 100, () => (input.tiltSensitivity = Number(tilt.value) / 100));
  input.tiltSensitivity = Number(tilt.value) / 100;
  const invert = $<HTMLInputElement>('opt-invert');
  invert.checked = input.tiltInvert = load('racex-invert') === '1';
  invert.addEventListener('change', () => {
    input.tiltInvert = invert.checked;
    save('racex-invert', invert.checked ? '1' : '0');
  });
}
const GFX_NOTES: Record<GraphicsLevel, string> = {
  auto: 'Adjusts detail to keep the game smooth.',
  high: 'Full detail, even if the frame rate drops.',
  low: 'Softer picture, fastest frame rate.',
};
const savedGfx = load('racex-gfx');
let graphics: GraphicsLevel = savedGfx === 'high' || savedGfx === 'low' ? savedGfx : 'auto';
function showGraphics() {
  document.querySelectorAll<HTMLButtonElement>('#gfx button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.gfx === graphics)));
  $('gfx-note').textContent = GFX_NOTES[graphics];
}
document.querySelectorAll<HTMLButtonElement>('#gfx button').forEach((b) =>
  b.addEventListener('click', () => {
    graphics = b.dataset.gfx as GraphicsLevel;
    save('racex-gfx', graphics);
    showGraphics();
    view.setGraphics(graphics);
  }),
);
showGraphics();
function openSettings() {
  settingsFrom = mode;
  setMode('settings');
}
$('settings-btn').addEventListener('click', openSettings);
$('settings-btn2').addEventListener('click', openSettings);
$('settings-done').addEventListener('click', () => setMode(settingsFrom));
$('quit-btn').addEventListener('click', () => {
  leaveRoom();
  newRace();
  setMode('menu');
});
// Browsers only allow sound after the first tap or key press.
addEventListener('pointerup', () => audio.start(), { once: true });
addEventListener('keydown', () => audio.start(), { once: true });
$('recal-btn').addEventListener('click', () => input.recalibrateTilt());
document.querySelectorAll<HTMLElement>('#touch [data-action]').forEach((el) =>
  input.bindTouchButton(el, el.dataset.action as 'left' | 'right' | 'brake' | 'nitro' | 'punch' | 'kick'),
);

addEventListener('keydown', (e) => {
  if (mode === 'settings') {
    if (e.code === 'Escape') setMode(settingsFrom);
    return;
  }
  if (mode === 'create') return;
  if (mode === 'flight') {
    if (e.code === 'Escape') setMode('menu');
    else if (e.code === 'Enter' && !(e.target as HTMLElement).closest?.('button')) $('flight-ride').click();
    return;
  }
  if (mode === 'lobby') {
    if (e.code === 'Escape' && !room) setMode('menu');
    return;
  }
  // Enter or Space on these buttons opens their screen, not a race.
  if ((e.target as HTMLElement).closest?.('#shop-btn, #settings-btn, #friends-btn, .trk-own button')) return;
  if (mode === 'shop' && (e.code === 'Escape' || e.code === 'Enter')) {
    closeShop();
    return;
  }
  if (e.code === 'Escape' || e.code === 'KeyP') {
    if (mode === 'racing') setMode('paused');
    else if (mode === 'paused') setMode('racing');
  }
  if ((e.code === 'Enter' || e.code === 'Space') && mode === 'menu') void startGame();
  if ((e.code === 'ArrowLeft' || e.code === 'ArrowRight' || e.code === 'KeyA' || e.code === 'KeyD') && mode === 'menu') {
    const i = BIKE_ORDER.indexOf(bikeChoice) + (e.code === 'ArrowLeft' || e.code === 'KeyA' ? -1 : 1);
    chooseBike(BIKE_ORDER[(i + BIKE_ORDER.length) % BIKE_ORDER.length]!);
  }
  if ((e.code === 'ArrowUp' || e.code === 'ArrowDown' || e.code === 'KeyW' || e.code === 'KeyS') && mode === 'menu') {
    e.preventDefault();
    chooseTrack(e.code === 'ArrowUp' || e.code === 'KeyW' ? -1 : 1);
  }
  if (e.code === 'Enter' && mode === 'finished') link ? backToRoom() : raceAgain();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (mode === 'racing') setMode('paused');
    audio.suspend();
  } else audio.resume();
});
matchMedia('(orientation: portrait)').addEventListener('change', (e) => {
  if (e.matches && input.isTouch && mode === 'racing') setMode('paused');
});

// ---------- Racing friends online ----------
const ROOM_PARAM = 'room';
const nameField = $<HTMLInputElement>('net-name');
const codeField = $<HTMLInputElement>('net-code');
nameField.value = load('racex-name') ?? '';
let resultsT = 0;
let roomSince = 0;
let roomTimer = 0;

function openLobby(code = '') {
  if (code) codeField.value = code;
  // Friends don't have your own tracks yet.
  if (trackIdx >= TRACKS.length) showTrackAt(0);
  $('net-error').textContent = '';
  renderRoom();
  setMode('lobby');
}

const inviteLink = (code: string) => {
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set(ROOM_PARAM, code);
  return url.toString();
};

/** Keeps the code in the address bar, so a reload finds the room again. */
function setAddress(code: string | null) {
  try {
    const url = new URL(location.href);
    if (code) url.searchParams.set(ROOM_PARAM, code);
    else url.searchParams.delete(ROOM_PARAM);
    history.replaceState(null, '', url);
  } catch {
    // Embedded pages may not allow it.
  }
}

async function enterRoom(code: string, asHost: boolean) {
  if (room) return;
  const name = cleanName(nameField.value);
  nameField.value = name;
  save('racex-name', name);
  await readyControls();
  if (room || mode !== 'lobby') return;
  try {
    room = new Room(code, name, bikeChoice, asHost);
  } catch (err) {
    console.error(err);
    $('net-error').textContent = "This browser can't connect to other players.";
    return;
  }
  try {
    if (asHost) sessionStorage.setItem('racex-host', code);
  } catch {
    // Only matters if the page is reloaded.
  }
  if (asHost) room.choose(TRACKS[trackIdx]!.id, difficulty);
  room.onChange = renderRoom;
  room.onStart = startOnline;
  roomSince = performance.now();
  roomTimer = window.setInterval(renderRoom, 1000);
  setAddress(code);
  renderRoom();
}

function leaveRoom() {
  if (!room) return;
  link?.close();
  link = null;
  room.leave();
  room = null;
  clearInterval(roomTimer);
  setAddress(null);
  try {
    sessionStorage.removeItem('racex-host');
  } catch {
    // Nothing was kept.
  }
  difficulty = (DIFF_ORDER as string[]).includes(load('racex-diff') ?? '') ? (load('racex-diff') as Difficulty) : 'normal';
  showDifficulty();
  renderRoom();
}

function backToRoom() {
  link?.close();
  link = null;
  room?.update({ racing: false });
  newRace();
  renderRoom();
  setMode('lobby');
}

function roomStatus(r: Room) {
  if (r.isHost) {
    if (r.members.length > 1) {
      const out = r.members.filter((m) => m.racing).map((m) => m.name);
      return out.length ? `Still racing: ${out.join(', ')}.` : 'Everyone here rides when you press start.';
    }
    if (performance.now() - roomSince > 10000 && !r.online) return "Can't reach the service that connects players. Check your internet connection.";
    return r.mismatch ? 'A friend has an older version of the game. Ask them to reload the page.' : 'Send the link to your friends. Computer rivals fill the empty places.';
  }
  if (r.full) return 'This room already has six riders.';
  if (r.joined) return 'Waiting for the host to start the race.';
  if (r.mismatch) return 'You and the host have different versions of the game. Both reload the page.';
  if (performance.now() - roomSince < 12000) return 'Looking for the room.';
  if (!r.online) return "Can't reach the service that connects players. Check your internet connection.";
  return 'Still looking. Check the code, and that your friend has the room open. Some mobile and office networks block this: try Wi-Fi or another network.';
}

function renderRoom() {
  show('lobby-join', !room);
  show('lobby-room', !!room);
  if (!room) return;
  const r = room;
  const host = r.isHost;
  $('lobby-room').classList.toggle('guest', !host);
  $('room-code').textContent = r.code;
  $('room-status').textContent = roomStatus(r);
  const list = $('room-list');
  list.innerHTML = '';
  r.members.forEach((m, i) => {
    const li = document.createElement('li');
    if (m.id === r.me) li.className = 'me';
    const pos = document.createElement('span');
    pos.className = 'p';
    pos.textContent = String(i + 1);
    const sw = document.createElement('span');
    sw.className = 'sw';
    sw.style.background = hex(seatColor(i));
    const name = document.createElement('span');
    name.textContent = m.name;
    const bk = document.createElement('small');
    bk.textContent = ` ${BIKES[m.bike].label}`;
    name.appendChild(bk);
    const t = document.createElement('span');
    t.className = 't';
    t.textContent = m.racing ? 'racing' : m.id === r.hostId ? 'host' : '';
    li.append(pos, sw, name, t);
    list.appendChild(li);
  });
  show('room-start', host);
  const waiting = r.members.some((m) => m.racing);
  $('room-start').textContent = waiting ? 'START WITHOUT WAITING' : 'START RACE';
  // Follow the host's choice of race. Their pick is not saved as yours.
  if (mode === 'lobby') {
    const i = TRACKS.findIndex((t) => t.id === r.track);
    if (i >= 0 && i !== trackIdx && (host || r.joined)) showTrackAt(i);
  }
  $('room-trk').textContent = TRACKS.find((t) => t.id === r.track)?.name ?? '';
  document.querySelectorAll<HTMLButtonElement>('#room-diff button').forEach((b) => {
    b.setAttribute('aria-checked', String(b.dataset.diff === r.difficulty));
    b.disabled = !host;
  });
  document.querySelectorAll<HTMLButtonElement>('#room-bike button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.bike === bikeChoice)));
}

function startOnline(race: RaceStart) {
  if (!room || !view || mode === 'loading') return;
  const seats = (Array.isArray(race?.seats) ? race.seats : []).slice(0, 6);
  const me = seats.findIndex((s) => s.id === room!.me);
  const i = TRACKS.findIndex((t) => t.id === race.track);
  if (me < 0 || i < 0 || !Number.isFinite(race.seed) || !(race.difficulty in DIFFICULTY)) return;
  link?.close();
  trackIdx = i;
  track = trackFor(i);
  showTrack();
  difficulty = race.difficulty;
  // Shop parts stay home, so friends race on equal machines.
  const players = seats.map((s) => ({ name: cleanName(s.name), bike: s.bike in BIKES ? s.bike : ('super' as BikeKind) }));
  setRace(new RaceSim(track, race.seed, bikeChoice, NO_UPGRADES, difficulty, { players, me }));
  link = new RaceLink(room, sim, seats.map((s) => s.id), me, race.seed, (r) => toast(`${r.name.toUpperCase()} LEFT THE RACE`));
  room.update({ racing: true });
  started = true;
  settleTilt();
  setMode('racing');
  if (seats.length > 1) toast('WAITING FOR RIDERS');
}

/** Online the race can't stop for one person, so the menu says so. */
function showPause() {
  $('pause-title').textContent = link ? 'RACE MENU' : 'PAUSED';
  show('pause-note', !!link);
  $('restart-btn').textContent = link ? 'BACK TO ROOM' : 'RESTART RACE';
  $('quit-btn').textContent = link ? 'LEAVE ROOM' : 'QUIT TO MENU';
}

for (const kind of BIKE_ORDER) {
  const b = document.createElement('button');
  b.setAttribute('role', 'radio');
  b.dataset.bike = kind;
  b.textContent = BIKES[kind].label.toUpperCase();
  b.addEventListener('click', () => {
    chooseBike(kind);
    room?.update({ bike: kind });
  });
  $('room-bike').appendChild(b);
}
document.querySelectorAll<HTMLButtonElement>('#room-diff button').forEach((b) => b.addEventListener('click', () => room?.isHost && room.choose(room.track, b.dataset.diff as Difficulty)));
const stepRoomTrack = (step: number) => {
  if (!room?.isHost) return;
  const i = TRACKS.findIndex((t) => t.id === room!.track);
  room.choose(TRACKS[(i + step + TRACKS.length) % TRACKS.length]!.id, room.difficulty);
};
$('room-prev').addEventListener('click', () => stepRoomTrack(-1));
$('room-next').addEventListener('click', () => stepRoomTrack(1));
$('friends-btn').addEventListener('click', () => openLobby());
$('net-back').addEventListener('click', () => {
  setAddress(null);
  setMode('menu');
});
$('net-create').addEventListener('click', () => void enterRoom(makeCode(), true));
const joinTyped = () => {
  const code = cleanCode(codeField.value);
  codeField.value = code;
  $('net-error').textContent = validCode(code) ? '' : 'A room code has five letters or numbers.';
  if (!validCode(code)) return;
  let mine = false;
  try {
    // You opened this room and reloaded the page: open it again.
    mine = sessionStorage.getItem('racex-host') === code;
  } catch {
    // Join as a guest.
  }
  void enterRoom(code, mine);
};
$('net-join').addEventListener('click', joinTyped);
codeField.addEventListener('keydown', (e) => e.code === 'Enter' && joinTyped());
$('room-start').addEventListener('click', () => {
  // The seed also names the race, so it must not repeat.
  if (room?.isHost) room.start(1 + Math.floor(Math.random() * 0x7fffffff));
});
$('room-leave').addEventListener('click', () => {
  leaveRoom();
  newRace();
  setMode('menu');
});
$('room-btn').addEventListener('click', backToRoom);
$('room-invite').addEventListener('click', async () => {
  if (!room) return;
  const url = inviteLink(room.code);
  try {
    if (input.isTouch && navigator.share) await navigator.share({ title: 'RaceX', text: `Race me in RaceX. Room ${room.code}`, url });
    else {
      await navigator.clipboard.writeText(url);
      $('room-invite').textContent = 'LINK COPIED';
      setTimeout(() => ($('room-invite').textContent = 'INVITE'), 1800);
    }
  } catch (err) {
    // Closing the share sheet is not a failure.
    if ((err as Error).name !== 'AbortError') prompt('Copy this link and send it to your friends:', url);
  }
});
addEventListener('pagehide', () => room?.leave());

// ---------- Loop ----------
const IDLE = { steer: 0, throttle: 0, brake: 0, nitro: false, punch: false, kick: false };
let startHeld = false;
/** Start on a gamepad pauses, resumes and begins races. */
function pollStartButton() {
  const down = !!navigator.getGamepads?.().find((p) => p && p.connected)?.buttons[9]?.pressed;
  if (down && !startHeld) {
    if (mode === 'racing') setMode('paused');
    else if (mode === 'paused') setMode('racing');
    else if (mode === 'menu') void startGame();
    else if (mode === 'finished') link ? backToRoom() : raceAgain();
  }
  startHeld = down;
}

function frame(now: number) {
  // Booked first, so an error in one frame cannot freeze the game.
  requestAnimationFrame(frame);
  pollStartButton();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  // Online the race goes on behind the pause menu: friends are still riding.
  const behind = !!link && (mode === 'paused' || (mode === 'settings' && settingsFrom === 'paused'));
  if (mode === 'racing' || mode === 'finishing' || behind) {
    acc += dt;
    const controls = mode === 'racing' ? input.read() : { ...IDLE };
    view.playerSteer = controls.steer;
    if (link?.held) acc = 0;
    while (acc >= STEP) {
      view.snapshot();
      sim.step(STEP, controls);
      controls.punch = controls.kick = false;
      acc -= STEP;
    }
    link?.shareEvents();
    link?.update(dt);
    for (const e of sim.events.splice(0)) handleEvent(e);
    const p = sim.player;
    if (!behind) audio.engine(p.speed, sim.time > 0 && mode === 'racing' ? controls.throttle : 0.2, p.nitroOn, p.state !== 'wrecked');
    updateHud(dt);
    if (mode === 'finishing') {
      finishDelay -= dt;
      if (finishDelay <= 0) showResults();
    }
  } else if (mode === 'finished') {
    // Riders keep rolling to a stop behind the results.
    acc += dt;
    while (acc >= STEP) {
      view.snapshot();
      sim.step(STEP, { ...IDLE, brake: 0.5 });
      acc -= STEP;
    }
    link?.shareEvents();
    link?.update(dt);
    sim.events.length = 0;
    if (link && (resultsT += dt) > 0.5) {
      resultsT = 0;
      link.rank();
      listResults();
    }
  }
  // The loading screen or the map covers the picture, and drawing would stall on unfinished shaders.
  if (mode !== 'loading' && mode !== 'create') view.render(dt, mode === 'racing' || mode === 'finishing' || mode === 'finished' || behind ? Math.min(1, acc / STEP) : 1);
}

const TIPS = [
  'Unarmed? Knock down a rival who carries a weapon and it becomes yours.',
  'Crash with the police close behind and your race is over.',
  'Every finish pays. Hard races pay the most.',
  'Save your nitro for the straights. It refills as you ride.',
  'The Roadster takes hits that put lighter bikes down.',
  'Parts from the bike shop stay on the bike you bought them for.',
];
/** The loading screen stays up at least this long, so its picture and tip can be taken in. */
const LOADING_MIN_MS = 4000;
let loadShare = 0;
function progress(share: number) {
  loadShare = share;
}
const nextFrame = () => new Promise((r) => requestAnimationFrame(r));
/** How long one picture takes to fade into the next. */
const FADE_MS = 2200;
/** How long a picture then stays still, at least. */
const HOLD_MS = 1000;
/**
 * Run the loading screen, starting with the chosen track's picture. `picture` fades another track's
 * picture in and resolves when the fade is over: heavy work freezes the screen, so do it between
 * fades. `done` waits out the minimum time while the bar fills, or stops at once with `now`.
 */
function showLoading() {
  const art = $('keyart');
  // Fetch every picture now, so each is ready by its turn.
  const pictures = TRACKS.map((t) => {
    const img = new Image();
    img.alt = '';
    img.src = `./assets/ui/${t.id}.jpg`;
    return img;
  });
  const fade = (el: Element, from: number, to: number, ms: number) => el.animate({ opacity: [from, to] }, { duration: ms, easing: 'cubic-bezier(0.37, 0, 0.63, 1)', fill: 'both' }).finished;
  const name = $('load-track');
  const picture = async (i: number, opening = false) => {
    const img = pictures[i]!;
    try {
      await img.decode();
    } catch {
      return; // Not available: keep the picture that is showing.
    }
    // The new picture fades in on top of the old one, which stays solid beneath it.
    img.style.opacity = '0';
    art.append(img);
    // Two frames to get it on the graphics card before it has to move.
    await nextFrame();
    await nextFrame();
    // The first picture comes up quickly, under a name that is already right.
    if (opening) return void (await fade(img, 0, 1, 700));
    const words = fade(name, 1, 0, FADE_MS * 0.4).then(() => {
      name.textContent = TRACKS[i]!.name;
      return fade(name, 0, 1, FADE_MS * 0.6);
    });
    await Promise.all([fade(img, 0, 1, FADE_MS), words]);
    for (const old of [...art.children]) if (old !== img) old.remove();
  };
  name.textContent = TRACKS[trackIdx]!.name;
  let tip = Math.floor(Math.random() * TIPS.length);
  const nextTip = () => ($('loadtext').textContent = TIPS[tip++ % TIPS.length]!);
  nextTip();
  const tips = setInterval(nextTip, 5000);
  progress(0);
  // The clock starts once the picture is there to look at.
  let start = Infinity;
  const first = picture(trackIdx, true);
  void pictures[trackIdx]!.decode().catch(() => undefined).then(() => (start = performance.now()));
  const draw = (share: number) => {
    $('loadbar').style.transform = `scaleX(${share})`;
    $('loadpct').textContent = String(Math.round(share * 100));
  };
  let shown = 0;
  draw(0);
  let finish: (() => void) | null = null;
  const tick = setInterval(() => {
    const waited = Math.max(0, performance.now() - start) / LOADING_MIN_MS;
    // The bar never runs ahead of the real loading, nor of the minimum time.
    const share = Math.max(shown, Math.min(loadShare, waited, 1, shown + 0.02));
    if (share !== shown) {
      shown = share;
      draw(share);
    }
    if (share >= 1 && finish) {
      clearInterval(tick);
      clearInterval(tips);
      // Leave the full bar on screen for a beat.
      setTimeout(finish, 250);
    }
  }, 50);
  const done = (now = false) =>
    new Promise<void>((resolve) => {
      if (now) {
        clearInterval(tick);
        clearInterval(tips);
        resolve();
      } else finish = resolve;
    });
  return { first, picture, done };
}
async function boot() {
  setMode('loading');
  const loading = showLoading();
  try {
    const assets = await loadAssets((share) => progress(share * 0.5));
    // Trackside signs are drawn with the menu font, so give it a moment to arrive.
    await Promise.race([document.fonts.load('600 40px "Barlow Condensed"'), new Promise((r) => setTimeout(r, 1500))]).catch(() => undefined);
    // The first picture must be in place before the building starts.
    await loading.first;
    view = new View(sim, $<HTMLCanvasElement>('game'), { mobile, bloom: !mobile, shadows: !mobile, maxPixelRatio: 1.5 }, assets);
    view.setGraphics(graphics);
    // Draw once behind the loading screen, so it lifts onto a finished picture.
    await view.rehearse();
    view.render(0);
    // Build the other tracks too, so changing track later needs no loading.
    // Building freezes the screen for a moment, so it only happens while a picture holds still.
    const others = TRACKS.map((_, i) => i)
      .filter((i) => i !== trackIdx)
      .map((i) => ({ i, order: Math.random() }))
      .sort((a, b) => a.order - b.order);
    for (const [k, { i }] of others.entries()) {
      progress(0.5 + (0.5 * (k + 1)) / (others.length + 1));
      // Two more pictures a visit, picked at random: all five would mean rushing them.
      const pictured = k % 2 === 1;
      if (pictured) await loading.picture(i);
      const held = performance.now();
      await view.prepare(trackFor(i));
      if (pictured) await new Promise((r) => setTimeout(r, HOLD_MS - (performance.now() - held)));
    }
    view.render(0);
    progress(1);
    await loading.done();
    const invited = cleanCode(new URLSearchParams(location.search).get(ROOM_PARAM) ?? '');
    if (validCode(invited)) openLobby(invited);
    else {
      setMode('menu');
      if (wantedMade) showTrackAt(courses.indexOf(wantedMade));
    }
    last = performance.now();
    requestAnimationFrame(frame);
  } catch (err) {
    void loading.done(true);
    $('loadtext').textContent = 'Could not load the game. Check your connection and reload.';
    console.error(err);
  }
}
void boot();

// Test hook: lets automated checks read the race state.
(window as unknown as { __racex: unknown }).__racex = {
  get sim() {
    return sim;
  },
  get mode() {
    return mode;
  },
  get view() {
    return view;
  },
  get room() {
    return room;
  },
  get link() {
    return link;
  },
};
