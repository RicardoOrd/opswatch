import { describe, expect, it } from 'vitest';
import { safeReturnUrl } from './safe-return-url';

describe('safeReturnUrl', () => {
  it.each([
    '/',
    '/orgs/123/incidents',
    '/orgs/1/projects/2/monitors?page=2&q=api',
    '/account#section',
  ])('keeps the internal path %s', (url) => {
    expect(safeReturnUrl(url)).toBe(url);
  });

  it.each([
    '//evil.com',
    '/\\evil.com',
    'https://evil.com',
    'http://evil.com/x',
    'javascript:alert(1)',
    'data:text/html,x',
    'evil.com',
    '',
    '   /orgs',
    '/\t/evil.com',
    '/%0d%0a'.replace('%0d%0a', '\r\n'),
    '/orgs\\..\\evil',
  ])('sends %j to the home page', (url) => {
    expect(safeReturnUrl(url)).toBe('/');
  });

  it('sends a missing value to the home page', () => {
    expect(safeReturnUrl(null)).toBe('/');
    expect(safeReturnUrl(undefined)).toBe('/');
  });
});
