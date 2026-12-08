import { Routes } from '@angular/router';
import { Home } from './home/home';
import { Host } from './host/host';
import { Play } from './play/play';

export const routes: Routes = [
  { path: '', component: Home, title: 'One Body' },
  { path: 'tv', component: Host, title: 'One Body · Screen' },
  { path: 'tv/:code', component: Host, title: 'One Body · Screen' },
  { path: 'play', component: Play, title: 'One Body' },
  { path: 'play/:code', component: Play, title: 'One Body' },
  { path: '**', redirectTo: '' },
];
