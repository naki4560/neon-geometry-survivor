import type { AudioEngine } from '../core/AudioEngine';
import { ACHIEVEMENTS, rankOf, type AchievementId } from '../data/meta';
import { MAX_LEVEL, PASSIVES, PASSIVE_IDS, sourceInfo, WEAPONS } from '../data/weapons';
import type { GameContext } from '../game/context';
import type { CacheReward, Choice } from '../game/LevelUp';
import { el, formatTime, pips } from './HUD';
import { CORE_ICON, icon, TROPHY } from './icons';

type KeyMap = Partial<Record<string, () => void>>;

export interface LevelUpOptions {
  rerolls: number;
  banishes: number;
  onPick(c: Choice): void;
  onReroll(): void;
  onBanish(c: Choice): void;
}

export interface ResultOptions {
  victory: boolean;
  canContinue: boolean;
  newRecord: boolean;
  /** 今回獲得したコア */
  earned: number;
  unlocked: readonly AchievementId[];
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
  private keyMap: KeyMap = {};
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

  levelUp(level: number, choices: readonly Choice[], o: LevelUpOptions): void {
    let banishing = false;
    const box = el('div', 'levelup');
    const sub = el('p', 'sub', '強化を1つ選択');
    box.append(el('h2', '', `LEVEL ${level}`), sub);
    const row = el('div', 'cards');
    const cards = choices.map((c, i) => {
      const b = el('button', `card ${c.kind}${c.lucky ? ' lucky' : ''}`);
      b.style.setProperty('--c', c.color);
      b.style.setProperty('--i', String(i));
      const badge = c.kind === 'evolution' ? '★ 進化！' : c.lucky ? 'LUCKY +2' : c.from === 0 && c.kind !== 'bonus' ? 'NEW' : '';
      const lv = c.kind === 'evolution' ? 'Lv 5 → 進化'
        : c.kind === 'bonus' ? (c.to > 0 ? `× ${c.to}` : '')
          : c.from === 0 ? 'Lv 1' : `Lv ${c.from} → <b>${c.to === MAX_LEVEL ? 'MAX' : c.to}</b>`;
      b.innerHTML =
        `${badge ? `<span class="badge">${badge}</span>` : ''}` +
        `<span class="ico">${icon(c.icon)}</span>` +
        `<span class="body"><span class="name">${c.name}</span><span class="lv">${lv}</span>` +
        `${c.kind === 'weapon' || c.kind === 'passive' ? pips(c.to, c.from) : ''}` +
        `<span class="desc">${c.desc}</span>${c.hint ? `<span class="hint">${c.hint}</span>` : ''}</span>` +
        `<kbd>${i + 1}</kbd>`;
      const pick = (): void => {
        if (!this.armed()) return;
        this.audio.ui(true);
        if (!banishing) o.onPick(c);
        else if (c.target) o.onBanish(c);
      };
      b.addEventListener('click', pick);
      b.addEventListener('pointerenter', () => this.audio.ui());
      row.append(b);
      return { b, pick };
    });
    const tools = el('div', 'tools');
    const keys: KeyMap = {};
    if (o.rerolls > 0) {
      tools.append(this.button(`${icon('reroll')}引き直す<b>${o.rerolls}</b><kbd>R</kbd>`, 'tool', o.onReroll));
      keys['KeyR'] = o.onReroll;
    }
    if (o.banishes > 0 && choices.some((c) => c.target)) {
      const toggle = (): void => {
        banishing = !banishing;
        box.classList.toggle('banishing', banishing);
        sub.textContent = banishing ? '今回のプレイで二度と出さない強化を選択' : '強化を1つ選択';
      };
      tools.append(this.button(`${icon('banish')}除外する<b>${o.banishes}</b><kbd>X</kbd>`, 'tool', toggle));
      keys['KeyX'] = toggle;
    }
    box.append(row, tools);
    cards.forEach((c, i) => {
      keys[`Digit${i + 1}`] = c.pick;
      keys[`Numpad${i + 1}`] = c.pick;
    });
    this.open('levelup-bg', box, cards.map((c) => c.b), 320, keys);
  }

  /** データキャッシュの開封。中身を 1 つずつ開示する */
  cache(rewards: readonly CacheReward[], onDone: () => void): void {
    const box = el('div', `cache n${rewards.length}`);
    box.append(
      el('div', 'cache-core', '<i></i><i></i><i></i>'),
      el('h2', '', rewards.length >= 5 ? 'JACKPOT' : 'DATA CACHE'),
    );
    const list = el('div', 'cache-list');
    rewards.forEach((r, i) => {
      const n = el('div', `reward${r.evolution ? ' evolution' : ''}`, `<span class="ico">${icon(r.icon)}</span><b>${r.name}</b><em>${r.label}</em>`);
      n.style.setProperty('--c', r.color);
      n.style.setProperty('--i', String(i));
      list.append(n);
      window.setTimeout(() => this.audio.reveal(i), 650 + i * 260);
    });
    const ok = this.button('受け取る', 'primary', onDone);
    ok.style.setProperty('--n', String(rewards.length));
    box.append(list, ok);
    this.open('cache-bg', box, [ok], 700 + rewards.length * 200, { Space: onDone, Enter: onDone });
  }

  pause(ctx: GameContext, onResume: () => void, onTitle: () => void, onSettings: () => void): void {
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
    const quit = this.button('終了してタイトルへ', '', onTitle);
    const settings = this.button('設定', '', onSettings);
    const row = el('div', 'actions');
    row.append(resume, settings, quit);
    box.append(list, row);
    this.open('dim', box, [resume, settings, quit], 0, { Escape: onResume, Space: onResume });
  }

  result(ctx: GameContext, o: ResultOptions): void {
    const { state, player, weapons } = ctx;
    const box = el('div', `panel result ${o.victory ? 'win' : 'lose'}`);
    const score = state.score(player.level);
    const rank = rankOf(score);
    box.append(
      el('h2', '', o.victory ? 'VICTORY' : 'GAME OVER'),
      el('div', `rank r-${rank}`, rank),
      el('p', 'score', `SCORE <b>0</b>${o.newRecord ? '<em>NEW RECORD</em>' : ''}`),
      el('p', 'earned', `${CORE_ICON}<b>+0</b>コア獲得`),
    );
    countUp(box.querySelector('.score b')!, score, 900, '');
    countUp(box.querySelector('.earned b')!, o.earned, 900, '+');
    window.setTimeout(() => this.audio.stamp(), 420);
    const facts = el('dl', 'facts');
    for (const [k, v] of [
      ['生存時間', formatTime(state.time)],
      ['撃破数', state.kills.toLocaleString()],
      ['到達レベル', String(player.level)],
      ['最大コンボ', state.run.maxCombo.toLocaleString()],
    ] as const) {
      const d = el('div');
      d.append(el('dt', '', k), el('dd', '', v));
      facts.append(d);
    }
    box.append(facts);
    if (o.unlocked.length > 0) {
      const list = el('div', 'unlocked');
      for (const id of o.unlocked) list.append(el('span', '', `${TROPHY}${ACHIEVEMENTS[id].name}`));
      box.append(list);
    }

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

  button(label: string, cls: string, fn: () => void): HTMLButtonElement {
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

  open(cls: string, content: HTMLElement, buttons: HTMLButtonElement[], guard: number, keys: KeyMap = {}): void {
    // 同じ画面を描き直すときはスクロール位置を保つ
    const same = this.root.querySelector('h2')?.textContent === content.querySelector('h2')?.textContent;
    const top = same ? this.root.scrollTop : 0;
    content.classList.toggle('redraw', same);
    this.root.className = `modal on ${cls}`;
    this.root.replaceChildren(content);
    this.root.scrollTop = top;
    this.buttons = buttons;
    this.keyMap = keys;
    this.openedAt = performance.now();
    this.guard = guard;
  }
}

function loadoutRow(svg: string, name: string, color: string, value: string): HTMLLIElement {
  const li = el('li', '', `${svg}<span>${name}</span><b>${value}</b>`);
  li.style.setProperty('--c', color);
  return li;
}

/** 数字を 0 から素早く数え上げる */
function countUp(n: Element, to: number, ms: number, prefix: string): void {
  const start = performance.now() + 250;
  const step = (now: number): void => {
    const k = Math.max(0, Math.min(1, (now - start) / ms));
    n.textContent = prefix + Math.round(to * (1 - (1 - k) ** 3)).toLocaleString();
    if (k < 1 && n.isConnected) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
