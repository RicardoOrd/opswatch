import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Icon } from '../shared/icons/icon';
import { ThemeChoice, ThemeService } from '../shared/theme/theme.service';

/** Provisional landing page: the shell (F2) replaces it. It only shows tokens, fonts, icons and theme. */
@Component({
  selector: 'ow-placeholder-page',
  imports: [Icon],
  templateUrl: './placeholder-page.html',
  styleUrl: './placeholder-page.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlaceholderPage {
  protected readonly theme = inject(ThemeService);

  protected readonly options: readonly { value: ThemeChoice; label: string }[] = [
    { value: 'system', label: 'System' },
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
  ];

  protected select(value: ThemeChoice): void {
    this.theme.set(value);
  }
}
