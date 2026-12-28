/**
 * What the smoke needs, read once. A missing or malformed variable fails before any browser starts and says which one
 * (never its value: the password and the staging key are secrets).
 *
 * `SMOKE_IGNORE_TLS=1` and `SMOKE_RESOLVE_IP` exist only for deploy/test/checks/smoke.sh, whose environments have an
 * internal certificate and names that no DNS knows. The real deploy sets neither. `SMOKE_BROWSER=chromium` is for runners
 * without Google Chrome (the arm64 ones of GitHub): the smoke then uses the Chromium that Playwright installs. Without it, the
 * browser is Google Chrome.
 */
const problems: string[] = [];

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') {
    problems.push(`${name} is not set`);
    return '';
  }
  return value;
}

const url = required('SMOKE_URL');
if (url !== '' && !/^https:\/\/[^/\s]+$/.test(url)) {
  problems.push('SMOKE_URL must be an https URL with no path and no trailing slash');
}
const email = required('SMOKE_EMAIL');
const password = required('SMOKE_PASSWORD');

if (problems.length > 0) {
  throw new Error(`Invalid smoke configuration: ${problems.join('; ')}`);
}

export const SMOKE_URL = url;
export const SMOKE_HOST = new URL(url).hostname;
export const SMOKE_ACCOUNT = { email, password };
/** The key that opens staging (`X-Staging-Key`); absent in production. */
export const STAGING_KEY = process.env.STAGING_KEY === '' ? undefined : process.env.STAGING_KEY;
export const IGNORE_TLS = process.env.SMOKE_IGNORE_TLS === '1';
/** `chromium` is Playwright's own Chromium; anything else (or nothing) is the Google Chrome of the machine. */
export const BROWSER_CHANNEL = process.env.SMOKE_BROWSER === 'chromium' ? undefined : 'chrome';
/** Sends the name of SMOKE_URL to this IP, for the browser and for the raw requests alike. */
export const RESOLVE_IP = process.env.SMOKE_RESOLVE_IP === '' ? undefined : process.env.SMOKE_RESOLVE_IP;
