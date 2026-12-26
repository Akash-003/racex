import { POST, ROAD_HALF_WIDTH, Track, TWO_LANES } from './track';
import type { BikeKind, BikeSpec, Controls, Difficulty, Rider, SimEvent, TrafficCar, Weapon } from './types';
import { NO_CONTROLS } from './types';
import { aiControls } from './ai';

import type { CarKind } from './types';
export const CAR_KINDS: CarKind[] = ['hatch', 'sedan', 'suv', 'pickup', 'van', 'truck', 'bus', 'auto'];
/** length, width, cruise speed range (m/s) */
export const CAR_DIMS: Record<CarKind, [number, number, number, number]> = {
  hatch: [4.0, 1.75, 22, 30],
  sedan: [4.75, 1.82, 23, 31],
  suv: [4.75, 1.92, 22, 29],
  pickup: [5.4, 1.95, 21, 28],
  van: [5.2, 2.0, 20, 26],
  truck: [9.0, 2.5, 17, 22],
  bus: [11.0, 2.55, 16, 20],
  auto: [2.65, 1.35, 15, 20],
};
const CAR_MIX: CarKind[] = ['hatch', 'hatch', 'hatch', 'sedan', 'sedan', 'sedan', 'sedan', 'suv', 'suv', 'suv', 'pickup', 'pickup', 'van', 'van', 'truck', 'truck', 'bus'];
/** Streets in India and nearby. */
const CAR_MIX_AUTOS: CarKind[] = ['auto', 'auto', 'auto', 'auto', 'auto', 'hatch', 'hatch', 'hatch', 'sedan', 'sedan', 'suv', 'suv', 'van', 'truck', 'bus'];
const CAR_COLORS = [0xe9e9e6, 0xe9e9e6, 0xb8bcc2, 0xb8bcc2, 0x6c7077, 0x18191c, 0x18191c, 0x1f3352, 0x8e1b1b, 0x5a1420, 0xc8b89a, 0x2f4a3a, 0x3d6ea8];

// Tuning, in metres and seconds.
export const TOP_SPEED = 74; // fastest bike, ~265 km/h
const NITRO_BONUS = 14;
const ACCEL = 16;
const BRAKE = 34;
const DRAG = 2.5;
const OFFROAD_TOP = 24;
const STEER_SPEED = 9; // lateral m/s at full lock
/** Sideways push at full lean, m/s2. More than a real tyre gives, to suit traffic at these speeds. */
const TURN_PUSH = 28;
/** How fast the bike rolls from side to side. */
const ROLL_RATE = 9;
const LEAN_GRAVITY = 22;
export const MAX_LEAN = 0.86; // radians, about 49 degrees
const DRIFT = 0.17; // how hard bends push riders outward
const CRASH_TIME = 2.8;
const COUNTDOWN = 3;

/** Small seeded generator so a race can be replayed (and later synced online). */
export class Rng {
  constructor(private seed: number) {}
  next() {
    this.seed = (this.seed * 1664525 + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }
  range(a: number, b: number) {
    return a + (b - a) * this.next();
  }
  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)]!;
  }
}

/**
 * Three machines with real trade-offs:
 * superbike: fastest flat out, but twitchy to brake and fragile in a crash;
 * naked: quickest off the line and through traffic, lowest top speed;
 * tourer: heavy and slow to pick up, but hard to shove and shrugs off crashes.
 */
export const BIKES: Record<BikeKind, BikeSpec> = {
  super: { kind: 'super', label: 'Superbike', top: 74, accel: 1.0, brake: 1.0, steer: 0.95, armour: 0.8, mass: 1.0 },
  naked: { kind: 'naked', label: 'Streetfighter', top: 64, accel: 1.3, brake: 1.1, steer: 1.25, armour: 1.0, mass: 0.9 },
  tourer: { kind: 'tourer', label: 'Roadster', top: 70, accel: 0.88, brake: 0.9, steer: 0.85, armour: 0.6, mass: 1.7 },
};

export type UpgradeKind = 'engine' | 'turbo' | 'brakes' | 'armour';
export type Upgrades = Record<UpgradeKind, number>;
export const MAX_LEVEL = 3;
export const UPGRADE_ORDER: UpgradeKind[] = ['engine', 'turbo', 'brakes', 'armour'];
/** What each shop part does, and its price for levels 1 to 3. */
export const UPGRADES: Record<UpgradeKind, { label: string; effect: string; costs: number[] }> = {
  engine: { label: 'Engine', effect: '+4% top speed per level', costs: [1200, 2600, 4800] },
  turbo: { label: 'Intake & exhaust', effect: '+9% acceleration and a bigger nitro tank', costs: [1000, 2200, 4000] },
  brakes: { label: 'Brakes & tyres', effect: '+10% braking, +6% grip in bends', costs: [800, 1800, 3400] },
  armour: { label: 'Armour', effect: '-13% crash and fight damage', costs: [700, 1600, 3000] },
};
export const NO_UPGRADES: Upgrades = { engine: 0, turbo: 0, brakes: 0, armour: 0 };

/** A bike's stats with shop parts fitted. */
export function tunedBike(spec: BikeSpec, up: Upgrades): BikeSpec {
  if (!up.engine && !up.turbo && !up.brakes && !up.armour) return spec;
  return {
    ...spec,
    top: spec.top * (1 + 0.04 * up.engine),
    accel: spec.accel * (1 + 0.09 * up.turbo),
    brake: spec.brake * (1 + 0.1 * up.brakes),
    steer: spec.steer * (1 + 0.06 * up.brakes),
    armour: spec.armour * (1 - 0.13 * up.armour),
    nitroTank: 1 + 0.15 * up.turbo,
  };
}

/** How each difficulty changes the race. */
export const DIFFICULTY: Record<Difficulty, { label: string; blurb: string; pace: number; temper: number; traffic: number; copFrom: number; copSpeed: number; copChase: number; bustRange: number; copWeapon: Weapon; prize: number }> = {
  easy: { label: 'Easy', blurb: 'Slower rivals, light traffic, lazy police', pace: -0.05, temper: 0.6, traffic: 18, copFrom: 0.6, copSpeed: 1.04, copChase: 25, bustRange: 15, copWeapon: 'none', prize: 0.6 },
  normal: { label: 'Normal', blurb: 'A fair fight', pace: 0, temper: 1, traffic: 26, copFrom: 0.3, copSpeed: 1.1, copChase: 30, bustRange: 20, copWeapon: 'none', prize: 1 },
  hard: { label: 'Hard', blurb: 'Fast, angry rivals, busy roads, quick police. Pays 1.6x', pace: 0.03, temper: 1.35, traffic: 34, copFrom: 0.18, copSpeed: 1.16, copChase: 45, bustRange: 28, copWeapon: 'club', prize: 1.6 },
};

const RIVALS: { name: string; color: number; skill: number; aggression: number; weapon: Weapon; bike: BikeKind }[] = [
  { name: 'Vex', color: 0xb0142c, skill: 0.97, aggression: 0.8, weapon: 'chain', bike: 'super' },
  { name: 'Juno', color: 0x1f6fa8, skill: 0.97, aggression: 0.3, weapon: 'none', bike: 'naked' },
  { name: 'Brick', color: 0xc4601c, skill: 0.94, aggression: 0.95, weapon: 'club', bike: 'tourer' },
  { name: 'Sable', color: 0x55408a, skill: 0.95, aggression: 0.5, weapon: 'none', bike: 'naked' },
  { name: 'Ozzy', color: 0x2f7d4a, skill: 0.88, aggression: 0.6, weapon: 'none', bike: 'super' },
];

/** An online race: the people in it, in seat order. Computer rivals fill the other places. */
export interface OnlineSetup {
  players: { name: string; bike: BikeKind }[];
  me: number;
}

/** The colour of each place in an online race; rivals keep theirs. */
export const seatColor = (seat: number) => RIVALS[seat - 1]?.color ?? 0xf5f5f5;

export class RaceSim {
  readonly riders: Rider[] = [];
  readonly traffic: TrafficCar[] = [];
  readonly events: SimEvent[] = [];
  readonly rng: Rng;
  time = -COUNTDOWN; // negative during the countdown
  finishedCount = 0;
  over = false;
  /** Police: 'waiting' to join, 'chasing' you, or 'gone' once they give up or catch you. */
  copPhase: 'waiting' | 'chasing' | 'gone' = 'waiting';
  copAt = 0; // track distance where the chase starts
  copTimer = 0;
  /** The police caught the rider they were after. */
  busted = false;
  /** Who the police are after. */
  quarry: Rider;
  /** Whether this screen runs the traffic, the rivals and the police. Always so offline; online one player's does. */
  authority = true;

  constructor(
    readonly track: Track,
    seed = 7,
    playerBike: BikeKind = 'super',
    upgrades: Upgrades = NO_UPGRADES,
    readonly difficulty: Difficulty = 'normal',
    online?: OnlineSetup,
  ) {
    const diff = DIFFICULTY[difficulty];
    // Rivals buy parts too, but lag behind you, so upgrades pay off and races stay close.
    const total = UPGRADE_ORDER.reduce((n, k) => n + upgrades[k], 0);
    const lv = Math.floor((total / 4) * 0.6);
    const rivalUp: Upgrades = { engine: lv, turbo: lv, brakes: lv, armour: lv };
    this.rng = new Rng(seed);
    const grid = [
      { s: 34, x: 1.8 },
      { s: 34, x: 4.8 },
      { s: 27, x: 1.8 },
      { s: 27, x: 4.8 },
      { s: 20, x: 1.8 },
      { s: 20, x: 4.8 },
    ];
    const playerSlot = online ? online.me : 3;
    const people = online?.players.length ?? 1;
    let rival = 0;
    grid.forEach((offlineSpot, i) => {
      const isPlayer = i === playerSlot;
      const person = online ? online.players[i] : isPlayer ? { name: 'You', bike: playerBike } : undefined;
      // Online, the first person is white and each of the others takes a rival's place and colour.
      const stock = online ? RIVALS[i - 1] : isPlayer ? undefined : RIVALS[rival++];
      const r = person
        ? { ...person, color: online ? seatColor(i) : 0xf5f5f5, skill: 1, aggression: 0, weapon: 'none' as Weapon }
        : stock!;
      // Online, people share the back of the grid, in an order that changes from race to race.
      const g = !online ? offlineSpot : grid[grid.length - 1 - (person ? (i + seed) % people : i)]!;
      this.riders.push({
        id: i,
        name: r.name,
        color: r.color,
        isPlayer,
        human: !!person,
        s: g.s,
        x: g.x * this.scale(g.s),
        vx: 0,
        speed: 0,
        turn: 0,
        lean: 0,
        yaw: 0,
        bike: tunedBike(BIKES[r.bike], isPlayer ? upgrades : rivalUp),
        stamina: 100,
        damage: 0,
        nitro: 1,
        nitroOn: false,
        nitroLock: false,
        state: 'riding',
        crashTimer: 0,
        crashCause: 'traffic',
        crash: { x: 0, s: 0, vx: 0, vs: 0, spin: 0, t: 0 },
        invulnerable: 0,
        weapon: r.weapon,
        attack: null,
        attackCooldown: 0,
        finishTime: 0,
        place: 0,
        skill: person ? 1 : r.skill + diff.pace,
        aggression: person ? 0 : Math.min(1, r.aggression * diff.temper),
        grudge: 0,
        targetX: g.x * this.scale(g.s),
      });
    });
    // The police bike waits off the course until the chase begins.
    const playerRider = this.riders[playerSlot]!;
    this.quarry = playerRider;
    const copBike = BIKES.super;
    this.riders.push({
      ...structuredClone(playerRider),
      id: this.riders.length,
      name: 'Police',
      color: 0x2350c8,
      isPlayer: false,
      human: false,
      isCop: true,
      s: -2000,
      x: 3.5,
      bike: { ...copBike, top: Math.max(copBike.top, playerRider.bike.top) * diff.copSpeed, armour: 0.5, mass: 1.4 },
      weapon: diff.copWeapon,
      skill: 1,
      aggression: 1,
      targetX: 3.5,
    });
    this.copAt = this.track.finishLine * (diff.copFrom + this.rng.next() * 0.25);
    // A lane each way leaves less room to pass, so narrow streets carry fewer cars.
    const { widths } = this.track;
    const tight = widths ? widths.reduce((n, w) => n + (w < TWO_LANES ? 1 : 0), 0) / widths.length : 0;
    const cars = Math.round(diff.traffic * (this.track.finishLine / 7400) * (1 - tight * 0.6));
    for (let i = 0; i < cars; i++) this.traffic.push(this.spawnCar(220 + i * (this.track.finishLine / cars)));
  }

  get cop() {
    return this.riders.find((r) => r.isCop)!;
  }

  /** Whether this screen decides what happens to a rider. */
  owns(r: Rider) {
    return r.isPlayer || (this.authority && (!r.human || !!r.gone));
  }

  /** People still in the race; just you once nobody is. */
  racers(): Rider[] {
    const on = this.riders.filter((r) => r.human && !r.gone && r.state !== 'finished' && r.state !== 'wrecked');
    return on.length ? on : [this.player];
  }

  private updateCop(dt: number) {
    const cop = this.cop;
    if (this.copPhase === 'waiting') {
      // The first person to reach the spot gets chased.
      const p = this.racers().find((r) => r.state === 'riding' && r.s >= this.copAt && r.s <= this.track.finishLine - 600);
      if (!p) return;
      this.quarry = p;
      // Sirens behind you: the cop rolls in from behind at your speed plus a bit.
      this.copPhase = 'chasing';
      this.copTimer = DIFFICULTY[this.difficulty].copChase;
      Object.assign(cop, { s: p.s - 140, x: (p.x > 0 ? 1.75 : -1.75) * this.scale(p.s), vx: 0, speed: p.speed + 6, state: 'riding', stamina: 100, damage: 0, invulnerable: 2, attack: null });
      this.events.push({ type: 'cop', phase: 'chase', rider: p.id });
      return;
    }
    if (this.copPhase !== 'chasing') return;
    const p = this.quarry;
    cop.bike.top = Math.max(BIKES.super.top, p.bike.top) * DIFFICULTY[this.difficulty].copSpeed;
    this.copTimer -= dt;
    const gap = p.s - cop.s;
    // You came off with the cop close behind: busted.
    if (p.state === 'crashed' && Math.abs(gap) < DIFFICULTY[this.difficulty].bustRange && cop.state === 'riding') {
      this.busted = true;
      this.copPhase = 'gone';
      if (this.owns(p)) {
        p.state = 'wrecked';
        p.speed = 0;
      }
      // The officer pulls up beside your fallen bike.
      Object.assign(cop, { s: p.s + 6, x: this.onRoad(p.s, p.x + (p.x > 3 ? -2.2 : 2.2)), speed: 0, vx: 0, attack: null });
      this.events.push({ type: 'cop', phase: 'busted', rider: p.id });
      return;
    }
    if (this.copTimer <= 0 || gap > 450 || cop.state === 'wrecked' || p.state === 'finished' || p.gone || cop.s > this.track.finishLine - 80) {
      this.copPhase = 'gone';
      cop.s = -2000;
      cop.speed = 0;
      if (p.state === 'riding') this.events.push({ type: 'cop', phase: 'lost', rider: p.id });
    }
  }

  get player() {
    return this.riders.find((r) => r.isPlayer)!;
  }

  get countdown() {
    return Math.max(0, -this.time);
  }

  /** Riders ordered by race position. */
  standings(): Rider[] {
    return this.riders.filter((r) => !r.isCop).sort((a, b) => {
      if (a.place && b.place) return a.place - b.place;
      if (a.place) return -1;
      if (b.place) return 1;
      return b.s - a.s;
    });
  }

  private spawnCar(s: number): TrafficCar {
    const lane = this.rng.pick(this.track.lanes(s));
    const oncoming = lane < 0;
    const kind = this.rng.pick(this.track.autos ? CAR_MIX_AUTOS : CAR_MIX);
    const [length, width, lo, hi] = CAR_DIMS[kind];
    const cruise = this.rng.range(lo, hi);
    return {
      s,
      x: lane,
      speed: (oncoming ? -1 : 1) * cruise,
      kind,
      color: kind === 'bus' ? this.rng.pick([0xe8e4d8, 0xd8b23a, 0x2f6fb0]) : this.rng.pick(CAR_COLORS),
      length,
      width,
      cruise,
      targetX: lane,
      signal: 0,
      signalT: 0,
      brake: 0,
      laneT: this.rng.range(2, 8),
    };
  }

  /** How wide the road is, next to the usual width. */
  private scale(s: number) {
    return this.track.half(s) / ROAD_HALF_WIDTH;
  }
  private onRoad(s: number, x: number) {
    const most = this.track.half(s) - 1;
    return Math.max(-most, Math.min(most, x));
  }

  /** Traffic drives itself: keeps a gap to the car ahead, brakes, and changes lane with a signal. */
  private driveCar(car: TrafficCar, dt: number) {
    const dir = Math.sign(car.speed) || 1;
    const { track } = this;
    // Our side of the road, the lane by the centre line first.
    const ours = track.lanes(car.s).filter((x) => x * dir > 0).sort((a, b) => Math.abs(a) - Math.abs(b));
    // Two lanes become one where a street narrows: fall in line before it does.
    const merging = !!track.widths && track.lanes(car.s + dir * 45).length < 4;
    if (track.widths) {
      const ahead = track.lanes(car.s + dir * 25).filter((x) => x * dir > 0);
      const lane = ahead.reduce((a, b) => (Math.abs(b - car.targetX) < Math.abs(a - car.targetX) ? b : a));
      if (car.signal === 0) {
        const step = 1.3 * dt;
        car.targetX = lane;
        car.x += Math.max(-step, Math.min(step, lane - car.x));
      } else car.targetX = lane;
    }
    let gap = Infinity;
    let leadSpeed = 0;
    const blockedIn = (x: number, ahead: number, behind: number) => {
      for (const o of this.traffic) {
        if (o === car || o.s < -5000 || Math.sign(o.speed) !== dir) continue;
        if (Math.abs(o.x - x) > 1.6 && Math.abs(o.targetX - x) > 1.6) continue;
        const d = (o.s - car.s) * dir;
        if (d > -behind && d < ahead) return true;
      }
      return false;
    };
    for (const o of this.traffic) {
      if (o === car || o.s < -5000 || Math.sign(o.speed) !== dir || (Math.abs(o.x - car.x) > 1.6 && !merging)) continue;
      const d = (o.s - car.s) * dir - (o.length + car.length) / 2;
      if ((d > -1 || (merging && (o.s - car.s) * dir > 0)) && d < gap) {
        gap = d;
        leadSpeed = Math.abs(o.speed);
      }
    }
    let want = car.cruise;
    if (gap < 40) want = Math.min(want, leadSpeed + (gap - 10) * 0.45);
    const v = Math.abs(car.speed);
    const nv = want < v ? Math.max(want, v - 6 * dt) : Math.min(want, v + 1.8 * dt);
    car.brake += ((want < v - 0.3 ? 1 : 0) - car.brake) * Math.min(1, dt * 8);
    car.speed = dir * Math.max(0, nv);

    // Lane changes: overtake a slow car ahead, or now and then just move over.
    car.laneT -= dt;
    if (car.signal === 0 && car.laneT <= 0 && Math.abs(car.x - car.targetX) < 0.05) {
      const other = ours.find((l) => Math.abs(l - car.x) > 1);
      const wants = (gap < 30 && leadSpeed < car.cruise - 2) || this.rng.next() < 0.08;
      if (other !== undefined && wants && !blockedIn(other, 30, 18)) {
        car.targetX = other;
        car.signal = Math.sign(other - car.x) * dir;
        car.signalT = 1.3;
      }
      car.laneT = this.rng.range(3, 9);
    }
    if (car.signal !== 0) {
      car.signalT -= dt;
      if (car.signalT <= 0) {
        const step = 1.3 * dt;
        car.x += Math.max(-step, Math.min(step, car.targetX - car.x));
        if (Math.abs(car.x - car.targetX) < 0.02) {
          car.x = car.targetX;
          car.signal = 0;
        }
      }
    }
  }

  step(dt: number, playerControls: Controls) {
    this.time += dt;
    const racing = this.time >= 0;
    const player = this.player;

    // Offline both of these are you.
    const people = this.racers();
    const last = Math.min(...people.map((r) => r.s));
    const first = Math.max(...people.map((r) => r.s));
    for (const car of this.traffic) {
      if (car.s > -5000 && this.authority) this.driveCar(car, dt);
      car.s += car.speed * dt;
      // Recycle cars that fall well behind everyone or drift too far ahead.
      if (car.s < -5000 || !this.authority) continue; // parked off the track, or someone else's to manage
      if (car.s - last < -120 || car.s - first > 1600 || car.s > this.track.finishLine + 200) {
        let at = first + this.rng.range(500, 1500);
        // Most cars that would join on a narrow street join elsewhere.
        for (let i = 0; i < 2 && this.track.widths && this.track.lanes(at).length < 4; i++) at = first + this.rng.range(500, 1500);
        // No fresh traffic in the finish straight: park the car out of play instead.
        if (at > this.track.finishLine - 150) { car.s = -10000; car.speed = 0; continue; }
        Object.assign(car, this.spawnCar(at));
      }
    }

    if (racing && this.authority) this.updateCop(dt);
    for (const r of this.riders) {
      if (!racing) break;
      if (r.isCop && this.copPhase !== 'chasing' && !this.busted) continue;
      if (!this.owns(r)) {
        this.followNet(r, dt);
        continue;
      }
      const c = r.isPlayer ? playerControls : aiControls(this, r);
      this.stepRider(r, r.state === 'riding' ? c : NO_CONTROLS, dt);
    }

    if (racing) this.resolveRiderBumps();
    if (player.state === 'finished' || player.state === 'wrecked') this.over = true;
  }

  /**
   * A rider someone else simulates: keep them moving the way they last said, and ease out the
   * difference when the next word comes, so they neither freeze nor jump between updates.
   */
  private followNet(r: Rider, dt: number) {
    const n = r.net;
    if (!n) return;
    n.age += dt;
    r.invulnerable = Math.max(0, r.invulnerable - dt);
    if (r.attack && (r.attack.t += dt) > 0.35) r.attack = null;
    if (r.state === 'crashed') this.tumble(r, dt);
    if (r.state === 'crashed') n.speed *= Math.exp(-2.2 * dt);
    else if (r.state === 'finished') n.speed = Math.max(0, n.speed - 18 * dt);
    // Gone quiet: roll to a stop, and leave them be.
    else if (n.age > 0.8) n.speed = Math.max(0, n.speed - 20 * dt);
    if (n.age > 1.5) r.invulnerable = 1;
    const edge = this.track.edge(r.s);
    n.s = Math.min(this.track.length - 20, n.s + n.speed * dt);
    if (n.age < 0.35) n.x = Math.max(-edge, Math.min(edge, n.x + n.dx * dt));
    const k = 1 - Math.exp(-10 * dt);
    r.speed += (n.speed - r.speed) * k;
    r.s += n.speed * dt;
    if (Math.abs(n.s - r.s) > 25) Object.assign(r, { s: n.s, x: n.x });
    r.s += (n.s - r.s) * k;
    r.x += n.age < 0.35 ? n.dx * dt : 0;
    r.x += (n.x - r.x) * k;
    r.lean += (n.lean - r.lean) * k;
    r.yaw += (n.yaw - r.yaw) * k;
  }

  private stepRider(r: Rider, c: Controls, dt: number) {
    if (r.state === 'finished') {
      r.speed = Math.max(0, r.speed - 18 * dt);
      r.s = Math.min(this.track.length - 20, r.s + r.speed * dt);
      r.lean *= 0.9;
      r.yaw *= 0.9;
      r.turn = 0;
      return;
    }
    if (r.state === 'wrecked') return;
    if (r.state === 'crashed') return this.stepCrashed(r, dt);

    r.invulnerable = Math.max(0, r.invulnerable - dt);
    r.attackCooldown = Math.max(0, r.attackCooldown - dt);
    r.stamina = Math.min(100, r.stamina + 2 * dt);
    if (r.attack) {
      r.attack.t += dt;
      if (r.attack.t > 0.35) r.attack = null;
    }

    const sample = this.track.sample(r.s);
    const offroad = Math.abs(r.x) > this.track.half(r.s);

    // Speed
    if (!c.nitro && r.nitro > 0.15) r.nitroLock = false;
    r.nitroOn = c.nitro && !r.nitroLock && r.nitro > 0 && c.throttle > 0;
    r.nitro = r.nitroOn ? Math.max(0, r.nitro - dt / (3 * (r.bike.nitroTank ?? 1))) : Math.min(1, r.nitro + dt / 25);
    if (r.nitroOn && r.nitro <= 0) r.nitroLock = true;
    const top = (offroad ? OFFROAD_TOP : r.bike.top * r.skill) + (r.nitroOn ? NITRO_BONUS : 0);
    if (c.throttle > 0 && r.speed < top) {
      r.speed += (ACCEL * r.bike.accel + (r.nitroOn ? 10 : 0)) * c.throttle * (1 - (r.speed / top) ** 2) * dt;
    }
    r.speed -= (BRAKE * r.bike.brake * c.brake + DRAG + (r.speed > top ? 12 : 0)) * dt;
    r.speed = Math.max(0, r.speed);

    // Steering, as on a real bike: the stick tips the bike over, the lean pushes it sideways, and that
    // swings its heading. To run straight again it has to stand up or lean the other way.
    // Bends push riders outward.
    const grip = 1 - Math.min(0.35, r.speed / 260);
    // A bike only moves sideways when it is rolling: none at a standstill, full from about 30 km/h.
    const rolling = Math.min(1, r.speed / 8);
    // It can only cut across the road as steeply as it points: slow bikes move sideways slowly.
    const most = Math.min(STEER_SPEED * r.bike.steer * grip, r.speed * 0.35);
    const push = TURN_PUSH * r.bike.steer * grip * rolling;
    const wantTurn = Math.max(-push, Math.min(push, (c.steer * most - r.vx) * 4.5));
    r.turn += (wantTurn - r.turn) * Math.min(1, dt * ROLL_RATE * r.bike.steer);
    r.vx += r.turn * dt;
    const drift = sample.curve * r.speed * r.speed * DRIFT;
    r.x += (r.vx - drift) * dt;
    // Roll that balances the push of steering plus the push of following the bend.
    const roll = Math.atan((r.turn + sample.curve * r.speed * r.speed) / LEAN_GRAVITY) / MAX_LEAN;
    r.lean += (Math.max(-1, Math.min(1, roll)) - r.lean) * Math.min(1, dt * 14);
    r.yaw = Math.atan2(r.vx - drift, Math.max(r.speed, 6));

    // Hard edge: rocks and rails beyond the gravel.
    const edge = this.track.edge(r.s);
    if (Math.abs(r.x) > edge) {
      // Where a street narrows the kerb eases you back in, unless you steer at it.
      const eased = edge < this.track.edge(r.s - 6) - 0.05 && Math.sign(r.x) * (r.vx - drift) < 1.5;
      r.x = Math.sign(r.x) * edge;
      if (r.speed > 18 && !eased) this.crashRider(r, 'edge', 10);
      else r.vx = 0;
    }

    r.s += r.speed * dt;

    for (const [from, to] of this.track.strips) {
      if (r.s < from || r.s > to || Math.abs(r.x) > POST + 0.35) continue;
      // Riding into the end of the strip is a crash; brushing its side only scrapes.
      const headOn = r.s - from < r.speed * dt * 2;
      r.x = Math.sign(r.x || 1) * (POST + 0.36);
      r.vx = 0;
      if (headOn && r.speed > 12) this.crashRider(r, 'edge', 10);
      else r.speed *= 1 - 0.5 * dt;
    }

    // Traffic
    if (r.invulnerable <= 0) {
      for (const car of this.traffic) {
        const ds = car.s - r.s;
        if (Math.abs(ds) < car.length / 2 + 1 && Math.abs(car.x - r.x) < car.width / 2 + 0.35) {
          const closing = Math.abs(r.speed - car.speed);
          this.crashRider(r, 'traffic', 8 + closing * 0.22);
          break;
        }
      }
    }

    // Combat
    if ((c.punch || c.kick) && r.attackCooldown <= 0 && r.state === 'riding') this.attack(r, c.kick ? 'kick' : 'punch', c.steer);

    // Finish
    if (r.state === 'riding' && !r.isCop && r.s >= this.track.finishLine) {
      r.state = 'finished';
      r.finishTime = this.time;
      r.place = ++this.finishedCount;
      this.events.push({ type: 'finish', rider: r.id, place: r.place });
    }
  }

  private attack(r: Rider, kind: 'punch' | 'kick', steer: number) {
    const reach = r.weapon === 'none' ? 1.9 : 2.6;
    // Pick the closest rider alongside; with nobody there, swing towards the steer side.
    let target: Rider | null = null;
    let best = Infinity;
    for (const o of this.riders) {
      if (o === r || o.state !== 'riding') continue;
      const ds = Math.abs(o.s - r.s);
      const dx = Math.abs(o.x - r.x);
      if (ds < 2.4 && dx < reach && dx > 0.3 && ds + dx < best) {
        best = ds + dx;
        target = o;
      }
    }
    const side = (target ? Math.sign(target.x - r.x) || 1 : Math.sign(steer) || 1) as -1 | 1;
    r.attack = { kind, side, t: 0 };
    r.attackCooldown = kind === 'kick' ? 0.75 : 0.45;
    this.events.push({ type: 'swing', attacker: r.id, kind, side });
    if (!target || target.invulnerable > 0) return;

    const mult = r.weapon === 'club' ? 1.8 : r.weapon === 'chain' ? 1.5 : 1;
    const dmg = (kind === 'kick' ? 15 : 9) * mult;
    const shove = kind === 'kick' ? side * 5 * r.bike.mass : 0;
    this.events.push({ type: 'hit', attacker: r.id, target: target.id, kind, weapon: r.weapon, damage: dmg, shove });
    // Online, the screen that runs the target takes it from here.
    if (this.owns(target)) this.takeHit(target, r, dmg, shove);
  }

  takeHit(target: Rider, r: Rider, dmg: number, shove: number) {
    if (target.state !== 'riding' || target.invulnerable > 0) return;
    // Armour bought in the shop softens blows as well as crashes.
    target.stamina -= dmg * (target.bike.armour / BIKES[target.bike.kind].armour);
    // A kick shoves a light bike much further than a heavy one.
    target.vx += shove / target.bike.mass;
    if (r.human) target.grudge = Math.min(1, target.grudge + 0.25);
    if (target.stamina <= 0) {
      if (target.weapon !== 'none' && r.weapon === 'none') {
        const weapon = target.weapon;
        target.weapon = 'none';
        if (this.owns(r)) r.weapon = weapon;
        this.events.push({ type: 'weapon', rider: r.id, weapon });
      }
      this.crashRider(target, 'knockdown', 6);
    }
  }

  private crashRider(r: Rider, cause: 'traffic' | 'edge' | 'knockdown', damage: number) {
    if (r.state !== 'riding') return;
    r.state = 'crashed';
    r.crashTimer = CRASH_TIME;
    r.crashCause = cause;
    r.damage = Math.min(100, r.damage + damage * r.bike.armour);
    r.attack = null;
    r.crash = { x: r.x, s: r.s, vx: r.vx * 0.5 + (this.rng.next() - 0.5) * 6, vs: r.speed * 0.45, spin: 6 + this.rng.next() * 6, t: 0 };
    this.events.push({ type: 'crash', rider: r.id, cause });
  }

  /** The thrown rider slides and slows. */
  private tumble(r: Rider, dt: number) {
    const k = r.crash;
    k.t += dt;
    k.vs *= Math.exp(-2.5 * dt);
    k.vx *= Math.exp(-2.5 * dt);
    k.s += k.vs * dt;
    k.x += k.vx * dt;
  }

  private stepCrashed(r: Rider, dt: number) {
    // The bike slides on; the rider tumbles separately and then runs back.
    r.speed *= Math.exp(-2.2 * dt);
    r.s += r.speed * dt;
    r.lean += (1.4 * Math.sign(r.lean || 1) - r.lean) * Math.min(1, dt * 6);
    this.tumble(r, dt);
    r.crashTimer -= dt;
    if (r.crashTimer > 0) return;

    if (r.damage >= 100) {
      r.state = 'wrecked';
      this.events.push({ type: 'wrecked', rider: r.id });
      return;
    }
    r.state = 'riding';
    r.x = this.onRoad(r.s, r.x);
    r.vx = 0;
    r.lean = 0;
    r.turn = 0;
    r.yaw = 0;
    r.speed = 4;
    r.stamina = Math.max(r.stamina, 55);
    r.invulnerable = 1.5;
  }

  private resolveRiderBumps() {
    const rs = this.riders;
    for (let i = 0; i < rs.length; i++) {
      for (let j = i + 1; j < rs.length; j++) {
        const a = rs[i]!;
        const b = rs[j]!;
        if (a.state !== 'riding' || b.state !== 'riding') continue;
        if ((a.net?.age ?? 0) > 1.5 || (b.net?.age ?? 0) > 1.5) continue; // lost touch with them
        if ((a.isCop || b.isCop) && this.copPhase !== 'chasing') continue;
        if (Math.abs(a.s - b.s) < 2 && Math.abs(a.x - b.x) < 0.9) {
          // The lighter machine gets moved more.
          const push = 0.9 - Math.abs(a.x - b.x);
          const share = b.bike.mass / (a.bike.mass + b.bike.mass);
          const dir = Math.sign(a.x - b.x) || 1;
          if (this.owns(a)) a.x += dir * push * share;
          if (this.owns(b)) b.x -= dir * push * (1 - share);
        }
      }
    }
  }
}
