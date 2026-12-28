/** Entry point of the API. Everything under /api/ comes here; the rest is served as static files. */
export function respond(request: Request): Response {
  const { pathname } = new URL(request.url);
  if (pathname === '/api/health') return Response.json({ ok: true });
  return Response.json({ error: 'Unknown address' }, { status: 404 });
}
