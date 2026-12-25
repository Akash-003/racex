import { BIKES, CAR_DIMS, CAR_KINDS, type RaceSim } from '../sim/sim';
import { LANES } from '../sim/track';
import type { Rider, RiderState, SimEvent, Weapon } from '../sim/types';
import type { Message, Room } from './room';

// Keeps one race the same on every screen. Everyone simulates their own bike, so steering never
// waits for the network, and says where it is 20 times a second. One player at a time, the
// "authority", also runs the traffic, the computer rivals and the police for everybody; if they
// leave or their phone sleeps, the next player carries on from what they last saw.

const RIDER_EVERY = 0.05;
const WORLD_EVERY = 0.125;
const PING_EVERY = 0.5;
/** Quiet for this long, the authority is replaced. */
const TAKEOVER_MS = 1500;
/** Start without anyone who is not ready after this long. */
const WAIT_MS = 10000;

const STATES: RiderState[] = ['riding', 'crashed', 'finished', 'wrecked'];
const WEAPONS: Weapon[] = ['none', 'chain', 'club'];
const CAUSES = ['traffic', 'edge', 'knockdown'] as const;
const PHASES = ['waiting', 'chasing', 'gone'] as const;

const round = (v: number, places: number) => {
  const f = 10 ** places;
  return Math.round(v * f) / f;
};
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** A rider as numbers: small, and easy to check on arrival. */
function packRider(r: Rider, drift: number): number[] {
  const out = [
    r.id, round(r.s, 2), round(r.x, 3), round(r.speed, 2), round(r.vx, 2), round(r.vx - drift, 2), round(r.turn, 1), round(r.lean, 3), round(r.yaw, 3),
    Math.round(r.stamina), Math.round(r.damage), round(r.nitro, 2), r.nitroOn ? 1 : 0, r.invulnerable > 0 ? 1 : 0, WEAPONS.indexOf(r.weapon), STATES.indexOf(r.state),
  ];
  if (r.state === 'finished') out.push(round(r.finishTime, 3));
  if (r.state === 'crashed' || r.state === 'wrecked') {
    const k = r.crash;
    out.push(CAUSES.indexOf(r.crashCause), round(k.x, 2), round(k.s, 2), round(k.vx, 2), round(k.vs, 2), round(k.spin, 1), round(k.t, 2), round(r.crashTimer, 2));
  }
  return out;
}
const RIDER_LENGTH = 16;

const isNumbers = (a: unknown): a is number[] => Array.isArray(a) && a.every((v) => typeof v === 'number' && Number.isFinite(v));

export class RaceLink {
  /** Waiting for everyone to have the race on screen. */
  held = true;
  private epoch = 1;
  private boss = 0; // seat of the authority
  private lastWorld = performance.now();
  private heard: number[];
  private lastSeq = new Map<string, number>();
  private lastEvent = new Map<string, Set<number>>();
  private out = new Set<string>();
  private ready = new Set<string>();
  private readonly began = performance.now();
  private seq = 0;
  private riderT = 0;
  private worldT = 0;
  private pingT = 0;
  private offsets: { rtt: number; offset: number }[] = [];
  private lastFrame = performance.now();
  private closed = false;

  constructor(
    private room: Room,
    readonly sim: RaceSim,
    /** Member id of each person, by seat. */
    private seats: string[],
    private me: number,
    /** Tells this race's messages from the last one's. */
    private id: number,
    private onLeft: (r: Rider) => void,
  ) {
    this.heard = seats.map(() => performance.now());
    sim.authority = me === 0;
    this.ready.add(room.me);
    room.onRace = (m, from) => this.receive(m, from);
    room.send({ k: 'ready', id });
  }

  /** People who are still in this race. */
  private here(seat: number) {
    const id = this.seats[seat]!;
    return seat === this.me || (this.room.present(id) && !this.out.has(id));
  }

  /** Leave the race but stay in the room. The next player takes over anything this one ran. */
  close() {
    if (this.closed) return;
    this.closed = true;
    this.room.send({ k: 'out', id: this.id });
    this.room.onRace = () => {};
  }

  /** Call once a frame, after the simulation has moved. */
  update(dt: number) {
    const now = performance.now();
    const { sim } = this;
    // This page was asleep: give the others a moment to be heard before judging them.
    if (now - this.lastFrame > 700) {
      this.lastWorld = now;
      this.heard.fill(now);
      this.offsets.length = 0;
    }
    this.lastFrame = now;

    this.seats.forEach((_, i) => {
      const r = sim.riders[i]!;
      const gone = !this.here(i);
      if (gone && !r.gone && r.state === 'riding') this.onLeft(r);
      r.gone = gone;
      // The computer rides on at a middling pace.
      r.skill = gone ? 0.93 : 1;
    });

    if (this.held) {
      if (this.me === this.first()) {
        const all = this.seats.every((id, i) => !this.here(i) || this.ready.has(id));
        if (all || now - this.began > WAIT_MS) {
          this.held = false;
          this.room.send({ k: 'go', id: this.id });
        }
      } else if (now - this.began > WAIT_MS + 5000) this.held = false;
      this.lastWorld = now;
      return;
    }

    this.handOver(now);
    this.followClock(dt);

    this.riderT += dt;
    if (this.riderT >= RIDER_EVERY) {
      this.riderT = Math.min(RIDER_EVERY, this.riderT - RIDER_EVERY);
      const riders = sim.riders.filter((r) => sim.owns(r) && !(r.isCop && r.s < -1000));
      this.room.send({ k: 's', id: this.id, n: ++this.seq, t: round(sim.time, 3), r: riders.map((r) => packRider(r, this.drift(r))) }, true);
    }
    this.worldT += dt;
    if (sim.authority && this.worldT >= WORLD_EVERY) {
      this.worldT = 0;
      this.sendWorld();
    }
  }

  /** Tell the others about blows struck here. Call before the events are used up. */
  shareEvents() {
    const mine = this.sim.events.filter((e) => !e.remote && (e.type === 'swing' || e.type === 'hit' || e.type === 'weapon'));
    if (mine.length) this.room.send({ k: 'e', id: this.id, n: ++this.seq, l: mine });
  }

  private first() {
    return this.seats.findIndex((_, i) => this.here(i));
  }

  private handOver(now: number) {
    const away = !this.here(this.boss);
    if (this.sim.authority || (!away && now - this.lastWorld < TAKEOVER_MS)) return;
    const next = this.seats.findIndex((_, i) => this.here(i) && (i === this.me || (i !== this.boss && now - this.heard[i]! < 1000)));
    if (next !== this.me) return;
    this.epoch++;
    this.setBoss(this.me);
    this.sendWorld();
  }

  private setBoss(seat: number) {
    const { sim } = this;
    const mine = seat === this.me;
    if (mine && !sim.authority) {
      // Pick up where the last one left off.
      for (const car of sim.traffic) {
        car.targetX = LANES.reduce((a, b) => (Math.abs(b - car.x) < Math.abs(a - car.x) ? b : a));
        car.cruise = Math.max(Math.abs(car.speed), CAR_DIMS[car.kind][2]);
        car.signalT = 0;
      }
      for (const r of sim.riders) if (!r.human) r.targetX = r.x;
    }
    this.boss = seat;
    sim.authority = mine;
    this.offsets.length = 0;
    this.lastWorld = performance.now();
  }

  /** Keep the race clock in step with the authority's, so everyone sees the same moment. */
  private followClock(dt: number) {
    if (this.sim.authority) return;
    this.pingT -= dt;
    if (this.pingT <= 0) {
      this.pingT = this.offsets.length < 4 ? 0.12 : PING_EVERY;
      this.room.sendTo(this.seats[this.boss]!, { k: 'ping', id: this.id, p: performance.now() }, true);
    }
    if (!this.offsets.length) return;
    const best = this.offsets.reduce((a, b) => (b.rtt < a.rtt ? b : a));
    const err = performance.now() / 1000 + best.offset - this.sim.time;
    this.sim.time += Math.abs(err) > 0.4 ? err : err * Math.min(1, dt * 2);
  }

  private drift(r: Rider) {
    // Bends push riders outward: part of how they really move across the road.
    return r.state === 'riding' ? r.vx + Math.tan(-r.yaw) * Math.max(r.speed, 6) : r.vx;
  }

  private sendWorld() {
    const { sim } = this;
    const cars: number[] = [];
    for (const c of sim.traffic) cars.push(Math.round(c.s * 10), Math.round(c.x * 100), Math.round(c.speed * 10), CAR_KINDS.indexOf(c.kind) * 0x1000000 + c.color, (c.brake > 0.5 ? 1 : 0) + (c.signal + 1) * 2);
    this.room.send({ k: 'w', id: this.id, n: ++this.seq, e: this.epoch, t: round(sim.time, 3), c: [PHASES.indexOf(sim.copPhase), round(sim.copTimer, 1), sim.quarry.id, sim.busted ? 1 : 0], tr: cars }, true);
  }

  private receive(m: Message, from: string) {
    if (this.closed || m.id !== this.id) return;
    const seat = this.seats.indexOf(from);
    if (seat < 0) return;
    const now = performance.now();
    this.heard[seat] = now;
    switch (m.k) {
      case 'ready':
        this.ready.add(from);
        // They may have joined the wait after the start was called.
        if (!this.held) this.room.sendTo(from, { k: 'go', id: this.id });
        return;
      case 'go':
        this.held = false;
        this.lastWorld = now;
        return;
      case 'out':
        this.out.add(from);
        return;
      case 'ping':
        if (this.sim.authority && !this.held) this.room.sendTo(from, { k: 'pong', id: this.id, p: m.p, t: this.sim.time }, true);
        return;
      case 'pong': {
        if (seat !== this.boss || !isNumbers([m.p, m.t])) return;
        const rtt = now - (m.p as number);
        if (rtt < 0 || rtt > 3000) return;
        this.offsets.push({ rtt, offset: (m.t as number) + rtt / 2000 - now / 1000 });
        if (this.offsets.length > 10) this.offsets.shift();
        return;
      }
      case 'e': {
        const seen = this.lastEvent.get(from) ?? new Set<number>();
        this.lastEvent.set(from, seen);
        if (typeof m.n !== 'number' || seen.has(m.n) || !Array.isArray(m.l)) return;
        seen.add(m.n);
        for (const e of m.l as SimEvent[]) this.applyEvent(e, seat);
        return;
      }
      case 's':
      case 'w': {
        // These can overtake each other: an older one has nothing to add.
        const key = from + m.k;
        if (typeof m.n !== 'number' || typeof m.t !== 'number' || m.n <= (this.lastSeq.get(key) ?? 0)) return;
        this.lastSeq.set(key, m.n);
        this.held = false;
        if (m.k === 'w') this.applyWorld(m, seat);
        else if (Array.isArray(m.r)) for (const r of m.r) if (isNumbers(r) && r.length >= RIDER_LENGTH) this.applyRider(r, seat, clamp(this.sim.time - m.t, 0, 0.5));
      }
    }
  }

  /** Whether that player may speak for that rider. */
  private speaksFor(seat: number, r: Rider) {
    return r.id === seat || (seat === this.boss && (!r.human || !!r.gone));
  }

  private applyRider(d: number[], seat: number, age: number) {
    const { sim } = this;
    const r = sim.riders[d[0]!];
    if (!r || sim.owns(r) || !this.speaksFor(seat, r)) return;
    const [, s, x, speed, vx, dx, turn, lean, yaw, stamina, damage, nitro, nitroOn, safe, weapon, state] = d as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number];
    // They have moved on since they sent this.
    r.net = { s: s + speed * age, x: x + dx * Math.min(age, 0.3), speed, dx, lean, yaw, age: 0 };
    Object.assign(r, { vx, turn, stamina, damage, nitro, nitroOn: !!nitroOn, invulnerable: safe ? 0.2 : 0, weapon: WEAPONS[weapon] ?? 'none' });
    const next = STATES[state] ?? 'riding';
    if (next === r.state) return;
    // A finish or a wreck is final; a late message can't undo it.
    if (r.state === 'finished' || r.state === 'wrecked') return;
    const extra = d.slice(RIDER_LENGTH);
    if ((next === 'crashed' || next === 'wrecked') && r.state === 'riding') {
      const [cause = 0, kx = x, ks = s, kvx = 0, kvs = 0, spin = 6, t = 0, timer = 2] = extra;
      r.attack = null;
      r.crashCause = CAUSES[cause] ?? 'traffic';
      r.crash = { x: kx, s: ks, vx: kvx, vs: kvs, spin, t };
      r.crashTimer = timer;
      sim.events.push({ type: 'crash', rider: r.id, cause: r.crashCause, remote: true });
    }
    r.state = next;
    if (next === 'wrecked') sim.events.push({ type: 'wrecked', rider: r.id, remote: true });
    if (next === 'finished') {
      r.finishTime = extra[0] ?? sim.time;
      this.rank();
      sim.events.push({ type: 'finish', rider: r.id, place: r.place, remote: true });
    }
  }

  /** Places go by time, not by whose message came first. */
  rank() {
    const done = this.sim.riders.filter((r) => r.state === 'finished' && !r.isCop).sort((a, b) => a.finishTime - b.finishTime || a.id - b.id);
    done.forEach((r, i) => (r.place = i + 1));
    this.sim.finishedCount = done.length;
  }

  private applyWorld(m: Message, seat: number) {
    const { sim } = this;
    const epoch = m.e as number;
    if (typeof epoch !== 'number' || epoch < this.epoch || (epoch === this.epoch && seat > this.boss) || !isNumbers(m.c) || !isNumbers(m.tr)) return;
    this.epoch = epoch;
    if (seat !== this.boss) this.setBoss(seat);
    this.lastWorld = performance.now();
    const age = clamp(sim.time - (m.t as number), 0, 0.5);
    const cars = m.tr;
    sim.traffic.forEach((car, i) => {
      const o = i * 5;
      if (o + 4 >= cars.length) return;
      const speed = cars[o + 2]! / 10;
      const s = cars[o]! / 10 + speed * age;
      const x = cars[o + 1]! / 100;
      const kind = CAR_KINDS[Math.floor(cars[o + 3]! / 0x1000000)] ?? 'sedan';
      const jump = Math.abs(s - car.s) > 20;
      const [length, width] = CAR_DIMS[kind];
      Object.assign(car, {
        s: jump ? s : car.s + (s - car.s) * 0.5,
        x: jump ? x : car.x + (x - car.x) * 0.6,
        speed, kind, length, width,
        color: cars[o + 3]! % 0x1000000,
        brake: cars[o + 4]! & 1,
        signal: (cars[o + 4]! >> 1) - 1,
      });
    });

    const [phase, timer, quarry, busted] = m.c as [number, number, number, number];
    const was = sim.copPhase;
    const caught = !!busted && !sim.busted;
    sim.copPhase = PHASES[phase] ?? 'gone';
    sim.copTimer = timer;
    sim.busted = !!busted;
    sim.quarry = sim.riders[quarry] ?? sim.quarry;
    const p = sim.quarry;
    if (caught) {
      if (sim.owns(p)) {
        p.state = 'wrecked';
        p.speed = 0;
      }
      sim.events.push({ type: 'cop', phase: 'busted', rider: p.id, remote: true });
    } else if (was === 'waiting' && sim.copPhase === 'chasing') {
      sim.cop.bike.top = BIKES.super.top;
      sim.events.push({ type: 'cop', phase: 'chase', rider: p.id, remote: true });
    } else if (was === 'chasing' && sim.copPhase === 'gone' && p.state === 'riding') sim.events.push({ type: 'cop', phase: 'lost', rider: p.id, remote: true });
    if (sim.copPhase === 'gone' && !sim.busted) sim.cop.s = -2000;
  }

  private applyEvent(e: SimEvent, seat: number) {
    const { sim } = this;
    if (!e || typeof e !== 'object') return;
    if (e.type === 'swing') {
      const r = sim.riders[e.attacker];
      if (!r || !this.speaksFor(seat, r)) return;
      r.attack = { kind: e.kind === 'kick' ? 'kick' : 'punch', side: e.side === 1 ? 1 : -1, t: 0 };
      sim.events.push({ ...e, remote: true });
    } else if (e.type === 'hit') {
      const r = sim.riders[e.attacker];
      const target = sim.riders[e.target];
      if (!r || !target || !this.speaksFor(seat, r) || !isNumbers([e.damage, e.shove])) return;
      if (sim.owns(target)) sim.takeHit(target, r, clamp(e.damage, 0, 40), clamp(e.shove, -10, 10));
      sim.events.push({ ...e, remote: true });
    } else if (e.type === 'weapon') {
      const r = sim.riders[e.rider];
      if (!r || !WEAPONS.includes(e.weapon)) return;
      if (sim.owns(r)) r.weapon = e.weapon;
      sim.events.push({ ...e, remote: true });
    }
  }
}
