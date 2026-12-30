import * as THREE from 'three';
import { hex, NeonBatch, neonMaterial, QuadMode, type QuadBatch, type RGB } from '../core/neon';
import {
  EVOLUTIONS, evolutionOf, MAX_LEVEL, WEAPONS,
  type DamageSource, type EvolutionDef, type WeaponId, type WeaponStats,
} from '../data/weapons';
import type { GameContext } from './context';
import type { Enemy } from './EnemyManager';

const MAX_BULLETS = 520;
const MAX_MISSILES = 160;
const HIT_MEMORY = 10;
const BEAM_LENGTH = 27;
const AIM_RANGE = 17;
const DIR_BINS = 32;
const MAX_NODES = 12;
/** スペクトラムノヴァの 6 色 */
const SPECTRUM: readonly RGB[] = [0xff3050, 0xff9a20, 0xf0f030, 0x30ff80, 0x30b0ff, 0xc050ff].map((c) => hex(c, 1.5));

export interface WeaponSlot {
  id: WeaponId;
  level: number;
  evolution: EvolutionDef | null;
  /** 次の発動までの残り秒 */
  cd: number;
  /** オービタル: 展開残り / レーザー: 照射残り */
  active: number;
  /** レーザーの多段ヒット用 */
  tick: number;
  angle: number;
}

export interface DamageStat {
  source: DamageSource;
  damage: number;
  kills: number;
  /** 装備していた秒数（DPS の分母） */
  time: number;
}

interface Bullet {
  x: number;
  z: number;
  vx: number;
  vz: number;
  angle: number;
  life: number;
  damage: number;
  radius: number;
  pierce: number;
  stream: boolean;
  /** 命中済みの敵 uid（同じ敵への多段ヒット防止） */
  hits: Int32Array;
  hitCount: number;
}

interface Missile {
  x: number;
  y: number;
  z: number;
  angle: number;
  speed: number;
  life: number;
  age: number;
  damage: number;
  radius: number;
  /** 着弾時に分裂する子弾数 */
  cluster: number;
  child: boolean;
  source: DamageSource;
  target: Enemy | null;
  targetUid: number;
  puff: number;
}

/** テンペスト: 落雷地点に残る雷球 */
interface Node {
  x: number;
  z: number;
  life: number;
  max: number;
  tick: number;
  damage: number;
}

/** グラビティ: 敵を吸い寄せたあと爆縮する穴 */
interface Well {
  x: number;
  z: number;
  life: number;
  max: number;
  tick: number;
  radius: number;
  damage: number;
}

interface Wave {
  source: DamageSource;
  x: number;
  z: number;
  r: number;
  max: number;
  speed: number;
  damage: number;
  id: number;
  delay: number;
}

const BULLET_CORE: RGB = hex(0xa8f6ff, 2.0);
const STREAM_CORE: RGB = hex(0xc8faff, 2.4);

export class WeaponSystem {
  readonly slots: WeaponSlot[] = [];
  readonly stats = new Map<DamageSource, DamageStat>();

  private readonly bullets: Bullet[] = [];
  private readonly freeBullets: Bullet[] = [];
  private readonly missiles: Missile[] = [];
  private readonly freeMissiles: Missile[] = [];
  private readonly waves: Wave[] = [];
  private readonly nodes: Node[] = [];
  private readonly wells: Well[] = [];
  private readonly holeBatch: NeonBatch;
  private readonly bulletBatch: NeonBatch;
  private readonly missileBatch: NeonBatch;
  private readonly bladeBatch: NeonBatch;
  private readonly bins = new Float32Array(DIR_BINS);
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler(0, 0, 0, 'YXZ');
  private serial = 1;
  private clock = 0;
  private streamPhase = 0;

  constructor(private readonly ctx: GameContext) {
    for (let i = 0; i < MAX_BULLETS; i++) {
      this.freeBullets.push({
        x: 0, z: 0, vx: 0, vz: 0, angle: 0, life: 0, damage: 0, radius: 0, pierce: 0,
        stream: false, hits: new Int32Array(HIT_MEMORY), hitCount: 0,
      });
    }
    for (let i = 0; i < MAX_MISSILES; i++) {
      this.freeMissiles.push({
        x: 0, y: 0, z: 0, angle: 0, speed: 0, life: 0, age: 0, damage: 0, radius: 0, cluster: 0,
        child: false, source: 'missile', target: null, targetUid: 0, puff: 0,
      });
    }
    const mat = neonMaterial({ fill: 1.8 });
    this.bulletBatch = new NeonBatch(new THREE.OctahedronGeometry(1, 0), mat, MAX_BULLETS);
    this.missileBatch = new NeonBatch(new THREE.ConeGeometry(0.6, 2, 5).rotateX(Math.PI / 2), mat, MAX_MISSILES);
    this.bladeBatch = new NeonBatch(new THREE.OctahedronGeometry(1, 0), neonMaterial({ fill: 1.5, edgeWidth: 2 }), 32);
    this.holeBatch = new NeonBatch(new THREE.IcosahedronGeometry(1, 3), neonMaterial({ fill: 0, edgeWidth: 0.01 }), 4);
    ctx.engine.scene.add(this.bulletBatch, this.missileBatch, this.bladeBatch, this.holeBatch);
  }

  reset(): void {
    this.slots.length = 0;
    this.stats.clear();
    this.freeBullets.push(...this.bullets);
    this.bullets.length = 0;
    this.freeMissiles.push(...this.missiles);
    this.missiles.length = 0;
    this.waves.length = 0;
    this.nodes.length = 0;
    this.wells.length = 0;
    this.clock = 0;
  }

  get(id: WeaponId): WeaponSlot | undefined {
    return this.slots.find((s) => s.id === id);
  }

  /** 新規取得またはレベルアップ */
  upgrade(id: WeaponId): void {
    const s = this.get(id);
    if (s) {
      s.level = Math.min(MAX_LEVEL, s.level + 1);
    } else {
      this.slots.push({ id, level: 1, evolution: null, cd: 0.25, active: 0, tick: 0, angle: 0 });
      this.stat(id);
    }
  }

  evolve(id: WeaponId): void {
    const s = this.get(id);
    const evo = evolutionOf(id);
    if (!s || !evo || s.evolution) return;
    s.evolution = evo;
    s.cd = 0.3;
    s.active = 0;
    this.stat(evo.id);
    const { state, save } = this.ctx;
    if (state.recording) {
      state.run.evolutions++;
      save.evolved.add(evo.id);
    }
  }

  canEvolve(id: WeaponId): boolean {
    const s = this.get(id);
    const evo = evolutionOf(id);
    return !!s && !!evo && !s.evolution && s.level >= MAX_LEVEL && this.ctx.player.passives[evo.requires] >= 1;
  }

  record(source: DamageSource, damage: number, killed: boolean): void {
    const s = this.stat(source);
    s.damage += damage;
    if (killed) s.kills++;
  }

  update(dt: number): void {
    this.clock += dt;
    const haste = this.ctx.player.hasteMul;
    for (const s of this.slots) {
      const st = s.evolution?.stats ?? WEAPONS[s.id].levels[s.level - 1]!;
      const source = s.evolution?.id ?? s.id;
      this.stat(source).time += dt;
      s.cd -= dt * haste;
      switch (s.id) {
        case 'pulse':
          if (s.evolution) this.fireStream(s, st);
          else this.firePulse(s, st);
          break;
        case 'orbital':
          this.updateOrbital(dt, s, st, source, haste);
          break;
        case 'lightning':
          this.castLightning(s, st, source);
          break;
        case 'shockwave':
          if (s.evolution) this.castWell(s, st);
          else this.castWave(s, st);
          break;
        case 'missile':
          this.launchMissiles(s, st, source);
          break;
        case 'laser':
          this.updateLaser(dt, s, st, source);
          break;
      }
    }
    this.updateBullets(dt);
    this.updateMissiles(dt);
    this.updateWaves(dt);
    this.updateNodes(dt);
    this.updateWells(dt);
  }

  // ───────────────────────── 1. パルスボルト ─────────────────────────

  private firePulse(s: WeaponSlot, st: WeaponStats): void {
    if (s.cd > 0) return;
    const { player, enemies, audio } = this.ctx;
    const t = enemies.nearest(player.x, player.z, AIM_RANGE);
    if (!t) {
      s.cd = 0.05;
      return;
    }
    s.cd = st.interval;
    const a = this.leadAngle(t, st.speed);
    for (let i = 0; i < st.count; i++) {
      this.spawnBullet(a + (i - (st.count - 1) / 2) * 0.13, st, false);
    }
    audio.shoot();
  }

  private fireStream(s: WeaponSlot, st: WeaponStats): void {
    const { player, enemies, audio } = this.ctx;
    // dt が粗いフレームでも発射数が落ちないよう取りこぼし分をまとめて撃つ
    let guard = 5;
    while (s.cd <= 0 && guard-- > 0) {
      const t = enemies.nearest(player.x, player.z, AIM_RANGE);
      if (!t) {
        s.cd = 0.05;
        return;
      }
      s.cd += st.interval;
      this.streamPhase += 0.55;
      const a = this.leadAngle(t, st.speed);
      const sweep = Math.sin(this.streamPhase) * 0.2;
      this.spawnBullet(a + sweep, st, true);
      this.spawnBullet(a - sweep, st, true);
      audio.shoot();
    }
    if (s.cd < 0) s.cd = 0;
  }

  private leadAngle(t: Enemy, speed: number): number {
    const { player } = this.ctx;
    const d = Math.hypot(t.x - player.x, t.z - player.z);
    const lead = t.boss ? 0 : (d / speed) * t.speed * 0.6;
    // 敵はほぼプレイヤーへ直進するので、少し手前を狙えば当たる
    const k = Math.max(0.3, 1 - lead / Math.max(d, 0.1));
    return Math.atan2((t.z - player.z) * k, (t.x - player.x) * k);
  }

  private spawnBullet(angle: number, st: WeaponStats, stream: boolean): void {
    const b = this.freeBullets.pop();
    if (!b) return;
    const { player } = this.ctx;
    b.angle = angle;
    b.vx = Math.cos(angle) * st.speed;
    b.vz = Math.sin(angle) * st.speed;
    b.x = player.x + Math.cos(angle) * 0.8;
    b.z = player.z + Math.sin(angle) * 0.8;
    b.life = st.duration;
    b.damage = st.damage;
    b.radius = st.radius;
    b.pierce = st.pierce;
    b.stream = stream;
    b.hitCount = 0;
    this.bullets.push(b);
  }

  private updateBullets(dt: number): void {
    const { enemies, particles } = this.ctx;
    for (let i = 0; i < this.bullets.length; ) {
      const b = this.bullets[i]!;
      b.life -= dt;
      let dead = b.life <= 0;
      // 高速弾のすり抜け防止に移動をサブステップへ分割
      const steps = Math.max(1, Math.ceil((Math.hypot(b.vx, b.vz) * dt) / 0.9));
      const h = dt / steps;
      for (let s = 0; s < steps && !dead; s++) {
        b.x += b.vx * h;
        b.z += b.vz * h;
        const n = enemies.collect(b.x, b.z, b.radius);
        for (let k = 0; k < n; k++) {
          const e = enemies.found[k]!;
          if (b.hits.subarray(0, b.hitCount).includes(e.uid)) continue;
          if (b.hitCount < HIT_MEMORY) b.hits[b.hitCount++] = e.uid;
          enemies.damage(e, b.damage, b.stream ? 'hyperstream' : 'pulse', b.vx * 0.12, b.vz * 0.12);
          particles.flash(b.x, 0.9, b.z, 1.8, 0.1, BULLET_CORE, 0.6);
          if (b.pierce-- <= 0) {
            dead = true;
            break;
          }
        }
      }
      if (dead) {
        this.bullets[i] = this.bullets[this.bullets.length - 1]!;
        this.bullets.pop();
        this.freeBullets.push(b);
      } else i++;
    }
  }

  // ───────────────────────── 2. オービタルブレード ─────────────────────────

  private updateOrbital(dt: number, s: WeaponSlot, st: WeaponStats, source: DamageSource, haste: number): void {
    const cyclone = s.evolution !== null;
    if (cyclone) {
      s.active = 1;
    } else if (s.active > 0) {
      s.active -= dt;
      if (s.active <= 0) s.cd = st.interval;
    } else if (s.cd <= 0) {
      s.active = st.duration;
      this.ctx.audio.missile();
    }
    if (s.active <= 0) return;
    s.angle += st.speed * (1 + (haste - 1) * 0.5) * dt;
    this.forEachBlade(s, st, (x, z, _a, size, cx, cz) => {
      const { enemies } = this.ctx;
      const n = enemies.collect(x, z, size);
      for (let k = 0; k < n; k++) {
        const e = enemies.found[k]!;
        if (e.bladeUntil > this.clock) continue;
        e.bladeUntil = this.clock + (cyclone ? 0.2 : 0.32);
        enemies.damage(e, st.damage, source, cx * 7, cz * 7);
      }
    });
  }

  /** 刃の位置を列挙する。cx,cz は中心から外向きの単位ベクトル */
  private forEachBlade(
    s: WeaponSlot, st: WeaponStats,
    fn: (x: number, z: number, angle: number, size: number, cx: number, cz: number, dir: number) => void,
  ): void {
    const { player } = this.ctx;
    const grow = s.evolution ? 1 : Math.min(1, s.active * 5, (st.duration - s.active) * 4 + 0.05);
    const layers = s.evolution ? 2 : 1;
    for (let l = 0; l < layers; l++) {
      const dir = l === 0 ? 1 : -1;
      const count = l === 0 ? st.count : 4;
      const r = (l === 0 ? st.radius : st.radius * 0.52) * (0.4 + 0.6 * grow);
      const size = (s.evolution ? 1.15 : 0.75) * grow;
      for (let i = 0; i < count; i++) {
        const a = s.angle * dir * (l === 0 ? 1 : 1.25) + (i / count) * Math.PI * 2;
        const cx = Math.cos(a);
        const cz = Math.sin(a);
        fn(player.x + cx * r, player.z + cz * r, a, size, cx, cz, dir);
      }
    }
  }

  // ───────────────────────── 3. チェーンライトニング ─────────────────────────

  private castLightning(s: WeaponSlot, st: WeaponStats, source: DamageSource): void {
    if (s.cd > 0) return;
    const { player, enemies, particles, audio, engine } = this.ctx;
    const color = s.evolution?.glow ?? WEAPONS.lightning.glow;
    s.cd = st.interval;
    let any = false;
    for (let i = 0; i < st.count; i++) {
      let cur = enemies.randomIn(player.x, player.z, 13.5);
      if (!cur) break;
      any = true;
      const id = this.serial++;
      particles.bolt(cur.x + 2.5, 17, cur.z - 4, cur.x, cur.radius, cur.z, color, 0.24);
      particles.flash(cur.x, 0.2, cur.z, 6, 0.24, color, 0.9);
      particles.ring(cur.x, cur.z, 0.3, 2.4, 0.3, color, 0.5);
      particles.star(cur.x, 0.9, cur.z, 5, 0.24, color, 0.8);
      engine.ripple(cur.x, cur.z, 0.35, 12);
      if (s.evolution) {
        if (this.nodes.length >= MAX_NODES) this.nodes.shift();
        this.nodes.push({ x: cur.x, z: cur.z, life: st.duration, max: st.duration, tick: 0.2, damage: st.speed });
      }
      for (let c = 0; c <= st.pierce && cur; c++) {
        const { x, z } = cur;
        cur.zapId = id;
        // 連鎖するごとに 10% 減衰
        enemies.damage(cur, st.damage * Math.pow(0.9, c), source);
        const n = enemies.collect(x, z, st.radius);
        let next: Enemy | null = null;
        let bd = Infinity;
        for (let k = 0; k < n; k++) {
          const e = enemies.found[k]!;
          if (!e.alive || e.zapId === id) continue;
          const d = (e.x - x) ** 2 + (e.z - z) ** 2;
          if (d < bd) {
            bd = d;
            next = e;
          }
        }
        if (next && c < st.pierce) {
          particles.bolt(x, 0.9, z, next.x, 0.9, next.z, color, 0.22);
          particles.flash(next.x, 0.7, next.z, 2.6, 0.18, color, 0.7);
        }
        cur = next;
      }
    }
    if (any) audio.zap();
    else s.cd = 0.1;
  }

  /** 雷球どうしを結ぶ放電線と、周囲への放電 */
  private updateNodes(dt: number): void {
    const { enemies, particles, audio } = this.ctx;
    const color = EVOLUTIONS.tempest.glow;
    for (let i = this.nodes.length - 1; i >= 0; i--) {
      const n = this.nodes[i]!;
      n.life -= dt;
      if (n.life <= 0) {
        this.nodes.splice(i, 1);
        continue;
      }
      n.tick -= dt * this.ctx.player.hasteMul;
      if (n.tick > 0) continue;
      n.tick = 0.42;
      const hits = Math.min(4, enemies.collect(n.x, n.z, 3.6));
      for (let k = 0; k < hits; k++) {
        const e = enemies.found[k]!;
        particles.bolt(n.x, 1.3, n.z, e.x, e.radius, e.z, color, 0.14);
        enemies.damage(e, n.damage, 'tempest');
      }
      const next = this.nodes[i - 1];
      if (next && Math.hypot(next.x - n.x, next.z - n.z) < 11) {
        particles.bolt(n.x, 1.3, n.z, next.x, 1.3, next.z, color, 0.2);
        // 線分の上を 3 点で近似して当てる
        for (const t of [0.25, 0.5, 0.75]) {
          const c = enemies.collect(n.x + (next.x - n.x) * t, n.z + (next.z - n.z) * t, 1.1);
          for (let k = 0; k < c; k++) enemies.damage(enemies.found[k]!, n.damage * 0.8, 'tempest');
        }
      }
      if (hits > 0) audio.zap();
    }
  }

  // ───────────────────────── 4. ショックウェーブ ─────────────────────────

  private castWave(s: WeaponSlot, st: WeaponStats): void {
    if (s.cd > 0) return;
    const { player, audio, engine } = this.ctx;
    s.cd = st.interval;
    for (let i = 0; i < st.count; i++) {
      this.waves.push({
        source: 'shockwave', x: player.x, z: player.z, r: 0.5, max: st.radius, speed: st.speed,
        damage: st.damage, id: this.serial++, delay: i * 0.3,
      });
    }
    engine.floorPulse(0.22);
    engine.ripple(player.x, player.z, 0.9, st.speed);
    audio.wave();
  }

  private castWell(s: WeaponSlot, st: WeaponStats): void {
    if (s.cd > 0) return;
    const { player, enemies, audio, particles } = this.ctx;
    const a = this.densestAngle();
    if (a === null) {
      s.cd = 0.15;
      return;
    }
    s.cd = st.interval;
    const t = enemies.nearest(player.x + Math.cos(a) * 7, player.z + Math.sin(a) * 7, 6);
    const x = t?.x ?? player.x + Math.cos(a) * 6.5;
    const z = t?.z ?? player.z + Math.sin(a) * 6.5;
    this.wells.push({ x, z, life: st.duration, max: st.duration, tick: 0.1, radius: st.radius, damage: st.damage });
    particles.ring(x, z, st.radius, 0.5, st.duration * 0.7, EVOLUTIONS.gravity.glow, 1);
    audio.implode(false);
  }

  private updateWells(dt: number): void {
    const { enemies, particles, engine, audio } = this.ctx;
    const color = EVOLUTIONS.gravity.glow;
    for (let i = this.wells.length - 1; i >= 0; i--) {
      const w = this.wells[i]!;
      w.life -= dt;
      w.tick -= dt;
      const bite = w.tick <= 0;
      if (bite) w.tick += 0.2;
      const n = enemies.collect(w.x, w.z, w.radius);
      for (let k = 0; k < n; k++) {
        const e = enemies.found[k]!;
        const dx = w.x - e.x;
        const dz = w.z - e.z;
        const d = Math.hypot(dx, dz) || 1;
        // 中心に近づいたら弱め、行き過ぎて振動するのを防ぐ
        const pull = 74 * Math.min(1, d / 1.6) * (1 - e.resist * 0.75) * dt;
        e.kx += (dx / d) * pull;
        e.kz += (dz / d) * pull;
        if (bite) enemies.damage(e, w.damage * 0.12, 'gravity');
      }
      if (w.life > 0) continue;
      this.wells.splice(i, 1);
      this.waves.push({
        source: 'gravity', x: w.x, z: w.z, r: 0.3, max: w.radius * 1.15, speed: 26, damage: w.damage, id: this.serial++, delay: 0,
      });
      particles.flash(w.x, 0.8, w.z, w.radius * 2.4, 0.35, color, 0.9);
      particles.star(w.x, 1.4, w.z, w.radius * 3, 0.4, color, 0.9);
      particles.burst(w.x, 1, w.z, color, 34, 17, 0.18);
      engine.ripple(w.x, w.z, 2.2, 24);
      engine.shockAt(w.x, w.z, 0.022);
      engine.addShake(0.3);
      audio.implode(true);
    }
  }

  private updateWaves(dt: number): void {
    const { player, enemies, engine } = this.ctx;
    for (let i = this.waves.length - 1; i >= 0; i--) {
      const w = this.waves[i]!;
      if (w.delay > 0) {
        w.delay -= dt;
        if (w.delay <= 0) engine.ripple(player.x, player.z, 0.7, w.speed);
        w.x = player.x;
        w.z = player.z;
        continue;
      }
      w.r += w.speed * dt;
      const n = enemies.collect(w.x, w.z, w.r);
      for (let k = 0; k < n; k++) {
        const e = enemies.found[k]!;
        // 波 ID は単調増加なので、後発の波に当たった敵へ先発が二重に当たることはない
        if (e.waveId >= w.id) continue;
        e.waveId = w.id;
        const dx = e.x - w.x;
        const dz = e.z - w.z;
        const d = Math.hypot(dx, dz) || 1;
        const kb = 11 + w.max;
        enemies.damage(e, w.damage, w.source, (dx / d) * kb, (dz / d) * kb);
      }
      if (w.r >= w.max) this.waves.splice(i, 1);
    }
  }

  // ───────────────────────── 5. ホーミングミサイル ─────────────────────────

  private launchMissiles(s: WeaponSlot, st: WeaponStats, source: DamageSource): void {
    if (s.cd > 0) return;
    const { player, enemies, audio } = this.ctx;
    if (!enemies.nearest(player.x, player.z, 18)) {
      s.cd = 0.1;
      return;
    }
    s.cd = st.interval;
    const o = Math.random() * Math.PI * 2;
    for (let i = 0; i < st.count; i++) {
      const m = this.freeMissiles.pop();
      if (!m) break;
      m.x = player.x;
      m.y = 1.1;
      m.z = player.z;
      m.angle = o + (i / st.count) * Math.PI * 2;
      m.speed = st.speed * 0.45;
      m.life = st.duration;
      m.age = 0;
      m.damage = st.damage;
      m.radius = st.radius;
      m.cluster = source === 'novabarrage' ? st.pierce : 0;
      m.child = false;
      m.source = source;
      m.puff = 0;
      this.retarget(m);
      this.missiles.push(m);
    }
    audio.missile();
  }

  private retarget(m: Missile): void {
    const { enemies, player } = this.ctx;
    const boss = enemies.leadBoss();
    // ボスがいるときは半数をボスへ集中させる
    const near = boss && Math.hypot(boss.x - player.x, boss.z - player.z) < 24;
    m.target = near && Math.random() < 0.5 ? boss : enemies.randomIn(player.x, player.z, 16) ?? enemies.nearest(m.x, m.z, 40);
    m.targetUid = m.target?.uid ?? 0;
  }

  private updateMissiles(dt: number): void {
    const { enemies, particles } = this.ctx;
    for (let i = 0; i < this.missiles.length; ) {
      const m = this.missiles[i]!;
      m.age += dt;
      m.life -= dt;
      let boom = m.life <= 0;
      if (m.child) {
        m.y = 0.6 + Math.sin(Math.min(1, m.age / 0.42) * Math.PI) * 1.8;
      } else {
        if (!enemies.isLive(m.target, m.targetUid)) this.retarget(m);
        const t = m.target;
        m.speed += (WEAPONS.missile.levels[2]!.speed * 1.25 - m.speed) * (1 - Math.exp(-4 * dt));
        if (t) {
          let d = Math.atan2(t.z - m.z, t.x - m.x) - m.angle;
          d = Math.atan2(Math.sin(d), Math.cos(d));
          // 発射直後は緩く曲がり、時間とともに旋回性能を上げて確実に当てる
          const turn = (2.5 + m.age * 9) * dt;
          m.angle += Math.max(-turn, Math.min(turn, d));
        }
        if (m.age > 0.12 && enemies.collect(m.x, m.z, 0.35) > 0) boom = true;
      }
      m.x += Math.cos(m.angle) * m.speed * dt;
      m.z += Math.sin(m.angle) * m.speed * dt;
      m.puff -= dt;
      if (m.puff <= 0) {
        m.puff = 0.028;
        const c = m.cluster || m.child ? EVOLUTIONS.novabarrage.glow : WEAPONS.missile.glow;
        particles.flash(m.x - Math.cos(m.angle) * 0.5, m.y, m.z - Math.sin(m.angle) * 0.5, 1.1, 0.26, c, 0.5);
      }
      if (!boom) {
        i++;
        continue;
      }
      this.missiles[i] = this.missiles[this.missiles.length - 1]!;
      this.missiles.pop();
      this.freeMissiles.push(m);
      this.explode(m);
    }
  }

  private explode(m: Missile): void {
    const { enemies, particles, audio, engine } = this.ctx;
    const { x, z, radius, damage, source, cluster, child } = m;
    const c = source === 'novabarrage' ? EVOLUTIONS.novabarrage.glow : WEAPONS.missile.glow;
    const n = enemies.collect(x, z, radius);
    for (let k = 0; k < n; k++) {
      const e = enemies.found[k]!;
      const dx = e.x - x;
      const dz = e.z - z;
      const d = Math.hypot(dx, dz) || 1;
      enemies.damage(e, damage, source, (dx / d) * 9, (dz / d) * 9);
    }
    particles.ring(x, z, 0.4, radius, 0.32, c, 0.8);
    particles.flash(x, 0.6, z, radius * 2.4, 0.22, c, 0.55);
    particles.burst(x, 0.6, z, c, child ? 4 : 9, 9, 0.15);
    if (!child) engine.ripple(x, z, 0.5, 13);
    engine.addShake(child ? 0.02 : 0.07);
    audio.explode(child ? 0.6 : 1);
    const o = Math.random() * Math.PI * 2;
    for (let i = 0; i < cluster; i++) {
      const s = this.freeMissiles.pop();
      if (!s) return;
      s.x = x;
      s.y = 0.6;
      s.z = z;
      s.angle = o + (i / cluster) * Math.PI * 2;
      s.speed = 7 + Math.random() * 3;
      s.life = 0.42;
      s.age = 0;
      s.damage = damage * 0.5;
      s.radius = radius * 0.62;
      s.cluster = 0;
      s.child = true;
      s.source = source;
      s.target = null;
      s.puff = 0;
      this.missiles.push(s);
    }
  }

  // ───────────────────────── 6. プリズムレーザー ─────────────────────────

  private updateLaser(dt: number, s: WeaponSlot, st: WeaponStats, source: DamageSource): void {
    const { player, enemies, audio, engine } = this.ctx;
    if (s.active <= 0) {
      if (s.cd > 0) return;
      const a = this.densestAngle();
      if (a === null) {
        s.cd = 0.15;
        return;
      }
      s.angle = a;
      s.active = st.duration;
      s.tick = 0;
      audio.laser(st.duration);
      engine.addShake(0.12);
    }
    s.active -= dt;
    if (s.active <= 0) {
      s.cd = st.interval;
      return;
    }
    // 照射中もゆっくり密集方向へ首を振る
    const want = s.evolution ? null : this.densestAngle();
    if (s.evolution) {
      s.angle += st.speed * dt;
    } else if (want !== null) {
      const d = Math.atan2(Math.sin(want - s.angle), Math.cos(want - s.angle));
      s.angle += Math.max(-0.9 * dt, Math.min(0.9 * dt, d));
    }
    s.tick -= dt;
    while (s.tick <= 0) {
      s.tick += 0.1;
      const gap = (Math.PI * 2) / st.count;
      for (const e of enemies.active) {
        if (!e.alive) continue;
        const dx = e.x - player.x;
        const dz = e.z - player.z;
        const d = Math.hypot(dx, dz);
        if (d > BEAM_LENGTH + e.radius) continue;
        // 等間隔に並ぶビームのうち、最も近い 1 本との角度差だけを見れば足りる
        const rel = Math.atan2(dz, dx) - s.angle;
        const off = rel - Math.round(rel / gap) * gap;
        if (Math.cos(off) < 0 || d * Math.abs(Math.sin(off)) > st.radius / 2 + e.radius) continue;
        const n = d || 1;
        enemies.damage(e, st.damage, source, (dx / n) * 2.2, (dz / n) * 2.2);
      }
    }
  }

  /** 方位ごとに敵の重みを積み、最も密な方向を返す */
  private densestAngle(): number | null {
    const { player, enemies } = this.ctx;
    const bins = this.bins.fill(0);
    let any = false;
    for (const e of enemies.active) {
      if (!e.alive) continue;
      const dx = e.x - player.x;
      const dz = e.z - player.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 18 * 18) continue;
      any = true;
      const f = ((Math.atan2(dz, dx) / (Math.PI * 2) + 1) % 1) * DIR_BINS;
      const b = f | 0;
      const w = e.boss ? 14 : e.type === 'tank' ? 3 : 1;
      bins[b]! += w;
      bins[(b + 1) % DIR_BINS]! += w * 0.5;
      bins[(b + DIR_BINS - 1) % DIR_BINS]! += w * 0.5;
    }
    if (!any) return null;
    let best = 0;
    for (let i = 1; i < DIR_BINS; i++) if (bins[i]! > bins[best]!) best = i;
    return ((best + 0.5) / DIR_BINS) * Math.PI * 2;
  }

  // ───────────────────────── 描画 ─────────────────────────

  render(quads: QuadBatch): void {
    this.renderFields(quads);
    const { player } = this.ctx;
    const pulse = WEAPONS.pulse.glow;
    const hyper = EVOLUTIONS.hyperstream.glow;
    this.bulletBatch.begin();
    for (const b of this.bullets) {
      this.q.setFromEuler(this.e.set(0, Math.PI / 2 - b.angle, 0));
      const len = b.stream ? 1.5 : 0.75;
      const w = b.stream ? 0.13 : 0.17;
      this.bulletBatch.push(b.x, 0.95, b.z, this.q, w, w, len, b.stream ? STREAM_CORE : BULLET_CORE);
      quads.push(QuadMode.Glow, b.x, 0.9, b.z, Math.PI / 2 - b.angle, b.stream ? 1.2 : 1.5, len * 4, b.stream ? hyper : pulse, b.stream ? 0.22 : 0.4);
    }
    this.bulletBatch.end();

    this.missileBatch.begin();
    for (const m of this.missiles) {
      const c = m.source === 'novabarrage' ? EVOLUTIONS.novabarrage.glow : WEAPONS.missile.glow;
      this.q.setFromEuler(this.e.set(0, Math.PI / 2 - m.angle, m.age * 8));
      const s = m.child ? 0.22 : 0.4;
      this.missileBatch.push(m.x, m.y, m.z, this.q, s, s, s, c, 1.2);
      quads.glow(m.x, m.y, m.z, m.child ? 1.6 : 2.4, c, 0.45);
    }
    this.missileBatch.end();

    this.bladeBatch.begin();
    for (const s of this.slots) {
      const st = s.evolution?.stats ?? WEAPONS[s.id].levels[s.level - 1]!;
      if (s.id === 'orbital' && s.active > 0) {
        const c = s.evolution?.glow ?? WEAPONS.orbital.glow;
        this.forEachBlade(s, st, (x, z, a, size, _cx, _cz, dir) => {
          // 刃を接線からやや外側へ倒し、鎌のような向きにする
          this.q.setFromEuler(this.e.set(0, -a - dir * 0.5, 0));
          this.bladeBatch.push(x, 0.95, z, this.q, size * 0.3, size * 0.14, size * 1.35, c, 1.15);
          quads.glow(x, 0.8, z, size * 3, c, s.evolution ? 0.16 : 0.3);
          for (let k = 1; k <= 5; k++) {
            const back = a - dir * k * 0.13;
            const r = Math.hypot(x - player.x, z - player.z);
            quads.glow(player.x + Math.cos(back) * r, 0.7, player.z + Math.sin(back) * r, size * (2.6 - k * 0.3), c, (s.evolution ? 0.09 : 0.2) * (1 - k / 6));
          }
        });
        if (s.evolution) {
          quads.push(QuadMode.Ring, player.x, 0.1, player.z, 0, st.radius * 2 + 2.4, st.radius * 2 + 2.4, c, 0.3, 0.5);
        }
      } else if (s.id === 'laser' && s.active > 0) {
        const evolved = s.evolution !== null;
        const env = Math.min(1, s.active * 7, (st.duration - s.active) * 12);
        const w = st.radius * 1.75 * env;
        let c = WEAPONS.laser.glow;
        for (let i = 0; i < st.count; i++) {
          const a = s.angle + (i / st.count) * Math.PI * 2;
          if (evolved) c = SPECTRUM[i % SPECTRUM.length]!;
          const x = player.x + Math.cos(a) * (BEAM_LENGTH / 2 + 0.4);
          const z = player.z + Math.sin(a) * (BEAM_LENGTH / 2 + 0.4);
          quads.push(QuadMode.Beam, x, 1.0, z, Math.PI / 2 - a, w, BEAM_LENGTH, c, env * (evolved ? 0.5 : 0.62));
          if (evolved) continue;
          // プリズムらしく両縁に色のずれを足す
          const ox = -Math.sin(a) * w * 0.22;
          const oz = Math.cos(a) * w * 0.22;
          quads.push(QuadMode.Beam, x + ox, 0.95, z + oz, Math.PI / 2 - a, w * 0.7, BEAM_LENGTH, [1.4, 0.1, 0.6], env * 0.22);
          quads.push(QuadMode.Beam, x - ox, 0.95, z - oz, Math.PI / 2 - a, w * 0.7, BEAM_LENGTH, [0.1, 0.6, 1.6], env * 0.22);
        }
        quads.glow(player.x, 1.05, player.z, st.radius * 2.6 * env, c, 0.4);
      }
    }
    this.bladeBatch.end();

    for (const w of this.waves) {
      if (w.delay > 0) continue;
      const k = w.r / w.max;
      quads.push(QuadMode.Ring, w.x, 0.3, w.z, 0, w.r * 2, w.r * 2, w.source === 'gravity' ? EVOLUTIONS.gravity.glow : WEAPONS.shockwave.glow, 1.1 * (1 - k * k * 0.8), 1.0);
    }
  }

  private renderFields(quads: QuadBatch): void {
    const { engine } = this.ctx;
    const t = this.clock;
    const storm = EVOLUTIONS.tempest.glow;
    for (const n of this.nodes) {
      const k = Math.min(1, n.life * 3, (n.max - n.life) * 6);
      quads.glow(n.x, 1.2, n.z, 3.4 * k, storm, 0.5);
      quads.push(QuadMode.Star, n.x, 1.3, n.z, t * 3 + n.x, 5 * k, 5 * k, storm, 0.55 + Math.random() * 0.3);
      quads.push(QuadMode.Ring, n.x, 0.12, n.z, 0, 7.2 * k, 7.2 * k, storm, 0.28, 0.35);
    }
    const c = EVOLUTIONS.gravity.glow;
    this.holeBatch.begin();
    for (const w of this.wells) {
      const k = Math.min(1, w.life * 5, (w.max - w.life) * 5);
      const r = (0.9 + (1 - w.life / w.max) * 0.7) * k;
      this.q.setFromEuler(this.e.set(0, 0, 0));
      this.holeBatch.push(w.x, 1.1, w.z, this.q, r, r, r, [0, 0, 0]);
      // 降着円盤: 潰れながら回る複数のリング
      for (let i = 0; i < 4; i++) {
        const f = 1 - ((t * 0.9 + i / 4) % 1);
        const d = (1.5 + f * w.radius * 1.5) * k;
        quads.push(QuadMode.Ring, w.x, 0.35 + i * 0.05, w.z, 0, d * 1.35, d * 1.35, c, (1 - f) * 0.8 + 0.1, 0.45);
      }
      quads.push(QuadMode.Ring, w.x, 1.1, w.z, 0, r * 2.7, r * 2.7, [2.2, 1.5, 2.4], 1, 0.3);
      quads.glow(w.x, 0.2, w.z, w.radius * 2, c, 0.35 * k);
      engine.well(w.x, w.z, 3.4, 2.4 * k);
    }
    this.holeBatch.end();
  }

  private stat(source: DamageSource): DamageStat {
    let s = this.stats.get(source);
    if (!s) {
      s = { source, damage: 0, kills: 0, time: 0 };
      this.stats.set(source, s);
    }
    return s;
  }
}
