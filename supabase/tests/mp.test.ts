// Pruebas de los ayudantes de Mercado Pago:  bun tests/mp.test.ts
import { buildPreference, verifyWebhookSignature } from '../functions/_shared/mp.ts';
let fails = 0;
const t = (name: string, ok: boolean) => { console.log((ok ? '  ok   ' : '  FALLA ') + name); if (!ok) fails++; };

const secret = 'clave-de-prueba';
const ts = '1742505638683', reqId = '2066ca19-c6f1-498a-be75-1923005edd06', dataId = 'ABC123';
async function sign(manifest: string) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(manifest)))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const good = await sign(`id:abc123;request-id:${reqId};ts:${ts};`);
t('firma válida (data.id en minúsculas)', await verifyWebhookSignature({ xSignature: `ts=${ts},v1=${good}`, xRequestId: reqId, dataId, secret }));
t('firma con ts alterado se rechaza', !(await verifyWebhookSignature({ xSignature: `ts=1,v1=${good}`, xRequestId: reqId, dataId, secret })));
t('firma con otro data.id se rechaza', !(await verifyWebhookSignature({ xSignature: `ts=${ts},v1=${good}`, xRequestId: reqId, dataId: 'OTRO', secret })));
t('clave incorrecta se rechaza', !(await verifyWebhookSignature({ xSignature: `ts=${ts},v1=${good}`, xRequestId: reqId, dataId, secret: 'mala' })));
t('sin encabezado se rechaza', !(await verifyWebhookSignature({ xSignature: null, xRequestId: reqId, dataId, secret })));
t('encabezado mal formado se rechaza', !(await verifyWebhookSignature({ xSignature: 'basura', xRequestId: reqId, dataId, secret })));

const p: any = buildPreference({ id: 'ord-1', number: 1042, total_clp: 21730 }, { siteUrl: 'https://tienda.cl/', notificationUrl: 'https://x.supabase.co/functions/v1/mp-webhook', payerEmail: 'a@b.cl', maxInstallments: 6, excludedTypes: ['debit_card', ''] });
t('un ítem en CLP con el total del pedido', p.items.length === 1 && p.items[0].unit_price === 21730 && p.items[0].currency_id === 'CLP' && p.items[0].quantity === 1);
t('external_reference = id del pedido', p.external_reference === 'ord-1');
t('back_urls sin doble barra', p.back_urls.success === 'https://tienda.cl/?pago=exito&pedido=ord-1');
t('cuotas máximas y tipos excluidos', p.payment_methods.installments === 6 && p.payment_methods.excluded_payment_types.length === 1 && p.payment_methods.excluded_payment_types[0].id === 'debit_card');
t('notification_url HTTPS', p.notification_url.startsWith('https://'));
console.log(fails ? `\n${fails} con falla` : '\nTodo ok'); if (fails) process.exit(1);
