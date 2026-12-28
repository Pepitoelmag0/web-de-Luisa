// Aviso (webhook) de Mercado Pago. Se despliega SIN verificación de JWT (ver config.toml).
// Nunca confía en el cuerpo del aviso: valida la firma y vuelve a consultar el pago a Mercado Pago.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { UUID } from '../_shared/http.ts';
import { mpFetch, verifyWebhookSignature } from '../_shared/mp.ts';
import { sendOrderEmail } from '../_shared/email.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('ok');
  try {
    const u = new URL(req.url);
    const body = await req.json().catch(() => ({}));
    const type = u.searchParams.get('type') ?? body.type;
    const dataId = u.searchParams.get('data.id') ?? body?.data?.id ?? null;
    if (type !== 'payment' || !dataId) return new Response('ignorado');

    const secret = Deno.env.get('MP_WEBHOOK_SECRET');
    const token = Deno.env.get('MP_ACCESS_TOKEN');
    if (!secret || !token) { console.error('Faltan MP_WEBHOOK_SECRET o MP_ACCESS_TOKEN'); return new Response('config', { status: 500 }); }
    const valid = await verifyWebhookSignature({ xSignature: req.headers.get('x-signature'), xRequestId: req.headers.get('x-request-id'), dataId: String(dataId), secret });
    if (!valid) { console.warn('firma inválida'); return new Response('firma', { status: 401 }); }

    const res = await mpFetch(`/v1/payments/${encodeURIComponent(String(dataId))}`, token);
    if (res.status === 404) return new Response('pago no encontrado');   // p. ej. aviso de prueba de Mercado Pago
    if (!res.ok) return new Response('mp', { status: 502 });               // Mercado Pago reintentará
    const pay = await res.json();
    if (!UUID.test(pay.external_reference ?? '')) return new Response('sin pedido');

    const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const { data, error } = await admin.rpc('apply_payment', {
      p_order: pay.external_reference, p_payment_id: String(pay.id), p_mp_status: pay.status,
      p_amount: pay.transaction_amount, p_currency: pay.currency_id,
    });
    if (error) { console.error(error); return new Response('db', { status: 500 }); }
    if (data === 'monto_no_coincide') console.error('ALERTA: pago aprobado con monto distinto', pay.id, pay.external_reference);
    if (data === 'pagado') await sendOrderEmail(admin, pay.external_reference, 'pagado').catch((e) => console.error('correo pagado', e));
    return new Response(String(data));
  } catch (e) {
    console.error(e);
    return new Response('error', { status: 500 });
  }
});
