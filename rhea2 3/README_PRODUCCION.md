# Puesta en marcha: usuarios reales y pagos reales

Arquitectura (probada por partes, ver "Estado de las pruebas" al final):

```
Navegador (esta web, HTML/CSS/JS)
   │  clave pública (anon)                         ┌────────────────────────────┐
   ├──────────────► Supabase Auth  (cuentas)        │  Mercado Pago              │
   ├──────────────► PostgreSQL con RLS (pedidos,    │  Checkout Pro (la clienta  │
   │                 opiniones, boletín, contacto)  │  ingresa la tarjeta ALLÁ)  │
   └──────────────► Edge Function create-payment ──►│                            │
                    Edge Function sync-payment ◄───►│                            │
                    Edge Function mp-webhook  ◄─────┤ avisa cuando se paga       │
                                                    └────────────────────────────┘
```
Reglas de oro: (1) la web nunca ve ni guarda datos de tarjeta; (2) el navegador nunca decide precios ni montos (los calcula la base de datos); (3) un pedido pasa a "pagado" solo cuando Mercado Pago lo confirma a las Edge Functions y el monto coincide; (4) las claves secretas viven solo en Supabase (secrets), jamás en la web.

## 1. Supabase (cuentas y base de datos)
1. Crea una cuenta en supabase.com y un proyecto (región más cercana, p. ej. São Paulo). Guarda la contraseña de la base en un gestor de contraseñas.
2. **SQL Editor → New query**: pega todo `supabase/schema.sql` → Run.
3. **Authentication → Providers → Email**: deja activada la confirmación de correo (*Confirm email*).
4. **Authentication → URL Configuration**: *Site URL* = la dirección final de la tienda (ej. `https://rheasupplements.cl`); agrega la misma en *Redirect URLs*.
5. **Authentication → SMTP Settings**: configura un servicio de correo propio (Resend, Brevo, etc.). El correo incluido en Supabase tiene un límite muy bajo y no sirve para vender. Configura también SPF/DKIM del dominio para que los correos no caigan en spam.
6. **Authentication → Attack Protection**: activa CAPTCHA (hCaptcha o Turnstile) para registro/ingreso. *(La web aún no incluye el widget del CAPTCHA: pídelo antes de abrir al público.)*
7. **Project Settings → API**: copia *Project URL* y la clave *anon/publishable* a `js/config.js` (`RHEA_BACKEND`). **No copies nunca la clave `service_role`.**
8. Hazte administradora: regístrate en la web y ejecuta en el SQL Editor:
   `update public.profiles set is_admin = true where id = (select id from auth.users where email = 'tu-correo@ejemplo.cl');`

## 2. Datos que SOLO Rhea puede definir (en la tabla `settings`)
| Clave | Estado | Qué hace |
|---|---|---|
| `shipping_flat` | **null (obligatorio definir)** | Costo de envío en CLP bajo $40.000. Mientras sea `null`, la tienda rechaza pedidos bajo ese monto (no cobra envío por error). `update settings set value='3990' where key='shipping_flat';` |
| `combo_pct` | null (sin definir) | % del Combo Duo (2 o más productos distintos). Con `null` no se aplica. Define cómo funciona exactamente la promo antes de activarlo. |
| `coupon_pct` | 15 | Cupón de primera compra para quien se suscribe con el mismo correo de su cuenta. |
| `free_shipping_from` | 40000 | Mínimo de envío gratis, medido **después** de descuentos. |

Precios: la tabla `products` manda. Si cambias un precio, actualízalo también en `js/catalog.js` y en los textos del HTML (la web corrige en pantalla las diferencias, pero conviene mantenerlos iguales).

## 3. Mercado Pago (pagos)
1. Cuenta de Mercado Pago Chile verificada → **Tus integraciones → Crear aplicación → Checkout Pro**.
2. **Credenciales de prueba** primero: copia el *Access Token* de prueba. Crea usuarios de prueba (vendedor y comprador) en el panel.
3. En **Webhooks → Configurar notificaciones** (modo prueba y luego producción): URL `https://<tu-proyecto>.supabase.co/functions/v1/mp-webhook`, evento **Pagos**. Copia la **clave secreta** que te muestra.
4. Instala la CLI de Supabase y, desde esta carpeta (`supabase/`):
   ```
   supabase login && supabase link --project-ref <tu-proyecto>
   supabase secrets set MP_ACCESS_TOKEN=... MP_WEBHOOK_SECRET=... SITE_URL=https://rheasupplements.cl MP_SANDBOX=true
   supabase functions deploy create-payment
   supabase functions deploy sync-payment
   supabase functions deploy mp-webhook --no-verify-jwt
   ```
5. **Crédito y cuotas** (opcionales, por variable):
   - `MP_MAX_INSTALLMENTS=6` → máximo de cuotas ofrecidas (por defecto 12).
   - Solo tarjeta de crédito: `MP_EXCLUDED_TYPES=debit_card,prepaid_card,ticket,atm,bank_transfer,account_money` (verifica los identificadores vigentes en la documentación de Mercado Pago).
   - Las cuotas sin interés o con interés se configuran en tu cuenta de Mercado Pago, no en el código.
6. Prueba con compradores de prueba: pago aprobado, rechazado y pendiente. Verifica que el pedido pasa a "Pagado" y que aparece en `payment_events`.
7. Para vender de verdad: pon las credenciales de **producción**, `MP_SANDBOX=false`, y repite 1 compra real de bajo monto (y su reembolso).

## 4. Publicar la web
Cualquier hosting estático con HTTPS (Netlify, Vercel, Cloudflare Pages). El dominio debe coincidir con `SITE_URL` y con el de Supabase Auth (paso 1.4).

## 5. Antes de abrir al público (lista de control)
- [ ] `shipping_flat` definido; `combo_pct` definido o dejado en null a propósito.
- [ ] Textos legales reales en `terminos.html` y `privacidad.html` (razón social, RUT, plazos de cambios/devoluciones, ley de protección de datos), revisados por un abogado.
- [ ] Boletas/facturas: los pedidos pagados deben generar documento tributario (ver "Qué sigue").
- [ ] CAPTCHA activado; SMTP propio con SPF/DKIM; prueba de recuperación de contraseña.
- [ ] Pruebas con Mercado Pago en modo prueba y una compra real mínima en producción.
- [ ] Respaldos: revisa en Supabase el plan de respaldos (los automáticos diarios dependen del plan; *Point-in-time recovery* es de pago).
- [ ] Alguien revisa a diario: opiniones pendientes, pedidos pagados y alertas.

## 6. Operación diaria (SQL Editor o panel de tablas)
```sql
-- Pedidos pagados por despachar
select o.number, o.ship_name, o.ship_phone, o.ship_address, o.ship_comuna, o.total_clp, o.paid_at
from orders o where status = 'pagado' order by paid_at;
-- Opiniones por aprobar / rechazar
select id, name, product, rating, text from reviews where status = 'pendiente';
update reviews set status = 'aprobada' where id = '<id>';
-- Alertas: pagos aprobados con monto distinto (revisar a mano en Mercado Pago)
select * from payment_events where result = 'monto_no_coincide';
```

## Estado de las pruebas (honesto)
| Pieza | Cómo se probó | Estado |
|---|---|---|
| Esquema SQL, cálculo de precios, cupón, RLS, permisos, `apply_payment`, opiniones, boletín, contacto | 59 comprobaciones en un PostgreSQL real (`supabase/tests/run_tests.sh`) con un simulador de los roles de Supabase | ✅ pasan |
| Firma y preferencia de Mercado Pago | 11 pruebas unitarias (`bun supabase/tests/mp.test.ts`) | ✅ pasan; **la firma está implementada según la documentación de Mercado Pago pero no se verificó con una notificación real**: pruébala con su simulador de Webhooks |
| Flujo de la web contra un Supabase simulado | Registro, términos, pedido, total confirmado por el servidor, redirección, regreso del pago, "Mis pedidos", opiniones en revisión, recuperación de contraseña | ✅ pasan |
| Contra Supabase y Mercado Pago **reales** | — | ⛔ **No probado** (no hay cuentas ni red desde este entorno). Hay que hacer el recorrido de la sección 3 en modo prueba antes de vender |
| Edge Functions en Deno | Solo revisión de sintaxis y pruebas de la lógica compartida | ⚠️ Sin ejecutar en Supabase |
