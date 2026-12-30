import type { GameContext } from './context';

const COMBO_WINDOW = 2.4;
const DURATION = 6;
const PER_KILL = 0.014;
/** 1 秒あたりの蓄積上限。終盤の大量撃破でも約 30 秒に 1 回に抑える */
const REFILL = 0.034;
const MILESTONES: readonly number[] = [50, 100, 200, 300, 500, 750, 1000, 1500, 2000, 3000, 4000, 5000];

/** コンボとオーバードライブ（撃破で溜め、任意で解放する一時強化） */
export class Overdrive {
  combo = 0;
  /** コンボが途切れるまでの残り割合 */
  comboLeft = 0;
  gauge = 0;
  private timer = 0;
  private budget = 0;

  constructor(private readonly ctx: GameContext) {}

  get active(): boolean {
    return this.timer > 0;
  }
  get remaining(): number {
    return this.timer / DURATION;
  }
  get ready(): boolean {
    return this.gauge >= 1 && !this.active;
  }
  get damageMul(): number {
    return this.active ? 1.5 : 1;
  }
  get hasteMul(): number {
    return this.active ? 1.5 : 1;
  }
  /** 敵側に流れる時間の速さ */
  get enemyTime(): number {
    return this.active ? 0.45 : 1;
  }

  reset(): void {
    this.combo = 0;
    this.comboLeft = 0;
    this.gauge = 0;
    this.timer = 0;
    this.budget = 0.08;
  }

  onKill(bonus = 0): void {
    const { state, player, cine } = this.ctx;
    this.combo++;
    this.comboLeft = 1;
    const best = this.combo > state.run.maxCombo;
    if (best) state.run.maxCombo = this.combo;
    // 節目の報酬は 1 プレイにつき 1 度ずつ
    if (best && MILESTONES.includes(this.combo)) {
      const cores = this.combo >= 1000 ? 5 : this.combo >= 300 ? 3 : 1;
      if (state.recording) state.run.cores += cores;
      cine.combo(this.combo, cores);
    }
    if (this.active) return;
    const gain = Math.min(this.budget, PER_KILL * (1 + player.mods.drive));
    this.budget -= gain;
    const before = this.gauge;
    this.gauge = Math.min(1, this.gauge + gain + bonus);
    if (before < 1 && this.gauge >= 1) this.ctx.audio.driveReady();
  }

  /** 被弾するとコンボは途切れる */
  breakCombo(): void {
    this.combo = 0;
    this.comboLeft = 0;
  }

  activate(): boolean {
    if (!this.ready || !this.ctx.player.alive) return false;
    const { player, engine, particles, audio, state, save, hud } = this.ctx;
    this.gauge = 0;
    this.timer = DURATION;
    player.invuln = Math.max(player.invuln, 1);
    if (state.recording) save.totals.overdrives++;
    const gold = [2.4, 1.5, 0.35] as const;
    particles.ring(player.x, player.z, 0.5, 20, 0.7, gold, 0.9, 0.75);
    particles.ring(player.x, player.z, 0.5, 11, 0.55, player.frame.core, 0.6, 0.6);
    particles.burst(player.x, 1, player.z, gold, 60, 18, 0.18);
    particles.flash(player.x, 0.6, player.z, 10, 0.35, gold, 0.55);
    engine.ripple(player.x, player.z, 1.6, 26);
    engine.floorPulse(0.8);
    engine.fx.kick(0.035);
    engine.fx.shock(0.5, 0.5, 0.05);
    engine.fx.flash(1, 0.7, 0.3, 0.16);
    engine.addShake(0.4);
    audio.overdrive();
    hud.driveFlash();
    // 近くの敵弾を消し、敵を弾き飛ばして仕切り直す
    this.ctx.enemies.clearBulletsNear(player.x, player.z, 12);
    this.ctx.enemies.repel(player.x, player.z, 9, 26);
    return true;
  }

  update(dt: number): void {
    this.budget = Math.min(0.09, this.budget + REFILL * (1 + this.ctx.player.mods.drive) * dt);
    if (this.timer > 0) {
      this.timer -= dt;
      if (this.timer <= 0) this.ctx.audio.driveEnd();
    }
    if (this.combo > 0) {
      this.comboLeft -= dt / COMBO_WINDOW;
      if (this.comboLeft <= 0) {
        this.breakCombo();
      }
    }
  }
}
