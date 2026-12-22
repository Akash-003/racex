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
/** How far the knees point outwards when riding straight: just enough to clear the tank. */
const KNEES = 0.12;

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
 * Team paint for the rider's suit, helmet and boots. The model's textures are masks (see
 * tools/rider/textures.py), and the suit's panels are picked in the bind pose (metres, Y up,
 * facing +z), so they stay put as the rider moves.
 */
const PAINT: Record<string, { rough: number; clearcoat: number; code: string }> = {
  suit: {
    rough: 0.56,
    clearcoat: 0.15,
    code: `
      float x = abs(vBind.x); float y = vBind.y; float z = vBind.z;
      // Distance down the arm from the shoulder joint, for the A-shaped bind pose
      float arm = dot(vec2(x - 0.178, y - 1.465), vec2(0.546, -0.838));
      float off = dot(vec2(x - 0.178, y - 1.465), vec2(0.838, 0.546));
      float onArm = step(0.0, arm) * max(step(-0.085, off), step(0.3, x));
      vec3 black = vec3(0.016, 0.017, 0.02);
      vec3 c = black;
      // Chest and back, cut in a V that rises towards the sides
      float chest = (1.0 - onArm) * step(1.24 + x * 0.55, y);
      // Shoulders and upper arms, with a slanted cuff above the elbow
      float sleeve = onArm * step(arm, 0.17);
      // A flash down the outside of each leg
      float leg = (1.0 - onArm) * step(y, 0.98) * step(0.3, y) * step(0.155 + (y - 0.6) * 0.03, x);
      c = mix(c, uTeam, max(max(chest, sleeve), leg));
      // Piping under the chest and round the sleeve
      float piping = (1.0 - onArm) * step(1.205 + x * 0.55, y) * step(y, 1.24 + x * 0.55) * step(1.1, y);
      float cuff = onArm * step(0.17, arm) * step(arm, 0.19);
      c = mix(c, uTrim, max(piping, cuff));
      c = mix(c, vec3(0.8), (1.0 - onArm) * step(0.53, y) * step(y, 0.6) * step(0.04, z) * step(0.08, x)); // knee sliders
      c = mix(c, black, step(0.36, arm) * onArm); // gloves
      c = mix(c, black, step(y, 0.24) * (1.0 - onArm)); // boot shafts
      diffuseColor.rgb = c * tex.r;`,
  },
  helmet: {
    rough: 0.3,
    clearcoat: 1,
    code: `
      paintVisor = smoothstep(0.3, 0.7, tex.b);
      vec3 c = mix(uTeam * tex.r, uTrim, tex.g);
      diffuseColor.rgb = mix(c, vec3(0.006, 0.007, 0.009), paintVisor);`,
  },
  boots: {
    rough: 0.5,
    clearcoat: 0.3,
    code: `diffuseColor.rgb = mix(vec3(0.018) * tex.r, uTrim * 0.8, tex.g);`,
  },
};

function paint(src: THREE.MeshStandardMaterial, color: number) {
  const look = PAINT[src.name]!;
  const mat = new THREE.MeshPhysicalMaterial({ map: src.map, side: src.side, roughness: look.rough, clearcoat: look.clearcoat, clearcoatRoughness: look.clearcoat === 1 ? 0.04 : 0.45, envMapIntensity: src.name === 'helmet' ? 1 : 0.6 });
  // The maps hold masks, not colours.
  mat.map!.colorSpace = THREE.NoColorSpace;
  const uTeam = { value: new THREE.Color(color).multiplyScalar(0.75) };
  // White trim, or red on a white suit.
  const pale = Math.min(uTeam.value.r, uTeam.value.g, uTeam.value.b) > 0.45;
  const uTrim = { value: pale ? new THREE.Color(0xe10f21).multiplyScalar(0.8) : new THREE.Color().setScalar(0.8) };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTeam = uTeam;
    sh.uniforms.uTrim = uTrim;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBind;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBind = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBind;\nuniform vec3 uTeam;\nuniform vec3 uTrim;\nfloat paintVisor = 0.0;')
      .replace('#include <map_fragment>', `{ vec3 tex = texture2D(map, vMapUv).rgb; ${look.code} }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.06, paintVisor);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.6, paintVisor);');
  };
  mat.customProgramCacheKey = () => `rider-${src.name}`;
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
    this.root.add(model);
    model.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (m.isSkinnedMesh) {
        m.castShadow = true;
        m.frustumCulled = false;
        m.material = paint(m.material as THREE.MeshStandardMaterial, color);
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

  private resetPose() {
    for (const [bone, q] of this.rest) bone.quaternion.copy(q);
    this.root.updateMatrixWorld(true);
  }

  /** Seat the rider on `bike` (the rig is parented to the bike's lean group). */
  /** How far the rider hangs off, -1 (left) .. 1 (right). */
  private hang = 0;
  mount(bike: SportBike) {
    this.hang = 0;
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
  poseOnBike(bike: SportBike, action: RiderAction, tuck: number, steer: number, dt: number, lean01 = 0) {
    this.setMoving('none');
    this.mixer.update(dt);
    this.resetPose();
    for (const [bone, q] of this.grip) bone.quaternion.copy(q);
    const b = this.bones;
    const lean = bike.lean;
    // Hang off to the inside of the turn (positive = right, which is the bike's -x).
    this.hang += ((action.kind === 'ride' ? lean01 : lean01 * 0.4) - this.hang) * Math.min(1, dt * 7);
    const hang = this.hang;
    this.root.position.x = -hang * 0.13;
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
    // Upper body drops into the turn while the head stays closer to level.
    rotateAxisWorld(b.spine, fwd, hang * 0.26);
    rotateAxisWorld(b.neck, fwd, -hang * 0.42);
    rotateAxisWorld(b.neck, up, -hang * 0.22);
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
    const kneeL = fwd.clone().addScaledVector(right, KNEES + 2.2 * Math.max(0, -hang)); // inside knee out
    const kneeR = fwd.clone().addScaledVector(right, -KNEES - 2.2 * Math.max(0, hang));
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
