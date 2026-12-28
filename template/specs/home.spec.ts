import app from '../app.json' with { type: 'json' };
import { checkAccessibility, expect, test } from './support';

test('The home page shows the name of the project and stays accessible', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(app.name);
  await checkAccessibility(page);
});

test('The application answers that it is healthy', async ({ request }) => {
  const response = await request.get('/api/health');
  expect(await response.json()).toEqual({ ok: true });
});
