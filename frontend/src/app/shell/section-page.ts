import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ActivatedRoute } from '@angular/router';

/**
 * A page of the shell whose content arrives in a later phase: only its title. The title comes
 * from the `heading` of the route.
 */
@Component({
  selector: 'ow-section-page',
  template: `
    <div class="container page">
      <header class="page-header">
        <h1 class="page-title">{{ heading }}</h1>
      </header>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SectionPage {
  protected readonly heading = String(inject(ActivatedRoute).snapshot.data['heading'] ?? '');
}
