import * as THREE from 'three';
import { hex, neonMaterial, toNeonGeometry, type QuadBatch, type RGB } from '../core/neon';
import { MAX_LEVEL, PASSIVES, PASSIVE_IDS, type PassiveId } from '../data/weapons';
import type { GameContext } from './context';

const BASE_SPEED = 7.4;
const BASE_HP = 100;
const BASE_MAGNET = 3.4;
const INVULN_TIME = 0.65;
const TRAIL_POINTS = 26;
const CYAN: RGB = hex(0x3de8ff, 1.6);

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

  private readonly group = new THREE.Group();
  private readonly core: THREE.Mesh;
  private readonly heart: THREE.Mesh;
  private readonly rings: THREE.Mesh[] = [];
  private readonly coreMat = neonMaterial({ fill: 0.8, edgeWidth: 2.2 });
  private readonly trail: THREE.Mesh;
  private readonly trailPos = new Float32Array(TRAIL_POINTS * 9);
  private readonly history = new Float32Array(TRAIL_POINTS * 2);
  private trailTimer = 0;
  private time = 0;
  private tiltX = 0;
  private tiltZ = 0;
  private hurt = 0;

  constructor(private readonly ctx: GameContext) {
    this.passives = Object.fromEntries(PASSIVE_IDS.map((id) => [id, 0])) as Record<PassiveId, number>;
    this.core = new THREE.Mesh(toNeonGeometry(new THREE.IcosahedronGeometry(0.62, 0)), this.coreMat);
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
    const col = new Float32Array(TRAIL_POINTS * 9);
    const idx: number[] = [];
    for (let i = 0; i < TRAIL_POINTS; i++) {
      const k = Math.pow(1 - i / (TRAIL_POINTS - 1), 1.8);
      // 左端・中央・右端の 3 頂点。中央だけ光らせて縁を柔らかく消す
      col[i * 9 + 3] = (0.05 + (1 - k) * 0.6) * k;
      col[i * 9 + 4] = 0.8 * k * k;
      col[i * 9 + 5] = 1.2 * k;
      if (i < TRAIL_POINTS - 1) {
        const a = i * 3;
        for (const o of [a, a + 1]) idx.push(o, o + 1, o + 3, o + 1, o + 4, o + 3);
      }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx);
    this.trail = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        vertexColors: true, blending: THREE.AdditiveBlending, transparent: true,
        depthWrite: false, side: THREE.DoubleSide, fog: false,
      }),
    );
    this.trail.frustumCulled = false;
    this.trail.renderOrder = 1;
    ctx.engine.scene.add(this.trail);
  }

  get damageMul(): number {
    return (1 + this.passives.power * PASSIVES.power.perLevel) * (1 + this.limitBreak * 0.05);
  }
  get hasteMul(): number {
    return 1 + this.passives.overclock * PASSIVES.overclock.perLevel;
  }
  get moveSpeed(): number {
    return BASE_SPEED * (1 + this.passives.thruster * PASSIVES.thruster.perLevel);
  }
  get magnetRadius(): number {
    return BASE_MAGNET * (1 + this.passives.magnet * PASSIVES.magnet.perLevel);
  }
  get critChance(): number {
    return 0.05 + this.passives.critical * PASSIVES.critical.perLevel;
  }
  get alive(): boolean {
    return this.hp > 0;
  }

  reset(): void {
    this.x = this.z = this.vx = this.vz = 0;
    this.hp = this.maxHp = BASE_HP;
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
    this.xp += amount;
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
    const { engine, audio, hud, particles } = this.ctx;
    this.hp = Math.max(0, this.hp - Math.round(amount));
    this.invuln = INVULN_TIME;
    this.hurt = 1;
    engine.addShake(Math.min(0.75, 0.38 + amount * 0.012));
    audio.hurt();
    hud.hurt();
    particles.burst(this.x, 0.9, this.z, hex(0xff3355, 1.5), 14, 8, 0.14);
    particles.ring(this.x, this.z, 0.6, 3.2, 0.35, hex(0xff3355, 1.5), 0.6);
    if (!this.alive) this.explode();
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
    c.set(CYAN[0] + this.hurt * 1.5, CYAN[1], CYAN[2], this.hurt);

    quads.glow(this.x, 0.06, this.z, 6.5, CYAN, 0.2);
    quads.glow(this.x, y, this.z, 2.6, CYAN, 0.22);
    this.updateTrail(dt);
  }

  private explode(): void {
    const { particles, engine } = this.ctx;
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
