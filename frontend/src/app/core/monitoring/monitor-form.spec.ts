import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MONITOR_FORM,
  MonitorFormValue,
  buildCreateBody,
  buildPatchBody,
  formFromMonitor,
  isEmptyPatch,
  monitorFieldErrors,
  validateMonitorForm,
} from './monitor-form';
import type { Monitor } from './monitoring-api';

const filled = (changes: Partial<MonitorFormValue> = {}): MonitorFormValue => ({
  ...DEFAULT_MONITOR_FORM,
  name: ' Payments API ',
  url: ' https://api.example.org/health ',
  ...changes,
});

const MONITOR: Monitor = {
  name: 'Payments API',
  url: 'https://api.example.org/health',
  httpMethod: 'GET',
  expectedStatus: { min: 200, max: 299 },
  followRedirects: true,
  intervalSeconds: 60,
  timeoutMs: 10000,
  degradedThresholdMs: 2000,
  failureThreshold: 3,
  recoveryThreshold: 2,
  headers: [{ name: 'Authorization', hasValue: true, value: null }],
};

describe('validateMonitorForm', () => {
  it('accepts the defaults with a name and an address', () => {
    expect(validateMonitorForm(filled(), 'create')).toEqual({});
  });

  it('asks for the name and the address, and for an http or https address', () => {
    const empty = validateMonitorForm(DEFAULT_MONITOR_FORM, 'create');
    expect(empty['name']).toBe('Enter a name.');
    expect(empty['url']).toBe('Enter an address.');
    expect(validateMonitorForm(filled({ url: 'ftp://x.org' }), 'create')['url']).toContain('http');
    expect(validateMonitorForm(filled({ name: 'a'.repeat(101) }), 'create')['name']).toContain(
      '100',
    );
  });

  it('repeats the ranges of the API', () => {
    const errors = validateMonitorForm(
      filled({
        statusMin: '99',
        statusMax: '600',
        intervalSeconds: '29',
        timeoutMs: '999',
        degradedThresholdMs: '0',
        failureThreshold: '11',
        recoveryThreshold: '0',
      }),
      'create',
    );

    expect(Object.keys(errors).sort()).toEqual([
      'degradedThresholdMs',
      'expectedStatus.max',
      'expectedStatus.min',
      'failureThreshold',
      'intervalSeconds',
      'recoveryThreshold',
      'timeoutMs',
    ]);
    expect(errors['intervalSeconds']).toBe('Use a whole number from 30 to 3,600.');
  });

  it('rejects text, decimals and negative numbers', () => {
    const errors = validateMonitorForm(
      filled({ intervalSeconds: '1e3', timeoutMs: '1.5', failureThreshold: '-1' }),
      'create',
    );

    expect(errors['intervalSeconds']).toBeDefined();
    expect(errors['timeoutMs']).toBeDefined();
    expect(errors['failureThreshold']).toBeDefined();
  });

  it('checks the rules between fields', () => {
    expect(validateMonitorForm(filled({ statusMin: '300', statusMax: '200' }), 'create')).toEqual({
      expectedStatus: 'The first status must not be greater than the last.',
    });
    expect(
      validateMonitorForm(filled({ intervalSeconds: '30', timeoutMs: '30000' }), 'create')[
        'timeoutMs'
      ],
    ).toBe('The timeout must be less than the interval.');
    expect(
      validateMonitorForm(filled({ timeoutMs: '5000', degradedThresholdMs: '6000' }), 'create')[
        'degradedThresholdMs'
      ],
    ).toBe('This must not be greater than the timeout.');
  });

  it('allows an empty optional number when creating, but not when editing', () => {
    const blank = filled({ intervalSeconds: '', timeoutMs: '', statusMin: '', statusMax: '' });

    expect(validateMonitorForm(blank, 'create')).toEqual({});
    expect(Object.keys(validateMonitorForm(blank, 'edit')).sort()).toEqual([
      'expectedStatus.max',
      'expectedStatus.min',
      'intervalSeconds',
      'timeoutMs',
    ]);
  });

  it('lets «Degraded above» be empty in both modes', () => {
    expect(validateMonitorForm(filled({ degradedThresholdMs: '' }), 'edit')).toEqual({});
  });

  it('limits the headers to ten and asks for the name of each one', () => {
    const rows = Array.from({ length: 11 }, (_, i) => ({ name: `X-${i}`, value: '' }));
    expect(validateMonitorForm(filled({ headers: rows }), 'create')['headers']).toBe(
      'Use at most 10 headers.',
    );
    const errors = validateMonitorForm(
      filled({ headers: [{ name: 'X-A', value: '1' }, { name: ' ', value: '2' }] }),
      'create',
    );
    expect(errors).toEqual({ 'headers[1].name': 'Enter the header name.' });
  });

  it('asks for the value of every header: an empty one would wipe the secret', () => {
    const rows = [
      { name: 'Authorization', value: '' },
      { name: 'X-Ok', value: 'v' },
      { name: 'X-Blank', value: '   ' },
    ];

    expect(validateMonitorForm(filled({ headers: rows }), 'edit')).toEqual({
      'headers[0].value': 'Enter the value again: OpsWatch does not show the current one.',
      'headers[2].value': 'Enter the value again: OpsWatch does not show the current one.',
    });
    expect(validateMonitorForm(filled({ headers: rows }), 'create')['headers[0].value']).toBe(
      'Enter the header value.',
    );
  });

  it('does not ask for values when the headers are not being replaced (no rows)', () => {
    expect(validateMonitorForm(filled({ headers: [] }), 'edit')).toEqual({});
  });
});

describe('buildCreateBody', () => {
  it('sends the filled fields, trimmed, and leaves out the optional ones that are empty', () => {
    expect(buildCreateBody(filled())).toEqual({
      name: 'Payments API',
      url: 'https://api.example.org/health',
      httpMethod: 'GET',
      followRedirects: true,
      expectedStatus: { min: 200, max: 299 },
      intervalSeconds: 60,
      timeoutMs: 10000,
      failureThreshold: 3,
      recoveryThreshold: 2,
    });
  });

  it('does not send a box that was emptied, so the API uses its default', () => {
    const body = buildCreateBody(
      filled({ intervalSeconds: '', timeoutMs: '', statusMin: '', statusMax: '', failureThreshold: '' }),
    );

    expect(body).not.toHaveProperty('intervalSeconds');
    expect(body).not.toHaveProperty('timeoutMs');
    expect(body).not.toHaveProperty('expectedStatus');
    expect(body).not.toHaveProperty('failureThreshold');
    expect(body).not.toHaveProperty('degradedThresholdMs');
  });

  it('sends «Degraded above» and the headers when there are any', () => {
    const body = buildCreateBody(
      filled({
        degradedThresholdMs: '2000',
        httpMethod: 'HEAD',
        followRedirects: false,
        headers: [{ name: ' Authorization ', value: 'Bearer x' }],
      }),
    );

    expect(body.degradedThresholdMs).toBe(2000);
    expect(body.httpMethod).toBe('HEAD');
    expect(body.followRedirects).toBe(false);
    expect(body.headers).toEqual([{ name: 'Authorization', value: 'Bearer x' }]);
  });
});

describe('buildPatchBody', () => {
  const initial = formFromMonitor(MONITOR);

  it('starts from the monitor, with the headers empty', () => {
    expect(initial.degradedThresholdMs).toBe('2000');
    expect(initial.statusMin).toBe('200');
    expect(initial.headers).toEqual([]);
  });

  it('is empty when nothing changed (spaces around the text do not count)', () => {
    const body = buildPatchBody(initial, { ...initial, name: ' Payments API ' }, false);

    expect(body).toEqual({});
    expect(isEmptyPatch(body)).toBe(true);
  });

  it('carries only the fields that changed', () => {
    const body = buildPatchBody(
      initial,
      { ...initial, name: 'Payments', intervalSeconds: '120', followRedirects: false, statusMax: '204' },
      false,
    );

    expect(body).toEqual({
      name: 'Payments',
      intervalSeconds: 120,
      followRedirects: false,
      expectedStatus: { max: 204 },
    });
  });

  it('sends null when «Degraded above» had a value and was emptied', () => {
    expect(buildPatchBody(initial, { ...initial, degradedThresholdMs: '' }, false)).toEqual({
      degradedThresholdMs: null,
    });
    expect(buildPatchBody(initial, { ...initial, degradedThresholdMs: '1500' }, false)).toEqual({
      degradedThresholdMs: 1500,
    });
  });

  it('does not send «Degraded above» when it was empty and still is', () => {
    const none = { ...initial, degradedThresholdMs: '' };

    expect(buildPatchBody(none, { ...none }, false)).toEqual({});
  });

  it('sends the headers only when they are replaced, and [] removes them all', () => {
    const rows = [{ name: 'Authorization', value: 'Bearer new' }];

    expect(buildPatchBody(initial, { ...initial, headers: rows }, false)).toEqual({});
    expect(buildPatchBody(initial, { ...initial, headers: rows }, true)).toEqual({ headers: rows });
    expect(buildPatchBody(initial, { ...initial, headers: [] }, true)).toEqual({ headers: [] });
  });
});

describe('monitorFieldErrors', () => {
  it('maps the fields of a validation error, with a text of its own for each known code', () => {
    const errors = monitorFieldErrors({
      status: 400,
      code: 'validation-error',
      errors: [
        { field: 'timeoutMs', code: 'not-below-interval', message: 'x' },
        { field: 'expectedStatus', code: 'min-above-max', message: 'x' },
        { field: 'headers[0].name', code: 'forbidden', message: 'x' },
        { field: 'headers[1].value', code: 'invalid-value', message: 'x' },
        { field: 'name', message: 'size must be between 1 and 100' },
      ],
    });

    expect(errors['timeoutMs']).toBe('The timeout must be less than the interval.');
    expect(errors['expectedStatus']).toBe('The first status must not be greater than the last.');
    expect(errors['headers[0].name']).toBe('OpsWatch does not send this header.');
    expect(errors['headers[1].value']).toContain('ASCII');
    expect(errors['name']).toBe('size must be between 1 and 100');
  });

  it('marks the address with the detail of a 422 target-not-allowed', () => {
    const errors = monitorFieldErrors({
      status: 422,
      code: 'target-not-allowed',
      detail: 'The host is not allowed.',
      errors: [],
    });

    expect(errors).toEqual({ url: 'The host is not allowed.' });
  });

  it('marks the name when a 409 says it is taken', () => {
    expect(
      monitorFieldErrors({ status: 409, code: 'conflict', errors: [] })['name'],
    ).toContain('already exists');
    expect(monitorFieldErrors({ status: 409, code: 'concurrent-modification', errors: [] })).toEqual(
      {},
    );
  });
});
