import { hex, type RGB } from '../core/neon';
import type { WeaponId } from './weapons';

// ───────────────────────── 能力補正 ─────────────────────────

/** 機体とラボが与える補正。hp 以外は「1 に足す割合」 */
export interface StatMods {
  damage: number;
  haste: number;
  speed: number;
  magnet: number;
  crit: number;
  hp: number;
  xp: number;
  /** 被ダメージ */
  taken: number;
  /** オーバードライブの溜まりやすさ */
  drive: number;
  /** LUCKY と宝箱の出やすさ */
  luck: number;
}

export const ZERO_MODS: Readonly<StatMods> = {
  damage: 0, haste: 0, speed: 0, magnet: 0, crit: 0, hp: 0, xp: 0, taken: 0, drive: 0, luck: 0,
};

// ───────────────────────── 機体 ─────────────────────────

export type FrameId = 'icosa' | 'volt' | 'bastion' | 'cyclo' | 'nova' | 'spectra';

export interface FrameDef {
  id: FrameId;
  name: string;
  weapon: WeaponId;
  color: string;
  core: RGB;
  ring: readonly [number, number];
  trait: readonly string[];
  mods: Partial<StatMods>;
  /** 解放に必要な実績。null は最初から使える */
  unlock: AchievementId | null;
}

export const FRAMES: Record<FrameId, FrameDef> = {
  icosa: {
    id: 'icosa', name: 'イコサ', weapon: 'pulse', color: '#35e6ff', core: hex(0x3de8ff, 1.6), ring: [0x3de8ff, 0xff4fd8],
    trait: ['獲得XP +10%', '扱いやすい標準機'], mods: { xp: 0.1 }, unlock: null,
  },
  volt: {
    id: 'volt', name: 'ヴォルト', weapon: 'lightning', color: '#b18cff', core: hex(0xa27bff, 1.9), ring: [0xb18cff, 0x6ff0ff],
    trait: ['移動速度 +15%、クリティカル +10%', '最大HP −30'], mods: { speed: 0.15, crit: 0.1, hp: -30 }, unlock: 'survive3',
  },
  bastion: {
    id: 'bastion', name: 'バスティオン', weapon: 'shockwave', color: '#ff6ad5', core: hex(0xff4fc8, 1.5), ring: [0xff6ad5, 0xffd76a],
    trait: ['最大HP +60、被ダメージ −20%', '移動速度 −10%'], mods: { hp: 60, taken: -0.2, speed: -0.1 }, unlock: 'midboss',
  },
  cyclo: {
    id: 'cyclo', name: 'サイクロ', weapon: 'orbital', color: '#4dffb8', core: hex(0x3dffb0, 1.5), ring: [0x4dffb8, 0x35e6ff],
    trait: ['攻撃速度 +10%、回収範囲 +30%', '最大HP −10'], mods: { haste: 0.1, magnet: 0.3, hp: -10 }, unlock: 'evolve1',
  },
  nova: {
    id: 'nova', name: 'ノヴァ', weapon: 'missile', color: '#ff9a3d', core: hex(0xff8a26, 1.7), ring: [0xff9a3d, 0xff4060],
    trait: ['攻撃力 +15%', '最大HP −20'], mods: { damage: 0.15, hp: -20 }, unlock: 'kills5000',
  },
  spectra: {
    id: 'spectra', name: 'スペクトラ', weapon: 'laser', color: '#fff27a', core: hex(0xffe04a, 1.4), ring: [0xfff27a, 0xff6ad5],
    trait: ['ドライブ蓄積 +50%、幸運 +10%', '最大HP −20'], mods: { drive: 0.5, luck: 0.1, hp: -20 }, unlock: 'clear',
  },
};
export const FRAME_IDS = Object.keys(FRAMES) as FrameId[];

// ───────────────────────── ラボ ─────────────────────────

export type LabId =
  | 'attack' | 'hull' | 'thrust' | 'collect' | 'analyze' | 'mining' | 'drive' | 'luck' | 'reroll' | 'banish' | 'reboot';

export interface LabDef {
  id: LabId;
  name: string;
  desc: string;
  max: number;
  /** レベル n → n+1 の費用は cost × (n + 1) */
  cost: number;
  mods?: Partial<StatMods>;
}

export const LAB: Record<LabId, LabDef> = {
  attack: { id: 'attack', name: '攻撃プロトコル', desc: '攻撃力 +4%', max: 5, cost: 60, mods: { damage: 0.04 } },
  hull: { id: 'hull', name: '装甲外殻', desc: '最大HP +10', max: 5, cost: 45, mods: { hp: 10 } },
  thrust: { id: 'thrust', name: '推進効率', desc: '移動速度 +2%', max: 5, cost: 45, mods: { speed: 0.02 } },
  collect: { id: 'collect', name: '収集フィールド', desc: '回収範囲 +8%', max: 5, cost: 35, mods: { magnet: 0.08 } },
  analyze: { id: 'analyze', name: '解析効率', desc: '獲得XP +4%', max: 5, cost: 55, mods: { xp: 0.04 } },
  mining: { id: 'mining', name: 'コア採掘', desc: '獲得コア +8%', max: 5, cost: 50 },
  drive: { id: 'drive', name: 'ドライブ増幅', desc: 'オーバードライブ蓄積 +10%', max: 3, cost: 70, mods: { drive: 0.1 } },
  luck: { id: 'luck', name: '確率干渉', desc: 'LUCKY とキャッシュの当たり率アップ', max: 3, cost: 80, mods: { luck: 0.05 } },
  reroll: { id: 'reroll', name: 'リロール', desc: '強化の引き直し +1回', max: 3, cost: 90 },
  banish: { id: 'banish', name: '除外', desc: '強化を候補から除外 +1回', max: 3, cost: 70 },
  reboot: { id: 'reboot', name: 'リブート', desc: '1プレイに1度だけ復活する', max: 1, cost: 600 },
};
export const LAB_IDS = Object.keys(LAB) as LabId[];

export function labCost(id: LabId, level: number): number {
  return LAB[id].cost * (level + 1);
}

/** level までに支払った合計（払い戻し用） */
export function labSpent(id: LabId, level: number): number {
  return (LAB[id].cost * level * (level + 1)) / 2;
}

// ───────────────────────── ハザード ─────────────────────────

export interface HazardMods {
  hp: number;
  speed: number;
  spawn: number;
  bossHp: number;
  bossRate: number;
  damage: number;
}

export interface HazardDef {
  name: string;
  /** その段階で新たに加わる条件 */
  adds: string;
  /** 序盤・中盤・後半・終盤の床の配色 */
  themes: readonly (readonly [number, number])[];
}

export const HAZARDS: readonly HazardDef[] = [
  { name: 'STANDARD', adds: '標準難度', themes: [[0x12d6ff, 0x4a5cff], [0x3a8cff, 0x9a3cff], [0xa53cff, 0xff3ca8], [0xff3ca8, 0xff5a2a]] },
  { name: 'EMERALD', adds: '敵のHP +40%', themes: [[0x18f0a0, 0x1a8cff], [0x10d0b0, 0x4a6cff], [0x20c8ff, 0x7a4cff], [0x7a5cff, 0xff4fa0]] },
  { name: 'VIOLET', adds: '敵の移動速度 +12%', themes: [[0x8a5cff, 0x2a6cff], [0xa04cff, 0xff3cd0], [0xd03cff, 0xff3c80], [0xff3c90, 0xff7a2a]] },
  { name: 'AMBER', adds: '敵の出現数 +25%', themes: [[0xffa81e, 0xff4a5c], [0xff8a1e, 0xd03cff], [0xff5a3c, 0xa03cff], [0xff3c5a, 0xffb01e]] },
  { name: 'CRIMSON', adds: 'ボスのHP +80%、弾幕強化', themes: [[0xff2d4e, 0x5a2cff], [0xff2d6e, 0x8a2cff], [0xff2d2d, 0xff2dc0], [0xff4a1e, 0xffc01e]] },
  { name: 'VOID', adds: '敵のHPがさらに +60%、受けるダメージ +50%', themes: [[0xb8d0ff, 0x3a4c8c], [0xd0d8ff, 0x6a3cff], [0xe8d8ff, 0xff3c90], [0xffffff, 0xff2d4e]] },
];
export const MAX_HAZARD = HAZARDS.length - 1;

export function hazardMods(level: number): HazardMods {
  return {
    hp: level >= 5 ? 2.24 : level >= 1 ? 1.4 : 1,
    speed: level >= 2 ? 1.12 : 1,
    spawn: level >= 3 ? 1.25 : 1,
    bossHp: level >= 4 ? 1.8 : 1,
    bossRate: level >= 4 ? 1.25 : 1,
    damage: level >= 5 ? 1.5 : 1,
  };
}

export const hazardScore = (level: number): number => 1 + level * 0.2;
export const hazardCores = (level: number): number => 1 + level * 0.3;

// ───────────────────────── 実績 ─────────────────────────

export type AchievementId =
  | 'kills500' | 'kills5000' | 'kills30000' | 'kills100000'
  | 'survive3' | 'clear' | 'survive8' | 'survive12'
  | 'level20' | 'level35' | 'level50'
  | 'combo100' | 'combo500' | 'combo1500'
  | 'evolve1' | 'evolve3' | 'evolveAll'
  | 'midboss' | 'finalkill' | 'bosses25'
  | 'untouched' | 'minimal' | 'drive20' | 'cache10' | 'cache5'
  | 'frames' | 'hazard1' | 'hazard5';

/** 判定に渡す読み取り専用の状態 */
export interface AchievementView {
  kills: number;
  clears: number;
  bosses: number;
  overdrives: number;
  caches: number;
  evolved: number;
  framesCleared: number;
  hazardCleared: number;
  run: {
    time: number;
    level: number;
    maxCombo: number;
    evolutions: number;
    midBoss: boolean;
    finalBoss: boolean;
    cleared: boolean;
    damageTaken: number;
    weapons: number;
    bestCache: number;
  };
}

export interface AchievementDef {
  name: string;
  desc: string;
  reward: number;
  test(v: AchievementView): boolean;
}

export const ACHIEVEMENTS: Record<AchievementId, AchievementDef> = {
  survive3: { name: '三分間の証明', desc: '3分間生き延びる', reward: 40, test: (v) => v.run.time >= 180 },
  midboss: { name: '番人を超えて', desc: '中ボスを撃破する', reward: 50, test: (v) => v.run.midBoss },
  evolve1: { name: '最初の進化', desc: '武器を進化させる', reward: 50, test: (v) => v.evolved >= 1 },
  clear: { name: '生還', desc: '5分間を生き延びるか、最終ボスを倒す', reward: 120, test: (v) => v.clears >= 1 },
  finalkill: { name: '特異点の終わり', desc: '最終ボスを撃破する', reward: 150, test: (v) => v.run.finalBoss },
  kills500: { name: '掃討開始', desc: '累計500体を撃破', reward: 20, test: (v) => v.kills >= 500 },
  kills5000: { name: '掃討部隊', desc: '累計5,000体を撃破', reward: 60, test: (v) => v.kills >= 5000 },
  kills30000: { name: '幾何学の天敵', desc: '累計30,000体を撃破', reward: 150, test: (v) => v.kills >= 30000 },
  kills100000: { name: '零点', desc: '累計100,000体を撃破', reward: 400, test: (v) => v.kills >= 100000 },
  level20: { name: '成長曲線', desc: 'レベル20に到達', reward: 30, test: (v) => v.run.level >= 20 },
  level35: { name: '指数関数', desc: 'レベル35に到達', reward: 70, test: (v) => v.run.level >= 35 },
  level50: { name: '漸近線の先へ', desc: 'レベル50に到達', reward: 160, test: (v) => v.run.level >= 50 },
  combo100: { name: 'チェイン', desc: '100コンボを達成', reward: 20, test: (v) => v.run.maxCombo >= 100 },
  combo500: { name: 'カスケード', desc: '500コンボを達成', reward: 60, test: (v) => v.run.maxCombo >= 500 },
  combo1500: { name: '無限級数', desc: '1,500コンボを達成（被弾で途切れる）', reward: 180, test: (v) => v.run.maxCombo >= 1500 },
  evolve3: { name: '三重進化', desc: '1プレイで武器を3種進化させる', reward: 100, test: (v) => v.run.evolutions >= 3 },
  evolveAll: { name: '系統樹', desc: '6種の進化武器をすべて発見', reward: 200, test: (v) => v.evolved >= 6 },
  drive20: { name: '限界駆動', desc: 'オーバードライブを累計20回発動', reward: 60, test: (v) => v.overdrives >= 20 },
  cache10: { name: '発掘者', desc: 'データキャッシュを累計10個開ける', reward: 60, test: (v) => v.caches >= 10 },
  cache5: { name: '特異値', desc: '強化が5個入ったキャッシュを引く', reward: 100, test: (v) => v.run.bestCache >= 5 },
  bosses25: { name: 'ボスハンター', desc: 'エリートとボスを累計25体撃破', reward: 120, test: (v) => v.bosses >= 25 },
  untouched: { name: '接触なし', desc: '被弾せずに90秒を迎える', reward: 80, test: (v) => v.run.time >= 90 && v.run.damageTaken === 0 },
  minimal: { name: '最小構成', desc: '武器3種以下でクリア', reward: 150, test: (v) => v.run.cleared && v.run.weapons <= 3 },
  survive8: { name: '限界の外側', desc: 'エンドレスで8分に到達', reward: 150, test: (v) => v.run.time >= 480 },
  survive12: { name: '収束しない夜', desc: 'エンドレスで12分に到達', reward: 300, test: (v) => v.run.time >= 720 },
  frames: { name: '全機帰還', desc: 'すべての機体でクリア', reward: 400, test: (v) => v.framesCleared >= 6 },
  hazard1: { name: '危険域へ', desc: 'ハザード1をクリア', reward: 100, test: (v) => v.hazardCleared >= 1 },
  hazard5: { name: '虚空の支配者', desc: 'ハザード5をクリア', reward: 500, test: (v) => v.hazardCleared >= 5 },
};
export const ACHIEVEMENT_IDS = Object.keys(ACHIEVEMENTS) as AchievementId[];

// ───────────────────────── 結果ランク ─────────────────────────

const RANKS: readonly (readonly [number, string])[] = [
  [65000, 'SS'], [45000, 'S'], [32000, 'A'], [16000, 'B'], [7000, 'C'],
];

export function rankOf(score: number): string {
  return RANKS.find(([min]) => score >= min)?.[1] ?? 'D';
}
