/* ==========================================================================
   Asistente "Pregúntale a Rhea".
   Dos modos (ver config.js):
   1) Local: reglas simples sobre los datos reales del sitio. No inventa información.
   2) Remoto: envía la pregunta a un servicio de IA propio (ai-proxy/worker.js) y muestra la respuesta.
   Cuando la respuesta nombra un producto, la mesa 3D gira hacia él.
   ========================================================================== */
(() => {
  'use strict';
  const box = document.querySelector('[data-assistant]');
  if (!box) return;

  const cfg = window.RHEA_ASSISTANT || {};
  const form = box.querySelector('form');
  const input = box.querySelector('input');
  const answer = box.querySelector('.ask__answer');
  const qEl = answer.querySelector('.ask__q');
  const aEl = answer.querySelector('.ask__a');
  const noteEl = answer.querySelector('.ask__note');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const history = [];
  let busy = false, typer = 0;

  /* ----- Datos reales del sitio ----- */
  const clp = n => '$' + n.toLocaleString('es-CL');
  const PRODUCTS = (window.RHEA_CATALOG || []).map(c => {
    const m = c.detail.match(/^(.*?)\s*·\s*(\d+)\s*cáps/);
    const caps = m ? +m[2] : +(c.detail.match(/(\d+)\s*cáps/) || [0, 0])[1];
    const dose = m && /\d/.test(m[1]) ? m[1] : '';
    return { key: c.key, name: c.name, dose, caps, price: clp(c.price), words: c.words };
  });
  const LIVE_PAY = !!(window.RheaBackend && window.RheaBackend.mode === 'supabase');
  const FACTS = {
    shipping: 'El envío es gratis en compras sobre $40.000.',
    payments: LIVE_PAY ? 'Pagas de forma segura en Mercado Pago al finalizar tu pedido: allí eliges entre los medios habilitados (por ejemplo tarjeta). Tus datos de tarjeta no pasan por esta web.' : 'Los medios de pago todavía se están definiendo y se habilitarán pronto. Por ahora puedes armar tu carrito y registrar tu pedido con tu cuenta; te avisaremos cómo pagarlo.',
    where: 'Nuestros productos están en farmacias, tiendas de productos naturales y en esta página web.',
    support: 'El soporte atiende de lunes a viernes, de 09:00 a 18:00, por correo (rheasupplements@gmail.com) o redes sociales.',
    combo: 'El Combo Duo te permite elegir dos productos de la línea y obtener un descuento exclusivo.',
    coupon: 'Al suscribirte al boletín recibes un 15% de descuento en tu primera compra (se aplica al comprar con tu cuenta creada con el mismo correo).',
    label: 'Según la etiqueta, su uso no es recomendable para consumo por menores de 8 años, embarazadas y nodrizas, salvo indicación profesional competente, y no reemplaza a una alimentación balanceada.'
  };
  const line = p => `${p.name}${p.dose ? ' ' + p.dose : ''}, ${p.caps} cápsulas: ${p.price}.`;
  const norm = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  function localAnswer(question, ctxKey) {
    const q = norm(question);
    const has = (...w) => w.some(x => q.includes(x));
    const mentioned = PRODUCTS.filter(p => p.words.some(w => q.includes(norm(w))));
    const prod = mentioned[0] || (ctxKey ? PRODUCTS.find(p => p.key === ctxKey) : undefined);
    const cat = prod && (window.RHEA_CATALOG || []).find(c => c.key === prod.key);
    const L = cat && cat.label;

    if (L && has('ingrediente', 'composicion', 'contiene', 'lleva', 'formula', 'que tiene', 'de que esta hecho'))
      return { text: `Según la etiqueta, ${prod.name} lleva: ${L.ingredients}` + (L.perPortion ? ` Por porción: ${L.perPortion}.` : '') + ' La tabla nutricional completa se ve en la foto de la parte de atrás.', key: prod.key };
    if (L && has('capsula', 'porcion', 'envase', 'contenido', 'peso', 'miligramo', ' mg', 'tamano', 'cuantas trae', 'cuanto trae', 'dura'))
      return { text: `${prod.name}: el envase trae ${prod.caps || L.servings} cápsulas. Contenido neto ${L.net}; la porción es ${L.portion} y rinde ${L.servings} porciones por envase.`, key: prod.key };
    if (L && has('informacion nutricional', 'nutricional', 'tabla', 'calorias', 'energia', 'etiqueta', 'foto', 'atras', 'reverso'))
      return { text: `La información nutricional de ${prod.name} está en la foto de la etiqueta trasera (botón "Ver más"). Ahí figuran porción, porciones por envase y la tabla por 100 g y por porción.`, key: prod.key };
    if (has('compro', 'como comprar', 'quiero comprar', 'como pido', 'como hago el pedido', 'agregar al carrito', 'carrito'))
      return { text: 'Para comprar: pulsa "Agregar" en el producto, abre tu carrito, crea tu cuenta o inicia sesión y continúa con "Finalizar pedido". ' + FACTS.payments, key: prod?.key };

    if (has('embaraz', 'nodriza', 'lactan', 'nino', 'menores', 'contraindic', 'efecto', 'interaccion', 'medicamento', 'enfermedad', 'tratamiento'))
      return { text: FACTS.label + ' Para cualquier duda de salud, lo más seguro es consultar a un profesional.', key: prod?.key };
    if (has('dosis', 'cuantas tomar', 'como tomar', 'como se toma', 'cuando tomar', 'sirve', 'para que', 'beneficio', 'funciona'))
      return { text: 'No puedo dar indicaciones médicas ni de dosis personalizadas. La información oficial está en la etiqueta de cada frasco, y para decisiones de salud lo mejor es consultar a un profesional. ', key: prod?.key };
    if (has('combo', 'duo', 'promo', 'oferta')) return { text: FACTS.combo + ' ' + FACTS.coupon };
    if (has('cupon', 'descuento', 'boletin', 'suscri')) return { text: FACTS.coupon + ' ' + FACTS.combo };
    if (has('envio', 'despacho', 'delivery', 'llega', 'demora') ) return { text: FACTS.shipping };
    if (has('pago', 'pagar', 'tarjeta', 'transferencia', 'mercado', 'debito', 'credito')) return { text: FACTS.payments };
    if (has('donde', 'farmacia', 'tienda', 'comprar', 'venden', 'encuentro') && !prod) return { text: FACTS.where };
    if (has('horario', 'soporte', 'ayuda', 'contacto', 'correo', 'mail', 'telefono', 'whatsapp', 'atencion')) return { text: FACTS.support };
    if (has('precio', 'cuesta', 'vale', 'valor', 'cuanto') || (prod && has('cuanto'))) {
      if (prod) return { text: line(prod), key: prod.key };
      return { text: 'Precios: ' + PRODUCTS.map(line).join(' ') };
    }
    if (prod) {
      const extra = mentioned.length > 1 ? ' También: ' + mentioned.slice(1).map(line).join(' ') : '';
      return { text: line(prod) + extra + (ctxKey ? '' : ' Te la muestro en la mesa.'), key: prod.key };
    }
    if (has('producto', 'catalogo', 'tienen', 'venden', 'linea', 'que hay', 'lista'))
      return { text: 'Nuestra línea: ' + PRODUCTS.map(p => p.name).join(', ') + '. ' + 'Pregúntame por cualquiera para ver su presentación y precio.' };
    if (has('hola', 'buenas', 'buen dia', 'buenos dias')) return { text: 'Hola. Puedo contarte sobre nuestros productos, precios, envíos, medios de pago y dónde encontrarnos. ¿Qué te gustaría saber?' };
    return { text: 'Por ahora puedo responder sobre los productos y sus precios, el envío, los medios de pago, dónde comprar, el Combo Duo y el cupón de bienvenida. Para otras consultas, escríbenos a rheasupplements@gmail.com.' };
  }

  /* ----- Modo remoto ----- */
  async function remoteAnswer(question, ctxKey) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), cfg.timeoutMs || 20000);
    try {
      const res = await fetch(cfg.endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal,
        body: JSON.stringify({ question, history: history.slice(-6), product: ctxKey || undefined })
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      return { text: String(data.reply || '').trim(), key: data.key };
    } finally { clearTimeout(t); }
  }

  /* ----- Interfaz ----- */
  function show(question, text, note) {
    answer.hidden = false;
    qEl.textContent = question; noteEl.textContent = note || '';
    clearInterval(typer);
    if (reduceMotion) { aEl.textContent = text; return; }
    const words = text.split(' '); let i = 0; aEl.textContent = '';
    typer = setInterval(() => { aEl.textContent = words.slice(0, ++i).join(' '); if (i >= words.length) clearInterval(typer); }, 28);
  }

  async function ask(question) {
    question = question.trim(); if (!question || busy) return;
    busy = true; form.classList.add('is-busy');
    show(question, 'Pensando…', '');
    let res, note = '';
    try {
      if (cfg.endpoint) res = await remoteAnswer(question);
      else { await new Promise(r => setTimeout(r, 350)); res = localAnswer(question); note = 'Respuesta automática sobre Rhea.'; }
    } catch (e) {
      res = localAnswer(question); note = 'No pudimos contactar al asistente; te respondimos con los datos del catálogo.';
    }
    if (!res.text) res = localAnswer(question);
    history.push({ role: 'user', content: question }, { role: 'assistant', content: res.text });
    show(question, res.text, note);
    if (res.key && window.RheaTurntable) window.RheaTurntable.goToKey(res.key);
    busy = false; form.classList.remove('is-busy');
  }

  /* API para otras partes de la web (ventana "Ver más"): responde sin tocar el hero. */
  window.RheaAssistant = {
    async ask(question, productKey) {
      question = String(question || '').trim(); if (!question) return { text: '' };
      let res;
      try { res = cfg.endpoint ? await remoteAnswer(question, productKey) : localAnswer(question, productKey); }
      catch (e) { res = localAnswer(question, productKey); }
      if (!res.text) res = localAnswer(question, productKey);
      return res;
    }
  };

  form.addEventListener('submit', e => { e.preventDefault(); const v = input.value; input.value = ''; ask(v); });
  box.querySelectorAll('.ask__chips button').forEach(b => b.addEventListener('click', () => ask(b.textContent)));
})();
