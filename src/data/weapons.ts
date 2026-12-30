import { hex, type RGB } from '../core/neon';

export type WeaponId = 'pulse' | 'orbital' | 'lightning' | 'shockwave' | 'missile' | 'laser';
export type EvolutionId = 'hyperstream' | 'deathcyclone' | 'novabarrage' | 'tempest' | 'gravity' | 'spectrum';
export type PassiveId = 'power' | 'overclock' | 'thruster' | 'magnet' | 'armor' | 'critical';
/** ダメージ統計のキー。進化前後は別集計にする */
export type DamageSource = WeaponId | EvolutionId;

export const MAX_LEVEL = 5;

/** 各レベルの数値。意味は武器ごとに WeaponSystem が解釈する */
export interface WeaponStats {
  damage: number;
  /** 弾数・枚数・落雷本数・発射数・ビーム本数 */
  count: number;
  /** 発動間隔（秒） */
  interval: number;
  /** 軌道半径・波の最大半径・爆発半径・ビーム幅 */
  radius: number;
  /** 貫通数 / 連鎖数 */
  pierce: number;
  /** 持続時間（秒） */
  duration: number;
  /** 弾速 / 角速度 */
  speed: number;
}

export interface WeaponDef {
  id: WeaponId;
  name: string;
  color: string;
  glow: RGB;
  /** レベル n になるときの説明 (index = n-1) */
  desc: readonly string[];
  levels: readonly WeaponStats[];
}

export interface EvolutionDef {
  id: EvolutionId;
  name: string;
  base: WeaponId;
  requires: PassiveId;
  color: string;
  glow: RGB;
  desc: string;
  stats: WeaponStats;
}

export interface PassiveDef {
  id: PassiveId;
  name: string;
  color: string;
  desc: string;
  /** 1 レベルあたりの増分 */
  perLevel: number;
}

const L = (
  damage: number, count: number, interval: number, radius: number,
  pierce: number, duration: number, speed: number,
): WeaponStats => ({ damage, count, interval, radius, pierce, duration, speed });

export const WEAPONS: Record<WeaponId, WeaponDef> = {
  pulse: {
    id: 'pulse',
    name: 'パルスボルト',
    color: '#35e6ff',
    glow: hex(0x35e6ff, 1.5),
    desc: [
      '最も近い敵へ高速の発光弾を撃つ',
      '弾数 +1、連射速度アップ',
      'ダメージ増加、敵を1体貫通',
      '弾数 +1、連射速度アップ',
      '弾数 +1、貫通 +1、ダメージ増加',
    ],
    levels: [
      L(10, 1, 0.5, 0.35, 0, 1.1, 30),
      L(10, 2, 0.45, 0.35, 0, 1.1, 30),
      L(13, 2, 0.4, 0.38, 1, 1.1, 32),
      L(14, 3, 0.35, 0.38, 1, 1.1, 33),
      L(17, 4, 0.3, 0.42, 2, 1.1, 34),
    ],
  },
  orbital: {
    id: 'orbital',
    name: 'オービタルブレード',
    color: '#4dffb8',
    glow: hex(0x3dffb0, 1.4),
    desc: [
      '周囲を回る光の刃を一定時間展開する',
      '刃 +1、回転速度アップ',
      '回転半径とダメージが増加',
      '刃 +1、展開時間が延長',
      '刃 +1、半径と回転速度が増加',
    ],
    levels: [
      L(10, 2, 2.2, 3.3, 0, 3.6, 3.4),
      L(12, 3, 2.1, 3.5, 0, 3.8, 3.9),
      L(16, 3, 2.0, 4.1, 0, 4.0, 4.2),
      L(20, 4, 1.8, 4.3, 0, 4.8, 4.5),
      L(25, 5, 1.6, 4.9, 0, 5.4, 5.0),
    ],
  },
  lightning: {
    id: 'lightning',
    name: 'チェーンライトニング',
    color: '#b18cff',
    glow: hex(0xa27bff, 1.8),
    desc: [
      'ランダムな敵に落雷し、近くの敵へ連鎖する',
      '連鎖数 +1、ダメージ増加',
      '落雷 +1',
      '連鎖数 +2、発動間隔を短縮',
      '落雷 +1、ダメージが大きく増加',
    ],
    levels: [
      L(15, 1, 1.7, 5.0, 3, 0, 0),
      L(19, 1, 1.6, 5.2, 4, 0, 0),
      L(21, 2, 1.5, 5.4, 4, 0, 0),
      L(25, 2, 1.25, 5.8, 6, 0, 0),
      L(33, 3, 1.1, 6.2, 7, 0, 0),
    ],
  },
  shockwave: {
    id: 'shockwave',
    name: 'ショックウェーブ',
    color: '#ff6ad5',
    glow: hex(0xff4fc8, 1.4),
    desc: [
      '拡大するリングで周囲の敵を弾き飛ばす',
      '範囲とダメージが増加',
      '発動間隔を短縮',
      '範囲とノックバックが増加',
      'リングが2連続で広がる',
    ],
    levels: [
      L(14, 1, 3.2, 5.2, 0, 0, 13),
      L(19, 1, 3.0, 6.2, 0, 0, 14),
      L(24, 1, 2.5, 6.8, 0, 0, 15),
      L(30, 1, 2.3, 8.0, 0, 0, 16),
      L(36, 2, 2.1, 9.0, 0, 0, 17),
    ],
  },
  missile: {
    id: 'missile',
    name: 'ホーミングミサイル',
    color: '#ff9a3d',
    glow: hex(0xff8a26, 1.6),
    desc: [
      '敵を追尾し、着弾すると爆発する',
      '発射数 +1',
      '爆発範囲とダメージが増加',
      '発射数 +1、発動間隔を短縮',
      '発射数 +1、爆発範囲が拡大',
    ],
    levels: [
      L(24, 1, 1.9, 2.3, 0, 4, 15),
      L(26, 2, 1.8, 2.3, 0, 4, 15),
      L(34, 2, 1.7, 2.8, 0, 4, 16),
      L(38, 3, 1.45, 2.9, 0, 4, 17),
      L(46, 4, 1.35, 3.3, 0, 4, 18),
    ],
  },
  laser: {
    id: 'laser',
    name: 'プリズムレーザー',
    color: '#fff27a',
    glow: hex(0xffe04a, 1.3),
    desc: [
      '敵が最も密集した方向へ貫通ビームを照射する',
      'ビーム幅とダメージが増加',
      '照射時間が延長',
      '発動間隔を短縮、ダメージ増加',
      '後方にも同時照射する',
    ],
    // damage は 0.1 秒ごとの 1 ヒット分
    levels: [
      L(6, 1, 4.6, 1.3, 0, 0.9, 0),
      L(8, 1, 4.4, 1.7, 0, 1.0, 0),
      L(9, 1, 4.2, 1.8, 0, 1.4, 0),
      L(12, 1, 3.6, 2.1, 0, 1.5, 0),
      L(15, 2, 3.4, 2.4, 0, 1.7, 0),
    ],
  },
};

export const EVOLUTIONS: Record<EvolutionId, EvolutionDef> = {
  hyperstream: {
    id: 'hyperstream',
    name: 'ハイパーストリーム',
    base: 'pulse',
    requires: 'overclock',
    color: '#8ff6ff',
    glow: hex(0x7af0ff, 1.7),
    desc: '途切れることのない貫通レーザー弾幕を浴びせ続ける',
    stats: L(13, 2, 0.08, 0.5, 6, 1.0, 42),
  },
  deathcyclone: {
    id: 'deathcyclone',
    name: 'デスサイクロン',
    base: 'orbital',
    requires: 'thruster',
    color: '#5cff8f',
    glow: hex(0x4dff7a, 1.5),
    desc: '巨大な刃の嵐を常時展開し、触れた敵を切り刻む',
    stats: L(36, 7, 0, 6.0, 0, 0, 6.4),
  },
  novabarrage: {
    id: 'novabarrage',
    name: 'ノヴァバラージ',
    base: 'missile',
    requires: 'power',
    color: '#ff6a4d',
    glow: hex(0xff5a30, 1.8),
    desc: '着弾時に子弾へ分裂し、連鎖爆発を起こすミサイル群',
    stats: L(56, 5, 1.2, 3.5, 5, 4, 19),
  },
  tempest: {
    id: 'tempest',
    name: 'テンペストノード',
    base: 'lightning',
    requires: 'critical',
    color: '#cdb4ff',
    glow: hex(0xb794ff, 2.0),
    desc: '落雷地点に雷球が残り、互いを結ぶ放電網で敵を焼き続ける',
    // duration は雷球の寿命、speed は雷球の放電ダメージ
    stats: L(42, 3, 0.95, 6.4, 8, 2.6, 16),
  },
  gravity: {
    id: 'gravity',
    name: 'グラビティコラプス',
    base: 'shockwave',
    requires: 'armor',
    color: '#ff8af0',
    glow: hex(0xff5ce0, 1.5),
    desc: '重力の穴へ敵を引きずり込み、限界まで圧縮して爆縮させる',
    stats: L(150, 1, 2.8, 7.5, 0, 1.5, 24),
  },
  spectrum: {
    id: 'spectrum',
    name: 'スペクトラムノヴァ',
    base: 'laser',
    requires: 'magnet',
    color: '#fff6b0',
    glow: hex(0xfff0a0, 1.3),
    desc: '七色に分光したビームが自機を中心に回転し、全方位を薙ぎ払う',
    stats: L(16, 6, 1.3, 1.7, 0, 4.2, 0.85),
  },
};

export const PASSIVES: Record<PassiveId, PassiveDef> = {
  power: { id: 'power', name: 'パワーコア', color: '#ff5d73', desc: '攻撃力 +15%', perLevel: 0.15 },
  overclock: { id: 'overclock', name: 'オーバークロック', color: '#ffd84d', desc: '攻撃速度 +12%', perLevel: 0.12 },
  thruster: { id: 'thruster', name: 'スラスター', color: '#5dc8ff', desc: '移動速度 +10%', perLevel: 0.1 },
  magnet: { id: 'magnet', name: 'マグネット', color: '#ff8ae0', desc: 'XP回収範囲 +25%', perLevel: 0.25 },
  armor: { id: 'armor', name: 'アーマー', color: '#9dffb0', desc: '最大HP +20、HPを20回復', perLevel: 20 },
  critical: { id: 'critical', name: 'クリティカルモジュール', color: '#ffb25d', desc: 'クリティカル率 +8%', perLevel: 0.08 },
};

export const WEAPON_IDS = Object.keys(WEAPONS) as WeaponId[];
export const PASSIVE_IDS = Object.keys(PASSIVES) as PassiveId[];
export const EVOLUTION_IDS = Object.keys(EVOLUTIONS) as EvolutionId[];

export function evolutionOf(id: WeaponId): EvolutionDef | null {
  return Object.values(EVOLUTIONS).find((e) => e.base === id) ?? null;
}

export function sourceInfo(id: DamageSource): { name: string; color: string } {
  return id in EVOLUTIONS ? EVOLUTIONS[id as EvolutionId] : WEAPONS[id as WeaponId];
}
