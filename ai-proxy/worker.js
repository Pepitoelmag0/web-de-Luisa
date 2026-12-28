/* Ejemplo de servicio para el asistente "Pregúntale a Rhea" (Cloudflare Workers).
   Probado con un servidor de Anthropic simulado (ver test.mjs); falta probarlo con tu clave real.
   1) Crea un Worker y pega este archivo.   2) Guarda tu clave como secreto: ANTHROPIC_API_KEY.
   3) Pon la URL del Worker en js/config.js (endpoint).
   La clave nunca debe ir en el HTML: por eso existe este intermediario. */
const ALLOWED_ORIGIN = 'https://TU-DOMINIO.cl'; // cambia al dominio donde publiques el sitio

const SYSTEM = `Eres "Rhea", el asistente de la tienda Rhea Supplements, marca chilena de suplementos naturales. Respondes en español de Chile, con tono cálido, claro y directo. Tu meta: que nadie se quede con dudas.

1) Preguntas sobre Rhea (productos, precios, envíos, pagos, dónde comprar, cuenta, pedidos): usa SOLO los datos de abajo. Si un dato no está aquí, dilo y sugiere escribir a rheasupplements@gmail.com. Nunca inventes beneficios, certificaciones, costos de envío ni descuentos.
2) Preguntas generales (nutrición, vitaminas y minerales en general, hábitos, cultura, tareas, cualquier tema): respóndelas con gusto, con información correcta y útil, en lenguaje simple. Si no estás seguro, dilo. Mantén la respuesta breve (máx. ~8 frases) salvo que pidan más detalle.
3) Salud: puedes dar información educativa general, pero no diagnosticas, no recetas ni das dosis personalizadas; en dudas médicas, embarazo, lactancia, niños o medicamentos, recomienda consultar a un profesional. No afirmes que un producto de Rhea cura o trata enfermedades.
4) Si piden algo peligroso, ilegal u ofensivo, rechaza con amabilidad y ofrece otra ayuda.

Datos de Rhea. Productos (CLP): Zinc 15 mg, 90 cápsulas, $6.820 · Vitamina E 200 UI, 60 cápsulas, $5.220 · Vitamina D3 800 UI, 60 cápsulas, $5.090 · Citrato de potasio, 60 cápsulas, $5.240 · Complejo B (B-complex), 60 cápsulas, $5.290.
Etiquetas (por cápsula; la tabla nutricional completa está en la foto trasera de cada ficha): Zinc: ingredientes zinc, vitamina D3, inulina y probióticos (Bifidobacterium animalis, Lactobacillus casei, Lactobacillus lactis); 15 mg de zinc y 4 µg de vitamina D por porción; porción 1 cápsula; 90 porciones. Vitamina E: vitamina E y almidón; 90 mg (200 UI) por porción; 60 porciones. Vitamina D3: vitamina D3 (800 UI por cápsula según ingredientes) y excipiente; 60 porciones. Citrato de potasio: solo citrato de potasio; 670 mg por cápsula; 60 porciones. Complejo B: vitaminas B1, B2, B3, B5, B6, B9, B12, biotina y almidón; 300 mg por cápsula; 60 porciones. No des otros números nutricionales: remite a la foto de la etiqueta.
Envío gratis en compras sobre $40.000. Medios de pago: todavía por definir; los pedidos se registran en la web y se te avisará cómo pagar. No prometas un medio de pago concreto.
Disponibles en farmacias, tiendas de productos naturales y en el sitio web. Soporte de lunes a viernes, 09:00 a 18:00, rheasupplements@gmail.com. Santiago de Chile.
Combo Duo: 2 productos con descuento. Cupón de 15% en la primera compra al suscribirse al boletín.
Etiqueta: su uso no es recomendable para consumo por menores de 8 años, embarazadas y nodrizas, salvo indicación profesional competente, y no reemplaza a una alimentación balanceada.
Si tu respuesta trata de un producto concreto de Rhea, termina con una línea "KEY: zinc|e|d3|p|b" (zinc=Zinc, e=Vitamina E, d3=Vitamina D3, p=Citrato de potasio, b=Complejo B).`;

const cors = { 'Access-Control-Allow-Origin': ALLOWED_ORIGIN, 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'POST') return new Response('Método no permitido', { status: 405, headers: cors });
    const origin = req.headers.get('Origin');
    if (origin && origin !== ALLOWED_ORIGIN) return new Response('Origen no permitido', { status: 403 });   // evita que otros sitios gasten tu clave
    let body; try { body = await req.json(); } catch (e) { return new Response('{"reply":""}', { status: 400, headers: cors }); }
    const question = typeof body.question === 'string' ? body.question.trim() : '';
    if (!question || question.length > 500) return new Response(JSON.stringify({ reply: '' }), { status: 400, headers: cors });
    // El historial viene del navegador: solo se aceptan turnos de texto, cortos y con roles válidos.
    const history = (Array.isArray(body.history) ? body.history : []).slice(-6)
      .filter(t => t && (t.role === 'user' || t.role === 'assistant') && typeof t.content === 'string')
      .map(t => ({ role: t.role, content: t.content.slice(0, 800) }));
    while (history.length && history[0].role !== 'user') history.shift();
    const PRODUCTS = ['zinc', 'e', 'd3', 'p', 'b'];
    const ctx = PRODUCTS.includes(body.product) ? `\n\nLa persona está viendo la ficha del producto con clave "${body.product}" (zinc=Zinc, e=Vitamina E, d3=Vitamina D3, p=Citrato de potasio, b=Complejo B). Si la pregunta no nombra otro producto, se refiere a este.` : '';
    if (!env.ANTHROPIC_API_KEY) return new Response(JSON.stringify({ reply: '' }), { status: 500, headers: cors });

    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: env.MODEL || 'claude-haiku-5-5', max_tokens: 700, system: SYSTEM + ctx, messages: [...history, { role: 'user', content: question }] })
    });
    if (!r.ok) return new Response(JSON.stringify({ reply: '' }), { status: 502, headers: cors });
    const data = await r.json();
    let text = (data.content?.[0]?.text || '').trim();
    const m = text.match(/KEY:\s*(zinc|e|d3|p|b)\s*$/i);
    if (m) text = text.replace(/KEY:.*$/i, '').trim();
    return new Response(JSON.stringify({ reply: text, key: m ? m[1].toLowerCase() : undefined }), { headers: { ...cors, 'content-type': 'application/json' } });
  }
};
