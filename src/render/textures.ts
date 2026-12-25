import * as THREE from 'three';
import { ROAD_HALF_WIDTH } from '../sim/track';

// Procedural textures drawn on canvases, so the game ships few image files.

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d')! };
}

function tex(c: HTMLCanvasElement, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** The road's paint and wear. `narrow` is a street with one lane each way, drawn to the same width and squeezed. */
export function asphaltTexture(aniso: number, narrow = false) {
  const { c, g } = canvas(512, 1024);
  // Neutral grey (#808080) is replaced in the road shader by the scanned asphalt photo;
  // darker or brighter areas here shade it, and the paint stays as drawn.
  g.fillStyle = '#808080';
  g.fillRect(0, 0, 512, 1024);
  const W = 512 / (ROAD_HALF_WIDTH * 2);
  const at = (x: number) => (x + ROAD_HALF_WIDTH) * W;
  // Darker wheel tracks worn into each lane
  g.fillStyle = 'rgba(0,0,0,0.14)';
  for (const lane of narrow ? [-3.5, 3.5] : [-5.25, -1.75, 1.75, 5.25]) {
    for (const off of narrow ? [-1.5, 1.5] : [-0.8, 0.8]) g.fillRect(at(lane + off) - 0.45 * W, 0, 0.9 * W, 1024);
  }
  // Patches and cracks
  for (let i = 0; i < 6; i++) {
    g.fillStyle = `rgba(0,0,0,${0.1 + Math.random() * 0.1})`;
    g.fillRect(Math.random() * 480, Math.random() * 1000, 20 + Math.random() * 80, 30 + Math.random() * 120);
  }
  g.strokeStyle = 'rgba(12,12,14,0.5)';
  g.lineWidth = 1.2;
  for (let i = 0; i < 10; i++) {
    let x = Math.random() * 512;
    let y = Math.random() * 1024;
    g.beginPath();
    g.moveTo(x, y);
    for (let k = 0; k < 8; k++) {
      x += (Math.random() - 0.5) * 22;
      y += Math.random() * 18;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  const paint = (x: number, w: number, color: string, dash: boolean) => {
    g.fillStyle = color;
    if (dash) {
      g.fillRect(at(x) - (w * W) / 2, 0, w * W, 340);
      g.fillRect(at(x) - (w * W) / 2, 512, w * W, 340);
    } else g.fillRect(at(x) - (w * W) / 2, 0, w * W, 1024);
  };
  if (narrow) paint(0, 0.2, '#dcdad2', true);
  else {
    paint(-ROAD_HALF_WIDTH + 0.25, 0.15, '#ececec', false);
    paint(ROAD_HALF_WIDTH - 0.25, 0.15, '#ececec', false);
    paint(-0.13, 0.1, '#f0be3a', false);
    paint(0.13, 0.1, '#f0be3a', false);
    paint(-3.5, 0.12, '#e6e6e6', true);
    paint(3.5, 0.12, '#e6e6e6', true);
  }
  // Wear on the paint
  for (let i = 0; i < 4000; i++) {
    g.fillStyle = 'rgba(128,128,128,0.5)';
    g.fillRect(Math.random() * 512, Math.random() * 1024, 2, 2);
  }
  const t = tex(c);
  t.wrapS = THREE.ClampToEdgeWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1, 0.5); // one tile per 24 m
  t.anisotropy = aniso;
  return t;
}

export function rockTexture(aniso: number, base: number) {
  const { c, g } = canvas(256, 256);
  const col = new THREE.Color(base);
  g.fillStyle = `#${col.getHexString()}`;
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 9000; i++) {
    const v = Math.random();
    g.fillStyle = v < 0.5 ? `rgba(0,0,0,${Math.random() * 0.12})` : `rgba(255,255,255,${Math.random() * 0.1})`;
    const s = 1 + Math.random() * 3;
    g.fillRect(Math.random() * 256, Math.random() * 256, s, s);
  }
  const t = tex(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  return t;
}

export function checkerTexture() {
  const { c, g } = canvas(256, 32);
  for (let x = 0; x < 16; x++) {
    for (let y = 0; y < 2; y++) {
      g.fillStyle = (x + y) % 2 ? '#111' : '#f4f4f4';
      g.fillRect(x * 16, y * 16, 16, 16);
    }
  }
  return tex(c);
}

export function bannerTexture(label: string) {
  const { c, g } = canvas(1024, 96);
  g.fillStyle = '#0c0d0f';
  g.fillRect(0, 0, 1024, 96);
  g.fillStyle = '#e10f21';
  g.fillRect(0, 88, 1024, 8);
  g.fillStyle = '#f2f3f4';
  g.font = '600 62px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
  g.textBaseline = 'middle';
  g.letterSpacing = '14px';
  g.textAlign = 'center';
  g.fillText(label, 512, 46);
  g.font = '600 34px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
  g.letterSpacing = '8px';
  g.fillText('RACEX', 130, 46);
  g.fillText('RACEX', 894, 46);
  return tex(c);
}

const ADS = [
  { bg: ['#101826', '#25406b'], title: 'VOLT', sub: 'ENERGY DRINK', accent: '#9cc7e6' },
  { bg: ['#111214', '#1c1e22'], title: 'RACEX', sub: 'COASTAL HIGHWAY RUN', accent: '#e10f21' },
  { bg: ['#16210f', '#3f6a1f'], title: 'GRIP+', sub: 'TYRES FOR THE BRAVE', accent: '#c8ff4d' },
];

export function billboardTexture(i: number) {
  const ad = ADS[i % ADS.length]!;
  const { c, g } = canvas(1024, 480);
  const grad = g.createLinearGradient(0, 0, 0, 480);
  grad.addColorStop(0, ad.bg[0]!);
  grad.addColorStop(1, ad.bg[1]!);
  g.fillStyle = grad;
  g.fillRect(0, 0, 1024, 480);
  g.fillStyle = '#f2f3f4';
  g.font = '700 230px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
  g.textBaseline = 'alphabetic';
  g.letterSpacing = '6px';
  g.fillText(ad.title, 60, 290);
  g.fillStyle = ad.accent;
  g.fillRect(64, 330, 72, 8);
  g.font = '500 50px "Barlow Condensed", "Arial Narrow", Arial, sans-serif';
  g.letterSpacing = '6px';
  g.fillText(ad.sub, 64, 408);
  return tex(c);
}

export function cloudTexture() {
  const { c, g } = canvas(256, 128);
  for (let i = 0; i < 40; i++) {
    const x = 40 + Math.random() * 176;
    const y = 50 + Math.random() * 40 - Math.abs(x - 128) * 0.15;
    const r = 18 + Math.random() * 30;
    const grad = g.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,0.5)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  return tex(c);
}

export function leafTexture() {
  const { c, g } = canvas(64, 256);
  g.clearRect(0, 0, 64, 256);
  // Central rib with leaflets either side
  for (let y = 8; y < 250; y += 7) {
    const w = Math.sin((y / 256) * Math.PI) * 28 + 2;
    const shade = 70 + Math.random() * 40;
    g.strokeStyle = `rgb(${shade * 0.55}, ${shade * 1.25}, ${shade * 0.45})`;
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(32, y);
    g.lineTo(32 - w, y + 10);
    g.moveTo(32, y);
    g.lineTo(32 + w, y + 10);
    g.stroke();
  }
  g.strokeStyle = '#5f7a32';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(32, 0);
  g.lineTo(32, 256);
  g.stroke();
  return tex(c);
}

export function sparkTexture() {
  const { c, g } = canvas(32, 32);
  const grad = g.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.3, 'rgba(255,220,150,0.9)');
  grad.addColorStop(1, 'rgba(255,120,30,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 32, 32);
  return tex(c);
}

export function smokeTexture() {
  const { c, g } = canvas(64, 64);
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return tex(c);
}

/** A conifer branch seen from above: a twig with dense needles, transparent around it. */
export function needleTexture() {
  const { c, g } = canvas(256, 128);
  g.clearRect(0, 0, 256, 128);
  const twig = (x0: number, y0: number, x1: number, y1: number, len: number, depth: number) => {
    g.strokeStyle = '#4a3a26';
    g.lineWidth = depth === 0 ? 3 : 1.5;
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x1, y1);
    g.stroke();
    const n = Math.floor(Math.hypot(x1 - x0, y1 - y0) / 2.2);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const x = x0 + (x1 - x0) * t;
      const y = y0 + (y1 - y0) * t;
      const taper = 1 - t * 0.6;
      for (const side of [-1, 1]) {
        const a = Math.atan2(y1 - y0, x1 - x0) + side * (0.9 + Math.random() * 0.5);
        const l = len * taper * (0.7 + Math.random() * 0.5);
        const shade = 0.6 + Math.random() * 0.55;
        g.strokeStyle = `rgb(${Math.round(38 * shade)}, ${Math.round(82 * shade)}, ${Math.round(44 * shade)})`;
        g.lineWidth = 1.6;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
        g.stroke();
      }
    }
  };
  twig(4, 64, 250, 64, 26, 0);
  for (let i = 0; i < 7; i++) {
    const x = 30 + i * 30;
    const side = i % 2 ? -1 : 1;
    twig(x, 64, x + 40, 64 + side * (30 + Math.random() * 12), 14, 1);
  }
  return tex(c);
}

/** Broadleaf foliage cluster with soft edges, for bushes. */
export function foliageTexture() {
  const { c, g } = canvas(128, 128);
  g.clearRect(0, 0, 128, 128);
  for (let i = 0; i < 260; i++) {
    const r = Math.sqrt(Math.random()) * 54;
    const a = Math.random() * Math.PI * 2;
    const x = 64 + Math.cos(a) * r;
    const y = 64 + Math.sin(a) * r;
    const s = 0.55 + Math.random() * 0.6 - (r / 54) * 0.2;
    g.fillStyle = `rgb(${Math.round(70 * s)}, ${Math.round(112 * s)}, ${Math.round(48 * s)})`;
    g.beginPath();
    g.ellipse(x, y, 5 + Math.random() * 3, 2.5 + Math.random() * 1.5, Math.random() * Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  return tex(c);
}

/** A tuft of grass blades, rooted along the bottom edge. */
export function grassTuftTexture() {
  const { c, g } = canvas(128, 128);
  g.clearRect(0, 0, 128, 128);
  for (let i = 0; i < 70; i++) {
    const x = 10 + Math.random() * 108;
    const h = 50 + Math.random() * 74;
    const bend = (Math.random() - 0.5) * 40;
    const s = 0.65 + Math.random() * 0.5;
    const dry = Math.random() < 0.2;
    g.strokeStyle = dry
      ? `rgb(${Math.round(150 * s)}, ${Math.round(140 * s)}, ${Math.round(80 * s)})`
      : `rgb(${Math.round(78 * s)}, ${Math.round(120 * s)}, ${Math.round(48 * s)})`;
    g.lineWidth = 1.5 + Math.random() * 1.5;
    g.beginPath();
    g.moveTo(x, 128);
    g.quadraticCurveTo(x + bend * 0.3, 128 - h * 0.6, x + bend, 128 - h);
    g.stroke();
  }
  return tex(c);
}
