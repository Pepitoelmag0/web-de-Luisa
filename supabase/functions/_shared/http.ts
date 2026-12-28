// Utilidades comunes de las Edge Functions.
export function corsHeaders(req: Request): Record<string, string> {
  const site = (Deno.env.get('SITE_URL') ?? '').replace(/\/$/, '');
  const origin = req.headers.get('origin') ?? '';
  // Solo el sitio de la tienda (o localhost en pruebas) puede llamar desde el navegador.
  const allowed = origin === site || /^http:\/\/localhost(:\d+)?$/.test(origin) ? origin : site;
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}
export function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(req), 'Content-Type': 'application/json' } });
}
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
