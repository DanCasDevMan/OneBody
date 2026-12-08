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
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import QRCode from 'qrcode';
import { HubService } from '../game/hub.service';
import { HapticKind, PART_INFO, PartId, PlayerView } from '../game/models';
import { Owner, Renderer } from '../sim/renderer';
import { BALANCE, BalanceLevel, Sim, SimEvent, TUNING, setBalance } from '../sim/sim';

const BALANCE_KEY = 'onebody.balance';

interface Banner {
  id: number;
  text: string;
  tone: 'good' | 'bad' | 'info';
}

/** The shared screen: runs the physics, draws the creature, and shows the lobby and results. */
@Component({
  selector: 'app-host',
  template: `
    <canvas #canvas></canvas>

    @if (state(); as s) {
      <!-- HUD while playing -->
      @if (s.phase !== 'lobby') {
        <div class="hud top-left">
          <div class="timer">{{ clock() }}</div>
          <div class="sub">💥 {{ faceplants() }} faceplant{{ faceplants() === 1 ? '' : 's' }}</div>
        </div>
        <div class="hud top-right legend">
          @for (p of controllers(); track p.id) {
            <div class="who" [class.gone]="!p.connected">
              <span class="swatch" [style.background]="p.color"></span>
              <b>{{ p.name }}</b>
              <span class="parts">{{ partsLabel(p) }}</span>
            </div>
          }
          @if (bench().length) {
            <div class="bench">Bench: {{ benchNames() }}</div>
          }
        </div>
        <div class="progress"><div [style.width.%]="progress() * 100"></div></div>
        <div class="hud bottom-left">
          <button class="ghost small" (click)="respawn()">↺ Back to checkpoint</button>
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
                <img [src]="qr()" alt="QR code to join" width="220" height="220" />
              }
              <div class="url">{{ joinHost() }}</div>
              <div class="code">{{ s.code }}</div>
              @if (lanWarning()) {
                <p class="warn">{{ lanWarning() }}</p>
              }
            </div>
            <div class="players stack">
              <h2>Players ({{ s.players.length }})</h2>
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
              <p class="muted small-print">
                {{ splitHint() }}
              </p>
              <div class="balance">
                <span class="muted">Body:</span>
                @for (level of balanceLevels; track level) {
                  <button
                    class="chip"
                    [class.on]="balance() === level"
                    (click)="chooseBalance(level)"
                  >
                    {{ balanceLabel(level) }}
                  </button>
                }
              </div>
              <button class="big" [disabled]="connectedCount() === 0" (click)="hub.hostStart()">
                Start
              </button>
            </div>
          </div>
        </div>
      }

      <!-- Results -->
      @if (s.phase === 'finished' && s.lastResult; as r) {
        <div class="overlay">
          <div class="panel results stack center">
            <h1>🏁 You made it!</h1>
            <div class="big-time">{{ format(r.timeSeconds) }}</div>
            <p>
              💥 {{ r.faceplants }} faceplant{{ r.faceplants === 1 ? '' : 's' }}
              @if (r.grabbedFlag) {
                · 🚩 grabbed the flag
              }
            </p>
            @if (s.bestResult; as best) {
              <p class="muted">Room best: {{ format(best.timeSeconds) }}</p>
            }
            <div class="row center-row">
              <button class="big" (click)="hub.hostStart()">Again, new roles</button>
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

  protected readonly state = this.hub.state;
  protected readonly qr = signal<string | null>(null);
  protected readonly joinHost = signal('');
  protected readonly lanWarning = signal<string | null>(null);
  protected readonly countdown = signal<string | null>(null);
  protected readonly banners = signal<Banner[]>([]);
  protected readonly clock = signal('0.0');
  protected readonly faceplants = signal(0);
  protected readonly progress = signal(0);

  protected readonly controllers = computed(() => this.state()?.players.filter((p) => p.parts.length) ?? []);
  protected readonly bench = computed(() => this.state()?.players.filter((p) => !p.parts.length && p.connected) ?? []);
  protected readonly benchNames = computed(() => this.bench().map((p) => p.name).join(', '));
  protected readonly connectedCount = computed(() => this.state()?.players.filter((p) => p.connected).length ?? 0);
  protected readonly splitHint = computed(() => {
    const n = Math.min(this.connectedCount(), 5);
    const extra = this.connectedCount() - n;
    const base = [
      'Up to 5 people control the body. Roles are shuffled every round.',
      'Solo: you get both legs.',
      'Two players: one side of the body each.',
      'Three players: a leg each, and someone gets both arms.',
      'Four players: one limb each.',
      'Five players: a limb each, plus the core that keeps it upright.',
    ][n];
    return extra > 0 ? `${base} ${extra} on the bench; they swap in next round.` : base;
  });

  protected readonly balanceLevels = Object.keys(BALANCE) as BalanceLevel[];
  protected readonly balance = signal<BalanceLevel>(readBalance());

  private readonly sim = new Sim();
  private renderer!: Renderer;
  private owners: Partial<Record<PartId, Owner & { id: string }>> = {};
  private frame = 0;
  private last = 0;
  private round = 0;
  private bannerId = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];

  constructor() {
    this.hub.onInput = (e) => this.sim.setInput(e.part, e.x, e.y, e.grip);
    this.sim.onEvent = (e) => this.onSimEvent(e);
    // For poking at the physics from the browser console.
    Object.assign(window, { oneBody: this.sim, oneBodyTuning: TUNING });

    // Who controls what, and new rounds.
    effect(() => {
      const s = this.state();
      if (!s) return;
      this.owners = {};
      for (const p of s.players) {
        if (!p.connected) continue;
        for (const part of p.parts) this.owners[part] = { id: p.id, name: p.name, color: p.color };
      }
      this.sim.setOwned(new Set(Object.keys(this.owners) as PartId[]));
      if (s.phase === 'playing' && s.round !== this.round) this.beginRun(s.round);
      if (s.phase === 'lobby') {
        this.round = 0;
        this.countdown.set(null);
      }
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

  protected respawn() {
    this.sim.respawn();
  }

  protected chooseBalance(level: BalanceLevel) {
    this.balance.set(level);
    setBalance(level);
    try {
      localStorage.setItem(BALANCE_KEY, level);
    } catch {
      // Private mode: the choice just isn't remembered.
    }
  }

  protected balanceLabel(level: BalanceLevel) {
    return BALANCE[level].label;
  }

  protected partsLabel(p: PlayerView) {
    return p.parts.map((part) => `${PART_INFO[part].icon} ${PART_INFO[part].label}`).join(' + ');
  }

  protected format(seconds: number) {
    const m = Math.floor(seconds / 60);
    const s = seconds - m * 60;
    return m ? `${m}:${s.toFixed(1).padStart(4, '0')}` : `${s.toFixed(1)}s`;
  }

  private loop = (now: number) => {
    const dt = Math.min(0.1, (now - (this.last || now)) / 1000);
    this.last = now;
    this.sim.advance(dt);
    this.renderer.render(this.sim, this.owners, dt);
    if (this.state()?.phase === 'playing') {
      this.clock.set(this.format(this.sim.time));
      this.faceplants.set(this.sim.faceplants);
      this.progress.set(this.sim.progress);
    }
    this.frame = requestAnimationFrame(this.loop);
  };

  private beginRun(round: number) {
    this.round = round;
    this.sim.reset();
    this.sim.setOwned(new Set(Object.keys(this.owners) as PartId[]));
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
    switch (e.type) {
      case 'step':
        this.buzz(e.part, 'step');
        break;
      case 'grab':
        this.buzz(e.part, 'grab');
        break;
      case 'slip':
        this.buzz(e.part, 'slip');
        this.banner('Lost grip!', 'bad');
        break;
      case 'fall':
        this.buzzAll('fall');
        if (playing) this.banner(pick(FALL_LINES), 'bad');
        break;
      case 'checkpoint':
        this.buzzAll('checkpoint');
        this.banner(`Checkpoint: ${e.label}`, 'good');
        break;
      case 'gate':
        this.banner('The gate is open!', 'good');
        break;
      case 'flag':
        this.banner('🚩 Grabbed the flag!', 'good');
        break;
      case 'finish':
        if (!playing) break;
        this.buzzAll('finish');
        this.hub.hostFinish(this.sim.time, this.sim.faceplants, this.sim.grabbedFlag).catch(() => undefined);
        break;
    }
  }

  private buzz(part: PartId, kind: HapticKind) {
    const owner = this.owners[part];
    if (owner && this.state()?.phase === 'playing') this.hub.hostHaptic(owner.id, kind);
  }

  private buzzAll(kind: HapticKind) {
    if (this.state()?.phase !== 'playing') return;
    const ids = new Set(Object.values(this.owners).map((o) => o!.id));
    ids.forEach((id) => this.hub.hostHaptic(id, kind));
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
    this.qr.set(await QRCode.toDataURL(url, { margin: 1, width: 440, color: { dark: '#14213d', light: '#ffffff' } }));
  }
}

function readBalance(): BalanceLevel {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(BALANCE_KEY);
  } catch {
    // Ignore.
  }
  const level = saved && saved in BALANCE ? (saved as BalanceLevel) : 'normal';
  setBalance(level);
  return level;
}

const FALL_LINES = ['Faceplant!', 'Timber!', 'Ouch.', 'Down it goes!', 'Who did that?', 'Splat!'];
const pick = <T,>(list: T[]) => list[Math.floor(Math.random() * list.length)];
