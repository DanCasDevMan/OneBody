import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import QRCode from 'qrcode';
import { HubService } from '../game/hub.service';
import { HapticKind, PART_INFO, PartId, PlayerView, TEAM_INFO } from '../game/models';
import { LEVELS, Level, Mode, levelById } from '../sim/level';
import { Owners, Renderer } from '../sim/renderer';
import { BALANCE, BalanceLevel, Sim, SimEvent, TUNING, setBalance } from '../sim/sim';

const BALANCE_KEY = 'onebody.balance';
const LEVEL_KEY = 'onebody.level';
const PLAYSTYLE_KEY = 'onebody.playstyle';

type Playstyle = 'coop' | 'versus';

interface Banner {
  id: number;
  text: string;
  tone: 'good' | 'bad' | 'info' | 'red' | 'blue';
}

/** The shared screen: runs the physics, draws the creatures, and shows the lobby and results. */
@Component({
  selector: 'app-host',
  template: `
    <canvas #canvas></canvas>

    @if (state(); as s) {
      @if (s.phase !== 'lobby') {
        <div class="hud top-left">
          @if (simMode() === 'sumo') {
            <div class="score">
              <span [style.color]="teams[0].color">{{ scores()[0] }}</span>
              <small>–</small>
              <span [style.color]="teams[1].color">{{ scores()[1] }}</span>
            </div>
            <div class="sub">First to {{ level().arena?.pointsToWin }} · {{ clock() }}</div>
          } @else {
            <div class="timer">{{ clock() }}</div>
            <div class="sub">{{ level().name }} · 💥 {{ faceplants() }}</div>
          }
        </div>
        <div class="hud top-right legend">
          @for (team of activeTeams(); track team) {
            @if (s.teams > 1) {
              <div class="team-name" [style.color]="teams[team].color">Team {{ teams[team].name }}</div>
            }
            @for (p of controllersOf(team); track p.id) {
              <div class="who" [class.gone]="!p.connected">
                <span class="swatch" [style.background]="p.color"></span>
                <b>{{ p.name }}</b>
                <span class="parts">{{ partsLabel(p) }}</span>
              </div>
            }
          }
          @if (bench().length) {
            <div class="bench">Bench: {{ benchNames() }}</div>
          }
        </div>
        @if (simMode() !== 'sumo') {
          <div class="progress">
            @for (p of progress(); track $index) {
              <div class="bar">
                <div [style.width.%]="p * 100" [style.background]="s.teams > 1 ? teams[$index].color : null"></div>
              </div>
            }
          </div>
        }
        <div class="hud bottom-left">
          <button class="ghost small" (click)="respawnAll()">↺ Back to checkpoint</button>
          <button class="ghost small" (click)="hub.hostBackToLobby()">Lobby</button>
        </div>
      }

      @if (countdown(); as n) {
        <div class="countdown">{{ n }}</div>
      }

      <div class="banners">
        @for (b of banners(); track b.id) {
          <div class="banner" [class]="b.tone">{{ b.text }}</div>
        }
      </div>

      <!-- Lobby -->
      @if (s.phase === 'lobby') {
        <div class="overlay">
          <div class="panel lobby">
            <div class="join">
              <h1>One Body</h1>
              <p class="muted">Join on your phone</p>
              @if (qr()) {
                <img [src]="qr()" alt="QR code to join" width="200" height="200" />
              }
              <div class="url">{{ joinHost() }}</div>
              <div class="code">{{ s.code }}</div>
              @if (lanWarning()) {
                <p class="warn">{{ lanWarning() }}</p>
              }
            </div>
            <div class="setup stack">
              <div class="row-between">
                <h2>Players ({{ s.players.length }})</h2>
                <div class="toggle">
                  <button class="chip" [class.on]="playstyle() === 'coop'" (click)="choosePlaystyle('coop')">
                    🤝 Together
                  </button>
                  <button class="chip" [class.on]="playstyle() === 'versus'" (click)="choosePlaystyle('versus')">
                    ⚔️ Versus
                  </button>
                </div>
              </div>
              <div class="players">
                @for (p of s.players; track p.id) {
                  <div class="player" [class.gone]="!p.connected">
                    <span class="swatch" [style.background]="p.color"></span>
                    <span class="grow">{{ p.name }}</span>
                    @if (!p.connected) {
                      <span class="muted">offline</span>
                    }
                    <button class="ghost tiny" (click)="hub.hostKick(p.id)" title="Remove">✕</button>
                  </div>
                } @empty {
                  <p class="muted">Waiting for phones…</p>
                }
              </div>
              <p class="muted small-print">{{ splitHint() }}</p>

              <h2>Level</h2>
              <div class="levels">
                @for (l of levelChoices(); track l.id) {
                  <button class="level" [class.on]="level().id === l.id" (click)="chooseLevel(l)">
                    <b>{{ l.name }}</b>
                    <small>{{ l.blurb }}</small>
                    @if (bestFor(l.name); as best) {
                      <small class="best">Best: {{ format(best) }}</small>
                    }
                  </button>
                }
              </div>

              <div class="balance">
                <span class="muted">Body:</span>
                @for (b of balanceLevels; track b) {
                  <button class="chip" [class.on]="balance() === b" (click)="chooseBalance(b)">
                    {{ balanceLabel(b) }}
                  </button>
                }
              </div>
              <button class="big" [disabled]="!canStart()" (click)="start()">
                {{ startLabel() }}
              </button>
            </div>
          </div>
        </div>
      }

      <!-- Results -->
      @if (s.phase === 'finished' && s.lastResult; as r) {
        <div class="overlay">
          <div class="panel results stack center">
            @if (r.winner >= 0) {
              <h1 [style.color]="teams[r.winner].color">🏆 Team {{ teams[r.winner].name }} wins!</h1>
              <p>{{ r.level }} · {{ format(r.timeSeconds) }}</p>
            } @else {
              <h1>🏁 You made it!</h1>
              <div class="big-time">{{ format(r.timeSeconds) }}</div>
              <p>
                {{ r.level }} · 💥 {{ r.faceplants }} faceplant{{ r.faceplants === 1 ? '' : 's' }}
                @if (r.grabbedFlag) {
                  · 🚩 grabbed the flag
                }
              </p>
              @if (bestFor(r.level); as best) {
                <p class="muted">Room best on this level: {{ format(best) }}</p>
              }
            }
            <div class="row center-row">
              <button class="big" (click)="start()">Again, new roles</button>
              <button class="ghost big" (click)="hub.hostBackToLobby()">Lobby</button>
            </div>
          </div>
        </div>
      }
    } @else {
      <div class="overlay"><div class="panel center">Setting up the room…</div></div>
    }
  `,
  styleUrl: './host.scss',
})
export class Host implements AfterViewInit, OnDestroy {
  readonly code = input<string>();

  protected readonly hub = inject(HubService);
  private readonly router = inject(Router);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  protected readonly teams = TEAM_INFO;
  protected readonly state = this.hub.state;
  protected readonly qr = signal<string | null>(null);
  protected readonly joinHost = signal('');
  protected readonly lanWarning = signal<string | null>(null);
  protected readonly countdown = signal<string | null>(null);
  protected readonly banners = signal<Banner[]>([]);
  protected readonly clock = signal('0.0s');
  protected readonly faceplants = signal(0);
  protected readonly progress = signal<number[]>([0]);
  protected readonly scores = signal([0, 0]);

  protected readonly balanceLevels = Object.keys(BALANCE) as BalanceLevel[];
  protected readonly balance = signal<BalanceLevel>(readBalance());
  protected readonly playstyle = signal<Playstyle>(read(PLAYSTYLE_KEY) === 'versus' ? 'versus' : 'coop');
  protected readonly level = signal<Level>(levelById(read(LEVEL_KEY) ?? ''));

  /** How the sim runs the chosen level: co-op, a race, or sumo. */
  protected readonly simMode = computed<Mode>(() => modeFor(this.level(), this.playstyle()));

  protected readonly levelChoices = computed(() =>
    LEVELS.filter((l) =>
      this.playstyle() === 'coop' ? l.modes.includes('coop') : l.modes.includes('race') || l.modes.includes('sumo'),
    ),
  );
  protected readonly activeTeams = computed(() => ((this.state()?.teams ?? 1) > 1 ? [0, 1] : [0]));
  protected readonly bench = computed(() => this.state()?.players.filter((p) => !p.parts.length && p.connected) ?? []);
  protected readonly benchNames = computed(() => this.bench().map((p) => p.name).join(', '));
  protected readonly connectedCount = computed(() => this.state()?.players.filter((p) => p.connected).length ?? 0);
  protected readonly canStart = computed(() => this.connectedCount() >= (this.playstyle() === 'versus' ? 2 : 1));
  protected readonly startLabel = computed(() => {
    if (this.playstyle() === 'versus' && this.connectedCount() < 2) return 'Versus needs 2+ phones';
    return this.playstyle() === 'versus' ? 'Start versus' : 'Start';
  });
  protected readonly splitHint = computed(() => {
    const n = this.connectedCount();
    if (this.playstyle() === 'versus') {
      if (n < 2) return 'Two teams, two creatures. Needs at least two phones.';
      const per = Math.min(5, Math.ceil(n / 2));
      return `Two teams of about ${Math.floor(n / 2)}–${per}. Each team runs its own creature; teams are shuffled every round.`;
    }
    const controllers = Math.min(n, 5);
    const base = [
      'Up to 5 people control the body. Roles are shuffled every round.',
      'Solo: you get all four limbs, on four pads.',
      'Two players: one side of the body each (a leg and an arm).',
      'Three players: a leg each, and someone gets both arms.',
      'Four players: one limb each.',
      'Five players: a limb each, plus the core that keeps it upright.',
    ][controllers];
    return n > 5 ? `${base} ${n - 5} on the bench; they swap in next round.` : base;
  });

  private readonly sim = new Sim(this.level(), this.simMode());
  private renderer!: Renderer;
  private owners: Owners = [{}, {}];
  private ownerIds = new Map<string, number>();
  private frame = 0;
  private last = 0;
  private round = 0;
  private bannerId = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];

  constructor() {
    this.hub.onInput = (e) => {
      const team = this.ownerIds.get(e.playerId);
      if (team !== undefined) this.sim.setInput(team, e.part, e.x, e.y, e.grip);
    };
    this.sim.onEvent = (e) => this.onSimEvent(e);
    // For poking at the physics from the browser console.
    Object.assign(window, { oneBody: this.sim, oneBodyTuning: TUNING, oneBodyLevels: LEVELS });

    // The lobby shows the chosen level behind it.
    effect(() => {
      const level = this.level();
      const mode = this.simMode();
      if (untracked(() => this.state()?.phase) === 'playing') return;
      this.sim.load(level, mode);
      this.applyOwners();
      if (this.renderer) this.renderer.snapCamera(this.sim);
    });

    // Who controls what, and new rounds.
    effect(() => {
      const s = this.state();
      if (!s) return;
      this.owners = [{}, {}];
      this.ownerIds.clear();
      for (const p of s.players) {
        if (!p.connected || !p.parts.length) continue;
        this.ownerIds.set(p.id, p.team);
        for (const part of p.parts) this.owners[p.team][part] = { name: p.name, color: p.color };
      }
      untracked(() => {
        if (s.phase === 'playing' && s.round !== this.round) this.beginRun(s.round, s.teams);
        this.applyOwners();
        if (s.phase === 'lobby' && this.round !== 0) {
          this.round = 0;
          this.countdown.set(null);
          this.sim.load(this.level(), this.simMode());
          this.applyOwners();
        }
      });
    });

    // The join link and its QR code.
    effect(() => {
      const code = this.state()?.code;
      if (code) void this.makeJoinLink(code);
    });
  }

  async ngAfterViewInit() {
    this.renderer = new Renderer(this.canvas().nativeElement);
    this.renderer.snapCamera(this.sim);
    this.loop(performance.now());

    const wanted = this.code();
    if (wanted && (await this.hub.hostRejoin(wanted))) return;
    try {
      const code = await this.hub.hostCreate();
      this.router.navigate(['/tv', code], { replaceUrl: true });
    } catch {
      // The toast already says why.
    }
  }

  ngOnDestroy() {
    cancelAnimationFrame(this.frame);
    this.timers.forEach(clearTimeout);
    this.hub.onInput = null;
  }

  protected start() {
    void this.hub.hostStart(this.playstyle() === 'versus' ? 2 : 1).catch(() => undefined);
  }

  protected respawnAll() {
    for (const c of this.sim.creatures) this.sim.respawn(c);
  }

  protected controllersOf(team: number) {
    return this.state()?.players.filter((p) => p.parts.length && p.team === team) ?? [];
  }

  protected choosePlaystyle(style: Playstyle) {
    this.playstyle.set(style);
    save(PLAYSTYLE_KEY, style);
    if (!this.levelChoices().includes(this.level())) this.chooseLevel(this.levelChoices()[0]);
  }

  protected chooseLevel(level: Level) {
    this.level.set(level);
    save(LEVEL_KEY, level.id);
  }

  protected chooseBalance(level: BalanceLevel) {
    this.balance.set(level);
    setBalance(level);
    save(BALANCE_KEY, level);
  }

  protected balanceLabel(level: BalanceLevel) {
    return BALANCE[level].label;
  }

  protected bestFor(levelName: string) {
    return this.state()?.bests.find((b) => b.level === levelName)?.timeSeconds ?? null;
  }

  protected partsLabel(p: PlayerView) {
    return p.parts.map((part) => `${PART_INFO[part].icon} ${PART_INFO[part].label}`).join(' + ');
  }

  protected format(seconds: number) {
    const m = Math.floor(seconds / 60);
    const s = seconds - m * 60;
    return m ? `${m}:${s.toFixed(1).padStart(4, '0')}` : `${s.toFixed(1)}s`;
  }

  private applyOwners() {
    for (const c of this.sim.creatures) this.sim.setOwned(c.team, new Set(Object.keys(this.owners[c.team] ?? {}) as PartId[]));
  }

  private loop = (now: number) => {
    const dt = Math.min(0.1, (now - (this.last || now)) / 1000);
    this.last = now;
    this.sim.advance(dt);
    this.renderer.render(this.sim, this.owners, dt);
    if (this.state()?.phase === 'playing') {
      this.clock.set(this.format(this.sim.time));
      this.faceplants.set(this.sim.creatures.reduce((n, c) => n + c.faceplants, 0));
      this.progress.set(this.sim.creatures.map((c) => this.sim.progress(c)));
      this.scores.set([...this.sim.scores]);
    }
    this.frame = requestAnimationFrame(this.loop);
  };

  private beginRun(round: number, teams: number) {
    this.round = round;
    // The room decides co-op or versus; make sure the level suits it.
    const style: Playstyle = teams > 1 ? 'versus' : 'coop';
    if (style !== this.playstyle()) this.playstyle.set(style);
    if (!this.levelChoices().includes(this.level())) this.level.set(this.levelChoices()[0]);
    this.sim.load(this.level(), this.simMode());
    this.applyOwners();
    this.sim.frozen = true;
    this.renderer.snapCamera(this.sim);
    this.banners.set([]);
    this.timers.forEach(clearTimeout);
    const steps = ['3', '2', '1', 'GO!'];
    steps.forEach((label, i) =>
      this.timers.push(
        setTimeout(() => {
          this.countdown.set(label);
          if (label === 'GO!') this.sim.frozen = false;
        }, i * 800),
      ),
    );
    this.timers.push(setTimeout(() => this.countdown.set(null), steps.length * 800));
  }

  private onSimEvent(e: SimEvent) {
    const playing = this.state()?.phase === 'playing';
    const versus = this.sim.teams > 1;
    const teamName = (t: number) => `${TEAM_INFO[t].name}`;
    switch (e.type) {
      case 'step':
        this.buzz(e.team, e.part, 'step');
        break;
      case 'grab':
        this.buzz(e.team, e.part, 'grab');
        if (e.what === 'creature' || e.what === 'head' || e.what === 'hand' || e.what === 'foot')
          this.banner(`${teamName(e.team)} grabbed ${teamName(1 - e.team)}!`, e.team ? 'blue' : 'red');
        break;
      case 'slip':
        this.buzz(e.team, e.part, 'slip');
        this.banner('Lost grip!', 'bad');
        break;
      case 'fall':
        this.buzzTeam(e.team, 'fall');
        if (playing) this.banner(versus ? `${teamName(e.team)}: ${pick(FALL_LINES)}` : pick(FALL_LINES), 'bad');
        break;
      case 'checkpoint':
        this.buzzTeam(e.team, 'checkpoint');
        this.banner(versus ? `${teamName(e.team)} reached ${e.label}` : `Checkpoint: ${e.label}`, 'good');
        break;
      case 'gate':
        this.banner('The gate is open!', 'good');
        break;
      case 'flag':
        this.banner('🚩 Grabbed the flag!', 'good');
        break;
      case 'egg-break':
        this.banner('🍳 Splat! A new egg is coming…', 'bad');
        break;
      case 'egg-reset':
        this.banner('🥚 Egg back on its stand', 'info');
        break;
      case 'point':
        this.buzzTeam(e.team, 'point');
        this.banner(`Point to ${teamName(e.team)}! ${e.scores[0]}–${e.scores[1]}`, e.team ? 'blue' : 'red');
        break;
      case 'finish': {
        if (!playing) break;
        for (const c of this.sim.creatures) this.buzzTeam(c.team, 'finish');
        const fp = this.sim.creatures.reduce((n, c) => n + c.faceplants, 0);
        this.hub
          .hostFinish(this.level().name, this.sim.time, fp, this.sim.grabbedFlag, e.winner)
          .catch(() => undefined);
        break;
      }
    }
  }

  private buzz(team: number, part: PartId, kind: HapticKind) {
    if (this.state()?.phase !== 'playing') return;
    const id = this.idOf(team, part);
    if (id) this.hub.hostHaptic(id, kind);
  }

  private buzzTeam(team: number, kind: HapticKind) {
    if (this.state()?.phase !== 'playing') return;
    for (const [id, t] of this.ownerIds) if (t === team) this.hub.hostHaptic(id, kind);
  }

  private idOf(team: number, part: PartId) {
    return this.state()?.players.find((p) => p.team === team && p.parts.includes(part))?.id;
  }

  private banner(text: string, tone: Banner['tone']) {
    const id = ++this.bannerId;
    this.banners.update((list) => [...list.slice(-2), { id, text, tone }]);
    this.timers.push(setTimeout(() => this.banners.update((list) => list.filter((b) => b.id !== id)), 2200));
  }

  /** Phones can't open "localhost", so on a dev machine the link uses its LAN address instead. */
  private async makeJoinLink(code: string) {
    let origin = location.origin;
    this.lanWarning.set(null);
    if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
      try {
        const ips: string[] = await (await fetch('/api/lan')).json();
        const ip = ips.find((a) => /^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(a)) ?? ips[0];
        if (ip) {
          origin = `${location.protocol}//${ip}${location.port ? ':' + location.port : ''}`;
          this.lanWarning.set('Phones must be on the same Wi-Fi as this computer.');
        }
      } catch {
        this.lanWarning.set('This page is on localhost, so phones may not reach it.');
      }
    }
    const url = `${origin}/play/${code}`;
    this.joinHost.set(url.replace(/^https?:\/\//, ''));
    this.qr.set(await QRCode.toDataURL(url, { margin: 1, width: 400, color: { dark: '#14213d', light: '#ffffff' } }));
  }
}

/** Co-op levels play co-op; in versus a level is a race, unless it is an arena. */
function modeFor(level: Level, style: Playstyle): Mode {
  if (style === 'coop') return 'coop';
  return level.modes.includes('sumo') ? 'sumo' : 'race';
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private mode: the choice just isn't remembered.
  }
}

function readBalance(): BalanceLevel {
  const saved = read(BALANCE_KEY);
  const level = saved && saved in BALANCE ? (saved as BalanceLevel) : 'normal';
  setBalance(level);
  return level;
}

const FALL_LINES = ['Faceplant!', 'Timber!', 'Ouch.', 'Down it goes!', 'Who did that?', 'Splat!'];
const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];
