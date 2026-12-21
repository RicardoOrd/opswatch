import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map } from 'rxjs';
import { DirectoryService } from '../core/directory/directory.service';
import { can } from '../core/permissions/permissions';
import { SessionService } from '../core/session/session.service';
import { Icon } from '../shared/icons/icon';
import { ThemeChoice, ThemeService } from '../shared/theme/theme.service';
import { Menu } from '../shared/ui/menu';
import { ToastHost } from '../shared/ui/toast-host';
import { selectionOf } from './route-selection';
import { ShellNotFound } from './shell-not-found';

/** The pages of an organization that exist for every organization: switching keeps the page. */
const ORG_SECTIONS: readonly string[] = ['incidents', 'channels', 'members', 'audit-log'];

type NavItem = {
  readonly label: string;
  readonly link: readonly string[];
};

/**
 * The frame of every page with a session: skip link, header (brand, organization, project and
 * user menu), main navigation and the content. The active organization and project come from the
 * URL; the lists for the selectors come from `DirectoryService`.
 */
@Component({
  selector: 'ow-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Menu, Icon, ShellNotFound, ToastHost],
  templateUrl: './shell.html',
  styleUrl: './shell.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Shell implements OnDestroy {
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly session = inject(SessionService);
  protected readonly directory = inject(DirectoryService);
  protected readonly theme = inject(ThemeService);

  protected readonly navOpen = signal(false);

  protected readonly themeOptions: readonly { value: ThemeChoice; label: string }[] = [
    { value: 'system', label: 'System' },
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
  ];

  private readonly selection = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => selectionOf(this.router.routerState.snapshot.root)),
    ),
    { initialValue: selectionOf(this.router.routerState.snapshot.root) },
  );

  protected readonly user = this.session.user;
  protected readonly displayName = computed(
    () => this.user()?.displayName || this.user()?.email || 'Account',
  );
  protected readonly initials = computed(() => initialsOf(this.displayName()));

  protected readonly orgs = computed(() => this.directory.organizations());
  /** The organization of the URL, or the first one while the page has none (`/` and `/account`). */
  protected readonly activeOrgId = computed(
    () => this.selection().orgId ?? this.orgs().items[0]?.id ?? null,
  );
  protected readonly activeOrg = computed(() =>
    this.orgs().items.find((org) => org.id === this.activeOrgId()),
  );
  protected readonly canWriteProjects = computed(() =>
    can(this.activeOrg()?.myRole, 'PROJECT_WRITE'),
  );
  protected readonly orgMissing = computed(
    () => this.orgs().status === 'ready' && this.selection().orgId !== null && !this.activeOrg(),
  );

  protected readonly projects = computed(() => this.directory.projectsOf(this.activeOrgId()));
  /** The project selector only exists on project pages. */
  protected readonly projectId = computed(() => this.selection().projectId);
  protected readonly activeProject = computed(() =>
    this.projects().items.find((project) => project.id === this.projectId()),
  );
  protected readonly projectMissing = computed(
    () =>
      !this.orgMissing() &&
      this.projectId() !== null &&
      this.projects().status === 'ready' &&
      !this.activeProject(),
  );

  protected readonly nav = computed<readonly NavItem[]>(() => {
    const orgId = this.activeOrgId();
    if (orgId === null) {
      return [];
    }
    const projectId = this.projectId() ?? this.projects().items[0]?.id;
    // The channels are for members and up: a viewer does not get the tab (the page says why if it is opened).
    const channels: readonly NavItem[] = can(this.activeOrg()?.myRole, 'CHANNEL_READ')
      ? [{ label: 'Notification channels', link: ['/orgs', orgId, 'channels'] }]
      : [];
    // The audit log is for owners and admins, like the channels above: no tab for the others.
    const audit: readonly NavItem[] = can(this.activeOrg()?.myRole, 'AUDIT_READ')
      ? [{ label: 'Audit log', link: ['/orgs', orgId, 'audit-log'] }]
      : [];
    return [
      {
        label: 'Monitors',
        link: projectId ? ['/orgs', orgId, 'projects', projectId, 'monitors'] : ['/orgs', orgId],
      },
      { label: 'Incidents', link: ['/orgs', orgId, 'incidents'] },
      ...channels,
      { label: 'Members', link: ['/orgs', orgId, 'members'] },
      ...audit,
    ];
  });

  constructor() {
    void this.directory.loadOrganizations();
    // The projects of the active organization, once the list of organizations says it exists.
    effect(() => {
      const org = this.activeOrg();
      if (org) {
        untracked(() => void this.directory.loadProjects(org.id));
      }
    });
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.navOpen.set(false));
  }

  ngOnDestroy(): void {
    this.directory.reset();
  }

  protected pickOrg(orgId: string): void {
    if (orgId === this.selection().orgId) {
      return;
    }
    const section = this.selection().section;
    const stays = section !== null && ORG_SECTIONS.includes(section);
    void this.router.navigate(stays ? ['/orgs', orgId, section] : ['/orgs', orgId]);
  }

  protected pickProject(projectId: string): void {
    const orgId = this.activeOrgId();
    if (orgId !== null && projectId !== this.projectId()) {
      void this.router.navigate(['/orgs', orgId, 'projects', projectId, 'monitors']);
    }
  }

  protected skipToContent(event: Event): void {
    event.preventDefault();
    this.document.getElementById('content')?.focus();
  }

  protected selectTheme(choice: ThemeChoice): void {
    this.theme.set(choice);
  }

  protected signOut(): void {
    void this.session.logout();
  }
}

function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : [words[0] ?? '?'];
  return letters
    .map((word) => Array.from(word ?? '')[0] ?? '')
    .join('')
    .toUpperCase();
}
