import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uTime;
uniform float uAspect;
uniform float uAberration;
uniform float uLow;
uniform float uDrive;
uniform vec3 uFlash;
uniform vec4 uShock; // xy=中心(UV), z=半径, w=強さ
varying vec2 vUv;
void main() {
  vec2 uv = vUv;
  if (uShock.w > 0.0005) {
    vec2 d = (uv - uShock.xy) * vec2(uAspect, 1.0);
    float l = length(d);
    float x = (l - uShock.z) * 8.0;
    uv -= d / max(l, 1e-3) * exp(-x * x) * uShock.w / vec2(uAspect, 1.0);
  }
  vec2 c = uv - 0.5;
  float e = dot(c, c);
  // 画面端ほど強い色収差。常時ごく薄く入れてレンズ越しの質感を出す
  vec2 ab = c * (0.0012 + uAberration) * (0.35 + e * 3.5);
  vec3 col = vec3(
    texture2D(tDiffuse, uv + ab).r,
    texture2D(tDiffuse, uv).g,
    texture2D(tDiffuse, uv - ab).b);
  col *= 1.0 - e * 0.85;
  float luma = dot(col, vec3(0.3, 0.55, 0.15));
  col = mix(col, vec3(luma) * vec3(1.25, 0.62, 0.68), uLow * (0.35 + e * 0.9));
  if (uDrive > 0.001) {
    // オーバードライブ中は縁に放射状の光条を走らせる
    float a = atan(c.y, c.x * uAspect);
    float streak = pow(0.5 + 0.5 * sin(a * 34.0 + sin(a * 9.0) * 4.0 + uTime * 3.0), 6.0);
    float edge = smoothstep(0.09, 0.42, e);
    col += vec3(1.0, 0.62, 0.18) * edge * (0.07 + streak * 0.2) * uDrive;
  }
  col += uFlash;
  gl_FragColor = vec4(max(col, 0.0), 1.0);
}`;

/** 最終段の画面効果。各メソッドで衝撃を与えると自然に減衰する */
export class PostFX {
  readonly pass: ShaderPass;
  /** 閃光と歪みの強さ。設定の「閃光を抑える」で下げる */
  scale = 1;
  low = 0;
  drive = 0;
  private aberration = 0;
  private readonly flashColor = new THREE.Vector3();
  private shockSpeed = 0;

  constructor() {
    this.pass = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uTime: { value: 0 },
        uAspect: { value: 1 },
        uAberration: { value: 0 },
        uLow: { value: 0 },
        uDrive: { value: 0 },
        uFlash: { value: new THREE.Vector3() },
        uShock: { value: new THREE.Vector4() },
      },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: FRAG,
    });
  }

  /** 色収差を一瞬強める */
  kick(amount: number): void {
    this.aberration = Math.max(this.aberration, amount * this.scale);
  }

  flash(r: number, g: number, b: number, amount: number): void {
    const a = amount * this.scale;
    const f = this.flashColor;
    f.set(Math.max(f.x, r * a), Math.max(f.y, g * a), Math.max(f.z, b * a));
  }

  /** 画面座標 (0〜1, 上が 1) を中心に空間の歪みを広げる */
  shock(u: number, v: number, strength: number): void {
    (this.uniform('uShock').value as THREE.Vector4).set(u, v, 0, strength * this.scale);
    this.shockSpeed = 1.5;
  }

  reset(): void {
    this.aberration = 0;
    this.low = 0;
    this.drive = 0;
    this.flashColor.set(0, 0, 0);
    (this.uniform('uShock').value as THREE.Vector4).w = 0;
  }

  update(dt: number, aspect: number): void {
    this.aberration *= Math.exp(-5 * dt);
    this.flashColor.multiplyScalar(Math.exp(-8 * dt));
    const s = this.uniform('uShock').value as THREE.Vector4;
    s.z += this.shockSpeed * dt;
    s.w *= Math.exp(-3.2 * dt);
    this.uniform('uTime').value = ((this.uniform('uTime').value as number) + dt) % 1000;
    this.uniform('uAspect').value = aspect;
    this.uniform('uAberration').value = this.aberration;
    (this.uniform('uFlash').value as THREE.Vector3).copy(this.flashColor);
    const k = 1 - Math.exp(-5 * dt);
    for (const [name, target] of [['uLow', this.low], ['uDrive', this.drive]] as const) {
      const u = this.uniform(name);
      u.value = (u.value as number) + (target - (u.value as number)) * k;
    }
  }

  private uniform(name: string): THREE.IUniform {
    return this.pass.uniforms[name]!;
  }
}
