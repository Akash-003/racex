import type { Controls } from '../sim/types';

// One input layer maps keyboard, gamepad, touch buttons and device tilt to the
// same Controls. Press-type actions (punch, kick) are latched until consumed.

type SteerMode = 'tilt' | 'pads';

export class Input {
  private keys = new Set<string>();
  private punchLatch = false;
  private kickLatch = false;
  private touch = { left: false, right: false, brake: false, nitro: false };
  private tiltRaw = 0;
  private tiltNeutral: number | null = null;
  readonly isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  steerMode: SteerMode = 'tilt';
  tiltAvailable = false;
  tiltInvert = false;
  /** 1 is standard; higher steers more for the same tilt. */
  tiltSensitivity = 1;
  autoThrottle = this.isTouch;
  private prevPad = { punch: false, kick: false };

  constructor() {
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'KeyJ' || e.code === 'KeyL') this.punchLatch = true;
      if (e.code === 'KeyK') this.kickLatch = true;
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }

  /** Must run from a user gesture: iOS asks permission for motion sensors. */
  async enableTilt() {
    const DOE = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } })
      .DeviceOrientationEvent;
    try {
      if (DOE?.requestPermission) {
        const res = await DOE.requestPermission();
        if (res !== 'granted') throw new Error('denied');
      }
    } catch {
      this.steerMode = 'pads';
      return;
    }
    addEventListener('deviceorientation', (e) => {
      if (e.beta == null || e.gamma == null) return;
      // Holding the phone sideways like a wheel: the steering axis is beta,
      // and its sign flips with which way round the phone is.
      const angle = screen.orientation?.angle ?? (window.orientation as number | undefined) ?? 90;
      const raw = angle === 90 ? e.beta : angle === 270 || angle === -90 ? -e.beta : e.gamma;
      this.tiltRaw = raw;
      this.tiltAvailable = true;
      if (this.tiltNeutral === null) this.tiltNeutral = raw;
    });
  }

  /** Treat however the player holds the phone right now as straight ahead. */
  recalibrateTilt() {
    if (this.tiltAvailable) this.tiltNeutral = this.tiltRaw;
  }

  bindTouchButton(el: HTMLElement, action: 'left' | 'right' | 'brake' | 'nitro' | 'punch' | 'kick') {
    const down = (e: PointerEvent) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      el.classList.add('active');
      if (action === 'punch') this.punchLatch = true;
      else if (action === 'kick') this.kickLatch = true;
      else this.touch[action] = true;
      navigator.vibrate?.(8);
    };
    const up = (e: PointerEvent) => {
      e.preventDefault();
      el.classList.remove('active');
      if (action !== 'punch' && action !== 'kick') this.touch[action] = false;
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('lostpointercapture', up);
  }

  pressed(code: string) {
    return this.keys.has(code);
  }

  read(): Controls {
    const k = (...codes: string[]) => codes.some((c) => this.keys.has(c));
    let steer = (k('ArrowRight', 'KeyD') ? 1 : 0) - (k('ArrowLeft', 'KeyA') ? 1 : 0);
    let throttle = k('ArrowUp', 'KeyW') ? 1 : 0;
    let brake = k('ArrowDown', 'KeyS') ? 1 : 0;
    let nitro = k('Space');
    let punch = this.punchLatch;
    let kick = this.kickLatch;
    this.punchLatch = false;
    this.kickLatch = false;

    // Gamepad (standard mapping)
    const pad = navigator.getGamepads?.().find((p) => p && p.connected);
    if (pad) {
      const stick = pad.axes[0] ?? 0;
      if (Math.abs(stick) > 0.12) steer = stick;
      throttle = Math.max(throttle, pad.buttons[7]?.value ?? 0);
      brake = Math.max(brake, pad.buttons[6]?.value ?? 0);
      nitro ||= !!pad.buttons[0]?.pressed;
      const p = !!(pad.buttons[2]?.pressed || pad.buttons[1]?.pressed);
      const kk = !!pad.buttons[3]?.pressed;
      if (p && !this.prevPad.punch) punch = true;
      if (kk && !this.prevPad.kick) kick = true;
      this.prevPad = { punch: p, kick: kk };
    }

    // Touch
    if (this.isTouch) {
      if (this.steerMode === 'tilt' && this.tiltAvailable) {
        const t = (this.tiltRaw - (this.tiltNeutral ?? 0)) * (this.tiltInvert ? -1 : 1);
        const dead = 2;
        const v = Math.abs(t) < dead ? 0 : (t - Math.sign(t) * dead) / (22 / this.tiltSensitivity);
        if (steer === 0) steer = Math.max(-1, Math.min(1, v));
      } else {
        const ts = (this.touch.right ? 1 : 0) - (this.touch.left ? 1 : 0);
        if (ts !== 0) steer = ts;
      }
      if (this.touch.brake) brake = 1;
      if (this.touch.nitro) nitro = true;
      if (this.autoThrottle && !this.touch.brake) throttle = Math.max(throttle, 1);
    }

    return { steer, throttle, brake, nitro, punch, kick };
  }
}
