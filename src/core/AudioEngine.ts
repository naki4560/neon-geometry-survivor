/** 音声ファイルを使わず、すべて Web Audio API で合成する効果音 & BGM */

const C5 = 523.25;
/** C メジャーペンタトニック（C D E G A）の半音オフセット */
const PENTA = [0, 2, 4, 7, 9];
const midi = (n: number): number => 440 * Math.pow(2, (n - 69) / 12);

/** Am – F – C – G。XP 音のペンタトニックがどの和音にも濁らず乗る進行 */
const CHORDS: readonly (readonly number[])[] = [
  [57, 60, 64, 67],
  [53, 57, 60, 64],
  [48, 55, 60, 64],
  [55, 59, 62, 67],
];
const BOSS_CHORDS: readonly (readonly number[])[] = [
  [57, 60, 64, 69],
  [57, 60, 63, 69],
  [53, 57, 60, 65],
  [52, 56, 59, 64],
];
const ARP = [0, 2, 1, 3, 2, 1, 3, 2, 0, 3, 1, 2, 3, 1, 2, 3];

export type MusicMode = 'title' | 'play' | 'boss' | 'result';

interface ToneOptions {
  type?: OscillatorType;
  from: number;
  to?: number;
  dur: number;
  gain: number;
  delay?: number;
  attack?: number;
  lowpass?: number;
}

export class AudioEngine {
  muted: boolean;
  /** デモ画面など、効果音だけを止めたいときに使う */
  sfxEnabled = false;

  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfx!: GainNode;
  private music!: GainNode;
  private musicFilter!: BiquadFilterNode;
  private echo!: GainNode;
  private noise!: AudioBuffer;
  private readonly gates = new Map<string, number>();
  private voices = 0;
  private xpCombo = 0;
  private xpLast = -10;
  private mode: MusicMode = 'title';
  private intensity = 0;
  private step = 0;
  private nextStep = 0;
  private timer = 0;

  constructor() {
    this.muted = readFlag('ngs.muted');
  }

  /** ユーザー操作のハンドラ内から呼ぶこと（自動再生制限対策） */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !document.hidden) void this.ctx.resume().catch(() => undefined);
      return;
    }
    let ctx: AudioContext;
    try {
      ctx = new AudioContext({ latencyHint: 'interactive' });
    } catch {
      return; // 音が出せない環境でもゲームは続行する
    }
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 1.15;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.18;
    this.master.connect(comp).connect(ctx.destination);

    this.sfx = ctx.createGain();
    this.sfx.gain.value = 0.75;
    this.sfx.connect(this.master);
    this.music = ctx.createGain();
    this.music.gain.value = 0.52;
    this.musicFilter = ctx.createBiquadFilter();
    this.musicFilter.type = 'lowpass';
    this.musicFilter.frequency.value = 9000;
    this.music.connect(this.musicFilter).connect(this.master);

    // 付点 8 分のフィードバックディレイで空間を作る
    this.echo = ctx.createGain();
    this.echo.gain.value = 0.35;
    const delay = ctx.createDelay(1);
    delay.delayTime.value = (60 / 124) * 0.75;
    const fb = ctx.createGain();
    fb.gain.value = 0.38;
    this.echo.connect(delay);
    delay.connect(fb).connect(delay);
    delay.connect(this.musicFilter);

    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    this.nextStep = ctx.currentTime + 0.08;
    this.timer = window.setInterval(() => this.schedule(), 50);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void ctx.suspend().catch(() => undefined);
      else void ctx.resume().catch(() => undefined);
    });
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    writeFlag('ngs.muted', this.muted);
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 1.15, this.ctx.currentTime, 0.02);
    return this.muted;
  }

  setMusic(mode: MusicMode): void {
    if (this.mode !== mode) this.step = 0;
    this.mode = mode;
  }

  /** 0〜1。上がるほどドラムやレイヤーが増える */
  setIntensity(v: number): void {
    this.intensity = v;
  }

  /** ポーズ・レベルアップ中は BGM をこもらせる */
  setMuffled(on: boolean): void {
    if (this.ctx) this.musicFilter.frequency.setTargetAtTime(on ? 520 : 9000, this.ctx.currentTime, 0.12);
  }

  dispose(): void {
    clearInterval(this.timer);
    void this.ctx?.close();
  }

  // ───────────────────────── 効果音 ─────────────────────────

  /** 連続取得でペンタトニックを駆け上がる。1.1 秒途切れるとリセット */
  xp(): void {
    if (!this.ready('xp', 0.042)) return;
    const now = this.ctx!.currentTime;
    if (now - this.xpLast > 1.1) this.xpCombo = 0;
    this.xpLast = now;
    const i = Math.min(this.xpCombo++, 19);
    const f = C5 * Math.pow(2, Math.floor(i / 5) + PENTA[i % 5]! / 12);
    this.tone({ type: 'sine', from: f, dur: 0.16, gain: 0.16 });
    this.tone({ type: 'triangle', from: f * 2, dur: 0.07, gain: 0.05 });
  }

  shoot(): void {
    if (!this.ready('shoot', 0.055)) return;
    this.tone({ type: 'square', from: 1150, to: 260, dur: 0.075, gain: 0.05, lowpass: 3800 });
  }

  hit(crit: boolean): void {
    if (!this.ready(crit ? 'crit' : 'hit', crit ? 0.06 : 0.038)) return;
    const j = 0.9 + Math.random() * 0.2;
    this.tone({ type: 'triangle', from: (crit ? 900 : 520) * j, to: 140, dur: 0.045, gain: crit ? 0.17 : 0.1 });
    this.burst({ dur: 0.022, gain: crit ? 0.13 : 0.07, freq: crit ? 5200 : 3300, type: 'bandpass', q: 1.2 });
  }

  kill(big: boolean): void {
    if (!this.ready(big ? 'killBig' : 'kill', big ? 0.09 : 0.05)) return;
    const j = 0.85 + Math.random() * 0.3;
    this.tone({ type: 'square', from: (big ? 260 : 420) * j, to: 60, dur: big ? 0.2 : 0.09, gain: big ? 0.13 : 0.06, lowpass: 1800 });
    this.burst({ dur: big ? 0.2 : 0.08, gain: big ? 0.18 : 0.07, freq: big ? 900 : 2200, type: 'bandpass', q: 0.7 });
  }

  explode(size = 1): void {
    if (!this.ready('explode', 0.07)) return;
    this.tone({ type: 'sine', from: 150, to: 34, dur: 0.28 * size, gain: 0.3 });
    this.burst({ dur: 0.3 * size, gain: 0.2, freq: 1300, to: 180, type: 'lowpass', q: 0.4 });
  }

  zap(): void {
    if (!this.ready('zap', 0.1)) return;
    this.burst({ dur: 0.16, gain: 0.17, freq: 5200, to: 1300, type: 'bandpass', q: 1.6 });
    for (let i = 0; i < 3; i++) {
      this.tone({ type: 'sawtooth', from: 1700 + Math.random() * 1600, to: 180, dur: 0.05, gain: 0.05, delay: i * 0.028 });
    }
  }

  wave(): void {
    if (!this.ready('wave', 0.2)) return;
    this.tone({ type: 'sine', from: 210, to: 45, dur: 0.42, gain: 0.3 });
    this.burst({ dur: 0.42, gain: 0.09, freq: 420, to: 2600, type: 'bandpass', q: 0.9 });
  }

  missile(): void {
    if (!this.ready('missile', 0.08)) return;
    this.burst({ dur: 0.24, gain: 0.09, freq: 700, to: 3200, type: 'bandpass', q: 1.4 });
  }

  laser(dur: number): void {
    if (!this.ready('laser', 0.3)) return;
    this.tone({ type: 'sawtooth', from: 98, to: 82, dur, gain: 0.1, lowpass: 1500, attack: 0.04 });
    this.tone({ type: 'sawtooth', from: 196.6, to: 165, dur, gain: 0.08, lowpass: 2600, attack: 0.04 });
    this.tone({ type: 'sine', from: 1900, to: 740, dur: 0.22, gain: 0.07 });
  }

  hurt(): void {
    if (!this.ready('hurt', 0.15)) return;
    this.tone({ type: 'sawtooth', from: 230, to: 55, dur: 0.28, gain: 0.26, lowpass: 1200 });
    this.burst({ dur: 0.14, gain: 0.24, freq: 900, type: 'lowpass', q: 0.8 });
  }

  heal(): void {
    if (!this.ready('heal', 0.1)) return;
    [72, 76, 79, 84].forEach((n, i) => this.tone({ from: midi(n), dur: 0.26, gain: 0.12, delay: i * 0.055 }));
  }

  magnet(): void {
    if (!this.ready('magnet', 0.1)) return;
    this.tone({ type: 'triangle', from: 180, to: 1500, dur: 0.45, gain: 0.18 });
    this.tone({ type: 'sine', from: 360, to: 3000, dur: 0.45, gain: 0.07, delay: 0.04 });
  }

  levelUp(): void {
    if (!this.ready('levelUp', 0.3)) return;
    [60, 64, 67, 72, 76, 79, 84].forEach((n, i) => {
      this.tone({ type: 'triangle', from: midi(n), dur: 0.4, gain: 0.15, delay: i * 0.05 });
      this.tone({ type: 'square', from: midi(n), dur: 0.12, gain: 0.03, delay: i * 0.05, lowpass: 3000 });
    });
  }

  evolve(): void {
    if (!this.ready('evolve', 0.5)) return;
    this.tone({ type: 'sawtooth', from: 55, to: 440, dur: 0.75, gain: 0.13, lowpass: 2200, attack: 0.2 });
    [69, 72, 76, 81, 84, 88, 93].forEach((n, i) =>
      this.tone({ type: 'triangle', from: midi(n), dur: 0.75, gain: 0.13, delay: 0.3 + i * 0.06 }));
    this.burst({ dur: 0.9, gain: 0.12, freq: 700, to: 7000, type: 'bandpass', q: 0.8 });
  }

  bossWarning(): void {
    if (!this.ready('warning', 1)) return;
    for (let i = 0; i < 4; i++) {
      this.tone({ type: 'sawtooth', from: 392, to: 370, dur: 0.24, gain: 0.15, delay: i * 0.52, lowpass: 1700 });
      this.tone({ type: 'sawtooth', from: 277, to: 262, dur: 0.24, gain: 0.15, delay: i * 0.52 + 0.26, lowpass: 1700 });
    }
    this.tone({ type: 'sine', from: 60, to: 38, dur: 2.2, gain: 0.3, attack: 0.3 });
  }

  bossAttack(): void {
    if (!this.ready('bossAttack', 0.12)) return;
    this.tone({ type: 'square', from: 340, to: 90, dur: 0.2, gain: 0.11, lowpass: 1500 });
  }

  bossDown(): void {
    if (!this.ready('bossDown', 0.5)) return;
    this.tone({ type: 'sine', from: 190, to: 24, dur: 1.5, gain: 0.5 });
    this.burst({ dur: 1.6, gain: 0.34, freq: 3200, to: 90, type: 'lowpass', q: 0.4 });
    [57, 64, 69, 76, 81].forEach((n, i) =>
      this.tone({ type: 'triangle', from: midi(n), dur: 1.1, gain: 0.12, delay: 0.25 + i * 0.08 }));
  }

  ui(accept = false): void {
    if (!this.ready('ui', 0.03, true)) return;
    if (accept) {
      this.tone({ type: 'triangle', from: 660, dur: 0.1, gain: 0.13 });
      this.tone({ type: 'triangle', from: 990, dur: 0.16, gain: 0.13, delay: 0.06 });
    } else {
      this.tone({ type: 'sine', from: 880, dur: 0.045, gain: 0.05 });
    }
  }

  gameOver(): void {
    if (!this.ready('gameOver', 1, true)) return;
    [69, 65, 62, 57, 50].forEach((n, i) =>
      this.tone({ type: 'sawtooth', from: midi(n), to: midi(n) * 0.97, dur: 0.5, gain: 0.13, delay: i * 0.17, lowpass: 1500 }));
    this.tone({ type: 'sine', from: 120, to: 28, dur: 1.6, gain: 0.32 });
  }

  victory(): void {
    if (!this.ready('victory', 1, true)) return;
    [60, 64, 67, 72, 67, 72, 76, 84].forEach((n, i) => {
      this.tone({ type: 'triangle', from: midi(n), dur: 0.55, gain: 0.16, delay: i * 0.11 });
      this.tone({ type: 'square', from: midi(n - 12), dur: 0.3, gain: 0.04, delay: i * 0.11, lowpass: 2200 });
    });
  }

  // ───────────────────────── 合成プリミティブ ─────────────────────────

  private ready(key: string, interval: number, always = false): boolean {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return false;
    if (!this.sfxEnabled && !always) return false;
    const now = this.ctx.currentTime;
    if (now - (this.gates.get(key) ?? -10) < interval) return false;
    if (this.voices > 44) return false;
    this.gates.set(key, now);
    return true;
  }

  private tone(o: ToneOptions, out: AudioNode = this.sfx, at?: number): void {
    const ctx = this.ctx!;
    const t = (at ?? ctx.currentTime) + (o.delay ?? 0);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.from, t);
    if (o.to !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.to), t + o.dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.gain, t + (o.attack ?? 0.004));
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(o.dur, (o.attack ?? 0.004) + 0.01));
    if (o.lowpass) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = o.lowpass;
      osc.connect(f).connect(g);
    } else {
      osc.connect(g);
    }
    g.connect(out);
    this.voices++;
    osc.onended = () => {
      this.voices--;
      g.disconnect();
    };
    osc.start(t);
    osc.stop(t + o.dur + 0.03);
  }

  private burst(
    o: { dur: number; gain: number; freq: number; to?: number; type: BiquadFilterType; q: number },
    out: AudioNode = this.sfx, at?: number,
  ): void {
    const ctx = this.ctx!;
    const t = at ?? ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = o.type;
    f.Q.value = o.q;
    f.frequency.setValueAtTime(o.freq, t);
    if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + o.dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(o.gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + o.dur);
    src.connect(f).connect(g).connect(out);
    this.voices++;
    src.onended = () => {
      this.voices--;
      g.disconnect();
    };
    src.start(t, Math.random() * 0.6);
    src.stop(t + o.dur + 0.02);
  }

  // ───────────────────────── シーケンサ ─────────────────────────

  private schedule(): void {
    const ctx = this.ctx!;
    if (ctx.state !== 'running') return;
    const len = 60 / (this.mode === 'boss' ? 136 : 124) / 4;
    // 復帰直後などで大きく遅れたら追いつこうとせず現在時刻に合わせ直す
    if (this.nextStep < ctx.currentTime - 0.1) this.nextStep = ctx.currentTime + 0.05;
    while (this.nextStep < ctx.currentTime + 0.18) {
      if (!this.muted) this.playStep(this.step, this.nextStep, len);
      this.step = (this.step + 1) % 64;
      this.nextStep += len;
    }
  }

  private playStep(step: number, t: number, len: number): void {
    const boss = this.mode === 'boss';
    const playing = boss || this.mode === 'play';
    const chord = (boss ? BOSS_CHORDS : CHORDS)[(step >> 4) & 3]!;
    const s = step & 15;
    const power = boss ? 1 : playing ? this.intensity : 0;

    const root = chord[0]! - (chord[0]! > 52 ? 24 : 12);
    if (playing) {
      const pattern = boss ? s % 2 === 0 || s === 15 : s % 4 !== 0 && s % 2 === 0;
      if (pattern) {
        const oct = boss && s % 4 === 2 ? 12 : 0;
        this.tone({ type: 'sawtooth', from: midi(root + oct), dur: len * 1.8, gain: 0.26, lowpass: 380 + power * 520 }, this.music, t);
      }
    } else if (s === 0) {
      this.tone({ type: 'sine', from: midi(root + 12), dur: len * 15, gain: 0.24, attack: 0.3 }, this.music, t);
    }

    if (playing || s % 2 === 0) {
      const note = chord[ARP[s]!]! + (((step >> 5) & 1) && s % 4 === 3 ? 24 : 12);
      const g = this.music;
      const accent = s % 4 === 0 ? 1.25 : 0.85;
      this.tone({ type: boss ? 'sawtooth' : 'square', from: midi(note), dur: len * 1.4, gain: 0.05 * accent, lowpass: 1500 + power * 2000 }, g, t);
      if (s % 4 === 0 || s === 6) {
        this.tone({ type: 'triangle', from: midi(note), dur: len * 1.2, gain: 0.06 }, this.echo, t);
      }
    }
    if (s === 0) {
      for (const n of chord.slice(1)) {
        this.tone({ type: 'triangle', from: midi(n), dur: len * 15, gain: 0.045, attack: 0.15 }, this.music, t);
      }
    }

    if (!playing) return;
    if (s % 4 === 0) this.tone({ type: 'sine', from: 150, to: 42, dur: 0.17, gain: 0.55 }, this.music, t);
    if (power > 0.15 && s % 4 === 2) this.burst({ dur: 0.04, gain: 0.11, freq: 8200, type: 'highpass', q: 0.7 }, this.music, t);
    if (power > 0.55 && s % 2 === 1) this.burst({ dur: 0.02, gain: 0.05, freq: 9500, type: 'highpass', q: 0.7 }, this.music, t);
    if (power > 0.35 && (s === 4 || s === 12)) {
      this.burst({ dur: 0.13, gain: 0.22, freq: 1900, type: 'bandpass', q: 0.6 }, this.music, t);
      this.tone({ type: 'triangle', from: 220, to: 130, dur: 0.08, gain: 0.14 }, this.music, t);
    }
  }
}

function readFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    /* プライベートモード等では保存しない */
  }
}
