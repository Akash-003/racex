import * as THREE from 'three';

/**
 * Speed blur: copies the finished frame and smears it outwards from the point the road runs
 * to, so the roadside streaks past while the road ahead and the player's bike stay sharp.
 * Works on the final picture, so it costs one copy and one pass on phones and desktop alike.
 */
export class SpeedBlur {
  private frame: THREE.FramebufferTexture | null = null;
  private scene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private mat: THREE.ShaderMaterial;
  private size = new THREE.Vector2();
  private origin = new THREE.Vector2();

  constructor(samples: number) {
    this.mat = new THREE.ShaderMaterial({
      defines: { SAMPLES: samples },
      uniforms: {
        frame: { value: null },
        focus: { value: new THREE.Vector2(0.5, 0.55) },
        bike: { value: new THREE.Vector2(0.5, 0.3) },
        aspect: { value: 1 },
        amount: { value: 0 },
      },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `
        uniform sampler2D frame; uniform vec2 focus; uniform vec2 bike; uniform float aspect; uniform float amount;
        varying vec2 vUv;
        void main(){
          vec2 fromFocus = vUv - focus;
          float far = smoothstep(0.12, 0.75, length(fromFocus * vec2(aspect, 1.0)));
          // Keep the player's bike and rider sharp.
          float clear = smoothstep(0.75, 1.5, length((vUv - bike) * vec2(aspect, 1.0) / vec2(0.17, 0.3)));
          vec2 stretch = fromFocus * amount * far * clear;
          // A different start per pixel hides the steps between samples.
          float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          vec3 sum = vec3(0.0);
          for (int i = 0; i < SAMPLES; i++) sum += texture2D(frame, vUv - stretch * ((float(i) + jitter) / float(SAMPLES))).rgb;
          gl_FragColor = vec4(sum / float(SAMPLES), 1.0);
        }`,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  /** `focus` and `bike` are in screen space, 0..1 from the bottom left. */
  render(renderer: THREE.WebGLRenderer, amount: number, focus: THREE.Vector2, bike: THREE.Vector2) {
    if (amount < 0.004) return;
    renderer.getDrawingBufferSize(this.size);
    const w = Math.floor(this.size.x);
    const h = Math.floor(this.size.y);
    if (!this.frame || this.frame.image.width !== w || this.frame.image.height !== h) {
      this.frame?.dispose();
      this.frame = new THREE.FramebufferTexture(w, h);
      this.frame.minFilter = this.frame.magFilter = THREE.LinearFilter;
    }
    renderer.setRenderTarget(null);
    renderer.copyFramebufferToTexture(this.frame, this.origin);
    const u = this.mat.uniforms;
    u.frame!.value = this.frame;
    (u.focus!.value as THREE.Vector2).copy(focus);
    (u.bike!.value as THREE.Vector2).copy(bike);
    u.aspect!.value = w / h;
    u.amount!.value = amount;
    renderer.render(this.scene, this.cam);
  }
}
