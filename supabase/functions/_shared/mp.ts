// Ayudantes de Mercado Pago (sin dependencias de Deno, para poder probarlos con Node/Bun).
export const MP_API = 'https://api.mercadopago.com';

export interface OrderForPayment { id: string; number: number | string; total_clp: number; }

/** Arma la "preferencia" de Checkout Pro. El monto sale de la base de datos, nunca del navegador. */
export function buildPreference(order: OrderForPayment, opts: {
  siteUrl: string; notificationUrl: string; payerEmail?: string;
  maxInstallments?: number; excludedTypes?: string[];
}) {
  const site = opts.siteUrl.replace(/\/$/, '');
  const back = (r: string) => `${site}/?pago=${r}&pedido=${order.id}`;
  const pref: Record<string, unknown> = {
    items: [{
      id: String(order.id),
      title: `Pedido RH-${order.number} · Rhea Supplements`,
      quantity: 1,
      unit_price: order.total_clp,   // CLP no usa decimales
      currency_id: 'CLP',
    }],
    external_reference: order.id,
    back_urls: { success: back('exito'), failure: back('fallo'), pending: back('pendiente') },
    auto_return: 'approved',
    notification_url: opts.notificationUrl,
    statement_descriptor: 'RHEA SUPPLEMENTS',
    payment_methods: {
      installments: Math.min(Math.max(opts.maxInstallments ?? 12, 1), 24),
      excluded_payment_types: (opts.excludedTypes ?? []).filter(Boolean).map((id) => ({ id })),
    },
  };
  if (opts.payerEmail) pref.payer = { email: opts.payerEmail };
  return pref;
}

function hex(buf: ArrayBuffer): string { return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join(''); }
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** Valida el encabezado x-signature de un aviso de Mercado Pago (HMAC-SHA256 con la "clave secreta" de Webhooks).
 *  Plantilla del mensaje firmado: "id:<data.id>;request-id:<x-request-id>;ts:<ts>;" (data.id en minúsculas). */
export async function verifyWebhookSignature(p: { xSignature: string | null; xRequestId: string | null; dataId: string | null; secret: string }): Promise<boolean> {
  if (!p.xSignature || !p.secret) return false;
  const parts = Object.fromEntries(p.xSignature.split(',').map((kv) => { const i = kv.indexOf('='); return [kv.slice(0, i).trim(), kv.slice(i + 1).trim()]; }));
  const ts = parts['ts'], v1 = parts['v1'];
  if (!ts || !v1) return false;
  let manifest = '';
  if (p.dataId) manifest += `id:${p.dataId.toLowerCase()};`;
  if (p.xRequestId) manifest += `request-id:${p.xRequestId};`;
  manifest += `ts:${ts};`;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(p.secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(manifest)));
  return safeEqual(sig, v1.toLowerCase());
}

export async function mpFetch(path: string, token: string, init: RequestInit = {}): Promise<Response> {
  return fetch(MP_API + path, {
    ...init,
    headers: { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
}
