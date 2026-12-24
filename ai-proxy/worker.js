/* Ejemplo de servicio para el asistente "Pregúntale a Rhea" (Cloudflare Workers).
   NO está probado en tu cuenta: es una base para que tu desarrollador lo adapte.
   1) Crea un Worker y pega este archivo.   2) Guarda tu clave como secreto: ANTHROPIC_API_KEY.
   3) Pon la URL del Worker en js/config.js (endpoint).
   La clave nunca debe ir en el HTML: por eso existe este intermediario. */
const ALLOWED_ORIGIN = 'https://TU-DOMINIO.cl'; // cambia al dominio donde publiques el sitio

const SYSTEM = `Eres "Rhea", el asistente de la tienda Rhea Supplements, marca chilena de suplementos naturales. Respondes en español de Chile, con tono cálido, claro y directo. Tu meta: que nadie se quede con dudas.

1) Preguntas sobre Rhea (productos, precios, envíos, pagos, dónde comprar, cuenta, pedidos): usa SOLO los datos de abajo. Si un dato no está aquí, dilo y sugiere escribir a rheasupplements@gmail.com. Nunca inventes beneficios, certificaciones, costos de envío ni descuentos.
2) Preguntas generales (nutrición, vitaminas y minerales en general, hábitos, cultura, tareas, cualquier tema): respóndelas con gusto, con información correcta y útil, en lenguaje simple. Si no estás seguro, dilo. Mantén la respuesta breve (máx. ~8 frases) salvo que pidan más detalle.
3) Salud: puedes dar información educativa general, pero no diagnosticas, no recetas ni das dosis personalizadas; en dudas médicas, embarazo, lactancia, niños o medicamentos, recomienda consultar a un profesional. No afirmes que un producto de Rhea cura o trata enfermedades.
4) Si piden algo peligroso, ilegal u ofensivo, rechaza con amabilidad y ofrece otra ayuda.

Datos de Rhea. Productos (CLP): Zinc 15 mg, 90 cápsulas, $6.820 · Vitamina E 400 UI, 60 cápsulas, $5.220 · Vitamina D3 800 UI, 60 cápsulas, $5.090 · Citrato de potasio, 60 cápsulas, $5.240 · Complejo B (B-complex), 60 cápsulas, $5.290.
Envío gratis en compras sobre $40.000. Medios de pago previstos: Mercado Pago, transferencia bancaria, tarjetas de débito o crédito (el pago en línea de la web aún se está habilitando; los pedidos quedan pendientes de pago).
Disponibles en farmacias, tiendas de productos naturales y en el sitio web. Soporte de lunes a viernes, 09:00 a 18:00, rheasupplements@gmail.com. Santiago de Chile.
Combo Duo: 2 productos con descuento. Cupón de 15% en la primera compra al suscribirse al boletín.
Etiqueta: su uso no es recomendable para consumo por menores de 8 años, embarazadas y nodrizas, salvo indicación profesional competente, y no reemplaza a una alimentación balanceada.
Si tu respuesta trata de un producto concreto de Rhea, termina con una línea "KEY: zinc|e|d3|p|b" (zinc=Zinc, e=Vitamina E, d3=Vitamina D3, p=Citrato de potasio, b=Complejo B).`;

const cors = { 'Access-Control-Allow-Origin': ALLOWED_ORIGIN, 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'POST') return new Response('Método no permitido', { status: 405, headers: cors });
    const { question, history = [], product } = await req.json();
    const PRODUCTS = ['zinc', 'e', 'd3', 'p', 'b'];
    const ctx = PRODUCTS.includes(product) ? `\n\nLa persona está viendo la ficha del producto con clave "${product}" (zinc=Zinc, e=Vitamina E, d3=Vitamina D3, p=Citrato de potasio, b=Complejo B). Si la pregunta no nombra otro producto, se refiere a este.` : '';
    if (!question || question.length > 500) return new Response(JSON.stringify({ reply: '' }), { status: 400, headers: cors });

    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: 'claude-haiku-5-5', max_tokens: 700, system: SYSTEM + ctx,
        messages: [...history.slice(-6), { role: 'user', content: question }]
      })
    });
    if (!r.ok) return new Response(JSON.stringify({ reply: '' }), { status: 502, headers: cors });
    const data = await r.json();
    let text = (data.content?.[0]?.text || '').trim();
    const m = text.match(/KEY:\s*(zinc|e|d3|p|b)\s*$/i);
    if (m) text = text.replace(/KEY:.*$/i, '').trim();
    return new Response(JSON.stringify({ reply: text, key: m ? m[1].toLowerCase() : undefined }), { headers: { ...cors, 'content-type': 'application/json' } });
  }
};
