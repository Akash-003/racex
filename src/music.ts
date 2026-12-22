// Original background music, composed in code: a driving synth-rock loop built from drums,
// a distorted bass and power chords, and a pentatonic lead generated from a seed.
// The menu plays a sparse version; the race adds the full band.

export interface Song {
  bpm: number;
  /** MIDI note of the key's root. */
  root: number;
  /** One chord root per bar, in semitones above the key's root. */
  bars: number[];
  seed: number;
}

export const SONGS: Record<string, Song> = {
  coast: { bpm: 144, root: 40, bars: [0, 0, 8, 10, 0, 3, 5, 7], seed: 31 },
  canyon: { bpm: 126, root: 38, bars: [0, 1, 0, -2, 0, 5, 3, 1], seed: 77 },
  forest: { bpm: 136, root: 43, bars: [0, 0, 5, 3, 0, 0, 7, 5], seed: 112 },
  alpine: { bpm: 152, root: 37, bars: [0, 8, 3, 10, 0, 8, 5, 7], seed: 205 },
  city: { bpm: 118, root: 41, bars: [0, 0, 3, 3, 8, 8, 10, 7], seed: 349 },
};

const PENTA = [0, 3, 5, 7, 10, 12, 15];
const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** The lead line: a two-bar motif, repeated with changed endings, resting in every fourth bar. */
export function leadLine(song: Song): (number | null)[] {
  let s = song.seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const motif: (number | null)[] = [];
  let deg = 3;
  for (let i = 0; i < 32; i++) {
    const play = i % 4 === 0 ? rnd() < 0.8 : i % 2 === 0 && rnd() < 0.45;
    if (play) deg = Math.max(0, Math.min(PENTA.length - 1, deg + Math.round((rnd() - 0.5) * 4)));
    motif.push(play ? PENTA[deg]! : null);
  }
  const out: (number | null)[] = [];
  for (let bar = 0; bar < 8; bar++)
    for (let i = 0; i < 16; i++) {
      let n = motif[(bar % 2) * 16 + i] ?? null;
      if (bar % 4 === 3) n = i === 0 ? PENTA[bar === 7 ? 0 : 3]! : null;
      out.push(n);
    }
  return out;
}

export class Music {
  private step = 0;
  private next = 0;
  private timer = 0;
  private lead: (number | null)[];
  private drive: WaveShaperNode;
  private leadOut: GainNode;
  /** Full band while racing; sparse on menus. */
  full = false;

  constructor(
    private ctx: BaseAudioContext,
    private out: AudioNode,
    private noise: AudioBuffer,
    private song: Song,
  ) {
    this.lead = leadLine(song);
    // Bass and chords share one amp: soft clipping, then a cabinet-like filter.
    this.drive = ctx.createWaveShaper();
    const curve = new Float32Array(513);
    for (let i = 0; i < 513; i++) curve[i] = Math.tanh((i / 256 - 1) * 4);
    this.drive.curve = curve;
    const cab = ctx.createBiquadFilter();
    cab.type = 'lowpass';
    cab.frequency.value = 2600;
    const amp = ctx.createGain();
    amp.gain.value = 0.22;
    this.drive.connect(cab).connect(amp).connect(out);
    // The lead gets a dotted-eighth echo.
    this.leadOut = ctx.createGain();
    this.leadOut.gain.value = 0.5;
    const echo = ctx.createDelay(1);
    echo.delayTime.value = (60 / song.bpm) * 0.75;
    const fb = ctx.createGain();
    fb.gain.value = 0.3;
    this.leadOut.connect(out);
    this.leadOut.connect(echo).connect(fb).connect(echo);
    fb.connect(out);
  }

  setSong(song: Song) {
    if (song === this.song) return;
    this.song = song;
    this.lead = leadLine(song);
    this.step = 0;
  }

  start() {
    if (this.timer) return;
    this.next = this.ctx.currentTime + 0.1;
    this.timer = window.setInterval(() => {
      // After a stall, carry on from now instead of rushing through missed notes.
      if (this.next < this.ctx.currentTime) this.next = this.ctx.currentTime + 0.05;
      this.schedule(this.ctx.currentTime + 0.3);
    }, 100);
  }

  /** Queue every note that starts before `until`. */
  schedule(until: number) {
    while (this.next < until) {
      this.playStep(this.next);
      this.next += 60 / this.song.bpm / 4;
      this.step = (this.step + 1) % 128;
    }
  }

  private playStep(t: number) {
    const i = this.step % 16;
    const bar = Math.floor(this.step / 16);
    const sixteenth = 60 / this.song.bpm / 4;
    const chord = this.song.root + this.song.bars[bar]!;
    const fill = bar === 7 && i >= 12;

    if (this.full) {
      if (i === 0 || i === 8 || i === 10 || (bar % 2 === 1 && i === 7)) this.kick(t);
      if (i === 4 || i === 12 || fill) this.hit(t, 1700, 0.3, 0.13, 'bandpass');
      if (i % 2 === 0) this.hit(t, 7500, i % 4 === 2 ? 0.12 : 0.07, i % 4 === 2 ? 0.09 : 0.035, 'highpass');
      if (this.step === 0) this.hit(t, 5000, 0.22, 0.9, 'highpass');
      if (i % 2 === 0) this.string(t, chord, sixteenth * 1.7, 0.4, this.drive);
      if (i === 0 || i === 6 || i === 12) {
        for (const n of [12, 19, 24]) this.string(t, chord + n, sixteenth * (i === 12 ? 3.5 : 5), 0.13, this.drive);
      }
    } else {
      if (i === 0 || i === 8) this.kick(t, 0.5);
      if (i % 4 === 2) this.hit(t, 7500, 0.05, 0.05, 'highpass');
      if (i % 4 === 0) this.string(t, chord, sixteenth * 3.5, 0.2, this.drive);
    }
    const n = this.lead[this.step];
    if (n != null && (this.full || i % 8 === 0)) this.string(t, this.song.root + 24 + n, sixteenth * (this.full ? 2.6 : 7), 0.16, this.leadOut, 'square');
  }

  private string(t: number, midi: number, len: number, level: number, to: AudioNode, type: OscillatorType = 'sawtooth') {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(level, t + 0.006);
    g.gain.exponentialRampToValueAtTime(level * 0.35, t + len * 0.7);
    g.gain.linearRampToValueAtTime(0, t + len);
    g.connect(to);
    for (const cents of [-6, 6]) {
      const o = this.ctx.createOscillator();
      o.type = type;
      o.frequency.value = hz(midi);
      o.detune.value = cents;
      o.connect(g);
      o.start(t);
      o.stop(t + len);
    }
  }

  private kick(t: number, level = 0.9) {
    const o = this.ctx.createOscillator();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.09);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + 0.21);
  }

  /** Snare, hats and cymbal: filtered noise with different lengths. */
  private hit(t: number, freq: number, level: number, len: number, type: BiquadFilterType) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = 0.6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + len);
    src.connect(f).connect(g).connect(this.out);
    src.start(t, Math.random() * 0.9, len);
  }
}
