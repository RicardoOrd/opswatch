import { APIRequestContext, expect, request } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { APP_URL } from './env';
import { VERIFY_SUBJECT, countEmails, tokenOf, waitForEmail } from './mailpit';

/**
 * Setup through the API of the application, straight to its http port whatever the project of the test is: a test
 * that only needs an account does not go through the browser to get it. The tests of the account pages themselves do.
 */
export interface Account {
  displayName: string;
  email: string;
  password: string;
}

/** A new account with a unique email (the base is shared) and a password that is not in the common-passwords list. */
export function newAccount(label = 'user'): Account {
  const id = randomUUID();
  return {
    displayName: `E2E ${label}`,
    email: `e2e-${label}-${id.slice(0, 8)}@e2e.test`.toLowerCase(),
    password: `e2e-${id}`,
  };
}

export function newApi(): Promise<APIRequestContext> {
  return request.newContext({ baseURL: APP_URL });
}

export async function register(api: APIRequestContext, account: Account): Promise<void> {
  const response = await api.post('/api/v1/auth/register', {
    data: { displayName: account.displayName, email: account.email, password: account.password },
  });
  expect(response.status(), 'register').toBe(202);
}

/** Reads the verification email in Mailpit and consumes its token. */
export async function verify(api: APIRequestContext, account: Account): Promise<void> {
  const token = tokenOf(await waitForEmail(account.email, VERIFY_SUBJECT));
  const response = await api.post('/api/v1/auth/verify-email', { data: { token } });
  expect(response.status(), 'verify-email').toBe(204);
}

export async function login(api: APIRequestContext, account: Account): Promise<string> {
  const response = await api.post('/api/v1/auth/login', {
    data: { email: account.email, password: account.password },
  });
  expect(response.status(), 'login').toBe(200);
  return ((await response.json()) as { accessToken: string }).accessToken;
}

/** Registered and verified, ready to sign in. */
export async function createVerifiedAccount(api: APIRequestContext, label = 'user'): Promise<Account> {
  const account = newAccount(label);
  await register(api, account);
  await verify(api, account);
  return account;
}

/** Registered and not verified. Returns how many verification emails it has, for a resend to be told apart. */
export async function createUnverifiedAccount(api: APIRequestContext, label = 'user'): Promise<Account> {
  const account = newAccount(label);
  await register(api, account);
  await waitForEmail(account.email, VERIFY_SUBJECT);
  return account;
}

export { countEmails };

interface Created {
  id: string;
  name: string;
}

export async function createOrganization(
  api: APIRequestContext,
  accessToken: string,
  name: string,
): Promise<Created> {
  const response = await api.post('/api/v1/organizations', {
    data: { name },
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  expect(response.status(), 'create organization').toBe(201);
  return (await response.json()) as Created;
}

export async function createProject(
  api: APIRequestContext,
  accessToken: string,
  organizationId: string,
  name: string,
): Promise<Created> {
  const response = await api.post(`/api/v1/organizations/${organizationId}/projects`, {
    data: { name },
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  expect(response.status(), 'create project').toBe(201);
  return (await response.json()) as Created;
}

/** A verified account with one organization and one project: what most shell tests start from. */
export async function createWorkspace(
  api: APIRequestContext,
  options: { label?: string; organizationName?: string; projectName?: string } = {},
): Promise<{ account: Account; organization: Created; project: Created }> {
  const account = await createVerifiedAccount(api, options.label);
  const accessToken = await login(api, account);
  const organization = await createOrganization(api, accessToken, options.organizationName ?? 'Acme Corp');
  const project = await createProject(api, accessToken, organization.id, options.projectName ?? 'Website');
  return { account, organization, project };
}
