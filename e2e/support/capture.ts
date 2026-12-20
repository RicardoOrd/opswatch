import type { Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Diagnostics } from './fixtures';

/**
 * One capture of the gallery (npm run gallery): e2e/gallery/<project>/<name>-<theme>.png, full page.
 *
 * WebKit trap: page.screenshot() injects a stylesheet that the CSP blocks, a violation that is not the application's.
 * The gallery turns the check of the end of the test off (strictDiagnostics) and asserts that nothing was wrong right
 * before each capture, which is the only moment it can tell.
 */
export async function capture(page: Page, diagnostics: Diagnostics, project: string, name: string, theme: string) {
  // Loaded for good: a navigation that cancels a load in progress makes WebKit log the module script as failed
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
  diagnostics.assertClean();
  const directory = resolve('gallery', project);
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: resolve(directory, `${name}-${theme}.png`), fullPage: true });
  // The violation that the capture itself causes in WebKit is reported through a binding: one round trip to the page
  // makes sure it has arrived, and it is dropped, so the next capture only sees what the page did
  await page.evaluate(() => 0);
  diagnostics.reset();
}
