import './style.css';
import { AudioEngine } from './core/AudioEngine';
import { Engine } from './core/Engine';
import { InputManager } from './core/InputManager';
import { RUN_LENGTH, type BossRank } from './data/waves';
import { Autopilot } from './game/Autopilot';
import type { GameContext } from './game/context';
import { EnemyManager } from './game/EnemyManager';
import { GameState, type Phase } from './game/GameState';
import { GemManager } from './game/GemManager';
import { rollChoices, type Choice } from './game/LevelUp';
import { ParticleSystem } from './game/ParticleSystem';
import { Player } from './game/Player';
import { WeaponSystem } from './game/WeaponSystem';
import { HUD } from './ui/HUD';
import { Modals } from './ui/Modals';

/** 1 フレームで進める最大時間。タブ復帰時の物理破綻を防ぐ */
const MAX_DT = 0.05;

class Game implements GameContext {
  readonly engine: Engine;
  readonly audio = new AudioEngine();
  readonly state = new GameState();
  readonly input: InputManager;
  readonly hud: HUD;
  readonly modals: Modals;
  readonly particles: ParticleSystem;
  readonly player: Player;
  readonly gems: GemManager;
  readonly weapons: WeaponSystem;
  readonly enemies: EnemyManager;
  private readonly pilot = new Autopilot();
  private last = 0;
  private clock = 0;
  private slowScale = 1;
  private slowTimer = 0;
  /** 死亡・勝利から結果画面までの余韻 */
  private outro: { phase: 'GAME_OVER' | 'VICTORY'; timer: number } | null = null;

  constructor(stage: HTMLElement, overlay: HTMLElement) {
    this.engine = new Engine(stage);
    this.hud = new HUD(overlay, this.engine, this.audio);
    this.modals = new Modals(overlay, this.audio);
    this.input = new InputManager(stage, overlay);
    this.particles = new ParticleSystem(this.engine.scene);
    this.player = new Player(this);
    this.gems = new GemManager(this);
    this.weapons = new WeaponSystem(this);
    this.enemies = new EnemyManager(this);

    this.state.onChange = (next, prev) => this.onPhase(next, prev);
    this.input.onFirstGesture = () => this.audio.unlock();
    this.input.onKey = (code) => this.onKey(code);
    this.hud.muteButton.addEventListener('click', () => {
      this.audio.unlock();
      this.hud.syncMute(this.audio.toggleMute());
      this.hud.muteButton.blur();
    });
    this.hud.pauseButton.addEventListener('click', () => {
      this.hud.pauseButton.blur();
      this.state.go('PAUSED');
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && !this.outro) this.state.go('PAUSED');
    });
    this.enterTitle();
  }

  start(): void {
    this.last = performance.now();
    this.engine.renderer.setAnimationLoop((now) => this.frame(now));
  }

  slowMotion(scale: number, seconds: number): void {
    this.slowScale = scale;
    this.slowTimer = seconds;
  }

  onBossDown(rank: BossRank): void {
    if (rank !== 'final' || this.state.phase !== 'PLAYING' || this.state.endless) return;
    this.beginOutro('VICTORY', 2.4);
  }

  // ───────────────────────── 状態遷移 ─────────────────────────

  private onPhase(next: Phase, prev: Phase): void {
    const playing = next === 'PLAYING';
    this.input.enabled = playing;
    this.input.reset();
    this.audio.setMuffled(next === 'PAUSED' || next === 'LEVEL_UP');
    switch (next) {
      case 'TITLE':
        this.enterTitle();
        break;
      case 'PLAYING':
        this.modals.close();
        if (prev === 'TITLE' || prev === 'GAME_OVER') this.beginRun();
        else if (prev === 'VICTORY') {
          if (!this.state.endless) this.beginRun();
        }
        this.hud.show(true);
        break;
      case 'LEVEL_UP':
        this.openLevelUp();
        break;
      case 'PAUSED':
        this.modals.pause(this, () => this.state.go('PLAYING'), () => this.state.go('TITLE'));
        break;
      case 'GAME_OVER':
      case 'VICTORY':
        this.showResult(next === 'VICTORY');
        break;
    }
  }

  private enterTitle(): void {
    this.resetWorld();
    this.hud.quiet = true;
    this.hud.show(false);
    this.audio.sfxEnabled = false;
    this.audio.setMusic('title');
    this.audio.setMuffled(false);
    this.player.immortal = true;
    this.engine.setZoom(1.06);
    this.engine.setTheme(0x12d6ff, 0x7a3cff);
    // デモは見栄えのする中盤の状態から始める
    this.state.time = 75;
    for (const id of ['orbital', 'lightning', 'missile', 'shockwave'] as const) this.weapons.upgrade(id);
    for (let i = 0; i < 2; i++) this.weapons.slots.forEach((s) => this.weapons.upgrade(s.id));
    this.modals.title(this.state.best, () => this.state.go('PLAYING'));
  }

  private beginRun(): void {
    this.resetWorld();
    this.hud.quiet = false;
    this.audio.sfxEnabled = true;
    this.audio.setMusic('play');
    this.player.immortal = false;
    this.engine.setZoom(1);
    this.engine.floorPulse(1);
    this.hud.banner('SURVIVE', '5分間を生き延びろ', 'good');
  }

  private resetWorld(): void {
    this.state.resetRun();
    this.particles.reset();
    this.gems.reset();
    this.weapons.reset();
    this.enemies.reset();
    this.player.reset();
    this.hud.reset();
    this.weapons.upgrade('pulse');
    this.engine.snapTo(0, 0);
    this.outro = null;
    this.slowTimer = 0;
  }

  private openLevelUp(): void {
    const { player } = this;
    player.pendingLevels--;
    this.audio.levelUp();
    this.particles.levelUp(player.x, player.z);
    const level = player.level - player.pendingLevels;
    this.modals.levelUp(level, rollChoices(player, this.weapons), (c) => this.pick(c));
  }

  private pick(c: Choice): void {
    c.apply();
    if (c.kind === 'evolution') {
      this.audio.evolve();
      this.engine.addShake(0.5);
      this.engine.floorPulse(1.6);
      this.hud.banner('EVOLUTION', c.name, 'good');
      this.particles.levelUp(this.player.x, this.player.z);
    }
    // 選択直後に囲まれて被弾する理不尽を防ぐ
    this.player.invuln = Math.max(this.player.invuln, 0.6);
    this.state.go('PLAYING');
  }

  private beginOutro(phase: 'GAME_OVER' | 'VICTORY', seconds: number): void {
    if (this.outro) return;
    this.outro = { phase, timer: seconds };
    if (phase === 'VICTORY') {
      this.enemies.spawning = false;
      this.enemies.clearBullets();
      this.gems.vacuum();
      this.player.immortal = true;
      this.hud.banner('MISSION COMPLETE', '生存確認', 'good');
    } else {
      this.slowMotion(0.3, 1);
    }
  }

  private showResult(victory: boolean): void {
    const { state, player } = this;
    if (victory) state.cleared = true;
    const newRecord = state.commitBest(player.level);
    this.audio.setMusic('result');
    if (victory) this.audio.victory();
    else this.audio.gameOver();
    this.hud.show(false);
    this.modals.result(this, {
      victory,
      canContinue: victory,
      newRecord,
      onRetry: () => {
        state.endless = false;
        state.go('PLAYING');
      },
      onContinue: () => {
        state.endless = true;
        this.outro = null;
        this.enemies.spawning = true;
        player.immortal = false;
        player.invuln = 2;
        this.audio.setMusic('play');
        this.hud.banner('ENDLESS', '限界まで生き延びろ', 'warn');
        state.go('PLAYING');
      },
      onTitle: () => state.go('TITLE'),
    });
  }

  private onKey(code: string): boolean {
    if (this.modals.handleKey(code)) return true;
    if (code === 'KeyM') {
      this.hud.syncMute(this.audio.toggleMute());
      return true;
    }
    if ((code === 'Escape' || code === 'Space') && !this.outro) return this.state.go('PAUSED');
    return false;
  }

  // ───────────────────────── ループ ─────────────────────────

  private frame(now: number): void {
    const raw = (now - this.last) / 1000;
    this.last = now;
    const dt = Math.min(Math.max(raw, 0), MAX_DT);
    this.engine.adapt(raw);
    this.tick(dt);
    this.draw(dt);
  }

  /** 描画を伴わない 1 ステップ。dt は実時間 */
  private tick(dt: number): void {
    this.input.update();
    const { phase } = this.state;
    if (phase !== 'PLAYING' && phase !== 'TITLE') return;
    let sim = dt;
    if (this.slowTimer > 0) {
      this.slowTimer -= dt;
      sim *= this.slowScale;
    }
    this.simulate(sim, phase === 'TITLE');
    if (phase === 'TITLE') {
      this.runDemo();
      return;
    }
    if (this.outro) {
      this.outro.timer -= dt;
      if (this.outro.timer <= 0) this.state.go(this.outro.phase);
      return;
    }
    if (!this.player.alive) this.beginOutro('GAME_OVER', 1.7);
    else if (this.state.time >= RUN_LENGTH && !this.state.endless) {
      this.state.time = RUN_LENGTH;
      this.beginOutro('VICTORY', 2);
    } else if (this.player.pendingLevels > 0) this.state.go('LEVEL_UP');
  }

  private simulate(dt: number, demo: boolean): void {
    const { player, state } = this;
    this.clock += dt;
    if (player.alive && !(this.outro?.phase === 'VICTORY')) state.time += dt;
    if (demo) this.pilot.update(dt, this);
    const m = demo ? this.pilot.move : this.input.move;
    if (player.alive) player.update(dt, m.x, m.y);
    this.enemies.update(dt);
    if (player.alive) this.weapons.update(dt);
    this.gems.update(dt);
    this.particles.update(dt);
    if (!demo) this.updateMood();
  }

  private runDemo(): void {
    this.player.pendingLevels = 0;
    // 時間を 75〜140 秒の範囲で回し、ボスや最終盤のネタバレを避ける
    if (this.state.time > 140) {
      this.state.time = 75;
      this.enemies.spawning = true;
    }
  }

  /** 進行度に合わせて BGM の厚みと床の配色を変える */
  private updateMood(): void {
    const { state, audio, engine, enemies } = this;
    const boss = enemies.leadBoss();
    const big = boss?.boss && boss.boss.rank !== 'elite';
    audio.setMusic(big ? 'boss' : 'play');
    audio.setIntensity(Math.min(1, 0.2 + state.time / 260));
    if (big) engine.setTheme(0xff2d4e, 0xff8a1e);
    else if (state.time < 60) engine.setTheme(0x12d6ff, 0x4a5cff);
    else if (state.time < 150) engine.setTheme(0x3a8cff, 0x9a3cff);
    else if (state.time < 225) engine.setTheme(0xa53cff, 0xff3ca8);
    else engine.setTheme(0xff3ca8, 0xff5a2a);
  }

  private draw(dt: number): void {
    const { engine, player, state } = this;
    const frozen = state.phase === 'PAUSED' || state.phase === 'LEVEL_UP';
    const vdt = frozen ? 0 : dt;
    engine.quads.begin(this.clock);
    this.enemies.render(vdt, engine.quads);
    this.gems.render(this.clock, engine.quads);
    this.weapons.render(engine.quads);
    player.render(vdt, engine.quads);
    this.particles.render(engine.quads);
    engine.quads.end();
    engine.update(dt, player.x, player.z, frozen ? 0 : player.vx, frozen ? 0 : player.vz, state.phase === 'TITLE');
    engine.render();
    this.hud.update(vdt, this);
  }
}

function boot(): void {
  const stage = document.getElementById('stage');
  const overlay = document.getElementById('overlay');
  if (!stage || !overlay) throw new Error('missing root elements');
  try {
    const game = new Game(stage, overlay);
    game.start();
    // 開発サーバーでのみ、バランス検証スクリプトから内部状態へアクセスできるようにする
    if (import.meta.env.DEV) (window as unknown as { __game: Game }).__game = game;
  } catch (err) {
    console.error(err);
    overlay.innerHTML =
      '<div class="modal on dim"><div class="panel"><h2>起動できません</h2><p class="sub">このブラウザでは WebGL 2 を利用できません。ハードウェアアクセラレーションを有効にするか、別のブラウザでお試しください。</p></div></div>';
  }
}

boot();
