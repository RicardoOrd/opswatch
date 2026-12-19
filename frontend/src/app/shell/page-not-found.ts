import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

/** A signed-in user opened an address that is not a page. */
@Component({
  selector: 'ow-page-not-found',
  imports: [RouterLink],
  template: `
    <div class="container page">
      <section class="empty">
        <h1 class="empty-title">Page not found</h1>
        <p class="empty-text">There is nothing at this address.</p>
        <a class="btn btn-secondary" routerLink="/">Go to the start page</a>
      </section>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PageNotFound {}
