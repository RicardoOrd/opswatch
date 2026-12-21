import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DirectoryService } from '../../core/directory/directory.service';
import { injectOrgAccess } from '../../core/directory/org-access';
import { formatDate } from '../../core/format/format';
import { Invitation, Member, MemberApi } from '../../core/members/member-api';
import {
  Role,
  can,
  canManageInvitation,
  canRemoveOther,
  isRole,
  rolesToChangeOther,
  rolesToChangeOwn,
} from '../../core/permissions/permissions';
import { Problem, isStaleWrite, retryMessage, toProblem } from '../../core/problem/problem';
import { SessionService } from '../../core/session/session.service';
import { ToastService } from '../../core/toast/toast.service';
import { Icon } from '../../shared/icons/icon';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog';
import { ProblemAlert } from '../../shared/ui/problem-alert';
import { StatusGlyph, labelOf } from '../../shared/ui/status';
import { RoleRadios } from './role-radios';

type Dialog =
  | { readonly kind: 'role'; readonly member: Member; readonly self: boolean }
  | { readonly kind: 'remove'; readonly member: Member }
  | { readonly kind: 'leave'; readonly member: Member }
  | { readonly kind: 'revoke'; readonly invitation: Invitation };

type MemberRow = {
  readonly member: Member;
  readonly self: boolean;
  readonly name: string;
  readonly canChangeRole: boolean;
  readonly canRemove: boolean;
};

/**
 * `/orgs/:orgId/members`: the members of the organization and, for whoever can manage them, its
 * invitations. Each action is offered only when the role allows it (the table of
 * `core/permissions`): an action that would answer `403` is not drawn. Nothing reloads by itself.
 */
@Component({
  selector: 'ow-members-page',
  imports: [RouterLink, Icon, ProblemAlert, ConfirmDialog, RoleRadios, StatusGlyph],
  template: `
    <div class="container page">
      <header class="page-header">
        <div class="page-heading">
          <h1 class="page-title">Members</h1>
        </div>
        @if (canInvite()) {
          <div class="page-actions">
            <a class="btn btn-primary" [routerLink]="inviteLink()">
              <ow-icon name="plus" />
              <span>Invite someone</span>
            </a>
          </div>
        }
      </header>

      @if (loadProblem() ?? access.problem(); as failure) {
        <ow-problem-alert [problem]="failure">
          <button type="button" class="btn btn-secondary btn-sm" (click)="retry()">
            Try again
          </button>
        </ow-problem-alert>
      }

      <section aria-labelledby="members-heading">
        <h2 class="section-title" id="members-heading">Members</h2>
        @if (members() === null) {
          @if (!loadProblem() && !access.problem()) {
            <div aria-busy="true">
              <p class="visually-hidden" role="status">Loading</p>
              @for (row of skeletonRows; track row) {
                <span class="skeleton row-skeleton" aria-hidden="true"></span>
              }
            </div>
          }
        } @else {
          <!-- The roles are explicit: under 760 px the rows are grids, and some browsers then drop the table semantics. -->
          <table class="data-table member-table" role="table" aria-label="Members">
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col" class="c-name">Name</th>
                <th role="columnheader" scope="col" class="c-email">Email</th>
                <th role="columnheader" scope="col" class="c-role">Role</th>
                <th role="columnheader" scope="col" class="c-joined">Joined</th>
                <th role="columnheader" scope="col" class="c-actions">
                  <span class="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              @for (row of rows(); track row.member.userId) {
                <tr role="row">
                  <td role="cell" class="c-name cell-name">
                    {{ row.member.displayName }}@if (row.self) {
                      <span class="you"> (you)</span>
                    }
                  </td>
                  <td role="cell" class="c-email">{{ row.member.email }}</td>
                  <td role="cell" class="c-role">{{ roleLabel(row.member.role) }}</td>
                  <td role="cell" class="c-joined">{{ date(row.member.joinedAt) }}</td>
                  <td role="cell" class="c-actions">
                    @if (row.canChangeRole || row.canRemove || row.self) {
                      <div class="row-actions">
                        @if (row.canChangeRole) {
                          <button
                            type="button"
                            class="btn btn-secondary btn-sm"
                            [attr.aria-label]="'Change role of ' + row.name"
                            (click)="openRole(row)"
                          >
                            Change role
                          </button>
                        }
                        @if (row.canRemove) {
                          <button
                            type="button"
                            class="btn btn-secondary btn-sm"
                            [attr.aria-label]="'Remove ' + row.name"
                            (click)="dialog.set({ kind: 'remove', member: row.member })"
                          >
                            Remove
                          </button>
                        }
                        @if (row.self) {
                          <button
                            type="button"
                            class="btn btn-secondary btn-sm"
                            [attr.aria-label]="'Leave ' + orgName()"
                            (click)="dialog.set({ kind: 'leave', member: row.member })"
                          >
                            Leave
                          </button>
                        }
                      </div>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        }
      </section>

      @if (canInvite()) {
        <section class="invitations" aria-labelledby="invitations-heading">
          <h2 class="section-title" id="invitations-heading">Invitations</h2>
          @if (resendProblem(); as failure) {
            <ow-problem-alert [problem]="failure" [text]="retryText(failure)" />
          }
          @if (invitations() === null || members() === null) {
            @if (!loadProblem() && !access.problem()) {
              <div aria-busy="true">
                <p class="visually-hidden" role="status">Loading</p>
                <span class="skeleton row-skeleton" aria-hidden="true"></span>
              </div>
            }
          } @else if (invitations()?.length === 0) {
            <p class="section-text">No pending invitations.</p>
          } @else {
            <table class="data-table invite-table" role="table" aria-label="Invitations">
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col" class="c-email">Email</th>
                  <th role="columnheader" scope="col" class="c-role">Role</th>
                  <th role="columnheader" scope="col" class="c-status">Status</th>
                  <th role="columnheader" scope="col" class="c-by">Invited by</th>
                  <th role="columnheader" scope="col" class="c-expires">Expires</th>
                  <th role="columnheader" scope="col" class="c-actions">
                    <span class="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody role="rowgroup">
                @for (invitation of invitations(); track invitation.id) {
                  <tr role="row">
                    <td role="cell" class="c-email cell-name">{{ invitation.email }}</td>
                    <td role="cell" class="c-role">{{ roleLabel(invitation.role) }}</td>
                    <td role="cell" class="c-status">
                      @if (invitation.status === 'EXPIRED') {
                        <span class="state st-paused">
                          <ow-status-glyph kind="paused" />
                          <span>Expired</span>
                        </span>
                      } @else {
                        <span class="state st-pending">
                          <ow-status-glyph kind="pending" />
                          <span>Pending</span>
                        </span>
                      }
                    </td>
                    <td role="cell" class="c-by">{{ inviter(invitation) }}</td>
                    <td role="cell" class="c-expires">{{ date(invitation.expiresAt) }}</td>
                    <td role="cell" class="c-actions">
                      @if (canManage(invitation)) {
                        <div class="row-actions">
                          <button
                            type="button"
                            class="btn btn-secondary btn-sm"
                            [attr.aria-label]="'Resend invitation to ' + invitation.email"
                            [disabled]="resending() === invitation.id"
                            [attr.aria-busy]="resending() === invitation.id"
                            (click)="resend(invitation)"
                          >
                            Resend
                          </button>
                          <button
                            type="button"
                            class="btn btn-secondary btn-sm"
                            [attr.aria-label]="'Revoke invitation to ' + invitation.email"
                            (click)="dialog.set({ kind: 'revoke', invitation })"
                          >
                            Revoke
                          </button>
                        </div>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          }
        </section>
      }

      @if (dialog(); as current) {
        @switch (current.kind) {
          @case ('role') {
            <ow-confirm-dialog
              [title]="'Change role of ' + current.member.displayName"
              confirmLabel="Change role"
              tone="primary"
              [confirmDisabled]="chosenRole() === null"
              [busy]="busy()"
              [problem]="dialogProblem()"
              (confirmed)="changeRole(current.member, current.self)"
              (dismissed)="closeDialog()"
            >
              <ow-role-radios [roles]="rolesFor(current)" [(value)]="chosenRole" />
              @if (dialogStale()) {
                <button
                  dialogProblem
                  type="button"
                  class="btn btn-secondary btn-sm"
                  (click)="reloadAfterStale()"
                >
                  Reload
                </button>
              }
            </ow-confirm-dialog>
          }
          @case ('remove') {
            <ow-confirm-dialog
              [title]="'Remove ' + current.member.displayName + '?'"
              confirmLabel="Remove member"
              [busy]="busy()"
              [problem]="dialogProblem()"
              (confirmed)="remove(current.member)"
              (dismissed)="closeDialog()"
            >
              <p>
                They lose access to {{ orgName() }} at once. Invitations they sent are revoked.
              </p>
            </ow-confirm-dialog>
          }
          @case ('leave') {
            <ow-confirm-dialog
              [title]="'Leave ' + orgName() + '?'"
              confirmLabel="Leave organization"
              [busy]="busy()"
              [problem]="dialogProblem()"
              (confirmed)="leave(current.member)"
              (dismissed)="closeDialog()"
            >
              <p>You lose access at once. To come back, someone has to invite you again.</p>
            </ow-confirm-dialog>
          }
          @case ('revoke') {
            <ow-confirm-dialog
              title="Revoke invitation?"
              confirmLabel="Revoke invitation"
              [busy]="busy()"
              [problem]="dialogProblem()"
              (confirmed)="revoke(current.invitation)"
              (dismissed)="closeDialog()"
            >
              <p>The link in the email stops working at once.</p>
            </ow-confirm-dialog>
          }
        }
      }
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MembersPage {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(MemberApi);
  private readonly directory = inject(DirectoryService);
  private readonly session = inject(SessionService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  protected readonly skeletonRows = [1, 2, 3];
  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  protected readonly orgId = computed(() => this.params().get('orgId') ?? '');
  protected readonly access = injectOrgAccess(this.orgId, 'MEMBER_READ');

  private readonly myRole = computed(() => this.directory.roleOf(this.orgId()));
  protected readonly canInvite = computed(() => can(this.myRole(), 'MEMBER_MANAGE_BASIC'));
  protected readonly orgName = computed(
    () => this.directory.organizations().items.find((org) => org.id === this.orgId())?.name ?? '',
  );
  protected readonly inviteLink = computed(() => ['/orgs', this.orgId(), 'members', 'invite']);
  private readonly myId = computed(() => this.session.user()?.id ?? null);

  protected readonly members = signal<readonly Member[] | null>(null);
  protected readonly invitations = signal<readonly Invitation[] | null>(null);
  protected readonly loadProblem = signal<Problem | null>(null);
  private generation = 0;

  protected readonly rows = computed<readonly MemberRow[]>(() =>
    (this.members() ?? []).map((member) => {
      const self = member.userId === this.myId();
      const role = isRole(member.role) ? member.role : null;
      const mine = this.myRole();
      return {
        member,
        self,
        name: member.displayName ?? '',
        canChangeRole:
          role !== null &&
          (self ? rolesToChangeOwn(mine).length > 0 : rolesToChangeOther(mine, role).length > 0),
        canRemove: !self && role !== null && canRemoveOther(mine, role),
      };
    }),
  );

  protected readonly dialog = signal<Dialog | null>(null);
  protected readonly busy = signal(false);
  protected readonly dialogProblem = signal<Problem | null>(null);
  protected readonly dialogStale = computed(() => {
    const problem = this.dialogProblem();
    return problem !== null && isStaleWrite(problem);
  });
  protected readonly chosenRole = signal<Role | null>(null);
  protected readonly resending = signal<string | null>(null);
  protected readonly resendProblem = signal<Problem | null>(null);

  constructor() {
    effect(() => {
      const orgId = this.orgId();
      const granted = this.access.state() === 'granted';
      untracked(() => {
        if (granted && orgId !== '') void this.load('initial');
      });
    });
    inject(DestroyRef).onDestroy(() => this.generation++);
  }

  private async load(mode: 'initial' | 'quiet'): Promise<void> {
    const generation = ++this.generation;
    const orgId = this.orgId();
    if (mode === 'initial') {
      this.members.set(null);
      this.invitations.set(null);
      this.loadProblem.set(null);
      this.resendProblem.set(null);
    }
    const [members, invitations] = await Promise.allSettled([
      this.api.list(orgId),
      this.canInvite() ? this.api.listInvitations(orgId) : Promise.resolve(null),
    ]);
    if (generation !== this.generation) return;
    let failure: Problem | null = null;
    if (members.status === 'fulfilled') this.members.set(members.value);
    else failure = toProblem(members.reason);
    if (invitations.status === 'fulfilled') this.invitations.set(invitations.value);
    else failure ??= toProblem(invitations.reason);
    this.loadProblem.set(failure);
  }

  protected retry(): void {
    if (this.loadProblem() === null) {
      this.access.retry();
    } else {
      void this.load('initial');
    }
  }

  protected roleLabel(role: string | undefined): string {
    return labelOf(role);
  }

  protected date(instant: string | undefined): string {
    return instant ? formatDate(instant) : '';
  }

  protected inviter(invitation: Invitation): string {
    const found = (this.members() ?? []).find((member) => member.userId === invitation.invitedBy);
    return found?.displayName ? found.displayName : 'A former member';
  }

  protected canManage(invitation: Invitation): boolean {
    return isRole(invitation.role) && canManageInvitation(this.myRole(), invitation.role);
  }

  protected retryText(problem: Problem): string | undefined {
    return retryMessage(problem);
  }

  /** The roles the dialog offers: below the own one for oneself, by the table of permissions for another. */
  protected rolesFor(dialog: { member: Member; self: boolean }): readonly Role[] {
    const role = isRole(dialog.member.role) ? dialog.member.role : null;
    if (dialog.self) return rolesToChangeOwn(this.myRole());
    return role === null ? [] : rolesToChangeOther(this.myRole(), role);
  }

  protected openRole(row: MemberRow): void {
    this.chosenRole.set(null);
    this.dialog.set({ kind: 'role', member: row.member, self: row.self });
  }

  protected closeDialog(): void {
    this.dialog.set(null);
    this.dialogProblem.set(null);
    this.busy.set(false);
  }

  protected async reloadAfterStale(): Promise<void> {
    this.closeDialog();
    await this.load('quiet');
  }

  protected async changeRole(member: Member, self: boolean): Promise<void> {
    const role = this.chosenRole();
    if (this.busy() || role === null || !member.userId) return;
    this.busy.set(true);
    this.dialogProblem.set(null);
    try {
      await this.api.changeRole(this.orgId(), member.userId, role, member.version);
    } catch (error) {
      this.dialogProblem.set(toProblem(error));
      this.busy.set(false);
      return;
    }
    this.closeDialog();
    this.toast.show('Role changed');
    // The role of the user decides the tabs and the actions of the shell: reload it before the list.
    if (self) await this.directory.loadOrganizations(true, true);
    await this.load('quiet');
  }

  protected async remove(member: Member): Promise<void> {
    if (this.busy() || !member.userId) return;
    this.busy.set(true);
    this.dialogProblem.set(null);
    try {
      await this.api.remove(this.orgId(), member.userId);
    } catch (error) {
      this.dialogProblem.set(toProblem(error));
      this.busy.set(false);
      return;
    }
    this.closeDialog();
    this.toast.show('Member removed');
    await this.load('quiet');
  }

  protected async leave(member: Member): Promise<void> {
    if (this.busy() || !member.userId) return;
    const orgId = this.orgId();
    const name = this.orgName();
    this.busy.set(true);
    this.dialogProblem.set(null);
    try {
      await this.api.remove(orgId, member.userId);
    } catch (error) {
      this.dialogProblem.set(toProblem(error));
      this.busy.set(false);
      return;
    }
    this.toast.show(`You left ${name}`);
    // Leave first, then forget it: the start page must not pick the organization that was just left.
    await this.router.navigateByUrl('/');
    this.directory.removeOrganization(orgId);
    void this.directory.loadOrganizations(true, true);
  }

  protected async revoke(invitation: Invitation): Promise<void> {
    if (this.busy() || !invitation.id) return;
    this.busy.set(true);
    this.dialogProblem.set(null);
    try {
      await this.api.revoke(invitation.id);
    } catch (error) {
      this.dialogProblem.set(toProblem(error));
      this.busy.set(false);
      return;
    }
    this.closeDialog();
    this.toast.show('Invitation revoked');
    await this.load('quiet');
  }

  protected async resend(invitation: Invitation): Promise<void> {
    if (this.resending() !== null || !invitation.id) return;
    this.resending.set(invitation.id);
    this.resendProblem.set(null);
    try {
      await this.api.resend(invitation.id);
      this.toast.show('Invitation sent again');
      await this.load('quiet');
    } catch (error) {
      this.resendProblem.set(toProblem(error));
    } finally {
      this.resending.set(null);
    }
  }
}
