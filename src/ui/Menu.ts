import type { AudioEngine } from '../core/AudioEngine';
import {
  ACHIEVEMENTS, ACHIEVEMENT_IDS, FRAMES, FRAME_IDS, HAZARDS, hazardCores, hazardScore, LAB, LAB_IDS, labCost,
  type FrameId, type LabId,
} from '../data/meta';
import type { EnemyType } from '../data/waves';
import { EVOLUTIONS, EVOLUTION_IDS, PASSIVES, WEAPONS } from '../data/weapons';
import type { GameState } from '../game/GameState';
import type { SaveData } from '../game/SaveData';
import { el, formatTime, pips } from './HUD';
import { BOOK, CORE_ICON, FLASK, GEAR, icon, LOCK, TROPHY } from './icons';
import type { Modals } from './Modals';

export interface MenuHooks {
  onStart(): void;
  onFrame(id: FrameId): void;
  onHazard(): void;
  onSettings(): void;
}

const ENEMY_BOOK: readonly { id: EnemyType; name: string; color: string; note: string; shape: string }[] = [
  { id: 'chaser', name: 'チェイサー', color: '#ff3b55', note: '一直線に追ってくる基本型', shape: '<path d="M12 3l9.500 17h-19z"/><path d="M12 3v11M2.500 20L12 14l9.500 6"/>' },
  { id: 'swarm', name: 'スウォーム', color: '#ffd21f', note: '低耐久、高速。群れで包囲する', shape: '<path d="M12 4l6 8-6 8-6-8z"/><path d="M6 12h12"/>' },
  { id: 'shooter', name: 'シューター', color: '#ff7a14', note: '間合いを保ち、光ってから撃つ', shape: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/>' },
  { id: 'tank', name: 'タンク', color: '#a94dff', note: '弾き飛ばせない重装型。XPが多い', shape: '<path d="M12 2.500l9 6.500-3.400 10.700H6.400L3 9z"/><path d="M12 8l4 3-1.500 4.500h-5L8 11z"/>' },
  { id: 'lancer', name: 'ランサー', color: '#a8ff2e', note: '予告線の方向へ突進する。横に避ける', shape: '<path d="M1.500 12L12 8l10.500 4L12 16z"/><path d="M12 8v8"/>' },
  { id: 'splitter', name: 'スプリッター', color: '#ff3d9a', note: '倒すと3体のシャードに分裂する', shape: '<path d="M12 2.500l8.500 4.800v9.400L12 21.500l-8.500-4.800V7.300z"/><path d="M12 12v9.500M12 12L3.500 7.300M12 12l8.500-4.700"/>' },
  { id: 'shard', name: 'シャード', color: '#ff8abf', note: 'スプリッターの破片。跳ねて迫る', shape: '<path d="M12 6l5 3v6l-5 3-5-3V9z"/><path d="M12 12v6M12 12L7 9M12 12l5-3"/>' },
  { id: 'boss', name: 'エリート / ボス', color: '#ffe2a0', note: '弾幕、突進、回転ビーム。HP50%で変化', shape: '<circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="9.500"/><path d="M12 0v4M12 20v4M0 12h4M20 12h4"/>' },
];

/** タイトルと、そこから開く育成・収集・設定画面 */
export class Menu {
  constructor(
    private readonly modals: Modals,
    private readonly audio: AudioEngine,
    private readonly save: SaveData,
    private readonly state: GameState,
    private readonly hooks: MenuHooks,
  ) {}

  title(): void {
    const { save, state } = this;
    const box = el('div', 'title-box');
    box.append(
      el('h1', 'logo', '<span>NEON GEOMETRY</span><b>SURVIVOR</b>'),
      el('p', 'tagline', '幾何学の群れを撃ち砕き、5分間を生き延びろ'),
    );
    const start = this.modals.button('ゲーム開始', 'primary', () => this.hooks.onStart());
    const frame = FRAMES[save.frame];
    const loadout = this.modals.button(
      `<span class="ico" style="color:${frame.color}">${icon(frame.id)}</span><span><b>${frame.name}</b><small>ハザード ${save.hazard}　${HAZARDS[save.hazard]!.name}</small></span><em>変更</em>`,
      'loadout-btn', () => this.hangar());
    const affordable = LAB_IDS.some((id) => save.lab[id] < LAB[id].max && save.cores >= labCost(id, save.lab[id]));
    const nav = [
      this.modals.button(`${FLASK}ラボ${affordable ? '<i class="dot"></i>' : ''}`, 'nav-btn', () => this.lab()),
      this.modals.button(`${TROPHY}実績`, 'nav-btn', () => this.achievements()),
      this.modals.button(`${BOOK}図鑑`, 'nav-btn', () => this.codex()),
      this.modals.button(`${GEAR}設定`, 'nav-btn', () => this.settings(() => this.title())),
    ];
    const row = el('nav', 'nav');
    row.append(...nav);
    box.append(start, loadout, row);
    const best = state.best;
    if (best) {
      box.append(el('p', 'best',
        `ハイスコア <b>${best.score.toLocaleString()}</b><span>${formatTime(best.time)}　${best.kills.toLocaleString()} KILLS　LV ${best.level}</span>`));
    }
    box.append(el('div', 'controls', matchMedia('(pointer: coarse)').matches
      ? '<p>画面をドラッグして移動。攻撃は自動。</p><p>ゲージが溜まったら右下のボタンでオーバードライブ。</p>'
      : '<p><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / 矢印キーで移動。攻撃は自動。</p><p><kbd>E</kbd> オーバードライブ　<kbd>Space</kbd> / <kbd>Esc</kbd> ポーズ</p>'));
    this.modals.open('title', box, [start, loadout, ...nav], 0, { Enter: () => this.enter(start), Space: () => this.enter(start) });
  }

  // ───────────────────────── 機体とハザード ─────────────────────────

  private hangar(): void {
    const { save } = this;
    const { box, back } = this.screen('機体', '');
    const grid = el('div', 'frames');
    const buttons = FRAME_IDS.map((id) => {
      const f = FRAMES[id];
      const open = save.isUnlocked(id);
      const b = this.modals.button(
        `<span class="ico">${open ? icon(id) : LOCK}</span><b>${open ? f.name : '？？？'}</b>` +
        (open
          ? `<small>${icon(f.weapon)}${WEAPONS[f.weapon].name}</small><p>${f.trait.join('<br>')}</p>`
          : `<p>${f.unlock ? ACHIEVEMENTS[f.unlock].desc : ''}</p>`) +
        (save.framesCleared.has(id) ? '<i class="done">CLEAR</i>' : ''),
        `frame${id === save.frame ? ' sel' : ''}${open ? '' : ' locked'}`,
        () => {
          if (!open) return;
          save.frame = id;
          save.store();
          this.hooks.onFrame(id);
          this.hangar();
        });
      b.style.setProperty('--c', open ? f.color : '#5b6b88');
      b.disabled = !open;
      if (id === save.frame) b.setAttribute('aria-current', 'true');
      grid.append(b);
      return b;
    });

    const hz = el('section', 'hazards');
    hz.append(el('h3', '', 'ハザード'));
    const steps = el('div', 'steps');
    HAZARDS.forEach((h, i) => {
      const open = i <= save.maxHazard;
      const b = this.modals.button(open ? `<b>${i}</b>` : LOCK, `step${i === save.hazard ? ' sel' : ''}`, () => {
        save.hazard = i;
        save.store();
        this.hooks.onHazard();
        this.hangar();
      });
      b.disabled = !open;
      b.setAttribute('aria-label', `ハザード ${i} ${h.name}${open ? '' : '（未解放）'}`);
      b.style.setProperty('--c', `#${h.themes[0]![0].toString(16).padStart(6, '0')}`);
      steps.append(b);
      if (open) buttons.push(b);
    });
    const lines = HAZARDS.slice(save.hazard === 0 ? 0 : 1, save.hazard + 1).map((h) => `<li>${h.adds}</li>`).join('');
    hz.append(
      steps,
      el('p', 'hz-name', `<b>${HAZARDS[save.hazard]!.name}</b>スコア ×${hazardScore(save.hazard).toFixed(1)}　コア ×${hazardCores(save.hazard).toFixed(1)}`),
      el('ul', '', lines),
      el('p', 'note', save.maxHazard < HAZARDS.length - 1 ? `ハザード ${save.maxHazard} をクリアすると次が開きます` : 'すべてのハザードが開いています'),
    );
    box.append(grid, hz, this.footer(back));
    this.show(box, [...buttons, back]);
  }

  // ───────────────────────── ラボ ─────────────────────────

  private lab(focus?: LabId): void {
    const { save, audio } = this;
    const { box, back } = this.screen('ラボ', `<span class="wallet">${CORE_ICON}<b>${save.cores.toLocaleString()}</b></span>`);
    const grid = el('div', 'lab');
    const buttons: HTMLButtonElement[] = [];
    for (const id of LAB_IDS) {
      const d = LAB[id];
      const lv = save.lab[id];
      const max = lv >= d.max;
      const cost = labCost(id, lv);
      const b = el('button', `node${max ? ' max' : save.cores >= cost ? ' ok' : ''}`,
        `<span class="ico">${icon(id)}</span><span class="body"><b>${d.name}</b><small>${d.desc}</small>${pips(lv, lv, d.max)}</span>` +
        `<em>${max ? 'MAX' : `${CORE_ICON}${cost}`}</em>`);
      b.addEventListener('click', () => {
        if (save.buy(id)) {
          audio.buy();
          this.lab(id);
        } else audio.ui();
      });
      if (max || save.cores < cost) b.setAttribute('aria-disabled', 'true');
      grid.append(b);
      buttons.push(b);
    }
    const spent = LAB_IDS.some((id) => save.lab[id] > 0);
    const foot = this.footer(back);
    if (spent) {
      const refund = this.modals.button('全額払い戻し', '', () => {
        save.refund();
        this.lab();
      });
      foot.append(refund);
      buttons.push(refund);
    }
    box.append(el('p', 'note', 'コアはプレイごとに獲得できます。払い戻しに手数料はかかりません。'), grid, foot);
    this.show(box, [...buttons, back]);
    if (focus) buttons[LAB_IDS.indexOf(focus)]?.focus();
  }

  // ───────────────────────── 実績・図鑑 ─────────────────────────

  private achievements(): void {
    const { save } = this;
    const { box, back } = this.screen('実績', `<span class="wallet">${save.achieved.size} / ${ACHIEVEMENT_IDS.length}</span>`);
    const list = el('ul', 'achievements');
    for (const id of ACHIEVEMENT_IDS) {
      const a = ACHIEVEMENTS[id];
      const f = FRAME_IDS.find((x) => FRAMES[x].unlock === id);
      list.append(el('li', save.achieved.has(id) ? 'done' : '',
        `${TROPHY}<span><b>${a.name}</b><small>${a.desc}${f ? `<br>解放: 機体「${FRAMES[f].name}」` : ''}</small></span><em>${CORE_ICON}${a.reward}</em>`));
    }
    box.append(list, this.footer(back));
    this.show(box, [back]);
  }

  private codex(): void {
    const { save } = this;
    const { box, back } = this.screen('図鑑', '');
    const t = save.totals;
    const facts = el('dl', 'facts');
    for (const [k, v] of [
      ['累計撃破', t.kills.toLocaleString()], ['出撃', t.runs.toLocaleString()], ['クリア', t.clears.toLocaleString()],
      ['プレイ時間', formatPlay(t.time)], ['最長生存', formatTime(t.bestTime)], ['最大コンボ', t.maxCombo.toLocaleString()],
      ['最高レベル', String(t.bestLevel)], ['ドライブ', t.overdrives.toLocaleString()],
    ] as const) {
      const d = el('div');
      d.append(el('dt', '', k), el('dd', '', v));
      facts.append(d);
    }
    const evo = el('div', 'book');
    for (const id of EVOLUTION_IDS) {
      const e = EVOLUTIONS[id];
      const seen = save.evolved.has(id);
      const n = el('div', seen ? 'entry' : 'entry unseen',
        `<span class="ico">${icon(seen ? id : e.base)}</span><span><b>${seen ? e.name : '未発見'}</b><small>${WEAPONS[e.base].name} Lv5 ＋ ${PASSIVES[e.requires].name}</small></span>`);
      n.style.setProperty('--c', e.color);
      evo.append(n);
    }
    const foes = el('div', 'book');
    for (const f of ENEMY_BOOK) {
      const n = save.killsBy[f.id];
      const row = el('div', n > 0 ? 'entry' : 'entry unseen',
        `<span class="ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true">${f.shape}</svg></span>` +
        `<span><b>${n > 0 ? f.name : '未遭遇'}</b><small>${n > 0 ? f.note : '撃破すると記録されます'}</small></span><em>${n.toLocaleString()}</em>`);
      row.style.setProperty('--c', f.color);
      foes.append(row);
    }
    box.append(facts, el('h3', '', `武器進化 ${save.evolved.size} / ${EVOLUTION_IDS.length}`), evo, el('h3', '', '敵性体'), foes, this.footer(back));
    this.show(box, [back]);
  }

  // ───────────────────────── 設定 ─────────────────────────

  settings(onBack: () => void): void {
    const { save, hooks, audio } = this;
    const s = save.settings;
    const { box, back } = this.screen('設定', '', onBack);
    const form = el('div', 'settings');
    const apply = (): void => {
      save.store();
      hooks.onSettings();
    };
    for (const [key, label] of [['bgm', 'BGM'], ['sfx', '効果音']] as const) {
      const row = el('label', 'row', `<span>${label}</span>`);
      const input = el('input');
      input.type = 'range';
      input.min = '0';
      input.max = '100';
      input.step = '5';
      input.value = String(Math.round(s[key] * 100));
      const out = el('output', '', `${input.value}%`);
      input.addEventListener('input', () => {
        s[key] = Number(input.value) / 100;
        out.textContent = `${input.value}%`;
        apply();
      });
      input.addEventListener('change', () => {
        if (key === 'sfx') audio.ui(true);
      });
      row.append(input, out);
      form.append(row);
    }
    for (const [key, label, note] of [
      ['shake', '画面の揺れ', '被弾や爆発でカメラを揺らす'],
      ['calm', '閃光を抑える', '画面全体の光と歪みを弱める'],
      ['numbers', 'ダメージ数値', '与えたダメージを表示する'],
      ['light', '軽量描画', '解像度を下げて動作を軽くする'],
    ] as const) {
      const row = el('label', 'row', `<span>${label}<small>${note}</small></span>`);
      const input = el('input', 'switch');
      input.type = 'checkbox';
      input.checked = s[key];
      input.addEventListener('change', () => {
        s[key] = input.checked;
        audio.ui(true);
        apply();
      });
      row.append(input);
      form.append(row);
    }
    box.append(form, this.footer(back));
    this.show(box, [back], onBack);
  }

  // ───────────────────────── 共通部品 ─────────────────────────

  private enter(start: HTMLButtonElement): void {
    const f = document.activeElement;
    if (f instanceof HTMLButtonElement && f !== start && f.closest('.title-box')) f.click();
    else this.hooks.onStart();
  }

  private screen(title: string, side: string, onBack: () => void = () => this.title()): { box: HTMLElement; back: HTMLButtonElement } {
    const box = el('div', 'panel screen');
    box.append(el('header', '', `<h2>${title}</h2>${side}`));
    return { box, back: this.modals.button('戻る', 'primary', onBack) };
  }

  private footer(back: HTMLButtonElement): HTMLElement {
    const row = el('div', 'actions sticky');
    row.append(back);
    return row;
  }

  private show(box: HTMLElement, buttons: HTMLButtonElement[], onBack: () => void = () => this.title()): void {
    // 同じ画面の再描画ではスクロール位置を保つ
    this.modals.open('dim', box, buttons, 0, { Escape: onBack });
  }
}

function formatPlay(seconds: number): string {
  const m = Math.floor(seconds / 60);
  return m >= 60 ? `${Math.floor(m / 60)}時間${m % 60}分` : `${m}分`;
}
