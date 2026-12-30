import * as THREE from 'three';
import { hex, NeonBatch, neonMaterial, QuadMode, type QuadBatch, type RGB } from '../core/neon';
import type { GameContext } from './context';

type PickupKind = 'xp' | 'heal' | 'magnet' | 'core' | 'cache';

interface Pickup {
  kind: PickupKind;
  value: number;
  x: number;
  z: number;
  vx: number;
  vz: number;
  /** 吸引中の速度。負の間はわずかに反発して離れる */
  pull: number;
  attracted: boolean;
  delay: number;
  age: number;
}

const MAX_PICKUPS = 900;
const TIERS: readonly { min: number; color: RGB; size: number }[] = [
  { min: 40, color: hex(0xffc93d, 1.6), size: 0.62 },
  { min: 10, color: hex(0xff4fd8, 1.5), size: 0.5 },
  { min: 3, color: hex(0x4dff88, 1.2), size: 0.38 },
  { min: 0, color: hex(0x2ec8ff, 1.3), size: 0.29 },
];
const HEAL_COLOR: RGB = hex(0x52ff7a, 1.3);
const MAGNET_COLOR: RGB = hex(0xff3d6e, 1.5);
const CORE_COLOR: RGB = hex(0xffb52e, 1.7);
const CACHE_COLOR: RGB = hex(0xfff0c0, 1.6);

export class GemManager {
  readonly list: Pickup[] = [];
  private readonly free: Pickup[] = [];
  private readonly gems: NeonBatch;
  private readonly heals: NeonBatch;
  private readonly magnets: NeonBatch;
  private readonly coins: NeonBatch;
  private readonly boxes: NeonBatch;
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();

  constructor(private readonly ctx: GameContext) {
    for (let i = 0; i < MAX_PICKUPS; i++) {
      this.free.push({ kind: 'xp', value: 0, x: 0, z: 0, vx: 0, vz: 0, pull: 0, attracted: false, delay: 0, age: 0 });
    }
    const mat = neonMaterial({ fill: 1.1 });
    this.gems = new NeonBatch(new THREE.OctahedronGeometry(1, 0), mat, MAX_PICKUPS);

    const a = 0.32;
    const b = 1;
    const cross = new THREE.Shape(
      ([[-a, -b], [a, -b], [a, -a], [b, -a], [b, a], [a, a], [a, b], [-a, b], [-a, a], [-b, a], [-b, -a], [-a, -a]] as const)
        .map(([x, y]) => new THREE.Vector2(x, y)),
    );
    const crossGeo = new THREE.ExtrudeGeometry(cross, { depth: 0.6, bevelEnabled: false });
    crossGeo.translate(0, 0, -0.3);
    this.heals = new NeonBatch(crossGeo, mat, 48);
    this.magnets = new NeonBatch(new THREE.TorusGeometry(0.75, 0.3, 4, 8, Math.PI), mat, 48);
    this.coins = new NeonBatch(new THREE.CylinderGeometry(1, 1, 0.36, 6).rotateX(Math.PI / 2), mat, 64);
    this.boxes = new NeonBatch(new THREE.BoxGeometry(1.5, 1.5, 1.5), neonMaterial({ fill: 0.9, edgeWidth: 2.6 }), 8);
    ctx.engine.scene.add(this.gems, this.heals, this.magnets, this.coins, this.boxes);
  }

  reset(): void {
    this.free.push(...this.list);
    this.list.length = 0;
  }

  dropXp(x: number, z: number, value: number): void {
    if (this.free.length === 0) {
      // 満杯なら既存ジェムに合算し、XP が失われないようにする
      const g = this.list[(Math.random() * this.list.length) | 0]!;
      if (g.kind === 'xp') g.value += value;
      else this.ctx.player.addXp(value);
      return;
    }
    this.spawn('xp', x, z, value);
  }

  /** ボス撃破時などに XP を分割してばら撒く */
  scatterXp(x: number, z: number, total: number, pieces: number): void {
    const each = Math.max(1, Math.round(total / pieces));
    for (let i = 0; i < pieces; i++) this.dropXp(x, z, each);
  }

  dropItem(kind: 'heal' | 'magnet' | 'cache', x: number, z: number): void {
    if (this.free.length === 0) this.recycle();
    this.spawn(kind, x, z, kind === 'heal' ? 30 : 0);
  }

  dropCores(x: number, z: number, count: number): void {
    for (let i = 0; i < count && this.free.length > 0; i++) this.spawn('core', x, z, 1);
  }

  /** 画面外の宝箱を HUD の矢印で示すため */
  cache(): Pickup | undefined {
    return this.list.find((g) => g.kind === 'cache');
  }

  /** 枠が無いときは XP ジェムを 1 つ回収して空ける（XP は自機に入る） */
  private recycle(): void {
    const i = this.list.findIndex((g) => g.kind === 'xp');
    if (i < 0) return;
    const g = this.list[i]!;
    this.ctx.player.addXp(g.value);
    this.list[i] = this.list[this.list.length - 1]!;
    this.list.pop();
    this.free.push(g);
  }

  /** 画面全体の XP を吸い寄せる。遠いものほど少し遅れて動き出し、波のように集まる */
  vacuum(): void {
    const { player } = this.ctx;
    for (const g of this.list) {
      if ((g.kind !== 'xp' && g.kind !== 'core') || g.attracted) continue;
      g.attracted = true;
      g.pull = -7;
      g.delay = Math.min(0.7, Math.hypot(g.x - player.x, g.z - player.z) * 0.018);
    }
  }

  update(dt: number): void {
    const { player, audio, particles, hud, engine } = this.ctx;
    const range = player.magnetRadius;
    const drag = Math.exp(-6 * dt);
    for (let i = 0; i < this.list.length; ) {
      const g = this.list[i]!;
      g.age += dt;
      const dx = player.x - g.x;
      const dz = player.z - g.z;
      const d = Math.hypot(dx, dz) || 1e-4;
      if (!g.attracted) {
        g.x += g.vx * dt;
        g.z += g.vz * dt;
        g.vx *= drag;
        g.vz *= drag;
        if (g.age > 0.25 && d < range && player.alive) {
          g.attracted = true;
          g.pull = -8.5;
          g.delay = 0;
        }
      } else if (g.delay > 0) {
        g.delay -= dt;
      } else {
        g.pull = Math.min(46, g.pull + 74 * dt);
        const step = Math.min(g.pull * dt, d);
        g.x += (dx / d) * step;
        g.z += (dz / d) * step;
        if (g.pull > 0 && d - step < player.radius + 0.35 && player.alive) {
          this.list[i] = this.list[this.list.length - 1]!;
          this.list.pop();
          this.free.push(g);
          if (g.kind === 'xp') {
            player.addXp(g.value);
            audio.xp();
            if (g.value >= 10) particles.flash(player.x, 1, player.z, 3, 0.16, this.tier(g.value).color, 0.35);
          } else if (g.kind === 'heal') {
            const healed = player.heal(g.value);
            if (healed >= 1) hud.popup(player.x, 2, player.z, `+${Math.round(healed)}`, '#7dff9a');
            particles.ring(player.x, player.z, 0.5, 4, 0.5, HEAL_COLOR, 0.7);
            audio.heal();
          } else if (g.kind === 'core') {
            if (this.ctx.state.recording) this.ctx.state.run.cores += g.value;
            particles.star(player.x, 1.4, player.z, 4, 0.22, CORE_COLOR, 0.8);
            audio.core();
          } else if (g.kind === 'cache') {
            this.ctx.openCache();
            return;
          } else {
            this.vacuum();
            particles.ring(player.x, player.z, 22, 1, 0.6, MAGNET_COLOR, 1.4);
            engine.floorPulse(0.5);
            audio.magnet();
          }
          continue;
        }
      }
      i++;
    }
  }

  render(time: number, quads: QuadBatch): void {
    this.gems.begin();
    this.heals.begin();
    this.magnets.begin();
    this.coins.begin();
    this.boxes.begin();
    for (const g of this.list) {
      const pop = Math.min(1, g.age * 6);
      const phase = time * 2.6 + g.x * 1.3 + g.z;
      const y = 0.55 + Math.sin(phase) * 0.12 + (1 - pop) * 0.8;
      this.q.setFromEuler(this.e.set(0, time * 2.2 + g.x, 0));
      if (g.kind === 'xp') {
        const t = this.tier(g.value);
        const s = t.size * pop;
        const stretch = g.attracted && g.pull > 0 ? 1.35 : 1;
        this.gems.push(g.x, y, g.z, this.q, s * 0.72, s * 1.15 * stretch, s * 0.72, t.color, 1);
        quads.glow(g.x, 0.05, g.z, t.size * 3.4, t.color, 0.07);
      } else if (g.kind === 'core') {
        const s = 0.4 * pop;
        this.coins.push(g.x, y + 0.2, g.z, this.q, s, s, s, CORE_COLOR, 1);
        quads.glow(g.x, 0.05, g.z, 2.4, CORE_COLOR, 0.2);
      } else if (g.kind === 'cache') {
        // 宝箱は光の柱と回転する六角形で遠くからでも目立たせる
        this.q.setFromEuler(this.e.set(time * 0.9, time * 1.3, 0.6));
        const s = (0.75 + Math.sin(phase) * 0.05) * pop;
        this.boxes.push(g.x, y + 0.9, g.z, this.q, s, s, s, CACHE_COLOR, 1.1);
        this.q.setFromEuler(this.e.set(-time * 1.4, time * 0.8, 0));
        this.coins.push(g.x, y + 0.9, g.z, this.q, 0.42, 0.42, 0.42, CORE_COLOR, 1.4);
        quads.glow(g.x, 0.05, g.z, 9, CORE_COLOR, 0.3);
        quads.push(QuadMode.Hex, g.x, 0.08, g.z, time, 5.5, 5.5, CACHE_COLOR, 0.6);
        quads.push(QuadMode.Hex, g.x, 0.08, g.z, -time * 0.7, 7.5, 7.5, CORE_COLOR, 0.4);
        quads.push(QuadMode.Star, g.x, 1.6, g.z, 0, 9, 9, CORE_COLOR, 0.35 + Math.sin(time * 5) * 0.12);
      } else {
        const heal = g.kind === 'heal';
        const s = 0.62 * pop;
        const c = heal ? HEAL_COLOR : MAGNET_COLOR;
        (heal ? this.heals : this.magnets).push(g.x, y + 0.5, g.z, this.q, s, s, s, c, 1);
        quads.glow(g.x, 0.05, g.z, 4 + Math.sin(phase * 1.5) * 0.6, c, 0.34);
      }
    }
    this.gems.end();
    this.heals.end();
    this.magnets.end();
    this.coins.end();
    this.boxes.end();
  }

  private tier(value: number): (typeof TIERS)[number] {
    for (const t of TIERS) if (value >= t.min) return t;
    return TIERS[TIERS.length - 1]!;
  }

  private spawn(kind: PickupKind, x: number, z: number, value: number): void {
    const g = this.free.pop()!;
    const a = Math.random() * Math.PI * 2;
    const s = value >= 10 || kind !== 'xp' ? 9 : 3.5;
    g.kind = kind;
    g.value = value;
    g.x = x;
    g.z = z;
    g.vx = Math.cos(a) * s * Math.random();
    g.vz = Math.sin(a) * s * Math.random();
    g.pull = 0;
    g.attracted = false;
    g.delay = 0;
    g.age = 0;
    this.list.push(g);
  }
}
