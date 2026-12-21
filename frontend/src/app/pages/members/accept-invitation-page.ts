import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink } from '@angular/router';
import { filter, take } from 'rxjs';
import { DirectoryService } from '../../core/directory/directory.service';
import { InvitationToken } from '../../core/invitations/invitation-token';
import { AcceptedInvitation, MemberApi } from '../../core/members/member-api';
import { Problem, retryMessage, toProblem } from '../../core/problem/problem';
import { takeFragmentToken } from '../../core/session/fragment-token';
import { SessionService } from '../../core/session/session.service';
import { FocusOnRender } from '../../shared/ui/focus-on-render';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { labelOf } from '../../shared/ui/status';
import { AccountLayout } from '../account/account-layout';

/** Where the sign-in page sends the user back to: this page, with no token in the address. */
const RETURN_URL = '/invitations/accept';

type Outcome =
  | { readonly kind: 'joined'; readonly joined: AcceptedInvitation }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'member' }
  | { readonly kind: 'full' };

/**
 * `/invitations/accept#token=…` (the link of the invitation email). Public: it opens with or without
 * a session. The token leaves the address at once and lives in memory only (`InvitationToken`), so
 * it survives the trip to the sign-in page and back. The page waits to know whether there is a
 * session before it picks what to say, and it accepts only when the person presses the button.
 */
@Component({
  selector: 'ow-accept-invitation-page',
  imports: [RouterLink, AccountLayout, ProblemAlert, FocusOnRender],
  template: `
    <ow-account-layout>
      @switch (view()) {
        @case ('checking') {
          <h1 class="form-title">Checking your invitation</h1>
          <p class="form-lede" role="status">One moment.</p>
        }
        @case ('no-token') {
          <h1 class="form-title" owFocusOnRender>This invitation link doesn't work</h1>
          <p class="form-lede">
            Open the link in the invitation email again. If it still fails, ask the person who
            invited you for a new one.
          </p>
        }
        @case ('sign-in') {
          <h1 class="form-title" owFocusOnRender>Sign in to accept your invitation</h1>
          <p class="form-lede">
            Sign in with the account for the address the invitation was sent to. No account yet?
            Create one with that address, verify it, and open the invitation link again.
          </p>
          <p class="form-actions">
            <a class="btn btn-primary" routerLink="/login" [queryParams]="returnParams">Sign in</a>
            <a class="link" routerLink="/register">Create an account</a>
          </p>
        }
        @case ('accept') {
          <h1 class="form-title" owFocusOnRender>Accept your invitation</h1>
          <p class="form-lede">
            You're signed in as {{ email() }}. The invitation has to be for this address.
          </p>
          @if (problem(); as failure) {
            <ow-problem-alert [problem]="failure" [text]="retryText()" />
          }
          <p class="form-actions">
            <button
              type="button"
              class="btn btn-primary"
              [disabled]="busy()"
              [attr.aria-busy]="busy()"
              (click)="accept()"
            >
              Accept invitation
            </button>
            <button type="button" class="btn btn-secondary" (click)="useAnotherAccount()">
              Use another account
            </button>
          </p>
        }
        @case ('joined') {
          <h1 class="form-title" owFocusOnRender>You've joined {{ joinedName() }}</h1>
          <p class="form-lede">Your role is {{ joinedRole() }}.</p>
          <p class="form-actions">
            <a class="btn btn-primary" [routerLink]="['/orgs', joinedId()]"
              >Go to {{ joinedName() }}</a
            >
          </p>
        }
        @case ('invalid') {
          <h1 class="form-title" owFocusOnRender>This invitation doesn't work</h1>
          <p class="form-lede">
            It may have expired, been revoked or replaced by a newer email, or be for a different
            address than {{ email() }}. Ask the person who invited you to send it again.
          </p>
          <p class="form-actions">
            <button type="button" class="btn btn-secondary" (click)="useAnotherAccount()">
              Use another account
            </button>
          </p>
        }
        @case ('member') {
          <h1 class="form-title" owFocusOnRender>You're already a member</h1>
          <p class="form-lede">This account already belongs to that organization.</p>
          <p class="form-actions">
            <a class="btn btn-primary" routerLink="/orgs">Go to your organizations</a>
          </p>
        }
        @case ('full') {
          <h1 class="form-title" owFocusOnRender>This organization is full</h1>
          <p class="form-lede">
            It has reached its limit of members and invitations. Ask the person who invited you to
            make room.
          </p>
        }
      }
    </ow-account-layout>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AcceptInvitationPage {
  private readonly api = inject(MemberApi);
  private readonly session = inject(SessionService);
  private readonly directory = inject(DirectoryService);
  private readonly router = inject(Router);
  private readonly store = inject(InvitationToken);

  protected readonly returnParams = { returnUrl: RETURN_URL };

  /** Whether the start-up recovery of the session has answered. */
  private readonly known = signal(false);
  private readonly outcome = signal<Outcome | null>(null);
  protected readonly busy = signal(false);
  protected readonly problem = signal<Problem | null>(null);
  protected readonly retryText = computed(() => {
    const problem = this.problem();
    return problem ? retryMessage(problem) : undefined;
  });

  protected readonly email = computed(() => this.session.user()?.email ?? '');
  protected readonly joinedName = computed(() => {
    const outcome = this.outcome();
    return outcome?.kind === 'joined' ? (outcome.joined.organizationName ?? '') : '';
  });
  protected readonly joinedId = computed(() => {
    const outcome = this.outcome();
    return outcome?.kind === 'joined' ? (outcome.joined.organizationId ?? '') : '';
  });
  protected readonly joinedRole = computed(() => {
    const outcome = this.outcome();
    return outcome?.kind === 'joined' ? labelOf(outcome.joined.role) : '';
  });

  protected readonly view = computed<
    'checking' | 'no-token' | 'sign-in' | 'accept' | 'joined' | 'invalid' | 'member' | 'full'
  >(() => {
    const outcome = this.outcome();
    if (outcome !== null) return outcome.kind;
    if (!this.known()) return 'checking';
    if (this.token === null) return 'no-token';
    return this.session.authenticated() ? 'accept' : 'sign-in';
  });

  /** Read from the address first (a new link wins over an old one), else what the page kept in memory. */
  private token: string | null;

  constructor() {
    const fresh = takeFragmentToken(inject(DOCUMENT));
    if (fresh !== null) this.store.keep(fresh);
    this.token = this.store.token;
    this.dropFragmentFromRouter();
    void this.session.whenKnown().then(() => this.known.set(true));
  }

  /**
   * `takeFragmentToken` cleans the address bar, but the router keeps the fragment of the navigation
   * that opened the page (`router.url`), and anything that copies it (a `returnUrl`) would carry the
   * token. Navigate to the same route without it, replacing the entry: the page is reused.
   */
  private dropFragmentFromRouter(): void {
    const strip = () => {
      const url = this.router.url;
      if (url.includes('#')) {
        void this.router.navigateByUrl(url.split('#')[0] ?? RETURN_URL, { replaceUrl: true });
      }
    };
    if (this.router.getCurrentNavigation() !== null) {
      this.router.events
        .pipe(
          filter((event) => event instanceof NavigationEnd),
          take(1),
          takeUntilDestroyed(),
        )
        .subscribe(strip);
    } else {
      strip();
    }
  }

  protected async accept(): Promise<void> {
    const token = this.token;
    if (this.busy() || token === null) return;
    this.busy.set(true);
    this.problem.set(null);
    try {
      const joined = await this.api.accept(token);
      this.finish({ kind: 'joined', joined });
      // The role of the organization the user just joined is in the list of the shell.
      void this.directory.loadOrganizations(true, true);
    } catch (error) {
      const problem = toProblem(error);
      if (problem.code === 'invalid-token') {
        // The token is not spent: it may be good for another account, so it stays in memory.
        this.outcome.set({ kind: 'invalid' });
      } else if (problem.status === 409) {
        this.finish({ kind: 'member' });
      } else if (problem.status === 422 && problem.code === 'quota-exceeded') {
        this.finish({ kind: 'full' });
      } else {
        this.problem.set(problem);
      }
    } finally {
      this.busy.set(false);
    }
  }

  /** Signs out keeping the token in memory, and goes to the sign-in page to come back here. */
  protected async useAnotherAccount(): Promise<void> {
    await this.session.logout(
      this.router.createUrlTree(['/login'], { queryParams: this.returnParams }),
      { keepInvitationToken: true },
    );
  }

  /** The invitation is spent or can no longer work: the token is forgotten. */
  private finish(outcome: Outcome): void {
    this.store.forget();
    this.token = null;
    this.outcome.set(outcome);
  }
}
