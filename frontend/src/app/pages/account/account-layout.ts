import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';

/**
 * The frame of the public account pages: a tonal column with the brand, the headline and the
 * dotted guide lines, and the page content (a form) beside it. On a phone the column shrinks to
 * the brand.
 */
@Component({
  selector: 'ow-account-layout',
  imports: [RouterLink],
  template: `
    <div class="frame">
      <aside class="aside" aria-label="About OpsWatch">
        <a class="brand" routerLink="/login">OpsWatch</a>
        <p class="headline">Know when an endpoint stops answering.</p>
        <dl class="guides">
          <div class="guide">
            <dt>Check interval</dt>
            <dd class="mono">30 s to 1 h</dd>
          </div>
          <div class="guide">
            <dt>Response time</dt>
            <dd class="mono">p50, p95, p99</dd>
          </div>
          <div class="guide">
            <dt>Incidents</dt>
            <dd class="mono">open, acknowledge, resolve</dd>
          </div>
        </dl>
      </aside>
      <main id="content" class="main" tabindex="-1">
        <div class="content">
          <ng-content />
        </div>
      </main>
    </div>
  `,
  styleUrl: './account-layout.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountLayout {}
