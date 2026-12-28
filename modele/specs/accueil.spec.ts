import projet from '../projet.json' with { type: 'json' };
import { expect, test, verifierAccessibilite } from './support';

test('La page d’accueil affiche le nom du projet et reste accessible', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(projet.nom);
  await verifierAccessibilite(page);
});

test('L’application répond qu’elle est en bonne santé', async ({ request }) => {
  const reponse = await request.get('/api/sante');
  expect(await reponse.json()).toEqual({ ok: true });
});
