import { Component, OnDestroy, OnInit, computed, effect, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { HubService } from '../game/hub.service';
import { HapticKind, PART_INFO, TEAM_INFO } from '../game/models';
import { Pad, PadValue } from './pad';

const SEND_EVERY_MS = 40;

const BUZZ: Record<HapticKind, number | number[]> = {
  step: 18,
  grab: 45,
  slip: [30, 40, 30],
  fall: 220,
  checkpoint: [40, 60, 40],
  finish: [100, 60, 100, 60, 240],
  point: [60, 40, 60],
};

/** A phone: join the room, then control your part of the creature. */
@Component({
  selector: 'app-play',
  imports: [FormsModule, Pad],
  template: `
    @if (!joined()) {
      <main class="page narrow">
        <header class="center">
          <div class="logo">🦵💪🫃💪🦵</div>
          <h1>One Body</h1>
        </header>
        <form class="card stack" (ngSubmit)="join()">
          @if (!code()) {
            <label>
              Room code
              <input class="code-input" name="code" [(ngModel)]="codeInput" maxlength="4" autocomplete="off" />
            </label>
          } @else {
            <p class="muted">Joining room <b>{{ code() }}</b></p>
          }
          <label>
            Your name
            <input name="name" [(ngModel)]="name" maxlength="16" autocomplete="nickname" />
          </label>
          <button class="big" type="submit" [disabled]="busy() || !name().trim()">Join</button>
        </form>
      </main>
    } @else if (me(); as me) {
      @if (state()?.phase === 'playing' && me.parts.length) {
        <main
          class="controller"
          [class.two]="me.parts.length === 2"
          [class.four]="me.parts.length > 2"
          [style.--c]="(state()?.teams ?? 1) > 1 ? teams[me.team].color : me.color"
        >
          @if ((state()?.teams ?? 1) > 1) {
            <div class="team" [style.background]="teams[me.team].color">Team {{ teams[me.team].name }}</div>
          }
          @for (part of me.parts; track part; let i = $index) {
            <app-pad [part]="part" [color]="me.color" (changed)="send(i, $event)" />
          }
        </main>
      } @else {
        <main class="page narrow waiting center">
          <div class="badge" [style.background]="me.color">{{ me.name }}</div>
          @switch (state()?.phase) {
            @case ('lobby') {
              <h2>You're in!</h2>
              <p class="muted">Watch the big screen. The host starts the game.</p>
              <p class="muted tip">Tip: turn your phone sideways if you get more than one limb.</p>
            }
            @case ('playing') {
              <h2>🪑 On the bench</h2>
              <p class="muted">Five people control a body at once. You'll swap in next round. Cheer loudly.</p>
            }
            @case ('finished') {
              @if (state()?.lastResult; as r) {
                @if (r.winner >= 0) {
                  <h2 [style.color]="teams[r.winner].color">🏆 Team {{ teams[r.winner].name }} wins!</h2>
                  @if (me.parts.length) {
                    <p class="muted">{{ me.team === r.winner ? 'Your team won. Glorious.' : 'Your team lost. Blame the left leg.' }}</p>
                  }
                } @else {
                  <h2>🏁 Finished in {{ r.timeSeconds.toFixed(1) }}s</h2>
                  <p class="muted">{{ r.level }} · {{ r.faceplants }} faceplants. Next round shuffles who controls what.</p>
                }
              }
            }
          }
          @if (!state()?.hostConnected) {
            <p class="warn">The big screen dropped out. Waiting for it to come back…</p>
          }
          <button class="ghost" (click)="leave()">Leave</button>
        </main>
      }
    } @else {
      <main class="page narrow center"><p class="muted">Connecting…</p></main>
    }
    @if (hub.status() === 'reconnecting') {
      <div class="reconnecting">Reconnecting…</div>
    }
  `,
  styleUrl: './play.scss',
})
export class Play implements OnInit, OnDestroy {
  readonly code = input<string>();

  protected readonly hub = inject(HubService);
  private readonly router = inject(Router);

  protected readonly state = this.hub.state;
  protected readonly me = this.hub.me;
  protected readonly joined = computed(() => !!this.hub.meId());
  protected readonly busy = signal(false);
  protected readonly name = signal(this.hub.savedName);
  protected readonly codeInput = signal('');
  protected readonly partInfo = PART_INFO;
  protected readonly teams = TEAM_INFO;

  private readonly pending = new Map<number, PadValue>();
  private readonly lastSent = new Map<number, number>();
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();
  private wakeLock: { release(): Promise<void> } | null = null;

  constructor() {
    this.hub.onHaptic = (kind) => navigator.vibrate?.(BUZZ[kind]);

    // Keep the screen awake while controlling a limb.
    effect(() => {
      const active = this.state()?.phase === 'playing' && !!this.me()?.parts.length;
      if (active) void this.lockScreen();
      else this.unlockScreen();
    });
  }

  async ngOnInit() {
    const code = this.code();
    if (code && (await this.hub.rejoin(code))) return;
  }

  ngOnDestroy() {
    this.hub.onHaptic = null;
    this.timers.forEach(clearTimeout);
    this.unlockScreen();
  }

  protected async join() {
    const code = (this.code() ?? this.codeInput()).trim().toUpperCase();
    if (code.length !== 4) {
      this.hub.error.set('Room codes have 4 letters.');
      return;
    }
    this.busy.set(true);
    try {
      await this.hub.join(code, this.name());
      if (!this.code()) this.router.navigate(['/play', code], { replaceUrl: true });
    } catch {
      // The toast says why.
    } finally {
      this.busy.set(false);
    }
  }

  protected async leave() {
    await this.hub.leave();
    this.router.navigate(['/']);
  }

  /** Pads change on every finger move; this sends at most every 40 ms per pad, always ending on the latest. */
  protected send(slot: number, v: PadValue) {
    this.pending.set(slot, v);
    const since = performance.now() - (this.lastSent.get(slot) ?? 0);
    if (!this.timers.has(slot) && since >= SEND_EVERY_MS) return this.flush(slot);
    if (!this.timers.has(slot)) {
      this.timers.set(slot, setTimeout(() => this.flush(slot), Math.max(0, SEND_EVERY_MS - since)));
    }
  }

  private flush(slot: number) {
    clearTimeout(this.timers.get(slot));
    this.timers.delete(slot);
    const v = this.pending.get(slot);
    if (!v) return;
    this.pending.delete(slot);
    this.lastSent.set(slot, performance.now());
    this.hub.input(slot, v.x, v.y, v.grip);
  }

  private async lockScreen() {
    if (this.wakeLock) return;
    try {
      const nav = navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } };
      this.wakeLock = (await nav.wakeLock?.request('screen')) ?? null;
    } catch {
      // Not supported, or the page is hidden. Fine.
    }
  }

  private unlockScreen() {
    void this.wakeLock?.release().catch(() => undefined);
    this.wakeLock = null;
  }
}
