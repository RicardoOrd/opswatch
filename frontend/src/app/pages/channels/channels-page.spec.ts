import { describe, expect, it } from 'vitest';
import { AppHarness, Role, page, startApp } from '../../testing/app-harness';
import { heading, link, text } from '../../testing/dom';
import { emailChannel, webhookChannel } from '../../testing/fixtures';

const LIST = '/api/v1/organizations/o1/notification-channels?size=100';

async function openList(role: Role): Promise<AppHarness> {
  const app = await startApp();
  const navigation = app.harness.navigateByUrl('/orgs/o1/channels');
  await app.answerDirectory(role);
  await navigation;
  return app;
}

describe('ChannelsPage', () => {
  it('lists the channels with what each sends to, its project and its state', async () => {
    const app = await openList('OWNER');
    await app.settle();
    expect(app.root.querySelector('[aria-busy="true"] .skeleton')).not.toBeNull();

    await app.answer(
      LIST,
      page([emailChannel(), webhookChannel({ enabled: false }), emailChannel({ id: 'c3', name: 'One', email: { recipients: [{ address: 'a***@example.com', confirmed: true }] } })]),
    );
    await app.settle();

    expect(heading(app.root)).toBe('Notification channels');
    const table = app.root.querySelector('table[aria-label="Notification channels"]') as HTMLElement;
    expect(Array.from(table.querySelectorAll('thead th')).map((th) => text(th))).toEqual([
      'Name',
      'Type',
      'Sends to',
      'Project',
      'Status',
    ]);
    const rows = Array.from(table.querySelectorAll('tbody tr')).map((row) =>
      Array.from(row.querySelectorAll('td')).map((cell) => text(cell)),
    );
    expect(rows[0]).toEqual(['On call', 'Email', '3 recipients, 1 confirmed', 'All projects', 'Enabled']);
    expect(rows[1]).toEqual([
      'Slack bridge',
      'Webhook',
      'https://hooks.example.com/…',
      'Donations platform',
      'Disabled',
    ]);
    expect(rows[2]?.[2]).toBe('1 recipient, 1 confirmed');
    expect(link(table, 'On call')?.getAttribute('href')).toBe('/orgs/o1/channels/c1');
    expect(link(app.root, 'New channel')?.getAttribute('href')).toBe('/orgs/o1/channels/new');
  });

  it('keeps New channel from a member, who can read the list but not write', async () => {
    const app = await openList('MEMBER');
    await app.answer(LIST, page([emailChannel()]));
    await app.settle();

    expect(app.root.querySelector('table[aria-label="Notification channels"]')).not.toBeNull();
    expect(link(app.root, 'New channel')).toBeNull();
  });

  it('says there are no channels, and offers New channel to whoever may create one', async () => {
    const owner = await openList('ADMIN');
    await owner.answer(LIST, page([]));
    await owner.settle();

    expect(text(owner.root.querySelector('h2'))).toBe('No notification channels yet');
    expect(link(owner.root, 'New channel')).not.toBeNull();
  });

  it('tells a viewer there is no access and never calls the channels API', async () => {
    const app = await openList('VIEWER');
    await app.settle();

    expect(text(app.root.querySelector('main'))).toContain("You don't have access to notification channels.");
    app.http.expectNone((request) => request.url.includes('notification-channels'));
    expect(link(app.root, 'New channel')).toBeNull();
  });
});
