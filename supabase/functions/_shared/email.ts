// Correos transaccionales de pedidos. Proveedor: Resend (https://resend.com), por su API HTTP.
// Variables (Supabase → Edge Functions → Secrets):
//   RESEND_API_KEY   clave del proveedor (SECRETA)
//   MAIL_FROM        remitente verificado en el proveedor, ej.: Rhea Supplements <pedidos@rheasupplements.cl>
//   MAIL_REPLY_TO    (opcional) a dónde llegan las respuestas; por defecto rheasupplements@gmail.com
//   SITE_URL         dirección pública de la tienda
// Sin RESEND_API_KEY no se envía nada y no falla nada: queda registrado como "sin_proveedor".
export type Kind = 'recibido' | 'pagado' | 'enviado' | 'entregado' | 'boleta';

// deno-lint-ignore no-explicit-any
type Order = Record<string, any>;
type Item = { name: string; qty: number; unit_price_clp: number };

export const esc = (s: unknown): string =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const clp = (n: number): string => '$' + Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const code = (o: Order) => 'RH-' + o.number;
const safeUrl = (u: unknown): string | null => (typeof u === 'string' && /^https:\/\//.test(u) ? u : null);

export function renderEmail(kind: Kind, o: Order, items: Item[], siteUrl: string): { subject: string; html: string; text: string } {
  const site = siteUrl.replace(/\/$/, '');
  const name = String(o.ship_name ?? '').split(' ')[0] || 'hola';
  let title = '', lead = '', extra = '', extraText = '';
  const track = safeUrl(o.tracking_url), boleta = safeUrl(o.boleta_url);
  const btn = (href: string, label: string) =>
    `<p style="margin:22px 0"><a href="${esc(href)}" style="background:#0F2A44;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:700">${esc(label)}</a></p>`;
  switch (kind) {
    case 'recibido':
      title = `Recibimos tu pedido ${code(o)}`;
      lead = 'Tu pedido quedó registrado. Todavía falta el pago para que podamos prepararlo; si ya pagaste, la confirmación llegará en un correo aparte.';
      extra = btn(site, 'Ver mis pedidos'); extraText = `Ver mis pedidos: ${site}`; break;
    case 'pagado':
      title = `Pago confirmado · ${code(o)}`;
      lead = '¡Gracias por tu compra! Confirmamos tu pago y vamos a preparar tu pedido. Te avisaremos por correo cuando salga a despacho.'; break;
    case 'enviado':
      title = `Tu pedido ${code(o)} va en camino`;
      lead = `Despachamos tu pedido${o.carrier ? ' con ' + o.carrier : ''}.${o.tracking_code ? ' Código de seguimiento: ' + o.tracking_code + '.' : ''}`;
      if (track) { extra = btn(track, 'Seguir mi envío'); extraText = `Seguir mi envío: ${track}`; } break;
    case 'entregado':
      title = `Entregamos tu pedido ${code(o)}`;
      lead = 'Marcamos tu pedido como entregado. Si algo no llegó como esperabas, escríbenos y lo revisamos. Si te gustó, tu opinión ayuda a otras personas a elegir.';
      extra = btn(site + '#opiniones', 'Dejar mi opinión'); extraText = `Dejar mi opinión: ${site}#opiniones`; break;
    case 'boleta':
      title = `Tu boleta del pedido ${code(o)}`;
      lead = `Emitimos tu boleta${o.boleta_folio ? ' N° ' + o.boleta_folio : ''}.`;
      if (boleta) { extra = btn(boleta, 'Ver mi boleta'); extraText = `Ver mi boleta: ${boleta}`; } break;
  }
  const rows = items.map((i) =>
    `<tr><td style="padding:6px 0">${esc(i.qty)} × ${esc(i.name)}</td><td style="padding:6px 0;text-align:right">${clp(i.unit_price_clp * i.qty)}</td></tr>`).join('');
  const addr = [o.ship_address, o.ship_comuna, o.ship_region].filter(Boolean).join(', ');
  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#FFFCF4;font-family:Arial,Helvetica,sans-serif;color:#14263A">
<div style="max-width:560px;margin:0 auto;padding:28px 20px">
<p style="font-size:13px;letter-spacing:.14em;text-transform:uppercase;color:#2F5FD0;font-weight:700;margin:0 0 6px">Rhea Supplements</p>
<h1 style="font:400 26px Georgia,serif;margin:0 0 14px;color:#0F2A44">${esc(title)}</h1>
<p style="line-height:1.55">Hola ${esc(name)}, ${esc(lead)}</p>${extra}
<table style="width:100%;border-collapse:collapse;border-top:1px solid #dbe0e6;margin-top:10px">${rows}
<tr><td style="padding:6px 0;color:#5A6B7D">Envío</td><td style="text-align:right;color:#5A6B7D">${o.shipping_clp ? clp(o.shipping_clp) : 'Gratis'}</td></tr>
${o.discount_clp ? `<tr><td style="padding:6px 0;color:#5A6B7D">Descuento</td><td style="text-align:right;color:#5A6B7D">-${clp(o.discount_clp)}</td></tr>` : ''}
<tr><td style="padding:10px 0;border-top:1px solid #dbe0e6;font-weight:700">Total</td><td style="text-align:right;border-top:1px solid #dbe0e6;font-weight:700">${clp(o.total_clp)}</td></tr></table>
<p style="font-size:13px;color:#5A6B7D;line-height:1.5">Despacho a: ${esc(addr)}</p>
<p style="font-size:12px;color:#7A8999;margin-top:28px">¿Dudas? Responde este correo o escríbenos a rheasupplements@gmail.com. Atención de lunes a viernes, 09:00 a 18:00.</p>
</div></body></html>`;
  const text = `${title}\n\nHola ${name}, ${lead}\n\n` + items.map((i) => `${i.qty} x ${i.name}  ${clp(i.unit_price_clp * i.qty)}`).join('\n') +
    `\nTotal: ${clp(o.total_clp)}\nDespacho a: ${addr}\n${extraText ? '\n' + extraText + '\n' : ''}\nRhea Supplements · rheasupplements@gmail.com`;
  return { subject: title, html, text };
}

// deno-lint-ignore no-explicit-any
export async function sendOrderEmail(admin: any, orderId: string, kind: Kind): Promise<string> {
  const { data: o } = await admin.from('orders').select('*, order_items(name, qty, unit_price_clp)').eq('id', orderId).maybeSingle();
  if (!o) return 'pedido_no_existe';
  let to: string | null = o.email ?? null;
  if (!to) { const { data } = await admin.auth.admin.getUserById(o.user_id); to = data?.user?.email ?? null; }
  if (!to) return 'sin_correo';

  // Un correo de cada tipo por pedido: se reserva la fila antes de enviar.
  const ins = await admin.from('email_log').insert({ order_id: orderId, kind, to_email: to, result: 'enviando' });
  if (ins.error) {
    if (ins.error.code !== '23505') { console.error(ins.error); return 'error_registro'; }
    const { data: prev } = await admin.from('email_log').select('result').eq('order_id', orderId).eq('kind', kind).maybeSingle();
    if (prev?.result === 'enviado' || prev?.result === 'enviando') return 'ya_enviado';
    await admin.from('email_log').update({ result: 'enviando', to_email: to }).eq('order_id', orderId).eq('kind', kind);
  }
  const key = Deno.env.get('RESEND_API_KEY'), from = Deno.env.get('MAIL_FROM');
  let result: string;
  if (!key || !from) result = 'sin_proveedor';
  else {
    const { subject, html, text } = renderEmail(kind, o, o.order_items ?? [], Deno.env.get('SITE_URL') ?? '');
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to: [to], subject, html, text, reply_to: Deno.env.get('MAIL_REPLY_TO') ?? 'rheasupplements@gmail.com' }),
      });
      result = res.ok ? 'enviado' : `error_${res.status}`;
      if (!res.ok) console.error('Resend', res.status, await res.text());
    } catch (e) { console.error(e); result = 'error_red'; }
  }
  await admin.from('email_log').update({ result }).eq('order_id', orderId).eq('kind', kind);
  return result;
}
