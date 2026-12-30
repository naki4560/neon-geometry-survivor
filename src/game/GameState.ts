import { hazardScore } from '../data/meta';

export type Phase = 'TITLE' | 'PLAYING' | 'LEVEL_UP' | 'CACHE' | 'PAUSED' | 'GAME_OVER' | 'VICTORY';

const TRANSITIONS: Record<Phase, readonly Phase[]> = {
  TITLE: ['PLAYING'],
  PLAYING: ['LEVEL_UP', 'CACHE', 'PAUSED', 'GAME_OVER', 'VICTORY'],
  LEVEL_UP: ['PLAYING'],
  CACHE: ['PLAYING'],
  PAUSED: ['PLAYING', 'TITLE'],
  GAME_OVER: ['PLAYING', 'TITLE'],
  VICTORY: ['PLAYING', 'TITLE'],
};

export interface BestRecord {
  score: number;
  time: number;
  kills: number;
  level: number;
}

/** 1 プレイ中だけの記録。実績とコア計算に使う */
export interface RunStats {
  /** 拾った・コンボで得たコア */
  cores: number;
  maxCombo: number;
  evolutions: number;
  damageTaken: number;
  bestCache: number;
  midBoss: boolean;
  finalBoss: boolean;
}

const freshRun = (): RunStats => ({
  cores: 0, maxCombo: 0, evolutions: 0, damageTaken: 0, bestCache: 0, midBoss: false, finalBoss: false,
});

const STORAGE_KEY = 'ngs.best.v1';

export class GameState {
  phase: Phase = 'TITLE';
  time = 0;
  kills = 0;
  bossKills = 0;
  endless = false;
  /** VICTORY を一度でも達成したか（エンドレス後の結果画面用） */
  cleared = false;
  hazard = 0;
  run = freshRun();
  /** デモ中は記録を付けない */
  recording = false;
  best: BestRecord | null;
  onChange: ((next: Phase, prev: Phase) => void) | null = null;

  constructor() {
    this.best = loadBest();
  }

  /** 許可されない遷移は無視する（連打や同一フレームの競合対策） */
  go(next: Phase): boolean {
    if (!TRANSITIONS[this.phase].includes(next)) return false;
    const prev = this.phase;
    this.phase = next;
    this.onChange?.(next, prev);
    return true;
  }

  resetRun(): void {
    this.time = 0;
    this.kills = 0;
    this.bossKills = 0;
    this.endless = false;
    this.cleared = false;
    this.run = freshRun();
  }

  score(level: number): number {
    const base =
      Math.floor(this.time) * 10 + this.kills * 5 + (level - 1) * 100 +
      this.bossKills * 1500 + (this.cleared ? 5000 : 0);
    return Math.round(base * hazardScore(this.hazard));
  }

  /** 記録を更新したら true */
  commitBest(level: number): boolean {
    const score = this.score(level);
    if (this.best && this.best.score >= score) return false;
    this.best = { score, time: this.time, kills: this.kills, level };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.best));
    } catch {
      /* 保存できない環境ではセッション内だけ保持 */
    }
    return true;
  }
}

function loadBest(): BestRecord | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<BestRecord>;
    if ([v.score, v.time, v.kills, v.level].every((n) => typeof n === 'number' && Number.isFinite(n))) {
      return v as BestRecord;
    }
  } catch {
    /* 壊れた保存データは無視 */
  }
  return null;
}
