import type { AudioEngine } from '../core/AudioEngine';
import { MAX_LEVEL, PASSIVES, PASSIVE_IDS, sourceInfo, WEAPONS } from '../data/weapons';
import type { GameContext } from '../game/context';
import type { BestRecord } from '../game/GameState';
import type { Choice } from '../game/LevelUp';
import { el, formatTime, pips } from './HUD';
import { icon } from './icons';

export interface ResultOptions {
  victory: boolean;
  canContinue: boolean;
  newRecord: boolean;
  onRetry(): void;
  onContinue(): void;
  onTitle(): void;
}

/** 画面中央に出るモーダル類。常に 1 枚だけ表示する */
export class Modals {
  private readonly root = el('div', 'modal');
  /** 表示直後の誤タップ・押しっぱなしキーによる誤選択を防ぐ */
  private openedAt = 0;
  private guard = 0;
  private keyMap: Partial<Record<string, () => void>> = {};
  private buttons: HTMLButtonElement[] = [];

  constructor(overlay: HTMLElement, private readonly audio: AudioEngine) {
    overlay.append(this.root);
  }

  close(): void {
    this.root.className = 'modal';
    this.root.replaceChildren();
    this.keyMap = {};
    this.buttons = [];
  }

  /** 表示中のモーダルがキーを処理したら true */
  handleKey(code: string): boolean {
    if (this.buttons.length === 0) return false;
    const act = this.keyMap[code];
    if (act) {
      if (this.armed()) act();
      return true;
    }
    if (code.startsWith('Arrow') || code === 'KeyA' || code === 'KeyD') {
      const step = code === 'ArrowLeft' || code === 'ArrowUp' || code === 'KeyA' ? -1 : 1;
      const i = this.buttons.indexOf(document.activeElement as HTMLButtonElement);
      const n = this.buttons.length;
      this.buttons[i < 0 ? 0 : (i + step + n) % n]!.focus();
      this.audio.ui();
      return true;
    }
    if (code === 'Enter' || code === 'Space') {
      const f = document.activeElement;
      if (f instanceof HTMLButtonElement && this.buttons.includes(f)) f.click();
      else if (code === 'Enter') this.buttons[0]!.click();
      return true;
    }
    return false;
  }

  title(best: BestRecord | null, onStart: () => void): void {
    const box = el('div', 'title-box');
    box.append(
      el('h1', 'logo', '<span>NEON GEOMETRY</span><b>SURVIVOR</b>'),
      el('p', 'tagline', '幾何学の群れを撃ち砕き、5分間を生き延びろ'),
    );
    const start = this.button('ゲーム開始', 'primary', onStart);
    box.append(start);
    if (best) {
      box.append(el('p', 'best',
        `ハイスコア <b>${best.score.toLocaleString()}</b><span>${formatTime(best.time)}　${best.kills.toLocaleString()} KILLS　LV ${best.level}</span>`));
    }
    box.append(el('div', 'controls', matchMedia('(pointer: coarse)').matches
      ? '<p>画面をドラッグして移動。攻撃は自動。</p>'
      : '<p><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / 矢印キーで移動。攻撃は自動。</p><p><kbd>Space</kbd> / <kbd>Esc</kbd> でポーズ</p>'));
    this.open('title', box, [start], 0);
    this.keyMap = { Enter: onStart, Space: onStart };
  }

  levelUp(level: number, choices: readonly Choice[], onPick: (c: Choice) => void): void {
    const box = el('div', 'levelup');
    box.append(el('h2', '', `LEVEL ${level}`), el('p', 'sub', '強化を1つ選択'));
    const row = el('div', 'cards');
    const cards = choices.map((c, i) => {
      const b = el('button', `card ${c.kind}`);
      b.style.setProperty('--c', c.color);
      b.style.setProperty('--i', String(i));
      const badge = c.kind === 'evolution' ? '★ 進化！' : c.from === 0 && c.kind !== 'bonus' ? 'NEW' : '';
      const lv = c.kind === 'evolution' ? 'Lv 5 → 進化'
        : c.kind === 'bonus' ? (c.to > 0 ? `× ${c.to}` : '')
          : c.from === 0 ? 'Lv 1' : `Lv ${c.from} → <b>${c.to === MAX_LEVEL ? 'MAX' : c.to}</b>`;
      b.innerHTML =
        `${badge ? `<span class="badge">${badge}</span>` : ''}` +
        `<span class="ico">${icon(c.icon)}</span>` +
        `<span class="body"><span class="name">${c.name}</span><span class="lv">${lv}</span>` +
        `${c.kind === 'weapon' || c.kind === 'passive' ? pips(c.to) : ''}` +
        `<span class="desc">${c.desc}</span>${c.hint ? `<span class="hint">${c.hint}</span>` : ''}</span>` +
        `<kbd>${i + 1}</kbd>`;
      const pick = (): void => {
        if (!this.armed()) return;
        this.audio.ui(true);
        onPick(c);
      };
      b.addEventListener('click', pick);
      b.addEventListener('pointerenter', () => this.audio.ui());
      row.append(b);
      return { b, pick };
    });
    box.append(row);
    this.open('levelup-bg', box, cards.map((c) => c.b), 320);
    cards.forEach((c, i) => {
      this.keyMap[`Digit${i + 1}`] = c.pick;
      this.keyMap[`Numpad${i + 1}`] = c.pick;
    });
  }

  pause(ctx: GameContext, onResume: () => void, onTitle: () => void): void {
    const { player, weapons } = ctx;
    const box = el('div', 'panel');
    box.append(el('h2', '', 'PAUSED'));
    const list = el('ul', 'loadout');
    for (const s of weapons.slots) {
      const def = s.evolution ?? WEAPONS[s.id];
      list.append(loadoutRow(icon(s.evolution?.id ?? s.id), def.name, def.color, s.evolution ? '進化' : `Lv ${s.level}`));
    }
    for (const id of PASSIVE_IDS) {
      if (player.passives[id] > 0) {
        list.append(loadoutRow(icon(id), PASSIVES[id].name, PASSIVES[id].color, `Lv ${player.passives[id]}`));
      }
    }
    const resume = this.button('再開', 'primary', onResume);
    const quit = this.button('タイトルへ戻る', '', onTitle);
    const row = el('div', 'actions');
    row.append(resume, quit);
    box.append(list, row);
    this.open('dim', box, [resume, quit], 0);
    this.keyMap = { Escape: onResume, Space: onResume };
  }

  result(ctx: GameContext, o: ResultOptions): void {
    const { state, player, weapons } = ctx;
    const box = el('div', `panel result ${o.victory ? 'win' : 'lose'}`);
    box.append(
      el('h2', '', o.victory ? 'VICTORY' : 'GAME OVER'),
      el('p', 'score', `SCORE <b>${state.score(player.level).toLocaleString()}</b>${o.newRecord ? '<em>NEW RECORD</em>' : ''}`),
    );
    const facts = el('dl', 'facts');
    for (const [k, v] of [
      ['生存時間', formatTime(state.time)],
      ['撃破数', state.kills.toLocaleString()],
      ['到達レベル', String(player.level)],
      ['ハイスコア', (state.best?.score ?? 0).toLocaleString()],
    ] as const) {
      const d = el('div');
      d.append(el('dt', '', k), el('dd', '', v));
      facts.append(d);
    }
    box.append(facts);

    const stats = [...weapons.stats.values()].filter((s) => s.damage > 0).sort((a, b) => b.damage - a.damage);
    const max = stats[0]?.damage ?? 1;
    const total = stats.reduce((s, x) => s + x.damage, 0) || 1;
    const chart = el('div', 'chart');
    chart.append(el('div', 'chart-head', '<span>武器</span><span>総ダメージ</span><span>DPS</span>'));
    stats.forEach((s, i) => {
      const info = sourceInfo(s.source);
      const row = el('div', 'bar');
      row.style.setProperty('--c', info.color);
      row.style.setProperty('--w', String(s.damage / max));
      row.style.setProperty('--i', String(i));
      row.title = `${info.name}: ${s.kills.toLocaleString()} 撃破 / 全体の ${((s.damage / total) * 100).toFixed(1)}%`;
      row.innerHTML =
        `<span class="bar-name">${icon(s.source)}${info.name}</span>` +
        `<span class="bar-dmg">${Math.round(s.damage).toLocaleString()}</span>` +
        `<span class="bar-dps">${Math.round(s.damage / Math.max(1, s.time)).toLocaleString()}</span>` +
        '<span class="bar-track"><i></i></span>';
      chart.append(row);
    });
    if (stats.length === 0) chart.append(el('p', 'sub', 'ダメージ記録なし'));
    box.append(chart);

    const buttons: HTMLButtonElement[] = [];
    if (o.canContinue) buttons.push(this.button('エンドレスモードへ', 'primary', o.onContinue));
    buttons.push(this.button('もう一度プレイ', o.canContinue ? '' : 'primary', o.onRetry));
    buttons.push(this.button('タイトルへ', '', o.onTitle));
    const row = el('div', 'actions');
    row.append(...buttons);
    box.append(row);
    this.open('dim', box, buttons, 500);
  }

  private button(label: string, cls: string, fn: () => void): HTMLButtonElement {
    const b = el('button', `btn ${cls}`, label);
    b.addEventListener('click', () => {
      if (!this.armed()) return;
      this.audio.ui(true);
      fn();
    });
    b.addEventListener('pointerenter', () => this.audio.ui());
    return b;
  }

  private armed(): boolean {
    return performance.now() - this.openedAt >= this.guard;
  }

  private open(cls: string, content: HTMLElement, buttons: HTMLButtonElement[], guard: number): void {
    this.root.className = `modal on ${cls}`;
    this.root.replaceChildren(content);
    this.root.scrollTop = 0;
    this.buttons = buttons;
    this.keyMap = {};
    this.openedAt = performance.now();
    this.guard = guard;
  }
}

function loadoutRow(svg: string, name: string, color: string, value: string): HTMLLIElement {
  const li = el('li', '', `${svg}<span>${name}</span><b>${value}</b>`);
  li.style.setProperty('--c', color);
  return li;
}
