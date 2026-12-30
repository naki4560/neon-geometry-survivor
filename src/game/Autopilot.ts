import type { GameContext } from './context';

const DIRS = 16;

/**
 * タイトル画面のデモプレイを動かす簡易 AI。
 * 16 方向を採点し「敵弾と敵から離れつつジェムを拾う」方向を選ぶ。
 */
export class Autopilot {
  readonly move = { x: 0, y: 0 };
  private timer = 0;
  private dir = 0;

  update(dt: number, ctx: GameContext): void {
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = 0.1;
      this.dir = this.choose(ctx);
    }
    const k = 1 - Math.exp(-10 * dt);
    this.move.x += (Math.cos(this.dir) - this.move.x) * k;
    this.move.y += (Math.sin(this.dir) - this.move.y) * k;
  }

  private choose({ player, enemies, gems }: GameContext): number {
    let best = this.dir;
    let bestScore = -Infinity;
    for (let i = 0; i < DIRS; i++) {
      const a = (i / DIRS) * Math.PI * 2;
      const cx = Math.cos(a);
      const cz = Math.sin(a);
      let score = Math.cos(a - this.dir) * 0.6;
      for (const look of [1.4, 3.4]) {
        const px = player.x + cx * look;
        const pz = player.z + cz * look;
        for (const e of enemies.active) {
          if (!e.alive) continue;
          const d = Math.hypot(e.x - px, e.z - pz) - e.radius;
          if (d < 4.5) score -= (e.boss ? 14 : 3) / (0.35 + Math.max(0, d));
        }
        for (const b of enemies.bullets) {
          const t = look / player.moveSpeed;
          const d = Math.hypot(b.x + b.vx * t - px, b.z + b.vz * t - pz);
          if (d < 1.6) score -= 5 / (0.3 + d);
        }
        for (const g of gems.list) {
          const d = Math.hypot(g.x - px, g.z - pz);
          if (d < 14) score += (g.kind === 'xp' ? 1.3 : g.kind === 'cache' ? 14 : 6) / (1 + d);
        }
      }
      if (score > bestScore) {
        bestScore = score;
        best = a;
      }
    }
    return best;
  }
}
