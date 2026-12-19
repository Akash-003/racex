import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { RaceSim } from '../sim/sim';
import { TOP_SPEED } from '../sim/sim';
import type { Rider } from '../sim/types';
import { buildBike, buildCar, buildRider, type BikeModel, type CarModel, type RiderModel } from './models';
import { buildWorld, PALETTE, type World } from './world';

const MAX_LEAN = 0.75; // radians

interface RiderView {
  bike: BikeModel;
  rider: RiderModel;
}

export interface Quality {
  mobile: boolean;
  bloom: boolean;
  shadows: boolean;
  maxPixelRatio: number;
}

export class View {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(64, 1, 0.1, 5000);
  private composer: EffectComposer | null = null;
  private world: World;
  private riders: RiderView[] = [];
  private cars: CarModel[] = [];
  private speedLines: THREE.InstancedMesh;
  private shake = 0;
  private pixelRatio: number;
  private frameTimes: number[] = [];
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private camX = 0;
  private tmp = { x: 0, y: 0, z: 0 };
  private tmp2 = { x: 0, y: 0, z: 0 };

  constructor(
    private sim: RaceSim,
    canvas: HTMLCanvasElement,
    private quality: Quality,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !quality.mobile, powerPreference: 'high-performance' });
    this.pixelRatio = Math.min(devicePixelRatio, quality.maxPixelRatio);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    this.scene.fog = new THREE.Fog(PALETTE.fog, 60, quality.mobile ? 520 : 800);
    this.scene.background = new THREE.Color(PALETTE.skyHorizon);
    this.world = buildWorld(sim.track, {
      shadows: quality.shadows,
      maxAniso: this.renderer.capabilities.getMaxAnisotropy(),
      detail: quality.mobile ? 0.6 : 1,
    });
    this.scene.add(this.world.group);

    for (const r of sim.riders) {
      const bike = buildBike(r.color);
      const rider = buildRider(r.color);
      this.scene.add(bike.root, rider.root);
      this.riders.push({ bike, rider });
    }
    for (let i = 0; i < sim.traffic.length; i++) {
      const car = buildCar();
      this.scene.add(car.root);
      this.cars.push(car);
    }

    // Speed streaks drawn close to the camera.
    const streak = new THREE.BoxGeometry(0.02, 0.02, 3);
    this.speedLines = new THREE.InstancedMesh(streak, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, fog: false, depthWrite: false }), 60);
    this.speedLines.frustumCulled = false;
    this.camera.add(this.speedLines);
    this.scene.add(this.camera);
    const m = new THREE.Matrix4();
    for (let i = 0; i < 60; i++) {
      const a = Math.random() * Math.PI * 2;
      const rad = 2.2 + Math.random() * 3;
      m.makeTranslation(Math.cos(a) * rad, Math.sin(a) * rad * 0.6, -Math.random() * 30);
      this.speedLines.setMatrixAt(i, m);
    }

    if (quality.bloom) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), 0.45, 0.5, 0.9));
      this.composer.addPass(new OutputPass());
    }
    this.resize();
    addEventListener('resize', () => this.resize());
    this.snapCamera();
  }

  resize() {
    const w = innerWidth;
    const h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Swap in a fresh race on the same track (the world and models are reused). */
  reset(sim: RaceSim) {
    this.sim = sim;
    this.shake = 0;
    this.snapCamera();
  }

  addShake(amount: number) {
    this.shake = Math.min(1.2, this.shake + amount);
  }

  private snapCamera() {
    this.updateCamera(1, true);
  }

  private placeOnTrack(obj: THREE.Object3D, s: number, x: number, yaw = 0) {
    const track = this.sim.track;
    const p = track.worldAt(s, x, this.tmp);
    const ahead = track.worldAt(s + 2, x, this.tmp2);
    obj.position.set(p.x, p.y, p.z);
    obj.rotation.order = 'YXZ';
    obj.rotation.y = Math.atan2(ahead.x - p.x, ahead.z - p.z) + yaw;
    obj.rotation.x = -Math.atan2(ahead.y - p.y, 2);
  }

  private updateRider(r: Rider, v: RiderView, time: number, dt: number) {
    const { bike, rider } = v;
    this.placeOnTrack(bike.root, r.s, r.x);
    bike.lean.rotation.z = r.lean * MAX_LEAN;
    const spin = (r.speed / 0.33) * dt;
    for (const w of bike.wheels) w.rotation.x += spin;

    if (r.state === 'crashed') {
      // The rider tumbles down the road, then jogs back to the bike.
      const k = r.crash;
      const runBack = Math.max(0, Math.min(1, (k.t - 1.9) / 0.8));
      const s = k.s + (r.s - k.s) * runBack;
      const x = k.x + (r.x - k.x) * runBack;
      this.placeOnTrack(rider.root, s, x);
      const tumble = Math.max(0, 1 - k.t / 1.6);
      rider.root.rotation.x += k.t * k.spin * tumble;
      rider.root.rotation.z += Math.sin(k.t * 7) * 0.8 * tumble;
      rider.root.position.y += Math.abs(Math.sin(k.t * 6)) * 0.6 * tumble - (runBack > 0 ? 0 : 0.5);
      if (runBack > 0) {
        rider.torso.rotation.x = 0.2;
        rider.legL.rotation.x = Math.sin(time * 18) * 0.8;
        rider.legR.rotation.x = -Math.sin(time * 18) * 0.8;
        rider.root.position.y += 0.4;
      }
      rider.setWeapon(r.weapon);
      return;
    }

    // Seated on the bike, sharing its lean.
    rider.root.position.copy(bike.root.position);
    rider.root.rotation.copy(bike.root.rotation);
    rider.root.rotation.z = bike.lean.rotation.z;
    rider.root.visible = true;
    rider.torso.rotation.x = 0.75 - Math.min(0.25, r.speed / TOP_SPEED / 4);
    rider.legL.rotation.x = -1.2;
    rider.legR.rotation.x = -1.2;
    rider.legL.rotation.z = 0;
    rider.legR.rotation.z = 0;
    rider.armL.rotation.set(-1.1, 0, 0);
    rider.armR.rotation.set(-1.1, 0, 0);
    rider.setWeapon(r.weapon);

    const a = r.attack;
    if (a) {
      const p = Math.sin(Math.min(1, a.t / 0.3) * Math.PI); // 0 → 1 → 0
      // side +1 = to the rider's right, which is local -x.
      if (a.kind === 'punch') {
        const arm = a.side > 0 ? rider.armR : rider.armL;
        arm.rotation.x = -1.1 - p * 0.4;
        arm.rotation.z = -a.side * p * 1.35;
      } else {
        const leg = a.side > 0 ? rider.legR : rider.legL;
        leg.rotation.x = -1.2 + p * 0.8;
        leg.rotation.z = -a.side * p * 1.2;
      }
    }
  }

  private updateCamera(dt: number, snap = false) {
    const p = this.sim.player;
    const track = this.sim.track;
    const speedK = Math.min(1, p.speed / TOP_SPEED);
    const followS = p.state === 'crashed' ? p.crash.s : p.s;
    const followX = p.state === 'crashed' ? p.crash.x : p.x;
    // Track the rider exactly along the road (no lag at speed); smooth only sideways.
    const k = snap ? 1 : 1 - Math.exp(-dt * 6);
    this.camX += (followX * 0.75 - this.camX) * k;
    const back = 6.2 + speedK * 1.2;
    const cam = track.worldAt(followS - back, this.camX, this.tmp);
    this.camPos.set(cam.x, cam.y + 2.9 + speedK * 0.2, cam.z);
    const look = track.worldAt(followS + 16, this.camX * 0.8, this.tmp2);
    this.camLook.set(look.x, look.y + 0.6, look.z);
    this.camera.position.copy(this.camPos);
    if (this.shake > 0) {
      const s = this.shake * 0.25;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.shake = Math.max(0, this.shake - dt * 2.5);
    }
    this.camera.lookAt(this.camLook);
    this.camera.rotateZ(-p.lean * 0.08);
    const fov = 62 + speedK * 16 + (p.nitroOn ? 6 : 0);
    this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 4);
    this.camera.updateProjectionMatrix();

    // Speed streaks: fade in above ~60% speed, stream past the camera.
    const mat = this.speedLines.material as THREE.MeshBasicMaterial;
    mat.opacity = Math.max(0, (speedK - 0.55) * 0.9) + (p.nitroOn ? 0.25 : 0);
    this.speedLines.position.z = ((this.speedLines.position.z + p.speed * dt * 0.8) % 30);

    // Keep the shadow camera over the player.
    const w = this.world;
    const pp = track.worldAt(p.s, p.x, this.tmp);
    w.sun.position.set(pp.x + w.sunOffset.x, pp.y + w.sunOffset.y, pp.z + w.sunOffset.z);
    w.sun.target.position.set(pp.x, pp.y, pp.z);
    w.sky.position.copy(this.camera.position);
  }

  render(dt: number, time: number) {
    const sim = this.sim;
    sim.riders.forEach((r, i) => this.updateRider(r, this.riders[i]!, time, dt));
    sim.traffic.forEach((c, i) => {
      const m = this.cars[i]!;
      const visible = Math.abs(c.s - sim.player.s) < 900;
      m.root.visible = visible;
      if (!visible) return;
      for (const [kind, g] of Object.entries(m.variants)) g.visible = kind === c.kind;
      if (m.paint.color.getHex() !== c.color) m.paint.color.setHex(c.color);
      this.placeOnTrack(m.root, c.s, c.x, c.speed < 0 ? Math.PI : 0);
    });
    this.updateCamera(dt);

    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
    this.adaptResolution(dt);
  }

  /** Lower the render resolution when frames run slow; raise it back when there is headroom. */
  private adaptResolution(dt: number) {
    this.frameTimes.push(dt);
    if (this.frameTimes.length < 45) return;
    const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.frameTimes.length = 0;
    const max = Math.min(devicePixelRatio, this.quality.maxPixelRatio);
    let next = this.pixelRatio;
    if (avg > 1 / 50) next = Math.max(0.6, this.pixelRatio - 0.15);
    else if (avg < 1 / 58 && this.pixelRatio < max) next = Math.min(max, this.pixelRatio + 0.1);
    if (next !== this.pixelRatio) {
      this.pixelRatio = next;
      this.renderer.setPixelRatio(next);
      this.resize();
    }
  }
}
