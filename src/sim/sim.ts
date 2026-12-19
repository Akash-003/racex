import { LANES, ROAD_HALF_WIDTH, SHOULDER, Track } from './track';
import type { Controls, Rider, SimEvent, TrafficCar, Weapon } from './types';
import { NO_CONTROLS } from './types';
import { aiControls } from './ai';

// Tuning, in metres and seconds.
export const TOP_SPEED = 70; // ~250 km/h
const NITRO_BONUS = 14;
const ACCEL = 16;
const BRAKE = 34;
const DRAG = 2.5;
const OFFROAD_TOP = 24;
const STEER_SPEED = 9; // lateral m/s at full lock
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

const RIVALS: { name: string; color: number; skill: number; aggression: number; weapon: Weapon }[] = [
  { name: 'Vex', color: 0xff3b6b, skill: 0.97, aggression: 0.8, weapon: 'chain' },
  { name: 'Juno', color: 0x36d6ff, skill: 0.95, aggression: 0.3, weapon: 'none' },
  { name: 'Brick', color: 0xffa53b, skill: 0.9, aggression: 0.95, weapon: 'club' },
  { name: 'Sable', color: 0xa86bff, skill: 0.93, aggression: 0.5, weapon: 'none' },
  { name: 'Ozzy', color: 0x7dff6b, skill: 0.88, aggression: 0.6, weapon: 'none' },
];

export class RaceSim {
  readonly riders: Rider[] = [];
  readonly traffic: TrafficCar[] = [];
  readonly events: SimEvent[] = [];
  readonly rng: Rng;
  time = -COUNTDOWN; // negative during the countdown
  finishedCount = 0;
  over = false;

  constructor(readonly track: Track, seed = 7) {
    this.rng = new Rng(seed);
    const grid = [
      { s: 34, x: 1.8 },
      { s: 34, x: 4.8 },
      { s: 27, x: 1.8 },
      { s: 27, x: 4.8 },
      { s: 20, x: 1.8 },
      { s: 20, x: 4.8 },
    ];
    const playerSlot = 3;
    let rival = 0;
    grid.forEach((g, i) => {
      const isPlayer = i === playerSlot;
      const r = isPlayer
        ? { name: 'You', color: 0xf5f5f5, skill: 1, aggression: 0, weapon: 'none' as Weapon }
        : RIVALS[rival++]!;
      this.riders.push({
        id: i,
        name: r.name,
        color: r.color,
        isPlayer,
        s: g.s,
        x: g.x,
        vx: 0,
        speed: 0,
        lean: 0,
        stamina: 100,
        damage: 0,
        nitro: 1,
        nitroOn: false,
        state: 'riding',
        crashTimer: 0,
        crash: { x: 0, s: 0, vx: 0, vs: 0, spin: 0, t: 0 },
        invulnerable: 0,
        weapon: r.weapon,
        attack: null,
        attackCooldown: 0,
        finishTime: 0,
        place: 0,
        skill: r.skill,
        aggression: r.aggression,
        grudge: 0,
        targetX: g.x,
      });
    });
    for (let i = 0; i < 26; i++) this.traffic.push(this.spawnCar(220 + i * 150));
  }

  get player() {
    return this.riders.find((r) => r.isPlayer)!;
  }

  get countdown() {
    return Math.max(0, -this.time);
  }

  /** Riders ordered by race position. */
  standings(): Rider[] {
    return [...this.riders].sort((a, b) => {
      if (a.place && b.place) return a.place - b.place;
      if (a.place) return -1;
      if (b.place) return 1;
      return b.s - a.s;
    });
  }

  private spawnCar(s: number): TrafficCar {
    const lane = this.rng.pick(LANES);
    const oncoming = lane < 0;
    const kind = this.rng.pick(['car', 'car', 'car', 'van', 'truck'] as const);
    const dims = { car: [4.4, 1.9], van: [5.2, 2.1], truck: [9, 2.5] }[kind];
    const base = kind === 'truck' ? 18 : 24;
    return {
      s,
      x: lane,
      speed: (oncoming ? -1 : 1) * this.rng.range(base, base + 8),
      kind,
      color: this.rng.pick([0xc9c6be, 0x2b2f3a, 0xc23b3b, 0x3b6ec2, 0xe0b84a, 0x4aa07a, 0x8a8f99]),
      length: dims[0]!,
      width: dims[1]!,
    };
  }

  step(dt: number, playerControls: Controls) {
    this.time += dt;
    const racing = this.time >= 0;
    const player = this.player;

    for (const car of this.traffic) {
      car.s += car.speed * dt;
      const rel = car.s - player.s;
      // Recycle cars that fall well behind or drift too far ahead of the player.
      if (car.s < -5000) continue; // parked off the track
      if (rel < -120 || rel > 1600 || car.s > this.track.finishLine + 200) {
        const at = player.s + this.rng.range(500, 1500);
        // No fresh traffic in the finish straight: park the car out of play instead.
        if (at > this.track.finishLine - 150) { car.s = -10000; car.speed = 0; continue; }
        Object.assign(car, this.spawnCar(at));
      }
    }

    for (const r of this.riders) {
      if (!racing) break;
      const c = r.isPlayer ? playerControls : aiControls(this, r);
      this.stepRider(r, r.state === 'riding' ? c : NO_CONTROLS, dt);
    }

    if (racing) this.resolveRiderBumps();
    if (player.state === 'finished' || player.state === 'wrecked') this.over = true;
  }

  private stepRider(r: Rider, c: Controls, dt: number) {
    if (r.state === 'finished') {
      r.speed = Math.max(0, r.speed - 18 * dt);
      r.s = Math.min(this.track.length - 20, r.s + r.speed * dt);
      r.lean *= 0.9;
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
    const offroad = Math.abs(r.x) > ROAD_HALF_WIDTH;

    // Speed
    r.nitroOn = c.nitro && r.nitro > 0.02 && c.throttle > 0;
    r.nitro = r.nitroOn ? Math.max(0, r.nitro - dt / 3) : Math.min(1, r.nitro + dt / 25);
    const top = (offroad ? OFFROAD_TOP : TOP_SPEED * r.skill) + (r.nitroOn ? NITRO_BONUS : 0);
    if (c.throttle > 0 && r.speed < top) {
      r.speed += (ACCEL + (r.nitroOn ? 10 : 0)) * c.throttle * (1 - (r.speed / top) ** 2) * dt;
    }
    r.speed -= (BRAKE * c.brake + DRAG + (r.speed > top ? 12 : 0)) * dt;
    r.speed = Math.max(0, r.speed);

    // Steering: lateral speed follows the stick; bends push riders outward.
    const grip = 1 - Math.min(0.35, r.speed / 260);
    const targetVx = c.steer * STEER_SPEED * grip;
    r.vx += (targetVx - r.vx) * Math.min(1, dt * 7);
    const drift = sample.curve * r.speed * r.speed * DRIFT;
    r.x += (r.vx - drift) * dt;
    r.lean += (Math.max(-1, Math.min(1, (r.vx - drift * 0.4) / STEER_SPEED)) - r.lean) * Math.min(1, dt * 8);

    // Hard edge: rocks and rails beyond the gravel.
    const edge = ROAD_HALF_WIDTH + SHOULDER;
    if (Math.abs(r.x) > edge) {
      r.x = Math.sign(r.x) * edge;
      if (r.speed > 18) this.crashRider(r, 'edge', 10);
      else r.vx = 0;
    }

    r.s += r.speed * dt;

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
    if (r.state === 'riding' && r.s >= this.track.finishLine) {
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
    this.events.push({ type: 'swing', attacker: r.id });
    if (!target || target.invulnerable > 0) return;

    const mult = r.weapon === 'club' ? 1.8 : r.weapon === 'chain' ? 1.5 : 1;
    const dmg = (kind === 'kick' ? 15 : 9) * mult;
    target.stamina -= dmg;
    if (kind === 'kick') target.vx += side * 5;
    if (r.isPlayer) target.grudge = Math.min(1, target.grudge + 0.25);
    this.events.push({ type: 'hit', attacker: r.id, target: target.id, kind, weapon: r.weapon });
    if (target.stamina <= 0) {
      if (target.weapon !== 'none' && r.weapon === 'none') {
        r.weapon = target.weapon;
        target.weapon = 'none';
        this.events.push({ type: 'weapon', rider: r.id, weapon: r.weapon });
      }
      this.crashRider(target, 'knockdown', 6);
    }
  }

  private crashRider(r: Rider, cause: 'traffic' | 'edge' | 'knockdown', damage: number) {
    if (r.state !== 'riding') return;
    r.state = 'crashed';
    r.crashTimer = CRASH_TIME;
    r.damage = Math.min(100, r.damage + damage);
    r.attack = null;
    r.crash = { x: r.x, s: r.s, vx: r.vx * 0.5 + (this.rng.next() - 0.5) * 6, vs: r.speed * 0.45, spin: 6 + this.rng.next() * 6, t: 0 };
    this.events.push({ type: 'crash', rider: r.id, cause });
  }

  private stepCrashed(r: Rider, dt: number) {
    // The bike slides on; the rider tumbles separately and then runs back.
    r.speed *= Math.exp(-2.2 * dt);
    r.s += r.speed * dt;
    r.lean += (1.4 * Math.sign(r.lean || 1) - r.lean) * Math.min(1, dt * 6);
    const k = r.crash;
    k.t += dt;
    k.vs *= Math.exp(-2.5 * dt);
    k.vx *= Math.exp(-2.5 * dt);
    k.s += k.vs * dt;
    k.x += k.vx * dt;
    r.crashTimer -= dt;
    if (r.crashTimer > 0) return;

    if (r.damage >= 100) {
      r.state = 'wrecked';
      this.events.push({ type: 'wrecked', rider: r.id });
      return;
    }
    r.state = 'riding';
    r.x = Math.max(-ROAD_HALF_WIDTH + 1, Math.min(ROAD_HALF_WIDTH - 1, r.x));
    r.vx = 0;
    r.lean = 0;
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
        if (Math.abs(a.s - b.s) < 2 && Math.abs(a.x - b.x) < 0.9) {
          const push = (0.9 - Math.abs(a.x - b.x)) / 2;
          const dir = Math.sign(a.x - b.x) || 1;
          a.x += dir * push;
          b.x -= dir * push;
        }
      }
    }
  }
}
