# Rhea Supplements · sitio v3

Sitio estático (HTML + CSS + JS). **Ya no depende del sitio original**: todas las imágenes, textos y precios están dentro de esta carpeta.

## Cómo verlo
Abre `index.html` en el navegador (doble clic). Para publicarlo, sube la carpeta completa a cualquier hosting estático.
Las tipografías (Bodoni Moda y Manrope) se cargan desde Google Fonts; sin internet entran Georgia / system-ui.

## Qué incluye
- **Hero minimalista** con mesa de mármol 3D (WebGL propio, sin librerías). Arrastra, usa las flechas o el teclado. Los frascos se orientan siempre hacia el frente (corregido el giro hacia atrás).
- **Fondo con tela, haces de luz y sombra de hojas** que cambia de color según el producto.
- **Asistente "Pregúntale a Rhea"**: modo local (solo datos reales del sitio) o IA real vía `ai-proxy/worker.js` (ver `js/config.js`). *El proxy es un ejemplo sin probar.*
- **Carrito** funcional (se guarda en el navegador), **cuenta** (registro / ingreso / mis pedidos), **pestaña de pago** como marcador y **opiniones** con estrellas.

## Datos reales y pagos
La web trae dos modos:
- **Demostración** (por defecto, `js/config.js` vacío): cuentas, pedidos y opiniones viven solo en el navegador. No hay pagos.
- **Real**: completando `RHEA_BACKEND` en `js/config.js` usa Supabase (cuentas y base de datos con seguridad por usuario) y Mercado Pago (pagos). **Guía completa y lista de control: `README_PRODUCCION.md`.** El esquema está en `supabase/schema.sql`, las funciones de pago en `supabase/functions/` y las pruebas en `supabase/tests/`.
Los datos de tarjeta nunca pasan por esta web: se ingresan en Mercado Pago.

## Cosas a confirmar con Rhea
- Cupón de primera compra (15 %): se aplica solo a quien se suscribe con el mismo correo de su cuenta; el código `RHEA15` ya no se usa. El descuento del Combo Duo y el costo de envío bajo $40.000 están por definir (`settings` en Supabase).
- `terminos.html` es un esqueleto: falta el texto legal.
- Enlaces de redes sociales: apuntan a las portadas de Instagram, Facebook y TikTok; poner los perfiles reales.
- Opiniones iniciales: las 6 reportadas por clientes, parafraseadas.

## Estructura
`index.html` · `css/styles.css` · `js/` (`catalog.js` precios, `config.js`, `backend.js` datos, `turntable3d.js`, `textures.js`, `shop.js`, `assistant.js`) · `supabase/` · `README_PRODUCCION.md` · `assets/` · `ai-proxy/` · `tools/snap.html` (renderiza los PNG de producto con el mismo modelo 3D).

## Límites conocidos
- Las etiquetas 3D salen de la foto del hero original; el logo es de baja resolución. Con archivos de diseño originales (etiquetas en alta) el realismo mejora mucho: reemplaza el atlas en `js/textures.js`.
- La cara trasera de cada etiqueta es una reconstrucción (no existe foto).

## v5 – Fotos reales y "Ver más"
- Fotos reales de los 5 frascos (frente y etiqueta trasera) en `assets/p-<clave>-front|back.webp`, recortadas con fondo transparente.
- Botón **Ver más** en cada producto: abre una ficha con las 2 fotos (tocar para ampliar), datos de la etiqueta, "Agregar al carrito" y el asistente con el producto como contexto.
- Datos de etiqueta en `js/catalog.js` (campo `label`). Revisar: la etiqueta de Vitamina E dice 90 mg (200 UI) y el sitio 400 UI; la de D3 imprime "10 mg (200% DDR)".
- Medios de pago por definir: la web sigue en modo demostración (`RHEA_BACKEND` vacío en `js/config.js`).
