// POST { order_id, fulfillment?, carrier?, tracking_code?, tracking_url?, boleta_folio?, boleta_url? }
// Solo administradores (la base lo verifica con is_admin()). Cambia el estado del pedido y envía los correos que correspondan.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { corsHeaders, json, UUID } from '../_shared/http.ts';
import { sendOrderEmail } from '../_shared/email.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders(req) });
  if (req.method !== 'POST') return json(req, { error: 'metodo_no_permitido' }, 405);
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) return json(req, { error: 'no_autenticada' }, 401);
    const b = await req.json().catch(() => ({}));
    if (!UUID.test(b.order_id ?? '')) return json(req, { error: 'pedido_invalido' }, 400);

    const { data, error } = await asUser.rpc('admin_update_order', {
      p_order: b.order_id, p_fulfillment: b.fulfillment ?? null, p_carrier: b.carrier ?? null, p_tracking_code: b.tracking_code ?? null,
      p_tracking_url: b.tracking_url ?? null, p_boleta_folio: b.boleta_folio ?? null, p_boleta_url: b.boleta_url ?? null,
    });
    if (error) return json(req, { error: error.message }, /NO_AUTORIZADO/.test(error.message) ? 403 : 400);

    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const emails: Record<string, string> = {};
    if (data.fulfillment_changed && (data.fulfillment === 'enviado' || data.fulfillment === 'entregado')) {
      emails[data.fulfillment] = await sendOrderEmail(admin, b.order_id, data.fulfillment);
    }
    if (data.boleta_changed) emails.boleta = await sendOrderEmail(admin, b.order_id, 'boleta');
    return json(req, { ...data, emails });
  } catch (e) {
    console.error(e);
    return json(req, { error: 'error_interno' }, 500);
  }
});
