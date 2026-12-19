/** Where to go when `returnUrl` is missing or not safe. */
export const DEFAULT_RETURN_URL = '/';

/**
 * Accepts only an internal, relative path: it starts with `/`, not `//` and not `/\`, has no
 * backslash or control character anywhere (browsers drop tabs and newlines, so `/\t/evil.com`
 * would become `//evil.com`) and carries no scheme. Anything else gives `/`.
 */
export function safeReturnUrl(value: string | null | undefined): string {
  if (typeof value !== 'string' || !value.startsWith('/')) {
    return DEFAULT_RETURN_URL;
  }
  if (value.startsWith('//') || value.startsWith('/\\')) {
    return DEFAULT_RETURN_URL;
  }
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(value)) {
    return DEFAULT_RETURN_URL;
  }
  return value;
}
