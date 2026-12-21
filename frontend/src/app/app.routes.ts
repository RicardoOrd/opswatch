import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/session/auth.guard';

export const routes: Routes = [
  // Public: account pages. The two with a token read it from the fragment of the address.
  {
    path: 'login',
    canActivate: [guestGuard],
    loadComponent: () => import('./pages/account/login-page').then((m) => m.LoginPage),
    title: 'Sign in',
  },
  {
    path: 'register',
    canActivate: [guestGuard],
    loadComponent: () => import('./pages/account/register-page').then((m) => m.RegisterPage),
    title: 'Create your account',
  },
  {
    path: 'forgot-password',
    canActivate: [guestGuard],
    loadComponent: () =>
      import('./pages/account/forgot-password-page').then((m) => m.ForgotPasswordPage),
    title: 'Reset your password',
  },
  {
    path: 'reset-password',
    loadComponent: () =>
      import('./pages/account/reset-password-page').then((m) => m.ResetPasswordPage),
    title: 'Choose a new password',
  },
  {
    path: 'verify-email',
    loadComponent: () => import('./pages/account/verify-email-page').then((m) => m.VerifyEmailPage),
    title: 'Verify your email',
  },

  // Public: the two links of the emails that go to the recipients of a channel. They open with or
  // without a session, and read their token from the fragment of the address.
  {
    path: 'notification-recipients/confirm',
    loadComponent: () =>
      import('./pages/recipients/confirm-recipient-page').then((m) => m.ConfirmRecipientPage),
    title: 'Confirm your email address',
  },
  {
    path: 'notification-recipients/unsubscribe',
    loadComponent: () =>
      import('./pages/recipients/unsubscribe-page').then((m) => m.UnsubscribePage),
    title: 'Unsubscribe from notices',
  },

  // Public: the link of the invitation email. It opens with or without a session (a person who has
  // none signs in or registers first and comes back), and reads its token from the fragment.
  {
    path: 'invitations/accept',
    loadComponent: () =>
      import('./pages/members/accept-invitation-page').then((m) => m.AcceptInvitationPage),
    title: 'Accept your invitation',
  },

  // With a session: everything inside the shell.
  {
    path: '',
    canActivate: [authGuard],
    loadComponent: () => import('./shell/shell').then((m) => m.Shell),
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () => import('./shell/workspace-entry').then((m) => m.WorkspaceEntry),
        title: 'OpsWatch',
      },
      {
        path: 'orgs',
        pathMatch: 'full',
        loadComponent: () => import('./pages/orgs/orgs-page').then((m) => m.OrgsPage),
        title: 'Organizations',
      },
      // `orgs/new` goes before `orgs/:orgId`, or `new` would be read as an organization.
      {
        path: 'orgs/new',
        loadComponent: () => import('./pages/orgs/org-new-page').then((m) => m.OrgNewPage),
        title: 'New organization',
      },
      {
        path: 'orgs/:orgId',
        pathMatch: 'full',
        loadComponent: () => import('./shell/workspace-entry').then((m) => m.WorkspaceEntry),
        title: 'OpsWatch',
      },
      {
        path: 'orgs/:orgId/settings',
        loadComponent: () =>
          import('./pages/orgs/org-settings-page').then((m) => m.OrgSettingsPage),
        title: 'Organization settings',
      },
      {
        path: 'orgs/:orgId/projects',
        pathMatch: 'full',
        loadComponent: () => import('./pages/projects/projects-page').then((m) => m.ProjectsPage),
        title: 'Projects',
      },
      {
        path: 'orgs/:orgId/projects/new',
        loadComponent: () =>
          import('./pages/projects/project-new-page').then((m) => m.ProjectNewPage),
        title: 'New project',
      },
      {
        path: 'orgs/:orgId/projects/:projectId/settings',
        loadComponent: () =>
          import('./pages/projects/project-settings-page').then((m) => m.ProjectSettingsPage),
        title: 'Project settings',
      },
      {
        path: 'orgs/:orgId/projects/:projectId',
        pathMatch: 'full',
        redirectTo: '/orgs/:orgId/projects/:projectId/monitors',
      },
      {
        path: 'orgs/:orgId/projects/:projectId/monitors',
        pathMatch: 'full',
        loadComponent: () => import('./pages/monitors/monitors-page').then((m) => m.MonitorsPage),
        title: 'Monitors',
      },
      {
        path: 'orgs/:orgId/projects/:projectId/monitors/new',
        loadComponent: () =>
          import('./pages/monitors/monitor-form-page').then((m) => m.MonitorFormPage),
        data: { mode: 'create' },
        title: 'New monitor',
      },
      {
        path: 'orgs/:orgId/projects/:projectId/monitors/:monitorId',
        pathMatch: 'full',
        loadComponent: () =>
          import('./pages/monitors/monitor-detail-page').then((m) => m.MonitorDetailPage),
        title: 'Monitor',
      },
      {
        path: 'orgs/:orgId/projects/:projectId/monitors/:monitorId/edit',
        loadComponent: () =>
          import('./pages/monitors/monitor-form-page').then((m) => m.MonitorFormPage),
        data: { mode: 'edit' },
        title: 'Edit monitor',
      },
      {
        path: 'orgs/:orgId/incidents',
        pathMatch: 'full',
        loadComponent: () =>
          import('./pages/incidents/incidents-page').then((m) => m.IncidentsPage),
        title: 'Incidents',
      },
      {
        path: 'orgs/:orgId/incidents/:incidentId',
        pathMatch: 'full',
        loadComponent: () =>
          import('./pages/incidents/incident-detail-page').then((m) => m.IncidentDetailPage),
        title: 'Incident',
      },
      {
        path: 'orgs/:orgId/channels',
        pathMatch: 'full',
        loadComponent: () => import('./pages/channels/channels-page').then((m) => m.ChannelsPage),
        title: 'Notification channels',
      },
      // `channels/new` goes before `channels/:channelId`, or `new` would be read as a channel.
      {
        path: 'orgs/:orgId/channels/new',
        loadComponent: () =>
          import('./pages/channels/channel-form-page').then((m) => m.ChannelFormPage),
        data: { mode: 'create' },
        title: 'New channel',
      },
      {
        path: 'orgs/:orgId/channels/:channelId',
        pathMatch: 'full',
        loadComponent: () =>
          import('./pages/channels/channel-detail-page').then((m) => m.ChannelDetailPage),
        title: 'Notification channel',
      },
      {
        path: 'orgs/:orgId/channels/:channelId/edit',
        loadComponent: () =>
          import('./pages/channels/channel-form-page').then((m) => m.ChannelFormPage),
        data: { mode: 'edit' },
        title: 'Edit channel',
      },
      {
        path: 'orgs/:orgId/members',
        pathMatch: 'full',
        loadComponent: () => import('./pages/members/members-page').then((m) => m.MembersPage),
        title: 'Members',
      },
      // `members/invite` goes before any route with a parameter under `members`.
      {
        path: 'orgs/:orgId/members/invite',
        loadComponent: () => import('./pages/members/invite-page').then((m) => m.InvitePage),
        title: 'Invite someone',
      },
      {
        path: 'orgs/:orgId/audit-log',
        loadComponent: () => import('./pages/audit/audit-log-page').then((m) => m.AuditLogPage),
        title: 'Audit log',
      },
      {
        path: 'account',
        loadComponent: () => import('./pages/account/account-page').then((m) => m.AccountPage),
        title: 'Account',
      },
      {
        path: '**',
        loadComponent: () => import('./shell/page-not-found').then((m) => m.PageNotFound),
        title: 'Page not found',
      },
    ],
  },
];
