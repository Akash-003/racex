import * as THREE from 'three';
import type { Rng } from '../sim/sim';

// Pictures for the "Real street" look, drawn in code: house fronts, shops, signs, kerbs and railings.
// Walls are drawn pale and take their paint from the colour of each building.

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d')! };
}
function texture(c: HTMLCanvasElement, repeat = true) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Bays and floors in one facade picture. Bays are 3 m wide. */
export const BAYS = 4;
export const FLOORS = 4;
export type FacadeStyle = 'flats' | 'balconies' | 'offices' | 'plain';

export function facadeTexture(style: FacadeStyle, rng: Rng) {
  const S = 1024;
  const { c, g } = canvas(S, S);
  const w = S / BAYS;
  const h = S / FLOORS;
  g.fillStyle = '#ece8e0';
  g.fillRect(0, 0, S, S);
  // Weathering: rain streaks and damp under every floor.
  for (let i = 0; i < 260; i++) {
    g.fillStyle = `rgba(70,62,50,${rng.range(0.015, 0.06)})`;
    g.fillRect(rng.next() * S, rng.next() * S, rng.range(2, 14), rng.range(30, 220));
  }
  const glass = (x: number, y: number, gw: number, gh: number) => {
    const sky = g.createLinearGradient(0, y, 0, y + gh);
    const tone = rng.range(0.7, 1.15) * (style === 'offices' ? 1.7 : 1.25);
    sky.addColorStop(0, `rgb(${70 * tone},${86 * tone},${98 * tone})`);
    sky.addColorStop(1, `rgb(${26 * tone},${32 * tone},${38 * tone})`);
    g.fillStyle = sky;
    g.fillRect(x, y, gw, gh);
    if (rng.next() < 0.45) {
      g.fillStyle = ['rgba(214,200,170,0.55)', 'rgba(170,90,70,0.4)', 'rgba(210,214,220,0.5)'][Math.floor(rng.next() * 3)]!;
      g.fillRect(x, y, gw * rng.range(0.25, 0.55), gh);
    }
  };
  const frame = (x: number, y: number, gw: number, gh: number, colour: string, bars: number) => {
    g.strokeStyle = colour;
    g.lineWidth = 7;
    g.strokeRect(x, y, gw, gh);
    g.lineWidth = 5;
    for (let i = 1; i < bars; i++) {
      g.beginPath();
      g.moveTo(x + (gw * i) / bars, y);
      g.lineTo(x + (gw * i) / bars, y + gh);
      g.stroke();
    }
  };
  const ledge = (x: number, y: number, lw: number, d: number) => {
    g.fillStyle = '#d9d4ca';
    g.fillRect(x, y, lw, d);
    const shade = g.createLinearGradient(0, y + d, 0, y + d + 34);
    shade.addColorStop(0, 'rgba(20,18,16,0.5)');
    shade.addColorStop(1, 'rgba(20,18,16,0)');
    g.fillStyle = shade;
    g.fillRect(x, y + d, lw, 34);
  };
  for (let y = 0; y < FLOORS; y++) {
    const fy = y * h;
    if (style !== 'offices') {
      g.fillStyle = 'rgba(60,54,46,0.18)';
      g.fillRect(0, fy + h - 6, S, 6);
    }
    for (let x = 0; x < BAYS; x++) {
      const bx = x * w;
      if (style === 'offices') {
        glass(bx, fy + h * 0.18, w, h * 0.66);
        g.fillStyle = 'rgba(230,234,238,0.65)';
        g.fillRect(bx, fy + h * 0.18, 5, h * 0.66);
        g.fillRect(bx + w / 2, fy + h * 0.18, 4, h * 0.66);
      } else if (style === 'plain') {
        if (rng.next() < 0.4) {
          glass(bx + w * 0.36, fy + h * 0.3, w * 0.28, h * 0.34);
          frame(bx + w * 0.36, fy + h * 0.3, w * 0.28, h * 0.34, '#8d8578', 2);
        }
      } else if (style === 'balconies' && x % 2 === 0) {
        // A deep balcony with a door and a railing
        g.fillStyle = '#4a443d';
        g.fillRect(bx + 14, fy + h * 0.14, w - 28, h * 0.76);
        g.fillStyle = '#7b5a3c';
        g.fillRect(bx + w * 0.16, fy + h * 0.24, w * 0.28, h * 0.66);
        glass(bx + w * 0.52, fy + h * 0.3, w * 0.32, h * 0.34);
        ledge(bx + 6, fy + h * 0.1, w - 12, 12);
        g.fillStyle = '#cfcabf';
        g.fillRect(bx + 8, fy + h * 0.58, w - 16, 9);
        g.fillRect(bx + 8, fy + h * 0.9, w - 16, 14);
        for (let k = 0; k <= 14; k++) g.fillRect(bx + 10 + (k * (w - 26)) / 14, fy + h * 0.58, 5, h * 0.33);
        if (rng.next() < 0.5)
          for (let k = 0; k < 4; k++) {
            // Washing on the rail
            g.fillStyle = ['#b9483f', '#e4d9c0', '#3f6f96', '#d9a53c', '#6b9a6a'][Math.floor(rng.next() * 5)]!;
            g.fillRect(bx + 24 + k * w * 0.2, fy + h * 0.59, w * 0.14, h * rng.range(0.14, 0.26));
          }
      } else {
        const [gx, gy, gw, gh] = [bx + w * 0.24, fy + h * 0.28, w * 0.52, h * 0.44];
        glass(gx, gy, gw, gh);
        frame(gx, gy, gw, gh, ['#f2efe8', '#6d4b32', '#5b6166'][Math.floor(rng.next() * 3)]!, 3);
        ledge(gx - 16, gy - 22, gw + 32, 15);
        g.fillStyle = '#d4cfc4';
        g.fillRect(gx - 8, gy + gh, gw + 16, 9);
        if (rng.next() < 0.3) {
          // Air conditioner under the window
          g.fillStyle = '#dfe0dd';
          g.fillRect(gx + gw * 0.2, gy + gh + 16, 58, 36);
          g.fillStyle = '#8f9290';
          g.beginPath();
          g.arc(gx + gw * 0.2 + 22, gy + gh + 34, 13, 0, 7);
          g.fill();
        }
      }
    }
    if (style === 'offices') {
      g.fillStyle = 'rgba(0,0,0,0.16)';
      g.fillRect(0, fy + h * 0.84, S, 5);
    }
  }
  return texture(c);
}

/** Street level, eight bays of 4 m: glass fronts, rolled shutters, open shops and a gate or two. */
export const SHOP_BAYS = 8;
export function shopTexture(rng: Rng) {
  const w = 256;
  const { c, g } = canvas(w * SHOP_BAYS, 256);
  g.fillStyle = '#8d877d';
  g.fillRect(0, 0, c.width, 256);
  const kinds = ['open', 'glass', 'shutter', 'open', 'glass', 'open', 'shutter', 'glass'];
  kinds.forEach((kind, i) => {
    const x = i * w + 14;
    const sw = w - 28;
    if (kind === 'shutter') {
      g.fillStyle = ['#6f8296', '#8a8f93'][i % 2]!;
      g.fillRect(x, 66, sw, 182);
      for (let y = 66; y < 248; y += 9) {
        g.fillStyle = 'rgba(0,0,0,0.22)';
        g.fillRect(x, y, sw, 3);
        g.fillStyle = 'rgba(255,255,255,0.12)';
        g.fillRect(x, y + 3, sw, 2);
      }
      return;
    }
    const inside = g.createLinearGradient(0, 66, 0, 248);
    inside.addColorStop(0, kind === 'open' ? '#5a4c38' : '#51606a');
    inside.addColorStop(1, '#1b1a19');
    g.fillStyle = inside;
    g.fillRect(x, 66, sw, 182);
    // Tube light, shelves and goods
    g.fillStyle = 'rgba(255,246,220,0.85)';
    g.fillRect(x + sw * 0.2, 76, sw * 0.6, 5);
    for (let r = 0; r < 4; r++)
      for (let k = 0; k < 15; k++) {
        g.fillStyle = `hsl(${rng.range(0, 360)} ${rng.range(25, 65)}% ${rng.range(30, 60)}%)`;
        g.fillRect(x + 6 + (k * (sw - 12)) / 15, 100 + r * 34 + rng.range(0, 8), (sw - 20) / 17, rng.range(12, 24));
      }
    if (kind === 'glass') {
      g.fillStyle = 'rgba(150,180,196,0.32)';
      g.fillRect(x, 66, sw, 182);
      g.fillStyle = '#d5d8d9';
      for (const k of [0, 0.36, 0.64, 1]) g.fillRect(x + (sw - 7) * k, 66, 7, 182);
      g.fillStyle = 'rgba(255,255,255,0.14)';
      g.beginPath();
      g.moveTo(x + 30, 66);
      g.lineTo(x + 90, 66);
      g.lineTo(x + 20, 248);
      g.lineTo(x, 248);
      g.lineTo(x, 180);
      g.fill();
    } else {
      // Counter
      g.fillStyle = '#a58d68';
      g.fillRect(x + 8, 206, sw * 0.6, 42);
    }
  });
  return texture(c);
}

const WORDS: Record<string, string[]> = {
  restaurant: ['RESTAURANT', 'FAMILY RESTAURANT', 'KITCHEN'],
  fast_food: ['SNACKS', 'JUICE CENTRE', 'BURGERS'],
  cafe: ['CAFE', 'COFFEE HOUSE'],
  bakery: ['BAKERY', 'BAKERY & SWEETS'],
  pharmacy: ['PHARMACY'],
  grocery: ['SUPERMARKET', 'GROCERY'],
  clothing_store: ['FASHION', 'TAILORS', 'GARMENTS'],
  bank: ['BANK'],
  atm: ['ATM'],
  hospital: ['CLINIC'],
  dentist: ['DENTAL CARE'],
  hairdresser: ['SALON'],
  lodging: ['HOTEL'],
  bar: ['BAR'],
  school: ['ACADEMY'],
  office: ['OFFICES'],
  shop: ['MOBILES', 'ELECTRONICS', 'HARDWARE', 'OPTICIANS', 'BOOKS', 'FOOTWEAR', 'JEWELLERS', 'FURNITURE'],
};
const SOUTH_ASIA: Record<string, string[]> = {
  restaurant: ['VEG RESTAURANT', 'BIRYANI HOUSE', 'TIFFIN ROOM'],
  fast_food: ['JUICE CENTRE', 'CHAT CENTRE', 'TEA STALL'],
  pharmacy: ['MEDICALS'],
  grocery: ['PROVISION STORES', 'FRESH VEGETABLES'],
  clothing_store: ['SILKS & SAREES', 'READYMADES', 'TAILORS'],
  shop: ['MOBILES', 'ELECTRICALS', 'HARDWARE', 'OPTICALS', 'STATIONERY', 'FOOTWEAR', 'JEWELLERS', 'XEROX'],
};

const SIGN_PAINTS = [
  ['#c8202c', '#ffffff'], ['#f4c21c', '#1a1a1a'], ['#0d5ea8', '#ffffff'], ['#f3f1ea', '#b01620'], ['#16713f', '#ffffff'], ['#1b1c1f', '#f5d27a'], ['#e36a18', '#ffffff'], ['#f3f1ea', '#12406e'],
];
/** How many real names fit on their sheet. */
export const MOST_NAMES = 248;
/** The names the map gives to shops along the road, in plain lettering: no logos or brand colours. */
export function nameSheet(names: string[]) {
  const [cols, rows] = [8, Math.max(1, Math.ceil(Math.min(names.length, MOST_NAMES) / 8))];
  const { c, g } = canvas(2048, rows * 64);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  names.slice(0, MOST_NAMES).forEach((name, i) => {
    const x = (i % cols) * 256;
    const y = Math.floor(i / cols) * 64;
    let hash = 7;
    for (const ch of name) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
    const [bg, ink] = SIGN_PAINTS[hash % SIGN_PAINTS.length]!;
    g.fillStyle = bg!;
    g.fillRect(x, y, 256, 64);
    g.fillStyle = ink!;
    let size = 44;
    do g.font = `700 ${size}px "Barlow Condensed", "Arial Narrow", Arial, sans-serif`;
    while (g.measureText(name).width > 238 && (size -= 2) > 16);
    g.fillText(name, x + 128, y + 34, 242);
  });
  return { map: texture(c, false), box: (i: number) => ({ u: (i % cols) / cols, v: 1 - (Math.floor(i / cols) + 1) / rows, w: 1 / cols, h: 1 / rows }) };
}

/** A sheet of shop signs, with where to find a sign for each kind of place. Trades only. */
export function signSheet(southAsia: boolean) {
  const words = southAsia ? { ...WORDS, ...SOUTH_ASIA } : WORDS;
  const list = Object.entries(words).flatMap(([kind, w]) => w.map((text) => ({ kind, text })));
  const cols = 4;
  const rows = Math.ceil(list.length / cols);
  const { c, g } = canvas(2048, rows * 128);
  const at = new Map<string, number[]>();
  list.forEach(({ kind, text }, i) => {
    const x = (i % cols) * 512;
    const y = Math.floor(i / cols) * 128;
    const [bg, ink] = SIGN_PAINTS[(i * 5) % SIGN_PAINTS.length]!;
    g.fillStyle = bg!;
    g.fillRect(x, y, 512, 128);
    g.strokeStyle = ink!;
    g.lineWidth = 5;
    g.strokeRect(x + 9, y + 9, 494, 110);
    g.fillStyle = ink!;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    let size = 84;
    do g.font = `700 ${size}px "Barlow Condensed", "Arial Narrow", Arial, sans-serif`;
    while (g.measureText(text).width > 440 && (size -= 4) > 20);
    g.fillText(text, x + 256, y + 70);
    const ids = at.get(kind);
    if (ids) ids.push(i);
    else at.set(kind, [i]);
  });
  const map = texture(c, false);
  /** The corner of a sign in the sheet, and its size there. */
  const box = (i: number) => ({ u: (i % cols) / cols, v: 1 - (Math.floor(i / cols) + 1) / rows, w: 1 / cols, h: 1 / rows });
  return { map, box, of: (kind: string) => at.get(kind) ?? [], count: list.length };
}

/** Painted kerbstones: two stones per picture. */
export function kerbTexture(southAsia: boolean) {
  const { c, g } = canvas(128, 32);
  g.fillStyle = southAsia ? '#d9a81e' : '#b9b6ae';
  g.fillRect(0, 0, 128, 32);
  g.fillStyle = southAsia ? '#1d1c1b' : '#a5a29a';
  g.fillRect(64, 0, 64, 32);
  g.fillStyle = 'rgba(0,0,0,0.25)';
  for (let i = 0; i < 60; i++) g.fillRect((i * 47) % 128, (i * 13) % 32, 5, 2);
  g.fillRect(62, 0, 3, 32);
  return texture(c);
}

export function paverTexture() {
  const { c, g } = canvas(128, 128);
  for (let y = 0; y < 4; y++)
    for (let x = 0; x < 4; x++) {
      const k = 142 + ((x * 7 + y * 13) % 5) * 7;
      g.fillStyle = (x + y) % 2 ? `rgb(${k + 8},${k - 4},${k - 18})` : `rgb(${k},${k - 2},${k - 8})`;
      g.fillRect(x * 32, y * 32, 31, 31);
    }
  return texture(c);
}

/** Steel railing between the footpath and the road, 2 m per picture. */
export function railingTexture() {
  const { c, g } = canvas(128, 64);
  g.fillStyle = '#9aa1a6';
  g.fillRect(0, 2, 128, 6);
  g.fillRect(0, 50, 128, 5);
  for (let x = 0; x < 128; x += 16) g.fillRect(x, 4, 4, 50);
  g.fillStyle = '#70777c';
  g.fillRect(0, 0, 9, 64);
  return texture(c);
}

/** A street name board, as at the corners of real streets. */
export function nameBoard(name: string, southAsia: boolean) {
  const { c, g } = canvas(1024, 224);
  g.fillStyle = southAsia ? '#0b6b3a' : '#11508c';
  g.fillRect(0, 0, 1024, 224);
  g.strokeStyle = '#fff';
  g.lineWidth = 9;
  g.strokeRect(14, 14, 996, 196);
  g.fillStyle = '#fff';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  let size = 128;
  do g.font = `600 ${size}px "Barlow Condensed", "Arial Narrow", Arial, sans-serif`;
  while (g.measureText(name).width > 930 && (size -= 6) > 30);
  g.fillText(name, 512, 120);
  return texture(c, false);
}

/** A plastered plot wall in panels, 6 m per picture, stained along the foot and with old posters. */
export function wallTexture() {
  const { c, g } = canvas(512, 160);
  g.fillStyle = '#c9c1b1';
  g.fillRect(0, 0, 512, 160);
  g.fillStyle = '#a89f8f';
  for (const x of [0, 256]) g.fillRect(x, 0, 26, 160);
  g.fillRect(0, 0, 512, 12);
  const damp = g.createLinearGradient(0, 70, 0, 160);
  damp.addColorStop(0, 'rgba(66,56,42,0)');
  damp.addColorStop(1, 'rgba(66,56,42,0.6)');
  g.fillStyle = damp;
  g.fillRect(0, 70, 512, 90);
  for (let i = 0; i < 40; i++) {
    g.fillStyle = 'rgba(50,46,36,0.12)';
    g.fillRect((i * 97) % 512, 12, 3 + (i % 5) * 2, 20 + ((i * 31) % 90));
  }
  for (const [x, w, a, b] of [[300, 40, '#d8d0b8', '#a8322b'], [345, 40, '#d8d0b8', '#a8322b'], [420, 48, '#cfd6da', '#2b5b8a']] as const) {
    g.fillStyle = a;
    g.fillRect(x, 48, w, 56);
    g.fillStyle = b;
    g.fillRect(x + 4, 54, w - 8, 16);
    g.fillRect(x + 4, 78, w - 16, 4);
    g.fillRect(x + 4, 88, w - 12, 4);
  }
  return texture(c);
}
