import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { SportBike } from './bike';

// A skinned rider posed procedurally: two-bone IK puts hands on the grips and
// feet on the pegs, then punches, kicks, crashes and celebrations move those
// targets. The run back to the bike uses the model's own run animation.

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();

function rotateWorld(bone: THREE.Object3D, q: THREE.Quaternion) {
  bone.getWorldQuaternion(_q1);
  _q1.premultiply(q);
  bone.parent!.getWorldQuaternion(_q2).invert();
  bone.quaternion.copy(_q2.multiply(_q1));
  bone.updateMatrixWorld(true);
}

function rotateAxisWorld(bone: THREE.Object3D, axis: THREE.Vector3, angle: number) {
  _q3.setFromAxisAngle(axis, angle);
  rotateWorld(bone, _q3);
}

/** Turn `bone` so the direction to `child` points at `target` (all world space). */
function aim(bone: THREE.Object3D, child: THREE.Object3D, target: THREE.Vector3) {
  bone.getWorldPosition(_v1);
  child.getWorldPosition(_v2);
  const cur = _v2.sub(_v1).normalize();
  const want = _v3.copy(target).sub(_v1).normalize();
  _q3.setFromUnitVectors(cur, want);
  rotateWorld(bone, _q3);
}

const _a = new THREE.Vector3();
const _d = new THREE.Vector3();
const _p = new THREE.Vector3();
const _e = new THREE.Vector3();
/** Two-bone IK: bend upper → lower → end towards target, with the joint pushed towards `pole`. */
function ik(upper: THREE.Object3D, lower: THREE.Object3D, end: THREE.Object3D, target: THREE.Vector3, pole: THREE.Vector3, l1: number, l2: number) {
  upper.getWorldPosition(_a);
  _d.copy(target).sub(_a);
  let dist = _d.length();
  dist = Math.min(dist, (l1 + l2) * 0.999);
  dist = Math.max(dist, Math.abs(l1 - l2) + 0.01);
  _d.normalize();
  const along = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  _p.copy(pole).sub(_d.clone().multiplyScalar(pole.dot(_d))).normalize();
  _e.copy(_a).addScaledVector(_d, along).addScaledVector(_p, h);
  aim(upper, lower, _e);
  aim(lower, end, target);
}

/**
 * One-piece race leathers painted over the model's own texture: a dark leather base keeps the
 * texture's creases, the torso, shoulders and outer thighs carry the team colour, with a white
 * waist band and knee sliders, and black gloves and boots. Zones are picked in the model's
 * bind pose (Z up, centimetres), so they stay put as the rider moves.
 */
function leathers(src: THREE.MeshStandardMaterial, color: number) {
  const mat = new THREE.MeshPhysicalMaterial();
  THREE.MeshStandardMaterial.prototype.copy.call(mat, src);
  mat.color.setHex(0xffffff);
  mat.roughness = 0.42;
  mat.metalness = 0.0;
  mat.clearcoat = 0.2;
  mat.clearcoatRoughness = 0.45;
  mat.envMapIntensity = 0.5;
  const uTeam = { value: new THREE.Color(color).multiplyScalar(0.72) };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTeam = uTeam;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBind;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBind = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBind;\nuniform vec3 uTeam;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        {
          float lum = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
          float detail = 0.65 + 0.7 * lum;
          float x = abs(vBind.x); float y = vBind.y; float z = vBind.z;
          vec3 leather = vec3(0.018, 0.019, 0.022) * detail;
          // Torso and shoulders, tapering down the upper arms
          float torso = step(102.0, z) * step(z, 150.0) * step(x, 21.0);
          float shoulder = step(128.0, z) * step(z, 152.0) * step(x, 52.0) * step(z, 150.0 - (x - 21.0) * 0.4 + 10.0);
          // Outer thighs and calves: a team-colour flash down the side of each leg
          float legSide = step(22.0, z) * step(z, 95.0) * step(13.0, x);
          float team = max(max(torso, shoulder), legSide);
          vec3 c = mix(leather, uTeam * detail, team);
          // White waist band and knee sliders
          float waist = step(96.0, z) * step(z, 102.0) * step(x, 22.0);
          float knee = step(46.0, z) * step(z, 54.0) * step(y, -7.0) * step(5.0, x);
          c = mix(c, vec3(0.86) * detail, max(waist, knee));
          // Black gloves and boots
          float glove = step(68.0, x);
          float boot = step(z, 18.0);
          c = mix(c, vec3(0.012) * detail, max(glove, boot));
          diffuseColor.rgb = c;
        }`,
      );
  };
  mat.customProgramCacheKey = () => 'leathers';
  return mat;
}

interface Bones {
  hips: THREE.Bone;
  spine: THREE.Bone;
  spine1: THREE.Bone;
  spine2: THREE.Bone;
  neck: THREE.Bone;
  head: THREE.Bone;
  armL: THREE.Bone;
  foreL: THREE.Bone;
  handL: THREE.Bone;
  armR: THREE.Bone;
  foreR: THREE.Bone;
  handR: THREE.Bone;
  thighL: THREE.Bone;
  shinL: THREE.Bone;
  footL: THREE.Bone;
  thighR: THREE.Bone;
  shinR: THREE.Bone;
  footR: THREE.Bone;
}

export type RiderAction =
  | { kind: 'ride' }
  | { kind: 'punch' | 'kick'; side: -1 | 1; t: number }
  | { kind: 'crash'; t: number; spin: number }
  | { kind: 'run' }
  | { kind: 'celebrate'; t: number };

/**
 * Part of a full-face helmet: a round crown that stays wide down to the jaw, with the chin bar
 * pushed forward. `a` runs around the head (0 is the front), `y` from the crown (1) down.
 */
function helmetPatch(r: number, a0: number, a1: number, y0: number, y1: number) {
  const cols = Math.max(6, Math.ceil(Math.abs(a1 - a0) * 9));
  const rows = Math.max(4, Math.ceil(Math.abs(y0 - y1) * 22));
  const pos: number[] = [];
  const index: number[] = [];
  const t0 = Math.acos(y0);
  const t1 = Math.acos(y1);
  for (let i = 0; i <= rows; i++) {
    const y = Math.cos(t0 + ((t1 - t0) * i) / rows);
    const wide = y > 0 ? Math.sqrt(1 - y * y) : Math.cbrt(1 + y * y * y);
    for (let k = 0; k <= cols; k++) {
      const a = a0 + ((a1 - a0) * k) / cols;
      const front = Math.max(0, Math.cos(a));
      const chin = 0.17 * front ** 3 * Math.exp(-(((y + 0.5) / 0.3) ** 2));
      pos.push(Math.sin(a) * wide * 0.88 * r, y * r, (Math.cos(a) * wide * 1.06 + chin) * r);
      if (i < rows && k < cols) {
        const p = i * (cols + 1) + k;
        index.push(p, p + cols + 1, p + 1, p + 1, p + cols + 1, p + cols + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

export class RiderRig {
  readonly root: THREE.Group;
  private bones: Bones;
  private rest = new Map<THREE.Bone, THREE.Quaternion>();
  private len: { arm: number; fore: number; thigh: number; shin: number };
  private mixer: THREE.AnimationMixer;
  private runAction: THREE.AnimationAction;
  private idleAction: THREE.AnimationAction;
  private moving: 'none' | 'run' | 'idle' = 'none';
  private hipsRest = new THREE.Vector3();
  /** Finger joints closed around the bars. */
  private grip: [THREE.Bone, THREE.Quaternion][] = [];

  constructor(gltf: GLTF, color: number) {
    const model = SkeletonUtils.clone(gltf.scene) as THREE.Group;
    this.root = new THREE.Group();
    // The figure is modelled facing -z; the bikes and every pose here face +z.
    model.rotation.y += Math.PI;
    this.root.add(model);
    model.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (m.isSkinnedMesh) {
        m.castShadow = true;
        m.frustumCulled = false;
        m.material = /visor/i.test(m.name) ? (m.material as THREE.Material).clone() : leathers(m.material as THREE.MeshStandardMaterial, color);
      }
    });
    const find = (n: string) => {
      let found: THREE.Bone | null = null;
      model.traverse((o) => {
        if (!found && (o as THREE.Bone).isBone && o.name.replace(/mixamorig:?/, '') === n) found = o as THREE.Bone;
      });
      if (!found) throw new Error(`bone ${n} missing`);
      return found as THREE.Bone;
    };
    this.bones = {
      hips: find('Hips'),
      spine: find('Spine'),
      spine1: find('Spine1'),
      spine2: find('Spine2'),
      neck: find('Neck'),
      head: find('Head'),
      armL: find('LeftArm'),
      foreL: find('LeftForeArm'),
      handL: find('LeftHand'),
      armR: find('RightArm'),
      foreR: find('RightForeArm'),
      handR: find('RightHand'),
      thighL: find('LeftUpLeg'),
      shinL: find('LeftLeg'),
      footL: find('LeftFoot'),
      thighR: find('RightUpLeg'),
      shinR: find('RightLeg'),
      footR: find('RightFoot'),
    };
    model.traverse((o) => {
      if ((o as THREE.Bone).isBone) this.rest.set(o as THREE.Bone, o.quaternion.clone());
    });
    this.root.updateMatrixWorld(true);
    const dist = (a: THREE.Object3D, b: THREE.Object3D) => a.getWorldPosition(new THREE.Vector3()).distanceTo(b.getWorldPosition(new THREE.Vector3()));
    const b = this.bones;
    this.len = { arm: dist(b.armL, b.foreL), fore: dist(b.foreL, b.handL), thigh: dist(b.thighL, b.shinL), shin: dist(b.shinL, b.footL) };
    b.hips.getWorldPosition(this.hipsRest);
    this.addHelmet(color);
    const at = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
    for (const [side, sign] of [['Left', -1], ['Right', 1]] as const) {
      const across = at(find(`${side}HandIndex1`)).sub(at(find(`${side}HandPinky1`))).normalize();
      for (const finger of ['Index', 'Middle', 'Ring', 'Pinky'])
        for (const joint of [1, 2, 3]) {
          // Fingertips that move nothing are not bones in this model.
          let bone: THREE.Bone | undefined;
          model.traverse((o) => {
            if ((o as THREE.Bone).isBone && o.name.endsWith(`${side}Hand${finger}${joint}`)) bone = o as THREE.Bone;
          });
          if (!bone) continue;
          const inv = bone.parent!.getWorldQuaternion(new THREE.Quaternion()).invert();
          const axis = across.clone().applyQuaternion(inv);
          this.grip.push([bone, new THREE.Quaternion().setFromAxisAngle(axis, sign * 1.15).multiply(bone.quaternion)]);
        }
    }

    this.mixer = new THREE.AnimationMixer(model);
    const run = gltf.animations.find((a) => /run/i.test(a.name))!;
    this.runAction = this.mixer.clipAction(run);
    this.idleAction = this.mixer.clipAction(gltf.animations.find((a) => /idle/i.test(a.name))!);
  }

  /** A glossy full-face race helmet with a mirrored visor, fixed to the head bone. */
  private addHelmet(color: number) {
    const head = this.bones.head;
    const top = head.children.find((c) => /HeadTop/i.test(c.name));
    const hp = head.getWorldPosition(new THREE.Vector3());
    const tp = top ? top.getWorldPosition(new THREE.Vector3()) : hp.clone().add(new THREE.Vector3(0, 0.2, 0));
    const headLen = hp.distanceTo(tp);
    const helmet = new THREE.Group();
    const shellMat = new THREE.MeshPhysicalMaterial({ color: new THREE.Color(color).multiplyScalar(0.82), metalness: 0.2, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.04 });
    const r = headLen * 0.52;
    const dark = new THREE.MeshPhysicalMaterial({ color: 0x0d0e10, roughness: 0.45, clearcoat: 0.6 });
    const smoke = new THREE.MeshPhysicalMaterial({ color: 0x07090c, metalness: 0.85, roughness: 0.07, clearcoat: 1 });
    const add = (mat: THREE.Material, a0: number, a1: number, y0: number, y1: number, scale = 1) => {
      const m = new THREE.Mesh(helmetPatch(r * scale, a0, a1, y0, y1), mat);
      m.castShadow = scale === 1;
      helmet.add(m);
    };
    add(shellMat, -Math.PI, Math.PI, 1, -0.86);
    add(dark, -1.3, 1.3, 0.47, -0.2, 1.006); // visor seal
    add(smoke, -1.22, 1.22, 0.42, -0.15, 1.018); // visor
    add(dark, -Math.PI, Math.PI, -0.72, -0.87, 1.008); // neck roll
    add(dark, -0.3, 0.3, -0.42, -0.55, 1.01); // chin vent
    for (const side of [-1, 1]) {
      add(dark, side * 0.42 - 0.13, side * 0.42 + 0.13, 0.72, 0.6, 1.01); // brow vents
      add(dark, Math.PI * side - side * 0.34, Math.PI * side - side * 0.22, 0.9, -0.55, 1.006); // twin rear stripes
    }
    const spoiler = new THREE.Mesh(new THREE.BoxGeometry(r * 0.8, r * 0.07, r * 0.36), dark);
    spoiler.position.set(0, r * 0.5, -r * 0.98);
    spoiler.rotation.x = -0.45;
    helmet.add(spoiler);
    // Place in world space around the skull, then express that relative to the head bone.
    const world = new THREE.Matrix4().compose(
      hp.clone().lerp(tp, 0.55).add(new THREE.Vector3(0, 0, headLen * 0.05)),
      new THREE.Quaternion(),
      new THREE.Vector3(1, 1, 1),
    );
    const local = new THREE.Matrix4().copy(head.matrixWorld).invert().multiply(world).multiply(new THREE.Matrix4().makeScale(1, 1, 1));
    local.decompose(helmet.position, helmet.quaternion, helmet.scale);
    head.add(helmet);
  }

  private resetPose() {
    for (const [bone, q] of this.rest) bone.quaternion.copy(q);
    this.root.updateMatrixWorld(true);
  }

  /** Seat the rider on `bike` (the rig is parented to the bike's lean group). */
  mount(bike: SportBike) {
    if (this.root.parent !== bike.lean) bike.lean.add(this.root);
    this.root.position.set(0, bike.mounts.seat.y - this.hipsRest.y + 0.06, bike.mounts.seat.z);
    this.root.rotation.set(0, 0, 0);
    this.setMoving('none');
  }

  /** Free the rider from the bike, keeping its world transform. */
  detach(scene: THREE.Object3D) {
    if (this.root.parent !== scene) scene.attach(this.root);
  }

  private setMoving(to: 'none' | 'run' | 'idle') {
    if (to === this.moving) return;
    this.moving = to;
    this.runAction.stop();
    this.idleAction.stop();
    if (to === 'run') this.runAction.reset().play();
    if (to === 'idle') this.idleAction.reset().play();
  }

  /** Pose on the bike. `tuck` 0..1 is how far forward the rider lies at speed. */
  poseOnBike(bike: SportBike, action: RiderAction, tuck: number, steer: number, dt: number) {
    this.setMoving('none');
    this.mixer.update(dt);
    this.resetPose();
    for (const [bone, q] of this.grip) bone.quaternion.copy(q);
    const b = this.bones;
    const lean = bike.lean;
    lean.updateMatrixWorld(true);
    const right = _v1.set(1, 0, 0).transformDirection(lean.matrixWorld).clone(); // bike's +x (rider's left)
    const up = new THREE.Vector3(0, 1, 0).transformDirection(lean.matrixWorld);
    const fwd = new THREE.Vector3(0, 0, 1).transformDirection(lean.matrixWorld);

    let bend = 1.05 + tuck * 0.5;
    let twist = 0;
    if (action.kind === 'celebrate') bend = 0.15;
    if (action.kind === 'punch' || action.kind === 'kick') {
      const p = Math.sin(Math.min(1, action.t / 0.32) * Math.PI);
      twist = -action.side * p * (action.kind === 'punch' ? 0.55 : 0.2);
      bend -= p * 0.25;
    }
    // Torso: fold forward from the waist, twist into punches.
    rotateAxisWorld(b.spine, right, bend * 0.45);
    rotateAxisWorld(b.spine1, right, bend * 0.35);
    rotateAxisWorld(b.spine2, right, bend * 0.2);
    rotateAxisWorld(b.spine1, up, twist);
    // Head looks up the road
    rotateAxisWorld(b.neck, right, -bend * 0.55);
    rotateAxisWorld(b.head, right, -bend * 0.25);

    const toWorld = (v: THREE.Vector3) => lean.localToWorld(v.clone());
    const gripL = toWorld(bike.mounts.gripL).addScaledVector(fwd, steer * 0.03 * 1);
    const gripR = toWorld(bike.mounts.gripR).addScaledVector(fwd, -steer * 0.03);
    const pegL = toWorld(bike.mounts.pegL);
    const pegR = toWorld(bike.mounts.pegR);
    let handL = gripL;
    let handR = gripR;
    let footL = pegL;
    let footR = pegR;

    if (action.kind === 'punch' || action.kind === 'kick') {
      const p = Math.sin(Math.min(1, action.t / 0.32) * Math.PI);
      const sideV = right.clone().multiplyScalar(-action.side); // +side = rider's right = bike -x
      if (action.kind === 'punch') {
        const sh = (action.side > 0 ? b.armR : b.armL).getWorldPosition(new THREE.Vector3());
        const strike = sh.clone().addScaledVector(sideV, 0.68).addScaledVector(fwd, 0.15).addScaledVector(up, -0.02);
        if (action.side > 0) handR = gripR.clone().lerp(strike, p);
        else handL = gripL.clone().lerp(strike, p);
      } else {
        const hip = (action.side > 0 ? b.thighR : b.thighL).getWorldPosition(new THREE.Vector3());
        const strike = hip.clone().addScaledVector(sideV, 0.85).addScaledVector(up, -0.2).addScaledVector(fwd, 0.05);
        if (action.side > 0) footR = pegR.clone().lerp(strike, p);
        else footL = pegL.clone().lerp(strike, p);
      }
    }
    if (action.kind === 'celebrate') {
      const k = Math.min(1, action.t / 0.5);
      const sh = b.armL.getWorldPosition(new THREE.Vector3());
      const fist = sh.clone().addScaledVector(up, 0.62).addScaledVector(right, 0.12).addScaledVector(fwd, 0.05 + Math.sin(action.t * 9) * 0.04);
      handL = gripL.clone().lerp(fist, k);
    }

    const elbowPoleL = right.clone().multiplyScalar(0.6).addScaledVector(up, -1);
    const elbowPoleR = right.clone().multiplyScalar(-0.6).addScaledVector(up, -1);
    ik(b.armL, b.foreL, b.handL, handL, elbowPoleL, this.len.arm, this.len.fore);
    ik(b.armR, b.foreR, b.handR, handR, elbowPoleR, this.len.arm, this.len.fore);
    const kneeL = fwd.clone().addScaledVector(right, 0.9);
    const kneeR = fwd.clone().addScaledVector(right, -0.9);
    ik(b.thighL, b.shinL, b.footL, footL, kneeL, this.len.thigh, this.len.shin);
    ik(b.thighR, b.shinR, b.footR, footR, kneeR, this.len.thigh, this.len.shin);
  }

  /** Thrown off: tumble along the ground with flailing limbs. Root placed by the caller. */
  poseCrash(t: number, dt: number) {
    this.setMoving('none');
    this.mixer.update(dt);
    this.resetPose();
    const b = this.bones;
    this.root.updateMatrixWorld(true);
    const m = this.root.matrixWorld;
    const local = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(m);
    const f = Math.max(0, 1 - t / 1.5); // flailing fades as the rider comes to rest
    const w = t * 11;
    const hipY = this.hipsRest.y;
    // Limbs spread out, swinging, then settle into a sprawl.
    ik(b.armL, b.foreL, b.handL, local(0.7, hipY + 0.45 + Math.sin(w) * 0.4 * f, 0.15 + Math.cos(w * 0.8) * 0.3 * f), local(0, -1, -1), this.len.arm, this.len.fore);
    ik(b.armR, b.foreR, b.handR, local(-0.7, hipY + 0.45 + Math.cos(w) * 0.4 * f, 0.15 + Math.sin(w * 0.9) * 0.3 * f), local(0, -1, -1), this.len.arm, this.len.fore);
    ik(b.thighL, b.shinL, b.footL, local(0.35, hipY - 0.8 + Math.sin(w * 1.1) * 0.25 * f, 0.2 + Math.cos(w) * 0.3 * f), local(0, 0, 1), this.len.thigh, this.len.shin);
    ik(b.thighR, b.shinR, b.footR, local(-0.35, hipY - 0.8 + Math.cos(w * 1.2) * 0.25 * f, 0.2 + Math.sin(w) * 0.3 * f), local(0, 0, 1), this.len.thigh, this.len.shin);
  }

  /** Stand on the road, breathing. */
  poseStand(dt: number) {
    this.setMoving('idle');
    this.mixer.update(dt);
  }

  /** Jog back to the bike using the model's run cycle. */
  poseRun(dt: number) {
    this.setMoving('run');
    this.mixer.update(dt);
  }
}
