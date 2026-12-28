import { HttpErrorResponse } from '@angular/common/http';

/** One invalid field of a `validation-error` (`errors[]` of the Problem Details body). */
export type FieldProblem = {
  readonly field: string;
  readonly code?: string;
  readonly message?: string;
};

/** The parts of an RFC 9457 body (plus the API's `code`, `requestId` and `errors`) the UI uses. */
export type Problem = {
  readonly status: number;
  readonly code: string;
  /** The `detail` of the body: for `target-not-allowed` it says which rule the address breaks. */
  readonly detail?: string;
  readonly requestId?: string;
  readonly errors: readonly FieldProblem[];
  /** Seconds the API asks to wait (`Retry-After` of a `429`), when it sent a valid number. */
  readonly retryAfterSeconds?: number;
};

/** Codes whose message is enough on its own: no request ID block, as nobody needs support for them. */
const QUIET_CODES: ReadonlySet<string> = new Set([
  'invalid-credentials',
  'email-not-verified',
  'validation-error',
  'invalid-token',
  'rate-limited',
  'unauthenticated',
  'registration-closed',
]);

const MESSAGES: Readonly<Record<string, string>> = {
  'validation-error': 'Some of the details are not valid. Check the fields and try again.',
  'malformed-request': 'The request could not be understood.',
  'invalid-parameter': 'One of the values in the request is not valid.',
  'invalid-token': 'This link is not valid or has expired.',
  unauthenticated: 'Your session has expired. Sign in again.',
  'invalid-credentials': 'Incorrect email or password.',
  'email-not-verified': 'Your email address is not verified yet.',
  'access-denied': 'You do not have permission to do that.',
  'resource-not-found': 'We could not find what you were looking for.',
  'method-not-allowed': 'That action is not supported.',
  'not-acceptable': 'The server could not answer in a format this page understands.',
  conflict: 'That conflicts with something that already exists.',
  'registration-closed': 'Registration is closed right now.',
  'business-rule-violation': 'That action is not allowed in the current state.',
  'concurrent-modification': 'Someone else changed this at the same time. Reload and try again.',
  'precondition-failed': 'This changed since you loaded it. Reload and try again.',
  'unsupported-media-type': 'The request was not sent in a format the server accepts.',
  'target-not-allowed': 'That address is not allowed.',
  'quota-exceeded': 'You reached a limit of your account or organization.',
  'rate-limited': 'Too many attempts. Wait a few minutes and try again.',
  'internal-error': 'Something went wrong on our side. Try again in a moment.',
  'service-unavailable': 'The service is not available right now. Try again in a moment.',
  'network-error': 'We could not reach the server. Check your connection and try again.',
  unknown: 'Something went wrong. Try again in a moment.',
};

/** Messages for the `code` of one field error. Anything else falls back to the API's own message. */
const FIELD_MESSAGES: Readonly<Record<string, string>> = {
  'common-password': 'That password is too common. Choose a different one.',
  'password-policy': 'The password must have at least 12 characters (and at most 72 bytes).',
  'incorrect-password': 'That password is not correct.',
  // Monitor settings (invariants between two fields) and request headers.
  'not-below-interval': 'The timeout must be less than the interval.',
  'above-timeout': 'This must not be greater than the timeout.',
  'min-above-max': 'The first status must not be greater than the last.',
  duplicate: 'This header name is already in the list.',
  forbidden: 'OpsWatch does not send this header.',
  'invalid-name': 'Use only letters, digits and these characters: !#$%&\'*+-.^_`|~',
  'invalid-value': 'Use only printable ASCII characters, without line breaks.',
  'too-long': 'This is too long.',
  'too-many': 'Use at most 10 headers.',
};

const GENERIC_FIELD_MESSAGE = 'This value is not valid.';

/** Turns whatever a request threw into a `Problem`. Never throws. */
export function toProblem(error: unknown): Problem {
  if (!(error instanceof HttpErrorResponse)) {
    return { status: 0, code: 'unknown', errors: [] };
  }
  if (error.status === 0) {
    return { status: 0, code: 'network-error', errors: [] };
  }
  const body: unknown = error.error;
  const record = isRecord(body) ? body : {};
  const code = typeof record['code'] === 'string' ? record['code'] : fallbackCode(error.status);
  const requestId = typeof record['requestId'] === 'string' ? record['requestId'] : undefined;
  const detail = typeof record['detail'] === 'string' ? record['detail'] : undefined;
  const rawErrors = Array.isArray(record['errors']) ? (record['errors'] as unknown[]) : [];
  const errors = rawErrors.filter(isRecord).flatMap((item) =>
    typeof item['field'] === 'string'
      ? [
          {
            field: item['field'],
            code: typeof item['code'] === 'string' ? item['code'] : undefined,
            message: typeof item['message'] === 'string' ? item['message'] : undefined,
          },
        ]
      : [],
  );
  const retryAfterSeconds = parseRetryAfter(error.headers?.get('Retry-After') ?? null);
  return { status: error.status, code, detail, requestId, errors, retryAfterSeconds };
}

/** `Retry-After` in seconds (the API never sends an HTTP date); anything else is `undefined`. */
function parseRetryAfter(value: string | null): number | undefined {
  if (value === null || !/^\d+$/.test(value.trim())) return undefined;
  return Number(value.trim());
}

/**
 * For a `429` with `Retry-After`: the sentence that says when to try again, to put in the alert in
 * place of the generic one. `undefined` for any other problem, so the alert keeps its own message.
 */
export function retryMessage(problem: Problem): string | undefined {
  if (problem.status !== 429 || problem.retryAfterSeconds === undefined) return undefined;
  const seconds = Math.max(1, problem.retryAfterSeconds);
  const wait = seconds < 60 ? `${seconds} s` : `${Math.ceil(seconds / 60)} min`;
  return `Too many requests. Try again in ${wait}.`;
}

/** The message the UI shows for a problem: by `code`, with a generic one when the code is unknown. */
export function problemMessage(problem: Problem): string {
  return MESSAGES[problem.code] ?? MESSAGES['unknown'] ?? '';
}

/** Whether the alert should also show the code and the request ID (for support). */
export function showsReference(problem: Problem): boolean {
  return problem.requestId !== undefined && !QUIET_CODES.has(problem.code);
}

/** The message for one field error: by its `code`, then the API's message, then a generic one. */
export function fieldMessage(error: FieldProblem): string {
  return (
    (error.code !== undefined ? FIELD_MESSAGES[error.code] : undefined) ??
    error.message ??
    GENERIC_FIELD_MESSAGE
  );
}

/** Field errors by field name (the first one of each field wins). */
export function fieldMessages(problem: Problem): Record<string, string> {
  const result: Record<string, string> = {};
  for (const error of problem.errors) {
    result[error.field] ??= fieldMessage(error);
  }
  return result;
}

function fallbackCode(status: number): string {
  if (status === 401) return 'unauthenticated';
  if (status === 403) return 'access-denied';
  if (status === 404) return 'resource-not-found';
  if (status === 429) return 'rate-limited';
  if (status >= 500) return status === 503 ? 'service-unavailable' : 'internal-error';
  return 'unknown';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A `409 business-rule-violation`: the action is refused in the current state, and the `detail` says why. */
export function isRuleViolation(problem: Problem): boolean {
  return problem.status === 409 && problem.code === 'business-rule-violation';
}

/**
 * The `detail` of a `409 business-rule-violation`, to show in place of the generic message. It
 * says what is wrong and what to do. `undefined` when the problem is another one or has no detail.
 */
export function ruleViolationText(problem: Problem): string | undefined {
  return isRuleViolation(problem) && problem.detail !== undefined && problem.detail.trim() !== ''
    ? problem.detail
    : undefined;
}

/** A stale write: someone else changed the resource, so the page offers to reload it. */
export function isStaleWrite(problem: Problem): boolean {
  return problem.status === 412 || problem.code === 'concurrent-modification';
}
