import { Page, TestInfo, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Diagnostics } from './fixtures';

export const themes = ['light', 'dark'] as const;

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

/** What a theme change repaints first: the ink of the title (or of the body) and the background of the page. */
async function paintOf(page: Page): Promise<string> {
  return page.evaluate(() => {
    const ink = getComputedStyle(document.querySelector('h1') ?? document.body).color;
    return `${ink} on ${getComputedStyle(document.body).backgroundColor}`;
  });
}

/**
 * Changes the color scheme of the page that is already on screen and waits until it is painted. WebKit applies the
 * new colors to the computed styles but repaints part of the page later (the title, the labels and the icons keep the
 * ink of the other theme in a capture taken at once), so: wait for the computed colors to change, force a full repaint
 * by hiding and showing the root (the `hidden` attribute is not inline style, so the CSP lets it be), and wait for two
 * frames.
 */
export async function switchTheme(page: Page, theme: (typeof themes)[number]): Promise<void> {
  const before = await paintOf(page);
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  // The first theme of a test is the one the page already has: only a change has to be waited for
  await expect.poll(() => paintOf(page), { message: `the colors of the ${theme} theme`, timeout: 5_000 }).not.toBe(before).catch(() => undefined);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const root = document.documentElement;
        root.hidden = true;
        void root.offsetHeight;
        root.hidden = false;
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

/** The screen as it is now, in light and in dark. */
export async function captureThemes(page: Page, diagnostics: Diagnostics, testInfo: TestInfo, name: string): Promise<void> {
  for (const theme of themes) {
    await switchTheme(page, theme);
    await capture(page, diagnostics, testInfo.project.name, name, theme);
  }
}
