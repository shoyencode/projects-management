import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Page } from '@playwright/test';
import pending from './pending.json' with { type: 'json' };

/**
 * Acceptance tests are written before the code. Until their mission is done, their titles are listed in
 * pending.json: they must fail, and the list must shrink as soon as they pass.
 */
export const test = base.extend<{ rules: undefined }>({
  rules: [
    async ({ page }, use, testInfo) => {
      testInfo.fail((pending as string[]).includes(testInfo.title), 'Waiting for its mission');
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await use(undefined);
      expect(errors, 'JavaScript errors in the page').toEqual([]);
    },
    { auto: true },
  ],
});

/** Automatic accessibility check (WCAG 2.2 AA) of what the page shows right now. */
export async function checkAccessibility(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map(({ id, help, nodes }) => `${id}: ${help} (${nodes.length})`)).toEqual([]);
}

export { expect };
