import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DirectoryService } from '../../core/directory/directory.service';
import { formatDate, isoOf } from '../../core/format/format';
import { Icon } from '../../shared/icons/icon';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { labelOf } from '../../shared/ui/status';

/** `/orgs`: the organizations of the user, with the role in each one. */
@Component({
  selector: 'ow-orgs-page',
  imports: [RouterLink, ProblemAlert, Icon],
  template: `
    <div class="container page">
      <header class="page-header">
        <div class="page-heading">
          <h1 class="page-title">Organizations</h1>
        </div>
        <div class="page-actions">
          <a class="btn btn-primary" routerLink="/orgs/new">
            <ow-icon name="plus" />
            <span>New organization</span>
          </a>
        </div>
      </header>

      @switch (orgs().status) {
        @case ('error') {
          <ow-problem-alert [problem]="problem()">
            <button type="button" class="btn btn-secondary btn-sm" (click)="retry()">
              Try again
            </button>
          </ow-problem-alert>
        }
        @case ('ready') {
          @if (orgs().items.length === 0) {
            <section class="empty">
              <h2 class="empty-title">No organizations yet</h2>
              <p class="empty-text">
                Organizations hold the projects and monitors of a team. Create the first one.
              </p>
              <a class="btn btn-primary" routerLink="/orgs/new">New organization</a>
            </section>
          } @else {
            <table class="data-table" aria-label="Organizations">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Your role</th>
                  <th scope="col">Created</th>
                </tr>
              </thead>
              <tbody>
                @for (org of orgs().items; track org.id) {
                  <tr>
                    <td class="cell-name">
                      <a class="row-link" [routerLink]="['/orgs', org.id]">{{ org.name }}</a>
                    </td>
                    <td>{{ roleLabel(org.myRole) }}</td>
                    <td>
                      @if (org.createdAt) {
                        <time [attr.datetime]="iso(org.createdAt)">{{ date(org.createdAt) }}</time>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          }
        }
        @default {
          <div aria-busy="true">
            <p class="visually-hidden" role="status">Loading</p>
            @for (row of skeletonRows; track row) {
              <span class="skeleton row-skeleton" aria-hidden="true"></span>
            }
          </div>
        }
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrgsPage {
  private readonly directory = inject(DirectoryService);

  protected readonly skeletonRows = [1, 2, 3];
  protected readonly orgs = computed(() => this.directory.organizations());
  protected readonly problem = computed(
    () => this.orgs().problem ?? { status: 0, code: 'unknown', errors: [] },
  );

  protected readonly date = formatDate;
  protected readonly iso = isoOf;

  constructor() {
    void this.directory.loadOrganizations(false, true);
  }

  protected roleLabel(role: string | null): string {
    return labelOf(role);
  }

  protected retry(): void {
    void this.directory.loadOrganizations(true);
  }
}
