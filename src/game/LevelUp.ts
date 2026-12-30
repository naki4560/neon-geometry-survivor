import {
  EVOLUTIONS, EVOLUTION_IDS, evolutionOf, MAX_LEVEL, PASSIVES, PASSIVE_IDS, WEAPONS, WEAPON_IDS,
  type EvolutionId, type PassiveId, type WeaponId,
} from '../data/weapons';
import type { Player } from './Player';
import type { WeaponSystem } from './WeaponSystem';

export type IconId = WeaponId | PassiveId | EvolutionId | 'repair' | 'limit';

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
  apply(): void;
}

/** 進化を最優先で並べ、残りを重み付き抽選で埋めて最大 3 択を作る */
export function rollChoices(player: Player, weapons: WeaponSystem): Choice[] {
  const out: Choice[] = [];
  for (const id of EVOLUTION_IDS) {
    const evo = EVOLUTIONS[id];
    if (out.length < 3 && weapons.canEvolve(evo.base)) {
      out.push({
        kind: 'evolution', icon: id, name: evo.name, color: evo.color, desc: evo.desc,
        from: MAX_LEVEL, to: MAX_LEVEL, hint: `${WEAPONS[evo.base].name} ＋ ${PASSIVES[evo.requires].name}`,
        apply: () => weapons.evolve(evo.base),
      });
    }
  }

  const pool: { weight: number; choice: Choice }[] = [];
  for (const id of WEAPON_IDS) {
    const def = WEAPONS[id];
    const slot = weapons.get(id);
    const level = slot?.level ?? 0;
    if (level >= MAX_LEVEL) continue;
    const evo = evolutionOf(id);
    pool.push({
      weight: level > 0 ? 1.7 : weapons.slots.length < 3 ? 1.5 : 0.9,
      choice: {
        kind: 'weapon', icon: id, name: def.name, color: def.color, desc: def.desc[level]!,
        from: level, to: level + 1,
        hint: evo && level + 1 === MAX_LEVEL
          ? player.passives[evo.requires] > 0
            ? '次のレベルアップで進化可能'
            : `進化条件: ${PASSIVES[evo.requires].name}`
          : null,
        apply: () => weapons.upgrade(id),
      },
    });
  }
  for (const id of PASSIVE_IDS) {
    const def = PASSIVES[id];
    const level = player.passives[id];
    if (level >= MAX_LEVEL) continue;
    const evo = EVOLUTION_IDS.map((e) => EVOLUTIONS[e]).find((e) => e.requires === id);
    const slot = evo && weapons.get(evo.base);
    const material = level === 0 && !!slot && !slot.evolution;
    pool.push({
      // 育ち切った武器の進化素材は出やすくする
      weight: (level > 0 ? 1.1 : 0.9) * (material ? (slot.level >= MAX_LEVEL ? 6 : 1.5) : 1),
      choice: {
        kind: 'passive', icon: id, name: def.name, color: def.color, desc: def.desc,
        from: level, to: level + 1,
        hint: material ? `${WEAPONS[evo!.base].name}の進化素材` : null,
        apply: () => player.addPassive(id),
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
      from: player.limitBreak, to: player.limitBreak + 1, hint: null,
      apply: () => { player.limitBreak++; },
    });
  }
  if (out.length < 3) {
    out.push({
      kind: 'bonus', icon: 'repair', name: 'リペア', color: '#7dff9a', desc: 'HPを50回復',
      from: 0, to: 0, hint: null, apply: () => { player.heal(50); },
    });
  }
  return out;
}
