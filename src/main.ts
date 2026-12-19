import { Audio } from './audio';
import { Input } from './input/input';
import { View } from './render/view';
import { RaceSim, TOP_SPEED } from './sim/sim';
import { coastalHighway } from './sim/track';
import type { SimEvent } from './sim/types';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const input = new Input();
if (input.isTouch) document.body.classList.add('touch');
const mobile = input.isTouch || Math.min(screen.width, screen.height) < 600;

const track = coastalHighway();
let seed = 7;
let sim = new RaceSim(track, seed);
const view = new View(sim, $<HTMLCanvasElement>('game'), {
  mobile,
  bloom: !mobile,
  shadows: !mobile,
  maxPixelRatio: mobile ? 1.5 : 2,
});
const audio = new Audio();

type Mode = 'menu' | 'racing' | 'paused' | 'finished';
let mode: Mode = 'menu';
const STEP = 1 / 60;
let acc = 0;
let last = performance.now();
let clock = 0;
let finishDelay = 0;
let lastCount = 4;

// ---------- HUD ----------
const hud = {
  pos: $('pos'),
  posOf: $('pos-of'),
  speed: $('speed'),
  nitro: $('nitro'),
  stamina: $('stamina'),
  damage: $('damage'),
  weapon: $('weapon'),
  rival: $('rival'),
  rivalName: $('rival-name'),
  rivalStamina: $('rival-stamina'),
  countdown: $('countdown'),
  toast: $('toast'),
  track: $('progress-track'),
};
let dots: HTMLElement[] = [];
function buildDots() {
  hud.track.innerHTML = '';
  dots = sim.riders.map((r) => {
    const d = document.createElement('div');
    d.className = 'dot' + (r.isPlayer ? ' me' : '');
    d.style.background = '#' + r.color.toString(16).padStart(6, '0');
    hud.track.appendChild(d);
    return d;
  });
}
buildDots();

let toastTimer = 0;
function toast(text: string, color = '#fff') {
  hud.toast.textContent = text;
  hud.toast.style.color = color;
  hud.toast.classList.add('show');
  toastTimer = 1.4;
}

function updateHud(dt: number) {
  const p = sim.player;
  const standings = sim.standings();
  hud.pos.textContent = String(standings.indexOf(p) + 1);
  hud.posOf.textContent = String(standings.length);
  hud.speed.textContent = String(Math.round(p.speed * 3.6));
  hud.nitro.style.width = `${p.nitro * 100}%`;
  hud.stamina.style.width = `${Math.max(0, p.stamina)}%`;
  hud.damage.style.width = `${100 - p.damage}%`;
  hud.weapon.textContent = p.weapon === 'none' ? '' : `Weapon: ${p.weapon}`;
  sim.riders.forEach((r, i) => {
    dots[i]!.style.left = `${4 + Math.min(1, r.s / track.length) * 86}%`;
  });

  // Rival alongside
  let near = null;
  for (const r of sim.riders) {
    if (r.isPlayer || r.state !== 'riding') continue;
    if (Math.abs(r.s - p.s) < 6 && Math.abs(r.x - p.x) < 4) near = r;
  }
  hud.rival.classList.toggle('hidden', !near);
  if (near) {
    hud.rivalName.textContent = near.name + (near.weapon !== 'none' ? ` · ${near.weapon}` : '');
    hud.rivalStamina.style.width = `${Math.max(0, near.stamina)}%`;
  }

  // Countdown
  const cd = sim.countdown;
  if (cd > 0) {
    const n = Math.ceil(cd);
    hud.countdown.textContent = String(n);
    hud.countdown.classList.remove('go');
    if (n !== lastCount) {
      audio.beep(false);
      lastCount = n;
    }
  } else if (sim.time < 0.8) {
    if (lastCount !== 0) {
      audio.beep(true);
      lastCount = 0;
    }
    hud.countdown.textContent = 'GO';
    hud.countdown.classList.add('go');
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
        view.addShake(e.target === p.id ? 0.5 : 0.2);
        if (e.target === p.id) navigator.vibrate?.(30);
      }
      break;
    }
    case 'crash':
      if (e.rider === p.id) {
        audio.crash();
        view.addShake(1.2);
        navigator.vibrate?.([60, 40, 80]);
        toast(e.cause === 'knockdown' ? 'Knocked off!' : 'Crashed!', '#ff3d6e');
      } else if (e.cause === 'knockdown' && Math.abs(sim.riders[e.rider]!.s - p.s) < 10) {
        audio.crash();
        toast(`${sim.riders[e.rider]!.name} is down!`, '#b6ff5c');
      }
      break;
    case 'weapon':
      if (e.rider === p.id) toast(`You took the ${e.weapon}!`, '#ffb03b');
      break;
    case 'finish':
      if (e.rider === p.id) {
        toast(e.place <= 3 ? `Finished ${ordinal(e.place)}!` : `Finished ${ordinal(e.place)}`, e.place <= 3 ? '#b6ff5c' : '#fff');
        finishDelay = 2.5;
      }
      break;
    case 'wrecked':
      if (e.rider === p.id) {
        toast('Bike wrecked', '#ff3d6e');
        finishDelay = 2;
      }
      break;
  }
}

function ordinal(n: number) {
  return n + (['th', 'st', 'nd', 'rd'][n % 10 > 3 || Math.floor(n / 10) === 1 ? 0 : n % 10] ?? 'th');
}

// ---------- Screens ----------
function show(id: string, on: boolean) {
  $(id).classList.toggle('hidden', !on);
}

function setMode(m: Mode) {
  mode = m;
  show('start', m === 'menu');
  show('pause', m === 'paused');
  show('finish', m === 'finished');
  show('hud', m === 'racing' || m === 'paused');
  show('touch', input.isTouch && m === 'racing');
  if (m !== 'racing') audio.engine(0, 0, false, false);
}

function showResults() {
  const p = sim.player;
  const list = $('results');
  list.innerHTML = '';
  const wrecked = p.state === 'wrecked';
  $('finish-title').textContent = wrecked ? 'Wrecked' : p.place <= 3 ? `${ordinal(p.place)} place` : `${ordinal(p.place)} place`;
  $('finish-sub').textContent = wrecked
    ? 'Your bike is too damaged to go on.'
    : p.place <= 3
      ? 'Qualified. Prize money and the bike shop arrive in step 3.'
      : 'Finish in the top 3 to qualify.';
  sim.standings().forEach((r, i) => {
    const li = document.createElement('li');
    if (r.isPlayer) li.className = 'me';
    const sw = document.createElement('span');
    sw.className = 'sw';
    sw.style.background = '#' + r.color.toString(16).padStart(6, '0');
    const pos = document.createElement('span');
    pos.textContent = String(i + 1);
    const name = document.createElement('span');
    name.textContent = r.name;
    const t = document.createElement('span');
    t.textContent = r.place ? formatTime(r.finishTime) : r.state === 'wrecked' ? 'wrecked' : `${Math.round(track.length - r.s)} m to go`;
    li.append(pos, sw, name, t);
    list.appendChild(li);
  });
  setMode('finished');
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
    // iPhone Safari cannot lock orientation; the rotate screen covers it.
  }
}

function newRace() {
  seed += 1;
  sim = new RaceSim(track, seed);
  view.reset(sim);
  buildDots();
  finishDelay = 0;
  lastCount = 4;
  acc = 0;
  hud.toast.classList.remove('show');
  input.recalibrateTilt();
}

let started = false;
async function startGame() {
  audio.start();
  const pads = ($<HTMLInputElement>('opt-pads')).checked;
  if (input.isTouch) {
    if (!pads) await input.enableTilt();
    applySteerMode(pads || input.steerMode === 'pads');
  }
  void enterFullscreenLandscape();
  if (started) newRace();
  started = true;
  setTimeout(() => input.recalibrateTilt(), 400);
  // Some browsers and embedded pages never deliver motion data: fall back to pads.
  if (input.isTouch && input.steerMode === 'tilt') {
    setTimeout(() => {
      if (!input.tiltAvailable) {
        applySteerMode(true);
        toast('Tilt not available, using on-screen steering', '#36d6ff');
      }
    }, 1500);
  }
  setMode('racing');
}

function applySteerMode(pads: boolean) {
  input.steerMode = pads ? 'pads' : 'tilt';
  show('steer-pads', pads);
  ($<HTMLInputElement>('opt-pads')).checked = pads;
  ($<HTMLInputElement>('opt-pads2')).checked = pads;
}

$('start-btn').addEventListener('click', () => void startGame());
$('again-btn').addEventListener('click', () => {
  newRace();
  setMode('racing');
});
$('resume-btn').addEventListener('click', () => setMode('racing'));
$('restart-btn').addEventListener('click', () => {
  newRace();
  setMode('racing');
});
$('pause-btn').addEventListener('click', () => setMode('paused'));
$('opt-mute').addEventListener('change', (e) => audio.setMuted((e.target as HTMLInputElement).checked));
$('opt-pads2').addEventListener('change', async (e) => {
  const pads = (e.target as HTMLInputElement).checked;
  if (!pads && !input.tiltAvailable) await input.enableTilt();
  applySteerMode(pads || !input.tiltAvailable);
});
$('opt-invert').addEventListener('change', (e) => (input.tiltInvert = (e.target as HTMLInputElement).checked));
$('recal-btn').addEventListener('click', () => input.recalibrateTilt());
document.querySelectorAll<HTMLElement>('#touch [data-action]').forEach((el) =>
  input.bindTouchButton(el, el.dataset.action as 'left' | 'right' | 'brake' | 'nitro' | 'punch' | 'kick'),
);

addEventListener('keydown', (e) => {
  if (e.code === 'Escape' || e.code === 'KeyP') {
    if (mode === 'racing') setMode('paused');
    else if (mode === 'paused') setMode('racing');
  }
  if ((e.code === 'Enter' || e.code === 'Space') && mode === 'menu') void startGame();
  if (e.code === 'Enter' && mode === 'finished') {
    newRace();
    setMode('racing');
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && mode === 'racing') setMode('paused');
});
matchMedia('(orientation: portrait)').addEventListener('change', (e) => {
  if (e.matches && input.isTouch && mode === 'racing') setMode('paused');
});

// ---------- Loop ----------
function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  clock += dt;

  if (mode === 'racing') {
    acc += dt;
    while (acc >= STEP) {
      sim.step(STEP, input.read());
      acc -= STEP;
    }
    for (const e of sim.events.splice(0)) handleEvent(e);
    const p = sim.player;
    audio.engine(p.speed / TOP_SPEED, sim.time > 0 ? 1 : 0.3, p.nitroOn, p.state !== 'wrecked');
    updateHud(dt);
    if (finishDelay > 0) {
      finishDelay -= dt;
      if (finishDelay <= 0) showResults();
    }
  }
  view.render(dt, clock);
  requestAnimationFrame(frame);
}
setMode('menu');
requestAnimationFrame(frame);

// Test hook: lets automated checks read the race state.
(window as unknown as { __racex: unknown }).__racex = { get sim() { return sim; }, get mode() { return mode; } };
