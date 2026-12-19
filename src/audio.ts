// Synthesised sound: an engine whose pitch follows speed, plus hit and crash
// noises. No audio files, so nothing to download.

export class Audio {
  private ctx: AudioContext | null = null;
  private engineOsc: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private samples: Record<string, AudioBuffer> = {};
  private engineSrc: AudioBufferSourceNode | null = null;
  private sampleGain: GainNode | null = null;
  muted = false;

  /** Load the recorded engine and impact sounds; the synth stays as a fallback. */
  private async loadSamples(ctx: AudioContext) {
    const names = ['engine-motorcycle', 'impact', 'skid'];
    await Promise.all(
      names.map(async (n) => {
        try {
          const res = await fetch(`./assets/audio/${n}.mp3`);
          this.samples[n] = await ctx.decodeAudioData(await res.arrayBuffer());
        } catch {
          // keep the synth
        }
      }),
    );
    const eng = this.samples['engine-motorcycle'];
    if (eng && this.master) {
      this.engineSrc = ctx.createBufferSource();
      this.engineSrc.buffer = eng;
      this.engineSrc.loop = true;
      this.sampleGain = ctx.createGain();
      this.sampleGain.gain.value = 0;
      this.engineSrc.connect(this.sampleGain).connect(this.master);
      this.engineSrc.start();
      // The recorded engine replaces the synth one.
      this.engineGain?.disconnect();
    }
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
    this.master.gain.value = 0.5;
    this.master.connect(ctx.destination);

    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 900;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    this.engineOsc = ctx.createOscillator();
    this.engineOsc.type = 'sawtooth';
    this.engineOsc2 = ctx.createOscillator();
    this.engineOsc2.type = 'square';
    this.engineOsc.connect(this.filter);
    const g2 = ctx.createGain();
    g2.gain.value = 0.35;
    this.engineOsc2.connect(g2).connect(this.filter);
    this.filter.connect(this.engineGain).connect(this.master);
    this.engineOsc.start();
    this.engineOsc2.start();

    const len = ctx.sampleRate * 0.6;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    void this.loadSamples(ctx);
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.5, this.ctx.currentTime, 0.05);
  }

  suspend() {
    void this.ctx?.suspend();
  }

  /** speedK 0..1, throttle 0..1 */
  engine(speedK: number, throttle: number, nitro: boolean, running: boolean) {
    if (!this.ctx || !this.engineOsc || !this.engineOsc2 || !this.engineGain || !this.filter) return;
    const t = this.ctx.currentTime;
    // Fake gear changes: pitch climbs within a gear, then drops.
    const gears = 5;
    const g = Math.min(gears - 1, Math.floor(speedK * gears));
    const within = speedK * gears - g;
    const f = 55 + g * 10 + within * 70 + throttle * 8 + (nitro ? 20 : 0);
    this.engineOsc.frequency.setTargetAtTime(f, t, 0.05);
    this.engineOsc2.frequency.setTargetAtTime(f * 0.5, t, 0.05);
    this.filter.frequency.setTargetAtTime(500 + throttle * 900 + speedK * 800, t, 0.08);
    this.engineGain.gain.setTargetAtTime(running ? 0.12 + throttle * 0.08 : 0.0, t, 0.1);
    if (this.engineSrc && this.sampleGain) {
      this.engineSrc.playbackRate.setTargetAtTime(0.6 + g * 0.12 + within * 0.55 + (nitro ? 0.15 : 0), t, 0.06);
      this.sampleGain.gain.setTargetAtTime(running ? 0.35 + throttle * 0.25 : 0, t, 0.1);
    }
  }

  private burst(duration: number, freq: number, gain: number, q = 1) {
    if (!this.ctx || !this.noise || !this.master) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q;
    const gn = this.ctx.createGain();
    const t = this.ctx.currentTime;
    gn.gain.setValueAtTime(gain, t);
    gn.gain.exponentialRampToValueAtTime(0.001, t + duration);
    src.connect(f).connect(gn).connect(this.master);
    src.start(t, Math.random() * 0.2, duration);
  }

  hit(heavy: boolean) {
    if (this.play('impact', heavy ? 0.9 : 0.6, heavy ? 0.8 : 1.15)) return;
    this.burst(heavy ? 0.22 : 0.12, heavy ? 300 : 700, heavy ? 1.2 : 0.8, 1.5);
  }

  swing() {
    this.burst(0.12, 2200, 0.15, 0.8);
  }

  crash() {
    if (this.play('impact', 1, 0.6)) {
      this.play('skid', 0.6, 1);
      return;
    }
    this.burst(0.6, 180, 1.4, 0.6);
    this.burst(0.4, 1400, 0.5, 0.7);
  }

  beep(high: boolean) {
    if (!this.ctx || !this.master) return;
    const o = this.ctx.createOscillator();
    o.type = 'square';
    o.frequency.value = high ? 880 : 440;
    const g = this.ctx.createGain();
    const t = this.ctx.currentTime;
    g.gain.setValueAtTime(0.2, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + (high ? 0.5 : 0.2));
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + 0.5);
  }
}
