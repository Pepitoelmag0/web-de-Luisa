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
        const { data, error } = await sb.from('orders').select('id,number,status,total_clp,created_at,order_items(name,qty)').order('created_at', { ascending: false }).limit(20);
        if (error) throw error;
        return data.map(o => ({ id: o.id, code: 'RH-' + o.number, status: o.status, total: o.total_clp, date: o.created_at, items: o.order_items.map(i => ({ name: i.name, qty: i.qty })) }));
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
      createOrder: async ({ items, ship }) => {
        const u = cur(); if (!u) throw new Error('Tu sesión expiró. Vuelve a ingresar.');
        const lines = items.map(i => ({ ...i, p: find(i.key) })).filter(i => i.p);
        const sub = lines.reduce((n, i) => n + i.qty * i.p.price, 0);
        const orders = store.get('orders', []);
        const coupon = !!store.get('coupon', false) && !orders.some(o => o.email === u.email);
        const off = coupon ? Math.round(sub * SHOP.couponPct / 100) : 0;
        const o = { id: 'RH-' + seq(), email: u.email, date: Date.now(), status: 'pendiente_pago',
          items: lines.map(i => ({ name: i.p.name, qty: i.qty })), total: sub - off, ship };
        orders.push(o); store.set('orders', orders);
        return { id: o.id, number: o.id.slice(3), subtotal: sub, discount: off, shipping: 0, total: sub - off, coupon };
      },
      startPayment: async () => null,                       // sin servidor no hay pago
      syncPayment: async id => (store.get('orders', []).find(o => o.id === id) || {}).status,
      listOrders: async () => { const u = cur(); return store.get('orders', []).filter(o => u && o.email === u.email).reverse().map(o => ({ id: o.id, code: o.id, status: o.status, total: o.total, date: o.date, items: o.items })); },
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
