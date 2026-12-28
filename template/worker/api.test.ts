import { expect, test } from 'vitest';
import { respond } from './api';

test('answers when the application is healthy', async () => {
  const response = respond(new Request('https://example.test/api/health'));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
});

test('refuses an unknown address', () => {
  expect(respond(new Request('https://example.test/api/nothing')).status).toBe(404);
});
