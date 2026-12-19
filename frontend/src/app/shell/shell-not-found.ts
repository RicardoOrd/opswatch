import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

/** The organization or project of the URL does not exist, or the user cannot see it. */
@Component({
  selector: 'ow-shell-not-found',
  imports: [RouterLink],
  template: `
    <div class="container page">
      <section class="empty">
        <h1 class="empty-title">{{ title() }}</h1>
        <p class="empty-text">{{ text() }}</p>
        <a class="btn btn-secondary" routerLink="/">Go to the start page</a>
      </section>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShellNotFound {
  readonly title = input.required<string>();
  readonly text = input('It may have been deleted, or you may not be a member of it.');
}
