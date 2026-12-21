import { HttpErrorResponse } from '@angular/common/http';
import { describe, expect, it } from 'vitest';
import { toProblem } from '../problem/problem';
import type { Channel } from './channel-api';
import {
  ChannelFormValue,
  EMPTY_CHANNEL_FORM,
  buildCreateChannelBody,
  buildPatchChannelBody,
  channelFieldErrors,
  deliveryRefreshMs,
  eventLabel,
  formFromChannel,
  hasPendingRecipients,
  isEmptyChannelPatch,
  recipientKind,
  recipientStatus,
  recipientsSummary,
  validateChannelForm,
} from './channel-form';

const email = (changes: Partial<ChannelFormValue> = {}): ChannelFormValue => ({
  ...EMPTY_CHANNEL_FORM,
  name: 'On call',
  recipients: ['ana@example.com'],
  ...changes,
});
const webhook = (changes: Partial<ChannelFormValue> = {}): ChannelFormValue => ({
  ...EMPTY_CHANNEL_FORM,
  name: 'Slack bridge',
  type: 'WEBHOOK',
  url: 'https://hooks.example.com/opswatch',
  ...changes,
});

describe('validateChannelForm', () => {
  it('accepts a complete email channel and a complete webhook', () => {
    expect(validateChannelForm(email(), 'create')).toEqual({});
    expect(validateChannelForm(webhook(), 'create')).toEqual({});
  });

  it('asks for a name of 1 to 100 characters', () => {
    expect(validateChannelForm(email({ name: '  ' }), 'create')['name']).toBe('Enter a name.');
    expect(validateChannelForm(email({ name: 'x'.repeat(101) }), 'create')['name']).toMatch(/at most 100/);
    expect(validateChannelForm(email({ name: 'x'.repeat(100) }), 'create')['name']).toBeUndefined();
  });

  it('checks each recipient row: empty, malformed and repeated (ignoring case)', () => {
    const errors = validateChannelForm(
      email({ recipients: ['', 'not-an-address', 'Ana@Example.com', 'ana@example.com'] }),
      'create',
    );

    expect(errors['recipients[0]']).toBe('Enter an email address.');
    expect(errors['recipients[1]']).toBe('Enter a valid email address.');
    expect(errors['recipients[2]']).toBeUndefined();
    expect(errors['recipients[3]']).toBe('This address is already in the list.');
  });

  it('takes from 1 to 10 recipients', () => {
    const ten = Array.from({ length: 10 }, (_, i) => `u${i}@example.com`);
    expect(validateChannelForm(email({ recipients: ten }), 'create')).toEqual({});
    expect(
      validateChannelForm(email({ recipients: [...ten, 'u10@example.com'] }), 'create')['recipients'],
    ).toBe('Use at most 10 recipients.');
    expect(validateChannelForm(email({ recipients: [] }), 'create')['recipients']).toBe(
      'Add at least one recipient.',
    );
  });

  it('wants a webhook address that starts with https://', () => {
    expect(validateChannelForm(webhook({ url: '' }), 'create')['url']).toBe('Enter an address.');
    expect(validateChannelForm(webhook({ url: 'http://hooks.example.com/x' }), 'create')['url']).toBe(
      'Use an address that starts with https://.',
    );
    expect(validateChannelForm(webhook({ url: 'HTTPS://hooks.example.com/x' }), 'create')['url']).toBeUndefined();
  });

  it('on edit, checks recipients and URL only when they are being replaced', () => {
    const keep = { recipients: false, url: false };
    expect(validateChannelForm(email({ recipients: [''] }), 'edit', keep)).toEqual({});
    expect(validateChannelForm(webhook({ url: '' }), 'edit', keep)).toEqual({});

    expect(
      validateChannelForm(email({ recipients: [''] }), 'edit', { recipients: true, url: false })[
        'recipients[0]'
      ],
    ).toBe('Enter an email address.');
    expect(
      validateChannelForm(webhook({ url: '' }), 'edit', { recipients: false, url: true })['url'],
    ).toBe('Enter an address.');
  });
});

describe('the body of the requests', () => {
  it('creates an email channel with trimmed addresses and no project when it is for all of them', () => {
    expect(buildCreateChannelBody(email({ name: ' On call ', recipients: [' ana@example.com '] }))).toEqual({
      name: 'On call',
      type: 'EMAIL',
      email: { recipients: ['ana@example.com'] },
    });
  });

  it('creates a webhook limited to a project', () => {
    expect(buildCreateChannelBody(webhook({ projectId: 'p1', url: ' https://hooks.example.com/x ' }))).toEqual({
      name: 'Slack bridge',
      type: 'WEBHOOK',
      projectId: 'p1',
      webhook: { url: 'https://hooks.example.com/x' },
    });
  });

  const initial = email({ projectId: 'p1' });

  it('patches only what changed', () => {
    const keep = { recipients: false, url: false };
    expect(buildPatchChannelBody(initial, email({ projectId: 'p1' }), keep)).toEqual({});
    expect(buildPatchChannelBody(initial, email({ projectId: 'p1', name: 'Pager' }), keep)).toEqual({
      name: 'Pager',
    });
    expect(isEmptyChannelPatch(buildPatchChannelBody(initial, initial, keep))).toBe(true);
  });

  it('sends a project changed back to «All projects» as null', () => {
    expect(
      buildPatchChannelBody(initial, email({ projectId: '' }), { recipients: false, url: false }),
    ).toEqual({ projectId: null });
  });

  it('sends the recipients only after «Replace recipients», and the URL only after «Replace URL»', () => {
    const replaced = email({ projectId: 'p1', recipients: ['new@example.com'] });
    expect(buildPatchChannelBody(initial, replaced, { recipients: true, url: false })).toEqual({
      email: { recipients: ['new@example.com'] },
    });
    expect(buildPatchChannelBody(initial, replaced, { recipients: false, url: false })).toEqual({});

    const hook = webhook();
    expect(
      buildPatchChannelBody(hook, webhook({ url: 'https://hooks.example.com/other' }), {
        recipients: false,
        url: true,
      }),
    ).toEqual({ webhook: { url: 'https://hooks.example.com/other' } });
  });

  it('starts the edit form from the name and project, not from the masked values', () => {
    const channel: Channel = {
      name: 'On call',
      type: 'EMAIL',
      projectId: 'p1',
      email: { recipients: [{ address: 'a***@example.com', confirmed: true }] },
    };

    expect(formFromChannel(channel)).toEqual({
      name: 'On call',
      type: 'EMAIL',
      projectId: 'p1',
      recipients: [''],
      url: '',
    });
  });
});

describe('channelFieldErrors', () => {
  const problem = (status: number, body: object) =>
    toProblem(new HttpErrorResponse({ status, error: body }));

  it('maps the fields of the API to those of the form', () => {
    const errors = channelFieldErrors(
      problem(400, {
        code: 'validation-error',
        errors: [
          { field: 'email.recipients[1]', message: 'must be a well-formed email address' },
          { field: 'name', message: 'must not be blank' },
        ],
      }),
    );

    expect(errors).toEqual({
      'recipients[1]': 'must be a well-formed email address',
      name: 'must not be blank',
    });
  });

  it('words the duplicate and too-many errors of the recipients as such, not as headers', () => {
    const errors = channelFieldErrors(
      problem(400, {
        code: 'validation-error',
        errors: [
          { field: 'email.recipients', code: 'duplicate' },
          { field: 'webhook.url', code: 'too-many' },
        ],
      }),
    );

    expect(errors['recipients']).toBe('An address appears more than once.');
    expect(errors['url']).not.toContain('recipients');
  });

  it('marks the URL with the detail of a target-not-allowed', () => {
    const errors = channelFieldErrors(
      problem(422, { code: 'target-not-allowed', detail: 'The host resolves to a private address.' }),
    );

    expect(errors).toEqual({ url: 'The host resolves to a private address.' });
  });
});

describe('what the screens say about the recipients and the deliveries', () => {
  const channel: Channel = {
    type: 'EMAIL',
    email: {
      recipients: [
        { address: 'a***@example.com', confirmed: true },
        { address: 'b***@example.com', confirmed: false },
        { address: 'c***@example.com', confirmed: false, optedOut: true },
      ],
    },
  };

  it('summarizes the recipients and how many are confirmed', () => {
    expect(recipientsSummary(channel)).toBe('3 recipients, 1 confirmed');
    expect(recipientsSummary({ type: 'EMAIL', email: { recipients: [{ address: 'a', confirmed: true }] } })).toBe(
      '1 recipient, 1 confirmed',
    );
  });

  it('gives each recipient one state: Unsubscribed first, then Confirmed, else Pending', () => {
    expect(channel.email?.recipients?.map(recipientStatus)).toEqual([
      'Confirmed',
      'Pending',
      'Unsubscribed',
    ]);
    expect(recipientStatus({ confirmed: true, optedOut: true })).toBe('Unsubscribed');
  });

  it('gives each recipient state the shape of up, pending or paused', () => {
    expect(recipientKind('Confirmed')).toBe('up');
    expect(recipientKind('Pending')).toBe('pending');
    expect(recipientKind('Unsubscribed')).toBe('paused');
  });

  it('offers to resend only when some address is Pending (not when it unsubscribed)', () => {
    expect(hasPendingRecipients(channel)).toBe(true);
    expect(
      hasPendingRecipients({
        type: 'EMAIL',
        email: { recipients: [{ address: 'c', confirmed: false, optedOut: true }] },
      }),
    ).toBe(false);
  });

  it('reloads the deliveries every 5 s while one is pending and every 30 s otherwise', () => {
    expect(deliveryRefreshMs([{ status: 'SENT' }, { status: 'PENDING' }])).toBe(5000);
    expect(deliveryRefreshMs([{ status: 'SENT' }, { status: 'FAILED' }])).toBe(30_000);
    expect(deliveryRefreshMs([])).toBe(30_000);
  });

  it('names the events', () => {
    expect(eventLabel('INCIDENT_OPENED')).toBe('Incident opened');
    expect(eventLabel('INCIDENT_RESOLVED')).toBe('Incident resolved');
    expect(eventLabel('TEST')).toBe('Test');
  });
});
