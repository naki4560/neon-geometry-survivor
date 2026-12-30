import * as THREE from 'three';
import { hex, neonMaterial, QuadMode, toNeonGeometry, type QuadBatch, type RGB } from '../core/neon';
import type { BossDef, BossRank } from '../data/waves';
import type { GameContext } from './context';
import type { Enemy } from './EnemyManager';

type Attack = 'radial' | 'charge' | 'spiral' | 'summon' | 'beam';
type Mode = 'chase' | 'aim' | 'dash' | 'shoot' | 'beamAim' | 'beam' | 'shift';

const GOLD: RGB = hex(0xffe2a0, 1.35);
const DANGER: RGB = hex(0xff2a3c, 1.3);
const DASH_SPEED = 25;
const BEAM_AIM = 1.25;
const BEAM_LENGTH = 26;
const BEAM_WIDTH = 1.5;

/** ボスの複合ジオメトリ表示と行動 AI（追跡 → 予告 → 突進 / 弾幕） */
export class Boss {
  rank: BossRank = 'mid';
  inUse = false;
  private readonly group = new THREE.Group();
  private readonly coreMat = neonMaterial({ fill: 0.9, edgeWidth: 2.4 });
  private readonly spikeMat = neonMaterial({ fill: 1.1, edgeWidth: 2 });
  private readonly core: THREE.Mesh;
  private readonly shell: THREE.LineSegments;
  private readonly shellMat = new THREE.LineBasicMaterial({ color: new THREE.Color(1.5, 1.2, 0.65), fog: false });
  private readonly rings: THREE.Mesh[] = [];
  private readonly spikes = new THREE.Group();
  private scale = 1;
  private spin = 0;
  private mode: Mode = 'chase';
  private timer = 0;
  private sub = 0;
  private attack: Attack = 'radial';
  private attackIndex = 0;
  private angle = 0;
  private repeats = 0;
  private rate = 1;
  /** HP50% で一度だけ形態変化する */
  private shifted = false;
  private arms = 2;
  private beamSpin = 0.5;
  private beamTime = 1;
  private death = 0;

  constructor(private readonly ctx: GameContext) {
    this.core = new THREE.Mesh(toNeonGeometry(new THREE.IcosahedronGeometry(1.05, 0)), this.coreMat);
    this.shell = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.DodecahedronGeometry(1.75, 0)), this.shellMat);
    for (const [r, tube] of [[2.15, 0.05], [2.5, 0.035]] as const) {
      const m = new THREE.Mesh(
        new THREE.TorusGeometry(r, tube, 6, 64),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(1.7, 1.25, 0.55), fog: false }),
      );
      this.rings.push(m);
      this.group.add(m);
    }
    const spike = toNeonGeometry(new THREE.OctahedronGeometry(0.42, 0).scale(0.6, 0.6, 1.7));
    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(spike, this.spikeMat);
      const a = (i / 8) * Math.PI * 2;
      m.position.set(Math.cos(a) * 2.3, 0, Math.sin(a) * 2.3);
      m.rotation.y = -a + Math.PI / 2;
      this.spikes.add(m);
    }
    this.group.add(this.core, this.shell, this.spikes);
    this.group.visible = false;
    ctx.engine.scene.add(this.group);
  }

  get dying(): boolean {
    return this.death > 0;
  }

  show(rank: BossRank, def: BossDef, rate: number): void {
    this.rate = rate;
    this.shifted = false;
    this.death = 0;
    this.rank = rank;
    this.scale = def.scale;
    this.inUse = true;
    this.group.visible = true;
    this.mode = 'chase';
    this.timer = 1.6;
    this.attackIndex = 0;
    this.repeats = 0;
  }

  hide(): void {
    this.inUse = false;
    this.death = 0;
    this.group.visible = false;
  }

  /** 連鎖爆発のあいだ、震えながら崩れていく姿を見せる */
  die(x: number, z: number): void {
    this.inUse = false;
    this.death = this.rank === 'elite' ? 0.35 : 0.85;
    this.group.position.x = x;
    this.group.position.z = z;
  }

  renderDeath(dt: number, quads: QuadBatch): void {
    if (this.death <= 0) return;
    this.death -= dt;
    if (this.death <= 0) {
      this.group.visible = false;
      return;
    }
    const { x, z } = this.group.position;
    this.spin += dt * 14;
    this.group.scale.setScalar(this.scale * (0.85 + Math.random() * 0.25));
    this.group.position.y = 2.4 * this.scale + Math.random() * 0.4;
    this.core.rotation.set(this.spin, this.spin * 1.3, 0);
    this.shell.rotation.set(-this.spin * 0.7, this.spin, 0);
    this.spikes.rotation.y = this.spin * 1.6;
    (this.coreMat.uniforms['uColor']!.value as THREE.Vector4).w = 0.5 + Math.random() * 0.5;
    quads.push(QuadMode.Star, x, 2.6 * this.scale, z, this.spin * 0.1, 22 * this.scale, 22 * this.scale, GOLD, Math.random() * 0.8);
  }

  /** nx,nz はプレイヤーへの単位ベクトル、d は距離 */
  update(dt: number, e: Enemy, d: number, nx: number, nz: number): void {
    this.timer -= dt;
    const enraged = e.hp < e.maxHp * 0.5;
    const tempo = (this.rank === 'final' && enraged ? 1.35 : 1) * this.rate;
    if (enraged && !this.shifted && this.rank !== 'elite') {
      this.shift(e);
      return;
    }
    switch (this.mode) {
      case 'chase': {
        const sp = d > e.radius + 1 ? e.speed * (d > 16 ? 2.2 : 1) : 0;
        e.x += nx * sp * dt;
        e.z += nz * sp * dt;
        if (this.timer <= 0) this.begin(e, enraged);
        break;
      }
      case 'aim':
        // 予告の前半だけ照準を追従させ、後半は固定して避ける猶予を作る
        if (this.timer > 0.38) this.angle = Math.atan2(nz, nx);
        if (this.timer <= 0) {
          this.mode = 'dash';
          this.timer = this.dashTime();
          this.ctx.audio.wave();
          this.ctx.engine.addShake(0.25);
        }
        break;
      case 'dash': {
        e.x += Math.cos(this.angle) * DASH_SPEED * dt;
        e.z += Math.sin(this.angle) * DASH_SPEED * dt;
        this.sub -= dt;
        if (this.sub <= 0) {
          this.sub = 0.05;
          this.ctx.particles.burst(e.x, 1, e.z, GOLD, 2, 5, 0.2);
          this.ctx.particles.flash(e.x, 0.3, e.z, 6 * this.scale, 0.3, DANGER, 0.5);
        }
        if (this.timer <= 0) {
          this.ctx.particles.ring(e.x, e.z, 1, 7 * this.scale, 0.45, DANGER, 1.2);
          if (this.repeats-- > 0) this.startAim(0.62);
          else this.rest(1.4 / tempo);
        }
        break;
      }
      case 'shift':
        if (this.timer <= 0) this.rest(0.5);
        break;
      case 'beamAim':
        if (this.timer <= 0) {
          this.mode = 'beam';
          this.timer = this.beamTime;
          this.ctx.audio.laser(this.beamTime);
          this.ctx.engine.addShake(0.35);
          this.ctx.engine.fx.kick(0.02);
        }
        break;
      case 'beam':
        // 最初はゆっくり、徐々に回転を速める
        this.angle += this.beamSpin * Math.min(1, (this.beamTime - this.timer) * 1.4) * dt;
        this.hitBeams(e);
        if (this.timer <= 0) this.rest(1.6 / tempo);
        break;
      case 'shoot':
        this.sub -= dt;
        if (this.sub <= 0) this.shoot(e, tempo);
        if (this.timer <= 0) this.rest((this.rank === 'final' ? 1.5 : 2) / tempo);
        break;
    }
  }

  render(dt: number, e: Enemy, quads: QuadBatch): void {
    const grow = Math.min(1, e.age * 1.6);
    const wind = this.mode === 'shift' ? 9 : this.mode === 'chase' ? 1 : 3;
    this.spin += dt * wind;
    const t = this.spin;
    const s = this.scale * (1 - (1 - grow) * (1 - grow)) * (1 + e.flash * 0.03);
    this.group.position.set(e.x, 2.4 * this.scale + Math.sin(t * 1.4) * 0.2, e.z);
    this.group.scale.setScalar(Math.max(0.01, s));
    this.core.rotation.set(t * 0.8, t * 1.1, 0);
    this.shell.rotation.set(-t * 0.4, t * 0.6, t * 0.3);
    this.rings[0]!.rotation.set(Math.PI / 2 + Math.sin(t * 0.9) * 0.6, Math.cos(t * 0.7) * 0.5, 0);
    this.rings[1]!.rotation.set(Math.PI / 2 + Math.cos(t * 0.8) * 0.7, Math.sin(t * 1.1) * 0.6, 0);
    this.spikes.rotation.set(Math.sin(t * 0.5) * 0.25, t * 1.4, 0);

    this.shell.scale.setScalar(this.shifted ? 1.16 + Math.sin(t * 5) * 0.05 : 1);
    const hot = this.mode === 'aim' || this.mode === 'dash' || e.hp < e.maxHp * 0.5 ? 1 : 0;
    const c = this.coreMat.uniforms['uColor']!.value as THREE.Vector4;
    c.set(GOLD[0] + hot * 0.4, GOLD[1] * (1 - hot * 0.6), GOLD[2] * (1 - hot * 0.75), e.flash * 0.7);
    (this.spikeMat.uniforms['uColor']!.value as THREE.Vector4).set(GOLD[0], GOLD[1], GOLD[2], e.flash * 0.5);
    quads.glow(e.x, 0.06, e.z, 11 * this.scale, hot ? DANGER : GOLD, 0.15);

    if (this.mode === 'beamAim' || this.mode === 'beam') this.renderBeams(e, quads);
    if (this.mode === 'aim') {
      const len = DASH_SPEED * this.dashTime() + e.radius;
      const cx = e.x + Math.cos(this.angle) * len * 0.5;
      const cz = e.z + Math.sin(this.angle) * len * 0.5;
      const k = 1 - Math.max(0, this.timer) / 0.85;
      quads.push(QuadMode.Rect, cx, 0.09, cz, Math.PI / 2 - this.angle, e.radius * 2, len, DANGER, 0.9, k);
    }
  }

  /** ビームの描画。照準中は細い予告線だけを出す */
  private renderBeams(e: Enemy, quads: QuadBatch): void {
    const aiming = this.mode === 'beamAim';
    const env = aiming ? 0 : Math.min(1, this.timer * 5, (this.beamTime - this.timer) * 8);
    for (let i = 0; i < this.arms; i++) {
      const a = this.angle + (i / this.arms) * Math.PI * 2;
      const x = e.x + Math.cos(a) * (BEAM_LENGTH / 2 + e.radius * 0.6);
      const z = e.z + Math.sin(a) * (BEAM_LENGTH / 2 + e.radius * 0.6);
      if (aiming) {
        quads.push(QuadMode.Rect, x, 0.09, z, Math.PI / 2 - a, BEAM_WIDTH, BEAM_LENGTH, DANGER, 0.7, 1 - this.timer / BEAM_AIM);
      } else {
        quads.push(QuadMode.Beam, x, 0.95, z, Math.PI / 2 - a, BEAM_WIDTH * 2 * env, BEAM_LENGTH, DANGER, env);
        quads.push(QuadMode.Beam, x, 0.9, z, Math.PI / 2 - a, BEAM_WIDTH * 1.1 * env, BEAM_LENGTH, GOLD, env * 0.35);
      }
    }
  }

  private hitBeams(e: Enemy): void {
    const { player } = this.ctx;
    if (this.beamTime - this.timer < 0.12 || this.timer < 0.12) return;
    const dx = player.x - e.x;
    const dz = player.z - e.z;
    for (let i = 0; i < this.arms; i++) {
      const a = this.angle + (i / this.arms) * Math.PI * 2;
      const along = dx * Math.cos(a) + dz * Math.sin(a);
      const off = Math.abs(dx * Math.sin(a) - dz * Math.cos(a));
      if (along > 0 && along < BEAM_LENGTH && off < BEAM_WIDTH * 0.4 + player.radius * 0.6) {
        player.damage(e.damage * 0.75);
        return;
      }
    }
  }

  /** 形態変化: 弾を消して衝撃波を放ち、以後の攻撃が激しくなる */
  private shift(e: Enemy): void {
    const { engine, particles, audio, enemies, hud } = this.ctx;
    this.shifted = true;
    this.mode = 'shift';
    this.timer = 1.1;
    this.attackIndex = 0;
    enemies.clearBullets();
    particles.ring(e.x, e.z, 1, 18, 0.8, DANGER, 2);
    particles.ring(e.x, e.z, 14, 1, 0.9, GOLD, 1.4);
    particles.flash(e.x, 1.5, e.z, 16 * this.scale, 0.5, DANGER, 0.9);
    particles.burst(e.x, 2, e.z, GOLD, 50, 15, 0.26);
    engine.ripple(e.x, e.z, 2.2, 22);
    engine.shockAt(e.x, e.z, 0.05);
    engine.fx.flash(1, 0.15, 0.2, 0.32);
    engine.fx.kick(0.05);
    engine.addShake(0.8);
    audio.phaseShift();
    hud.banner('PHASE SHIFT', '攻撃パターンが変化', 'danger');
  }

  private dashTime(): number {
    return this.rank === 'final' ? 0.62 : 0.55;
  }

  private rest(seconds: number): void {
    this.mode = 'chase';
    this.timer = seconds;
  }

  private startAim(seconds: number): void {
    this.mode = 'aim';
    this.timer = seconds;
    this.sub = 0;
    this.ctx.audio.bossAttack();
  }

  private begin(e: Enemy, enraged: boolean): void {
    const order: readonly Attack[] =
      this.rank === 'final' ? (enraged ? ['beam', 'charge', 'spiral', 'radial'] : ['radial', 'charge', 'beam', 'spiral', 'summon'])
        : this.rank === 'mid' ? (enraged ? ['beam', 'charge', 'radial'] : ['radial', 'charge', 'summon', 'charge'])
          : ['charge', 'radial'];
    this.attack = order[this.attackIndex++ % order.length]!;
    this.sub = 0;
    this.repeats = this.rank === 'final' ? (enraged ? 2 : 1) : this.rank === 'mid' && enraged ? 1 : 0;
    switch (this.attack) {
      case 'charge':
        this.startAim(0.85);
        break;
      case 'summon':
        this.ctx.enemies.ring('swarm', this.rank === 'final' ? 22 : 12, e.x, e.z, e.radius + 2.5);
        this.ctx.particles.ring(e.x, e.z, 1, 8, 0.5, GOLD, 1.2);
        this.rest(1.6);
        break;
      case 'radial':
        this.mode = 'shoot';
        this.timer = this.rank === 'elite' ? 0.5 : 1.5;
        this.angle = Math.random() * 6.28;
        break;
      case 'beam':
        this.mode = 'beamAim';
        this.timer = BEAM_AIM;
        this.arms = this.rank === 'final' ? (enraged ? 4 : 3) : 2;
        this.beamSpin = (Math.random() < 0.5 ? -1 : 1) * (this.rank === 'final' ? 0.58 : 0.7);
        this.beamTime = this.rank === 'final' ? 4 : 3;
        this.angle = Math.random() * 6.28;
        this.ctx.audio.bossAttack();
        break;
      case 'spiral':
        this.mode = 'shoot';
        this.timer = enraged ? 3 : 2.2;
        this.angle = Math.random() * 6.28;
        break;
    }
  }

  private shoot(e: Enemy, tempo: number): void {
    const { enemies, audio } = this.ctx;
    const dmg = e.damage * 0.55;
    if (this.attack === 'spiral') {
      this.sub = 0.085 / tempo;
      this.angle += 0.21;
      for (let i = 0; i < 4; i++) enemies.fire(e.x, e.z, this.angle + (i * Math.PI) / 2, 8, dmg);
    } else {
      this.sub = 0.48 / tempo;
      const n = this.rank === 'final' ? 22 : this.rank === 'mid' ? 16 : 12;
      this.angle += Math.PI / n;
      for (let i = 0; i < n; i++) enemies.fire(e.x, e.z, this.angle + (i / n) * Math.PI * 2, 6.8, dmg);
      this.ctx.particles.ring(e.x, e.z, 1, 5 * this.scale, 0.3, DANGER, 0.8);
    }
    audio.bossAttack();
  }
}
