import { Component, effect, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { HubService } from './game/hub.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: `
    <router-outlet />
    @if (hub.error(); as error) {
      <div class="toast" role="alert" (click)="hub.error.set(null)">{{ error }}</div>
    }
  `,
})
export class App {
  protected readonly hub = inject(HubService);

  constructor() {
    // Errors fade on their own after a few seconds.
    effect((onCleanup) => {
      if (!this.hub.error()) return;
      const timer = setTimeout(() => this.hub.error.set(null), 4000);
      onCleanup(() => clearTimeout(timer));
    });
  }
}
