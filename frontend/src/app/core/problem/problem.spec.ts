import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { describe, expect, it } from 'vitest';
import {
  fieldMessage,
  fieldMessages,
  isRuleViolation,
  isStaleWrite,
  problemMessage,
  retryMessage,
  ruleViolationText,
  showsReference,
  toProblem,
} from './problem';

function failure(status: number, body: unknown): HttpErrorResponse {
  return new HttpErrorResponse({ status, error: body });
}

describe('toProblem', () => {
  it('reads code, requestId and errors from a Problem Details body', () => {
    const problem = toProblem(
      failure(400, {
        code: 'validation-error',
        requestId: 'req-1',
        errors: [
          { field: 'password', code: 'common-password', message: 'too common' },
          { nope: 1 },
        ],
      }),
    );

    expect(problem.status).toBe(400);
    expect(problem.code).toBe('validation-error');
    expect(problem.requestId).toBe('req-1');
    expect(problem.errors).toEqual([
      { field: 'password', code: 'common-password', message: 'too common' },
    ]);
  });

  it('reports a network failure (status 0) as network-error', () => {
    expect(toProblem(new HttpErrorResponse({ status: 0 })).code).toBe('network-error');
  });

  it('derives a code from the status when the body has none', () => {
    expect(toProblem(failure(502, '<html>bad gateway</html>')).code).toBe('internal-error');
    expect(toProblem(failure(503, null)).code).toBe('service-unavailable');
    expect(toProblem(failure(429, {})).code).toBe('rate-limited');
  });

  it('turns anything that is not an HTTP error into unknown', () => {
    expect(toProblem(new Error('boom')).code).toBe('unknown');
  });
});

describe('problemMessage', () => {
  it.each([
    ['invalid-credentials', 'Incorrect email or password.'],
    ['rate-limited', 'Too many attempts. Wait a few minutes and try again.'],
    ['invalid-token', 'This link is not valid or has expired.'],
  ])('maps %s to an English message', (code, text) => {
    expect(problemMessage({ status: 400, code, errors: [] })).toBe(text);
  });

  it('falls back to a generic message for a code it does not know', () => {
    const text = problemMessage({ status: 418, code: 'teapot', errors: [] });

    expect(text).toBe('Something went wrong. Try again in a moment.');
  });
});

describe('showsReference', () => {
  it('shows it for an unexpected failure that carries a request ID', () => {
    expect(
      showsReference({ status: 500, code: 'internal-error', requestId: 'r', errors: [] }),
    ).toBe(true);
  });

  it('hides it when there is no request ID or the message says it all', () => {
    expect(showsReference({ status: 500, code: 'internal-error', errors: [] })).toBe(false);
    expect(
      showsReference({ status: 401, code: 'invalid-credentials', requestId: 'r', errors: [] }),
    ).toBe(false);
  });

  it('is quiet for a closed registration', () => {
    const problem = { status: 403, code: 'registration-closed', requestId: 'r', errors: [] };
    expect(problemMessage(problem)).toBe('Registration is closed right now.');
    expect(showsReference(problem)).toBe(false);
  });
});

describe('ruleViolationText', () => {
  const base = { status: 409, code: 'business-rule-violation', errors: [] };

  it('is the detail of a 409 business-rule-violation', () => {
    const problem = { ...base, detail: 'This account cannot start monitors.' };
    expect(isRuleViolation(problem)).toBe(true);
    expect(ruleViolationText(problem)).toBe('This account cannot start monitors.');
  });

  it('is undefined without a detail, with a blank one, or for another problem', () => {
    expect(ruleViolationText(base)).toBeUndefined();
    expect(ruleViolationText({ ...base, detail: '  ' })).toBeUndefined();
    expect(ruleViolationText({ ...base, status: 409, code: 'conflict', detail: 'x' })).toBeUndefined();
    expect(isRuleViolation({ ...base, status: 422 })).toBe(false);
  });
});

describe('field messages', () => {
  it('prefers its own text for a known code, then the API message, then a generic one', () => {
    expect(fieldMessage({ field: 'password', code: 'common-password' })).toContain('too common');
    expect(fieldMessage({ field: 'email', code: 'format', message: 'must be an email' })).toBe(
      'must be an email',
    );
    expect(fieldMessage({ field: 'email' })).toBe('This value is not valid.');
  });

  it('keeps the first message of each field', () => {
    const messages = fieldMessages({
      status: 400,
      code: 'validation-error',
      errors: [
        { field: 'email', message: 'first' },
        { field: 'email', message: 'second' },
        { field: 'displayName', message: 'name' },
      ],
    });

    expect(messages).toEqual({ email: 'first', displayName: 'name' });
  });
});

describe('detail and the monitor codes', () => {
  it('keeps the detail of the body (the rule a target breaks)', () => {
    const problem = toProblem(
      failure(422, { code: 'target-not-allowed', detail: 'The host is not allowed.' }),
    );

    expect(problem.detail).toBe('The host is not allowed.');
    expect(toProblem(failure(500, { code: 'internal-error' })).detail).toBeUndefined();
  });

  it('ignores a detail that is not text', () => {
    expect(toProblem(failure(400, { code: 'x', detail: 4 })).detail).toBeUndefined();
  });

  it.each([
    ['not-below-interval', 'The timeout must be less than the interval.'],
    ['above-timeout', 'This must not be greater than the timeout.'],
    ['min-above-max', 'The first status must not be greater than the last.'],
    ['duplicate', 'This header name is already in the list.'],
    ['forbidden', 'OpsWatch does not send this header.'],
    ['too-long', 'This is too long.'],
    ['too-many', 'Use at most 10 headers.'],
  ])('has its own text for %s', (code, text) => {
    expect(fieldMessage({ field: 'f', code, message: 'from the API' })).toBe(text);
  });

  it('explains invalid-name and invalid-value', () => {
    expect(fieldMessage({ field: 'headers[0].name', code: 'invalid-name' })).toContain('letters');
    expect(fieldMessage({ field: 'headers[0].value', code: 'invalid-value' })).toContain('ASCII');
  });

  it('has messages for a stale write and a quota', () => {
    expect(problemMessage({ status: 412, code: 'precondition-failed', errors: [] })).toContain(
      'Reload',
    );
    expect(problemMessage({ status: 409, code: 'concurrent-modification', errors: [] })).toContain(
      'Reload',
    );
    expect(problemMessage({ status: 422, code: 'quota-exceeded', errors: [] })).toContain('limit');
  });
});

describe('isStaleWrite', () => {
  it('is true for a 412 and for a concurrent modification, not for other conflicts', () => {
    expect(isStaleWrite({ status: 412, code: 'precondition-failed', errors: [] })).toBe(true);
    expect(isStaleWrite({ status: 409, code: 'concurrent-modification', errors: [] })).toBe(true);
    expect(isStaleWrite({ status: 409, code: 'conflict', errors: [] })).toBe(false);
  });
});

describe('Retry-After', () => {
  const limited = (retryAfter: string | null) =>
    toProblem(
      new HttpErrorResponse({
        status: 429,
        error: { code: 'rate-limited' },
        headers: retryAfter === null ? undefined : new HttpHeaders({ 'Retry-After': retryAfter }),
      }),
    );

  it('reads the seconds the API asks to wait', () => {
    expect(limited('42').retryAfterSeconds).toBe(42);
    expect(limited(null).retryAfterSeconds).toBeUndefined();
    expect(limited('Wed, 21 Oct 2026 07:28:00 GMT').retryAfterSeconds).toBeUndefined();
  });

  it('says when to try again in seconds or in minutes', () => {
    expect(retryMessage(limited('42'))).toBe('Too many requests. Try again in 42 s.');
    expect(retryMessage(limited('90'))).toBe('Too many requests. Try again in 2 min.');
    expect(retryMessage(limited('0'))).toBe('Too many requests. Try again in 1 s.');
  });

  it('leaves the generic message when there is no Retry-After or the problem is not a 429', () => {
    expect(retryMessage(limited(null))).toBeUndefined();
    expect(retryMessage(toProblem(new HttpErrorResponse({ status: 500, error: {} })))).toBeUndefined();
  });
});
