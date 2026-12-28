import { expect, test } from 'vitest';
import { repondre } from './api';

test('répond quand l’application est en bonne santé', async () => {
  const reponse = repondre(new Request('https://exemple.test/api/sante'));
  expect(reponse.status).toBe(200);
  expect(await reponse.json()).toEqual({ ok: true });
});

test('refuse une adresse inconnue', () => {
  expect(repondre(new Request('https://exemple.test/api/rien')).status).toBe(404);
});
