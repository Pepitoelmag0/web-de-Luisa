/* ==========================================================================
   Capa de datos de la tienda. Un solo contrato, dos implementaciones:

   · "supabase": cuentas (Supabase Auth), pedidos/opiniones/boletín/contacto (PostgreSQL con RLS)
                 y pagos (Mercado Pago, vía Edge Functions). Se activa al completar js/config.js.
   · "local":    modo demostración en el navegador (localStorage). Sin claves no hay pagos ni datos reales.

   La web solo usa la clave PÚBLICA (anon) de Supabase: es segura de exponer porque la protección
   está en las reglas RLS de la base (supabase/schema.sql). Las claves SECRETAS (service_role y
   token de Mercado Pago) viven solo en el servidor y NUNCA deben ir en este archivo.
   ========================================================================== */
(() => {
  'use strict';
  const cfg = window.RHEA_BACKEND || {};
  const CAT = window.RHEA_CATALOG || [];
  const SHOP = Object.assign({ freeShippingFrom: 40000, couponPct: 15 }, window.RHEA_SHOP);
  const live = !!(cfg.supabaseUrl && cfg.supabaseAnonKey);
  const sdkOk = !!(window.supabase && window.supabase.createClient);

  const store = {
    get(k, d) { try { const v = localStorage.getItem('rhea.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('rhea.' + k, JSON.stringify(v)); return true; } catch (e) { return false; } }
  };
  const listeners = [];
  const emit = ev => listeners.forEach(f => { try { f(ev); } catch (e) { console.error(e); } });
  const find = key => CAT.find(p => p.key === key);

  /* Mensajes de error comprensibles (los técnicos van a la consola). */
  function friendly(err) {
    const m = String((err && (err.message || err.error_description || err.error)) || err || '');
    const map = [
      [/Invalid login credentials/i, 'Correo o contraseña incorrectos.'],
      [/Email not confirmed/i, 'Primero confirma tu correo: te enviamos un enlace.'],
      [/already registered|already been registered/i, 'Ya existe una cuenta con ese correo. Prueba ingresar.'],
      [/password.*(weak|short|at least)|weak_password/i, 'La contraseña es muy débil. Usa al menos 8 caracteres, mezclando letras y números.'],
      [/rate limit|too many|over_.*_rate/i, 'Demasiados intentos. Espera unos minutos y vuelve a probar.'],
      [/ENVIO_NO_CONFIGURADO/, 'El envío para este monto aún no está habilitado. Con compras sobre $40.000 el envío es gratis; o escríbenos a rheasupplements@gmail.com.'],
      [/SIN_STOCK/, 'Lo sentimos: uno de los productos se agotó o no quedan unidades suficientes. Ajusta tu carrito e intenta de nuevo.'],
      [/NO_AUTORIZADO/, 'Esta cuenta no tiene permisos de administración.'],
      [/PEDIDO_NO_PAGADO/, 'Solo se pueden preparar y despachar pedidos pagados.'],
      [/ESTADO_RETROCEDE/, 'El estado de un pedido no puede volver hacia atrás.'],
      [/FALTA_TRANSPORTISTA/, 'Para marcar «Enviado» indica el transportista.'],
      [/SOLO_PENDIENTES/, 'Solo se pueden anular pedidos pendientes de pago.'],
      [/STOCK_INVALIDO/, 'El stock debe ser un número entre 0 y 100.000.'],
      [/violates check constraint.*tracking_url|violates check constraint.*boleta_url/i, 'Los enlaces deben comenzar con https://'],
      [/ENVIO_INVALIDO/, 'Revisa los datos de envío.'],
      [/ITEMS_INVALIDOS/, 'Hay un producto o cantidad inválidos en tu carrito. Vacíalo y vuelve a intentar.'],
      [/AUTH_REQUIRED|JWT|not authenticated|no_autenticada/i, 'Tu sesión expiró. Vuelve a ingresar.'],
      [/DEMASIADOS_MENSAJES/, 'Enviaste varios mensajes seguidos. Intenta de nuevo más tarde.'],
      [/CONTACTO_INVALIDO|CORREO_INVALIDO/, 'Revisa tu correo y el mensaje.'],
      [/duplicate key|reviews_one_per_user_product/i, 'Ya publicaste una opinión sobre este producto.'],
      [/pagos_no_configurados/, 'El pago en línea aún no está habilitado.'],
      [/Failed to fetch|NetworkError|Load failed/i, 'No hay conexión con el servidor. Revisa tu internet e intenta de nuevo.']
    ];
    for (const [re, txt] of map) if (re.test(m)) return txt;
    console.error('[rhea]', err);
    return 'Ocurrió un problema. Intenta de nuevo en un momento.';
  }
  const wrap = async fn => { try { return await fn(); } catch (e) { const x = new Error(friendly(e)); x.cause = e; throw x; } };

  /* ======================= SUPABASE ======================= */
  function makeSupabase() {
    const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
    const back = cfg.siteUrl || (location.origin + location.pathname);
    let cached = null;
    const fromRow = o => ({ id: o.id, code: 'RH-' + o.number, status: o.status, total: o.total_clp, date: o.created_at, paidAt: o.paid_at,
      fulfillment: o.fulfillment, carrier: o.carrier, trackingCode: o.tracking_code, trackingUrl: o.tracking_url, shippedAt: o.shipped_at, deliveredAt: o.delivered_at,
      boletaFolio: o.boleta_folio, boletaUrl: o.boleta_url, boletaStatus: o.boleta_status,
      items: (o.order_items || []).map(i => ({ name: i.name, qty: i.qty, price: i.unit_price_clp })) });
    const toUser = s => s && s.user ? { id: s.user.id, email: s.user.email, name: (s.user.user_metadata && s.user.user_metadata.name) || String(s.user.email).split('@')[0] } : null;

    return {
      mode: 'supabase',
      async init() {
        const { data } = await sb.auth.getSession(); cached = toUser(data.session);
        sb.auth.onAuthStateChange((ev, session) => { cached = toUser(session); emit(ev); });
      },
      user: () => cached,
      signUp: ({ name, email, password }) => wrap(async () => {
        const { data, error } = await sb.auth.signUp({ email, password, options: { data: { name, accepted_terms: 'true' }, emailRedirectTo: back } });
        if (error) throw error;
        return { needsConfirm: !data.session };
      }),
      signIn: ({ email, password }) => wrap(async () => { const { error } = await sb.auth.signInWithPassword({ email, password }); if (error) throw error; }),
      signOut: () => wrap(async () => { await sb.auth.signOut(); }),
      resetPassword: email => wrap(async () => { const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: back }); if (error) throw error; }),
      updatePassword: pw => wrap(async () => { const { error } = await sb.auth.updateUser({ password: pw }); if (error) throw error; }),

      loadProducts: () => wrap(async () => { const { data, error } = await sb.from('products').select('key,name,detail,price_clp'); if (error) throw error; return data; }),
      loadStatus: () => wrap(async () => {
        const { data, error } = await sb.from('product_status').select('key,available,low'); if (error) throw error;
        return Object.fromEntries(data.map(r => [r.key, { available: r.available, low: r.low }]));
      }),
      createOrder: ({ items, ship }) => wrap(async () => {
        const { data, error } = await sb.rpc('create_order', { p_items: items, p_ship: ship });
        if (error) throw error; return data;     // {id, number, subtotal, discount, shipping, total, coupon}
      }),
      startPayment: orderId => wrap(async () => {
        const { data, error } = await sb.functions.invoke('create-payment', { body: { order_id: orderId } });
        if (error) { let body = null; try { body = await error.context.json(); } catch (e) {} throw new Error((body && body.error) || error.message); }
        if (!data || !data.url) throw new Error('mp_error');
        return data.url;
      }),
      syncPayment: orderId => wrap(async () => {
        const { data, error } = await sb.functions.invoke('sync-payment', { body: { order_id: orderId } });
        if (error) throw error; return data.status;
      }),
      listOrders: () => wrap(async () => {
        const { data, error } = await sb.from('orders').select('*,order_items(name,qty)').eq('user_id', cached ? cached.id : '').order('created_at', { ascending: false }).limit(20);
        if (error) throw error;
        return data.map(fromRow);
      }),
      /* ---- administración (la base exige is_admin(); aquí solo se oculta o muestra la pantalla) ---- */
      isAdmin: () => wrap(async () => {
        if (!cached) return false;
        const { data } = await sb.from('profiles').select('is_admin').eq('id', cached.id).maybeSingle(); return !!(data && data.is_admin);
      }),
      adminOrders: () => wrap(async () => {
        const { data, error } = await sb.from('orders').select('*,order_items(name,qty,unit_price_clp)').order('created_at', { ascending: false }).limit(200);
        if (error) throw error; return data.map(o => ({ ...fromRow(o), name: o.ship_name, phone: o.ship_phone, email: o.email, address: [o.ship_address, o.ship_comuna, o.ship_region].filter(Boolean).join(', '), notes: o.ship_notes, review: o.needs_review }));
      }),
      adminProducts: () => wrap(async () => { const { data, error } = await sb.rpc('admin_products'); if (error) throw error; return data.map(p => ({ key: p.key, name: p.name, stock: p.stock, low: p.low_stock_at })); }),
      adminSetStock: (key, stock, low) => wrap(async () => { const { error } = await sb.rpc('admin_set_stock', { p_key: key, p_stock: stock, p_low: low == null ? null : low }); if (error) throw error; }),
      adminCancelOrder: id => wrap(async () => { const { error } = await sb.rpc('admin_cancel_order', { p_order: id }); if (error) throw error; }),
      adminUpdateOrder: p => wrap(async () => {
        const { data, error } = await sb.functions.invoke('admin-update-order', { body: p });
        if (error) { let body = null; try { body = await error.context.json(); } catch (e) {} throw new Error((body && body.error) || error.message); }
        return data;
      }),
      listReviews: () => wrap(async () => {
        const { data, error } = await sb.from('public_reviews').select('name,product,rating,text,created_at').order('created_at', { ascending: false }).limit(100);
        if (error) throw error; return data.map(r => ({ name: r.name, product: r.product, rating: r.rating, text: r.text, date: r.created_at }));
      }),
      addReview: r => wrap(async () => {
        if (!cached) throw new Error('AUTH_REQUIRED');
        const { error } = await sb.from('reviews').insert({ user_id: cached.id, name: r.name, product: r.product, rating: r.rating, text: r.text });
        if (error) throw error; return { pending: true };      // se publica tras revisión
      }),
      subscribe: email => wrap(async () => { const { error } = await sb.rpc('subscribe_newsletter', { p_email: email }); if (error) throw error; }),
      sendContact: ({ name, email, msg }) => wrap(async () => { const { error } = await sb.rpc('send_contact', { p_name: name, p_email: email, p_message: msg }); if (error) throw error; })
    };
  }

  /* ======================= LOCAL (demostración) ======================= */
  function makeLocal() {
    const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
    const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
    async function hashPw(pw, saltB64) {
      const salt = saltB64 ? unb64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
      const saltOut = b64(salt);
      if (window.crypto && crypto.subtle) {
        const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
        const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 120000, hash: 'SHA-256' }, key, 256);
        return { salt: saltOut, hash: b64(bits) };
      }
      let x = 5381; const str = saltOut + pw;
      for (let i = 0; i < str.length; i++) x = ((x << 5) + x + str.charCodeAt(i)) >>> 0;
      return { salt: saltOut, hash: String(x) };
    }
    const users = () => store.get('users', {});
    const cur = () => { const e = store.get('session', null); const u = e && users()[e]; return u ? { email: e, name: u.name } : null; };
    const seq = () => 1000 + store.get('orders', []).length + 1;
    const stockOf = () => store.get('stock', Object.fromEntries(CAT.map(p => [p.key, { stock: 12, low: 5 }])));   // demostración: 12 unidades c/u
    const view = o => ({ id: o.id, code: o.id, status: o.status, total: o.total, date: o.date, paidAt: o.paidAt, fulfillment: o.fulfillment || 'recibido',
      carrier: o.carrier, trackingCode: o.trackingCode, trackingUrl: o.trackingUrl, shippedAt: o.shippedAt, deliveredAt: o.deliveredAt,
      boletaFolio: o.boletaFolio, boletaUrl: o.boletaUrl, boletaStatus: o.boletaFolio || o.boletaUrl ? 'emitida' : 'pendiente', items: o.items });
    const saveOrder = (id, fn) => { const all = store.get('orders', []); const o = all.find(x => x.id === id); if (!o) throw new Error('Pedido no encontrado.'); fn(o); store.set('orders', all); return o; };

    return {
      mode: 'local',
      async init() { addEventListener('storage', e => { if (/rhea\.(session|users)/.test(e.key || '')) emit('STORAGE'); }); },
      user: cur,
      signUp: async ({ name, email, password }) => {
        const all = users(); if (all[email]) throw new Error('Ya existe una cuenta con ese correo. Prueba ingresar.');
        all[email] = { name, ...(await hashPw(password)), created: Date.now() };
        if (!store.set('users', all)) throw new Error('No pudimos guardar la cuenta en este navegador.');
        store.set('session', email); emit('SIGNED_IN'); return { needsConfirm: false };
      },
      signIn: async ({ email, password }) => {
        const rec = users()[email]; const hp = rec && await hashPw(password, rec.salt);
        if (!rec || hp.hash !== rec.hash) throw new Error('Correo o contraseña incorrectos.');
        store.set('session', email); emit('SIGNED_IN');
      },
      signOut: async () => { store.set('session', null); emit('SIGNED_OUT'); },
      resetPassword: async () => { throw new Error('La recuperación de contraseña requiere el servidor (modo demostración).'); },
      updatePassword: async () => { throw new Error('No disponible en modo demostración.'); },
      loadProducts: async () => null,
      loadStatus: async () => Object.fromEntries(Object.entries(stockOf()).map(([k, v]) => [k, { available: v.stock > 0, low: v.stock > 0 && v.stock <= v.low }])),
      createOrder: async ({ items, ship }) => {
        const u = cur(); if (!u) throw new Error('Tu sesión expiró. Vuelve a ingresar.');
        const lines = items.map(i => ({ ...i, p: find(i.key) })).filter(i => i.p);
        const st = stockOf();
        for (const l of lines) if (!st[l.key] || st[l.key].stock < l.qty) throw new Error(friendly('SIN_STOCK'));
        lines.forEach(l => { st[l.key].stock -= l.qty; }); store.set('stock', st);
        const sub = lines.reduce((n, i) => n + i.qty * i.p.price, 0);
        const orders = store.get('orders', []);
        const coupon = !!store.get('coupon', false) && !orders.some(o => o.email === u.email);
        const off = coupon ? Math.round(sub * SHOP.couponPct / 100) : 0;
        const o = { id: 'RH-' + seq(), email: u.email, date: Date.now(), status: 'pendiente_pago',
          items: lines.map(i => ({ key: i.key, name: i.p.name, qty: i.qty })), total: sub - off, ship, fulfillment: 'recibido' };
        orders.push(o); store.set('orders', orders);
        return { id: o.id, number: o.id.slice(3), subtotal: sub, discount: off, shipping: 0, total: sub - off, coupon };
      },
      startPayment: async () => null,                       // sin servidor no hay pago
      syncPayment: async id => (store.get('orders', []).find(o => o.id === id) || {}).status,
      listOrders: async () => { const u = cur(); return store.get('orders', []).filter(o => u && o.email === u.email).reverse().map(view); },
      /* ---- administración (demostración: sin servidor no hay control de acceso real) ---- */
      isAdmin: async () => true,
      adminOrders: async () => store.get('orders', []).slice().reverse().map(o => ({ ...view(o), name: o.ship && o.ship.name, phone: o.ship && o.ship.phone, email: o.email,
        address: o.ship ? [o.ship.address, o.ship.comuna, o.ship.region].filter(Boolean).join(', ') : '', notes: o.ship && o.ship.notes })),
      adminProducts: async () => CAT.map(p => ({ key: p.key, name: p.name, stock: (stockOf()[p.key] || {}).stock || 0, low: (stockOf()[p.key] || {}).low || 5 })),
      adminSetStock: async (key, stock, low) => {
        if (!(stock >= 0 && stock <= 100000)) throw new Error(friendly('STOCK_INVALIDO'));
        const st = stockOf(); st[key] = { stock, low: low == null ? (st[key] || {}).low || 5 : low }; store.set('stock', st);
      },
      adminCancelOrder: async id => saveOrder(id, o => {
        if (o.status !== 'pendiente_pago') throw new Error(friendly('SOLO_PENDIENTES'));
        o.status = 'cancelado'; const st = stockOf(); o.items.forEach(i => { if (st[i.key]) st[i.key].stock += i.qty; }); store.set('stock', st);
      }),
      adminUpdateOrder: async p => {
        let out = { emails: {} };
        saveOrder(p.order_id, o => {
          if (p.markPaid && o.status === 'pendiente_pago') { o.status = 'pagado'; o.paidAt = Date.now(); }     // solo demostración
          const rank = { recibido: 1, preparando: 2, enviado: 3, entregado: 4 }, f = p.fulfillment || o.fulfillment || 'recibido';
          if (f !== (o.fulfillment || 'recibido')) {
            if (o.status !== 'pagado') throw new Error(friendly('PEDIDO_NO_PAGADO'));
            if (rank[f] < rank[o.fulfillment || 'recibido']) throw new Error(friendly('ESTADO_RETROCEDE'));
          }
          if ((f === 'enviado' || f === 'entregado') && !(p.carrier || o.carrier)) throw new Error(friendly('FALTA_TRANSPORTISTA'));
          if ((p.tracking_url && !/^https:\/\//.test(p.tracking_url)) || (p.boleta_url && !/^https:\/\//.test(p.boleta_url))) throw new Error('Los enlaces deben comenzar con https://');
          if ((p.boleta_folio || p.boleta_url) && o.status !== 'pagado') throw new Error(friendly('PEDIDO_NO_PAGADO'));
          o.fulfillment = f;
          if (p.carrier) o.carrier = p.carrier; if (p.tracking_code) o.trackingCode = p.tracking_code; if (p.tracking_url) o.trackingUrl = p.tracking_url;
          if (p.boleta_folio) o.boletaFolio = p.boleta_folio; if (p.boleta_url) o.boletaUrl = p.boleta_url;
          if ((f === 'enviado' || f === 'entregado') && !o.shippedAt) o.shippedAt = Date.now();
          if (f === 'entregado' && !o.deliveredAt) o.deliveredAt = Date.now();
        });
        return out;
      },
      listReviews: async () => store.get('reviews', []).slice().reverse(),
      addReview: async r => { const all = store.get('reviews', []); all.push({ ...r, date: Date.now() }); store.set('reviews', all); return { pending: false }; },
      subscribe: async () => { store.set('coupon', true); },
      sendContact: async ({ name, email, msg }) => {
        location.href = 'mailto:rheasupplements@gmail.com?subject=' + encodeURIComponent('Consulta desde la web de Rhea') +
          '&body=' + encodeURIComponent(msg + '\n\n— ' + name + ' (' + email + ')');
      }
    };
  }

  let impl;
  if (live && sdkOk) impl = makeSupabase();
  else {
    if (live && !sdkOk) console.warn('[rhea] Hay claves de Supabase pero no cargó supabase-js (¿sin internet?). Se usa el modo demostración.');
    impl = makeLocal();
  }
  impl.onAuth = f => listeners.push(f);
  impl.friendly = friendly;
  window.RheaBackend = impl;
})();
