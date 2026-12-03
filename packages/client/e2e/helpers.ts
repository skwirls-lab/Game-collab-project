import type { Page } from '@playwright/test';

/** Collect console errors and uncaught exceptions so a test can assert there were none. */
export const watchErrors = (page: Page): string[] => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
};
