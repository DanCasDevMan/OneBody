import { Component, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';

@Component({
  selector: 'app-home',
  imports: [FormsModule, RouterLink],
  template: `
    <main class="page narrow">
      <header class="center hero">
        <div class="logo">🦵💪🫃💪🦵</div>
        <h1>One Body</h1>
        <p class="muted">
          One wobbly creature. Every phone controls one limb. Get it to the finish line together.
        </p>
      </header>

      <section class="card stack">
        <h2>On the big screen</h2>
        <p class="muted">Open this on the TV or laptop everyone can see.</p>
        <a routerLink="/tv"><button class="big wide">Host a game</button></a>
      </section>

      <section class="card stack">
        <h2>On your phone</h2>
        <form class="row" (ngSubmit)="join()">
          <input
            class="code-input grow"
            name="code"
            [(ngModel)]="code"
            maxlength="4"
            placeholder="CODE"
            autocomplete="off"
            aria-label="Room code"
          />
          <button type="submit" [disabled]="code().trim().length !== 4">Join</button>
        </form>
      </section>

      <section class="how">
        <h2>How it plays</h2>
        <ol class="muted">
          <li>The screen shows a room code. Everyone joins on their phone.</li>
          <li>Each phone gets a part: left leg, right leg, an arm, or the core.</li>
          <li>Drag on your pad to move your limb. Arms hold GRAB to grip things.</li>
          <li>Shout at each other until the creature crosses the finish line.</li>
        </ol>
      </section>
    </main>
  `,
  styles: `
    .hero { padding-top: 2rem; }
    .logo { font-size: 2.2rem; letter-spacing: .1em; }
    h1 { font-size: 2.6rem; }
    .wide { width: 100%; }
    .grow { flex: 1; min-width: 0; }
    .how ol { padding-left: 1.2rem; margin: 0; display: flex; flex-direction: column; gap: .3rem; }
  `,
})
export class Home {
  protected readonly code = signal('');

  constructor(private readonly router: Router) {}

  join() {
    this.router.navigate(['/play', this.code().trim().toUpperCase()]);
  }
}
