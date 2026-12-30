import type { AudioEngine } from '../core/AudioEngine';
import type { Engine } from '../core/Engine';
import { HAZARDS } from '../data/meta';
import { BOSSES, EVENTS, RUN_LENGTH, type BossRank } from '../data/waves';
import { MAX_LEVEL, PASSIVES, PASSIVE_IDS, WEAPONS } from '../data/weapons';
import type { GameContext } from '../game/context';
import { CORE_ICON, icon, PAUSE_ICON, SOUND_OFF, SOUND_ON } from './icons';

interface FloatText {
  x: number;
  y: number;
  z: number;
  vx: number;
  text: string;
  color: string;
  crit: boolean;
  /** 大ダメージほど大きく見せる */
  scale: number;
  age: number;
  life: number;
}

const MAX_TEXTS = 110;
const NUMBER_FONT = '"Bahnschrift","DIN Alternate","Roboto Condensed","Arial Narrow",system-ui,sans-serif';

export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html) n.innerHTML = html;
  return n;
}

/** HP・XP・タイマー等の DOM と、ダメージ数値用の 2D Canvas オーバーレイ */
export class HUD {
  readonly root = el('div', 'hud');
  readonly pauseButton = el('button', 'icon-btn', PAUSE_ICON);
  readonly muteButton = el('button', 'icon-btn');
  /** オーバードライブの発動ボタン兼ゲージ */
  readonly driveButton = el('button', 'drive', `<span class="drive-ico">${icon('drive')}</span><kbd>E</kbd>`);
  showNumbers = true;
  /** デモ中はダメージ数値も出さない */
  quiet = true;

  private readonly canvas = el('canvas', 'fx-canvas');
  private readonly g: CanvasRenderingContext2D;
  private dpr = 1;
  private readonly texts: FloatText[] = [];
  private readonly freeTexts: FloatText[] = [];
  private readonly xpFill = el('i');
  private readonly levelText = el('b');
  private readonly timer = el('div', 'timer');
  private readonly kills = el('div', 'kills');
  private readonly hpFill = el('i', 'hp-fill');
  private readonly hpGhost = el('i', 'hp-ghost');
  private readonly hpText = el('span');
  private readonly slots = el('div', 'slots');
  private readonly bossBox = el('div', 'boss');
  private readonly bossName = el('span');
  private readonly bossFill = el('i');
  private readonly bannerBox = el('div', 'banner');
  private readonly comboBox = el('div', 'combo');
  private readonly comboNum = el('b');
  private readonly comboBar = el('i');
  private readonly coreText = el('b');
  private readonly hazardTag = el('div', 'hazard-tag');
  private readonly track = el('div', 'track');
  private readonly trackFill = el('i');
  private driveState = '';
  private readonly vignette = el('div', 'vignette');
  private bannerTimer = 0;
  private loadoutKey = '';
  private readonly pt = { x: 0, y: 0 };
  /** 値が変わったときだけ DOM を触るためのキャッシュ */
  private readonly cache = new Map<Element, string>();

  constructor(overlay: HTMLElement, private readonly engine: Engine, audio: AudioEngine) {
    const ctx2d = this.canvas.getContext('2d');
    if (!ctx2d) throw new Error('Canvas 2D is not available');
    this.g = ctx2d;
    for (let i = 0; i < MAX_TEXTS; i++) {
      this.freeTexts.push({ x: 0, y: 0, z: 0, vx: 0, text: '', color: '', crit: false, scale: 1, age: 0, life: 1 });
    }

    const xp = el('div', 'xp');
    xp.append(this.xpFill);
    const left = el('div', 'hud-left');
    const lv = el('div', 'level', '<small>LV</small>');
    lv.append(this.levelText);
    const hp = el('div', 'hp');
    hp.append(this.hpGhost, this.hpFill, this.hpText);
    const row = el('div', 'hud-row');
    row.append(lv, hp);
    left.append(row, this.slots);

    const mid = el('div', 'hud-mid');
    const bossBar = el('div', 'boss-bar');
    bossBar.append(this.bossFill);
    this.bossBox.append(this.bossName, bossBar);
    this.track.append(this.trackFill);
    for (const ev of EVENTS) {
      if (ev.kind !== 'boss') continue;
      const m = el('u', ev.rank);
      m.style.left = `${(ev.at / RUN_LENGTH) * 100}%`;
      this.track.append(m);
    }
    mid.append(this.timer, this.track, this.bossBox);

    const cores = el('div', 'cores', CORE_ICON);
    cores.append(this.coreText);
    const comboTrack = el('span', 'combo-bar');
    comboTrack.append(this.comboBar);
    this.comboBox.append(this.comboNum, el('small', '', 'COMBO'), comboTrack);
    this.driveButton.setAttribute('aria-label', 'オーバードライブ');

    const right = el('div', 'hud-right');
    this.pauseButton.setAttribute('aria-label', 'ポーズ');
    const buttons = el('div', 'hud-buttons');
    buttons.append(this.pauseButton);
    const tally = el('div', 'tally');
    tally.append(this.kills, cores, this.hazardTag);
    right.append(tally, buttons);

    this.root.append(xp, left, mid, right, this.comboBox, this.driveButton);
    overlay.append(this.canvas, this.vignette, this.root, this.bannerBox, this.muteButton);
    this.muteButton.classList.add('mute');
    this.syncMute(audio.muted);
    window.addEventListener('resize', () => this.resize());
    this.resize();
    this.show(false);
  }

  syncMute(muted: boolean): void {
    this.muteButton.innerHTML = muted ? SOUND_OFF : SOUND_ON;
    this.muteButton.setAttribute('aria-label', muted ? 'サウンドをオンにする' : 'サウンドをミュートする');
    this.muteButton.setAttribute('aria-pressed', String(muted));
  }

  show(on: boolean): void {
    this.root.classList.toggle('on', on);
  }

  reset(): void {
    this.freeTexts.push(...this.texts);
    this.texts.length = 0;
    this.loadoutKey = '';
    this.bannerTimer = 0;
    this.bannerBox.classList.remove('on');
    this.vignette.classList.remove('hit', 'low');
    this.driveState = '';
  }

  driveFlash(): void {
    this.driveButton.classList.remove('fire');
    void this.driveButton.offsetWidth;
    this.driveButton.classList.add('fire');
  }

  damage(x: number, y: number, z: number, amount: number, crit: boolean): void {
    if (!this.showNumbers) return;
    // 大群戦では通常ヒットを間引き、読める量に抑える（クリティカルは必ず出す）
    if (!crit && this.texts.length > 55 && Math.random() < 0.6) return;
    this.push(x, y, z, String(Math.max(1, Math.round(amount))), crit ? (amount >= 150 ? '#ffae3d' : '#ffe14d') : '#eafcff', crit, Math.min(1.4, 0.9 + Math.log10(Math.max(1, amount)) * 0.13));
  }

  popup(x: number, y: number, z: number, text: string, color: string): void {
    this.push(x, y, z, text, color, true);
  }

  banner(title: string, sub: string, tone: 'warn' | 'danger' | 'good'): void {
    if (this.quiet) return;
    this.bannerBox.className = `banner ${tone}`;
    this.bannerBox.replaceChildren(el('strong', '', title), el('span', '', sub));
    void this.bannerBox.offsetWidth; // アニメーションを頭から再生し直す
    this.bannerBox.classList.add('on');
    this.bannerTimer = 2.6;
  }

  hurt(): void {
    if (this.quiet) return;
    this.vignette.classList.remove('hit');
    void this.vignette.offsetWidth;
    this.vignette.classList.add('hit');
  }

  update(dt: number, ctx: GameContext): void {
    if (this.bannerTimer > 0 && (this.bannerTimer -= dt) <= 0) this.bannerBox.classList.remove('on');
    const { player, state, enemies, drive } = ctx;
    if (!this.quiet) {
      this.style(this.xpFill, `scaleX(${(player.xp / player.xpNext).toFixed(3)})`);
      this.text(this.levelText, String(player.level));
      this.text(this.timer, formatTime(state.time));
      this.text(this.kills, `${state.kills.toLocaleString()} KILLS`);
      const hp = Math.max(0, player.hp / player.maxHp);
      this.style(this.hpFill, `scaleX(${hp.toFixed(3)})`);
      this.style(this.hpGhost, `scaleX(${hp.toFixed(3)})`);
      this.text(this.hpText, `${Math.ceil(player.hp)} / ${player.maxHp}`);
      this.vignette.classList.toggle('low', hp > 0 && hp < 0.3);
      const boss = enemies.leadBoss();
      this.bossBox.classList.toggle('on', !!boss);
      if (boss?.boss) {
        this.text(this.bossName, bossLabel(boss.boss.rank));
        this.style(this.bossFill, `scaleX(${Math.max(0, boss.hp / boss.maxHp).toFixed(3)})`);
      }
      this.style(this.trackFill, `scaleX(${Math.min(1, state.time / RUN_LENGTH).toFixed(3)})`);
      this.text(this.coreText, String(state.run.cores));
      this.text(this.hazardTag, state.hazard > 0 ? `HAZARD ${state.hazard}  ${HAZARDS[state.hazard]!.name}` : '');
      this.comboBox.classList.toggle('on', drive.combo >= 10);
      if (drive.combo >= 10) {
        this.text(this.comboNum, drive.combo.toLocaleString());
        this.style(this.comboBar, `scaleX(${Math.max(0, drive.comboLeft).toFixed(2)})`);
      }
      this.updateDrive(drive.active ? 'active' : drive.ready ? 'ready' : 'idle', drive.active ? drive.remaining : drive.gauge);
      this.updateSlots(ctx);
    }
    this.draw(dt, ctx);
  }

  // ───────────────────────── 内部処理 ─────────────────────────

  private updateDrive(state: string, value: number): void {
    const key = `${state}${Math.round(value * 100)}`;
    if (key === this.driveState) return;
    this.driveState = key;
    this.driveButton.classList.toggle('ready', state === 'ready');
    this.driveButton.classList.toggle('active', state === 'active');
    this.driveButton.style.setProperty('--v', `${Math.round(value * 100)}%`);
  }

  private updateSlots({ weapons, player }: GameContext): void {
    const key =
      weapons.slots.map((s) => `${s.id}${s.level}${s.evolution ? 'E' : ''}`).join() +
      PASSIVE_IDS.map((id) => player.passives[id]).join();
    if (key === this.loadoutKey) return;
    this.loadoutKey = key;
    const w = el('div', 'slot-row');
    for (const s of weapons.slots) {
      const def = s.evolution ?? WEAPONS[s.id];
      const n = el('div', s.evolution ? 'slot evo' : 'slot', icon(s.evolution?.id ?? s.id) + pips(s.level));
      n.style.color = def.color;
      n.title = def.name;
      w.append(n);
    }
    const p = el('div', 'slot-row passive');
    for (const id of PASSIVE_IDS) {
      if (player.passives[id] === 0) continue;
      const n = el('div', 'slot', icon(id) + pips(player.passives[id]));
      n.style.color = PASSIVES[id].color;
      n.title = PASSIVES[id].name;
      p.append(n);
    }
    this.slots.replaceChildren(w, p);
  }

  private draw(dt: number, ctx: GameContext): void {
    const g = this.g;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.engine.width, this.engine.height);
    if (this.quiet) return;
    this.drawPlayerBar(ctx);
    const boss = ctx.enemies.leadBoss();
    if (boss) this.drawPointer(boss.x, boss.z, '#ff5a6e');
    const cache = ctx.gems.cache();
    if (cache) this.drawPointer(cache.x, cache.z, '#ffd76a');
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    let font = '';
    for (let i = 0; i < this.texts.length; ) {
      const t = this.texts[i]!;
      t.age += dt;
      if (t.age >= t.life) {
        this.texts[i] = this.texts[this.texts.length - 1]!;
        this.texts.pop();
        this.freeTexts.push(t);
        continue;
      }
      i++;
      const k = t.age / t.life;
      if (!this.engine.project(t.x + t.vx * k, t.y + 1.5 * (1 - (1 - k) * (1 - k)), t.z, this.pt)) continue;
      const pop = t.crit ? 1 + Math.max(0, 1 - t.age * 7) * 0.9 : 1 + Math.max(0, 1 - t.age * 10) * 0.35;
      const size = Math.round((t.crit ? 21 : 15) * pop * t.scale);
      const f = `${t.crit ? 800 : 700} ${size}px ${NUMBER_FONT}`;
      if (f !== font) g.font = font = f;
      g.globalAlpha = k > 0.6 ? (1 - k) / 0.4 : 1;
      g.lineWidth = t.crit ? 4 : 3;
      g.strokeStyle = 'rgba(2,4,14,.85)';
      g.strokeText(t.text, this.pt.x, this.pt.y);
      g.fillStyle = t.color;
      g.fillText(t.text, this.pt.x, this.pt.y);
    }
    g.globalAlpha = 1;
  }

  /** 視線を動かさず残量が分かるよう、自機の足元にも HP を出す */
  private drawPlayerBar({ player }: GameContext): void {
    if (!player.alive || player.hp >= player.maxHp) return;
    if (!this.engine.project(player.x, 0, player.z + 1.5, this.pt)) return;
    const g = this.g;
    const w = 46;
    const x = this.pt.x - w / 2;
    const k = player.hp / player.maxHp;
    g.fillStyle = 'rgba(2,4,14,.75)';
    g.fillRect(x - 1, this.pt.y - 1, w + 2, 6);
    g.fillStyle = k < 0.3 ? '#ff4060' : '#5dffa0';
    g.fillRect(x, this.pt.y, w * k, 4);
  }

  /** 画面外のボスや宝箱の方向を画面端の矢印で示す */
  private drawPointer(x: number, z: number, color: string): void {
    const { width: W, height: H } = this.engine;
    this.engine.project(x, 1, z, this.pt);
    const m = 34;
    if (this.pt.x > m && this.pt.x < W - m && this.pt.y > m && this.pt.y < H - m) return;
    const a = Math.atan2(this.pt.y - H / 2, this.pt.x - W / 2);
    const r = Math.min((W / 2 - m) / Math.abs(Math.cos(a) || 1e-6), (H / 2 - m) / Math.abs(Math.sin(a) || 1e-6));
    const g = this.g;
    g.save();
    g.translate(W / 2 + Math.cos(a) * r, H / 2 + Math.sin(a) * r);
    g.rotate(a);
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(16, 0);
    g.lineTo(-9, -12);
    g.lineTo(-3, 0);
    g.lineTo(-9, 12);
    g.fill();
    g.restore();
  }

  private push(x: number, y: number, z: number, text: string, color: string, crit: boolean, scale = 1): void {
    if (this.quiet) return;
    const t = this.freeTexts.pop();
    if (!t) return;
    t.x = x + (Math.random() - 0.5) * 0.9;
    t.y = y;
    t.z = z;
    t.vx = (Math.random() - 0.5) * 1.4;
    t.text = text;
    t.color = color;
    t.crit = crit;
    t.scale = scale;
    t.age = 0;
    t.life = crit ? 0.85 : 0.58;
    this.texts.push(t);
  }

  private text(n: Element, v: string): void {
    if (this.cache.get(n) === v) return;
    this.cache.set(n, v);
    n.textContent = v;
  }

  private style(n: HTMLElement, transform: string): void {
    if (this.cache.get(n) === transform) return;
    this.cache.set(n, transform);
    n.style.transform = transform;
  }

  private resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(window.innerWidth * this.dpr);
    this.canvas.height = Math.round(window.innerHeight * this.dpr);
  }
}

function bossLabel(rank: BossRank): string {
  return BOSSES[rank].name;
}

/** prev を渡すと、今回上がる分を点滅させる */
export function pips(level: number, prev = level, max = MAX_LEVEL): string {
  let s = '<span class="pips">';
  for (let i = 0; i < max; i++) s += `<i${i < level ? ` class="on${i >= prev ? ' up' : ''}"` : ''}></i>`;
  return `${s}</span>`;
}
