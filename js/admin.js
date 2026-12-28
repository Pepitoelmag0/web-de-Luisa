/* Panel de administración: pedidos (estado, seguimiento, boleta) e inventario.
   La seguridad real está en la base de datos (funciones admin_* y RLS exigen is_admin()):
   esta pantalla solo muestra u oculta cosas. Sin innerHTML: todo texto entra como texto plano. */
(() => {
  'use strict';
  const B = window.RheaBackend, CAT = window.RHEA_CATALOG || [];
  const app = document.getElementById('app');
  const clp = n => '$' + Math.round(n).toLocaleString('es-CL');
  const fmt = d => d ? new Date(d).toLocaleString('es-CL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v);
    }
    kids.flat().forEach(c => { if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(c)); });
    return el;
  }
  const toastEl = h('div', { class: 'ad-toast', role: 'status' }); document.body.append(toastEl);
  let tt; const toast = (m, bad) => { toastEl.textContent = m; toastEl.className = 'ad-toast is-on' + (bad ? ' is-bad' : ''); clearTimeout(tt); tt = setTimeout(() => toastEl.className = 'ad-toast', 4200); };
  const FUL = { recibido: 'Recibido', preparando: 'Preparando', enviado: 'Enviado', entregado: 'Entregado' };
  const PAY = { pendiente_pago: 'Pendiente de pago', pagado: 'Pagado', rechazado: 'Rechazado', cancelado: 'Cancelado', reembolsado: 'Reembolsado' };

  let tab = 'pedidos', filter = 'despachar', query = '', orders = [], products = [], open = null;

  function login() {
    const note = h('p', { class: 'ad-note' });
    const f = h('form', { class: 'ad-card ad-login', onsubmit: async e => {
      e.preventDefault(); note.textContent = '';
      try { await B.signIn({ email: f.email.value.trim().toLowerCase(), password: f.password.value }); await start(); }
      catch (err) { note.textContent = err.message; }
    } },
      h('h1', { text: 'Ingreso al panel' }),
      h('label', {}, 'Correo', h('input', { name: 'email', type: 'email', required: true, autocomplete: 'username' })),
      h('label', {}, 'Contraseña', h('input', { name: 'password', type: 'password', required: true, autocomplete: 'current-password' })), note,
      h('button', { class: 'ad-btn', type: 'submit', text: 'Entrar' }));
    app.replaceChildren(f);
  }

  async function start() {
    document.querySelector('[data-demo]').hidden = B.mode !== 'local';
    await B.init();
    const u = B.user();
    document.querySelector('[data-user]').textContent = u ? u.email : '';
    const lo = document.querySelector('[data-logout]'); lo.hidden = !u;
    lo.onclick = async () => { await B.signOut(); location.reload(); };
    if (!u && B.mode !== 'local') return login();
    if (!(await B.isAdmin())) return app.replaceChildren(h('div', { class: 'ad-card' }, h('h1', { text: 'Sin permisos' }), h('p', { text: 'Esta cuenta no es de administración. Si debería serlo, hay que marcarla en la base de datos (ver README_PRODUCCION).' })));
    await load(); render();
  }
  async function load() { [orders, products] = await Promise.all([B.adminOrders(), B.adminProducts()]); }
  const reload = async () => { try { await load(); render(); } catch (e) { toast(e.message, true); } };

  function render() {
    const todo = orders.filter(o => o.status === 'pagado' && (o.fulfillment === 'recibido' || o.fulfillment === 'preparando')).length;
    const review = orders.filter(o => o.review).length;
    const sin = products.filter(p => p.stock === 0).length;
    app.replaceChildren(
      h('div', { class: 'ad-kpis' },
        kpi('Por despachar', todo, 'pagados sin enviar'), kpi('Pendientes de pago', orders.filter(o => o.status === 'pendiente_pago').length, 'esperando pago'),
        kpi('Requieren revisión', review, 'pago sin stock'), kpi('Productos agotados', sin, 'stock en 0', sin > 0)),
      h('nav', { class: 'ad-tabs' }, ['pedidos', 'inventario'].map(t => h('button', { type: 'button', class: t === tab ? 'is-on' : '', text: t === 'pedidos' ? 'Pedidos' : 'Inventario', onclick: () => { tab = t; render(); } }))),
      tab === 'pedidos' ? viewOrders() : viewStock());
  }
  const kpi = (a, n, b, warn) => h('div', { class: 'ad-kpi' + (warn ? ' is-warn' : '') }, h('strong', { text: String(n) }), h('span', { text: a }), h('small', { text: b }));

  function viewOrders() {
    const F = { despachar: o => o.status === 'pagado' && (o.fulfillment === 'recibido' || o.fulfillment === 'preparando'), pendientes: o => o.status === 'pendiente_pago',
      enviados: o => o.fulfillment === 'enviado' && o.status === 'pagado', todos: () => true };
    const q = query.toLowerCase();
    const list = orders.filter(F[filter]).filter(o => !q || [o.code, o.name, o.email, o.phone].join(' ').toLowerCase().includes(q));
    return h('section', {},
      h('div', { class: 'ad-bar' },
        h('div', { class: 'ad-chips' }, [['despachar', 'Por despachar'], ['pendientes', 'Pendientes de pago'], ['enviados', 'En camino'], ['todos', 'Todos']].map(([k, t]) =>
          h('button', { type: 'button', class: 'ad-chip' + (k === filter ? ' is-on' : ''), text: t, onclick: () => { filter = k; render(); } }))),
        h('input', { class: 'ad-search', type: 'search', placeholder: 'Buscar por pedido, nombre o correo', value: query, 'aria-label': 'Buscar pedidos',
          oninput: e => { query = e.target.value; const pos = e.target.selectionStart; render(); const el = document.querySelector('.ad-search'); el.focus(); el.setSelectionRange(pos, pos); } })),
      list.length ? list.map(orderCard) : h('p', { class: 'ad-muted', text: 'No hay pedidos en esta vista.' }));
  }

  function orderCard(o) {
    const isOpen = open === o.id;
    const head = h('button', { type: 'button', class: 'ad-order__head', 'aria-expanded': String(isOpen), onclick: () => { open = isOpen ? null : o.id; render(); } },
      h('strong', { text: o.code }), h('span', { text: fmt(o.date) }), h('span', { text: o.name || o.email || '' }), h('span', { class: 'ad-total', text: clp(o.total) }),
      h('span', { class: 'ad-badges' },
        h('i', { class: 'b b--' + o.status, text: PAY[o.status] || o.status }),
        o.status === 'pagado' ? h('i', { class: 'b b--f-' + o.fulfillment, text: FUL[o.fulfillment] }) : null,
        o.status === 'pagado' ? h('i', { class: 'b ' + (o.boletaStatus === 'emitida' ? 'b--ok' : 'b--warn'), text: o.boletaStatus === 'emitida' ? 'Boleta emitida' : 'Falta boleta' }) : null,
        o.review ? h('i', { class: 'b b--warn', text: 'Revisar' }) : null));
    const card = h('article', { class: 'ad-order' + (isOpen ? ' is-open' : '') }, head);
    if (!isOpen) return card;
    const f = h('form', { class: 'ad-form', onsubmit: async e => {
      e.preventDefault(); const btn = f.querySelector('[type=submit]'); btn.disabled = true;
      const v = n => (f.elements[n].value || '').trim();
      try {
        const res = await B.adminUpdateOrder({ order_id: o.id, fulfillment: v('fulfillment') !== o.fulfillment ? v('fulfillment') : undefined, carrier: v('carrier') || undefined,
          tracking_code: v('tracking_code') || undefined, tracking_url: v('tracking_url') || undefined, boleta_folio: v('boleta_folio') || undefined, boleta_url: v('boleta_url') || undefined });
        const sent = Object.entries(res.emails || {}).map(([k, r]) => `${k}: ${r === 'enviado' ? 'correo enviado' : r === 'sin_proveedor' ? 'correo NO enviado (falta configurar el proveedor)' : r}`);
        toast('Pedido actualizado.' + (sent.length ? ' ' + sent.join(' · ') : '')); await reload();
      } catch (err) { toast(err.message, true); btn.disabled = false; }
    } },
      h('div', { class: 'ad-grid' },
        info('Cliente', [o.name, o.email, o.phone].filter(Boolean).join(' · ')), info('Despacho', (o.address || '—') + (o.notes ? ' · Nota: ' + o.notes : '')),
        info('Productos', o.items.map(i => `${i.qty} × ${i.name}`).join(', ')), info('Pagado', o.paidAt ? fmt(o.paidAt) : '—')),
      o.status === 'pagado' || o.status === 'pendiente_pago' ? h('div', { class: 'ad-fields' },
        field('Estado de envío', h('select', { name: 'fulfillment', disabled: o.status !== 'pagado' }, Object.entries(FUL).map(([k, t]) => h('option', { value: k, selected: k === o.fulfillment, text: t })))),
        field('Transportista', h('input', { name: 'carrier', value: o.carrier || '', maxlength: 60, placeholder: 'Starken, Chilexpress, Correos…' })),
        field('Código de seguimiento', h('input', { name: 'tracking_code', value: o.trackingCode || '', maxlength: 60 })),
        field('Enlace de seguimiento (https)', h('input', { name: 'tracking_url', type: 'url', value: o.trackingUrl || '', placeholder: 'https://…' })),
        field('N° de boleta', h('input', { name: 'boleta_folio', value: o.boletaFolio || '', maxlength: 30 })),
        field('Enlace de la boleta (https)', h('input', { name: 'boleta_url', type: 'url', value: o.boletaUrl || '', placeholder: 'https://…' }))) : h('p', { class: 'ad-muted', text: 'Este pedido no admite cambios de envío.' }),
      h('div', { class: 'ad-actions' },
        o.status === 'pagado' ? h('button', { class: 'ad-btn', type: 'submit', text: 'Guardar y avisar al cliente' }) : null,
        o.status === 'pendiente_pago' ? h('button', { class: 'ad-btn ad-btn--ghost', type: 'button', text: 'Anular pedido (devuelve stock)', onclick: async () => {
          if (!confirm('¿Anular el pedido ' + o.code + '? Se devuelve el stock reservado.')) return;
          try { await B.adminCancelOrder(o.id); toast('Pedido anulado.'); await reload(); } catch (err) { toast(err.message, true); } } }) : null,
        B.mode === 'local' && o.status === 'pendiente_pago' ? h('button', { class: 'ad-btn ad-btn--sun', type: 'button', text: 'Marcar pagado (solo demo)', onclick: async () => {
          try { await B.adminUpdateOrder({ order_id: o.id, markPaid: true }); await reload(); } catch (err) { toast(err.message, true); } } }) : null),
      h('p', { class: 'ad-hint', text: 'Los correos de «Enviado», «Entregado» y «Boleta» se envían solos al guardar. Cada tipo de correo se envía una sola vez por pedido.' }));
    card.append(f); return card;
  }
  const info = (a, b) => h('div', {}, h('small', { text: a }), h('p', { text: b || '—' }));
  const field = (label, el) => h('label', { class: 'ad-field' }, h('span', { text: label }), el);

  function viewStock() {
    return h('section', { class: 'ad-card' },
      h('h2', { text: 'Inventario' }),
      h('p', { class: 'ad-muted', text: 'El stock se descuenta al crear el pedido y se devuelve si el pago se rechaza o el pedido vence (2 horas sin pagar). La web muestra «Agotado» en 0 y «Quedan pocas unidades» bajo el umbral.' }),
      h('table', { class: 'ad-table' }, h('thead', {}, h('tr', {}, ['Producto', 'Stock', 'Avisar con pocas desde', ''].map(t => h('th', { text: t })))),
        h('tbody', {}, products.map(p => {
          const s = h('input', { type: 'number', min: 0, max: 100000, value: p.stock, 'aria-label': 'Stock de ' + p.name }), l = h('input', { type: 'number', min: 0, max: 100000, value: p.low, 'aria-label': 'Umbral de ' + p.name });
          return h('tr', {}, h('td', { text: p.name }), h('td', {}, s), h('td', {}, l), h('td', {}, h('button', { class: 'ad-btn ad-btn--sm', type: 'button', text: 'Guardar', onclick: async () => {
            try { await B.adminSetStock(p.key, parseInt(s.value, 10), parseInt(l.value, 10)); toast(p.name + ': stock actualizado.'); await reload(); } catch (err) { toast(err.message, true); } } })));
        }))));
  }

  start().catch(e => { console.error(e); app.replaceChildren(h('p', { class: 'ad-note', text: (B.friendly ? B.friendly(e) : 'Ocurrió un problema.') })); });
})();
