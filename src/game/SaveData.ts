import {
  ACHIEVEMENTS, ACHIEVEMENT_IDS, FRAMES, FRAME_IDS, LAB, LAB_IDS, labCost, labSpent, MAX_HAZARD, ZERO_MODS,
  type AchievementId, type AchievementView, type FrameId, type LabId, type StatMods,
} from '../data/meta';
import type { EnemyType } from '../data/waves';
import { EVOLUTION_IDS, type EvolutionId } from '../data/weapons';
import type { GameState } from './GameState';

const KEY = 'ngs.save.v1';
const LEGACY_BEST = 'ngs.best.v1';
const ENEMY_TYPES: readonly EnemyType[] = ['chaser', 'swarm', 'tank', 'shooter', 'lancer', 'splitter', 'shard', 'boss'];

export interface Settings {
  bgm: number;
  sfx: number;
  shake: boolean;
  /** 閃光・色収差を弱める */
  calm: boolean;
  numbers: boolean;
  light: boolean;
}

interface Totals {
  kills: number;
  runs: number;
  clears: number;
  time: number;
  bosses: number;
  overdrives: number;
  caches: number;
  maxCombo: number;
  bestLevel: number;
  bestTime: number;
}

/** ローカルに永続化する進行データ。壊れていても既定値で補い、必ず起動できるようにする */
export class SaveData {
  cores = 0;
  readonly lab = Object.fromEntries(LAB_IDS.map((id) => [id, 0])) as Record<LabId, number>;
  readonly achieved = new Set<AchievementId>();
  readonly evolved = new Set<EvolutionId>();
  readonly framesCleared = new Set<FrameId>();
  readonly killsBy = Object.fromEntries(ENEMY_TYPES.map((t) => [t, 0])) as Record<EnemyType, number>;
  readonly totals: Totals = {
    kills: 0, runs: 0, clears: 0, time: 0, bosses: 0, overdrives: 0, caches: 0, maxCombo: 0, bestLevel: 0, bestTime: 0,
  };
  readonly settings: Settings = { bgm: 0.8, sfx: 0.8, shake: true, calm: false, numbers: true, light: false };
  frame: FrameId = 'icosa';
  hazard = 0;
  /** クリア済みの最高ハザード。未クリアは -1 */
  hazardCleared = -1;

  constructor() {
    this.load();
  }

  get maxHazard(): number {
    return Math.min(MAX_HAZARD, this.hazardCleared + 1);
  }

  isUnlocked(id: FrameId): boolean {
    const need = FRAMES[id].unlock;
    return need === null || this.achieved.has(need);
  }

  /** 選択中の機体とラボを合算した補正 */
  mods(frame: FrameId = this.frame): StatMods {
    const m: StatMods = { ...ZERO_MODS };
    const add = (src: Partial<StatMods>, times: number): void => {
      for (const k of Object.keys(src) as (keyof StatMods)[]) m[k] += (src[k] ?? 0) * times;
    };
    add(FRAMES[frame].mods, 1);
    for (const id of LAB_IDS) {
      const mods = LAB[id].mods;
      if (mods) add(mods, this.lab[id]);
    }
    return m;
  }

  buy(id: LabId): boolean {
    const level = this.lab[id];
    const cost = labCost(id, level);
    if (level >= LAB[id].max || this.cores < cost) return false;
    this.cores -= cost;
    this.lab[id]++;
    this.store();
    return true;
  }

  refund(): number {
    let back = 0;
    for (const id of LAB_IDS) {
      back += labSpent(id, this.lab[id]);
      this.lab[id] = 0;
    }
    this.cores += back;
    this.store();
    return back;
  }

  view(state: GameState, level: number, weapons: number): AchievementView {
    const r = state.run;
    return {
      kills: this.totals.kills,
      clears: this.totals.clears,
      bosses: this.totals.bosses,
      overdrives: this.totals.overdrives,
      caches: this.totals.caches,
      evolved: this.evolved.size,
      framesCleared: this.framesCleared.size,
      hazardCleared: this.hazardCleared,
      run: {
        time: state.time, level, weapons, maxCombo: r.maxCombo, evolutions: r.evolutions, midBoss: r.midBoss,
        finalBoss: r.finalBoss, cleared: state.cleared, damageTaken: r.damageTaken, bestCache: r.bestCache,
      },
    };
  }

  /** 新しく達成した実績を確定し、報酬を加えて返す */
  settle(view: AchievementView): AchievementId[] {
    const fresh = ACHIEVEMENT_IDS.filter((id) => !this.achieved.has(id) && ACHIEVEMENTS[id].test(view));
    for (const id of fresh) {
      this.achieved.add(id);
      this.cores += ACHIEVEMENTS[id].reward;
    }
    if (fresh.length > 0) this.store();
    return fresh;
  }

  store(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify({
        cores: this.cores,
        lab: this.lab,
        achieved: [...this.achieved],
        evolved: [...this.evolved],
        framesCleared: [...this.framesCleared],
        killsBy: this.killsBy,
        totals: this.totals,
        settings: this.settings,
        frame: this.frame,
        hazard: this.hazard,
        hazardCleared: this.hazardCleared,
      }));
    } catch {
      /* 保存できない環境ではセッション内だけ保持 */
    }
  }

  private load(): void {
    let raw: Record<string, unknown> | null = null;
    try {
      raw = asRecord(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
      if (!raw) this.importLegacy(asRecord(JSON.parse(localStorage.getItem(LEGACY_BEST) ?? 'null')));
    } catch {
      return;
    }
    if (!raw) return;
    this.cores = count(raw['cores']);
    this.hazardCleared = Math.max(-1, Math.min(MAX_HAZARD, Math.floor(number(raw['hazardCleared'], -1))));
    this.hazard = Math.min(this.maxHazard, count(raw['hazard']));
    const lab = asRecord(raw['lab']);
    for (const id of LAB_IDS) this.lab[id] = Math.min(LAB[id].max, count(lab?.[id]));
    const by = asRecord(raw['killsBy']);
    for (const t of ENEMY_TYPES) this.killsBy[t] = count(by?.[t]);
    const totals = asRecord(raw['totals']);
    for (const k of Object.keys(this.totals) as (keyof Totals)[]) this.totals[k] = Math.max(0, number(totals?.[k], 0));
    fill(this.achieved, raw['achieved'], ACHIEVEMENT_IDS);
    fill(this.evolved, raw['evolved'], EVOLUTION_IDS);
    fill(this.framesCleared, raw['framesCleared'], FRAME_IDS);
    const s = asRecord(raw['settings']);
    if (s) {
      this.settings.bgm = Math.max(0, Math.min(1, number(s['bgm'], 0.8)));
      this.settings.sfx = Math.max(0, Math.min(1, number(s['sfx'], 0.8)));
      for (const k of ['shake', 'calm', 'numbers', 'light'] as const) {
        if (typeof s[k] === 'boolean') this.settings[k] = s[k];
      }
    }
    const frame = FRAME_IDS.find((id) => id === raw['frame']);
    if (frame && this.isUnlocked(frame)) this.frame = frame;
  }

  /** 旧バージョンのハイスコアから、確実に言える範囲だけ進行を引き継ぐ */
  private importLegacy(best: Record<string, unknown> | null): void {
    if (!best) return;
    this.totals.runs = 1;
    this.totals.kills = count(best['kills']);
    this.totals.bestLevel = count(best['level']);
    this.totals.bestTime = Math.max(0, number(best['time'], 0));
    if (this.totals.bestTime >= 300) {
      this.totals.clears = 1;
      this.hazardCleared = 0;
      this.framesCleared.add('icosa');
    }
  }
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}
function number(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}
function count(v: unknown): number {
  return Math.max(0, Math.floor(number(v, 0)));
}
function fill<T extends string>(set: Set<T>, v: unknown, allowed: readonly T[]): void {
  if (Array.isArray(v)) for (const id of allowed) if (v.includes(id)) set.add(id);
}
