import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Page } from '@playwright/test';
import enAttente from './en-attente.json' with { type: 'json' };

/**
 * Acceptance tests are written before the code. Until their mission is done, their titles are listed in
 * en-attente.json: they must fail, and the list must shrink as soon as they pass.
 */
export const test = base.extend<{ regles: undefined }>({
  regles: [
    async ({ page }, use, testInfo) => {
      testInfo.fail((enAttente as string[]).includes(testInfo.title), 'En attente de sa mission');
      const erreurs: string[] = [];
      page.on('pageerror', (erreur) => erreurs.push(erreur.message));
      await use(undefined);
      expect(erreurs, 'erreurs JavaScript dans la page').toEqual([]);
    },
    { auto: true },
  ],
});

/** Automatic accessibility check (WCAG 2.2 AA) of what the page shows right now. */
export async function verifierAccessibilite(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(violations.map(({ id, help, nodes }) => `${id} : ${help} (${nodes.length})`)).toEqual([]);
}

export { expect };
