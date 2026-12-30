import * as THREE from 'three';
import { hex, NeonBatch, neonMaterial, type QuadBatch, type RGB } from '../core/neon';
import { SpatialHash } from '../core/SpatialHash';
import {
  BOSSES, damageScale, ENEMIES, EVENTS, hpScale, RUN_LENGTH, segmentAt,
  type BossRank, type EnemyType, type MobType, type WaveEvent,
} from '../data/waves';
import type { DamageSource } from '../data/weapons';
import { Boss } from './Boss';
import type { GameContext } from './context';

const MAX_ENEMIES = 560;
const MAX_BULLETS = 480;
const BULLET_COLOR: RGB = hex(0xff2038, 2.0);
const BOSS_WARNING = 2.6;

export class Enemy {
  uid = 0;
  type: EnemyType = 'chaser';
  alive = false;
  x = 0;
  z = 0;
  /** ノックバック速度（移動とは別に減衰） */
  kx = 0;
  kz = 0;
  hp = 1;
  maxHp = 1;
  speed = 1;
  radius = 0.5;
  damage = 1;
  xp = 1;
  resist = 0;
  color: RGB = [1, 1, 1];
  flash = 0;
  flashAt = 0;
  age = 0;
  seed = 0;
  heading = 0;
  shootCd = 0;
  /** 武器ごとの多段ヒット制御 */
  bladeUntil = 0;
  waveId = 0;
  zapId = 0;
  boss: Boss | null = null;

  constructor(readonly slot: number) {}
}

interface EnemyBullet {
  x: number;
  z: number;
  vx: number;
  vz: number;
  life: number;
  damage: number;
}

export class EnemyManager {
  readonly active: Enemy[] = [];
  readonly bosses: Enemy[] = [];
  /** collect() の結果 */
  readonly found: Enemy[] = [];
  readonly bullets: EnemyBullet[] = [];
  private readonly pool: Enemy[] = [];
  private readonly free: Enemy[] = [];
  private readonly freeBullets: EnemyBullet[] = [];
  private readonly hash = new SpatialHash(2.5, MAX_ENEMIES);
  private readonly batches: Record<MobType, NeonBatch>;
  private readonly bulletBatch: NeonBatch;
  private readonly bossVisuals: Boss[] = [];
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private uid = 1;
  private spawnBudget = 0;
  private eventIndex = 0;
  private nextEndless = 0;
  private endlessCount = 0;
  private readonly incoming: { rank: BossRank; timer: number }[] = [];
  /** 勝利演出中は新規出現を止める */
  spawning = true;

  constructor(private readonly ctx: GameContext) {
    for (let i = 0; i < MAX_ENEMIES; i++) {
      const e = new Enemy(i);
      this.pool.push(e);
      this.free.push(e);
    }
    for (let i = 0; i < MAX_BULLETS; i++) {
      this.freeBullets.push({ x: 0, z: 0, vx: 0, vz: 0, life: 0, damage: 0 });
    }
    const mat = neonMaterial({ fill: 0.75 });
    this.batches = {
      chaser: new NeonBatch(new THREE.TetrahedronGeometry(1.25, 0), mat, MAX_ENEMIES),
      swarm: new NeonBatch(new THREE.OctahedronGeometry(1.2, 0), mat, MAX_ENEMIES),
      tank: new NeonBatch(new THREE.DodecahedronGeometry(1.08, 0), mat, 160),
      shooter: new NeonBatch(new THREE.TorusGeometry(0.85, 0.34, 4, 8), mat, 160),
    };
    this.bulletBatch = new NeonBatch(new THREE.IcosahedronGeometry(1, 0), neonMaterial({ fill: 2.2 }), MAX_BULLETS);
    ctx.engine.scene.add(...Object.values(this.batches), this.bulletBatch);
    for (let i = 0; i < 4; i++) this.bossVisuals.push(new Boss(ctx));
  }

  reset(): void {
    for (const e of this.active) this.release(e);
    this.active.length = 0;
    this.bosses.length = 0;
    this.clearBullets();
    this.incoming.length = 0;
    this.hash.clear();
    this.spawnBudget = 5;
    this.eventIndex = 0;
    this.nextEndless = 0;
    this.endlessCount = 0;
    this.spawning = true;
  }

  clearBullets(): void {
    this.freeBullets.push(...this.bullets);
    this.bullets.length = 0;
  }

  /** 円と重なる敵を found に集めて件数を返す。入れ子で呼ぶと found は上書きされる */
  collect(x: number, z: number, radius: number): number {
    let n = 0;
    const c = this.hash.query(x, z, radius + 1.3);
    for (let i = 0; i < c; i++) {
      const e = this.pool[this.hash.result[i]!]!;
      if (!e.alive || e.boss) continue;
      const dx = e.x - x;
      const dz = e.z - z;
      const r = radius + e.radius;
      if (dx * dx + dz * dz <= r * r) this.found[n++] = e;
    }
    // ボスは半径が大きいのでハッシュに入れず総当たり（最大 4 体）
    for (const e of this.bosses) {
      const r = radius + e.radius;
      if (e.alive && (e.x - x) ** 2 + (e.z - z) ** 2 <= r * r) this.found[n++] = e;
    }
    return n;
  }

  nearest(x: number, z: number, range: number): Enemy | null {
    let best: Enemy | null = null;
    let bd = range * range;
    for (const e of this.active) {
      if (!e.alive || e.age < 0.15) continue;
      const d = (e.x - x) ** 2 + (e.z - z) ** 2;
      if (d < bd) {
        bd = d;
        best = e;
      }
    }
    return best;
  }

  /** 範囲内から一様に 1 体選ぶ（リザーバサンプリング） */
  randomIn(x: number, z: number, range: number): Enemy | null {
    let pick: Enemy | null = null;
    let seen = 0;
    for (const e of this.active) {
      if (!e.alive || (e.x - x) ** 2 + (e.z - z) ** 2 > range * range) continue;
      if (Math.random() * ++seen < 1) pick = e;
    }
    return pick;
  }

  isLive(e: Enemy | null, uid: number): e is Enemy {
    return e !== null && e.alive && e.uid === uid;
  }

  /** 全ダメージの唯一の入口。倍率・クリティカル・統計・演出をここで処理する */
  damage(e: Enemy, base: number, source: DamageSource, kx = 0, kz = 0): void {
    if (!e.alive) return;
    const { player, weapons, hud, audio } = this.ctx;
    const crit = Math.random() < player.critChance;
    const amount = base * player.damageMul * (crit ? 2 : 1) * (0.92 + Math.random() * 0.16);
    const dealt = Math.min(amount, e.hp);
    e.hp -= amount;
    // 連射武器で白く塗り潰されないよう、フラッシュは一定間隔でしか再点灯させない
    if (e.age >= e.flashAt) {
      e.flash = 1;
      e.flashAt = e.age + 0.18;
    }
    const k = 1 - e.resist;
    e.kx += kx * k;
    e.kz += kz * k;
    weapons.record(source, dealt, e.hp <= 0);
    hud.damage(e.x, e.radius * 1.4 + 0.8, e.z, amount, crit);
    if (e.hp <= 0) this.kill(e, kx, kz);
    else audio.hit(crit);
  }

  fire(x: number, z: number, angle: number, speed: number, damage: number): void {
    const b = this.freeBullets.pop();
    if (!b) return;
    b.x = x;
    b.z = z;
    b.vx = Math.cos(angle) * speed;
    b.vz = Math.sin(angle) * speed;
    b.life = 6;
    b.damage = damage;
    this.bullets.push(b);
  }

  spawnMob(type: MobType, x: number, z: number): Enemy | null {
    // ボス用の枠を必ず残しておく（雑魚で埋まってボスが出ない事故を防ぐ）
    if (this.free.length <= 8) return null;
    const e = this.free.pop()!;
    const d = ENEMIES[type];
    const t = this.ctx.state.time;
    this.init(e, type, x, z);
    e.hp = e.maxHp = d.hp * hpScale(t);
    e.speed = d.speed * (0.9 + Math.random() * 0.2) * (1 + Math.min(0.3, t * 0.0006));
    e.radius = d.radius;
    e.damage = d.damage * damageScale(t);
    e.xp = d.xp;
    e.resist = d.resist;
    e.color = d.color;
    e.shootCd = 1.2 + Math.random() * 1.6;
    return e;
  }

  /** ボスが取り巻きを呼ぶとき用 */
  ring(type: MobType, count: number, x: number, z: number, radius: number): void {
    const o = Math.random() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const a = o + (i / count) * Math.PI * 2;
      this.spawnMob(type, x + Math.cos(a) * radius, z + Math.sin(a) * radius);
    }
  }

  update(dt: number): void {
    this.compact();
    this.move(dt);
    if (this.spawning) this.runWaves(dt);
    this.hash.clear();
    for (const e of this.active) if (e.alive && !e.boss) this.hash.insert(e.slot, e.x, e.z);
    this.contacts();
    this.updateBullets(dt);
  }

  render(dt: number, quads: QuadBatch): void {
    for (const b of Object.values(this.batches)) b.begin();
    for (const e of this.active) {
      if (!e.alive) continue;
      if (e.boss) {
        e.boss.render(dt, e, quads);
        continue;
      }
      const grow = Math.min(1, e.age * 3.2);
      const s = e.radius * grow * (1 + e.flash * 0.16);
      const t = e.age + e.seed;
      let y = e.radius + 0.25;
      switch (e.type) {
        case 'chaser':
          this.e.set(t * 1.6, -e.heading, t * 1.1);
          break;
        case 'swarm':
          y += Math.sin(t * 7) * 0.16;
          this.e.set(0, t * 5, 0.25);
          break;
        case 'tank':
          this.e.set(t * 0.5, -e.heading, t * 0.35);
          break;
        default:
          this.e.set(Math.PI / 2 + Math.sin(t * 1.4) * 0.35, 0, t * 1.8);
          break;
      }
      this.q.setFromEuler(this.e);
      // シューターは発射直前に明るく膨らんで予告する
      const charge = e.type === 'shooter' && e.shootCd < 0.45 ? 1 - e.shootCd / 0.45 : 0;
      const sz = s * (1 + charge * 0.25);
      this.batches[e.type as MobType].push(e.x, y, e.z, this.q, sz, sz, sz, e.color, 1 + charge * 1.4, e.flash);
      quads.glow(e.x, 0.05, e.z, e.radius * 4 * grow, e.color, 0.09 + charge * 0.3);
    }
    for (const b of Object.values(this.batches)) b.end();

    this.bulletBatch.begin();
    for (const b of this.bullets) {
      const s = 0.27 * Math.min(1, b.life * 4);
      this.q.setFromEuler(this.e.set(b.life * 6, b.life * 4, 0));
      this.bulletBatch.push(b.x, 0.8, b.z, this.q, s, s, s, BULLET_COLOR, 1.3, 0.25);
      quads.glow(b.x, 0.8, b.z, 1.5, BULLET_COLOR, 0.3);
    }
    this.bulletBatch.end();
  }

  /** HUD に出すべき最上位ボス */
  leadBoss(): Enemy | null {
    let best: Enemy | null = null;
    for (const e of this.bosses) {
      if (e.alive && (!best || e.maxHp > best.maxHp)) best = e;
    }
    return best;
  }

  // ───────────────────────── 内部処理 ─────────────────────────

  private init(e: Enemy, type: EnemyType, x: number, z: number): void {
    e.uid = this.uid++;
    e.type = type;
    e.alive = true;
    e.x = x;
    e.z = z;
    e.kx = e.kz = 0;
    e.flash = 0;
    e.flashAt = 0;
    e.age = 0;
    e.seed = Math.random() * 100;
    e.heading = 0;
    e.bladeUntil = 0;
    e.waveId = 0;
    e.zapId = 0;
    e.boss = null;
    this.active.push(e);
  }

  private release(e: Enemy): void {
    e.alive = false;
    if (e.boss) {
      e.boss.hide();
      e.boss = null;
    }
    this.free.push(e);
  }

  private compact(): void {
    const a = this.active;
    for (let i = 0; i < a.length; ) {
      const e = a[i]!;
      if (e.alive) {
        i++;
        continue;
      }
      a[i] = a[a.length - 1]!;
      a.pop();
      this.release(e);
    }
    for (let i = this.bosses.length - 1; i >= 0; i--) if (!this.bosses[i]!.alive) this.bosses.splice(i, 1);
  }

  private move(dt: number): void {
    const { player, engine } = this.ctx;
    const damp = Math.exp(-7 * dt);
    for (const e of this.active) {
      e.age += dt;
      e.flash = Math.max(0, e.flash - dt * 11);
      const dx = player.x - e.x;
      const dz = player.z - e.z;
      const d = Math.hypot(dx, dz) || 1e-4;
      const nx = dx / d;
      const nz = dz / d;
      e.heading = Math.atan2(nz, nx);
      if (e.boss) {
        e.boss.update(dt, e, d, nx, nz);
        e.x += e.kx * dt;
        e.z += e.kz * dt;
        e.kx *= damp;
        e.kz *= damp;
        continue;
      }
      let vx = nx;
      let vz = nz;
      if (e.type === 'shooter') {
        // 9〜12 の間合いを保って横滑りし、周期的に撃つ
        const strafe = e.seed > 50 ? 1 : -1;
        const push = d > 12 ? 1 : d < 9 ? -1 : 0;
        vx = nx * push - nz * strafe * 0.55;
        vz = nz * push + nx * strafe * 0.55;
        e.shootCd -= dt;
        if (e.shootCd <= 0) {
          e.shootCd = 2.6 + Math.random() * 1.2;
          if (d < 20 && player.alive) this.fire(e.x, e.z, e.heading, 7.8, e.damage);
        }
      } else if (e.type === 'swarm') {
        const w = Math.sin(e.age * 4 + e.seed) * 0.45;
        vx = nx - nz * w;
        vz = nz + nx * w;
      }
      const sp = e.speed * Math.min(1, e.age * 2.5);
      vx *= sp;
      vz *= sp;

      // 分離ステアリング: 近傍の重なりを押し戻す（密集時は 10 体で打ち切り）
      const c = this.hash.query(e.x, e.z, e.radius + 0.6, 10);
      for (let i = 0; i < c; i++) {
        const o = this.pool[this.hash.result[i]!]!;
        if (o === e || !o.alive) continue;
        const ox = e.x - o.x;
        const oz = e.z - o.z;
        const r = (e.radius + o.radius) * 1.05;
        const d2 = ox * ox + oz * oz;
        if (d2 >= r * r) continue;
        const od = Math.sqrt(d2);
        const w = o.radius / (e.radius + o.radius);
        const push = (1 - od / r) * 13 * w;
        if (od > 1e-3) {
          vx += (ox / od) * push;
          vz += (oz / od) * push;
        } else {
          vx += Math.cos(e.seed) * push;
          vz += Math.sin(e.seed) * push;
        }
      }
      e.x += (vx + e.kx) * dt;
      e.z += (vz + e.kz) * dt;
      e.kx *= damp;
      e.kz *= damp;

      // 置き去りにした敵は進行方向側の画面外へ回す
      if (d > 48) {
        const a = Math.atan2(player.vz, player.vx) + (Math.random() - 0.5) * 2.4;
        const r = engine.edgeDistance(a) + 2.5;
        e.x = player.x + Math.cos(a) * r;
        e.z = player.z + Math.sin(a) * r;
      }
    }
  }

  private contacts(): void {
    const { player } = this.ctx;
    const n = this.collect(player.x, player.z, player.radius);
    for (let i = 0; i < n; i++) {
      const e = this.found[i]!;
      if (e.age > 0.45 && player.damage(e.damage)) return;
    }
  }

  private updateBullets(dt: number): void {
    const { player } = this.ctx;
    const r = player.radius * 0.72 + 0.27;
    for (let i = 0; i < this.bullets.length; ) {
      const b = this.bullets[i]!;
      b.life -= dt;
      b.x += b.vx * dt;
      b.z += b.vz * dt;
      const hit = (b.x - player.x) ** 2 + (b.z - player.z) ** 2 < r * r && player.damage(b.damage);
      if (hit || b.life <= 0) {
        this.bullets[i] = this.bullets[this.bullets.length - 1]!;
        this.bullets.pop();
        this.freeBullets.push(b);
      } else i++;
    }
  }

  private kill(e: Enemy, kx: number, kz: number): void {
    const { state, particles, gems, audio, player, engine } = this.ctx;
    e.alive = false;
    state.kills++;
    if (e.boss) {
      const rank = e.boss.rank;
      state.bossKills++;
      gems.scatterXp(e.x, e.z, e.xp, rank === 'elite' ? 12 : 30);
      gems.dropItem('heal', e.x, e.z);
      gems.vacuum();
      const gold: RGB = hex(0xffe9a8, 2);
      particles.burst(e.x, 2, e.z, gold, 110, 19, 0.34);
      particles.burst(e.x, 2, e.z, hex(0xff5a30, 1.6), 50, 12, 0.26);
      particles.ring(e.x, e.z, 1, 24, 1.1, gold, 2.4);
      particles.ring(e.x, e.z, 1, 14, 0.8, hex(0xff4fd8, 1.6), 1.4);
      particles.flash(e.x, 1, e.z, 24, 0.7, gold, 1);
      engine.addShake(1);
      engine.floorPulse(2);
      audio.bossDown();
      this.ctx.slowMotion(0.25, 0.7);
      e.boss.hide();
      this.ctx.onBossDown(rank);
      return;
    }
    gems.dropXp(e.x, e.z, e.xp);
    const big = e.type === 'tank';
    // 体力が減っているほど回復が出やすい
    const luck = (big ? 5 : 1) * (player.hp < player.maxHp * 0.4 ? 2 : 1);
    if (Math.random() < 0.0045 * luck) gems.dropItem('heal', e.x, e.z);
    else if (Math.random() < 0.0014 * luck) gems.dropItem('magnet', e.x, e.z);
    particles.burst(e.x, e.radius + 0.3, e.z, e.color, big ? 22 : 7, big ? 11 : 8, big ? 0.28 : 0.17, kx * 0.35, kz * 0.35);
    particles.ring(e.x, e.z, e.radius * 0.6, e.radius * 2.6, 0.24, e.color, 0.35, 0.7, 0.4);
    if (big) engine.addShake(0.16);
    audio.kill(big);
  }

  // ───────────────────────── ウェーブ進行 ─────────────────────────

  private runWaves(dt: number): void {
    const { state } = this.ctx;
    const t = state.time;
    const { seg, rate } = segmentAt(t);
    const endlessBoost = 1 + Math.max(0, t - RUN_LENGTH) / 240;
    this.spawnBudget += rate * endlessBoost * dt;
    while (this.spawnBudget >= 1) {
      this.spawnBudget -= 1;
      if (this.active.length >= Math.min(seg.cap * endlessBoost, MAX_ENEMIES - 70)) continue;
      const type = pickWeighted(seg.mix);
      // 開始直後は近めに出してすぐ戦闘に入る
      this.spawnAtEdge(type, Math.random() * Math.PI * 2, t < 4 ? 13 : undefined);
    }
    while (this.eventIndex < EVENTS.length && EVENTS[this.eventIndex]!.at <= t) this.trigger(EVENTS[this.eventIndex++]!);
    if (t >= RUN_LENGTH + 12 && t >= this.nextEndless) this.endlessEvent(t);

    for (let i = this.incoming.length - 1; i >= 0; i--) {
      const b = this.incoming[i]!;
      b.timer -= dt;
      if (b.timer <= 0) {
        this.incoming.splice(i, 1);
        this.spawnBoss(b.rank);
      }
    }
  }

  private endlessEvent(t: number): void {
    const n = this.endlessCount++;
    this.nextEndless = t + 16;
    if (n % 4 === 3) this.trigger({ at: t, kind: 'boss', rank: n % 12 === 11 ? 'final' : n % 8 === 7 ? 'mid' : 'elite' });
    else if (n % 4 === 0) this.trigger({ at: t, kind: 'ring', mob: 'swarm', count: 60, label: 'スウォーム包囲' });
    else if (n % 4 === 1) this.trigger({ at: t, kind: 'rush', mob: 'tank', count: 14, label: 'タンク部隊' });
    else this.trigger({ at: t, kind: 'ring', mob: 'chaser', count: 54, label: '全方位包囲' });
  }

  private trigger(ev: WaveEvent): void {
    const { player, hud, audio, engine } = this.ctx;
    if (ev.kind === 'boss') {
      this.incoming.push({ rank: ev.rank, timer: BOSS_WARNING });
      hud.banner(ev.rank === 'final' ? 'FINAL BOSS' : ev.rank === 'mid' ? 'BOSS' : 'ELITE', BOSSES[ev.rank].name, 'danger');
      audio.bossWarning();
      engine.addShake(0.3);
      return;
    }
    if (ev.label) hud.banner('WARNING', ev.label, 'warn');
    if (ev.kind === 'ring') {
      this.ring(ev.mob, ev.count, player.x, player.z, 15);
      engine.floorPulse(0.8);
    } else if (ev.kind === 'rush') {
      const a = Math.random() * Math.PI * 2;
      for (let i = 0; i < ev.count; i++) this.spawnAtEdge(ev.mob, a + (Math.random() - 0.5) * 0.7, undefined, Math.random() * 7);
    }
  }

  private spawnAtEdge(type: MobType, angle: number, fixed?: number, extra = 0): void {
    const { player, engine } = this.ctx;
    const r = (fixed ?? engine.edgeDistance(angle) + 2) + extra;
    this.spawnMob(type, player.x + Math.cos(angle) * r, player.z + Math.sin(angle) * r);
  }

  private spawnBoss(rank: BossRank): void {
    const { player, engine, state, particles } = this.ctx;
    const visual = this.bossVisuals.find((b) => !b.inUse);
    const e = visual && this.free.pop();
    if (!visual || !e) return;
    const d = BOSSES[rank];
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
    const r = Math.min(13, engine.edgeDistance(a) * 0.8);
    this.init(e, 'boss', player.x + Math.cos(a) * r, player.z + Math.sin(a) * r);
    const late = Math.max(1, hpScale(state.time) / hpScale(270));
    e.hp = e.maxHp = d.hp * late;
    e.speed = d.speed;
    e.radius = d.radius;
    e.damage = d.damage * damageScale(state.time);
    e.xp = d.xp * late;
    e.resist = 0.97;
    e.color = hex(0xffe9a8, 1.6);
    e.boss = visual;
    visual.show(rank, d);
    this.bosses.push(e);
    particles.ring(e.x, e.z, 14, 1, 0.6, e.color, 1.6);
    particles.flash(e.x, 1, e.z, 16, 0.6, e.color, 0.9);
    engine.addShake(0.6);
    engine.floorPulse(1.6);
  }
}

function pickWeighted(mix: Partial<Record<MobType, number>>): MobType {
  let total = 0;
  for (const k in mix) total += mix[k as MobType]!;
  let r = Math.random() * total;
  for (const k in mix) {
    r -= mix[k as MobType]!;
    if (r <= 0) return k as MobType;
  }
  return 'chaser';
}
