import {
  EVOLUTIONS, EVOLUTION_IDS, evolutionOf, MAX_LEVEL, PASSIVES, PASSIVE_IDS, WEAPONS, WEAPON_IDS,
  type EvolutionId, type PassiveId, type WeaponId,
} from '../data/weapons';
import type { FrameId, LabId } from '../data/meta';
import type { Player } from './Player';
import type { WeaponSystem } from './WeaponSystem';

export type IconId = WeaponId | PassiveId | EvolutionId | FrameId | LabId | 'repair' | 'limit';

/** 除外の対象になる強化 */
export type UpgradeId = WeaponId | PassiveId;

export interface Choice {
  kind: 'weapon' | 'passive' | 'evolution' | 'bonus';
  icon: IconId;
  name: string;
  color: string;
  desc: string;
  /** 現在レベル。0 は未所持 */
  from: number;
  to: number;
  /** 進化素材になる場合などの補足 */
  hint: string | null;
  /** 一度に 2 段階上がる当たり */
  lucky: boolean;
  /** 除外できる強化なら ID */
  target: UpgradeId | null;
  apply(): void;
}

/** 進化を最優先で並べ、残りを重み付き抽選で埋めて最大 3 択を作る */
export function rollChoices(player: Player, weapons: WeaponSystem, banned: ReadonlySet<UpgradeId>): Choice[] {
  const out: Choice[] = [];
  for (const id of EVOLUTION_IDS) {
    const evo = EVOLUTIONS[id];
    if (out.length < 3 && weapons.canEvolve(evo.base)) {
      out.push({
        kind: 'evolution', icon: id, name: evo.name, color: evo.color, desc: evo.desc,
        from: MAX_LEVEL, to: MAX_LEVEL, hint: `${WEAPONS[evo.base].name} ＋ ${PASSIVES[evo.requires].name}`,
        lucky: false, target: null, apply: () => weapons.evolve(evo.base),
      });
    }
  }

  const pool: { weight: number; choice: Choice }[] = [];
  for (const id of WEAPON_IDS) {
    const def = WEAPONS[id];
    const slot = weapons.get(id);
    const level = slot?.level ?? 0;
    if (level >= MAX_LEVEL || banned.has(id)) continue;
    const lucky = level > 0 && level <= MAX_LEVEL - 2 && Math.random() < 0.07 + player.mods.luck;
    const to = level + (lucky ? 2 : 1);
    const evo = evolutionOf(id);
    pool.push({
      weight: level > 0 ? 1.7 : weapons.slots.length < 3 ? 1.5 : 0.9,
      choice: {
        kind: 'weapon', icon: id, name: def.name, color: def.color, desc: def.desc.slice(level, to).join(' ／ '),
        from: level, to, lucky, target: id,
        hint: evo && to === MAX_LEVEL
          ? player.passives[evo.requires] > 0
            ? '次のレベルアップで進化可能'
            : `進化条件: ${PASSIVES[evo.requires].name}`
          : null,
        apply: () => {
          for (let i = level; i < to; i++) weapons.upgrade(id);
        },
      },
    });
  }
  for (const id of PASSIVE_IDS) {
    const def = PASSIVES[id];
    const level = player.passives[id];
    if (level >= MAX_LEVEL || banned.has(id)) continue;
    const lucky = level <= MAX_LEVEL - 2 && Math.random() < 0.05 + player.mods.luck;
    const to = level + (lucky ? 2 : 1);
    const evo = EVOLUTION_IDS.map((e) => EVOLUTIONS[e]).find((e) => e.requires === id);
    const slot = evo && weapons.get(evo.base);
    const material = level === 0 && !!slot && !slot.evolution;
    pool.push({
      // 育ち切った武器の進化素材は出やすくする
      weight: (level > 0 ? 1.1 : 0.9) * (material ? (slot.level >= MAX_LEVEL ? 6 : 1.5) : 1),
      choice: {
        kind: 'passive', icon: id, name: def.name, color: def.color, desc: lucky ? `${def.desc}（2段階分）` : def.desc,
        from: level, to, lucky, target: id,
        hint: material ? `${WEAPONS[evo!.base].name}の進化素材` : null,
        apply: () => {
          for (let i = level; i < to; i++) player.addPassive(id);
        },
      },
    });
  }

  while (out.length < 3 && pool.length > 0) {
    let r = Math.random() * pool.reduce((s, p) => s + p.weight, 0);
    let i = 0;
    while (i < pool.length - 1 && (r -= pool[i]!.weight) > 0) i++;
    out.push(pool.splice(i, 1)[0]!.choice);
  }
  // すべて育ち切った後（エンドレス）向けの繰り返し取得枠
  if (out.length < 3) {
    out.push({
      kind: 'bonus', icon: 'limit', name: 'リミットブレイク', color: '#ff7ad9', desc: '全武器のダメージ +5%（重複可）',
      from: player.limitBreak, to: player.limitBreak + 1, hint: null, lucky: false, target: null,
      apply: () => { player.limitBreak++; },
    });
  }
  if (out.length < 3) {
    out.push({
      kind: 'bonus', icon: 'repair', name: 'リペア', color: '#7dff9a', desc: 'HPを50回復',
      from: 0, to: 0, hint: null, lucky: false, target: null, apply: () => { player.heal(50); },
    });
  }
  return out;
}

export interface CacheReward {
  icon: IconId;
  name: string;
  color: string;
  label: string;
  evolution: boolean;
}

/** データキャッシュの中身を決めてその場で適用する。手持ちの強化だけが対象 */
export function openCache(player: Player, weapons: WeaponSystem): CacheReward[] {
  const r = Math.random();
  const luck = player.mods.luck;
  const count = r < 0.05 + luck * 0.5 ? 5 : r < 0.3 + luck ? 3 : 1;
  const out: CacheReward[] = [];
  for (let i = 0; i < count; i++) {
    const evoId = EVOLUTION_IDS.find((id) => weapons.canEvolve(EVOLUTIONS[id].base));
    if (evoId) {
      const evo = EVOLUTIONS[evoId];
      weapons.evolve(evo.base);
      out.push({ icon: evoId, name: evo.name, color: evo.color, label: '進化', evolution: true });
      continue;
    }
    const pool: UpgradeId[] = [
      ...weapons.slots.filter((s) => s.level < MAX_LEVEL).map((s) => s.id),
      ...PASSIVE_IDS.filter((id) => player.passives[id] > 0 && player.passives[id] < MAX_LEVEL),
    ];
    const id = pool[(Math.random() * pool.length) | 0];
    if (id === undefined) {
      player.limitBreak++;
      out.push({ icon: 'limit', name: 'リミットブレイク', color: '#ff7ad9', label: 'ダメージ +5%', evolution: false });
    } else if (id in WEAPONS) {
      const w = id as WeaponId;
      weapons.upgrade(w);
      out.push({ icon: w, name: WEAPONS[w].name, color: WEAPONS[w].color, label: `Lv ${weapons.get(w)!.level}`, evolution: false });
    } else {
      const p = id as PassiveId;
      player.addPassive(p);
      out.push({ icon: p, name: PASSIVES[p].name, color: PASSIVES[p].color, label: `Lv ${player.passives[p]}`, evolution: false });
    }
  }
  return out;
}
