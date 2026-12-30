/** キーボードとフローティング仮想ジョイスティックを 1 本の移動ベクトルに統合する */
export class InputManager {
  /** 画面基準の移動ベクトル。長さは 0〜1 */
  readonly move = { x: 0, y: 0 };
  /** ゲームプレイ中だけジョイスティックを受け付ける */
  enabled = false;
  onKey: ((code: string) => boolean) | null = null;
  onFirstGesture: (() => void) | null = null;

  private readonly keys = new Set<string>();
  private pointerId = -1;
  private ox = 0;
  private oy = 0;
  private jx = 0;
  private jy = 0;
  private readonly base: HTMLElement;
  private readonly knob: HTMLElement;
  private static readonly RADIUS = 56;

  constructor(surface: HTMLElement, overlay: HTMLElement) {
    this.base = document.createElement('div');
    this.base.className = 'joystick';
    this.knob = document.createElement('div');
    this.knob.className = 'joystick-knob';
    this.base.append(this.knob);
    overlay.append(this.base);

    const gesture = (): void => this.onFirstGesture?.();
    window.addEventListener('pointerdown', gesture, { capture: true });
    window.addEventListener('pointerup', gesture, { capture: true });

    window.addEventListener('keydown', (e) => {
      gesture();
      // 音量スライダー等の操作はブラウザに任せる
      if (e.target instanceof HTMLInputElement && e.code !== 'Escape') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      this.keys.add(e.code);
      if (!e.repeat && this.onKey?.(e.code)) e.preventDefault();
      else if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      // フォーカス中ボタンの Space クリックとポーズ操作が二重に効くのを防ぐ
      if (e.code === 'Space') e.preventDefault();
    });
    window.addEventListener('blur', () => this.reset());

    surface.addEventListener('pointerdown', (e) => {
      if (!this.enabled || this.pointerId !== -1) return;
      e.preventDefault();
      this.pointerId = e.pointerId;
      this.ox = e.clientX;
      this.oy = e.clientY;
      this.jx = this.jy = 0;
      try {
        surface.setPointerCapture(e.pointerId);
      } catch {
        /* 合成イベントではキャプチャできないことがある */
      }
      this.draw();
      this.base.classList.add('on');
    });
    surface.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.pointerId) return;
      let dx = e.clientX - this.ox;
      let dy = e.clientY - this.oy;
      const len = Math.hypot(dx, dy);
      const R = InputManager.RADIUS;
      if (len > R) {
        // 指が外に出たら土台ごと追従させ、切り返しの反応を保つ
        const over = (len - R) / len;
        this.ox += dx * over;
        this.oy += dy * over;
        dx -= dx * over;
        dy -= dy * over;
      }
      this.jx = dx / R;
      this.jy = dy / R;
      this.draw();
    });
    const up = (e: PointerEvent): void => {
      if (e.pointerId === this.pointerId) this.releaseStick();
    };
    surface.addEventListener('pointerup', up);
    surface.addEventListener('pointercancel', up);
    surface.addEventListener('lostpointercapture', up);
    surface.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  reset(): void {
    this.keys.clear();
    this.releaseStick();
  }

  update(): void {
    let x = 0;
    let y = 0;
    const k = this.keys;
    if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
    if (k.has('KeyW') || k.has('ArrowUp')) y -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) y += 1;
    if (x === 0 && y === 0 && this.pointerId !== -1) {
      const len = Math.hypot(this.jx, this.jy);
      if (len > 0.12) {
        // デッドゾーンの外側を 0〜1 に引き伸ばす（7 割倒せば全速）
        const mag = Math.min(1, (len - 0.12) / 0.58);
        x = (this.jx / len) * mag;
        y = (this.jy / len) * mag;
      }
    }
    const l = Math.hypot(x, y);
    if (l > 1) {
      x /= l;
      y /= l;
    }
    this.move.x = x;
    this.move.y = y;
  }

  private releaseStick(): void {
    this.pointerId = -1;
    this.jx = this.jy = 0;
    this.base.classList.remove('on');
  }

  private draw(): void {
    const R = InputManager.RADIUS;
    this.base.style.transform = `translate(${this.ox}px, ${this.oy}px)`;
    this.knob.style.transform = `translate(${this.jx * R}px, ${this.jy * R}px)`;
  }
}
