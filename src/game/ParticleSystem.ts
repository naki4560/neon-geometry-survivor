import * as THREE from 'three';
import { NeonBatch, neonMaterial, QuadMode, type QuadBatch, type RGB } from '../core/neon';

const MAX_SHARDS = 1400;
const MAX_FX = 260;
const MAX_LINE_SEGMENTS = 5000;
const GRAVITY = 24;

interface Fx {
  mode: QuadMode;
  x: number;
  y: number;
  z: number;
  from: number;
  to: number;
  width: number;
  life: number;
  max: number;
  color: RGB;
  alpha: number;
}

interface Bolt {
  /** 折れ線の座標列 (xyz) */
  points: Float32Array;
  count: number;
  life: number;
  max: number;
  color: RGB;
}

const BOLT_POINTS = 12;

/** 撃破破片・リング・フラッシュ・稲妻。すべて固定長プールで確保する */
export class ParticleSystem {
  private readonly shards: NeonBatch;
  private n = 0;
  // 破片は数が多いので Structure of Arrays で持つ
  private readonly p = new Float32Array(MAX_SHARDS * 3);
  private readonly v = new Float32Array(MAX_SHARDS * 3);
  private readonly spin = new Float32Array(MAX_SHARDS * 3);
  private readonly life = new Float32Array(MAX_SHARDS);
  private readonly maxLife = new Float32Array(MAX_SHARDS);
  private readonly size = new Float32Array(MAX_SHARDS);
  private readonly color: RGB[] = new Array<RGB>(MAX_SHARDS).fill([1, 1, 1]);

  private readonly fx: Fx[] = [];
  private fxCount = 0;
  private readonly bolts: Bolt[] = [];
  private boltCount = 0;
  /** 時間差で起こす演出（ボスの連鎖爆発など、発生頻度の低いものだけ） */
  private readonly delayed: { t: number; fn: () => void }[] = [];
  private readonly linePos = new Float32Array(MAX_LINE_SEGMENTS * 6);
  private readonly lineCol = new Float32Array(MAX_LINE_SEGMENTS * 6);
  private readonly lines: THREE.LineSegments;
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();

  constructor(scene: THREE.Scene) {
    this.shards = new NeonBatch(new THREE.TetrahedronGeometry(1, 0), neonMaterial({ fill: 1.4 }), MAX_SHARDS);
    scene.add(this.shards);
    for (let i = 0; i < MAX_FX; i++) {
      this.fx.push({ mode: QuadMode.Glow, x: 0, y: 0, z: 0, from: 0, to: 0, width: 0, life: 0, max: 1, color: [1, 1, 1], alpha: 1 });
    }
    for (let i = 0; i < 96; i++) {
      this.bolts.push({ points: new Float32Array(BOLT_POINTS * 3), count: 0, life: 0, max: 1, color: [1, 1, 1] });
    }
    const geo = new THREE.BufferGeometry();
    const pos = new THREE.BufferAttribute(this.linePos, 3).setUsage(THREE.DynamicDrawUsage);
    const col = new THREE.BufferAttribute(this.lineCol, 3).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', pos);
    geo.setAttribute('color', col);
    this.lines = new THREE.LineSegments(
      geo,
      new THREE.LineBasicMaterial({
        vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false,
      }),
    );
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 3;
    scene.add(this.lines);
  }

  reset(): void {
    this.n = 0;
    this.fxCount = 0;
    this.boltCount = 0;
    this.delayed.length = 0;
  }

  later(seconds: number, fn: () => void): void {
    this.delayed.push({ t: seconds, fn });
  }

  burst(x: number, y: number, z: number, color: RGB, count: number, speed: number, size: number, dirX = 0, dirZ = 0): void {
    for (let k = 0; k < count; k++) {
      // 満杯なら古い枠を上書きする
      const i = this.n < MAX_SHARDS ? this.n++ : (Math.random() * MAX_SHARDS) | 0;
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.35 + Math.random() * 0.8);
      const j = i * 3;
      this.p[j] = x + Math.cos(a) * size;
      this.p[j + 1] = y;
      this.p[j + 2] = z + Math.sin(a) * size;
      this.v[j] = Math.cos(a) * s + dirX;
      this.v[j + 1] = 2.5 + Math.random() * speed * 0.75;
      this.v[j + 2] = Math.sin(a) * s + dirZ;
      this.spin[j] = (Math.random() - 0.5) * 22;
      this.spin[j + 1] = (Math.random() - 0.5) * 22;
      this.spin[j + 2] = Math.random() * 6;
      this.maxLife[i] = this.life[i] = 0.45 + Math.random() * 0.5;
      this.size[i] = size * (0.5 + Math.random() * 0.7);
      this.color[i] = color;
    }
  }

  ring(x: number, z: number, from: number, to: number, seconds: number, color: RGB, width = 0.8, alpha = 1, y = 0.12): void {
    this.add(QuadMode.Ring, x, y, z, from, to, seconds, color, width, alpha);
  }

  flash(x: number, y: number, z: number, size: number, seconds: number, color: RGB, alpha = 1): void {
    this.add(QuadMode.Glow, x, y, z, size, size * 1.35, seconds, color, 0, alpha);
  }

  /** クリティカルや取得時の四芒星フレア */
  star(x: number, y: number, z: number, size: number, seconds: number, color: RGB, alpha = 1): void {
    this.add(QuadMode.Star, x, y, z, size, size * 0.4, seconds, color, 0, alpha);
  }

  /** 撃破地点の床に一瞬残る六角形 */
  hexMark(x: number, z: number, size: number, seconds: number, color: RGB, alpha = 1): void {
    this.add(QuadMode.Hex, x, 0.07, z, size * 0.5, size, seconds, color, 0, alpha);
  }

  /** 2 点間を中点変位で折れ曲がらせた稲妻 */
  bolt(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, color: RGB, seconds = 0.2): void {
    const b = this.boltCount < this.bolts.length ? this.bolts[this.boltCount++]! : this.bolts[(Math.random() * this.bolts.length) | 0]!;
    const len = Math.hypot(x1 - x0, y1 - y0, z1 - z0);
    const jitter = Math.min(0.9, len * 0.11);
    b.count = BOLT_POINTS;
    for (let i = 0; i < BOLT_POINTS; i++) {
      const t = i / (BOLT_POINTS - 1);
      const amp = i === 0 || i === BOLT_POINTS - 1 ? 0 : jitter;
      b.points[i * 3] = x0 + (x1 - x0) * t + (Math.random() - 0.5) * 2 * amp;
      b.points[i * 3 + 1] = y0 + (y1 - y0) * t + (Math.random() - 0.5) * amp;
      b.points[i * 3 + 2] = z0 + (z1 - z0) * t + (Math.random() - 0.5) * 2 * amp;
    }
    b.life = b.max = seconds;
    b.color = color;
  }

  levelUp(x: number, z: number): void {
    const gold: RGB = [2.4, 1.7, 0.4];
    const cyan: RGB = [0.3, 1.6, 2.2];
    this.ring(x, z, 0.5, 9, 0.7, cyan, 1.4);
    this.ring(x, z, 0.5, 5.5, 0.9, gold, 0.8);
    this.flash(x, 0.4, z, 8, 0.45, cyan, 0.7);
    this.burst(x, 1, z, gold, 26, 9, 0.16);
    this.burst(x, 1, z, cyan, 26, 12, 0.14);
  }

  update(dt: number): void {
    for (let i = this.delayed.length - 1; i >= 0; i--) {
      const d = this.delayed[i]!;
      d.t -= dt;
      if (d.t > 0) continue;
      this.delayed.splice(i, 1);
      d.fn();
    }
    for (let i = 0; i < this.n; ) {
      this.life[i]! -= dt;
      if (this.life[i]! <= 0) {
        this.removeShard(i);
        continue;
      }
      const j = i * 3;
      this.v[j + 1]! -= GRAVITY * dt;
      this.p[j]! += this.v[j]! * dt;
      this.p[j + 1]! += this.v[j + 1]! * dt;
      this.p[j + 2]! += this.v[j + 2]! * dt;
      if (this.p[j + 1]! < 0.08) {
        this.p[j + 1] = 0.08;
        this.v[j + 1] = Math.abs(this.v[j + 1]!) * 0.42;
        this.v[j]! *= 0.6;
        this.v[j + 2]! *= 0.6;
      }
      i++;
    }
    for (let i = 0; i < this.fxCount; ) {
      const f = this.fx[i]!;
      f.life -= dt;
      if (f.life <= 0) {
        this.fx[i] = this.fx[--this.fxCount]!;
        this.fx[this.fxCount] = f;
      } else i++;
    }
    for (let i = 0; i < this.boltCount; ) {
      const b = this.bolts[i]!;
      b.life -= dt;
      if (b.life <= 0) {
        this.bolts[i] = this.bolts[--this.boltCount]!;
        this.bolts[this.boltCount] = b;
      } else i++;
    }
  }

  render(quads: QuadBatch): void {
    this.shards.begin();
    for (let i = 0; i < this.n; i++) {
      const j = i * 3;
      const k = this.life[i]! / this.maxLife[i]!;
      const age = this.maxLife[i]! - this.life[i]!;
      this.q.setFromEuler(this.e.set(this.spin[j]! * age, this.spin[j + 1]! * age, this.spin[j + 2]!));
      const s = this.size[i]! * Math.min(1, k * 2.2);
      this.shards.push(this.p[j]!, this.p[j + 1]!, this.p[j + 2]!, this.q, s, s, s, this.color[i]!, 0.5 + k);
    }
    this.shards.end();

    for (let i = 0; i < this.fxCount; i++) {
      const f = this.fx[i]!;
      const k = 1 - f.life / f.max;
      const ease = 1 - (1 - k) * (1 - k) * (1 - k);
      const r = f.from + (f.to - f.from) * ease;
      const a = f.alpha * (1 - k) * (f.mode === QuadMode.Glow ? 1 - k : 1);
      const d = f.mode === QuadMode.Ring ? r * 2 : r;
      quads.push(f.mode, f.x, f.y, f.z, 0, d, d, f.color, a, f.width);
    }
    this.renderBolts();
  }

  private renderBolts(): void {
    let s = 0;
    // 線幅 1px 制限を補うため、平行にずらした複数本を束ねて太く見せる
    for (let i = 0; i < this.boltCount; i++) {
      const b = this.bolts[i]!;
      const k = b.life / b.max;
      const flicker = 0.65 + Math.random() * 0.5;
      for (let strand = 0; strand < 5; strand++) {
        const off = (strand - 2) * 0.035;
        const wild = strand === 0 || strand === 4 ? 0.22 : 0.02;
        const g = (strand === 2 ? 2.4 : 1.3) * k * flicker;
        for (let j = 0; j < b.count - 1; j++) {
          if (s >= MAX_LINE_SEGMENTS) break;
          const o = s * 6;
          for (let end = 0; end < 2; end++) {
            const src = (j + end) * 3;
            const dst = o + end * 3;
            // 隣り合う線分の端点がずれないよう、点番号から決まる揺らぎを使う
            const w = Math.sin((j + end) * 12.9 + strand * 78.2 + i * 3.1) * wild;
            this.linePos[dst] = b.points[src]! + off + w;
            this.linePos[dst + 1] = b.points[src + 1]!;
            this.linePos[dst + 2] = b.points[src + 2]! + off + w;
            this.lineCol[dst] = b.color[0] * g + (strand === 2 ? k * 0.8 : 0);
            this.lineCol[dst + 1] = b.color[1] * g + (strand === 2 ? k * 0.8 : 0);
            this.lineCol[dst + 2] = b.color[2] * g + (strand === 2 ? k * 0.8 : 0);
          }
          s++;
        }
      }
    }
    this.lines.visible = s > 0;
    const geo = this.lines.geometry;
    geo.setDrawRange(0, s * 2);
    if (s === 0) return;
    for (const name of ['position', 'color'] as const) {
      const attr = geo.getAttribute(name) as THREE.BufferAttribute;
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, s * 6);
      attr.needsUpdate = true;
    }
  }

  private add(mode: QuadMode, x: number, y: number, z: number, from: number, to: number, seconds: number, color: RGB, width: number, alpha: number): void {
    if (this.fxCount >= MAX_FX) return;
    const f = this.fx[this.fxCount++]!;
    f.mode = mode;
    f.x = x;
    f.y = y;
    f.z = z;
    f.from = from;
    f.to = to;
    f.life = f.max = seconds;
    f.color = color;
    f.width = width;
    f.alpha = alpha;
  }

  private removeShard(i: number): void {
    const l = --this.n;
    if (i === l) return;
    for (let c = 0; c < 3; c++) {
      this.p[i * 3 + c] = this.p[l * 3 + c]!;
      this.v[i * 3 + c] = this.v[l * 3 + c]!;
      this.spin[i * 3 + c] = this.spin[l * 3 + c]!;
    }
    this.life[i] = this.life[l]!;
    this.maxLife[i] = this.maxLife[l]!;
    this.size[i] = this.size[l]!;
    this.color[i] = this.color[l]!;
  }
}
