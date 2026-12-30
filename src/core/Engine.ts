import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Backdrop } from './Backdrop';
import { FOG_DENSITY, QuadBatch } from './neon';
import { PostFX } from './PostFX';

const MAX_RIPPLES = 8;
const MAX_WELLS = 4;

const FLOOR_VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

/** ワールド座標基準のグリッド。板をカメラに追従させるだけで無限に続く */
const FLOOR_FRAG = /* glsl */ `
uniform float uTime;
uniform vec2 uCenter;
uniform vec3 uTheme;
uniform vec3 uTheme2;
uniform float uFog;
uniform vec4 uPulse; // z=半径, w=強さ
uniform vec4 uRipple[8]; // xy=中心, z=半径, w=強さ
uniform vec4 uWell[4]; // xy=中心, z=広がり, w=強さ
uniform int uRipples;
uniform int uWells;
varying vec3 vWorld;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float grid(vec2 p, float size, float width) {
  vec2 q = p / size;
  vec2 w = fwidth(q);
  vec2 g = abs(fract(q - 0.5) - 0.5);
  vec2 l = 1.0 - smoothstep(w * width * 0.4, w * width * 1.2, g);
  // 遠方で線が 1px 未満に詰まったらモアレになる前に消す
  l *= 1.0 - smoothstep(vec2(0.25), vec2(0.6), w * width);
  return max(l.x, l.y);
}
float stars(vec2 p, float density) {
  vec2 i = floor(p), f = fract(p) - 0.5;
  float h = hash(i);
  if (h < density) return 0.0;
  vec2 o = (vec2(hash(i + 7.1), hash(i + 3.7)) - 0.5) * 0.7;
  float tw = 0.6 + 0.4 * sin(uTime * (1.0 + h * 3.0) + h * 90.0);
  return smoothstep(0.09, 0.0, length(f - o)) * tw;
}
void main() {
  vec2 world = vWorld.xz;
  vec2 p = world;
  float glow = 0.0;
  // 爆発や重力でグリッドの座標そのものをたわませる
  for (int i = 0; i < 8; i++) {
    if (i >= uRipples) break;
    vec4 r = uRipple[i];
    vec2 dv = world - r.xy;
    float l = length(dv) + 1e-3;
    float x = l - r.z;
    float g = exp(-x * x * 0.28) * r.w;
    p -= dv / l * g;
    glow += abs(g) * 0.55;
  }
  for (int i = 0; i < 4; i++) {
    if (i >= uWells) break;
    vec4 w = uWell[i];
    vec2 dv = world - w.xy;
    float l = length(dv) + 1e-3;
    float g = exp(-l / w.z) * w.w;
    p += dv / l * g;
    glow += g * 0.12;
  }
  vec3 ray = normalize(vWorld - cameraPosition);
  // 床の「下」に広がる宇宙。視線を延長した交点で視差を付ける
  vec2 deep1 = p + ray.xz / -ray.y * 14.0;
  vec2 deep2 = p + ray.xz / -ray.y * 40.0;
  float neb = noise(deep2 * 0.035) * noise(deep2 * 0.09 + 11.0);
  vec3 col = vec3(0.0035, 0.004, 0.012);
  col += mix(uTheme2, uTheme, noise(deep2 * 0.02 + 5.0)) * neb * 0.075;
  col += vec3(0.7, 0.8, 1.0) * (stars(deep1 * 0.7, 0.9) * 0.22 + stars(deep2 * 0.55, 0.84) * 0.10);

  float minor = grid(p, 2.0, 1.1);
  float major = grid(p, 10.0, 1.7);
  float hue = noise(p * 0.03 + uTime * 0.03);
  vec3 line = mix(uTheme, uTheme2, smoothstep(0.35, 0.7, hue));
  float d = length(world - uCenter);
  float near = exp(-d * d * 0.006);

  // グリッドの主線を走るデータパルス
  vec2 cell = floor(p / 10.0 + 0.5);
  vec2 lane = abs(p / 10.0 - cell);
  float onX = 1.0 - smoothstep(0.0, 0.012, lane.y);
  float onZ = 1.0 - smoothstep(0.0, 0.012, lane.x);
  float sx = fract(p.x * 0.02 - uTime * (0.16 + 0.14 * hash(vec2(cell.y, 1.0))) + hash(vec2(cell.y, 9.0)));
  float sz = fract(p.y * 0.02 + uTime * (0.16 + 0.14 * hash(vec2(cell.x, 2.0))) + hash(vec2(cell.x, 5.0)));
  float data = onX * pow(sx, 22.0) + onZ * pow(sz, 22.0);

  float ring = exp(-abs(d - uPulse.z) * 0.9) * uPulse.w + glow;
  col += line * minor * (0.075 + near * 0.10 + ring * 0.7);
  col += line * major * (0.26 + near * 0.18 + ring * 1.4);
  col += line * data * 1.3;
  col += line * near * 0.018;

  float f = length(vWorld - cameraPosition) * uFog;
  float fog = exp(-f * f);
  col = mix(vec3(0.003, 0.004, 0.011), col, fog);
  gl_FragColor = vec4(col, 1.0);
}`;

export class Engine {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  /** グロー・リング・ビーム等の加算クアッド共有バッチ */
  readonly quads = new QuadBatch(3600);
  /** 色収差・閃光などの最終段エフェクト */
  readonly fx = new PostFX();
  width = 1;
  height = 1;

  private readonly composer: EffectComposer;
  private readonly bloom: UnrealBloomPass;
  private readonly backdrop: Backdrop;
  private readonly ripples: { x: number; z: number; r: number; w: number; speed: number }[] = [];
  private wellCount = 0;
  /** 演出カメラ: 注視点とその重み */
  private readonly cine = { x: 0, z: 0, weight: 0, target: 0 };
  private maxPixelRatio = 2;
  private readonly floor: THREE.Mesh;
  private readonly floorMat: THREE.ShaderMaterial;
  private readonly focus = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();
  private readonly themeTarget = new THREE.Color();
  private readonly theme2Target = new THREE.Color();
  private readonly tmp = new THREE.Vector3();
  private trauma = 0;
  private shakeScale = 1;
  private time = 0;
  private zoom = 1;
  private zoomTarget = 1;
  private orbit = 0;
  private slowFrames = 0;
  private pixelRatio: number;
  /** 画面が地面を切り取る台形（プレイヤー基準）: 奥端, 手前端, 奥半幅, 手前半幅 */
  private readonly view = { far: 20, near: 11, farHalf: 28, nearHalf: 14 };

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.toneMapping = THREE.NeutralToneMapping; // 高輝度でも色相と彩度を保つ
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.info.autoReset = false;
    container.append(this.renderer.domElement);

    this.scene.background = new THREE.Color(0.003, 0.004, 0.011);
    this.scene.fog = new THREE.FogExp2(0x01020a, FOG_DENSITY);
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.5, 160);

    this.floorMat = new THREE.ShaderMaterial({
      vertexShader: FLOOR_VERT,
      fragmentShader: FLOOR_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uCenter: { value: new THREE.Vector2() },
        uTheme: { value: new THREE.Color(0x12d6ff) },
        uTheme2: { value: new THREE.Color(0x7a3cff) },
        uFog: { value: FOG_DENSITY },
        uPulse: { value: new THREE.Vector4(0, 0, 0, 0) },
        uRipple: { value: Array.from({ length: MAX_RIPPLES }, () => new THREE.Vector4()) },
        uWell: { value: Array.from({ length: MAX_WELLS }, () => new THREE.Vector4()) },
        uRipples: { value: 0 },
        uWells: { value: 0 },
      },
      // 床下の構造体を後から重ねるため深度は書かない
      depthWrite: false,
    });
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(260, 260).rotateX(-Math.PI / 2), this.floorMat);
    this.floor.frustumCulled = false;
    this.floor.renderOrder = -1;
    this.scene.add(this.floor, this.quads.mesh);
    this.backdrop = new Backdrop(this.scene);
    this.setTheme(0x12d6ff, 0x7a3cff);

    const coarse = matchMedia('(pointer: coarse)').matches;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 2);
    const target = new THREE.WebGLRenderTarget(4, 4, {
      type: THREE.HalfFloatType,
      samples: coarse ? 0 : 4,
    });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.5, 0.5, 0.5);
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.fx.pass);
    this.composer.addPass(new OutputPass());

    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  resize(): void {
    this.width = Math.max(1, window.innerWidth);
    this.height = Math.max(1, window.innerHeight);
    const aspect = this.width / this.height;
    const portrait = aspect < 1;
    this.camera.aspect = aspect;
    this.camera.fov = portrait ? 58 : 45;
    this.camera.updateProjectionMatrix();
    const s = portrait ? 1.12 : 1;
    this.offset.set(0, 24.5 * s, 16.5 * s);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.setSize(this.width, this.height);
    this.composer.setPixelRatio(this.pixelRatio);
    this.composer.setSize(this.width, this.height);

    const pitch = Math.atan2(this.offset.y, this.offset.z);
    const half = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const reach = (a: number): number => this.offset.y / Math.tan(a);
    const halfW = (a: number): number =>
      (this.offset.y / Math.sin(a)) * Math.cos(half) * Math.tan(half) * aspect;
    this.view.far = reach(pitch - half) - this.offset.z;
    this.view.near = this.offset.z - reach(pitch + half);
    this.view.farHalf = halfW(pitch - half);
    this.view.nearHalf = halfW(pitch + half);
  }

  /** プレイヤーから見て angle 方向に進んだとき、画面外へ出るまでの距離 */
  edgeDistance(angle: number): number {
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    const v = this.view;
    let best = 1e9;
    if (dz < 0) best = Math.min(best, v.far / -dz);
    else if (dz > 0) best = Math.min(best, v.near / dz);
    // 側面: |x| = nearHalf + k * (near - z)
    const k = (v.farHalf - v.nearHalf) / (v.far + v.near);
    const den = Math.abs(dx) + k * dz;
    if (den > 1e-4) best = Math.min(best, (v.nearHalf + k * v.near) / den);
    return best;
  }

  setTheme(a: number, b: number): void {
    this.themeTarget.set(a);
    this.theme2Target.set(b);
  }

  /** 床グリッドに走る波紋 */
  floorPulse(strength: number): void {
    const p = this.floorMat.uniforms['uPulse']!.value as THREE.Vector4;
    p.z = 0;
    p.w = strength;
  }

  addShake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  /** 設定画面の内容を反映する */
  configure(o: { shake: boolean; calm: boolean; light: boolean }): void {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.shakeScale = o.shake ? (reduced ? 0.25 : 1) : 0;
    this.fx.scale = o.calm || reduced ? 0.25 : 1;
    const coarse = matchMedia('(pointer: coarse)').matches;
    this.maxPixelRatio = o.light ? 1 : coarse ? 1.5 : 2;
    const next = Math.min(window.devicePixelRatio || 1, this.maxPixelRatio);
    if (next !== this.pixelRatio) {
      this.pixelRatio = next;
      this.slowFrames = 0;
      this.resize();
    }
  }

  /** 床を伝わる歪みの波。strength はグリッドのずれ幅（ワールド単位） */
  ripple(x: number, z: number, strength: number, speed = 18): void {
    if (this.ripples.length >= MAX_RIPPLES) {
      // 一番弱い波を差し替える
      let weakest = 0;
      this.ripples.forEach((r, i) => {
        if (r.w < this.ripples[weakest]!.w) weakest = i;
      });
      if (this.ripples[weakest]!.w > strength) return;
      this.ripples.splice(weakest, 1);
    }
    this.ripples.push({ x, z, r: 0.5, w: strength, speed });
  }

  beginWells(): void {
    this.wellCount = 0;
  }

  /** このフレームだけ有効な重力のくぼみ */
  well(x: number, z: number, radius: number, strength: number): void {
    if (this.wellCount >= MAX_WELLS) return;
    (this.floorMat.uniforms['uWell']!.value as THREE.Vector4[])[this.wellCount++]!.set(x, z, radius, strength);
  }

  /** カメラを一時的に別の地点へ寄せる。null で自機へ戻る */
  focusOn(point: { x: number; z: number } | null): void {
    this.cine.target = point ? 0.72 : 0;
    if (point) {
      this.cine.x = point.x;
      this.cine.z = point.z;
    }
  }

  /** ワールド座標を中心に画面全体を歪ませる */
  shockAt(x: number, z: number, strength: number): void {
    const p = { x: 0, y: 0 };
    this.project(x, 1, z, p);
    this.fx.shock(p.x / this.width, 1 - p.y / this.height, strength);
  }

  setZoom(z: number): void {
    this.zoomTarget = z;
  }

  snapTo(x: number, z: number): void {
    this.focus.set(x, 0, z);
    this.trauma = 0;
    this.cine.weight = this.cine.target = 0;
    this.ripples.length = 0;
    this.fx.reset();
  }

  update(dt: number, tx: number, tz: number, vx: number, vz: number, attract: boolean): void {
    this.time += dt;
    const k = 1 - Math.exp(-7 * dt);
    this.cine.weight += (this.cine.target - this.cine.weight) * (1 - Math.exp(-5 * dt));
    const w = this.cine.weight;
    this.focus.x += (tx + vx * 0.16 + (this.cine.x - tx) * w - this.focus.x) * k;
    this.focus.z += (tz + vz * 0.16 + (this.cine.z - tz) * w - this.focus.z) * k;
    this.zoom += (this.zoomTarget - this.zoom) * (1 - Math.exp(-3 * dt));
    this.orbit += ((attract ? Math.sin(this.time * 0.12) * 0.7 : 0) - this.orbit) * (1 - Math.exp(-2.5 * dt));

    this.trauma = Math.max(0, this.trauma - dt * 1.7);
    const s = this.trauma * this.trauma * 1.5 * this.shakeScale;
    const t = this.time * 38;
    const shX = (Math.sin(t * 1.1) + Math.sin(t * 1.73 + 1)) * 0.5 * s;
    const shY = (Math.sin(t * 1.37 + 2) + Math.sin(t * 0.91 + 4)) * 0.5 * s;
    const co = Math.cos(this.orbit);
    const si = Math.sin(this.orbit);
    this.camera.position.set(
      this.focus.x + this.offset.z * si * this.zoom + shX,
      this.offset.y * this.zoom + shY * 0.6,
      this.focus.z + this.offset.z * co * this.zoom + shY,
    );
    this.camera.lookAt(this.focus.x + shX * 0.6, 0, this.focus.z + shY * 0.6);
    this.camera.rotateZ(Math.sin(t * 0.83) * s * 0.018);
    this.camera.updateMatrixWorld();

    // グリッドと同じ周期で板を動かす必要はない（柄はワールド座標で決まる）
    this.floor.position.set(this.focus.x, 0, this.focus.z);
    const u = this.floorMat.uniforms;
    u['uTime']!.value = this.time % 3600;
    (u['uCenter']!.value as THREE.Vector2).set(tx, tz);
    const kt = 1 - Math.exp(-1.2 * dt);
    (u['uTheme']!.value as THREE.Color).lerp(this.themeTarget, kt);
    (u['uTheme2']!.value as THREE.Color).lerp(this.theme2Target, kt);
    const pulse = u['uPulse']!.value as THREE.Vector4;
    pulse.z += dt * 34;
    pulse.w *= Math.exp(-2.4 * dt);

    const ru = u['uRipple']!.value as THREE.Vector4[];
    for (let i = this.ripples.length - 1; i >= 0; i--) {
      const r = this.ripples[i]!;
      r.r += r.speed * dt;
      r.w *= Math.exp(-2.6 * dt);
      if (r.w < 0.02) this.ripples.splice(i, 1);
    }
    this.ripples.forEach((r, i) => ru[i]!.set(r.x, r.z, r.r, r.w));
    u['uRipples']!.value = this.ripples.length;
    u['uWells']!.value = this.wellCount;

    this.fx.update(dt, this.camera.aspect);
    this.backdrop.update(
      this.time, this.focus.x, this.focus.z,
      u['uTheme']!.value as THREE.Color, u['uTheme2']!.value as THREE.Color, this.pixelRatio,
    );
  }

  /** 実測フレーム時間が続けて悪いときだけ内部解像度を段階的に落とす */
  adapt(rawDt: number): void {
    if (rawDt > 0.25) return;
    this.slowFrames = rawDt > 0.0215 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 2);
    if (this.slowFrames > 75 && this.pixelRatio > 0.7) {
      this.pixelRatio = Math.max(0.7, this.pixelRatio * 0.82);
      this.slowFrames = 0;
      this.resize();
    }
  }

  render(): void {
    this.renderer.info.reset();
    this.composer.render();
  }

  /** ワールド座標 → CSS ピクセル。カメラ背後なら false */
  project(x: number, y: number, z: number, out: { x: number; y: number }): boolean {
    this.tmp.set(x, y, z).project(this.camera);
    out.x = (this.tmp.x * 0.5 + 0.5) * this.width;
    out.y = (-this.tmp.y * 0.5 + 0.5) * this.height;
    return this.tmp.z < 1;
  }
}

