/* ==========================================================================
   Tienda de Rhea: carrito, cuenta, pago, opiniones, boletín y contacto.
   Los datos van por js/backend.js: Supabase + Mercado Pago cuando hay claves en js/config.js;
   si no, modo demostración en el navegador (sin pagos reales).
   ========================================================================== */
(() => {
  'use strict';

  /* ---------- utilidades ---------- */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const CAT = window.RHEA_CATALOG || [];
  const CFG = Object.assign({ freeShippingFrom: 40000, couponPct: 15 }, window.RHEA_SHOP);
  const B = window.RheaBackend;
  const LIVE = B.mode === 'supabase';
  const clp = n => '$' + Math.round(n).toLocaleString('es-CL');
  const find = key => CAT.find(p => p.key === key);
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const FLOW = [['recibido', 'Recibido'], ['pagado', 'Pagado'], ['preparando', 'Preparando'], ['enviado', 'Enviado'], ['entregado', 'Entregado']];
  const fdate = d => d ? new Date(d).toLocaleDateString('es-CL', { day: 'numeric', month: 'short' }) : '';
  const safeHttps = u => (typeof u === 'string' && /^https:\/\//.test(u)) ? u : null;
  /* Línea de tiempo del pedido (como en las grandes tiendas): en qué paso va y cuándo ocurrió cada uno. */
  function timeline(o) {
    if (o.status === 'cancelado' || o.status === 'rechazado')
      return h('p', { class: 'track__alert', text: o.status === 'rechazado' ? 'El pago fue rechazado. Puedes intentar pagar de nuevo.' : 'Este pedido fue cancelado.' });
    const paid = o.status === 'pagado' || o.status === 'reembolsado';
    const f = o.fulfillment || 'recibido', idx = { recibido: 0, preparando: 2, enviado: 3, entregado: 4 }[f];
    const reached = i => i === 0 || (i === 1 ? paid : paid && i <= idx);
    const when = [o.date, o.paidAt, null, o.shippedAt, o.deliveredAt];
    let cur = 0; FLOW.forEach((_, i) => { if (reached(i)) cur = i; });
    return h('ol', { class: 'track', 'aria-label': 'Estado del pedido' }, FLOW.map(([k, label], i) =>
      h('li', { class: 'track__step' + (reached(i) ? ' is-done' : '') + (i === cur ? ' is-now' : ''), 'aria-current': i === cur ? 'step' : null },
        h('span', { class: 'track__dot', 'aria-hidden': 'true' }), h('span', { class: 'track__label', text: label }), h('span', { class: 'track__date', text: reached(i) ? fdate(when[i]) : '' }))));
  }
  const STATE = { pendiente_pago: 'Pendiente de pago', pagado: 'Pagado', rechazado: 'Pago rechazado', cancelado: 'Cancelado', reembolsado: 'Reembolsado' };

  /* Crea elementos sin innerHTML: todo texto de usuarios entra como texto plano (sin riesgo de XSS). */
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
    return el;
  }
  const store = {
    get(k, d) { try { const v = localStorage.getItem('rhea.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('rhea.' + k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  };
  const setNote = (el, text, kind) => { if (!el) return; el.textContent = text; el.className = 'form-note' + (kind ? ' is-' + kind : ''); };
  function busy(btn, on, label) { if (!btn) return; btn.disabled = on; if (label) btn.dataset.label = btn.dataset.label || btn.textContent; btn.textContent = on ? label : (btn.dataset.label || btn.textContent); }

  /* ---------- aviso emergente ---------- */
  const toastEl = $('[data-toast]'); let toastT = 0;
  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg; toastEl.classList.add('is-on');
    clearTimeout(toastT); toastT = setTimeout(() => toastEl.classList.remove('is-on'), 3200);
  }

  /* ---------- diálogos ---------- */
  const dlg = { cart: $('#cart'), account: $('#account'), checkout: $('#checkout'), product: $('#product') };
  const anyOpen = () => Object.values(dlg).some(x => x && x.open);
  function openDlg(d) {
    if (!d) return;
    Object.values(dlg).forEach(x => x && x !== d && x.open && close(x));
    if (d.open) return;
    if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
    document.documentElement.style.overflow = 'hidden';
  }
  function close(d) {
    if (typeof d.close === 'function') d.close(); else d.removeAttribute('open');
    if (!anyOpen()) document.documentElement.style.overflow = '';
  }
  Object.values(dlg).forEach(d => {
    if (!d) return;
    d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) close(d); });
    d.addEventListener('close', () => { if (!anyOpen()) document.documentElement.style.overflow = ''; });
  });

  /* ==========================================================================
     CARRITO
     ========================================================================== */
  let cart = (store.get('cart', []) || []).filter(l => find(l.key) && l.qty > 0);
  const saveCart = () => store.set('cart', cart);
  const count = () => cart.reduce((n, l) => n + l.qty, 0);
  const subtotal = () => cart.reduce((n, l) => n + l.qty * find(l.key).price, 0);

  /* Disponibilidad (stock): la cantidad exacta es privada; el sitio solo sabe si hay y si quedan pocas. */
  let stockInfo = {};
  const soldOut = key => !!(stockInfo[key] && stockInfo[key].available === false);
  function applyStock() {
    CAT.forEach(p => {
      const st = stockInfo[p.key]; if (!st) return;
      $$(`[data-add="${p.key}"]`).forEach(b => {
        if (!b.dataset.label) b.dataset.label = b.textContent;
        b.disabled = !st.available; b.textContent = st.available ? b.dataset.label : 'Agotado';
      });
      const li = $(`#p-${p.key}`);
      if (li) {
        let tag = li.querySelector('.stock-tag');
        if (!tag) { tag = h('span', { class: 'stock-tag' }); li.append(tag); }
        tag.hidden = st.available && !st.low;
        tag.dataset.kind = st.available ? 'low' : 'out';
        tag.textContent = st.available ? 'Quedan pocas unidades' : 'Agotado por ahora';
      }
    });
    const box = $('#product');
    if (box && box.open && box.dataset.key) {
      const st = stockInfo[box.dataset.key];
      const note = $('.pv__stock', box); if (note) { note.hidden = !(st && (st.low || !st.available)); note.textContent = st && !st.available ? 'Agotado por ahora' : 'Quedan pocas unidades'; }
    }
  }
  async function syncStock() {
    try { stockInfo = (await B.loadStatus()) || {}; applyStock(); } catch (e) { /* sin conexión: se deja todo disponible */ }
  }

  function addToCart(key, qty = 1) {
    if (!find(key)) return;
    if (soldOut(key)) { toast('Ese producto está agotado por ahora.'); return; }
    const line = cart.find(l => l.key === key);
    if (line) line.qty = Math.min(99, line.qty + qty); else cart.push({ key, qty });
    saveCart(); renderCart();
  }
  function setQty(key, qty) { cart = cart.map(l => l.key === key ? { ...l, qty } : l).filter(l => l.qty > 0); saveCart(); renderCart(); }

  /* Estimación en pantalla. El total definitivo lo calcula el servidor al crear el pedido. */
  const couponActive = () => !!store.get('coupon', false) && !store.get('purchased', false);
  function totals() {
    const sub = subtotal();
    const off = couponActive() ? Math.round(sub * CFG.couponPct / 100) : 0;
    return { sub, off, free: sub - off >= CFG.freeShippingFrom, total: sub - off };
  }
  function summary(t, shipText) {
    const rows = [h('dt', { text: 'Subtotal' }), h('dd', { text: clp(t.sub) })];
    if (t.off) rows.push(h('dt', { class: 'off', text: `Cupón de bienvenida (${CFG.couponPct}%)` }), h('dd', { class: 'off', text: '−' + clp(t.off) }));
    rows.push(h('dt', { text: 'Envío' }), h('dd', { text: shipText || (t.free ? 'Gratis' : 'Se calcula al pagar') }));
    rows.push(h('dt', { class: 'total', text: 'Total' }), h('dd', { class: 'total', text: clp(t.total) }));
    return h('dl', { class: 'sum' }, rows);
  }

  function renderCart() {
    const n = count();
    $$('[data-cart-count]').forEach(el => { el.textContent = n; });
    const body = $('[data-cart-body]'), foot = $('[data-cart-foot]');
    if (!body || !foot) return;
    body.replaceChildren(); foot.replaceChildren();
    if (!cart.length) {
      body.append(h('div', { class: 'empty' }, h('strong', { text: 'Tu carrito está vacío' }), 'Agrega productos desde la mesa o desde la línea completa.'));
      foot.append(h('button', { type: 'button', class: 'btn btn--ghost btn--block', 'data-close': '', text: 'Seguir mirando' }));
      return;
    }
    cart.forEach(l => {
      const p = find(l.key);
      body.append(h('div', { class: 'line' },
        h('img', { src: p.img, alt: '', width: 68, height: 88 }),
        h('div', {},
          h('p', { class: 'line__name', text: p.name }),
          h('p', { class: 'line__detail', text: p.detail }),
          h('div', {},
            h('span', { class: 'qty' },
              h('button', { type: 'button', 'aria-label': `Quitar una unidad de ${p.name}`, text: '−', onclick: () => setQty(l.key, l.qty - 1) }),
              h('output', { 'aria-label': 'Cantidad', text: String(l.qty) }),
              h('button', { type: 'button', 'aria-label': `Agregar una unidad de ${p.name}`, text: '+', onclick: () => setQty(l.key, Math.min(99, l.qty + 1)) })),
            h('button', { type: 'button', class: 'line__rm', text: 'Quitar', onclick: () => setQty(l.key, 0) }))),
        h('p', { class: 'line__price', text: clp(p.price * l.qty) })));
    });
    const t = totals();
    foot.append(summary(t));
    if (!t.free) foot.append(h('p', { class: 'fine', text: `Te faltan ${clp(CFG.freeShippingFrom - t.total)} para el envío gratis.` }));
    foot.append(
      h('p', { class: 'fine', text: 'El total final se confirma al pagar. Si corresponde, el descuento del Combo Duo se aplica en ese paso.' }),
      h('button', { type: 'button', class: 'btn btn--sun btn--block', text: 'Ir a pagar', onclick: startCheckout }),
      h('button', { type: 'button', class: 'btn btn--ghost btn--block', 'data-close': '', text: 'Seguir comprando' }));
  }

  /* ==========================================================================
     CUENTA
     ========================================================================== */
  let authTab = 'login', afterLogin = null;
  const currentUser = () => B.user();
  function renderAccountLabel() { const u = currentUser(); $$('[data-account-label]').forEach(el => { el.textContent = u ? u.name.split(' ')[0] : 'Ingresar'; }); }
  function field(id, label, attrs = {}) { return h('div', { class: 'field' }, h('label', { for: id, text: label }), h('input', { id, name: id, ...attrs })); }
  const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

  function renderAccount(msg) {
    const body = $('[data-account-body]'); if (!body) return;
    body.replaceChildren();
    if (authTab === 'newpass') { renderNewPassword(body); return; }
    const u = currentUser();
    if (u) { renderProfile(body, u); return; }

    const note = h('p', { class: 'form-note', role: 'alert' });
    if (msg) setNote(note, msg);
    const form = h('form', { novalidate: true });
    const submitBtn = h('button', { type: 'submit', class: 'btn btn--block' });

    if (authTab === 'reset') {
      form.append(h('p', { class: 'fine', text: 'Te enviaremos un enlace para crear una contraseña nueva.' }),
        field('ac-email', 'Correo', { type: 'email', required: true, autocomplete: 'email' }), submitBtn, note,
        h('button', { type: 'button', class: 'linkbtn', text: '← Volver a ingresar', onclick: () => { authTab = 'login'; renderAccount(); } }));
      submitBtn.textContent = 'Enviar enlace';
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const email = form.elements['ac-email'].value.trim().toLowerCase();
        if (!EMAIL_RE.test(email)) return setNote(note, 'Revisa el correo.', 'error');
        busy(submitBtn, true, 'Enviando…');
        try { await B.resetPassword(email); setNote(note, 'Si existe una cuenta con ese correo, te enviamos el enlace. Revisa también la carpeta de spam.', 'ok'); }
        catch (err) { setNote(note, err.message, 'error'); }
        busy(submitBtn, false);
      });
      body.append(form); return;
    }

    const tabs = h('div', { class: 'tabs', role: 'tablist' },
      ...[['login', 'Ingresar'], ['register', 'Crear cuenta']].map(([k, t]) =>
        h('button', { type: 'button', role: 'tab', 'aria-selected': String(authTab === k), text: t, onclick: () => { authTab = k; renderAccount(); } })));
    if (authTab === 'register') form.append(field('ac-name', 'Nombre y apellido', { type: 'text', required: true, autocomplete: 'name', maxlength: 80 }));
    form.append(
      field('ac-email', 'Correo', { type: 'email', required: true, autocomplete: 'email' }),
      field('ac-pass', 'Contraseña' + (authTab === 'register' ? ' (mínimo 8 caracteres)' : ''), { type: 'password', required: true, autocomplete: authTab === 'register' ? 'new-password' : 'current-password', minlength: 8 }));
    if (authTab === 'register') form.append(h('label', { class: 'check' },
      h('input', { type: 'checkbox', id: 'ac-terms', name: 'ac-terms' }),
      h('span', {}, 'Acepto los ', h('a', { href: 'terminos.html', target: '_blank', rel: 'noopener', text: 'términos y condiciones' }), ' y la ', h('a', { href: 'privacidad.html', target: '_blank', rel: 'noopener', text: 'política de privacidad' }), '.')));
    submitBtn.textContent = authTab === 'register' ? 'Crear cuenta' : 'Ingresar';
    form.append(submitBtn, note);
    if (authTab === 'login' && LIVE) form.append(h('button', { type: 'button', class: 'linkbtn', text: '¿Olvidaste tu contraseña?', onclick: () => { authTab = 'reset'; renderAccount(); } }));

    form.addEventListener('submit', async e => {
      e.preventDefault();
      const email = form.elements['ac-email'].value.trim().toLowerCase();
      const pw = form.elements['ac-pass'].value;
      if (!EMAIL_RE.test(email)) return setNote(note, 'Revisa el correo.', 'error');
      if (pw.length < 8) return setNote(note, 'La contraseña debe tener al menos 8 caracteres.', 'error');
      busy(submitBtn, true, 'Un momento…');
      try {
        if (authTab === 'register') {
          const name = form.elements['ac-name'].value.trim();
          if (name.length < 2) throw new Error('Escribe tu nombre.');
          if (!form.elements['ac-terms'].checked) throw new Error('Debes aceptar los términos y la política de privacidad.');
          const r = await B.signUp({ name, email, password: pw });
          if (r.needsConfirm) { authTab = 'login'; renderAccount(); const n2 = $('[data-account-body]'); n2.prepend(h('p', { class: 'demo-note', role: 'status', text: `Te enviamos un correo a ${email}. Confirma tu cuenta con el enlace y luego ingresa.` })); busy(submitBtn, false); return; }
          toast('Cuenta creada. ¡Bienvenida/o, ' + name.split(' ')[0] + '!');
        } else {
          await B.signIn({ email, password: pw });
          toast('Sesión iniciada.');
        }
        afterAuth();
      } catch (err) { setNote(note, err.message, 'error'); busy(submitBtn, false); }
    });

    if (!LIVE) body.append(h('p', { class: 'demo-note', text: 'Modo demostración: tu cuenta se guarda solo en este navegador.' }));
    body.append(tabs, form);
  }

  function afterAuth() {
    renderAccountLabel(); renderCart(); prefillReview();
    if (afterLogin) { const f = afterLogin; afterLogin = null; f(); } else renderAccount();
  }

  function renderNewPassword(body) {
    const note = h('p', { class: 'form-note', role: 'alert' });
    const btn = h('button', { type: 'submit', class: 'btn btn--block', text: 'Guardar contraseña' });
    const form = h('form', { novalidate: true },
      h('p', { class: 'fine', text: 'Crea tu nueva contraseña.' }),
      field('np-pass', 'Nueva contraseña (mínimo 8 caracteres)', { type: 'password', required: true, autocomplete: 'new-password', minlength: 8 }), btn, note);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const pw = form.elements['np-pass'].value;
      if (pw.length < 8) return setNote(note, 'La contraseña debe tener al menos 8 caracteres.', 'error');
      busy(btn, true, 'Guardando…');
      try { await B.updatePassword(pw); toast('Contraseña actualizada.'); authTab = 'login'; renderAccount(); }
      catch (err) { setNote(note, err.message, 'error'); busy(btn, false); }
    });
    body.append(form);
  }

  async function renderProfile(body, u) {
    body.append(h('p', {}, 'Sesión iniciada como ', h('strong', { text: u.name }), ' (' + u.email + ').'), h('h3', { text: 'Mis pedidos' }));
    const holder = h('div', {}, h('p', { class: 'fine', text: 'Cargando…' })); body.append(holder);
    body.append(h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn btn--ghost', text: 'Cerrar sesión', onclick: async () => { await B.signOut(); renderAccountLabel(); renderCart(); renderAccount(); toast('Sesión cerrada.'); } })));
    try {
      const orders = await B.listOrders();
      holder.replaceChildren();
      if (orders.some(o => o.status === 'pagado' || o.status === 'reembolsado')) store.set('purchased', true);
      if (!orders.length) holder.append(h('p', { class: 'fine', text: 'Todavía no tienes pedidos.' }));
      orders.forEach(o => holder.append(h('div', { class: 'order' },
        h('div', { class: 'order__top' }, h('span', { text: o.code }), h('span', { class: 'order__state', text: STATE[o.status] || o.status })),
        h('p', { text: new Date(o.date).toLocaleDateString('es-CL', { day: 'numeric', month: 'long', year: 'numeric' }) + ' · ' + clp(o.total) }),
        h('p', { text: o.items.map(i => `${i.qty} × ${i.name}`).join(', ') }),
        timeline(o),
        (o.fulfillment === 'enviado' || o.fulfillment === 'entregado') && (o.carrier || o.trackingCode)
          ? h('p', { class: 'track__ship' }, 'Envío con ', h('strong', { text: o.carrier || 'transportista' }), o.trackingCode ? ' · código ' + o.trackingCode : '',
              safeHttps(o.trackingUrl) ? h('span', {}, ' · ', h('a', { href: safeHttps(o.trackingUrl), target: '_blank', rel: 'noopener noreferrer', text: 'Seguir mi envío' })) : null) : null,
        o.boletaStatus === 'emitida'
          ? h('p', { class: 'track__ship' }, 'Boleta' + (o.boletaFolio ? ' N° ' + o.boletaFolio : '') + ' emitida',
              safeHttps(o.boletaUrl) ? h('span', {}, ' · ', h('a', { href: safeHttps(o.boletaUrl), target: '_blank', rel: 'noopener noreferrer', text: 'Ver boleta' })) : null)
          : (o.status === 'pagado' ? h('p', { class: 'track__ship', text: 'Boleta: la recibirás por correo una vez emitida.' }) : null),
        LIVE && (o.status === 'pendiente_pago' || o.status === 'rechazado')
          ? h('button', { type: 'button', class: 'btn btn--sm btn--sun', style: 'margin-top:.6rem', text: 'Pagar ahora', onclick: e => payExisting(o.id, e.currentTarget) }) : null)));
    } catch (err) { holder.replaceChildren(h('p', { class: 'form-note is-error', text: err.message })); }
  }

  /* ==========================================================================
     PAGO
     ========================================================================== */
  const REGIONES = ['Arica y Parinacota', 'Tarapacá', 'Antofagasta', 'Atacama', 'Coquimbo', 'Valparaíso', 'Región Metropolitana', "O'Higgins", 'Maule', 'Ñuble', 'Biobío', 'La Araucanía', 'Los Ríos', 'Los Lagos', 'Aysén', 'Magallanes'];
  let ship = null, pending = null, termsOk = false;      // pending: pedido ya creado en el servidor (con su total definitivo)

  function startCheckout() {
    if (!cart.length) return;
    pending = null;
    if (!currentUser()) {
      authTab = 'login';
      afterLogin = () => { renderCheckout(1); openDlg(dlg.checkout); };
      renderAccount('Inicia sesión o crea tu cuenta para registrar el pedido.');
      openDlg(dlg.account); return;
    }
    renderCheckout(1); openDlg(dlg.checkout);
  }
  const steps = n => h('ol', { class: 'steps' }, ['1 · Envío', '2 · Pago', '3 · Listo'].map((t, i) => h('li', { class: i + 1 <= n ? 'is-on' : '', text: t })));

  async function payExisting(orderId, btn) {
    busy(btn, true, 'Abriendo Mercado Pago…');
    try { location.href = await B.startPayment(orderId); }
    catch (err) { busy(btn, false); toast(err.message); }
  }

  function renderCheckout(step, order) {
    const body = $('[data-checkout-body]'); if (!body) return;
    body.replaceChildren(steps(step));
    const u = currentUser();

    if (step === 1) {
      const s = ship || { name: u.name, phone: '', address: '', comuna: '', region: 'Región Metropolitana', notes: '' };
      const f = h('form', { novalidate: true },
        h('div', { class: 'field-row' },
          field('co-name', 'Nombre de quien recibe', { type: 'text', required: true, value: s.name, autocomplete: 'name' }),
          field('co-phone', 'Teléfono', { type: 'tel', required: true, value: s.phone, autocomplete: 'tel' })),
        field('co-address', 'Dirección (calle y número)', { type: 'text', required: true, value: s.address, autocomplete: 'street-address' }),
        h('div', { class: 'field-row' },
          field('co-comuna', 'Comuna', { type: 'text', required: true, value: s.comuna }),
          h('div', { class: 'field' }, h('label', { for: 'co-region', text: 'Región' }),
            h('select', { id: 'co-region', name: 'co-region' }, REGIONES.map(r => h('option', { value: r, selected: r === s.region, text: r }))))),
        h('div', { class: 'field' }, h('label', { for: 'co-notes', text: 'Indicaciones (opcional)' }), h('textarea', { id: 'co-notes', rows: 2, maxlength: 200, text: s.notes })),
        summary(totals()),
        h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'btn', text: 'Continuar al pago' })),
        h('p', { class: 'form-note', role: 'alert' }));
      f.addEventListener('submit', e => {
        e.preventDefault();
        const g = id => f.elements[id].value.trim();
        if (!g('co-name') || !g('co-phone') || !g('co-address') || !g('co-comuna')) return setNote($('.form-note', f), 'Completa los datos de envío.', 'error');
        ship = { name: g('co-name'), phone: g('co-phone'), address: g('co-address'), comuna: g('co-comuna'), region: f.elements['co-region'].value, notes: g('co-notes') };
        pending = null; renderCheckout(2);
      });
      body.append(f); return;
    }

    if (step === 2) {
      const t = totals();
      const note = h('p', { class: 'form-note', role: 'alert' });
      const terms = h('input', { type: 'checkbox', id: 'co-terms', checked: termsOk, onchange: e => { termsOk = e.target.checked; } });
      const payBtn = h('button', { type: 'button', class: 'btn btn--sun', text: pending ? `Pagar ${clp(pending.total)}` : (LIVE ? 'Pagar con Mercado Pago' : 'Registrar pedido') });

      if (LIVE) {
        body.append(h('div', { class: 'pay-box' },
          h('h4', { text: 'Pago seguro con Mercado Pago' }),
          h('p', { text: 'Al continuar te llevamos al sitio de Mercado Pago para pagar con los medios habilitados por la tienda. Los datos de tu tarjeta los ingresas allá: nunca pasan por esta web.' })));
      } else {
        body.append(h('div', { class: 'pay-placeholder' },
          h('h4', { text: 'Pago en línea: próximamente' }),
          h('p', { text: 'Esta es una vista de demostración. Puedes registrar tu pedido y quedará como «Pendiente de pago».' }),
          h('div', { class: 'pay-methods', 'aria-label': 'Medios de pago previstos' }, ['Mercado Pago', 'Transferencia bancaria', 'Tarjeta de débito o crédito'].map(x => h('span', { text: x })))));
      }
      body.append(h('p', { class: 'fine', text: `Envío a: ${ship.address}, ${ship.comuna}, ${ship.region}.` }));
      if (pending) {
        const d = pending.discount ? h('dt', { class: 'off', text: pending.coupon ? `Cupón de bienvenida (${CFG.couponPct}%)` : 'Descuento' }) : null;
        body.append(h('p', { class: 'demo-note', role: 'status', text: 'Estos son los valores confirmados por la tienda para tu pedido.' }),
          h('dl', { class: 'sum' },
            h('dt', { text: 'Subtotal' }), h('dd', { text: clp(pending.subtotal) }),
            d, d && h('dd', { class: 'off', text: '−' + clp(pending.discount) }),
            h('dt', { text: 'Envío' }), h('dd', { text: pending.shipping ? clp(pending.shipping) : 'Gratis' }),
            h('dt', { class: 'total', text: 'Total' }), h('dd', { class: 'total', text: clp(pending.total) })));
      } else body.append(summary(t));

      if (LIVE) body.append(h('label', { class: 'check' }, terms, h('span', {}, 'Acepto los ', h('a', { href: 'terminos.html', target: '_blank', rel: 'noopener', text: 'términos y condiciones' }), '.')));
      body.append(h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn btn--ghost', text: 'Volver', onclick: () => { pending = null; renderCheckout(1); } }), payBtn), note);

      payBtn.addEventListener('click', async () => {
        if (LIVE && !terms.checked) return setNote(note, 'Acepta los términos y condiciones para continuar.', 'error');
        busy(payBtn, true, 'Un momento…'); setNote(note, '');
        try {
          if (!pending) {
            const o = await B.createOrder({ items: cart.map(l => ({ key: l.key, qty: l.qty })), ship });
            pending = o;
            if (!LIVE) { store.set('purchased', true); cart = []; saveCart(); renderCart(); renderCheckout(3, { id: 'RH-' + o.number, email: u.email }); return; }
            // si el total confirmado difiere de la estimación, se muestra antes de pagar
            if (o.total !== t.total || o.discount !== t.off) { renderCheckout(2); return; }
          }
          const url = await B.startPayment(pending.id);
          cart = []; saveCart(); renderCart();        // el pedido ya existe: si algo falla se paga desde «Mis pedidos»
          location.href = url;
        } catch (err) { busy(payBtn, false); setNote(note, err.message, 'error'); }
      });
      return;
    }

    body.replaceChildren(steps(3),
      h('div', { class: 'empty' }, h('strong', { text: 'Pedido registrado' }),
        `Tu pedido ${order.id} quedó como «Pendiente de pago». Puedes verlo en tu cuenta. Te contactaremos a ${order.email} cuando el pago esté habilitado.`),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', 'data-close': '', text: 'Cerrar' })));
  }

  /* Regreso desde Mercado Pago: ?pago=exito|fallo|pendiente&pedido=<uuid>.
     El parámetro de la URL NO prueba nada: el estado real se consulta al servidor. */
  async function handleReturn() {
    const q = new URLSearchParams(location.search), r = q.get('pago'), id = q.get('pedido');
    if (!r || !id || !UUID.test(id)) return;
    history.replaceState(null, '', location.pathname + location.hash);
    const body = $('[data-checkout-body]'); if (!body) return;
    body.replaceChildren(h('p', { class: 'fine', role: 'status', text: 'Confirmando tu pago…' }));
    openDlg(dlg.checkout);
    if (!currentUser()) {
      body.replaceChildren(h('div', { class: 'empty' }, h('strong', { text: 'Inicia sesión para ver tu pedido' }), 'Así podemos mostrarte el estado de tu pago.'),
        h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', text: 'Ingresar', onclick: () => { authTab = 'login'; afterLogin = () => handleReturnStatus(id, r); renderAccount(); openDlg(dlg.account); } })));
      return;
    }
    handleReturnStatus(id, r);
  }
  async function handleReturnStatus(id, r) {
    openDlg(dlg.checkout);
    const body = $('[data-checkout-body]');
    body.replaceChildren(h('p', { class: 'fine', role: 'status', text: 'Confirmando tu pago…' }));
    let status;
    try { status = await B.syncPayment(id); } catch (err) { body.replaceChildren(h('p', { class: 'form-note is-error', text: err.message })); return; }
    const closeBtn = h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', 'data-close': '', text: 'Cerrar' }));
    if (status === 'pagado') {
      store.set('purchased', true);
      body.replaceChildren(h('div', { class: 'empty' }, h('strong', { text: '¡Pago recibido!' }), 'Gracias por tu compra. Puedes ver el detalle en «Mis pedidos». Te escribiremos por correo con novedades de tu envío.'), closeBtn);
    } else if (status === 'rechazado' || status === 'cancelado' || (status === 'pendiente_pago' && r === 'fallo')) {
      body.replaceChildren(h('div', { class: 'empty' }, h('strong', { text: 'El pago no se completó' }), 'Mercado Pago no pudo completar el pago. Puedes intentarlo de nuevo, con el mismo u otro medio.'),
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'btn btn--sun', text: 'Reintentar pago', onclick: e => payExisting(id, e.currentTarget) }),
          h('button', { type: 'button', class: 'btn btn--ghost', 'data-close': '', text: 'Cerrar' })));
    } else {
      // Mercado Pago aún no avisó (o el pago está en revisión): NO se debe pagar de nuevo.
      body.replaceChildren(h('div', { class: 'empty' }, h('strong', { text: 'Estamos confirmando tu pago' }),
        'Si ya pagaste, no es necesario que pagues otra vez: la confirmación puede tardar unos minutos y aparecerá en «Mis pedidos». Si pasa más de una hora, escríbenos a rheasupplements@gmail.com con el número de tu pedido.'), closeBtn);
    }
  }

  /* ==========================================================================
     OPINIONES
     ========================================================================== */
  const reviewList = $('[data-review-list]'), reviewForm = $('[data-review-form]');
  const COLORS = { 'Zinc': '#6EC1F5', 'Vitamina E': '#D8E75C', 'Vitamina D3': '#F7CB43', 'Citrato de potasio': '#F2A2B2', 'Complejo B': '#63D6B2' };
  function reviewItem(r, fresh) {
    const li = h('li', { class: fresh ? 'voices__new' : '', style: `--c:${COLORS[r.product] || '#7A2E8E'}` });
    if (r.rating) li.append(h('p', { class: 'voices__stars', role: 'img', 'aria-label': r.rating + ' de 5 estrellas', text: '★'.repeat(r.rating) + '☆'.repeat(5 - r.rating) }));
    li.append(
      h('p', { class: r.rating ? 'voices__text' : 'voices__result', text: r.text }),
      h('p', { class: 'voices__who' }, h('strong', { text: r.name }), ' · ', h('time', { datetime: new Date(r.date).toISOString().slice(0, 10), text: new Date(r.date).toLocaleDateString('es-CL', { day: 'numeric', month: 'short', year: 'numeric' }) }), ' · ' + r.product));
    return li;
  }
  function updateReviewCount() { const el = $('[data-review-count]'); if (!el || !reviewList) return; const n = reviewList.children.length; el.textContent = n + (n === 1 ? ' opinión' : ' opiniones'); }
  function prefillReview() { const u = currentUser(), n = $('#rv-name'); if (u && n && !n.value) n.value = u.name; }

  async function initReviews() {
    if (!reviewList || !reviewForm) return;
    try {
      const list = await B.listReviews();
      if (LIVE && list.length) reviewList.replaceChildren(...list.map(r => reviewItem(r)));
      else if (!LIVE) [...list].reverse().forEach(r => reviewList.prepend(reviewItem(r)));
    } catch (e) { /* se mantienen las opiniones del HTML */ }
    updateReviewCount(); prefillReview();
    reviewForm.addEventListener('submit', async e => {
      e.preventDefault();
      const note = $('[data-review-note]', reviewForm), btn = $('button[type=submit]', reviewForm), f = reviewForm.elements;
      const rating = +(reviewForm.querySelector('input[name="rating"]:checked') || {}).value;
      const r = { name: f.name.value.trim().slice(0, 60), product: f.product.value, rating, text: f.text.value.trim().slice(0, 500) };
      if (!r.name || !r.product || !rating || r.text.length < 8) return setNote(note, 'Completa tu nombre, producto, puntuación y una opinión de al menos 8 caracteres.', 'error');
      if (LIVE && !currentUser()) { authTab = 'login'; afterLogin = null; renderAccount('Ingresa para publicar tu opinión (así evitamos el spam).'); openDlg(dlg.account); return; }
      busy(btn, true, 'Enviando…');
      try {
        const res = await B.addReview(r);
        if (!res.pending) { reviewList.prepend(reviewItem({ ...r, date: Date.now() }, true)); updateReviewCount(); }
        reviewForm.reset(); prefillReview();
        setNote(note, res.pending ? 'Gracias. Tu opinión se publicará una vez que la revisemos.' : 'Gracias por tu opinión. En modo demostración se muestra solo en este navegador.', 'ok');
      } catch (err) { setNote(note, err.message, 'error'); }
      busy(btn, false);
    });
  }

  /* ==========================================================================
     BOLETÍN Y CONTACTO
     ========================================================================== */
  const news = $('[data-newsletter]');
  if (news) news.addEventListener('submit', async e => {
    e.preventDefault();
    const email = news.elements.email.value.trim().toLowerCase(), note = $('[data-news-note]', news), btn = $('button', news);
    busy(btn, true, 'Enviando…');
    try {
      await B.subscribe(email); store.set('coupon', true);
      note.textContent = `Listo. Tu ${CFG.couponPct}% de descuento se aplicará automáticamente en tu primera compra, al crear tu cuenta con este mismo correo.`;
      news.reset(); renderCart();
    } catch (err) { note.textContent = err.message; }
    busy(btn, false);
  });

  const contact = $('[data-contact]');
  if (contact) contact.addEventListener('submit', async e => {
    e.preventDefault();
    const f = contact.elements, btn = $('button', contact);
    busy(btn, true, 'Enviando…');
    try {
      await B.sendContact({ name: f.name.value.trim(), email: f.email.value.trim(), msg: f.msg.value.trim() });
      toast(LIVE ? 'Mensaje enviado. Te responderemos por correo.' : 'Si no se abre tu correo, escríbenos a rheasupplements@gmail.com');
      contact.reset();
    } catch (err) { toast(err.message); }
    busy(btn, false);
  });


  /* ==========================================================================
     FICHA "VER MÁS": 2 fotos (frente y etiqueta) + asistente con contexto del producto
     ========================================================================== */
  const productBody = $('[data-product-body]');
  function renderProduct(key) {
    const p = find(key); if (!p || !productBody) return;
    $('#product-title').textContent = p.name;
    const L = p.label || {};
    const box = dlg.product; box.dataset.key = key;
    box.style.setProperty('--c', p.color || '#6EC1F5'); box.style.setProperty('--tone', p.tone || '#0F2A44');
    const photo = (cls, src, alt, cap) => h('figure', { class: 'pv__photo ' + cls },
      h('button', { type: 'button', class: 'pv__zoom', 'aria-label': 'Ampliar: ' + alt, onclick: e => {
        const st = e.currentTarget.closest('.pv__stage'), on = !e.currentTarget.parentElement.classList.contains('is-zoom');
        st.querySelectorAll('.pv__photo').forEach(f => f.classList.remove('is-zoom')); st.classList.toggle('has-zoom', on);
        if (on) e.currentTarget.parentElement.classList.add('is-zoom'); } },
        h('img', { src, alt, width: 560, height: 820 })),
      h('figcaption', { text: cap }));
    const log = h('div', { class: 'pv__log', 'aria-live': 'polite' });
    const input = h('input', { type: 'text', maxlength: 300, placeholder: 'Escribe tu pregunta…', 'aria-label': 'Pregunta sobre ' + p.name, autocomplete: 'off' });
    const say = (cls, text) => { const el = h('p', { class: cls, text }); log.append(el); log.scrollTop = log.scrollHeight; return el; };
    async function ask(q) {
      q = q.trim(); if (!q) return;
      say('pv__q', q); const wait = say('pv__a', 'Pensando…');
      const A = window.RheaAssistant;
      const res = A ? await A.ask(q, key) : { text: 'Escríbenos a rheasupplements@gmail.com.' };
      wait.textContent = res.text; log.scrollTop = log.scrollHeight;
    }
    const chips = ['¿Qué ingredientes tiene?', '¿Cuántas cápsulas trae?', '¿Cómo lo compro?'];
    const info = [['Contenido', L.net], ['Porción', L.portion], ['Porciones por envase', L.servings && String(L.servings)]].filter(r => r[1]);
    productBody.replaceChildren(
      h('div', { class: 'pv__stage' },
        photo('pv__photo--front', p.img, `Frente del frasco de ${p.name}`, 'Frente'),
        photo('pv__photo--back', p.back, `Etiqueta con información de ${p.name}`, 'Información'),
        h('p', { class: 'pv__hint', text: 'Toca una foto para ampliarla' })),
      h('div', { class: 'pv__side' },
        h('p', { class: 'pv__eyebrow', text: 'Rhea Supplements · ' + p.detail }),
        h('p', { class: 'pv__name', text: p.name }),
        h('p', { class: 'pv__price', text: clp(p.price) }, h('span', { class: 'pv__stock', hidden: true })),
        L.ingredients ? h('p', { class: 'pv__ing' }, h('strong', { text: 'Ingredientes' }), L.ingredients) : null,
        info.length ? h('dl', { class: 'pv__dl' }, info.map(([a, b]) => h('div', {}, h('dt', { text: a }), h('dd', { text: b })))) : null,
        h('div', { class: 'pv__cta' },
          h('button', { type: 'button', class: 'pv__buy', 'data-add': key, text: 'Agregar al carrito' })),
        h('p', { class: 'pv__warn', text: 'Su uso no es recomendable para consumo por menores de 8 años, embarazadas y nodrizas, salvo indicación profesional competente y no reemplaza a una alimentación balanceada.' }),
        h('section', { class: 'pv__ai', 'aria-label': 'Asistente Rhea' },
          h('div', { class: 'pv__aihead' }, h('span', { class: 'pv__dot', 'aria-hidden': 'true' }), h('h3', { text: 'Pregúntale a Rhea' }), h('span', { class: 'pv__aisub', text: 'sobre este producto' })),
          h('div', { class: 'pv__chips' }, chips.map(c => h('button', { type: 'button', class: 'chip', text: c, onclick: () => ask(c) }))),
          log,
          h('form', { class: 'pv__form', onsubmit: e => { e.preventDefault(); const v = input.value; input.value = ''; ask(v); } },
            input, h('button', { type: 'submit', class: 'pv__send', 'aria-label': 'Enviar pregunta', text: '→' })))));
    productBody.scrollTop = 0; applyStock();
  }

  /* ==========================================================================
     EVENTOS GLOBALES E INICIO
     ========================================================================== */
  document.addEventListener('click', e => {
    const add = e.target.closest('[data-add]');
    if (add) {
      const key = add.dataset.add, p = find(key); if (!p) return;
      addToCart(key); toast(p.name + ' agregado al carrito');
      if (add.matches('[data-out="add"]')) return;
      openDlg(dlg.cart); return;
    }
    const more = e.target.closest('[data-more]');
    if (more) { renderProduct(more.dataset.more); openDlg(dlg.product); return; }
    const open = e.target.closest('[data-open]');
    if (open) {
      if (open.dataset.open === 'cart') { renderCart(); openDlg(dlg.cart); }
      if (open.dataset.open === 'account') { authTab = 'login'; afterLogin = null; renderAccount(); openDlg(dlg.account); }
    }
  });
  addEventListener('storage', e => { if (e.key === 'rhea.cart') { cart = store.get('cart', []); renderCart(); } });

  B.onAuth(ev => {
    if (ev === 'PASSWORD_RECOVERY') { authTab = 'newpass'; renderAccount(); openDlg(dlg.account); return; }
    renderAccountLabel(); renderCart(); prefillReview();
    if (dlg.account && dlg.account.open) renderAccount();
  });

  /* Los precios mandan desde la base de datos: si difieren del catálogo del sitio, se corrige en pantalla. */
  async function syncPrices() {
    if (!LIVE) return;
    try {
      const rows = await B.loadProducts();
      (rows || []).forEach(r => {
        const p = find(r.key); if (!p || p.price === r.price_clp) return;
        console.warn(`[rhea] precio de ${r.key} distinto en la base (${r.price_clp}) y en catalog.js (${p.price}); se usa el de la base.`);
        p.price = r.price_clp;
        const el = $(`#p-${r.key} .products__price`); if (el) el.textContent = clp(r.price_clp);
      });
      renderCart();
    } catch (e) { /* sin conexión: se mantiene el catálogo local */ }
  }

  if (LIVE) $$('[data-pay-demo]').forEach(el => el.remove());   // textos que solo valen en modo demostración

  (async () => {
    renderCart();
    try { await B.init(); } catch (e) { console.error(e); }
    renderAccountLabel(); renderCart(); initReviews(); syncPrices(); syncStock(); handleReturn();
  })();
  window.RheaShop = { addToCart, cart: () => cart.slice(), openCart: () => { renderCart(); openDlg(dlg.cart); } };
})();
