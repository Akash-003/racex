import { getRelaySockets, joinRoom, type MessageAction } from 'trystero';
import { BIKES } from '../sim/sim';
import type { BikeKind, Difficulty } from '../sim/types';

// A room of friends. Browsers connect straight to each other: public relays only introduce them,
// so there is no server of ours. One member is the host, who picks the race and starts it.

const APP_ID = 'racex-moto-combat';
/** Raise when messages change, so old and new versions don't race each other. */
const VERSION = 1;
export const MAX_PLAYERS = 6;
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 5;

export interface Member {
  id: string;
  name: string;
  bike: BikeKind;
  /** Still out on the road from the last race. */
  racing: boolean;
}

export interface RaceStart {
  seed: number;
  track: string;
  difficulty: Difficulty;
  seats: { id: string; name: string; bike: BikeKind }[];
}

/** What travels between browsers. `k` names the kind of message; the race adds its own kinds. */
export type Message = { k: string; [key: string]: unknown };

interface Hello extends Message {
  k: 'hi';
  v: number;
  name: string;
  bike: BikeKind;
  racing: boolean;
  /** When this member became host, or 0. */
  host: number;
  /** Who this member is connected to. */
  links: string[];
}

export const makeCode = () => Array.from(crypto.getRandomValues(new Uint32Array(CODE_LENGTH)), (n) => CODE_LETTERS[n % CODE_LETTERS.length]).join('');
export const cleanCode = (text: string) => text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH);
export const validCode = (code: string) => code.length === CODE_LENGTH;
export const cleanName = (text: unknown) => String(text ?? '').replace(/[\p{C}<>]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 12) || 'Rider';

type RoomApi = ReturnType<typeof joinRoom>;

export class Room {
  me = '';
  /** Everyone in the room, host first. The host's list is the one that counts. */
  members: Member[] = [];
  hostId = '';
  track = 'coast';
  difficulty: Difficulty = 'normal';
  /** The room already had six people. */
  full = false;
  /** Someone here runs another version of the game. */
  mismatch = false;
  onChange = () => {};
  onStart: (race: RaceStart) => void = () => {};
  /** Race messages. `from` is the member who wrote it. */
  onRace: (message: Message, from: string) => void = () => {};

  private api: RoomApi;
  private action: MessageAction;
  private peers = new Map<string, Hello | null>();
  /** Unordered channels that never resend: a late position is worth less than the next one. */
  private fast = new Map<string, RTCDataChannel>();
  private hostSince: number;
  private everHosted = '';
  private timer = 0;
  private racing = false;
  private closed = false;

  constructor(
    readonly code: string,
    private name: string,
    private bike: BikeKind,
    asHost: boolean,
  ) {
    this.hostSince = asHost ? Date.now() : 0;
    // Tests swap in a relay on this machine.
    const urls = (window as unknown as { __racexRelays?: string[] }).__racexRelays;
    this.api = joinRoom({ appId: APP_ID, identity: 'none', relayConfig: { warnOnRelayFailure: false, redundancy: 6, ...(urls ? { urls } : {}) } }, code);
    this.action = this.api.makeAction('m');
    this.action.onMessage((data, { peerId }) => this.receive(data as Message, peerId));
    this.api.onPeerJoin(({ peerId }) => this.join(peerId), { replay: true });
    this.api.onPeerLeave(({ peerId }) => this.drop(peerId));
    void this.api.getSelf().then((self) => {
      if (this.closed) return;
      this.me = self.peerId;
      this.hello();
      this.refresh();
    });
    this.timer = window.setInterval(() => this.hello(), 2000);
  }

  get isHost() {
    return !!this.me && this.hostId === this.me;
  }

  /** In a room with a host, and on its list. */
  get joined() {
    return !!this.me && this.members.some((m) => m.id === this.me);
  }

  /** Whether any of the relays that introduce players could be reached. */
  get online() {
    return Object.values(getRelaySockets()).some((s) => s.readyState === WebSocket.OPEN);
  }

  /** Whether a member can still be reached, directly or through the host. */
  present(id: string) {
    return id === this.me || this.peers.has(id) || this.members.some((m) => m.id === id);
  }

  update(change: { name?: string; bike?: BikeKind; racing?: boolean }) {
    if (change.name !== undefined) this.name = change.name;
    if (change.bike) this.bike = change.bike;
    if (change.racing !== undefined) this.racing = change.racing;
    this.hello();
    this.refresh();
  }

  /** Host only: the race everyone will ride. */
  choose(track: string, difficulty: Difficulty) {
    this.track = track;
    this.difficulty = difficulty;
    this.hello();
    this.refresh();
  }

  /** Host only. */
  start(seed: number) {
    const race: RaceStart = {
      seed,
      track: this.track,
      difficulty: this.difficulty,
      seats: this.members.map(({ id, name, bike }) => ({ id, name, bike })),
    };
    this.send({ k: 'start', race });
    this.onStart(race);
  }

  leave() {
    this.closed = true;
    clearInterval(this.timer);
    for (const c of this.fast.values()) c.close();
    void this.api.leave();
  }

  /** Send to everyone. `fast` messages may be lost or arrive out of order. */
  send(message: Message, fast = false) {
    for (const id of this.peers.keys()) this.sendTo(id, message, fast);
  }

  sendTo(id: string, message: Message, fast = false) {
    if (this.closed) return;
    const channel = this.fast.get(id);
    if (fast && channel?.readyState === 'open') {
      // A clogged line only gets worse with more in it.
      if (channel.bufferedAmount < 32768) channel.send(JSON.stringify(message));
      return;
    }
    if (!this.peers.has(id)) return;
    this.action.send(message as never, { target: id }).catch(() => {
      // They left while it was on its way.
    });
  }

  private join(id: string) {
    this.peers.set(id, null);
    const pc = this.api.getPeers()[id]?.connection;
    if (pc) {
      try {
        const channel = pc.createDataChannel('racex', { negotiated: true, id: 900, ordered: false, maxRetransmits: 0 });
        channel.onmessage = (e) => {
          try {
            this.receive(JSON.parse(String(e.data)) as Message, id);
          } catch {
            // Not one of ours.
          }
        };
        this.fast.set(id, channel);
      } catch {
        // The ordinary channel carries everything instead.
      }
    }
    this.hello();
    this.refresh();
  }

  private drop(id: string) {
    this.peers.delete(id);
    this.fast.get(id)?.close();
    this.fast.delete(id);
    this.refresh();
    this.hello();
  }

  private hello() {
    if (!this.me || this.closed) return;
    this.send({ k: 'hi', v: VERSION, name: this.name, bike: this.bike, racing: this.racing, host: this.isHost || !this.hostId ? this.hostSince : 0, links: [...this.peers.keys()] } satisfies Hello);
    if (this.isHost) this.send({ k: 'room', members: this.members, track: this.track, difficulty: this.difficulty });
  }

  private receive(m: Message, from: string) {
    if (this.closed || !m || typeof m !== 'object' || typeof m.k !== 'string') return;
    if (m.k === 'hi') return this.hear(m as Hello, from);
    if (m.k === 'room') {
      if (from !== this.hostId || !Array.isArray(m.members)) return;
      this.members = (m.members as Member[])
        .slice(0, MAX_PLAYERS)
        .filter((x) => typeof x?.id === 'string')
        .map((x) => ({ id: x.id, name: cleanName(x.name), bike: x.bike in BIKES ? x.bike : 'super', racing: !!x.racing }));
      this.full = this.members.length >= MAX_PLAYERS && !this.joined;
      this.track = String(m.track);
      if (['easy', 'normal', 'hard'].includes(m.difficulty as string)) this.difficulty = m.difficulty as Difficulty;
      return this.onChange();
    }
    if (m.k === 'start') {
      if (from === this.hostId) this.onStart(m.race as RaceStart);
      return;
    }
    // The host passes messages between two members who could not connect to each other.
    if (m.k === 'fwd') {
      if (from === this.hostId && typeof m.from === 'string' && !this.peers.has(m.from)) this.onRace(m.m as Message, m.from);
      return;
    }
    this.onRace(m, from);
    if (this.isHost) {
      const links = this.peers.get(from)?.links;
      if (links) for (const other of this.members) if (other.id !== from && other.id !== this.me && !links.includes(other.id)) this.sendTo(other.id, { k: 'fwd', from, m }, m.k !== 'e');
    }
  }

  private hear(m: Hello, from: string) {
    if (!this.peers.has(from)) return;
    if (m.v !== VERSION) {
      this.mismatch = true;
      return this.onChange();
    }
    this.peers.set(from, {
      ...m,
      name: cleanName(m.name),
      bike: m.bike in BIKES ? m.bike : 'super',
      host: Number(m.host) || 0,
      links: Array.isArray(m.links) ? m.links : [],
    });
    this.refresh();
  }

  /** Work out who hosts, and as host, who is in. */
  private refresh() {
    if (!this.me) return;
    const claims = [...this.peers].filter(([, h]) => h?.host).map(([id, h]) => ({ id, since: h!.host }));
    if (this.hostSince) claims.push({ id: this.me, since: this.hostSince });
    // The longest-standing host wins, so someone reloading the page can't take a room back.
    claims.sort((a, b) => a.since - b.since || (a.id < b.id ? -1 : 1));
    let host = claims[0]?.id ?? '';
    if (!host && this.everHosted) {
      // The host left: the next member on the list takes over.
      host = this.members.map((x) => x.id).find((id) => id !== this.everHosted && (id === this.me || this.peers.has(id))) ?? '';
      if (host === this.me) this.hostSince = Date.now();
    }
    if (host !== this.me) this.hostSince = 0;
    const took = host === this.me && this.hostId !== host;
    this.hostId = host;
    if (host && claims.length) this.everHosted = host;
    if (host === this.me) {
      this.everHosted = host;
      const self: Member = { id: this.me, name: this.name, bike: this.bike, racing: this.racing };
      const known = new Map([...this.peers].filter(([, h]) => h).map(([id, h]) => [id, { id, name: h!.name, bike: h!.bike, racing: h!.racing } as Member]));
      // Keep the order people joined in.
      const order = [...new Set([...this.members.map((x) => x.id), ...known.keys()])].filter((id) => known.has(id));
      this.members = [self, ...order.map((id) => known.get(id)!)].slice(0, MAX_PLAYERS);
      if (took) this.hello();
    }
    this.onChange();
  }
}
