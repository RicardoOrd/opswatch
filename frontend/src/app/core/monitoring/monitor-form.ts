import { Problem, fieldMessage, fieldMessages } from '../problem/problem';
import type { CreateMonitorBody, Monitor, UpdateMonitorBody } from './monitoring-api';

/**
 * The values of the monitor form (alta and edit share it) and the pure rules around it: defaults,
 * the checks the client repeats from the API (the API has the last word), the body of the
 * requests and the translation of the API's errors to the fields of the form.
 */

export type HeaderRow = { readonly name: string; readonly value: string };

/** Numbers are text while the user types, so an empty box is not a zero. */
export type MonitorFormValue = {
  readonly name: string;
  readonly url: string;
  readonly httpMethod: 'GET' | 'HEAD';
  readonly statusMin: string;
  readonly statusMax: string;
  readonly followRedirects: boolean;
  readonly intervalSeconds: string;
  readonly timeoutMs: string;
  readonly degradedThresholdMs: string;
  readonly failureThreshold: string;
  readonly recoveryThreshold: string;
  readonly headers: readonly HeaderRow[];
};

export type FormMode = 'create' | 'edit';

/** What a new monitor starts with: the defaults of the API. */
export const DEFAULT_MONITOR_FORM: MonitorFormValue = {
  name: '',
  url: '',
  httpMethod: 'GET',
  statusMin: '200',
  statusMax: '299',
  followRedirects: true,
  intervalSeconds: '60',
  timeoutMs: '10000',
  degradedThresholdMs: '',
  failureThreshold: '3',
  recoveryThreshold: '2',
  headers: [],
};

/** The limits of the API (`MonitorSettings` and `HeaderPolicy`). */
export const LIMITS = {
  nameMax: 100,
  status: [100, 599],
  interval: [30, 3600],
  timeout: [1000, 30_000],
  degraded: [1, 30_000],
  threshold: [1, 10],
  headersMax: 10,
} as const;

export const MAX_HEADERS = LIMITS.headersMax;

/** The form of a monitor that exists. Its headers come without values, so the editor starts empty. */
export function formFromMonitor(monitor: Monitor): MonitorFormValue {
  return {
    name: monitor.name ?? '',
    url: monitor.url ?? '',
    httpMethod: monitor.httpMethod ?? 'GET',
    statusMin: String(monitor.expectedStatus?.min ?? ''),
    statusMax: String(monitor.expectedStatus?.max ?? ''),
    followRedirects: monitor.followRedirects ?? true,
    intervalSeconds: String(monitor.intervalSeconds ?? ''),
    timeoutMs: String(monitor.timeoutMs ?? ''),
    degradedThresholdMs:
      monitor.degradedThresholdMs === undefined || monitor.degradedThresholdMs === null
        ? ''
        : String(monitor.degradedThresholdMs),
    failureThreshold: String(monitor.failureThreshold ?? ''),
    recoveryThreshold: String(monitor.recoveryThreshold ?? ''),
    headers: [],
  };
}

const NUMBER = /^\d+$/;

/** A whole number written with digits only, or `null` when the text is not one (or is empty). */
export function toInt(text: string): number | null {
  const trimmed = text.trim();
  return NUMBER.test(trimmed) ? Number(trimmed) : null;
}

function inRange(value: number | null, [min, max]: readonly [number, number]): value is number {
  return value !== null && value >= min && value <= max;
}

const thousands = new Intl.NumberFormat('en-US');
const rangeMessage = ([min, max]: readonly [number, number]) =>
  `Use a whole number from ${thousands.format(min)} to ${thousands.format(max)}.`;

/**
 * The problems of the form, by the name of the API's field (`expectedStatus.min`, `headers[0].name`
 * …), so a server error and a client error land on the same fields. In `create` an empty optional
 * number is fine (the API uses its default); in `edit` it is not, except «Degraded above».
 */
export function validateMonitorForm(
  value: MonitorFormValue,
  mode: FormMode,
): Record<string, string> {
  const errors: Record<string, string> = {};
  const name = value.name.trim();
  if (name.length === 0) {
    errors['name'] = 'Enter a name.';
  } else if ([...name].length > LIMITS.nameMax) {
    errors['name'] = `Use at most ${LIMITS.nameMax} characters.`;
  }

  const url = value.url.trim();
  if (url.length === 0) {
    errors['url'] = 'Enter an address.';
  } else if (!/^https?:\/\//i.test(url)) {
    errors['url'] = 'Use an address that starts with http:// or https://.';
  }

  const optional = (text: string) => mode === 'create' && text.trim() === '';
  const number = (
    field: string,
    text: string,
    range: readonly [number, number],
    required = true,
  ): number | null => {
    if (text.trim() === '' && (!required || optional(text))) {
      return null;
    }
    const parsed = toInt(text);
    if (!inRange(parsed, range)) {
      errors[field] = text.trim() === '' ? 'Enter a number.' : rangeMessage(range);
      return null;
    }
    return parsed;
  };

  const min = number('expectedStatus.min', value.statusMin, LIMITS.status);
  const max = number('expectedStatus.max', value.statusMax, LIMITS.status);
  if (min !== null && max !== null && min > max) {
    errors['expectedStatus'] = fieldMessage({ field: 'expectedStatus', code: 'min-above-max' });
  }
  const interval = number('intervalSeconds', value.intervalSeconds, LIMITS.interval);
  const timeout = number('timeoutMs', value.timeoutMs, LIMITS.timeout);
  const effectiveInterval =
    interval ?? (value.intervalSeconds.trim() === '' ? toInt(DEFAULT_MONITOR_FORM.intervalSeconds) : null);
  const effectiveTimeout =
    timeout ?? (value.timeoutMs.trim() === '' ? toInt(DEFAULT_MONITOR_FORM.timeoutMs) : null);
  if (
    !errors['timeoutMs'] &&
    effectiveTimeout !== null &&
    effectiveInterval !== null &&
    effectiveTimeout >= effectiveInterval * 1000
  ) {
    errors['timeoutMs'] = fieldMessage({ field: 'timeoutMs', code: 'not-below-interval' });
  }
  const degraded = number('degradedThresholdMs', value.degradedThresholdMs, LIMITS.degraded, false);
  if (degraded !== null && effectiveTimeout !== null && degraded > effectiveTimeout) {
    errors['degradedThresholdMs'] = fieldMessage({
      field: 'degradedThresholdMs',
      code: 'above-timeout',
    });
  }
  number('failureThreshold', value.failureThreshold, LIMITS.threshold);
  number('recoveryThreshold', value.recoveryThreshold, LIMITS.threshold);

  if (value.headers.length > LIMITS.headersMax) {
    errors['headers'] = fieldMessage({ field: 'headers', code: 'too-many' });
  }
  value.headers.forEach((header, index) => {
    if (header.name.trim() === '') {
      errors[`headers[${index}].name`] = 'Enter the header name.';
    }
    // A value is never read back, so a row that comes empty (after «Replace headers») would wipe it.
    if (header.value.trim() === '') {
      errors[`headers[${index}].value`] =
        mode === 'edit'
          ? 'Enter the value again: OpsWatch does not show the current one.'
          : 'Enter the header value.';
    }
  });
  return errors;
}

/**
 * The body of `POST`: the optional boxes that were left empty are not sent, and the API puts its
 * default there. Call it with a form that passed `validateMonitorForm`.
 */
export function buildCreateBody(value: MonitorFormValue): Partial<CreateMonitorBody> {
  const body: Partial<CreateMonitorBody> = {
    name: value.name.trim(),
    url: value.url.trim(),
    httpMethod: value.httpMethod,
    followRedirects: value.followRedirects,
  };
  const min = toInt(value.statusMin);
  const max = toInt(value.statusMax);
  if (min !== null || max !== null) {
    body.expectedStatus = {
      ...(min !== null ? { min } : {}),
      ...(max !== null ? { max } : {}),
    };
  }
  const numbers: [keyof CreateMonitorBody, string][] = [
    ['intervalSeconds', value.intervalSeconds],
    ['timeoutMs', value.timeoutMs],
    ['degradedThresholdMs', value.degradedThresholdMs],
    ['failureThreshold', value.failureThreshold],
    ['recoveryThreshold', value.recoveryThreshold],
  ];
  for (const [field, text] of numbers) {
    const parsed = toInt(text);
    if (parsed !== null) {
      (body as Record<string, unknown>)[field] = parsed;
    }
  }
  if (value.headers.length > 0) {
    body.headers = value.headers.map((row) => ({ name: row.name.trim(), value: row.value }));
  }
  return body;
}

/**
 * The body of `PATCH`: only what changed from `initial`. `headers` goes only when the user chose to
 * replace them (the API never returns a value, so a list is always a replacement). An empty
 * «Degraded above» that had a value is sent as `null`. An empty object means nothing to send.
 */
export function buildPatchBody(
  initial: MonitorFormValue,
  current: MonitorFormValue,
  headersReplaced: boolean,
): UpdateMonitorBody {
  const body: UpdateMonitorBody = {};
  const name = current.name.trim();
  if (name !== initial.name) body.name = name;
  const url = current.url.trim();
  if (url !== initial.url) body.url = url;
  if (current.httpMethod !== initial.httpMethod) body.httpMethod = current.httpMethod;
  if (current.followRedirects !== initial.followRedirects) {
    body.followRedirects = current.followRedirects;
  }

  const min = toInt(current.statusMin);
  const max = toInt(current.statusMax);
  const expectedStatus: { min?: number; max?: number } = {};
  if (current.statusMin.trim() !== initial.statusMin && min !== null) expectedStatus.min = min;
  if (current.statusMax.trim() !== initial.statusMax && max !== null) expectedStatus.max = max;
  if (Object.keys(expectedStatus).length > 0) body.expectedStatus = expectedStatus;

  const numbers = [
    'intervalSeconds',
    'timeoutMs',
    'failureThreshold',
    'recoveryThreshold',
  ] as const;
  for (const field of numbers) {
    const parsed = toInt(current[field]);
    if (current[field].trim() !== initial[field] && parsed !== null) {
      body[field] = parsed;
    }
  }

  const degraded = current.degradedThresholdMs.trim();
  if (degraded !== initial.degradedThresholdMs) {
    body.degradedThresholdMs = degraded === '' ? null : toInt(degraded);
  }

  if (headersReplaced) {
    body.headers = current.headers.map((row) => ({ name: row.name.trim(), value: row.value }));
  }
  return body;
}

/** Whether a `PATCH` body carries nothing: the form goes back to the detail without a request. */
export function isEmptyPatch(body: UpdateMonitorBody): boolean {
  return Object.keys(body).length === 0;
}

/**
 * The errors of the API by field of the form. A `422 target-not-allowed` marks the address with the
 * `detail` of the response; a `409 conflict` is a name already taken in the project.
 */
export function monitorFieldErrors(problem: Problem): Record<string, string> {
  const fields = fieldMessages(problem);
  if (problem.code === 'target-not-allowed') {
    fields['url'] ??= problem.detail ?? 'That address is not allowed.';
  }
  if (problem.status === 409 && problem.code === 'conflict') {
    fields['name'] ??= 'A monitor with this name already exists in this project.';
  }
  return fields;
}
