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

export function asphaltTexture(aniso: number) {
  const { c, g } = canvas(512, 1024);
  g.fillStyle = '#34363c';
  g.fillRect(0, 0, 512, 1024);
  // Aggregate speckle
  for (let i = 0; i < 26000; i++) {
    const v = 38 + Math.random() * 40;
    g.fillStyle = `rgba(${v},${v},${v + 4},${0.35 + Math.random() * 0.4})`;
    const s = Math.random() < 0.9 ? 1.2 : 2.4;
    g.fillRect(Math.random() * 512, Math.random() * 1024, s, s);
  }
  const W = 512 / (ROAD_HALF_WIDTH * 2);
  const at = (x: number) => (x + ROAD_HALF_WIDTH) * W;
  // Darker wheel tracks worn into each lane
  g.fillStyle = 'rgba(15,15,18,0.18)';
  for (const lane of [-5.25, -1.75, 1.75, 5.25]) {
    for (const off of [-0.8, 0.8]) g.fillRect(at(lane + off) - 0.45 * W, 0, 0.9 * W, 1024);
  }
  // Patches and cracks
  for (let i = 0; i < 6; i++) {
    g.fillStyle = `rgba(20,20,24,${0.12 + Math.random() * 0.1})`;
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
  paint(-ROAD_HALF_WIDTH + 0.25, 0.15, '#ececec', false);
  paint(ROAD_HALF_WIDTH - 0.25, 0.15, '#ececec', false);
  paint(-0.13, 0.1, '#f0be3a', false);
  paint(0.13, 0.1, '#f0be3a', false);
  paint(-3.5, 0.12, '#e6e6e6', true);
  paint(3.5, 0.12, '#e6e6e6', true);
  // Wear on the paint
  for (let i = 0; i < 4000; i++) {
    g.fillStyle = 'rgba(52,54,60,0.5)';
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
  const grad = g.createLinearGradient(0, 0, 1024, 0);
  grad.addColorStop(0, '#ff2d63');
  grad.addColorStop(1, '#ff9b2d');
  g.fillStyle = grad;
  g.fillRect(0, 0, 1024, 96);
  g.fillStyle = 'rgba(0,0,0,0.25)';
  for (let x = -96; x < 1024; x += 48) {
    g.beginPath();
    g.moveTo(x, 96);
    g.lineTo(x + 24, 96);
    g.lineTo(x + 72, 0);
    g.lineTo(x + 48, 0);
    g.fill();
  }
  g.fillStyle = '#fff';
  g.font = 'italic 900 64px "Russo One", "Arial Black", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(`${label}  ·  RACEX  ·  ${label}`, 512, 52);
  return tex(c);
}

const ADS = [
  { bg: ['#101826', '#25406b'], title: 'VOLT', sub: 'ENERGY DRINK', accent: '#36d6ff' },
  { bg: ['#2a0d1a', '#7a1838'], title: 'RACEX', sub: 'COASTAL HIGHWAY RUN', accent: '#ffb03b' },
  { bg: ['#16210f', '#3f6a1f'], title: 'GRIP+', sub: 'TYRES FOR THE BRAVE', accent: '#c8ff4d' },
];

export function billboardTexture(i: number) {
  const ad = ADS[i % ADS.length]!;
  const { c, g } = canvas(1024, 480);
  const grad = g.createLinearGradient(0, 0, 1024, 480);
  grad.addColorStop(0, ad.bg[0]!);
  grad.addColorStop(1, ad.bg[1]!);
  g.fillStyle = grad;
  g.fillRect(0, 0, 1024, 480);
  g.fillStyle = ad.accent;
  g.globalAlpha = 0.9;
  g.beginPath();
  g.moveTo(640, 0);
  g.lineTo(1024, 0);
  g.lineTo(1024, 480);
  g.lineTo(460, 480);
  g.fill();
  g.globalAlpha = 1;
  g.fillStyle = '#fff';
  g.font = 'italic 900 190px "Russo One", "Arial Black", sans-serif';
  g.textBaseline = 'middle';
  g.fillText(ad.title, 60, 200);
  g.font = 'bold 46px "Chakra Petch", Arial, sans-serif';
  g.fillStyle = ad.accent;
  g.fillText(ad.sub, 66, 360);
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
