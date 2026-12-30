import { hex, type RGB } from '../core/neon';

export type MobType = 'chaser' | 'swarm' | 'tank' | 'shooter' | 'lancer' | 'splitter' | 'shard';
export type EnemyType = MobType | 'boss';
export type BossRank = 'elite' | 'mid' | 'final';

export interface EnemyDef {
  hp: number;
  speed: number;
  radius: number;
  damage: number;
  xp: number;
  /** ノックバック耐性 0〜1 */
  resist: number;
  color: RGB;
}

export const ENEMIES: Record<MobType, EnemyDef> = {
  chaser: { hp: 10, speed: 3.3, radius: 0.62, damage: 8, xp: 1, resist: 0, color: hex(0xff2440, 1.35) },
  swarm: { hp: 6, speed: 5.2, radius: 0.4, damage: 5, xp: 1, resist: 0, color: hex(0xffd21f, 1.05) },
  tank: { hp: 95, speed: 1.95, radius: 1.25, damage: 18, xp: 12, resist: 0.85, color: hex(0xa033ff, 1.7) },
  shooter: { hp: 26, speed: 3.0, radius: 0.72, damage: 9, xp: 3, resist: 0.3, color: hex(0xff7a14, 1.35) },
  lancer: { hp: 30, speed: 3.6, radius: 0.7, damage: 14, xp: 4, resist: 0.4, color: hex(0xa8ff2e, 1.1) },
  splitter: { hp: 42, speed: 2.7, radius: 0.95, damage: 12, xp: 3, resist: 0.35, color: hex(0xff3d9a, 1.4) },
  shard: { hp: 9, speed: 4.6, radius: 0.42, damage: 6, xp: 1, resist: 0, color: hex(0xff6ab0, 1.2) },
};

export interface BossDef {
  name: string;
  hp: number;
  speed: number;
  radius: number;
  scale: number;
  damage: number;
  xp: number;
}

export const BOSSES: Record<BossRank, BossDef> = {
  elite: { name: 'ELITE FRAGMENT', hp: 2200, speed: 3.0, radius: 1.5, scale: 0.75, damage: 18, xp: 60 },
  mid: { name: 'OCTAGRAM WARDEN', hp: 3600, speed: 2.9, radius: 2.1, scale: 1.1, damage: 22, xp: 140 },
  final: { name: 'SINGULARITY PRIME', hp: 30000, speed: 3.3, radius: 3.0, scale: 1.65, damage: 28, xp: 400 },
};

export interface WaveSegment {
  from: number;
  /** 1 秒あたりの出現数（区間内で線形補間） */
  rate: readonly [number, number];
  cap: number;
  mix: Partial<Record<MobType, number>>;
}

export const RUN_LENGTH = 300;

export const WAVES: readonly WaveSegment[] = [
  { from: 0, rate: [1.7, 2.8], cap: 45, mix: { chaser: 1 } },
  { from: 30, rate: [2.8, 4.6], cap: 80, mix: { chaser: 6, swarm: 1 } },
  { from: 60, rate: [5, 7.5], cap: 150, mix: { chaser: 5, swarm: 3, shooter: 0.6 } },
  { from: 105, rate: [8, 11], cap: 210, mix: { chaser: 5, swarm: 4, shooter: 0.8, tank: 0.15, lancer: 0.3 } },
  { from: 150, rate: [7, 12], cap: 220, mix: { chaser: 5, swarm: 3, shooter: 0.6, tank: 0.4, lancer: 0.4, splitter: 0.4 } },
  { from: 180, rate: [14, 21], cap: 300, mix: { chaser: 6, swarm: 4, shooter: 0.7, tank: 0.8, lancer: 0.5, splitter: 0.9 } },
  { from: 225, rate: [24, 34], cap: 380, mix: { chaser: 6, swarm: 6, shooter: 0.8, tank: 1.1, lancer: 0.6, splitter: 1.2 } },
  { from: 270, rate: [20, 28], cap: 350, mix: { chaser: 6, swarm: 5, shooter: 0.5, tank: 0.8, lancer: 0.5, splitter: 1 } },
  { from: 300, rate: [30, 42], cap: 440, mix: { chaser: 6, swarm: 6, shooter: 1, tank: 1.6, lancer: 0.8, splitter: 1.6 } },
];

export type WaveEvent =
  | { at: number; kind: 'ring'; mob: MobType; count: number; label?: string }
  | { at: number; kind: 'rush'; mob: MobType; count: number; label?: string }
  | { at: number; kind: 'boss'; rank: BossRank }
  | { at: number; kind: 'message'; label: string };

export const EVENTS: readonly WaveEvent[] = [
  { at: 42, kind: 'rush', mob: 'swarm', count: 14 },
  { at: 66, kind: 'ring', mob: 'swarm', count: 26, label: 'スウォーム包囲' },
  { at: 84, kind: 'rush', mob: 'chaser', count: 20 },
  { at: 92, kind: 'boss', rank: 'elite' },
  { at: 108, kind: 'ring', mob: 'swarm', count: 36, label: 'スウォーム包囲' },
  { at: 122, kind: 'rush', mob: 'shooter', count: 6, label: 'シューター編隊' },
  { at: 136, kind: 'rush', mob: 'swarm', count: 36 },
  { at: 150, kind: 'boss', rank: 'mid' },
  { at: 174, kind: 'rush', mob: 'lancer', count: 7, label: 'ランサー突撃' },
  { at: 182, kind: 'message', label: '敵の攻勢が激化' },
  { at: 190, kind: 'ring', mob: 'chaser', count: 40, label: '全方位包囲' },
  { at: 206, kind: 'rush', mob: 'tank', count: 8, label: 'タンク部隊' },
  { at: 212, kind: 'rush', mob: 'splitter', count: 12, label: 'スプリッター増殖' },
  { at: 220, kind: 'boss', rank: 'elite' },
  { at: 232, kind: 'ring', mob: 'swarm', count: 60, label: 'スウォーム包囲' },
  { at: 248, kind: 'rush', mob: 'tank', count: 12, label: 'タンク部隊' },
  { at: 258, kind: 'ring', mob: 'chaser', count: 54, label: '全方位包囲' },
  { at: 270, kind: 'boss', rank: 'final' },
];

export function segmentAt(t: number): { seg: WaveSegment; rate: number } {
  let i = WAVES.length - 1;
  while (i > 0 && WAVES[i]!.from > t) i--;
  const seg = WAVES[i]!;
  const end = WAVES[i + 1]?.from ?? seg.from + 180;
  const k = Math.min(1, (t - seg.from) / (end - seg.from));
  return { seg, rate: seg.rate[0] + (seg.rate[1] - seg.rate[0]) * k };
}

/** 経過時間による HP 倍率。5 分以降（エンドレス）は加速する */
export function hpScale(t: number): number {
  const m = t / 60;
  const over = Math.max(0, m - 5);
  return 1 + m * 0.65 + m * m * 0.3 + over * over * 1.1 + over * 1.5;
}

export function damageScale(t: number): number {
  const m = t / 60;
  return 1 + m * 0.1 + Math.max(0, m - 5) * 0.22;
}
