import type { AudioEngine } from '../core/AudioEngine';
import { ACHIEVEMENTS, FRAMES, FRAME_IDS, type AchievementId } from '../data/meta';
import { el } from './HUD';
import { icon, TROPHY } from './icons';
import type { IconId } from '../game/LevelUp';

/** ゲーム画面に重ねる演出（ボス登場、進化カットイン、通知、コンボ表示） */
export class Cinematics {
  /** デモ中は何も出さない */
  quiet = true;
  private readonly boss = el('div', 'cine-boss');
  private readonly evo = el('div', 'cine-evo');
  private readonly toasts = el('div', 'toasts');
  private readonly comboPop = el('div', 'combo-pop');
  private readonly queue: { html: string; color: string }[] = [];
  private toastTimer = 0;
  private bossTimer = 0;
  private evoTimer = 0;

  constructor(overlay: HTMLElement, private readonly audio: AudioEngine) {
    overlay.append(this.boss, this.evo, this.comboPop, this.toasts);
  }

  reset(): void {
    this.boss.classList.remove('on');
    this.evo.classList.remove('on');
    this.comboPop.classList.remove('on');
    this.bossTimer = this.evoTimer = 0;
  }

  bossIntro(title: string, name: string, seconds: number): void {
    if (this.quiet) return;
    this.boss.replaceChildren(el('i'), el('i'), el('small', '', title), nameLine(name));
    restart(this.boss);
    this.bossTimer = seconds;
  }

  evolution(id: IconId, name: string, color: string, seconds: number): void {
    if (this.quiet) return;
    this.evo.style.setProperty('--c', color);
    this.evo.replaceChildren(el('div', 'rays'), el('div', 'evo-ico', icon(id)), el('small', '', 'EVOLUTION'), nameLine(name));
    restart(this.evo);
    this.evoTimer = seconds;
  }

  combo(n: number, cores: number): void {
    if (this.quiet) return;
    this.comboPop.replaceChildren(el('b', '', n.toLocaleString()), el('span', '', 'COMBO'), el('small', '', `コア +${cores}`));
    restart(this.comboPop);
    this.audio.combo();
  }

  achievement(id: AchievementId): void {
    const a = ACHIEVEMENTS[id];
    this.toast(`${TROPHY}<span><small>実績達成</small><b>${a.name}</b><em>コア +${a.reward}</em></span>`, '#ffd76a');
    for (const f of FRAME_IDS) {
      if (FRAMES[f].unlock === id) {
        this.toast(`${icon(f)}<span><small>新しい機体</small><b>${FRAMES[f].name}</b><em>機体画面で選択できます</em></span>`, FRAMES[f].color);
      }
    }
  }

  toast(html: string, color: string): void {
    this.queue.push({ html, color });
  }

  update(dt: number): void {
    if (this.bossTimer > 0 && (this.bossTimer -= dt) <= 0) this.boss.classList.remove('on');
    if (this.evoTimer > 0 && (this.evoTimer -= dt) <= 0) this.evo.classList.remove('on');
    this.toastTimer -= dt;
    if (this.toastTimer <= 0 && this.queue.length > 0) {
      const t = this.queue.shift()!;
      const n = el('div', 'toast', t.html);
      n.style.setProperty('--c', t.color);
      n.setAttribute('role', 'status');
      this.toasts.append(n);
      this.audio.achievement();
      window.setTimeout(() => n.remove(), 4200);
      this.toastTimer = 0.7;
    }
  }
}

/** 1 文字ずつ時間差で現れる見出し */
function nameLine(text: string): HTMLElement {
  const b = el('b');
  b.setAttribute('aria-label', text);
  [...text].forEach((ch, i) => {
    const s = el('span');
    s.textContent = ch === ' ' ? '\u00a0' : ch;
    s.style.setProperty('--i', String(i));
    s.setAttribute('aria-hidden', 'true');
    b.append(s);
  });
  return b;
}

function restart(n: HTMLElement): void {
  n.classList.remove('on');
  void n.offsetWidth;
  n.classList.add('on');
}
