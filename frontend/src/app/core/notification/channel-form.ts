import { Problem, fieldMessage } from '../problem/problem';
import type { Channel, CreateChannelBody, UpdateChannelBody } from './channel-api';

/**
 * The values of the channel form (alta and edit share it) and the pure rules around it: the checks
 * the client repeats from the API (the API has the last word), the body of the requests and the
 * translation of the API's errors to the fields of the form.
 */

export type ChannelType = 'EMAIL' | 'WEBHOOK';

export type ChannelFormValue = {
  readonly name: string;
  readonly type: ChannelType;
  /** The project the channel is limited to; an empty text means every project. */
  readonly projectId: string;
  /** The addresses of an email channel, one per row. */
  readonly recipients: readonly string[];
  /** The address of a webhook. */
  readonly url: string;
};

/** What of a channel that exists is being replaced; the API never gives back the whole value. */
export type Replacing = { readonly recipients: boolean; readonly url: boolean };

export const LIMITS = { nameMax: 100, recipientsMax: 10, recipientMax: 254 } as const;

export const EMPTY_CHANNEL_FORM: ChannelFormValue = {
  name: '',
  type: 'EMAIL',
  projectId: '',
  recipients: [''],
  url: '',
};

/** The form of a channel that exists: its name and project. The masked values are not copied. */
export function formFromChannel(channel: Channel): ChannelFormValue {
  return {
    name: channel.name ?? '',
    type: channel.type === 'WEBHOOK' ? 'WEBHOOK' : 'EMAIL',
    projectId: channel.projectId ?? '',
    recipients: [''],
    url: '',
  };
}

const ADDRESS = /^[^\s@]+@[^\s@]+$/;

/**
 * The problems of the form, by field: `name`, `recipients` (the list as a whole), `recipients[0]`
 * (a row) and `url`. In `edit`, the recipients and the URL are only checked when the user chose to
 * replace them.
 */
export function validateChannelForm(
  value: ChannelFormValue,
  mode: 'create' | 'edit',
  replacing: Replacing = { recipients: true, url: true },
): Record<string, string> {
  const errors: Record<string, string> = {};
  const name = value.name.trim();
  if (name.length === 0) {
    errors['name'] = 'Enter a name.';
  } else if ([...name].length > LIMITS.nameMax) {
    errors['name'] = `Use at most ${LIMITS.nameMax} characters.`;
  }

  if (value.type === 'EMAIL') {
    if (mode === 'create' || replacing.recipients) {
      Object.assign(errors, validateRecipients(value.recipients));
    }
  } else if (mode === 'create' || replacing.url) {
    const url = value.url.trim();
    if (url.length === 0) {
      errors['url'] = 'Enter an address.';
    } else if (!/^https:\/\//i.test(url)) {
      errors['url'] = 'Use an address that starts with https://.';
    }
  }
  return errors;
}

function validateRecipients(rows: readonly string[]): Record<string, string> {
  const errors: Record<string, string> = {};
  if (rows.length < 1) {
    errors['recipients'] = 'Add at least one recipient.';
    return errors;
  }
  if (rows.length > LIMITS.recipientsMax) {
    errors['recipients'] = `Use at most ${LIMITS.recipientsMax} recipients.`;
  }
  const seen = new Set<string>();
  rows.forEach((row, index) => {
    const address = row.trim();
    const key = `recipients[${index}]`;
    if (address.length === 0) {
      errors[key] = 'Enter an email address.';
    } else if (address.length > LIMITS.recipientMax || !ADDRESS.test(address)) {
      errors[key] = 'Enter a valid email address.';
    } else if (seen.has(address.toLowerCase())) {
      errors[key] = 'This address is already in the list.';
    } else {
      seen.add(address.toLowerCase());
    }
  });
  return errors;
}

/** The body of `POST`. Call it with a form that passed `validateChannelForm`. */
export function buildCreateChannelBody(value: ChannelFormValue): CreateChannelBody {
  const body: CreateChannelBody = { name: value.name.trim(), type: value.type };
  if (value.projectId !== '') body.projectId = value.projectId;
  if (value.type === 'EMAIL') {
    body.email = { recipients: value.recipients.map((row) => row.trim()) };
  } else {
    body.webhook = { url: value.url.trim() };
  }
  return body;
}

/**
 * The body of `PATCH`: only what changed from `initial`. The recipients and the URL go only when
 * the user chose to replace them (the API never returns them whole). A project changed back to
 * «All projects» goes as `null`. An empty object means there is nothing to send.
 */
export function buildPatchChannelBody(
  initial: ChannelFormValue,
  current: ChannelFormValue,
  replacing: Replacing,
): UpdateChannelBody {
  const body: UpdateChannelBody = {};
  const name = current.name.trim();
  if (name !== initial.name) body.name = name;
  if (current.projectId !== initial.projectId) {
    body.projectId = current.projectId === '' ? null : current.projectId;
  }
  if (current.type === 'EMAIL' && replacing.recipients) {
    body.email = { recipients: current.recipients.map((row) => row.trim()) };
  }
  if (current.type === 'WEBHOOK' && replacing.url) {
    body.webhook = { url: current.url.trim() };
  }
  return body;
}

export function isEmptyChannelPatch(body: UpdateChannelBody): boolean {
  return Object.keys(body).length === 0;
}

/**
 * The errors of the API by field of the form. A `422 target-not-allowed` marks the address with the
 * `detail` of the response, whatever field the API names.
 */
export function channelFieldErrors(problem: Problem): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const error of problem.errors) {
    const field = error.field
      .replace(/^email\.recipients/, 'recipients')
      .replace(/^webhook\.url$/, 'url');
    errors[field] ??= recipientsMessage(error.field, error.code) ?? fieldMessage(error);
  }
  if (problem.code === 'target-not-allowed') {
    errors['url'] ??= problem.detail ?? 'That address is not allowed.';
  }
  return errors;
}

/** The generic messages of `duplicate` and `too-many` talk about headers; for recipients they say so. */
function recipientsMessage(field: string, code: string | undefined): string | undefined {
  if (!field.startsWith('email.recipients')) return undefined;
  if (code === 'duplicate') return 'An address appears more than once.';
  if (code === 'too-many') return `Use at most ${LIMITS.recipientsMax} recipients.`;
  return undefined;
}

/** `3 recipients, 1 confirmed`: what the list says an email channel sends to. */
export function recipientsSummary(channel: Channel): string {
  const recipients = channel.email?.recipients ?? [];
  const confirmed = recipients.filter((recipient) => recipient.confirmed).length;
  return `${recipients.length} ${recipients.length === 1 ? 'recipient' : 'recipients'}, ${confirmed} confirmed`;
}

/** The state of one recipient: unsubscribed wins, then confirmed, else it still has to confirm. */
export function recipientStatus(recipient: {
  readonly confirmed?: boolean;
  readonly optedOut?: boolean;
}): 'Unsubscribed' | 'Confirmed' | 'Pending' {
  if (recipient.optedOut) return 'Unsubscribed';
  return recipient.confirmed ? 'Confirmed' : 'Pending';
}

/** The shape and color of a recipient's state: the up circle, the pending dashed circle, the paused bars. */
export function recipientKind(status: 'Unsubscribed' | 'Confirmed' | 'Pending'): 'up' | 'pending' | 'paused' {
  return status === 'Confirmed' ? 'up' : status === 'Pending' ? 'pending' : 'paused';
}

/** Whether a channel of email has an address that still has to confirm (to offer «Resend confirmations»). */
export function hasPendingRecipients(channel: Channel): boolean {
  return (channel.email?.recipients ?? []).some((recipient) => recipientStatus(recipient) === 'Pending');
}

/** How long the deliveries wait to reload: 5 s while one is on its way, 30 s otherwise. */
export function deliveryRefreshMs(deliveries: readonly { readonly status?: string }[]): number {
  return deliveries.some((delivery) => delivery.status === 'PENDING') ? 5000 : 30_000;
}

/** `Incident opened`, `Incident resolved` or `Test`. */
export function eventLabel(type: string | undefined): string {
  switch (type) {
    case 'INCIDENT_OPENED':
      return 'Incident opened';
    case 'INCIDENT_RESOLVED':
      return 'Incident resolved';
    case 'TEST':
      return 'Test';
    default:
      return type ?? '';
  }
}
