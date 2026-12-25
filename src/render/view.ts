import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import type { RaceSim } from '../sim/sim';
import { BIKES, MAX_LEAN, TOP_SPEED } from '../sim/sim';
import type { Rider } from '../sim/types';
import type { Assets } from './assets';
import { buildSportBike, spinWheel, type SportBike, type BikeStyle } from './bike';
import { buildModelBike, glowTexture, type ModelName } from './modelBike';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';

/** Which real model each bike class rides. */
const MODEL_FOR: Record<BikeStyle, ModelName> = { super: 'bmw', naked: 'ducati', tourer: 'triple' };
let MODELS: Record<ModelName, GLTF> | null = null;

/** The player rides the superbike, which keeps the view over it clear. */
const PLAYER_LOOK = { style: 'super' as BikeStyle, accent: 0xffffff, rim: 0xc8202a };
/** Rival trims, picked by rider id so two bikes of one type still differ. */
const RIVAL_TRIMS: { accent: number; rim: number }[] = [
  { accent: 0x111111, rim: 0x16171a },
  { accent: 0xf2f2f2, rim: 0xc9a04a },
  { accent: 0x2a2c30, rim: 0x6d727a },
  { accent: 0xffffff, rim: 0xc8202a },
  { accent: 0x111111, rim: 0xc9a04a },
  { accent: 0xf0c020, rim: 0xd0d4da },
];
const RACE_NUMBERS = [21, 8, 64, 17, 52, 35];
function bikeFor(r: Rider, look: number): SportBike {
  const trim = r.color === 0xf5f5f5 ? PLAYER_LOOK : RIVAL_TRIMS[look % RIVAL_TRIMS.length]!;
  if (MODELS) {
    const name = MODEL_FOR[r.bike.kind as BikeStyle];
    return buildModelBike(MODELS[name], name, r.color, trim.accent);
  }
  return buildSportBike(r.color, trim.accent, r.bike.kind as BikeStyle, trim.rim, RACE_NUMBERS[look % RACE_NUMBERS.length]);
}
import { buildCar, type CarModel } from './cars';
import { RiderRig, type RiderAction } from './rider';
import { buildWorld, type World } from './world';
import type { Track } from '../sim/track';
import { Particles } from './particles';
import { SpeedBlur } from './speedBlur';

const TYRE_HALF_WIDTH = 0.09;

interface RiderView {
  color: number;
  bike: SportBike;
  rig: RiderRig;
  prevState: Rider['state'];
  slideYaw: number;
  slideYawSpeed: number;
  finishT: number;
  /** Roll of the bike right now, kept so a wreck finishes falling smoothly. */
  roll: number;
  wreckT: number;
  /** Roll at which the bike rests on each side. */
  rest: { left: number; right: number };
}

/**
 * How a bike lies on each side: tipped over about its tyres until the bars, pegs or bodywork
 * touch the road, as a real one does.
 */
function restPose(bike: SportBike): RiderView['rest'] {
  const pts: number[] = [];
  bike.lean.updateWorldMatrix(true, true);
  const toLean = bike.lean.matrixWorld.clone().invert();
  const m = new THREE.Matrix4();
  const v = new THREE.Vector3();
  bike.lean.traverse((o) => {
    const mesh = o as THREE.Mesh;
    // The nitro flame is hidden on a fallen bike.
    if (!mesh.isMesh || mesh.parent === bike.flame || mesh.parent?.parent === bike.flame) return;
    const pos = mesh.geometry.attributes.position!;
    m.multiplyMatrices(toLean, mesh.matrixWorld);
    for (let i = 0; i < pos.count; i += 11) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      pts.push(v.x, v.y);
    }
  });
  const side = (sign: number) => {
    for (let roll = 0.7; ; roll += 0.04) {
      const sin = sign * Math.sin(roll);
      const cos = Math.cos(roll);
      // A few points may dig in: a lever or mirror tip should not hold up the whole bike.
      let under = 0;
      for (let i = 0; i < pts.length; i += 2) if (pts[i]! * sin + pts[i + 1]! * cos < -TYRE_HALF_WIDTH - 0.03) under++;
      if (under > pts.length * 0.0015 || roll > 1.5) return roll - 0.04;
    }
  };
  // Positive roll tips the bike towards -x.
  return { left: side(1), right: side(-1) };
}

export interface Quality {
  mobile: boolean;
  bloom: boolean;
  shadows: boolean;
  maxPixelRatio: number;
}

export type GraphicsLevel = 'auto' | 'high' | 'low';

export type CameraMode = 'chase' | 'attract' | 'finish' | 'flight';

const VignetteShader = {
  uniforms: { tDiffuse: { value: null }, amount: { value: 0.35 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader:
    `uniform sampler2D tDiffuse; uniform float amount; varying vec2 vUv;
    void main(){
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 d = vUv - 0.5;
      vec3 col = c.rgb * (1.0 - dot(d, d) * amount * 2.2);
      // Film-like grade: a little less colour, deeper contrast, cool shadows and warm highlights.
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(lum), col, 0.84);
      col = 0.3 * pow(max(col, 0.0) / 0.3, vec3(1.12));
      col *= mix(vec3(0.93, 0.99, 1.08), vec3(1.03, 1.0, 0.95), smoothstep(0.02, 0.5, lum));
      gl_FragColor = vec4(col, c.a);
    }`,
};

export class View {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(64, 1, 0.1, 9000);
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  private world: World;
  private riders: RiderView[] = [];
  private cars: CarModel[] = [];
  private particles: Particles;
  private speedBlur: SpeedBlur;
  private blurAmount = 0;
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)');
  private shake = 0;
  private pixelRatio: number;
  private frameTimes: number[] = [];
  private slowSpells = 0;
  /** Typical frame time before each step down in resolution. */
  private steps: number[] = [];
  private settled = false; // auto graphics has found its level
  private graphics: GraphicsLevel = 'auto';
  private effects = true; // bloom and shadows; auto turns them off on slow devices
  private camX = 0;
  private flown = 0; // how far along the track the camera flight is
  private camPos = new THREE.Vector3();
  private camLook = new THREE.Vector3();
  private orbit = 0;
  private orbitHold = 0; // seconds the turntable waits after a drag
  private tmp = { x: 0, y: 0, z: 0 };
  private tmp2 = { x: 0, y: 0, z: 0 };
  cameraMode: CameraMode = 'attract';
  playerSteer = 0;

  constructor(
    private sim: RaceSim,
    canvas: HTMLCanvasElement,
    private quality: Quality,
    assets: Assets,
  ) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !quality.mobile, powerPreference: 'high-performance' });
    this.pixelRatio = Math.min(devicePixelRatio, quality.maxPixelRatio);
    this.renderer.setPixelRatio(this.pixelRatio);
    // Reading shader logs makes the browser wait for every compile.
    this.renderer.debug.checkShaderErrors = false;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.85;
    this.renderer.shadowMap.enabled = quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    MODELS = assets.bikes;
    this.assets = assets;
    this.world = this.buildScenery(sim.track);

    sim.riders.forEach((r) => {
      const bike = this.bikeOf(r);
      const rig = new RiderRig(assets.rider, r.color);
      this.scene.add(bike.root);
      rig.mount(bike);
      this.riders.push({ bike, color: r.color, rig, prevState: 'riding', slideYaw: 0, slideYawSpeed: 0, finishT: 0, roll: 0, wreckT: 0, rest: restPose(bike) });
    });
    this.fitTraffic();
    this.particles = new Particles(this.scene);
    this.speedBlur = new SpeedBlur(quality.mobile ? 7 : 14);
    this.scene.add(this.camera);

    if (quality.bloom) {
      // Multisampled target keeps edges smooth with post-processing on.
      const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
      this.composer = new EffectComposer(this.renderer, rt);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.15, 0.4, 1.6);
      this.composer.addPass(this.bloom);
      this.composer.addPass(new ShaderPass(VignetteShader));
      this.composer.addPass(new OutputPass());
    }
    this.resize();
    addEventListener('resize', () => this.resize());
    this.updateCamera(1, true);
  }

  resize() {
    const w = innerWidth;
    const h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer?.setPixelRatio(this.pixelRatio);
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Swap in a fresh race on the same track (the world and models are reused). */
  private assets: Assets;

  /** Built tracks are kept: rebuilding one means uploading and compiling everything again. */
  private worlds = new Map<Track, World>();

  /** Build a track ahead of time and draw it once, so showing it later is instant. */
  prepare(track: Track) {
    if (this.worlds.has(track)) return Promise.resolve();
    return (this.busy = this.raise(track).finally(() => (this.busy = null)));
  }
  /** Set while a track is being prepared: the picture holds still until it is done. */
  busy: Promise<void> | null = null;

  private async raise(track: Track) {
    this.show(track);
    // Everything must be drawn, wherever the camera is, for its data to reach the graphics card.
    const culled: THREE.Object3D[] = [];
    this.world.group.traverse((o) => {
      if (o.frustumCulled) culled.push(o);
      o.frustumCulled = false;
    });
    await this.warmUp();
    this.draw(0);
    this.catchUp();
    for (const o of culled) o.frustumCulled = true;
    this.show(this.sim.track);
  }

  /** Every machine seen so far, by colour and type, built once and kept. */
  private garage = new Map<string, SportBike>();
  /** Which trim and number go with each colour, wherever its rider starts. */
  private looks = new Map<number, number>();
  private bikeOf(r: Rider) {
    if (!this.looks.has(r.color)) this.looks.set(r.color, r.id);
    const key = `${r.color}-${r.bike.kind}`;
    let bike = this.garage.get(key);
    if (!bike) this.garage.set(key, (bike = bikeFor(r, this.looks.get(r.color)!)));
    return bike;
  }

  /**
   * Draw everything a race can show once, behind the loading screen: rivals, every kind of car, your
   * other bikes, nitro flames, sparks. Otherwise each one stalls the game the first time it appears.
   */
  async rehearse() {
    const player = this.sim.player;
    const extra = (['super', 'naked', 'tourer'] as const).filter((k) => k !== player.bike.kind).map((k) => this.bikeOf({ ...player, bike: BIKES[k] }).root);
    this.scene.add(...extra);
    this.sim.riders.forEach((r, i) => r.isCop && this.flashCopLights(this.riders[i]!.bike, 0));
    const was: [THREE.Object3D, boolean, boolean][] = [];
    this.scene.traverse((o) => {
      was.push([o, o.visible, o.frustumCulled]);
      o.visible = true;
      o.frustumCulled = false;
    });
    await this.warmUp();
    if (this.composer) this.composer.render(0);
    else this.renderer.render(this.scene, this.camera);
    this.speedBlur.render(this.renderer, 0.1, new THREE.Vector2(0.5, 0.5), new THREE.Vector2(0.5, 0.3));
    this.catchUp();
    for (const [o, visible, culled] of was) {
      o.visible = visible;
      o.frustumCulled = culled;
    }
    this.scene.remove(...extra);
  }

  /** Wait for the graphics card to finish, so nothing is left to stutter what comes next. */
  private catchUp() {
    const gl = this.renderer.getContext();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }

  /** A model for every car in the race: harder levels and longer tracks have more of them. */
  private fitTraffic() {
    const n = this.sim.traffic.length;
    while (this.cars.length < n) {
      const car = buildCar();
      this.scene.add(car.root);
      this.cars.push(car);
    }
    this.cars.forEach((c, i) => i >= n && (c.root.visible = false));
  }

  /** Swap the scenery. */
  private show(track: Track) {
    const old = this.world;
    this.scene.remove(old.group);
    // One shadow map at a time is enough.
    old.sun.shadow.map?.dispose();
    old.sun.shadow.map = null;
    this.world = this.buildScenery(track);
    this.setEffects(this.effects);
    this.frameTimes.length = 0;
  }

  /** Start the flight over the track from its beginning. */
  fly() {
    this.flown = 0;
    this.cameraMode = 'flight';
    this.updateCamera(0, true);
  }

  /** Let go of a track's scenery. Pictures and models that other tracks use stay. */
  forget(track: Track) {
    const world = this.worlds.get(track);
    if (!world || world === this.world) return;
    this.worlds.delete(track);
    world.sun.shadow.map?.dispose();
    world.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.geometry) return;
      mesh.geometry.dispose();
      if (o instanceof THREE.InstancedMesh) o.dispose();
      for (const m of [mesh.material].flat()) {
        for (const v of Object.values(m)) if (v instanceof THREE.CanvasTexture) v.dispose();
        m.dispose();
      }
    });
  }

  /** Compile the shaders for what is on screen without freezing the page. */
  async warmUp() {
    this.updateCamera(1, true);
    // Programs depend on where the picture is drawn, so compile for the real target.
    this.renderer.setRenderTarget(this.composer ? this.composer.readBuffer : null);
    const ready = this.renderer.compileAsync(this.scene, this.camera);
    this.renderer.setRenderTarget(null);
    await Promise.race([ready, new Promise((r) => setTimeout(r, 10000))]);
  }

  private buildScenery(track: Track) {
    const world = this.worlds.get(track) ?? buildWorld(track, this.renderer, this.assets, { shadows: this.quality.shadows, mobile: this.quality.mobile });
    this.scene.fog = new THREE.Fog(world.fogColor, world.haze[0], this.quality.mobile ? Math.min(2200, world.haze[1]) : world.haze[1]);
    this.scene.environment = world.envMap;
    this.scene.environmentIntensity = world.ambient;
    // Turn the photo so its sun lines up with the scene's sun.
    this.scene.environmentRotation.y = Math.atan2(world.sunDir.z, world.sunDir.x);
    this.scene.add(world.group);
    this.worlds.set(track, world);
    return world;
  }

  reset(sim: RaceSim) {
    if (sim.track !== this.world.track) {
      this.show(sim.track);
    }
    this.sim = sim;
    this.fitTraffic();
    this.prev = new Float64Array(0);
    this.shake = 0;
    // The same colours race every time, but online they start in another order.
    this.riders = sim.riders.map((r) => this.riders.find((v) => v.color === r.color)!);
    this.riders.forEach((v, i) => {
      const r = sim.riders[i]!;
      const bike = this.bikeOf(r);
      if (v.bike !== bike) {
        // Someone picked another machine: swap the model.
        this.scene.remove(v.bike.root);
        v.bike = bike;
        v.rest = restPose(v.bike);
        this.scene.add(v.bike.root);
      }
      v.prevState = 'riding';
      v.slideYaw = 0;
      v.finishT = 0;
      v.wreckT = 0;
      v.roll = 0;
      v.rig.mount(v.bike);
    });
    this.particles.clear();
    this.updateCamera(1, true);
  }

  /** Turn the showroom turntable by hand; it resumes spinning shortly after. */
  turnShowroom(radians: number) {
    this.orbit += radians;
    this.orbitHold = 2.5;
  }

  addShake(amount: number) {
    this.shake = Math.min(1.2, this.shake + amount);
  }

  /** Screen position (CSS px) above a rider's head, or null when off screen. */
  screenPos(i: number): { x: number; y: number; dist: number } | null {
    const v = this.riders[i]!;
    const p = new THREE.Vector3(0, 2.1, -0.2);
    v.bike.lean.localToWorld(p);
    const dist = p.distanceTo(this.camera.position);
    p.project(this.camera);
    if (p.z > 1 || p.z < -1) return null;
    return { x: (p.x * 0.5 + 0.5) * innerWidth, y: (-p.y * 0.5 + 0.5) * innerHeight, dist };
  }

  /** Red and blue lights on the police bike, flashing in turn. */
  private flashCopLights(bike: SportBike, t: number) {
    let lights = bike.root.userData.copLights as THREE.Mesh[] | undefined;
    if (!lights) {
      lights = [0xff2030, 0x2a6bff].map((c, i) => {
        const m = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), new THREE.MeshBasicMaterial({ color: c, toneMapped: false }));
        m.position.set(i ? 0.14 : -0.14, 1.12, -0.75);
        const glow = new THREE.Sprite(new THREE.SpriteMaterial({ color: c, map: glowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
        glow.scale.setScalar(1.1);
        m.add(glow);
        bike.lean.add(m);
        return m;
      });
      bike.root.userData.copLights = lights;
    }
    const phase = Math.floor(t * 6) % 4;
    lights[0]!.visible = phase === 0 || phase === 1;
    lights[1]!.visible = phase === 2 || phase === 3;
  }

  private placeOnTrack(obj: THREE.Object3D, s: number, x: number, yaw = 0) {
    const track = this.sim.track;
    const p = track.worldAt(s, x, this.tmp);
    const ahead = track.worldAt(s + 2, x, this.tmp2);
    obj.position.set(p.x, p.y, p.z);
    obj.rotation.order = 'YXZ';
    obj.rotation.y = Math.atan2(ahead.x - p.x, ahead.z - p.z) + yaw;
    // Pitch with the slope in the direction the object faces: a car turned round
    // to come towards us must tilt the other way, or it noses into the road.
    const slope = Math.atan2(ahead.y - p.y, 2);
    obj.rotation.x = -slope * Math.cos(yaw);
    obj.rotation.z = -slope * Math.sin(yaw);
  }

  private updateRider(r: Rider, v: RiderView, dt: number, near: boolean) {
    const { bike, rig } = v;
    const i = this.riders.indexOf(v);
    const rs = this.riderS(i);
    // In the showroom your bike stands on the centre line, clear of roadside plants.
    const rx = this.cameraMode === 'attract' && r.isPlayer ? 0 : this.riderX(i);
    // State changes
    if (r.state !== v.prevState) {
      if (r.state === 'crashed') {
        rig.detach(this.scene);
        v.slideYawSpeed = (Math.random() < 0.5 ? -1 : 1) * (1.5 + Math.random() * 2);
        v.slideYaw = -r.yaw; // slide on from the way the bike was pointing
      }
      if (v.prevState === 'crashed' && r.state === 'riding') {
        v.slideYaw = 0;
        rig.mount(bike);
      }
      if (r.state === 'finished') v.finishT = 0;
      v.prevState = r.state;
    }

    // Bike
    const down = r.state === 'crashed' || r.state === 'wrecked';
    if (down) {
      v.slideYawSpeed *= Math.exp(-2 * dt);
      v.slideYaw += v.slideYawSpeed * dt;
    }
    // Upright, the bike points where it is going; the turn is a touch exaggerated to read from behind.
    this.placeOnTrack(bike.root, rs, rx, down ? v.slideYaw : -r.yaw * 1.25);
    if (down) v.roll += ((r.lean >= 0 ? v.rest.left : -v.rest.right) - v.roll) * Math.min(1, dt * 7);
    else v.roll = r.lean * MAX_LEAN;
    const lean = v.roll;
    bike.lean.rotation.z = lean;
    // Leaning rolls the bike onto the tyre's shoulder, so lift it by the tyre's half-width
    // or the edge of the tread digs into the road.
    bike.lean.position.y = TYRE_HALF_WIDTH * Math.abs(Math.sin(lean));
    if (bike.flame) {
      const on = r.nitroOn && r.state === 'riding';
      bike.flame.visible = on;
      if (on) {
        const f = 0.75 + Math.random() * 0.5;
        const cones = bike.flame.userData.cones as THREE.Group;
        const s = bike.flame.userData.size as number;
        cones.scale.set(s * 1.4 * (0.9 + Math.random() * 0.2), s * 1.4 * (0.9 + Math.random() * 0.2), s * 7 * f);
      }
    }
    spinWheel(bike.frontWheel, r.speed, bike.wheelRadius, dt);
    spinWheel(bike.rearWheel, r.speed, bike.wheelRadius, dt);
    const steer = r.isPlayer ? this.playerSteer : Math.max(-1, Math.min(1, r.vx / 9));
    bike.fork.rotation.y = r.state === 'riding' ? -steer * 0.12 * (1 - Math.min(0.8, r.speed / 60)) : 0;
    // The showroom shows only your bike, so the camera can circle it closely.
    bike.root.visible = this.cameraMode === 'attract' ? r.isPlayer : near || Math.abs(r.s - this.sim.player.s) < 600;
    rig.root.visible = this.cameraMode !== 'attract';

    if (r.state === 'crashed' && r.speed > 4 && near) {
      const p = new THREE.Vector3(0, 0.15, 0);
      bike.root.localToWorld(p);
      this.particles.sparks(p, r.speed, dt);
    }

    if (!near) return;
    // Rider
    if (down) {
      const k = r.crash;
      // The race clock stops for a wrecked rider, so carry the fall on from here.
      if (r.state === 'wrecked') v.wreckT += dt;
      const t = k.t + v.wreckT;
      if (t < 1.9) {
        this.placeOnTrack(rig.root, this.crashS(i), this.crashX(i));
        // Tumble: bounce, roll and pitch that fade as the rider slides to a stop.
        const f = Math.max(0, 1 - t / 1.5);
        const roll = k.spin * (1 - Math.exp(-t * 2.2)) * 0.6;
        rig.root.rotation.z = roll;
        rig.root.rotation.x = Math.min(1, t * 3) * 1.45; // lie down, head first along the road
        rig.root.position.y += Math.abs(Math.sin(t * 5.5)) * 0.9 * f * f + 0.18;
        rig.poseCrash(t, dt);
        if (t < 1.4 && r.speed > 3) this.particles.dust(rig.root.position, dt);
      } else {
        // Get up and jog back to the bike.
        const run = Math.min(1, (t - 1.9) / 0.8);
        const over = r.state === 'wrecked' || r.damage >= 100;
        if (over) {
          // This bike is finished: stop beside its wheels and look down at it.
          const by = bike.root.localToWorld(new THREE.Vector3(Math.sign(lean) * 0.75, 0, 0.1));
          this.placeOnTrack(rig.root, k.s, k.x);
          const from = rig.root.position;
          const toBike = run < 1 ? by : bike.root.position;
          const heading = Math.atan2(toBike.x - (run < 1 ? from.x : by.x), toBike.z - (run < 1 ? from.z : by.z));
          from.lerp(by, run);
          rig.root.rotation.set(0, heading, 0);
        } else {
          const s = k.s + (rs - k.s) * run;
          const x = k.x + (rx - k.x) * run;
          this.placeOnTrack(rig.root, s, x, k.s > r.s ? Math.PI : 0);
        }
        if (over && run === 1) rig.poseStand(dt);
        else rig.poseRun(dt);
      }
      return;
    }
    let action: RiderAction = { kind: 'ride' };
    if (r.state === 'finished') {
      v.finishT += dt;
      action = { kind: 'celebrate', t: v.finishT };
    } else if (r.attack) action = { kind: r.attack.kind, side: r.attack.side, t: r.attack.t };
    rig.poseOnBike(bike, action, Math.min(1, r.speed / TOP_SPEED), steer, dt, r.state === 'riding' ? r.lean : 0);
  }

  // Render interpolation: the sim steps at a fixed 60 Hz while screens refresh at other rates,
  // so positions are blended between the last two steps to keep motion smooth.
  private prev = new Float64Array(0);
  private alpha = 1;
  /** Call before every sim step. */
  snapshot() {
    const sim = this.sim;
    const n = sim.riders.length * 4 + sim.traffic.length * 2;
    if (this.prev.length !== n) this.prev = new Float64Array(n);
    let j = 0;
    for (const r of sim.riders) { this.prev[j++] = r.s; this.prev[j++] = r.x; this.prev[j++] = r.crash.s; this.prev[j++] = r.crash.x; }
    for (const c of sim.traffic) { this.prev[j++] = c.s; this.prev[j++] = c.x; }
  }
  private mix(prev: number | undefined, cur: number) {
    if (prev === undefined || Math.abs(cur - prev) > 20) return cur; // respawns and recycles jump
    return prev + (cur - prev) * this.alpha;
  }
  private riderS(i: number) { return this.mix(this.prev[i * 4], this.sim.riders[i]!.s); }
  private riderX(i: number) { return this.mix(this.prev[i * 4 + 1], this.sim.riders[i]!.x); }
  private crashS(i: number) { return this.mix(this.prev[i * 4 + 2], this.sim.riders[i]!.crash.s); }
  private crashX(i: number) { return this.mix(this.prev[i * 4 + 3], this.sim.riders[i]!.crash.x); }

  private camTurn = 0;
  private updateCamera(dt: number, snap = false) {
    const p = this.sim.player;
    const track = this.sim.track;
    const speedK = Math.min(1, p.speed / TOP_SPEED);
    const pi = this.sim.riders.indexOf(p);
    const ps = this.riderS(pi);
    const followS = p.state === 'crashed' ? Math.min(this.crashS(pi), ps + 30) : ps;
    const followX = p.state === 'crashed' ? this.crashX(pi) : this.riderX(pi);
    const k = snap ? 1 : 1 - Math.exp(-dt * 6);

    if (this.cameraMode === 'chase') {
      this.camX += (followX * 0.75 - this.camX) * k;
      const back = 5.6 + speedK * 1.4;
      const cam = track.worldAt(followS - back, this.camX, this.tmp);
      const target = new THREE.Vector3(cam.x, cam.y + 2.35 + speedK * 0.15, cam.z);
      // Locked to the player along the road; sideways and height are already smoothed via camX.
      this.camPos.copy(target);
      // Look a little into the turn, as the rider does.
      this.camTurn += ((p.state === 'riding' ? p.yaw * 5 + p.lean * 0.5 : 0) - this.camTurn) * (snap ? 1 : 1 - Math.exp(-dt * 4));
      const look = track.worldAt(followS + 14, this.camX * 0.85 + this.camTurn, this.tmp2);
      this.camLook.set(look.x, look.y + 0.9, look.z);
    } else if (this.cameraMode === 'flight') {
      // Low over the rooftops from the start to the finish, and round again.
      this.flown = (this.flown + dt * 95) % track.finishLine;
      const from = track.worldAt(this.flown, 0, this.tmp);
      const to = track.worldAt(this.flown + 150, 0, this.tmp2);
      const smooth = this.flown < 2 || snap ? 1 : 1 - Math.exp(-dt * 1.6);
      this.camPos.lerp(new THREE.Vector3(from.x, from.y + 34, from.z), smooth);
      this.camLook.lerp(new THREE.Vector3(to.x, to.y + 3, to.z), smooth);
    } else {
      const showroom = this.cameraMode === 'attract';
      // Showroom: a turntable around your bike (drag to turn it). Finish: a sweep around the rider.
      if (showroom) {
        this.orbitHold = Math.max(0, this.orbitHold - dt);
        if (this.orbitHold === 0) this.orbit += dt * 0.42;
      } else this.orbit += dt * 0.45;
      const c = track.worldAt(p.s, showroom ? 0 : p.x, this.tmp);
      const heading = track.headingAt(p.s);
      const a = heading + Math.PI * 0.75 + this.orbit;
      const radius = showroom ? 3.9 : 7;
      const height = showroom ? 1.35 + Math.sin(this.orbit * 0.5) * 0.25 : 1.7;
      const target = new THREE.Vector3(c.x + Math.sin(a) * radius, c.y + height, c.z + Math.cos(a) * radius);
      // The turntable follows the angle exactly so a drag feels direct.
      if (snap || showroom) this.camPos.copy(target);
      else this.camPos.lerp(target, 1 - Math.exp(-dt * 3));
      // Aim below the bike so it sits in the upper half, clear of the menu cards.
      this.camLook.set(c.x, c.y + (showroom ? 0.55 : 0.9), c.z);
    }

    this.camera.position.copy(this.camPos);
    if (p.nitroOn && this.cameraMode === 'chase') {
      // A light rumble while the nitro burns
      this.camera.position.x += (Math.random() - 0.5) * 0.035;
      this.camera.position.y += (Math.random() - 0.5) * 0.035;
    }
    if (this.shake > 0) {
      const s = this.shake * 0.22;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.shake = Math.max(0, this.shake - dt * 2.5);
    }
    this.camera.lookAt(this.camLook);
    const fov = this.cameraMode === 'chase' ? 60 + speedK * 16 + (p.nitroOn ? 14 : 0) : this.cameraMode === 'attract' ? 46 : 50;
    this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 4);
    if (this.cameraMode === 'attract') {
      // Lift the bike into the open space above the menu cards.
      const w = innerWidth, h = innerHeight;
      this.camera.setViewOffset(w, h, 0, h * 0.16, w, h);
    } else if (this.camera.view?.enabled) this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();

    // Blur builds from about 90 km/h and jumps with the nitro.
    const wanted = this.cameraMode === 'chase' && p.state === 'riding' ? Math.max(0, speedK - 0.33) * 0.3 + (p.nitroOn ? 0.1 : 0) : 0;
    this.blurAmount += (wanted - this.blurAmount) * Math.min(1, dt * 5);

    // Keep the sun's shadow box centred on the player.
    const w = this.world;
    const pp = this.cameraMode === 'flight' ? track.worldAt(this.flown + 70, 0, this.tmp) : track.worldAt(p.s + 8, p.x, this.tmp);
    w.sun.position.set(pp.x + w.sunDir.x * 150, pp.y + w.sunDir.y * 150, pp.z + w.sunDir.z * 150);
    w.sun.target.position.set(pp.x, pp.y, pp.z);
    w.sun.target.updateMatrixWorld();
  }

  render(dt: number, alpha = 1) {
    if (!this.busy) this.draw(dt, alpha);
  }

  private draw(dt: number, alpha = 1) {
    // Before drawing: resizing clears the picture, and a cleared picture shows as a flicker.
    this.adaptResolution(dt);
    this.alpha = alpha;
    const sim = this.sim;
    const ps = sim.player.s;
    sim.riders.forEach((r, i) => {
      const v = this.riders[i]!;
      if (r.isCop) {
        // The police bike only exists on the road while it is chasing.
        const on = (sim.copPhase === 'chasing' || sim.busted) && this.cameraMode !== 'attract';
        v.bike.root.visible = on;
        v.rig.root.visible = on;
        if (!on) return;
        this.flashCopLights(v.bike, sim.time);
      }
      this.updateRider(r, v, dt, Math.abs(r.s - ps) < 160 || r.isPlayer);
    });
    sim.traffic.forEach((c, i) => {
      const m = this.cars[i]!;
      const visible = this.cameraMode !== 'attract' && c.s > -5000 && Math.abs(c.s - ps) < 1200;
      m.root.visible = visible;
      if (!visible) return;
      for (const [kind, g] of Object.entries(m.variants)) g.visible = kind === c.kind;
      m.setColor(c.color);
      m.setLights(c.brake, c.signal, Math.floor(this.sim.time * 2.6) % 2 === 0);
      const o = this.sim.riders.length * 4 + i * 2;
      this.placeOnTrack(m.root, this.mix(this.prev[o], c.s), this.mix(this.prev[o + 1], c.x), c.speed < 0 ? Math.PI : 0);
    });
    this.updateCamera(dt);
    if (this.world.headlight) {
      const pi = this.sim.riders.indexOf(this.sim.player);
      this.world.headlight.set(this.riderS(pi), this.riderX(pi));
    }
    this.world.update(dt, this.camera);
    this.particles.update(dt);

    // Sea glare blooms into a haze over the close-up showroom shot, so bloom is off there.
    if (this.bloom) this.bloom.enabled = this.effects && this.cameraMode !== 'attract';
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
    if (this.graphics !== 'low' && !this.calm.matches) this.drawSpeedBlur();
  }

  private drawSpeedBlur() {
    const p = this.sim.player;
    const track = this.sim.track;
    const toScreen = (s: number, x: number, up: number, out: THREE.Vector2) => {
      const w = track.worldAt(s, x, this.tmp);
      const v = new THREE.Vector3(w.x, w.y + up, w.z).project(this.camera);
      return out.set(v.x * 0.5 + 0.5, v.y * 0.5 + 0.5);
    };
    const i = this.sim.riders.indexOf(p);
    this.speedBlur.render(
      this.renderer,
      this.blurAmount,
      toScreen(this.riderS(i) + 90, 0, 1, new THREE.Vector2()),
      toScreen(this.riderS(i), this.riderX(i), 0.85, new THREE.Vector2()),
    );
  }

  /** Confetti over the finish line. */
  celebrate() {
    const p = this.sim.track.worldAt(this.sim.track.finishLine, 0, this.tmp);
    this.particles.confetti(new THREE.Vector3(p.x, p.y + 7, p.z));
  }

  /** 'high' and 'low' are fixed; 'auto' follows the frame rate. */
  setGraphics(level: GraphicsLevel) {
    this.graphics = level;
    this.frameTimes.length = 0;
    this.steps.length = 0;
    this.slowSpells = 0;
    this.settled = false;
    this.setEffects(level !== 'low');
    this.setPixelRatio(level === 'low' ? Math.min(devicePixelRatio, 0.85) : this.maxPixelRatio());
  }

  private maxPixelRatio() {
    return Math.min(devicePixelRatio, this.quality.maxPixelRatio);
  }

  private setPixelRatio(ratio: number) {
    this.pixelRatio = ratio;
    this.renderer.setPixelRatio(ratio);
    this.resize();
  }

  private setEffects(on: boolean) {
    this.effects = on;
    // Shadows fade to nothing and stop updating, but stay part of the shaders: removing them would
    // rebuild every shader at once and freeze the game.
    this.world.sun.shadow.intensity = on ? 1 : 0;
    this.renderer.shadowMap.autoUpdate = on;
    this.renderer.shadowMap.needsUpdate = true;
  }

  private adaptResolution(dt: number) {
    if (this.graphics !== 'auto' || this.settled || !document.hasFocus()) return;
    this.frameTimes.push(dt);
    if (this.frameTimes.length < 60) return;
    // The middle frame time, so one hiccup does not count as a slow device.
    const typical = this.frameTimes.sort((a, b) => a - b)[30]!;
    this.frameTimes.length = 0;
    if (typical < 1 / 48) {
      this.slowSpells = 0;
      return;
    }
    // Act on a lasting slowdown only, but at once on a bad one. Quality never climbs back by itself: going up and down is worse to look at.
    if (++this.slowSpells < 2 && typical < 1 / 30) return;
    this.slowSpells = 0;
    if (this.steps.length === 3 && typical > this.steps[0]! * 0.9) {
      // Fewer pixels made no difference, so something else sets the pace, such as a battery saver.
      this.settled = true;
      this.setPixelRatio(this.maxPixelRatio());
      return;
    }
    this.steps.push(typical);
    if (this.pixelRatio > 0.65) this.setPixelRatio(Math.max(0.6, this.pixelRatio * 0.82));
    else {
      this.setEffects(false);
      this.settled = true;
    }
  }
}
