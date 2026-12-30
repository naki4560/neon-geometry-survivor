import type { Engine } from '../core/Engine';
import type { AudioEngine } from '../core/AudioEngine';
import type { Cinematics } from '../ui/Cinematics';
import type { HUD } from '../ui/HUD';
import type { Enemy } from './EnemyManager';
import type { GameState } from './GameState';
import type { Overdrive } from './Overdrive';
import type { SaveData } from './SaveData';
import type { Player } from './Player';
import type { EnemyManager } from './EnemyManager';
import type { WeaponSystem } from './WeaponSystem';
import type { GemManager } from './GemManager';
import type { ParticleSystem } from './ParticleSystem';
import type { BossRank } from '../data/waves';

/** 各システムが互いを参照するための共有コンテキスト（main.ts が組み立てる） */
export interface GameContext {
  engine: Engine;
  audio: AudioEngine;
  hud: HUD;
  cine: Cinematics;
  save: SaveData;
  drive: Overdrive;
  state: GameState;
  player: Player;
  enemies: EnemyManager;
  weapons: WeaponSystem;
  gems: GemManager;
  particles: ParticleSystem;
  onBossSpawn(e: Enemy, rank: BossRank): void;
  onBossDown(rank: BossRank): void;
  /** データキャッシュを拾ったとき */
  openCache(): void;
  /** 一瞬だけ時間を遅くする（ヒットストップ） */
  slowMotion(scale: number, seconds: number): void;
}
