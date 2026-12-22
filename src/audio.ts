// Sound. The engine is modelled, not recorded: an inline-four's firing pulses are rendered
// into two loops (on and off throttle), played at a rate that follows engine RPM through a
// six-speed gearbox. Wind, tyre roar, shifts and exhaust pops are layered on top.
// Impacts mix a recorded hit with a synthesised body thump.

import { Music, SONGS } from './music';

const BASE_RPM = 3000; // RPM the loops are rendered at
const IDLE_RPM = 1600;
const REDLINE = 12800;
const SHIFT_RPM = 12300;
/** Speed (m/s) each gear tops out at. */
const GEAR_TOP = [16, 27, 37, 47, 57, 72];

export class Audio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private samples: Record<string, AudioBuffer> = {};
  // engine
  private onSrc: AudioBufferSourceNode | null = null;
  private offSrc: AudioBufferSourceNode | null = null;
  private onGain: GainNode | null = null;
  private offGain: GainNode | null = null;
  private engTone: BiquadFilterNode | null = null;
  private engOut: GainNode | null = null;
  private intakeGain: GainNode | null = null;
  private intakeFilter: BiquadFilterNode | null = null;
  // road
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private tyreGain: GainNode | null = null;

  private rpm = IDLE_RPM;
  private gear = 0;
  private shiftCut = 0;
  private lastT = 0;
  private soundVol = 1;
  private musicVol = 0.6;
  private musicDuck = 1;
  private musicGain: GainNode | null = null;
  private music: Music | null = null;
  private song = 'coast';
  private fullBand = false;

  private async loadSamples(ctx: AudioContext) {
    await Promise.all(
      ['impact', 'skid'].map(async (n) => {
        try {
          const res = await fetch(`./assets/audio/${n}.mp3`);
          this.samples[n] = await ctx.decodeAudioData(await res.arrayBuffer());
        } catch {
          // synth only
        }
      }),
    );
  }

  /** Browsers only allow audio after a tap or key press. */
  start() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.55 * this.soundVol;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);

    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // Engine: two rendered loops through a soft clipper and a tone filter.
    this.engTone = ctx.createBiquadFilter();
    this.engTone.type = 'lowpass';
    this.engTone.Q.value = 0.7;
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const x = (i / 1023) * 2 - 1;
      curve[i] = Math.tanh(x * 2.2) / Math.tanh(2.2);
    }
    shaper.curve = curve;
    this.engOut = ctx.createGain();
    this.engOut.gain.value = 0;
    shaper.connect(this.engTone).connect(this.engOut).connect(this.master);

    const loop = (buf: AudioBuffer, gain: number) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const g = ctx.createGain();
      g.gain.value = gain;
      src.connect(g).connect(shaper);
      src.start();
      return [src, g] as const;
    };
    [this.onSrc, this.onGain] = loop(renderEngine(ctx, true), 0);
    [this.offSrc, this.offGain] = loop(renderEngine(ctx, false), 0);

    // Intake roar: band-passed noise that opens with throttle and RPM.
    const noiseLoop = () => {
      const s = ctx.createBufferSource();
      s.buffer = this.noise;
      s.loop = true;
      s.start(0, Math.random());
      return s;
    };
    this.intakeFilter = ctx.createBiquadFilter();
    this.intakeFilter.type = 'bandpass';
    this.intakeFilter.Q.value = 1.2;
    this.intakeGain = ctx.createGain();
    this.intakeGain.gain.value = 0;
    noiseLoop().connect(this.intakeFilter).connect(this.intakeGain).connect(this.master);

    // Wind rush and tyre roar grow with speed.
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    noiseLoop().connect(this.windFilter).connect(this.windGain).connect(this.master);
    const tyreF = ctx.createBiquadFilter();
    tyreF.type = 'lowpass';
    tyreF.frequency.value = 240;
    this.tyreGain = ctx.createGain();
    this.tyreGain.gain.value = 0;
    noiseLoop().connect(tyreF).connect(this.tyreGain).connect(this.master);

    void this.loadSamples(ctx);

    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = 0;
    this.musicGain.connect(comp);
    this.music = new Music(ctx, this.musicGain, this.noise, SONGS[this.song]!);
    this.music.full = this.fullBand;
    this.applyMusicVolume();
    this.music.start();
  }

  /** Pick the track's song, and whether the full band plays or the menu version. */
  setMusic(song: string, full: boolean, duck = 1) {
    this.song = song in SONGS ? song : 'coast';
    this.fullBand = full;
    this.musicDuck = duck;
    if (this.music) {
      this.music.setSong(SONGS[this.song]!);
      this.music.full = full;
    }
    this.applyMusicVolume();
  }

  /** Volumes from 0 to 1. */
  setVolumes(sound: number, music: number) {
    this.soundVol = sound;
    this.musicVol = music;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(0.55 * sound, this.ctx.currentTime, 0.05);
    this.applyMusicVolume();
  }

  private applyMusicVolume() {
    if (this.musicGain && this.ctx) this.musicGain.gain.setTargetAtTime(0.55 * this.musicVol * this.musicDuck, this.ctx.currentTime, 0.1);
  }

  suspend() {
    void this.ctx?.suspend();
  }

  resume() {
    void this.ctx?.resume();
  }

  /** speed in m/s, throttle 0..1 */
  engine(speed: number, throttle: number, nitro: boolean, running: boolean) {
    const ctx = this.ctx;
    if (!ctx || !this.onSrc || !this.offSrc || !this.onGain || !this.offGain || !this.engTone || !this.engOut) return;
    const t = ctx.currentTime;
    const dt = Math.min(0.1, Math.max(0, t - this.lastT));
    this.lastT = t;

    // Gearbox: pick the gear for this speed; shifting up briefly cuts the throttle.
    let gear = GEAR_TOP.findIndex((top) => speed < top * 0.985);
    if (gear < 0) gear = GEAR_TOP.length - 1;
    if (gear > this.gear && speed > 3) {
      this.shiftCut = 0.11;
      this.pop(0.5);
    }
    this.gear = gear;
    const lo = gear === 0 ? 0 : GEAR_TOP[gear - 1]! * 0.72;
    const k = Math.max(0, Math.min(1, (speed - lo) / (GEAR_TOP[gear]! - lo)));
    let target = gear === 0 && speed < 4 ? IDLE_RPM + throttle * 3500 : 5200 + k * (SHIFT_RPM - 5200);
    if (nitro) target += 500;
    if (!running) target = 0;
    this.shiftCut = Math.max(0, this.shiftCut - dt);
    const cut = this.shiftCut > 0;
    // RPM rises fast and falls slower, like a real engine.
    const rate = target > this.rpm ? 9 : 5;
    this.rpm += (target - this.rpm) * Math.min(1, dt * rate) - (cut ? 2500 * dt : 0);
    this.rpm = Math.min(REDLINE, Math.max(running ? IDLE_RPM * 0.9 : 0, this.rpm));

    const pr = Math.max(0.05, this.rpm / BASE_RPM);
    this.onSrc.playbackRate.setTargetAtTime(pr, t, 0.02);
    this.offSrc.playbackRate.setTargetAtTime(pr, t, 0.02);
    const load = cut ? 0 : Math.max(0, Math.min(1, throttle));
    this.onGain.gain.setTargetAtTime(0.25 + load * 0.75, t, 0.04);
    this.offGain.gain.setTargetAtTime((1 - load) * 0.7, t, 0.06);
    this.engTone.frequency.setTargetAtTime(700 + load * 2600 + (this.rpm / REDLINE) * 2600, t, 0.05);
    this.engOut.gain.setTargetAtTime(running ? 0.42 : 0, t, 0.08);

    this.intakeFilter!.frequency.setTargetAtTime(400 + this.rpm * 0.12, t, 0.05);
    this.intakeGain!.gain.setTargetAtTime(running ? load * (0.02 + (this.rpm / REDLINE) * 0.06) : 0, t, 0.05);
    const v = Math.min(1, speed / 75);
    this.windFilter!.frequency.setTargetAtTime(500 + v * 3500, t, 0.1);
    this.windGain!.gain.setTargetAtTime(v * v * 0.22, t, 0.1);
    this.tyreGain!.gain.setTargetAtTime(Math.min(1, speed / 20) * 0.12, t, 0.1);

    // Over-run crackle: off throttle at high RPM the exhaust pops now and then.
    if (running && load < 0.15 && this.rpm > 6500 && Math.random() < dt * 6) this.pop(0.35 + Math.random() * 0.3);
  }

  /** Nitro kick: a rising whoosh and a couple of exhaust bangs. */
  private nitroGain: GainNode | null = null;
  nitro() {
    const ctx = this.ctx;
    if (!ctx || !this.noise || !this.master) return;
    this.nitroEnd();
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.4;
    f.frequency.setValueAtTime(300, t);
    f.frequency.exponentialRampToValueAtTime(3200, t + 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.08, t + 0.7);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random(), 0.9);
    this.nitroGain = g;
    this.pop(0.7);
    setTimeout(() => this.pop(0.5), 90);
  }

  /** Cut the whoosh the moment the nitro stops. */
  nitroEnd() {
    const ctx = this.ctx;
    if (!ctx || !this.nitroGain) return;
    const t = ctx.currentTime;
    this.nitroGain.gain.cancelScheduledValues(t);
    this.nitroGain.gain.setTargetAtTime(0.0001, t, 0.05);
    this.nitroGain = null;
  }

  private pop(level: number) {
    const ctx = this.ctx;
    if (!ctx || !this.noise || !this.master) return;
    const t = ctx.currentTime + Math.random() * 0.03;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 600 + Math.random() * 500;
    f.Q.value = 0.9;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 1.5, 0.08);
  }

  private play(name: string, gain: number, rate = 1) {
    const buf = this.samples[name];
    if (!buf || !this.ctx || !this.master) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(g).connect(this.master);
    src.start();
    return true;
  }

  private burst(duration: number, freq: number, gain: number, q = 1, type: BiquadFilterType = 'bandpass') {
    if (!this.ctx || !this.noise || !this.master) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const gn = this.ctx.createGain();
    const t = this.ctx.currentTime;
    gn.gain.setValueAtTime(gain, t);
    gn.gain.exponentialRampToValueAtTime(0.001, t + duration);
    src.connect(f).connect(gn).connect(this.master);
    src.start(t, Math.random() * 1.5, duration);
  }

  /** A low body thump: a sine that drops in pitch. */
  private thump(freq: number, gain: number, dur: number) {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.45, t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur);
  }

  hit(heavy: boolean) {
    this.thump(heavy ? 95 : 140, heavy ? 0.9 : 0.6, heavy ? 0.22 : 0.14);
    this.burst(0.05, heavy ? 1800 : 2600, 0.5, 0.8);
    this.play('impact', heavy ? 0.5 : 0.3, heavy ? 0.85 : 1.2);
  }

  private sirenGain: GainNode | null = null;
  private sirenOsc: OscillatorNode | null = null;

  /** Police siren: a two-tone wail, louder the closer the bike. 0 turns it off. */
  siren(level: number) {
    if (!this.ctx || !this.master) return;
    if (!this.sirenOsc) {
      if (level <= 0) return;
      const ctx = this.ctx;
      const osc = ctx.createOscillator();
      osc.type = 'square';
      // An LFO swings the pitch between two notes.
      const lfo = ctx.createOscillator();
      lfo.type = 'square';
      lfo.frequency.value = 1.6;
      const depth = ctx.createGain();
      depth.gain.value = 130;
      osc.frequency.value = 780;
      lfo.connect(depth).connect(osc.frequency);
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = 1800;
      const g = ctx.createGain();
      g.gain.value = 0;
      osc.connect(tone).connect(g).connect(this.master);
      osc.start();
      lfo.start();
      this.sirenOsc = osc;
      this.sirenGain = g;
    }
    this.sirenGain!.gain.setTargetAtTime(Math.max(0, Math.min(1, level)) * 0.09, this.ctx.currentTime, 0.15);
  }

  /** Two bright chimes for a purchase in the shop. */
  buy() {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    [988, 1319].forEach((hz, i) => {
      const o = this.ctx!.createOscillator();
      o.type = 'triangle';
      o.frequency.value = hz;
      const g = this.ctx!.createGain();
      const t0 = t + i * 0.09;
      g.gain.setValueAtTime(0.001, t0);
      g.gain.exponentialRampToValueAtTime(0.22, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.35);
      o.connect(g).connect(this.master!);
      o.start(t0);
      o.stop(t0 + 0.4);
    });
  }

  swing() {
    // Whoosh: a quick noise sweep.
    if (!this.ctx || !this.noise || !this.master) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 2;
    f.frequency.setValueAtTime(700, t);
    f.frequency.exponentialRampToValueAtTime(2600, t + 0.16);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random(), 0.2);
  }

  crash() {
    this.thump(70, 1.1, 0.45);
    this.burst(0.25, 900, 0.7, 0.6);
    // Metal scraping along the asphalt.
    this.burst(1.4, 3200, 0.35, 3);
    this.burst(1.1, 1500, 0.3, 2);
    this.play('skid', 0.5, 0.9);
  }

  beep(high: boolean) {
    if (!this.ctx || !this.master) return;
    const o = this.ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = high ? 880 : 440;
    const g = this.ctx.createGain();
    const t = this.ctx.currentTime;
    g.gain.setValueAtTime(0.25, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + (high ? 0.6 : 0.25));
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.6);
  }
}

/**
 * Render one second of an inline-four at BASE_RPM: two firing pulses per crank turn, each a
 * decaying burst of exhaust resonances with a little combustion noise. Cylinders differ
 * slightly and every pulse jitters, which is what makes it sound like an engine and not a tone.
 * `onLoad` pulses are sharper and brighter; off-throttle pulses are soft and hollow.
 */
function renderEngine(ctx: AudioContext, onLoad: boolean): AudioBuffer {
  const sr = ctx.sampleRate;
  const firing = (BASE_RPM / 60) * 2; // pulses per second
  const pulses = Math.round(firing); // a whole number of pulses per one-second loop
  const len = Math.round((pulses / firing) * sr);
  const buf = ctx.createBuffer(1, len, sr);
  const out = buf.getChannelData(0);
  const period = len / pulses;
  const cyl = [1, 0.86, 0.95, 0.8];
  const res = onLoad
    ? [
        [140, 1.0, 38],
        [310, 0.55, 55],
        [720, 0.3, 80],
        [1650, 0.12, 120],
      ]
    : [
        [120, 1.0, 30],
        [260, 0.35, 45],
        [560, 0.1, 70],
      ];
  let seed = onLoad ? 11 : 23;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let p = 0; p < pulses; p++) {
    const start = Math.round(p * period + (rnd() - 0.5) * period * 0.06);
    const amp = cyl[p % 4]! * (0.85 + rnd() * 0.3);
    const span = Math.min(len, Math.round(period * 2.2));
    for (let i = 0; i < span; i++) {
      const t = i / sr;
      let v = 0;
      for (const [f, a, decay] of res) v += a! * Math.sin(2 * Math.PI * f! * t) * Math.exp(-t * decay!);
      // Sharp pressure front plus a little noise.
      v += (onLoad ? 0.6 : 0.25) * Math.exp(-t * 400) + (rnd() - 0.5) * (onLoad ? 0.25 : 0.12) * Math.exp(-t * 90);
      const j = (start + i + len) % len;
      out[j] = (out[j] ?? 0) + v * amp;
    }
  }
  let peak = 0;
  for (let i = 0; i < len; i++) peak = Math.max(peak, Math.abs(out[i]!));
  for (let i = 0; i < len; i++) out[i] = (out[i] ?? 0) / (peak * 1.1);
  return buf;
}
