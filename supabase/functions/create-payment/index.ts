// POST { order_id }  →  { url }  (la URL de pago de Mercado Pago a la que se redirige a la clienta).
// Requiere sesión iniciada. El monto se lee de la base de datos (RLS: solo el pedido propio).
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { corsHeaders, json, UUID } from '../_shared/http.ts';
import { buildPreference, mpFetch } from '../_shared/mp.ts';
import { sendOrderEmail } from '../_shared/email.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders(req) });
  if (req.method !== 'POST') return json(req, { error: 'metodo_no_permitido' }, 405);
  try {
    const auth = req.headers.get('Authorization') ?? '';
    const url = Deno.env.get('SUPABASE_URL')!;
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) return json(req, { error: 'no_autenticada' }, 401);

    const { order_id } = await req.json().catch(() => ({}));
    if (!UUID.test(order_id ?? '')) return json(req, { error: 'pedido_invalido' }, 400);

    const { data: order } = await asUser.from('orders').select('id, number, status, total_clp').eq('id', order_id).maybeSingle();
    if (!order) return json(req, { error: 'pedido_no_encontrado' }, 404);
    if (order.status !== 'pendiente_pago' && order.status !== 'rechazado') return json(req, { error: 'pedido_no_pagable', status: order.status }, 409);

    const token = Deno.env.get('MP_ACCESS_TOKEN');
    const site = Deno.env.get('SITE_URL');
    if (!token || !site) return json(req, { error: 'pagos_no_configurados' }, 503);

    const pref = buildPreference(order, {
      siteUrl: site,
      notificationUrl: `${url}/functions/v1/mp-webhook`,
      payerEmail: user.email ?? undefined,
      maxInstallments: Number(Deno.env.get('MP_MAX_INSTALLMENTS') ?? 12),
      excludedTypes: (Deno.env.get('MP_EXCLUDED_TYPES') ?? '').split(',').map((s) => s.trim()),
    });
    const res = await mpFetch('/checkout/preferences', token, { method: 'POST', body: JSON.stringify(pref), headers: { 'X-Idempotency-Key': crypto.randomUUID() } });
    if (!res.ok) { console.error('MP preferencia falló', res.status, await res.text()); return json(req, { error: 'mp_error' }, 502); }
    const data = await res.json();

    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    await admin.from('orders').update({ mp_preference_id: data.id }).eq('id', order.id);

    sendOrderEmail(admin, order.id, 'recibido').catch((e) => console.error('correo recibido', e));   // no frena el pago

    const sandbox = Deno.env.get('MP_SANDBOX') === 'true';
    return json(req, { url: sandbox ? data.sandbox_init_point : data.init_point });
  } catch (e) {
    console.error(e);
    return json(req, { error: 'error_interno' }, 500);
  }
});
