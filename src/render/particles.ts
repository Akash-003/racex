import * as THREE from 'three';
import { sparkTexture, smokeTexture } from './textures';

// Pooled particles: crash sparks, dust and finish-line confetti.

interface Pool {
  points: THREE.Points;
  pos: Float32Array;
  vel: Float32Array;
  life: Float32Array;
  col: Float32Array | null;
  next: number;
  gravity: number;
  drag: number;
  maxLife: number;
}

function makePool(size: number, mat: THREE.PointsMaterial, gravity: number, drag: number, maxLife: number, colors: boolean): Pool {
  const pos = new Float32Array(size * 3).fill(-99999);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  let col: Float32Array | null = null;
  if (colors) {
    col = new Float32Array(size * 3).fill(1);
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    mat.vertexColors = true;
  }
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  return { points, pos, vel: new Float32Array(size * 3), life: new Float32Array(size), col, next: 0, gravity, drag, maxLife };
}

export class Particles {
  private spark: Pool;
  private dustP: Pool;
  private conf: Pool;
  private acc = 0;
  private accDust = 0;

  constructor(scene: THREE.Scene) {
    this.spark = makePool(
      400,
      new THREE.PointsMaterial({ size: 0.18, map: sparkTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffc070 }),
      -14,
      1.5,
      0.6,
      false,
    );
    this.dustP = makePool(
      200,
      new THREE.PointsMaterial({ size: 1.6, map: smokeTexture(), transparent: true, depthWrite: false, color: 0xd9c4a5, opacity: 0.5 }),
      0.6,
      2,
      1.4,
      false,
    );
    this.conf = makePool(600, new THREE.PointsMaterial({ size: 0.22, transparent: true, depthWrite: false }), -4, 0.8, 4.5, true);
    scene.add(this.spark.points, this.dustP.points, this.conf.points);
  }

  private emit(p: Pool, x: number, y: number, z: number, vx: number, vy: number, vz: number, c?: THREE.Color) {
    const i = p.next;
    p.next = (p.next + 1) % p.life.length;
    p.pos.set([x, y, z], i * 3);
    p.vel.set([vx, vy, vz], i * 3);
    p.life[i] = p.maxLife * (0.6 + Math.random() * 0.4);
    if (c && p.col) p.col.set([c.r, c.g, c.b], i * 3);
  }

  sparks(at: THREE.Vector3, speed: number, dt: number) {
    this.acc += dt * Math.min(240, speed * 6);
    while (this.acc > 1) {
      this.acc -= 1;
      this.emit(this.spark, at.x, at.y, at.z, (Math.random() - 0.5) * 6, Math.random() * 4, (Math.random() - 0.5) * 6);
    }
  }

  dust(at: THREE.Vector3, dt: number) {
    this.accDust += dt * 30;
    while (this.accDust > 1) {
      this.accDust -= 1;
      this.emit(this.dustP, at.x + (Math.random() - 0.5), at.y, at.z + (Math.random() - 0.5), (Math.random() - 0.5) * 1.5, 0.8 + Math.random(), (Math.random() - 0.5) * 1.5);
    }
  }

  confetti(at: THREE.Vector3) {
    const c = new THREE.Color();
    const palette = [0xff3d6e, 0xffb03b, 0x36d6ff, 0xb6ff5c, 0xffffff];
    for (let i = 0; i < 500; i++) {
      c.setHex(palette[i % palette.length]!);
      this.emit(this.conf, at.x + (Math.random() - 0.5) * 12, at.y, at.z + (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 8, Math.random() * 6, (Math.random() - 0.5) * 8, c);
    }
  }

  clear() {
    for (const p of [this.spark, this.dustP, this.conf]) {
      p.pos.fill(-99999);
      p.life.fill(0);
      p.points.geometry.attributes.position!.needsUpdate = true;
    }
  }

  update(dt: number) {
    for (const p of [this.spark, this.dustP, this.conf]) {
      const drag = Math.exp(-p.drag * dt);
      let any = false;
      for (let i = 0; i < p.life.length; i++) {
        if (p.life[i]! <= 0) continue;
        any = true;
        p.life[i]! -= dt;
        const k = i * 3;
        p.vel[k]! *= drag;
        p.vel[k + 1] = p.vel[k + 1]! * drag + p.gravity * dt;
        p.vel[k + 2]! *= drag;
        p.pos[k]! += p.vel[k]! * dt;
        p.pos[k + 1]! += p.vel[k + 1]! * dt;
        p.pos[k + 2]! += p.vel[k + 2]! * dt;
        if (p.life[i]! <= 0) p.pos[k + 1] = -99999;
      }
      if (any) {
        p.points.geometry.attributes.position!.needsUpdate = true;
        if (p.col) p.points.geometry.attributes.color!.needsUpdate = true;
      }
    }
  }
}
