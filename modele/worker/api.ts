/** Entry point of the API. Everything under /api/ comes here; the rest is served as static files. */
export function repondre(request: Request): Response {
  const { pathname } = new URL(request.url);
  if (pathname === '/api/sante') return Response.json({ ok: true });
  return Response.json({ erreur: 'Adresse inconnue' }, { status: 404 });
}
