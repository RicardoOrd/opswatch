import { expect } from '@playwright/test';
import { MAILPIT_URL } from './env';

export const VERIFY_SUBJECT = 'Verify your OpsWatch email address';
export const RESET_SUBJECT = 'Reset your OpsWatch password';
export const INVITATION_SUBJECT = 'You have been invited to an OpsWatch organization';

/** The email that asks a recipient of an email channel to confirm the address (OW-046). */
export const RECIPIENT_CONFIRM_SUBJECT = 'Confirm that you want to receive OpsWatch notices';

/** The subject of the email of `Send test` of a channel. */
export function testNoticeSubject(channelName: string): string {
  return `[OpsWatch] Test notification: ${channelName}`;
}

interface MailpitSummary {
  ID: string;
  Subject: string;
}

async function messagesTo(address: string, subject: string): Promise<MailpitSummary[]> {
  // The search is on the recipient only; the subject is compared here, exactly. Mailpit lists the newest first
  const query = new URLSearchParams({ query: `to:${address}` });
  const response = await fetch(`${MAILPIT_URL}/api/v1/search?${query}`);
  if (!response.ok) {
    throw new Error(`Mailpit answered ${response.status} to the search for ${address}`);
  }
  const body = (await response.json()) as { messages?: MailpitSummary[] };
  return (body.messages ?? []).filter((message) => message.Subject === subject);
}

/** How many emails with this subject the recipient already has, to wait for a new one after a resend. */
export async function countEmails(address: string, subject: string): Promise<number> {
  return (await messagesTo(address, subject)).length;
}

/**
 * The body of the newest email to `address` with exactly this subject, once there are more than `alreadySeen` of them.
 * The base is shared and the addresses are unique per test, so nothing else lands in the same mailbox.
 */
export async function waitForEmail(
  address: string,
  subject: string,
  options: { alreadySeen?: number; timeout?: number } = {},
): Promise<string> {
  const { alreadySeen = 0, timeout = 30_000 } = options;
  let id = '';
  await expect
    .poll(
      async () => {
        const messages = await messagesTo(address, subject);
        id = messages.length > alreadySeen ? messages[0].ID : '';
        return id;
      },
      { message: `email "${subject}" to ${address}`, timeout },
    )
    .not.toBe('');
  const response = await fetch(`${MAILPIT_URL}/api/v1/message/${id}`);
  const message = (await response.json()) as { Text: string };
  return message.Text;
}

/** The token of the link of an account email: it travels in the fragment, `<base-url>/verify-email#token=…`. */
export function tokenOf(emailText: string): string {
  const match = /#token=([^\s"'<>&)]+)/.exec(emailText);
  if (!match) {
    throw new Error(`No #token= link in the email:\n${emailText}`);
  }
  return match[1];
}

/**
 * The confirmation token (`oct_…`) of the email of a recipient. That email carries the unsubscribe token (`ous_…`)
 * too, and its link may come first: the prefix tells them apart.
 */
export function confirmTokenOf(emailText: string): string {
  const match = /#token=(oct_[^\s"'<>&)]+)/.exec(emailText);
  if (!match) {
    throw new Error(`No #token=oct_… link in the email:\n${emailText}`);
  }
  return match[1];
}

/** The unsubscribe token (`ous_…`) of the footer of an email to a recipient. */
export function unsubscribeTokenOf(emailText: string): string {
  const match = /#token=(ous_[^\s"'<>&)]+)/.exec(emailText);
  if (!match) {
    throw new Error(`No #token=ous_… link in the email:\n${emailText}`);
  }
  return match[1];
}
