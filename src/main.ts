import './style.css';
import { AudioEngine } from './core/AudioEngine';
import { Engine } from './core/Engine';
import { InputManager } from './core/InputManager';
import { BOSSES, RUN_LENGTH, type BossRank } from './data/waves';
import { WEAPON_IDS } from './data/weapons';
import { Autopilot } from './game/Autopilot';
import { hazardCores, HAZARDS, type AchievementId } from './data/meta';
import type { GameContext } from './game/context';
import { EnemyManager, type Enemy } from './game/EnemyManager';
import { GameState, type Phase } from './game/GameState';
import { GemManager } from './game/GemManager';
import { openCache, rollChoices, type Choice, type UpgradeId } from './game/LevelUp';
import { Overdrive } from './game/Overdrive';
import { ParticleSystem } from './game/ParticleSystem';
import { Player } from './game/Player';
import { SaveData } from './game/SaveData';
import { WeaponSystem } from './game/WeaponSystem';
import { Cinematics } from './ui/Cinematics';
import { HUD } from './ui/HUD';
import { Menu } from './ui/Menu';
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
  readonly menu: Menu;
  readonly cine: Cinematics;
  readonly save = new SaveData();
  readonly drive: Overdrive;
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
  /** 演出中はレベルアップ等の割り込みを待たせる（実時間） */
  private hold = 0;
  private caches = 0;
  private rerolls = 0;
  private banishes = 0;
  private readonly banned = new Set<UpgradeId>();
  /** このプレイで支払い済みのコア（エンドレス続行時の二重払い防止） */
  private banked = 0;
  private freshAchievements: AchievementId[] = [];
  private checkTimer = 0;
  /** 死亡・勝利から結果画面までの余韻 */
  private outro: { phase: 'GAME_OVER' | 'VICTORY'; timer: number } | null = null;

  constructor(stage: HTMLElement, overlay: HTMLElement) {
    this.engine = new Engine(stage);
    this.hud = new HUD(overlay, this.engine, this.audio);
    this.cine = new Cinematics(overlay, this.audio);
    this.modals = new Modals(overlay, this.audio);
    this.drive = new Overdrive(this);
    this.menu = new Menu(this.modals, this.audio, this.save, this.state, {
      onStart: () => this.state.go('PLAYING'),
      onFrame: (id) => this.player.setFrame(id),
      onHazard: () => this.applyTheme(1),
      onSettings: () => this.applySettings(),
    });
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
    this.hud.driveButton.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.fireDrive();
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) return;
      this.save.store();
      if (!this.outro) this.state.go('PAUSED');
    });
    this.applySettings();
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

  openCache(): void {
    this.caches++;
  }

  onBossSpawn(e: Enemy, rank: BossRank): void {
    if (rank === 'elite' || !this.state.recording) return;
    // カメラがボスへ寄り、時間がほぼ止まった中で名前を見せる
    this.engine.focusOn(e);
    this.engine.setZoom(0.74);
    this.slowMotion(0.1, 1.7);
    this.hold = 1.7;
    this.player.invuln = Math.max(this.player.invuln, 0.9);
    this.engine.fx.kick(0.04);
    this.cine.bossIntro(rank === 'final' ? 'FINAL BOSS' : 'BOSS', BOSSES[rank].name, 1.9);
  }

  onBossDown(rank: BossRank): void {
    if (rank !== 'final' || this.state.phase !== 'PLAYING' || this.state.endless) return;
    this.beginOutro('VICTORY', 3.6);
  }

  // ───────────────────────── 状態遷移 ─────────────────────────

  private onPhase(next: Phase, prev: Phase): void {
    const playing = next === 'PLAYING';
    this.input.enabled = playing;
    this.input.reset();
    this.audio.setMuffled(next === 'PAUSED' || next === 'LEVEL_UP' || next === 'CACHE');
    switch (next) {
      case 'TITLE':
        // 途中でやめても、そこまでのコアは受け取れる
        if (prev === 'PAUSED') {
          const earned = this.settle();
          if (earned > 0) this.cine.toast(`<span><small>プレイ終了</small><b>コア +${earned}</b></span>`, '#ffd76a');
        }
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
        this.openPause();
        break;
      case 'CACHE':
        this.showCache();
        break;
      case 'GAME_OVER':
      case 'VICTORY':
        this.showResult(next === 'VICTORY');
        break;
    }
  }

  private enterTitle(): void {
    this.state.recording = false;
    this.cine.quiet = true;
    this.resetWorld(true);
    this.hud.quiet = true;
    this.hud.show(false);
    this.audio.sfxEnabled = false;
    this.audio.setMusic('title');
    this.audio.setMuffled(false);
    this.player.immortal = true;
    this.engine.setZoom(1.06);
    this.applyTheme(1);
    // デモは見栄えのする中盤の状態から始める
    this.state.time = 75;
    for (const id of WEAPON_IDS) if (!this.weapons.get(id)) this.weapons.upgrade(id);
    for (let i = 0; i < 2; i++) this.weapons.slots.forEach((s) => this.weapons.upgrade(s.id));
    this.menu.title();
  }

  private beginRun(): void {
    this.state.recording = true;
    this.cine.quiet = false;
    this.save.totals.runs++;
    this.resetWorld(false);
    this.hud.quiet = false;
    this.audio.sfxEnabled = true;
    this.audio.setMusic('play');
    this.player.immortal = false;
    this.engine.setZoom(1);
    this.engine.floorPulse(1);
    this.hud.banner('SURVIVE', '5分間を生き延びろ', 'good');
  }

  private resetWorld(demo: boolean): void {
    const { save } = this;
    this.state.hazard = demo ? 0 : save.hazard;
    this.state.resetRun();
    this.drive.reset();
    this.cine.reset();
    this.audio.resetRun();
    this.hold = 0;
    this.caches = 0;
    this.banked = 0;
    this.banned.clear();
    this.freshAchievements = [];
    this.rerolls = 1 + save.lab.reroll;
    this.banishes = save.lab.banish;
    this.particles.reset();
    this.gems.reset();
    this.weapons.reset();
    this.enemies.reset();
    this.player.reset(save.frame, save.mods(), demo ? 0 : save.lab.reboot);
    this.hud.reset();
    this.weapons.upgrade(this.player.frame.weapon);
    this.engine.snapTo(0, 0);
    this.outro = null;
    this.slowTimer = 0;
  }

  private openLevelUp(): void {
    const { player } = this;
    player.pendingLevels--;
    this.audio.levelUp();
    this.particles.levelUp(player.x, player.z);
    this.engine.ripple(player.x, player.z, 0.9, 20);
    this.showChoices(player.level - player.pendingLevels);
  }

  private showChoices(level: number): void {
    this.modals.levelUp(level, rollChoices(this.player, this.weapons, this.banned), {
      rerolls: this.rerolls,
      banishes: this.banishes,
      onPick: (c) => this.pick(c),
      onReroll: () => {
        this.rerolls--;
        this.showChoices(level);
      },
      onBanish: (c) => {
        if (!c.target) return;
        this.banishes--;
        this.banned.add(c.target);
        this.showChoices(level);
      },
    });
  }

  private showCache(): void {
    const { player, save, state } = this;
    this.caches--;
    const rewards = openCache(player, this.weapons);
    if (state.recording) save.totals.caches++;
    state.run.bestCache = Math.max(state.run.bestCache, rewards.length);
    this.audio.magnet();
    this.particles.levelUp(player.x, player.z);
    this.engine.fx.flash(1, 0.85, 0.5, 0.35);
    const evolved = rewards.find((r) => r.evolution);
    this.modals.cache(rewards, () => {
      player.invuln = Math.max(player.invuln, 0.8);
      state.go('PLAYING');
      if (evolved) this.evolutionShow(evolved.icon, evolved.name, evolved.color);
    });
  }

  private evolutionShow(id: Choice['icon'], name: string, color: string): void {
    const { player, engine, particles } = this;
    this.audio.evolve();
    this.cine.evolution(id, name, color, 1.6);
    this.hold = 1.3;
    this.slowMotion(0.06, 1.3);
    player.invuln = Math.max(player.invuln, 1.2);
    engine.addShake(0.5);
    engine.floorPulse(1.6);
    engine.ripple(player.x, player.z, 2.4, 22);
    engine.fx.kick(0.05);
    engine.fx.flash(1, 0.9, 0.7, 0.4);
    engine.shockAt(player.x, player.z, 0.05);
    particles.levelUp(player.x, player.z);
    particles.star(player.x, 1.5, player.z, 26, 0.5, player.frame.core, 1);
    this.enemies.repel(player.x, player.z, 11, 34);
  }

  private openPause(): void {
    this.modals.pause(
      this, () => this.state.go('PLAYING'), () => this.state.go('TITLE'),
      () => this.menu.settings(() => this.openPause()),
    );
  }

  private pick(c: Choice): void {
    c.apply();
    if (c.kind === 'evolution') {
      this.evolutionShow(c.icon, c.name, c.color);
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
    const { state, player, save } = this;
    if (victory && !state.cleared) {
      state.cleared = true;
      save.totals.clears++;
      save.framesCleared.add(save.frame);
      save.hazardCleared = Math.max(save.hazardCleared, state.hazard);
    }
    this.checkAchievements();
    const unlocked = [...this.freshAchievements];
    this.freshAchievements = [];
    const earned = this.settle();
    const newRecord = state.commitBest(player.level);
    this.audio.setMusic('result');
    if (victory) this.audio.victory();
    else this.audio.gameOver();
    this.hud.show(false);
    this.modals.result(this, {
      victory,
      canContinue: victory,
      newRecord,
      earned,
      unlocked,
      onRetry: () => {
        // クリア直後の再挑戦では、開いたばかりのハザードを勝手に選ばない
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

  /** このプレイで得たコアのうち未払い分を加算し、記録を保存する */
  private settle(): number {
    const { state, save, player } = this;
    if (!state.recording) return 0;
    const base = state.time / 6 + state.kills / 25 + state.bossKills * 25 + (state.cleared ? 150 : 0) + state.run.cores;
    const total = Math.floor(base * hazardCores(state.hazard) * (1 + save.lab.mining * 0.08));
    const earned = Math.max(0, total - this.banked);
    this.banked = total;
    save.cores += earned;
    const t = save.totals;
    t.maxCombo = Math.max(t.maxCombo, state.run.maxCombo);
    t.bestLevel = Math.max(t.bestLevel, player.level);
    t.bestTime = Math.max(t.bestTime, state.time);
    save.store();
    return earned;
  }

  private checkAchievements(): void {
    if (!this.state.recording) return;
    const fresh = this.save.settle(this.save.view(this.state, this.player.level, this.weapons.slots.length));
    this.freshAchievements.push(...fresh);
    for (const id of fresh) this.cine.achievement(id);
  }

  private fireDrive(): void {
    if (this.state.phase === 'PLAYING' && this.hold <= 0 && !this.outro) this.drive.activate();
  }

  private applySettings(): void {
    const s = this.save.settings;
    this.engine.configure(s);
    this.audio.setVolume(s.bgm, s.sfx);
    this.hud.showNumbers = s.numbers;
  }

  private applyTheme(stage: number): void {
    const [a, b] = HAZARDS[this.state.phase === 'TITLE' ? this.save.hazard : this.state.hazard]!.themes[stage]!;
    this.engine.setTheme(a, b);
  }

  private onKey(code: string): boolean {
    if (this.modals.handleKey(code)) return true;
    if (code === 'KeyM') {
      this.hud.syncMute(this.audio.toggleMute());
      return true;
    }
    if (code === 'KeyE' || code === 'ShiftLeft' || code === 'ShiftRight') {
      this.fireDrive();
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
    if (this.hold > 0) {
      this.hold -= dt;
      // ボス紹介が終わったらカメラを自機へ返す
      if (this.hold <= 0) {
        this.engine.focusOn(null);
        this.engine.setZoom(1);
      }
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
    } else if (this.hold > 0) return;
    else if (this.caches > 0) this.state.go('CACHE');
    else if (this.player.pendingLevels > 0) this.state.go('LEVEL_UP');
  }

  private simulate(dt: number, demo: boolean): void {
    const { player, state } = this;
    this.clock += dt;
    if (player.alive && !(this.outro?.phase === 'VICTORY')) {
      state.time += dt;
      if (state.recording) this.save.totals.time += dt;
    }
    this.drive.update(dt);
    if (demo) this.pilot.update(dt, this);
    const m = demo ? this.pilot.move : this.input.move;
    if (player.alive) player.update(dt, m.x, m.y);
    this.enemies.update(dt);
    if (player.alive) this.weapons.update(dt);
    this.gems.update(dt);
    this.particles.update(dt);
    if (demo) return;
    this.updateMood();
    if ((this.checkTimer -= dt) <= 0) {
      this.checkTimer = 0.5;
      this.checkAchievements();
    }
  }

  private runDemo(): void {
    this.player.pendingLevels = 0;
    this.caches = 0;
    if (this.drive.ready) this.drive.activate();
    // 時間を 75〜88 秒の範囲で回し、ボスや最終盤のネタバレを避ける
    if (this.state.time > 88) {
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
    else this.applyTheme(state.time < 60 ? 0 : state.time < 150 ? 1 : state.time < 225 ? 2 : 3);
    const hp = this.player.hp / this.player.maxHp;
    engine.fx.low = hp > 0 && hp < 0.3 ? 0.75 : 0;
    if (hp > 0 && hp < 0.3) audio.heartbeat();
  }

  private draw(dt: number): void {
    const { engine, player, state } = this;
    const frozen = state.phase === 'PAUSED' || state.phase === 'LEVEL_UP' || state.phase === 'CACHE';
    engine.fx.drive = this.drive.active && state.phase === 'PLAYING' ? 1 : 0;
    engine.beginWells();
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
    this.cine.update(dt);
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
