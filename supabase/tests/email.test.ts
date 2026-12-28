// bun supabase/tests/email.test.ts  (no necesita red ni Deno: prueba solo las plantillas)
import { renderEmail, esc, clp } from '../functions/_shared/email.ts';
let ok = 0, bad = 0; const t = (n: string, c: boolean) => { c ? ok++ : (bad++, console.log('FALLA', n)); };
const o = { number: 1001, ship_name: 'Ana <script>', ship_address: 'Calle 1', ship_comuna: 'Providencia', ship_region: 'RM', total_clp: 21730, shipping_clp: 3000, discount_clp: 0,
  carrier: 'Starken', tracking_code: 'ABC123', tracking_url: 'https://seg.example/ABC123', boleta_folio: '99', boleta_url: 'https://b.example/99' };
const items = [{ name: 'Zinc <b>', qty: 2, unit_price_clp: 6820 }];
t('clp', clp(21730) === '$21.730' && clp(990) === '$990');
t('esc', esc('<a "x">&') === '&lt;a &quot;x&quot;&gt;&amp;');
for (const k of ['recibido', 'pagado', 'enviado', 'entregado', 'boleta'] as const) {
  const r = renderEmail(k, o, items, 'https://rheasupplements.cl/');
  t(k + ' asunto con RH-1001', r.subject.includes('RH-1001'));
  t(k + ' escapa HTML del cliente', !r.html.includes('<script>') && !r.html.includes('<b>') && r.html.includes('Ana &lt;script&gt;'.slice(0, 3)));
  t(k + ' trae total', r.html.includes('$21.730') && r.text.includes('$21.730'));
}
t('enviado incluye seguimiento', renderEmail('enviado', o, items, 'https://x.cl').html.includes('https://seg.example/ABC123'));
t('enlace no https se descarta', !renderEmail('enviado', { ...o, tracking_url: 'javascript:alert(1)' }, items, 'https://x.cl').html.includes('javascript:'));
t('boleta incluye folio y enlace', (() => { const h = renderEmail('boleta', o, items, 'https://x.cl').html; return h.includes('N° 99') && h.includes('https://b.example/99'); })());
console.log(`email: ${ok} ok, ${bad} con falla`); if (bad) process.exit(1);
