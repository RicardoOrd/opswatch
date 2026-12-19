import { Routes } from '@angular/router';
import { PlaceholderPage } from './pages/placeholder-page';

// Provisional: the shell (F2) replaces the wildcard route, so a deep link such as /monitors/x loads.
export const routes: Routes = [{ path: '**', component: PlaceholderPage, title: 'OpsWatch' }];
