import { Routes } from '@angular/router';
import { authGuard, guestGuard } from './core/session/auth.guard';

const section = (heading: string) => ({
  loadComponent: () => import('./shell/section-page').then((m) => m.SectionPage),
  title: heading,
  data: { heading },
});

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
        path: 'orgs/:orgId',
        pathMatch: 'full',
        loadComponent: () => import('./shell/workspace-entry').then((m) => m.WorkspaceEntry),
        title: 'OpsWatch',
      },
      { path: 'orgs/:orgId/projects/:projectId/monitors', ...section('Monitors') },
      { path: 'orgs/:orgId/incidents', ...section('Incidents') },
      { path: 'orgs/:orgId/channels', ...section('Notification channels') },
      { path: 'orgs/:orgId/members', ...section('Members') },
      { path: 'orgs/:orgId/audit-log', ...section('Audit log') },
      { path: 'account', ...section('Account') },
      {
        path: '**',
        loadComponent: () => import('./shell/page-not-found').then((m) => m.PageNotFound),
        title: 'Page not found',
      },
    ],
  },
];
