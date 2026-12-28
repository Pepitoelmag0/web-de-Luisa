/* Configuración editable. */

/* Asistente "Pregúntale a Rhea"
   - endpoint vacío  → modo local: responde solo con datos reales del catálogo (sin IA generativa).
   - endpoint con URL → envía cada pregunta a tu servicio de IA (ver ai-proxy/worker.js y README). */
window.RHEA_ASSISTANT = {
  endpoint: '',          // ej: 'https://rhea-asistente.tu-cuenta.workers.dev'
  timeoutMs: 20000
};

/* Servidor de la tienda (Supabase). Con los dos datos vacíos la web funciona en MODO DEMOSTRACIÓN.
   Pasos en README_PRODUCCION.md. Estos dos valores son PÚBLICOS por diseño (la seguridad está en la base de datos).
   NUNCA pegues aquí la clave "service_role" ni el token de Mercado Pago. */
window.RHEA_BACKEND = {
  supabaseUrl: '',       // ej: 'https://abcdxyz.supabase.co'
  supabaseAnonKey: '',   // clave "anon" / "publishable" de Supabase → Project Settings → API
  siteUrl: ''            // URL final de la tienda, ej: 'https://rheasupplements.cl' (para los correos y el regreso del pago)
};

/* Tienda */
window.RHEA_SHOP = {
  freeShippingFrom: 40000,   // envío gratis desde este subtotal (CLP)
  couponPct: 15              // % de descuento en la primera compra
};
