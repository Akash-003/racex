// Races several players against each other over a pretend bad network, without browsers, and measures
// how far apart their screens get. Also: the player running the rivals leaves, or their page sleeps.
// npx tsx tools/nettest.ts
import { RaceLink } from '../src/net/race';
import type { Message, Room } from '../src/net/room';
import { aiControls } from '../src/sim/ai';
import { RaceSim } from '../src/sim/sim';
import { TRACKS } from '../src/sim/track';

let clock = 1000; // ms
performance.now = () => clock;

function race(label: string, o: { people: number; delay: number; jitter: number; loss: number; leave?: [number, number]; sleep?: [number, number, number]; seed: number }) {
  const ids = Array.from({ length: o.people }, (_, i) => `p${i}`);
  const queue: { at: number; to: string; from: string; m: string }[] = [];
  const left = new Set<string>();
  const lastReliable = new Map<string, number>();
  let bytes = 0;
  const post = (from: string, to: string, m: Message, fast = false) => {
    if (left.has(from) || (fast && Math.random() < o.loss)) return;
    let at = clock + o.delay + Math.random() * o.jitter;
    if (!fast) {
      // Reliable: resent when lost, and always in order.
      if (Math.random() < o.loss) at += 200;
      at = Math.max(at, (lastReliable.get(from + to) ?? 0) + 0.01);
      lastReliable.set(from + to, at);
    }
    const text = JSON.stringify(m);
    if (from === 'p0') bytes += text.length;
    queue.push({ at, to, from, m: text });
  };
  const track = TRACKS[o.seed % TRACKS.length]!.build();
  const clients = ids.map((id, me) => {
    const sim = new RaceSim(track, o.seed, 'super', undefined, 'normal', { players: ids.map((n, i) => ({ name: n, bike: (['super', 'naked', 'tourer'] as const)[i % 3]! })), me });
    const room = {
      me: id,
      onRace: (_m: Message, _f: string) => {},
      present: (x: string) => !left.has(x),
      send: (m: Message, fast?: boolean) => ids.forEach((x) => x !== id && post(id, x, m, fast)),
      sendTo: (x: string, m: Message, fast?: boolean) => post(id, x, m, fast),
    };
    return { id, sim, room, link: null as unknown as RaceLink, hits: 0, ev: {} as Record<string, number>, places: [] as string[] };
  });
  clients.forEach((c, me) => (c.link = new RaceLink(c.room as unknown as Room, c.sim, ids, me, o.seed, () => {})));
  const gapS: number[] = [], gapX: number[] = [], gapCar: number[] = [], gapT: number[] = [];
  let bosses = 0, frames = 0, jumps = 0;
  const prevS = clients.map((c) => c.sim.riders.map((r) => r.s));
  for (let f = 0; f < 60 * 260; f++) {
    clock += 1000 / 60;
    queue.sort((a, b) => a.at - b.at);
    while (queue.length && queue[0]!.at <= clock) {
      const q = queue.shift()!;
      if (!left.has(q.to)) clients.find((c) => c.id === q.to)!.room.onRace(JSON.parse(q.m), q.from);
    }
    const t = f / 60;
    if (o.leave && t > o.leave[1]) left.add(ids[o.leave[0]]!);
    const awake = clients.filter((c, i) => !left.has(c.id) && !(o.sleep && i === o.sleep[0] && t > o.sleep[1] && t < o.sleep[2]));
    for (const c of awake) {
      const i = clients.indexOf(c);
      if (!c.link.held) {
        c.sim.player.grudge = 0; // or two robots stop to stare each other down
        const ctl = aiControls(c.sim, c.sim.player);
        // Riders with a grudge against everyone.
        if (Math.random() < 0.05) ctl.punch = true;
        if (Math.random() < 0.02) ctl.kick = true;
        c.sim.step(1 / 60, c.sim.player.state === 'riding' ? ctl : { ...ctl, punch: false, kick: false });
      }
      c.link.shareEvents();
      c.link.update(1 / 60);
      for (const e of c.sim.events.splice(0)) c.ev[e.type + (e.type === 'cop' ? e.phase : '')] = (c.ev[e.type + (e.type === 'cop' ? e.phase : '')] ?? 0) + 1;
      c.sim.riders.forEach((r, k) => {
        if (!r.isCop && r.id !== i && Math.abs(r.s - prevS[i]![k]!) > 4) jumps++;
        prevS[i]![k] = r.s;
      });
    }
    if (awake.length > 1 && awake.every((c) => c.sim.time > 0)) {
      frames++;
      const auth = awake.filter((c) => c.sim.authority);
      if (auth.length !== 1) bosses++;
      if (f % 6 === 0)
        for (const owner of awake) for (const r of owner.sim.riders) {
          if (r.isCop || !owner.sim.owns(r) || r.state !== 'riding') continue;
          for (const other of awake) if (other !== owner && other.sim.riders[r.id]!.state === 'riding') {
            gapS.push(Math.abs(other.sim.riders[r.id]!.s - r.s));
            gapX.push(Math.abs(other.sim.riders[r.id]!.x - r.x));
          }
        }
      if (auth.length === 1 && f % 6 === 0) for (const c of awake) if (c !== auth[0]) {
        gapT.push(Math.abs(c.sim.time - auth[0]!.sim.time) * 1000);
        c.sim.traffic.forEach((car, k) => { const a = auth[0]!.sim.traffic[k]!; if (a.s > -5000 && car.s > -5000) gapCar.push(Math.abs(car.s - a.s)); });
      }
    }
  }
  const q = (a: number[], p: number) => (a.sort((x, y) => x - y)[Math.floor(a.length * p)] ?? 0).toFixed(2);
  console.log(`\n${label}`);
  console.log(`  apart along the road: median ${q(gapS, 0.5)} m, 95% ${q(gapS, 0.95)} m, 99% ${q(gapS, 0.99)} m   across: median ${q(gapX, 0.5)} m, 95% ${q(gapX, 0.95)} m`);
  console.log(`  traffic: median ${q(gapCar, 0.5)} m, 95% ${q(gapCar, 0.95)} m   clocks: 95% ${q(gapT, 0.95)} ms   jumps over 4 m: ${jumps}   time without exactly one authority: ${((bosses / frames) * 100).toFixed(1)}%   seat 0 sends ${(bytes / 260 / 1024).toFixed(0)} KB/s`);
  for (const c of clients) if (!left.has(c.id)) {
    c.link.rank();
    console.log(`  ${c.id} sees`, c.sim.standings().map((r) => `${r.name}${r.gone ? '*' : ''}:${r.place || `${r.state} ${Math.round(r.s)}m of ${Math.round(track.finishLine)} at ${r.speed.toFixed(0)}`}`).join(' '), JSON.stringify(c.ev));
  }
}
race('Good home network, 2 players', { people: 2, delay: 20, jitter: 10, loss: 0, seed: 11 });
race('Phones on 4G, 4 players', { people: 4, delay: 60, jitter: 40, loss: 0.03, seed: 12 });
race('Bad network, 6 players', { people: 6, delay: 120, jitter: 80, loss: 0.1, seed: 13 });
race('The player running the rivals leaves at 40 s', { people: 3, delay: 40, jitter: 20, loss: 0.01, leave: [0, 40], seed: 14 });
race('Their phone sleeps from 30 s to 50 s instead', { people: 3, delay: 40, jitter: 20, loss: 0.01, sleep: [0, 30, 50], seed: 15 });
