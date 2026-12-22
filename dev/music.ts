// Renders each song offline and reports its loudness per bar. Used by tools/music.mjs.
import { Music, SONGS } from '../src/music';
const report: Record<string, unknown> = {};
for (const [id, song] of Object.entries(SONGS))
  for (const full of [false, true]) {
    const sr = 22050;
    const bar = (60 / song.bpm) * 4;
    const ctx = new OfflineAudioContext(1, Math.ceil(sr * bar * 8), sr);
    const noise = ctx.createBuffer(1, sr * 2, sr);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const m = new Music(ctx, ctx.destination, noise, song);
    m.full = full;
    m.schedule(bar * 8);
    const out = (await ctx.startRendering()).getChannelData(0);
    const n = Math.floor(sr * bar);
    const rms = Array.from({ length: 8 }, (_, b) => Math.sqrt(out.slice(b * n, (b + 1) * n).reduce((a, v) => a + v * v, 0) / n).toFixed(3));
    report[`${id} ${full ? 'race' : 'menu'}`] = { peak: out.reduce((a, v) => Math.max(a, Math.abs(v)), 0).toFixed(2), rms };
  }
(window as unknown as { __music: unknown }).__music = report;
