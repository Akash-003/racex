// Shared simulation types. The simulation only reads `Controls` and never touches
// the renderer, so a server could run it later for online multiplayer.

export interface Controls {
  steer: number; // -1 (left) .. 1 (right)
  throttle: number; // 0..1
  brake: number; // 0..1
  nitro: boolean;
  punch: boolean; // true on the step the button was pressed
  kick: boolean;
}

export const NO_CONTROLS: Controls = { steer: 0, throttle: 0, brake: 0, nitro: false, punch: false, kick: false };

export type Weapon = 'none' | 'chain' | 'club';
export type RiderState = 'riding' | 'crashed' | 'finished' | 'wrecked';

export interface Attack {
  kind: 'punch' | 'kick';
  side: -1 | 1;
  t: number; // seconds since the attack started
}

export type BikeKind = 'super' | 'naked' | 'tourer';

/** How a machine performs. Speeds in m/s; the rest are multipliers on the base tuning. */
export interface BikeSpec {
  kind: BikeKind;
  label: string;
  top: number; // top speed, m/s
  accel: number; // throttle pull
  brake: number;
  steer: number; // how quickly it changes line
  armour: number; // share of crash damage the bike takes
  mass: number; // how hard it is to shove in bumps and kicks
  nitroTank?: number; // nitro lasts this many times longer (shop upgrade)
}

export interface Rider {
  id: number;
  name: string;
  color: number;
  /** The person at this screen. */
  isPlayer: boolean;
  /** Any person, here or online. */
  human: boolean;
  /** Online: this person left the race, so the computer rides for them. */
  gone?: boolean;
  /** Online: the last word from whoever simulates this rider, carried forward until the next. */
  net?: { s: number; x: number; speed: number; dx: number; lean: number; yaw: number; age: number };
  /** The police rider: not in the race, chases the player for part of it. */
  isCop?: boolean;
  s: number;
  x: number;
  vx: number;
  speed: number;
  /** Sideways push the lean gives, m/s2 (positive = right). */
  turn: number;
  /** Roll into the turn, -1 (left) .. 1 (right), as a share of MAX_LEAN. */
  lean: number;
  /** Where the bike points relative to the road, radians (positive = right). */
  yaw: number;
  bike: BikeSpec;
  stamina: number; // 0..100; at 0 the rider is knocked off
  damage: number; // bike damage 0..100; at 100 the bike is wrecked
  nitro: number; // 0..1 tank
  nitroOn: boolean;
  /** Set when the tank runs dry; nitro stays off until the button is let go and the tank has refilled a little. */
  nitroLock: boolean;
  state: RiderState;
  crashTimer: number;
  crashCause: 'traffic' | 'edge' | 'knockdown';
  crash: { x: number; s: number; vx: number; vs: number; spin: number; t: number };
  invulnerable: number;
  weapon: Weapon;
  attack: Attack | null;
  attackCooldown: number;
  finishTime: number;
  place: number;
  // AI personality
  skill: number; // 0.85..1 share of top speed
  aggression: number; // 0..1 how often they start fights
  grudge: number; // grows when the player hits them
  targetX: number;
}

export type CarKind = 'hatch' | 'sedan' | 'suv' | 'pickup' | 'van' | 'truck' | 'bus' | 'auto';

export interface TrafficCar {
  s: number;
  x: number;
  speed: number; // signed along the track: negative = oncoming
  kind: CarKind;
  color: number;
  length: number;
  width: number;
  cruise: number; // preferred speed, m/s
  targetX: number; // lane it is in or moving to
  signal: number; // -1 left, 1 right (driver's view), 0 off
  signalT: number; // seconds of indicating left before it moves over
  brake: number; // 0..1, for brake lights
  laneT: number; // seconds until it may think about changing lane again
}

/** `remote` marks an event that happened on another player's screen. */
export type SimEvent = { remote?: boolean } & (
  | { type: 'hit'; attacker: number; target: number; kind: 'punch' | 'kick'; weapon: Weapon; damage: number; shove: number }
  | { type: 'swing'; attacker: number; kind: 'punch' | 'kick'; side: -1 | 1 }
  | { type: 'crash'; rider: number; cause: 'traffic' | 'edge' | 'knockdown' }
  | { type: 'weapon'; rider: number; weapon: Weapon }
  | { type: 'finish'; rider: number; place: number }
  | { type: 'wrecked'; rider: number }
  | { type: 'cop'; phase: 'chase' | 'lost' | 'busted'; rider: number }
);

export type Difficulty = 'easy' | 'normal' | 'hard';
