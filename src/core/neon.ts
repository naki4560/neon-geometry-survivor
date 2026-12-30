import * as THREE from 'three';

/** 色は HDR リニア値の素の配列で扱い、毎フレームのオブジェクト生成を避ける */
export type RGB = readonly [number, number, number];

export function hex(value: number, gain = 1): RGB {
  const c = new THREE.Color(value); // sRGB → リニア変換込み
  return [c.r * gain, c.g * gain, c.b * gain];
}

/**
 * 任意ジオメトリをフラットシェード化し、「本物の稜線」だけを光らせるための
 * 重心座標アトリビュート aEdge を付与する。同一平面上の分割線は描かれない。
 */
export function toNeonGeometry(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = source.index ? source.toNonIndexed() : source.clone();
  for (const name of Object.keys(g.attributes)) {
    if (name !== 'position') g.deleteAttribute(name);
  }
  g.computeVertexNormals();
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const key = (i: number): string =>
    `${Math.round(pos.getX(i) * 1e3)},${Math.round(pos.getY(i) * 1e3)},${Math.round(pos.getZ(i) * 1e3)}`;
  const edgeKey = (a: number, b: number): string => {
    const ka = key(a);
    const kb = key(b);
    return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
  };
  const faces = new Map<string, number[]>();
  for (let t = 0; t < pos.count; t += 3) {
    for (let e = 0; e < 3; e++) {
      const k = edgeKey(t + ((e + 1) % 3), t + ((e + 2) % 3));
      const list = faces.get(k);
      if (list) list.push(t);
      else faces.set(k, [t]);
    }
  }
  const edge = new Float32Array(pos.count * 3);
  for (let t = 0; t < pos.count; t += 3) {
    for (let e = 0; e < 3; e++) {
      const adj = faces.get(edgeKey(t + ((e + 1) % 3), t + ((e + 2) % 3)))!;
      const hard =
        adj.length < 2 ||
        adj.some((o) => {
          const dot =
            nor.getX(t) * nor.getX(o) + nor.getY(t) * nor.getY(o) + nor.getZ(t) * nor.getZ(o);
          return dot < 0.999;
        });
      for (let v = 0; v < 3; v++) edge[(t + v) * 3 + e] = hard ? (v === e ? 1 : 0) : 1;
    }
  }
  g.setAttribute('aEdge', new THREE.BufferAttribute(edge, 3));
  return g;
}

const NEON_VERT = /* glsl */ `
attribute vec3 aEdge;
#ifdef USE_INSTANCING
attribute vec4 aColor;
#else
uniform vec4 uColor;
#endif
varying vec3 vEdge;
varying vec3 vN;
varying vec4 vColor;
varying vec3 vWorld;
void main() {
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
  m = modelMatrix * instanceMatrix;
  vColor = aColor;
  #else
  vColor = uColor;
  #endif
  vEdge = aEdge;
  vN = normalize(mat3(m) * normal);
  vec4 wp = m * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const NEON_FRAG = /* glsl */ `
uniform float uFill;
uniform float uEdgeWidth;
uniform float uFog;
varying vec3 vEdge;
varying vec3 vN;
varying vec4 vColor;
varying vec3 vWorld;
void main() {
  vec3 w = max(fwidth(vEdge), vec3(1e-4)) * uEdgeWidth;
  vec3 a = smoothstep(vec3(0.0), w, vEdge);
  float edge = 1.0 - min(a.x, min(a.y, a.z));
  vec3 n = normalize(vN);
  vec3 toCam = cameraPosition - vWorld;
  float dist = length(toCam);
  vec3 v = toCam / dist;
  float ndl = max(dot(n, normalize(vec3(0.35, 0.8, 0.45))), 0.0);
  float rim = pow(1.0 - max(dot(n, v), 0.0), 2.5);
  vec3 col = vColor.rgb * (uFill * (0.05 + 0.34 * ndl) + rim * 0.28);
  col += vColor.rgb * edge * 1.5 + edge * 0.04;
  col = mix(col, vec3(1.15), vColor.a * 0.85);
  float f = dist * uFog;
  col *= exp(-f * f);
  gl_FragColor = vec4(col, 1.0);
}`;

export const FOG_DENSITY = 0.0165;

export function neonMaterial(opts: { fill?: number; edgeWidth?: number } = {}): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: NEON_VERT,
    fragmentShader: NEON_FRAG,
    uniforms: {
      uColor: { value: new THREE.Vector4(1, 1, 1, 0) },
      uFill: { value: opts.fill ?? 1 },
      uEdgeWidth: { value: opts.edgeWidth ?? 1.8 },
      uFog: { value: FOG_DENSITY },
    },
  });
}

/**
 * 毎フレーム begin → push × n → end で詰め直す即時モード風 InstancedMesh。
 * 生存中のものだけが先頭から連続して並ぶので、GPU 転送も描画も必要数だけで済む。
 */
export class NeonBatch extends THREE.InstancedMesh {
  readonly capacity: number;
  private n = 0;
  private readonly mat: Float32Array;
  private readonly col: Float32Array;
  private readonly colAttr: THREE.InstancedBufferAttribute;

  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number) {
    super(toNeonGeometry(geometry), material, capacity);
    this.capacity = capacity;
    this.frustumCulled = false;
    this.mat = this.instanceMatrix.array as Float32Array;
    this.col = new Float32Array(capacity * 4);
    this.colAttr = new THREE.InstancedBufferAttribute(this.col, 4);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('aColor', this.colAttr);
    this.count = 0;
    this.visible = false;
  }

  begin(): void {
    this.n = 0;
  }

  push(
    x: number, y: number, z: number,
    q: THREE.Quaternion,
    sx: number, sy: number, sz: number,
    color: RGB, gain = 1, flash = 0,
  ): void {
    if (this.n >= this.capacity) return;
    const o = this.n * 16;
    const m = this.mat;
    const x2 = q.x + q.x, y2 = q.y + q.y, z2 = q.z + q.z;
    const xx = q.x * x2, xy = q.x * y2, xz = q.x * z2;
    const yy = q.y * y2, yz = q.y * z2, zz = q.z * z2;
    const wx = q.w * x2, wy = q.w * y2, wz = q.w * z2;
    m[o] = (1 - (yy + zz)) * sx;
    m[o + 1] = (xy + wz) * sx;
    m[o + 2] = (xz - wy) * sx;
    m[o + 3] = 0;
    m[o + 4] = (xy - wz) * sy;
    m[o + 5] = (1 - (xx + zz)) * sy;
    m[o + 6] = (yz + wx) * sy;
    m[o + 7] = 0;
    m[o + 8] = (xz + wy) * sz;
    m[o + 9] = (yz - wx) * sz;
    m[o + 10] = (1 - (xx + yy)) * sz;
    m[o + 11] = 0;
    m[o + 12] = x;
    m[o + 13] = y;
    m[o + 14] = z;
    m[o + 15] = 1;
    const c = this.n * 4;
    this.col[c] = color[0] * gain;
    this.col[c + 1] = color[1] * gain;
    this.col[c + 2] = color[2] * gain;
    this.col[c + 3] = flash;
    this.n++;
  }

  end(): void {
    this.count = this.n;
    this.visible = this.n > 0;
    if (!this.visible) return;
    this.instanceMatrix.clearUpdateRanges();
    this.instanceMatrix.addUpdateRange(0, this.n * 16);
    this.instanceMatrix.needsUpdate = true;
    this.colAttr.clearUpdateRanges();
    this.colAttr.addUpdateRange(0, this.n * 4);
    this.colAttr.needsUpdate = true;
  }
}

export const enum QuadMode {
  Glow = 0,
  Ring = 1,
  Beam = 2,
  Rect = 3,
  Star = 4,
  Hex = 5,
}

const QUAD_VERT = /* glsl */ `
attribute vec4 aPos;   // xyz + 回転
attribute vec4 aShape; // 幅, 奥行, モード, パラメータ
attribute vec4 aTint;
varying vec2 vUv;
varying vec4 vTint;
varying vec2 vMode;
varying vec2 vSize;
varying float vDist;
void main() {
  vec2 p = position.xz * aShape.xy;
  float c = cos(aPos.w), s = sin(aPos.w);
  vec3 wp = vec3(aPos.x + p.x * c + p.y * s, aPos.y, aPos.z - p.x * s + p.y * c);
  vUv = position.xz * 2.0;
  vTint = aTint;
  vMode = aShape.zw;
  vSize = aShape.xy;
  vec4 mv = viewMatrix * vec4(wp, 1.0);
  vDist = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

const QUAD_FRAG = /* glsl */ `
uniform float uTime;
uniform float uFog;
varying vec2 vUv;
varying vec4 vTint;
varying vec2 vMode;
varying vec2 vSize;
varying float vDist;
void main() {
  float i = 0.0;
  vec3 extra = vec3(0.0);
  if (vMode.x < 0.5) {
    float r = length(vUv);
    float g = max(1.0 - r, 0.0);
    i = g * g;
  } else if (vMode.x < 1.5) {
    // リング: param = 線の太さ(ワールド単位)
    float r = length(vUv);
    float px = (1.0 - r) * vSize.x * 0.5;
    float line = smoothstep(0.0, vMode.y * 0.35, px) * (1.0 - smoothstep(vMode.y * 0.35, vMode.y, px));
    float trail = smoothstep(0.0, vMode.y, px) * pow(max(r, 0.0), 8.0) * 0.12;
    i = line + trail;
  } else if (vMode.x < 2.5) {
    // ビーム: x が幅方向、y が進行方向
    float a = abs(vUv.x);
    float t = vUv.y * vSize.y * 0.5;
    float w = 0.5 + 0.12 * sin(t * 2.6 - uTime * 42.0) + 0.06 * sin(t * 6.1 + uTime * 60.0);
    float core = 1.0 - smoothstep(w * 0.35, w * 0.62, a);
    float halo = pow(max(1.0 - a, 0.0), 2.2) * 0.55;
    float cap = smoothstep(-1.0, -0.985, vUv.y) * (1.0 - smoothstep(0.75, 1.0, vUv.y));
    i = (halo + core * 0.7) * cap;
    extra = vec3(core * 0.55 * cap);
  } else if (vMode.x > 4.5) {
    // 六角形の輪郭
    vec2 q = abs(vUv);
    float h = max(q.x * 0.866 + q.y * 0.5, q.y);
    float px = (0.88 - h) * vSize.x * 0.5;
    i = smoothstep(-0.06, 0.0, px) * (1.0 - smoothstep(0.03, 0.12, px)) + smoothstep(0.0, 0.1, px) * h * 0.22;
  } else if (vMode.x > 3.5) {
    // 四芒星フレア
    vec2 q = abs(vUv);
    float s = max(0.0, 1.0 - q.x) * 0.018 / (q.y + 0.018) + max(0.0, 1.0 - q.y) * 0.018 / (q.x + 0.018);
    i = s * max(0.0, 1.0 - length(vUv));
    extra = vec3(i * i * 0.35);
  } else {
    // 予告矩形: param = 進行度
    vec2 e = (1.0 - abs(vUv)) * vSize * 0.5;
    float border = 1.0 - smoothstep(0.04, 0.16, min(e.x, e.y));
    float fill = step(vUv.y * 0.5 + 0.5, vMode.y) * 0.32;
    float chev = step(0.5, fract((vUv.y * vSize.y * 0.5 - abs(vUv.x) * vSize.x * 0.5) * 0.7 - uTime * 2.5)) * 0.16;
    i = border + fill + chev;
  }
  float f = vDist * uFog;
  float fog = exp(-f * f);
  gl_FragColor = vec4((vTint.rgb * i + extra * vTint.a) * fog, 1.0);
}`;

/** 地面に寝かせた加算合成クアッド（グロー・衝撃波・ビーム・攻撃予告）を 1 ドローコールで描くバッチ */
export class QuadBatch {
  readonly mesh: THREE.Mesh;
  readonly capacity: number;
  private n = 0;
  private readonly pos: Float32Array;
  private readonly shape: Float32Array;
  private readonly tint: Float32Array;
  private readonly attrs: THREE.InstancedBufferAttribute[];
  private readonly geo: THREE.InstancedBufferGeometry;
  private readonly material: THREE.ShaderMaterial;

  constructor(capacity: number, depthTest = true) {
    this.capacity = capacity;
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.setAttribute(
      'position',
      new THREE.BufferAttribute(
        new Float32Array([-0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 0, -0.5]), 3),
    );
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.pos = new Float32Array(capacity * 4);
    this.shape = new Float32Array(capacity * 4);
    this.tint = new Float32Array(capacity * 4);
    this.attrs = [this.pos, this.shape, this.tint].map((a) => {
      const attr = new THREE.InstancedBufferAttribute(a, 4);
      attr.setUsage(THREE.DynamicDrawUsage);
      return attr;
    });
    this.geo.setAttribute('aPos', this.attrs[0]!);
    this.geo.setAttribute('aShape', this.attrs[1]!);
    this.geo.setAttribute('aTint', this.attrs[2]!);
    this.geo.instanceCount = 0;
    this.material = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: QUAD_FRAG,
      uniforms: { uTime: { value: 0 }, uFog: { value: FOG_DENSITY } },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest,
      side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  begin(time: number): void {
    this.n = 0;
    this.material.uniforms['uTime']!.value = time % 1000;
  }

  /** rot はワールド Y 軸まわり。Beam/Rect はローカル +Z が進行方向 */
  push(
    mode: QuadMode, x: number, y: number, z: number, rot: number,
    w: number, d: number, color: RGB, alpha: number, param = 0,
  ): void {
    if (this.n >= this.capacity) return;
    const o = this.n * 4;
    this.pos[o] = x;
    this.pos[o + 1] = y;
    this.pos[o + 2] = z;
    this.pos[o + 3] = rot;
    this.shape[o] = w;
    this.shape[o + 1] = d;
    this.shape[o + 2] = mode;
    this.shape[o + 3] = param;
    this.tint[o] = color[0] * alpha;
    this.tint[o + 1] = color[1] * alpha;
    this.tint[o + 2] = color[2] * alpha;
    this.tint[o + 3] = alpha;
    this.n++;
  }

  glow(x: number, y: number, z: number, size: number, color: RGB, alpha: number): void {
    this.push(QuadMode.Glow, x, y, z, 0, size, size, color, alpha);
  }

  end(): void {
    this.geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    for (const a of this.attrs) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.n * 4);
      a.needsUpdate = true;
    }
  }
}
