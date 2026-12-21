import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

/** What a page of an organization shows to someone whose role does not allow it: no request is made. */
@Component({
  selector: 'ow-page-denied',
  imports: [RouterLink],
  template: `
    <div class="container page">
      <section class="empty">
        <h1 class="empty-title">{{ title() }}</h1>
        <p class="empty-text">{{ text() }}</p>
        <a class="btn btn-secondary" [routerLink]="backLink()">{{ backLabel() }}</a>
      </section>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PageDenied {
  readonly title = input.required<string>();
  readonly text = input.required<string>();
  readonly backLink = input<readonly string[]>(['/']);
  readonly backLabel = input('Go to the start page');
}
