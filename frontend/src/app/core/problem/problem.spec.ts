import { HttpErrorResponse } from '@angular/common/http';
import { describe, expect, it } from 'vitest';
import { fieldMessage, fieldMessages, problemMessage, showsReference, toProblem } from './problem';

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
