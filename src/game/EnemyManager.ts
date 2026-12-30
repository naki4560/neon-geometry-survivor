import * as THREE from 'three';
import { hex, NeonBatch, neonMaterial, QuadMode, type QuadBatch, type RGB } from '../core/neon';
import { SpatialHash } from '../core/SpatialHash';
import {
  BOSSES, damageScale, ENEMIES, EVENTS, hpScale, RUN_LENGTH, segmentAt,
  type BossRank, type EnemyType, type MobType, type WaveEvent,
} from '../data/waves';
import { hazardMods, type HazardMods } from '../data/meta';
import type { DamageSource } from '../data/weapons';
import { Boss } from './Boss';
import type { GameContext } from './context';

const MAX_ENEMIES = 560;
const MAX_BULLETS = 480;
const BULLET_COLOR: RGB = hex(0xff2038, 2.0);
const BOSS_WARNING = 2.6;
const LANCER_AIM = 0.75;
const LANCER_DASH = 0.6;
const LANCER_SPEED = 19;
const STAR_COLOR: RGB = [2.2, 1.7, 0.5];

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
  /** ランサー: 0=接近 1=照準 2=突進 */
  mode = 0;
  timer = 0;
  dir = 0;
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
  /** 分裂で生まれる敵。武器の走査中に配列を変えないよう次フレームで出す */
  private readonly births: { x: number; z: number; a: number }[] = [];
  private hz: HazardMods = hazardMods(0);
  private starBudget = 0;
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
      lancer: new NeonBatch(new THREE.OctahedronGeometry(1, 0).scale(1.75, 0.6, 0.6), mat, 160),
      splitter: new NeonBatch(new THREE.BoxGeometry(1.35, 1.35, 1.35), mat, 260),
      shard: new NeonBatch(new THREE.BoxGeometry(1.4, 1.4, 1.4), mat, MAX_ENEMIES),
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
    this.births.length = 0;
    for (const b of this.bossVisuals) b.hide();
    this.hz = hazardMods(this.ctx.state.hazard);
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

  clearBulletsNear(x: number, z: number, radius: number): void {
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i]!;
      if ((b.x - x) ** 2 + (b.z - z) ** 2 > radius * radius) continue;
      this.ctx.particles.flash(b.x, 0.8, b.z, 1.8, 0.2, BULLET_COLOR, 0.5);
      this.bullets[i] = this.bullets[this.bullets.length - 1]!;
      this.bullets.pop();
      this.freeBullets.push(b);
    }
  }

  /** ダメージなしで周囲の敵を弾き飛ばす */
  repel(x: number, z: number, radius: number, power: number): void {
    const n = this.collect(x, z, radius);
    for (let i = 0; i < n; i++) {
      const e = this.found[i]!;
      const d = Math.hypot(e.x - x, e.z - z) || 1;
      e.kx += ((e.x - x) / d) * power * (1 - e.resist);
      e.kz += ((e.z - z) / d) * power * (1 - e.resist);
    }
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
    if (crit && this.starBudget > 0) {
      this.starBudget--;
      this.ctx.particles.star(e.x, e.radius + 0.9, e.z, 3.4, 0.2, STAR_COLOR, 0.75);
    }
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
    e.hp = e.maxHp = d.hp * hpScale(t) * this.hz.hp;
    e.speed = d.speed * this.hz.speed * (0.9 + Math.random() * 0.2) * (1 + Math.min(0.3, t * 0.0006));
    e.radius = d.radius;
    e.damage = d.damage * damageScale(t) * this.hz.damage;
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
    const slow = this.ctx.drive.enemyTime;
    this.starBudget = 5;
    this.compact();
    for (const b of this.births) {
      const e = this.spawnMob('shard', b.x + Math.cos(b.a) * 0.6, b.z + Math.sin(b.a) * 0.6);
      if (!e) continue;
      e.kx = Math.cos(b.a) * 13;
      e.kz = Math.sin(b.a) * 13;
    }
    this.births.length = 0;
    this.move(dt * slow);
    if (this.spawning) this.runWaves(dt);
    this.hash.clear();
    for (const e of this.active) if (e.alive && !e.boss) this.hash.insert(e.slot, e.x, e.z);
    this.contacts();
    this.updateBullets(dt * slow);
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
        case 'lancer':
          this.e.set(t * (e.mode === 2 ? 22 : 2.4), -(e.mode === 0 ? e.heading : e.dir), 0);
          break;
        case 'splitter':
          this.e.set(t * 0.9, t * 0.7, 0);
          break;
        case 'shard':
          y += Math.abs(Math.sin(t * 6)) * 0.35;
          this.e.set(t * 4, t * 3, 0);
          break;
        default:
          this.e.set(Math.PI / 2 + Math.sin(t * 1.4) * 0.35, 0, t * 1.8);
          break;
      }
      this.q.setFromEuler(this.e);
      // シューターは発射直前に明るく膨らんで予告する
      const charge = e.type === 'shooter' && e.shootCd < 0.45 ? 1 - e.shootCd / 0.45 : e.type === 'lancer' && e.mode > 0 ? 0.8 : 0;
      if (e.type === 'lancer' && e.mode === 1) {
        const len = LANCER_SPEED * LANCER_DASH;
        quads.push(
          QuadMode.Rect, e.x + Math.cos(e.dir) * len * 0.5, 0.08, e.z + Math.sin(e.dir) * len * 0.5,
          Math.PI / 2 - e.dir, 1.1, len, e.color, 0.6, 1 - Math.max(0, e.timer) / LANCER_AIM,
        );
      } else if (e.type === 'lancer' && e.mode === 2) {
        quads.push(QuadMode.Glow, e.x - Math.cos(e.dir) * 1.6, 0.7, e.z - Math.sin(e.dir) * 1.6, Math.PI / 2 - e.dir, 1.5, 6, e.color, 0.6);
      }
      const sz = s * (1 + charge * 0.25);
      this.batches[e.type as MobType].push(e.x, y, e.z, this.q, sz, sz, sz, e.color, 1 + charge * 1.4, e.flash);
      quads.glow(e.x, 0.05, e.z, e.radius * 4 * grow, e.color, 0.09 + charge * 0.3);
    }
    for (const b of Object.values(this.batches)) b.end();
    for (const b of this.bossVisuals) b.renderDeath(dt, quads);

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
    e.mode = 0;
    e.timer = 1 + Math.random();
    e.dir = 0;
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
      let sp = e.speed * Math.min(1, e.age * 2.5);
      if (e.type === 'lancer') {
        e.timer -= dt;
        if (e.mode === 0) {
          if (e.timer <= 0 && d < 11) {
            e.mode = 1;
            e.timer = LANCER_AIM;
          }
        } else if (e.mode === 1) {
          // 予告の前半だけ狙いを追い、後半は固定して避ける猶予を残す
          if (e.timer > LANCER_AIM * 0.45) e.dir = e.heading;
          sp = 0;
          if (e.timer <= 0) {
            e.mode = 2;
            e.timer = LANCER_DASH;
          }
        } else {
          vx = Math.cos(e.dir);
          vz = Math.sin(e.dir);
          sp = LANCER_SPEED;
          if (e.timer <= 0) {
            e.mode = 0;
            e.timer = 2.4 + Math.random();
          }
        }
      }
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
    const { state, particles, gems, audio, player, engine, save, drive } = this.ctx;
    e.alive = false;
    state.kills++;
    if (state.recording) {
      save.totals.kills++;
      save.killsBy[e.type]++;
    }
    drive.onKill(e.boss ? 0.3 : 0);
    if (e.boss) {
      const rank = e.boss.rank;
      state.bossKills++;
      gems.scatterXp(e.x, e.z, e.xp, rank === 'elite' ? 12 : 30);
      gems.dropItem('heal', e.x, e.z);
      gems.dropCores(e.x, e.z, rank === 'elite' ? 6 : rank === 'mid' ? 14 : 30);
      if (state.recording) {
        save.totals.bosses++;
        if (rank === 'mid') state.run.midBoss = true;
        if (rank === 'final') state.run.finalBoss = true;
      }
      this.bossDeath(e.x, e.z, rank, BOSSES[rank].scale);
      e.boss.die(e.x, e.z);
      e.boss = null;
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
    particles.hexMark(e.x, e.z, e.radius * 5, big ? 0.7 : 0.42, e.color, big ? 0.7 : 0.4);
    if (e.type === 'splitter') {
      const o = Math.random() * 6.28;
      for (let i = 0; i < 3; i++) this.births.push({ x: e.x, z: e.z, a: o + (i * Math.PI * 2) / 3 });
    }
    if (big) {
      engine.addShake(0.16);
      engine.ripple(e.x, e.z, 0.4, 13);
      if (Math.random() < 0.12) gems.dropCores(e.x, e.z, 1);
    }
    audio.kill(big);
  }

  /** 小爆発が連鎖し、最後に大きく弾けるボスの最期 */
  private bossDeath(x: number, z: number, rank: BossRank, scale: number): void {
    const { particles, engine, audio, gems } = this.ctx;
    const gold: RGB = hex(0xffe9a8, 2);
    const ember: RGB = hex(0xff5a30, 1.7);
    const finale = rank === 'elite' ? 0.35 : 0.85;
    const pops = rank === 'elite' ? 3 : 9;
    this.clearBullets();
    engine.fx.kick(0.05);
    engine.addShake(0.6);
    this.ctx.slowMotion(0.3, rank === 'elite' ? 0.5 : 1.4);
    for (let i = 0; i < pops; i++) {
      particles.later((i / pops) * finale, () => {
        const px = x + (Math.random() - 0.5) * 5 * scale;
        const pz = z + (Math.random() - 0.5) * 5 * scale;
        particles.flash(px, 2, pz, 6 * scale, 0.22, i % 2 ? ember : gold, 0.9);
        particles.ring(px, pz, 0.3, 3.4 * scale, 0.28, ember, 0.6);
        particles.burst(px, 2, pz, gold, 7, 11, 0.2);
        engine.ripple(px, pz, 0.45, 14);
        engine.addShake(0.14);
        audio.explode(0.7);
      });
    }
    particles.later(finale, () => {
      particles.burst(x, 2, z, gold, 130, 21, 0.34);
      particles.burst(x, 2, z, ember, 60, 13, 0.26);
      particles.ring(x, z, 1, 26, 1.1, gold, 2.4);
      particles.ring(x, z, 1, 15, 0.8, hex(0xff4fd8, 1.6), 1.4);
      particles.flash(x, 1, z, 26, 0.7, gold, 1);
      particles.star(x, 2.5, z, 46 * scale, 0.7, gold, 1);
      engine.addShake(1);
      engine.floorPulse(2);
      engine.ripple(x, z, 3 * scale, 26);
      engine.shockAt(x, z, 0.07);
      engine.fx.flash(1, 0.85, 0.55, 0.5);
      engine.fx.kick(0.07);
      audio.bossDown();
      gems.vacuum();
      if (rank !== 'final') gems.dropItem('cache', x, z);
    });
  }

  // ───────────────────────── ウェーブ進行 ─────────────────────────

  private runWaves(dt: number): void {
    const { state } = this.ctx;
    const t = state.time;
    const { seg, rate } = segmentAt(t);
    const endlessBoost = 1 + Math.max(0, t - RUN_LENGTH) / 240;
    this.spawnBudget += rate * endlessBoost * this.hz.spawn * dt;
    while (this.spawnBudget >= 1) {
      this.spawnBudget -= 1;
      if (this.active.length >= Math.min(seg.cap * endlessBoost * this.hz.spawn, MAX_ENEMIES - 70)) continue;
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
      // 転送ゲートが開く演出
      const c = ENEMIES[ev.mob].color;
      this.ctx.particles.ring(player.x, player.z, 19, 15, 0.7, c, 0.8, 0.7);
      const gates = Math.min(20, ev.count);
      for (let i = 0; i < gates; i++) {
        const a = (i / gates) * Math.PI * 2;
        this.ctx.particles.hexMark(player.x + Math.cos(a) * 15, player.z + Math.sin(a) * 15, 5, 0.6, c, 0.8);
      }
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
    const visual = this.bossVisuals.find((b) => !b.inUse && !b.dying);
    const e = visual && this.free.pop();
    if (!visual || !e) return;
    const d = BOSSES[rank];
    const a = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
    const r = Math.min(13, engine.edgeDistance(a) * 0.8);
    this.init(e, 'boss', player.x + Math.cos(a) * r, player.z + Math.sin(a) * r);
    const late = Math.max(1, hpScale(state.time) / hpScale(270));
    e.hp = e.maxHp = d.hp * late * this.hz.bossHp * this.hz.hp * (state.time < 120 ? 0.42 : 1);
    e.speed = d.speed;
    e.radius = d.radius;
    e.damage = d.damage * damageScale(state.time) * this.hz.damage;
    e.xp = d.xp * late;
    e.resist = 0.97;
    e.color = hex(0xffe9a8, 1.6);
    e.boss = visual;
    visual.show(rank, d, this.hz.bossRate);
    this.bosses.push(e);
    particles.ring(e.x, e.z, 14, 1, 0.6, e.color, 1.6);
    particles.flash(e.x, 1, e.z, 16, 0.6, e.color, 0.9);
    engine.addShake(0.6);
    engine.floorPulse(1.6);
    engine.ripple(e.x, e.z, 2, 20);
    this.ctx.onBossSpawn(e, rank);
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
