// POST { order_id } → { status }. Respaldo del webhook: cuando la clienta vuelve desde Mercado Pago,
// la web pide aquí que se consulte el pago y se actualice el pedido (si el webhook aún no llegó).
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { corsHeaders, json, UUID } from '../_shared/http.ts';
import { mpFetch } from '../_shared/mp.ts';
import { sendOrderEmail } from '../_shared/email.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders(req) });
  if (req.method !== 'POST') return json(req, { error: 'metodo_no_permitido' }, 405);
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const asUser = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: { user } } = await asUser.auth.getUser();
    if (!user) return json(req, { error: 'no_autenticada' }, 401);
    const { order_id } = await req.json().catch(() => ({}));
    if (!UUID.test(order_id ?? '')) return json(req, { error: 'pedido_invalido' }, 400);

    const { data: order } = await asUser.from('orders').select('id, status').eq('id', order_id).maybeSingle();
    if (!order) return json(req, { error: 'pedido_no_encontrado' }, 404);

    const token = Deno.env.get('MP_ACCESS_TOKEN');
    if (order.status !== 'pagado' && token) {
      const res = await mpFetch(`/v1/payments/search?external_reference=${order.id}&sort=date_created&criteria=desc&limit=10`, token);
      if (res.ok) {
        const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
        const list = ((await res.json()).results ?? []).slice().reverse();   // del más antiguo al más reciente
        let paid = false;
        for (const p of list) {
          const r = await admin.rpc('apply_payment', { p_order: order.id, p_payment_id: String(p.id), p_mp_status: p.status, p_amount: p.transaction_amount, p_currency: p.currency_id });
          if (r.data === 'pagado') paid = true;
        }
        if (paid) await sendOrderEmail(admin, order.id, 'pagado').catch((e) => console.error('correo pagado', e));
      }
    }
    const { data: fresh } = await asUser.from('orders').select('status').eq('id', order.id).maybeSingle();
    return json(req, { status: fresh?.status ?? order.status });
  } catch (e) {
    console.error(e);
    return json(req, { error: 'error_interno' }, 500);
  }
});
