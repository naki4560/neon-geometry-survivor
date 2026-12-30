import * as THREE from 'three';
import { hex, NeonBatch, neonMaterial, toNeonGeometry, QuadMode, type QuadBatch, type RGB } from '../core/neon';
import { FRAMES, ZERO_MODS, type FrameDef, type FrameId, type StatMods } from '../data/meta';
import { MAX_LEVEL, PASSIVES, PASSIVE_IDS, type PassiveId } from '../data/weapons';
import type { GameContext } from './context';

const BASE_SPEED = 7.4;
const BASE_HP = 100;
const BASE_MAGNET = 3.4;
const INVULN_TIME = 0.65;
const TRAIL_POINTS = 26;
const GOLD: RGB = [2.3, 1.45, 0.35];

const HULLS: Record<FrameId, () => THREE.BufferGeometry> = {
  icosa: () => new THREE.IcosahedronGeometry(0.62, 0),
  volt: () => new THREE.TetrahedronGeometry(0.84, 0),
  bastion: () => new THREE.BoxGeometry(0.86, 0.86, 0.86),
  cyclo: () => new THREE.OctahedronGeometry(0.74, 0),
  nova: () => new THREE.DodecahedronGeometry(0.64, 0),
  spectra: () => new THREE.CylinderGeometry(0.62, 0.62, 0.9, 3),
};

/** 次のレベルまでに必要な XP */
export function xpForLevel(level: number): number {
  return Math.floor(4 + (level - 1) * 2.6 + Math.pow(level - 1, 1.8) * 0.5);
}

export class Player {
  readonly radius = 0.6;
  x = 0;
  z = 0;
  vx = 0;
  vz = 0;
  hp = BASE_HP;
  maxHp = BASE_HP;
  level = 1;
  xp = 0;
  xpNext = xpForLevel(1);
  pendingLevels = 0;
  invuln = 0;
  /** デモ画面では無敵 */
  immortal = false;
  readonly passives: Record<PassiveId, number>;
  /** 上限到達後に取れる「リミットブレイク」の累計 */
  limitBreak = 0;
  frame: FrameDef = FRAMES.icosa;
  /** 機体とラボによる補正 */
  mods: StatMods = { ...ZERO_MODS };
  revives = 0;

  private readonly group = new THREE.Group();
  private readonly core: THREE.Mesh;
  private readonly heart: THREE.Mesh;
  private readonly rings: THREE.Mesh[] = [];
  private readonly coreMat = neonMaterial({ fill: 0.8, edgeWidth: 2.2 });
  private readonly trail: THREE.Mesh;
  private readonly trailMat: THREE.MeshBasicMaterial;
  private readonly trailCol = new Float32Array(TRAIL_POINTS * 9);
  private readonly satellites: NeonBatch;
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly trailPos = new Float32Array(TRAIL_POINTS * 9);
  private readonly history = new Float32Array(TRAIL_POINTS * 2);
  private trailTimer = 0;
  private time = 0;
  private tiltX = 0;
  private tiltZ = 0;
  private hurt = 0;

  constructor(private readonly ctx: GameContext) {
    this.passives = Object.fromEntries(PASSIVE_IDS.map((id) => [id, 0])) as Record<PassiveId, number>;
    this.core = new THREE.Mesh(toNeonGeometry(HULLS.icosa()), this.coreMat);
    this.heart = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.24, 1),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 2.2, 2.4), fog: false }),
    );
    for (const [r, color] of [[1.02, 0x3de8ff], [1.28, 0xff4fd8]] as const) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(r, 0.028, 6, 56),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.9), fog: false }),
      );
      this.rings.push(ring);
      this.group.add(ring);
    }
    this.group.add(this.core, this.heart);
    ctx.engine.scene.add(this.group);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.trailPos, 3).setUsage(THREE.DynamicDrawUsage));
    const idx: number[] = [];
    for (let i = 0; i < TRAIL_POINTS; i++) {
      if (i < TRAIL_POINTS - 1) {
        const a = i * 3;
        for (const o of [a, a + 1]) idx.push(o, o + 1, o + 3, o + 1, o + 4, o + 3);
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(this.trailCol, 3));
    geo.setIndex(idx);
    this.trailMat = new THREE.MeshBasicMaterial({
      vertexColors: true, blending: THREE.AdditiveBlending, transparent: true,
      depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    this.trail = new THREE.Mesh(geo, this.trailMat);
    this.trail.frustumCulled = false;
    this.trail.renderOrder = 1;
    this.satellites = new NeonBatch(new THREE.OctahedronGeometry(1, 0), neonMaterial({ fill: 1.6 }), 8);
    ctx.engine.scene.add(this.trail, this.satellites);
    this.setFrame('icosa');
  }

  /** 機体の形・色を差し替える */
  setFrame(id: FrameId): void {
    this.frame = FRAMES[id];
    this.core.geometry.dispose();
    this.core.geometry = toNeonGeometry(HULLS[id]());
    this.rings.forEach((r, i) => {
      (r.material as THREE.MeshBasicMaterial).color.set(this.frame.ring[i]!).multiplyScalar(1.9);
    });
    const a = this.frame.core;
    const b = hex(this.frame.ring[1], 1);
    for (let i = 0; i < TRAIL_POINTS; i++) {
      const k = Math.pow(1 - i / (TRAIL_POINTS - 1), 1.8);
      // 左端・中央・右端の 3 頂点。中央だけ光らせて縁を柔らかく消す
      for (let c = 0; c < 3; c++) this.trailCol[i * 9 + 3 + c] = (a[c]! * 0.62 * k + b[c]! * 0.5 * (1 - k)) * k;
    }
    this.trail.geometry.getAttribute('color').needsUpdate = true;
  }

  get damageMul(): number {
    return (
      (1 + this.passives.power * PASSIVES.power.perLevel) * (1 + this.limitBreak * 0.05) *
      (1 + this.mods.damage) * this.ctx.drive.damageMul
    );
  }
  get hasteMul(): number {
    return (1 + this.passives.overclock * PASSIVES.overclock.perLevel + this.mods.haste) * this.ctx.drive.hasteMul;
  }
  get moveSpeed(): number {
    const boost = this.ctx.drive.active ? 1.2 : 1;
    return BASE_SPEED * (1 + this.passives.thruster * PASSIVES.thruster.perLevel + this.mods.speed) * boost;
  }
  get magnetRadius(): number {
    return BASE_MAGNET * (1 + this.passives.magnet * PASSIVES.magnet.perLevel + this.mods.magnet);
  }
  get critChance(): number {
    return 0.05 + this.passives.critical * PASSIVES.critical.perLevel + this.mods.crit;
  }
  get alive(): boolean {
    return this.hp > 0;
  }

  reset(frame: FrameId, mods: StatMods, revives: number): void {
    if (this.frame.id !== frame) this.setFrame(frame);
    this.mods = mods;
    this.revives = revives;
    this.x = this.z = this.vx = this.vz = 0;
    this.hp = this.maxHp = Math.max(20, BASE_HP + mods.hp);
    this.level = 1;
    this.xp = 0;
    this.xpNext = xpForLevel(1);
    this.pendingLevels = 0;
    this.invuln = 1;
    this.hurt = 0;
    this.limitBreak = 0;
    this.tiltX = this.tiltZ = 0;
    for (const id of PASSIVE_IDS) this.passives[id] = 0;
    this.history.fill(0);
    this.group.visible = true;
    this.trail.visible = true;
    this.satellites.visible = true;
  }

  addPassive(id: PassiveId): void {
    if (this.passives[id] >= MAX_LEVEL) return;
    this.passives[id]++;
    if (id === 'armor') {
      this.maxHp += PASSIVES.armor.perLevel;
      this.heal(PASSIVES.armor.perLevel);
    }
  }

  addXp(amount: number): void {
    this.xp += amount * (1 + this.mods.xp);
    while (this.xp >= this.xpNext) {
      this.xp -= this.xpNext;
      this.level++;
      this.pendingLevels++;
      this.xpNext = xpForLevel(this.level);
    }
  }

  heal(amount: number): number {
    const before = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + amount);
    return this.hp - before;
  }

  /** 実際にダメージが入ったら true */
  damage(amount: number): boolean {
    if (this.invuln > 0 || !this.alive || this.immortal) return false;
    const { engine, audio, hud, particles, state } = this.ctx;
    const dealt = Math.max(1, Math.round(amount * (1 + this.mods.taken)));
    this.hp = Math.max(0, this.hp - dealt);
    state.run.damageTaken += dealt;
    this.ctx.drive.breakCombo();
    this.invuln = INVULN_TIME;
    this.hurt = 1;
    engine.addShake(Math.min(0.75, 0.38 + amount * 0.012));
    audio.hurt();
    hud.hurt();
    engine.fx.kick(0.03);
    engine.ripple(this.x, this.z, 0.7);
    particles.burst(this.x, 0.9, this.z, hex(0xff3355, 1.5), 14, 8, 0.14);
    particles.ring(this.x, this.z, 0.6, 3.2, 0.35, hex(0xff3355, 1.5), 0.6);
    if (!this.alive) {
      if (this.revives > 0) this.reboot();
      else this.explode();
    }
    return true;
  }

  update(dt: number, mx: number, mz: number): void {
    const speed = this.moveSpeed;
    // 立ち上がりは素早く、離したときは少しだけ滑らせる
    const k = 1 - Math.exp(-(mx || mz ? 16 : 11) * dt);
    this.vx += (mx * speed - this.vx) * k;
    this.vz += (mz * speed - this.vz) * k;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.invuln = Math.max(0, this.invuln - dt);
  }

  render(dt: number, quads: QuadBatch): void {
    this.time += dt;
    const t = this.time;
    this.hurt = Math.max(0, this.hurt - dt * 5);
    if (!this.alive) return;
    const speed = Math.hypot(this.vx, this.vz) / BASE_SPEED;
    const kt = 1 - Math.exp(-10 * dt);
    this.tiltX += ((this.vz / BASE_SPEED) * 0.42 - this.tiltX) * kt;
    this.tiltZ += ((-this.vx / BASE_SPEED) * 0.42 - this.tiltZ) * kt;

    const y = 1.0 + Math.sin(t * 2.4) * 0.08;
    this.group.position.set(this.x, y, this.z);
    this.group.rotation.set(this.tiltX, 0, this.tiltZ);
    this.core.rotation.set(t * 0.7, t * (1.3 + speed), 0);
    this.rings[0]!.rotation.set(Math.PI / 2 + Math.sin(t * 1.7) * 0.5, Math.cos(t * 1.3) * 0.45, t);
    this.rings[1]!.rotation.set(Math.PI / 2 + Math.cos(t * 1.1) * 0.6, Math.sin(t * 1.5) * 0.6, -t);
    const pulse = 1 + Math.sin(t * 6) * 0.1;
    this.heart.scale.setScalar(pulse);

    const blink = this.invuln > 0 && this.hurt <= 0 && Math.sin(t * 46) > 0.2;
    this.group.visible = !blink;
    const c = this.coreMat.uniforms['uColor']!.value as THREE.Vector4;
    const drive = this.ctx.drive.active;
    const tone = drive ? GOLD : this.frame.core;
    c.set(tone[0] + this.hurt * 1.5, tone[1], tone[2], this.hurt);
    this.trailMat.color.setRGB(drive ? 2.4 : 1, drive ? 1.3 : 1, drive ? 0.5 : 1);

    quads.glow(this.x, 0.06, this.z, drive ? 9 : 6.5, tone, drive ? 0.34 : 0.2);
    quads.glow(this.x, y, this.z, 2.6, tone, 0.22);
    if (drive) {
      const r = 3 + Math.sin(t * 9) * 0.15;
      quads.push(QuadMode.Hex, this.x, 0.08, this.z, t * 1.8, r * 2, r * 2, GOLD, 0.75);
      quads.push(QuadMode.Hex, this.x, 0.08, this.z, -t * 1.2, r * 2.7, r * 2.7, GOLD, 0.35);
    }
    this.renderSatellites(t, y, quads);
    this.updateTrail(dt);
  }

  /** 進化した武器の数だけ周回する小さな結晶。育ち具合が見た目で分かる */
  private renderSatellites(t: number, y: number, quads: QuadBatch): void {
    const evolved = this.ctx.weapons.slots.filter((s) => s.evolution);
    this.satellites.begin();
    evolved.forEach((s, i) => {
      const a = t * 2.1 + (i / evolved.length) * Math.PI * 2;
      const x = this.x + Math.cos(a) * 1.75;
      const z = this.z + Math.sin(a) * 1.75;
      const h = y + Math.sin(a * 2) * 0.25;
      this.q.setFromEuler(this.e.set(0, t * 4, 0));
      this.satellites.push(x, h, z, this.q, 0.13, 0.24, 0.13, s.evolution!.glow, 1.2);
      quads.glow(x, h, z, 1.1, s.evolution!.glow, 0.35);
    });
    this.satellites.end();
  }

  private reboot(): void {
    const { particles, engine, audio, cine, enemies } = this.ctx;
    this.revives--;
    this.hp = Math.round(this.maxHp * 0.5);
    this.invuln = 3;
    const c = this.frame.core;
    particles.ring(this.x, this.z, 0.5, 18, 0.9, c, 2);
    particles.flash(this.x, 0.8, this.z, 16, 0.6, c, 1);
    particles.burst(this.x, 1, this.z, c, 70, 16, 0.2);
    engine.ripple(this.x, this.z, 2.2, 24);
    engine.fx.flash(0.5, 0.9, 1, 0.5);
    engine.fx.kick(0.06);
    engine.addShake(0.8);
    // 被弾判定は敵や弾の走査中に起きるので、配列に触る処理は走査が終わってから行う
    particles.later(0, () => {
      enemies.clearBullets();
      enemies.repel(this.x, this.z, 14, 42);
    });
    audio.reboot();
    cine.toast('<span><small>REBOOT</small><b>機体を再起動しました</b></span>', this.frame.color);
    this.ctx.slowMotion(0.25, 0.8);
  }

  private explode(): void {
    const { particles, engine } = this.ctx;
    const CYAN = this.frame.core;
    this.satellites.visible = false;
    engine.ripple(this.x, this.z, 2.4, 20);
    engine.fx.kick(0.08);
    engine.shockAt(this.x, this.z, 0.08);
    this.group.visible = false;
    this.trail.visible = false;
    engine.addShake(1);
    engine.floorPulse(1.6);
    particles.burst(this.x, 1, this.z, CYAN, 90, 16, 0.24);
    particles.burst(this.x, 1, this.z, hex(0xff4fd8, 1.6), 50, 11, 0.2);
    particles.ring(this.x, this.z, 0.5, 16, 1.0, CYAN, 1.8);
    particles.flash(this.x, 0.8, this.z, 14, 0.6, CYAN, 1.2);
  }

  /** 直近の軌跡を進行方向に直交する帯として張り直す */
  private updateTrail(dt: number): void {
    const h = this.history;
    this.trailTimer += dt;
    while (this.trailTimer > 0.014) {
      this.trailTimer -= 0.014;
      h.copyWithin(2, 0, h.length - 2);
      h[0] = this.x;
      h[1] = this.z;
    }
    h[0] = this.x;
    h[1] = this.z;
    let px = 0;
    let pz = 0;
    for (let i = 0; i < TRAIL_POINTS; i++) {
      const a = Math.max(0, i - 1) * 2;
      const b = Math.min(TRAIL_POINTS - 1, i + 1) * 2;
      const dx = h[a]! - h[b]!;
      const dz = h[a + 1]! - h[b + 1]!;
      const len = Math.hypot(dx, dz);
      if (len > 1e-3) {
        px = -dz / len;
        pz = dx / len;
      }
      const w = 0.6 * (1 - i / TRAIL_POINTS);
      const o = i * 9;
      this.trailPos[o] = h[i * 2]! + px * w;
      this.trailPos[o + 1] = 0.55;
      this.trailPos[o + 2] = h[i * 2 + 1]! + pz * w;
      this.trailPos[o + 3] = h[i * 2]!;
      this.trailPos[o + 4] = 0.55;
      this.trailPos[o + 5] = h[i * 2 + 1]!;
      this.trailPos[o + 6] = h[i * 2]! - px * w;
      this.trailPos[o + 7] = 0.55;
      this.trailPos[o + 8] = h[i * 2 + 1]! - pz * w;
    }
    this.trail.geometry.getAttribute('position').needsUpdate = true;
  }
}
