#!/usr/bin/env bash
# Pruebas de seguridad y de cálculo del esquema, en un PostgreSQL local de prueba.
# Uso:  PGHOST=/tmp/pgtest PGPORT=5544 PGUSER=postgres ./run_tests.sh   (crea la base "rhea_test")
set -u
cd "$(dirname "$0")"
export PGHOST PGPORT PGUSER
DB=rhea_test
psql -q -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null
for f in mock_supabase.sql ../schema.sql; do psql -q -d $DB -v ON_ERROR_STOP=1 -f $f >/dev/null || { echo "FALLO al cargar $f"; exit 1; }; done
Q() { psql -q -At -d $DB -v ON_ERROR_STOP=1 "$@" 2>&1; }
pass=0; fail=0
ok()   { pass=$((pass+1)); echo "  ok   $1"; }
bad()  { fail=$((fail+1)); echo "  FALLA $1  -> $2"; }
# as <rol> <uid|-> <email|-> <sql>
as() { local role=$1 uid=$2 email=$3; shift 3
  local pre="set role $role;"
  [ "$uid" != "-" ] && pre="$pre select set_config('request.jwt.claim.sub','$uid',false), set_config('request.jwt.claim.email','$email',false);"
  Q -c "$pre $*" | grep -v -E '^(SET|[ ,]*)$' | grep -v -E '^\s*$' | tail -n +1; }
expect_eq()   { local out; out=$(as "$2" "$3" "$4" "$5" | tail -1); [ "$out" = "$6" ] && ok "$1" || bad "$1" "obtuve '$out', esperaba '$6'"; }
expect_err()  { local out; out=$(as "$2" "$3" "$4" "$5"); echo "$out" | grep -q "$6" && ok "$1" || bad "$1" "no falló con '$6': $out"; }
expect_n()    { expect_eq "$@"; }

A=11111111-1111-1111-1111-111111111111; B=22222222-2222-2222-2222-222222222222
Q -c "insert into auth.users(id,email,raw_user_meta_data) values ('$A','ana@test.cl','{\"name\":\"Ana\",\"accepted_terms\":\"true\"}'),('$B','beto@test.cl','{\"name\":\"Beto\"}')" >/dev/null
SHIP='{"name":"Ana Prueba","phone":"+56911112222","address":"Calle 123","comuna":"Providencia","region":"Región Metropolitana"}'
ITEMS_SMALL='[{"key":"zinc","qty":2},{"key":"d3","qty":1}]'
ITEMS_BIG='[{"key":"zinc","qty":6}]'
CO() { echo "select (create_order('$1'::jsonb,'$SHIP'::jsonb)->>'$2')"; }

echo "Perfiles"
expect_eq "trigger crea el perfil" postgres - - "select name||(accepted_terms_at is not null)::text from profiles where id='$A'" "Anatrue"

echo "Cálculo de pedidos (el servidor decide los precios)"
expect_err "bajo el mínimo y envío sin definir -> rechaza" authenticated $A ana@test.cl "$(CO "$ITEMS_SMALL" total)" ENVIO_NO_CONFIGURADO
Q -c "update settings set value='3000' where key='shipping_flat'" >/dev/null
expect_eq "subtotal+envío (2×6820 + 5090 + 3000)" authenticated $A ana@test.cl "$(CO "$ITEMS_SMALL" total)" 21730
expect_eq "sobre \$40.000: envío gratis" authenticated $A ana@test.cl "$(CO "$ITEMS_BIG" shipping)" 0
expect_eq "precio enviado por el cliente se ignora" authenticated $A ana@test.cl "$(CO '[{"key":"zinc","qty":1,"price":1}]' total)" 9820
expect_err "cantidad 0" authenticated $A ana@test.cl "$(CO '[{"key":"zinc","qty":0}]' total)" ITEMS_INVALIDOS
expect_err "cantidad negativa" authenticated $A ana@test.cl "$(CO '[{"key":"zinc","qty":-3}]' total)" ITEMS_INVALIDOS
expect_err "cantidad 100" authenticated $A ana@test.cl "$(CO '[{"key":"zinc","qty":100}]' total)" ITEMS_INVALIDOS
expect_err "cantidad no numérica" authenticated $A ana@test.cl "$(CO '[{"key":"zinc","qty":"abc"}]' total)" ITEMS_INVALIDOS
expect_err "producto inexistente" authenticated $A ana@test.cl "$(CO '[{"key":"hack","qty":1}]' total)" ITEMS_INVALIDOS
expect_err "carrito vacío" authenticated $A ana@test.cl "$(CO '[]' total)" ITEMS_INVALIDOS
expect_err "envío sin dirección" authenticated $A ana@test.cl "select create_order('$ITEMS_BIG','{\"name\":\"x y\"}')" ENVIO_INVALIDO
expect_err "anónimo no puede crear pedidos" anon - - "$(CO "$ITEMS_BIG" total)" "permission denied"
echo "Cupón y combo"
Q -c "select subscribe_newsletter('ANA@test.cl')" >/dev/null
expect_eq "cupón 15% (40920 → 34782 + envío 3000: el mínimo se mide después del descuento)" authenticated $A ana@test.cl "$(CO "$ITEMS_BIG" total)" 37782
expect_eq "cupón no aplica a otra persona" authenticated $B beto@test.cl "$(CO "$ITEMS_BIG" total)" 40920
Q -c "update settings set value='10' where key='combo_pct'" >/dev/null
expect_eq "combo 10% < cupón 15%: rige el mayor" authenticated $A ana@test.cl "$(CO "$ITEMS_SMALL" discount)" 2810
expect_eq "un solo pedido pendiente por persona" postgres - - "select count(*) from orders where user_id='$A' and status='pendiente_pago'" 1

echo "Aislamiento entre usuarios (RLS)"
expect_eq "Ana ve sus pedidos" authenticated $A ana@test.cl "select count(*)>0 from orders" t
expect_eq "Beto NO ve pedidos de Ana" authenticated $B beto@test.cl "select count(*) from orders where user_id='$A'" 0
expect_eq "Beto NO ve ítems de Ana" authenticated $B beto@test.cl "select count(*) from order_items i join orders o on o.id=i.order_id where o.user_id='$A'" 0
expect_err "anónimo no lee pedidos" anon - - "select * from orders" "permission denied"
expect_err "anónimo no lee suscriptores" anon - - "select * from newsletter_subscribers" "permission denied"
expect_eq "usuaria no lee suscriptores (RLS)" authenticated $A ana@test.cl "select count(*) from newsletter_subscribers" 0
expect_eq "usuaria no lee configuración" authenticated $A ana@test.cl "select count(*) from settings" 0
expect_eq "usuaria no modifica la configuración" authenticated $A ana@test.cl "with u as (update settings set value='1' returning 1) select count(*) from u" 0
echo "Pedidos y pagos no se pueden manipular desde la web"
expect_err "no puede insertar pedidos directo" authenticated $A ana@test.cl "insert into orders(user_id,subtotal_clp,total_clp,ship_name,ship_phone,ship_address,ship_comuna,ship_region) values ('$A',1,1,'a','b','c','d','e')" "permission denied"
expect_eq "no puede marcar su pedido como pagado (RLS: 0 filas)" authenticated $A ana@test.cl "with u as (update orders set status='pagado' returning 1) select count(*) from u" 0
expect_eq "…y el pedido sigue sin pagar" postgres - - "select count(*) from orders where status='pagado'" 0
expect_err "no puede cambiar el total" authenticated $A ana@test.cl "update orders set total_clp=1" "permission denied"
expect_err "no puede llamar apply_payment" authenticated $A ana@test.cl "select apply_payment('$A','x','approved',1,'CLP')" "permission denied"
expect_err "no puede volverse admin" authenticated $A ana@test.cl "update profiles set is_admin=true" "permission denied"
expect_err "no puede borrar pedidos" authenticated $A ana@test.cl "delete from orders" "permission denied"

echo "Pagos (apply_payment, solo servidor)"
OID=$(Q -c "select id from orders where user_id='$A' and status='pendiente_pago'")
TOT=$(Q -c "select total_clp from orders where id='$OID'")
expect_eq "monto distinto -> no se marca pagado" service_role - - "select apply_payment('$OID','p1','approved',$((TOT-1)),'CLP')" monto_no_coincide
expect_eq "moneda distinta -> no se marca pagado" service_role - - "select apply_payment('$OID','p1b','approved',$TOT,'USD')" monto_no_coincide
expect_eq "en proceso no cambia" service_role - - "select apply_payment('$OID','p2','in_process',$TOT,'CLP')" pendiente_pago
expect_eq "aprobado con monto exacto -> pagado" service_role - - "select apply_payment('$OID','p3','approved',$TOT,'CLP')" pagado
expect_eq "aviso repetido es idempotente" service_role - - "select apply_payment('$OID','p3','approved',$TOT,'CLP')" pagado
expect_eq "un rechazo tardío no baja un pedido pagado" service_role - - "select apply_payment('$OID','p4','rejected',$TOT,'CLP')" pagado
expect_eq "reembolso" service_role - - "select apply_payment('$OID','p3','refunded',$TOT,'CLP')" reembolsado
expect_eq "pedido inexistente" service_role - - "select apply_payment(gen_random_uuid(),'p9','approved',1,'CLP')" pedido_no_existe
expect_eq "auditoría registra los avisos" postgres - - "select count(*)>=5 from payment_events" t
expect_eq "tras comprar (aunque se reembolse), ya no hay cupón" authenticated $A ana@test.cl "$(CO "$ITEMS_BIG" total)" 40920

echo "Opiniones"
expect_eq "anónimo ve solo las 6 aprobadas" anon - - "select count(*) from public_reviews" 6
expect_err "anónimo no lee la tabla de opiniones" anon - - "select * from reviews" "permission denied"
expect_err "anónimo no puede publicar" anon - - "insert into reviews(name,product,rating,text) values ('x','Zinc',5,'muy buena opinión')" "permission denied"
expect_eq "usuaria publica (queda pendiente)" authenticated $A ana@test.cl "with i as (insert into reviews(user_id,name,product,rating,text) values ('$A','Ana','Zinc',5,'Muy buen producto, lo recomiendo') returning status) select status from i" pendiente
expect_eq "…y no aparece públicamente" anon - - "select count(*) from public_reviews" 6
expect_err "no puede publicar como otra persona" authenticated $A ana@test.cl "insert into reviews(user_id,name,product,rating,text) values ('$B','Beto','Zinc',5,'suplantando a otra persona')" "row-level security"
expect_eq "no puede auto-aprobarse (RLS: 0 filas)" authenticated $A ana@test.cl "with u as (update reviews set status='aprobada' returning 1) select count(*) from u" 0
expect_err "una opinión por producto" authenticated $A ana@test.cl "insert into reviews(user_id,name,product,rating,text) values ('$A','Ana','Zinc',4,'Otra opinión repetida aquí')" "duplicate key"
expect_err "texto muy corto" authenticated $B beto@test.cl "insert into reviews(user_id,name,product,rating,text) values ('$B','Beto','Zinc',4,'ok')" "check constraint"
Q -c "update profiles set is_admin=true where id='$B'" >/dev/null
expect_eq "admin ve opiniones pendientes" authenticated $B beto@test.cl "select count(*) from reviews where status='pendiente'" 1
expect_eq "admin aprueba" authenticated $B beto@test.cl "with u as (update reviews set status='aprobada' where status='pendiente' returning 1) select count(*) from u" 1
expect_eq "ahora aparece públicamente" anon - - "select count(*) from public_reviews" 7
expect_eq "admin ve todos los pedidos" authenticated $B beto@test.cl "select count(*)>=1 from orders where user_id='$A'" t

echo "Boletín y contacto"
expect_err "correo inválido en boletín" anon - - "select subscribe_newsletter('no-es-correo')" CORREO_INVALIDO
expect_eq "boletín repetido no falla ni revela" anon - - "select 'ok' from (select subscribe_newsletter('ana@test.cl')) x" ok
for i in 1 2 3 4 5; do as anon - - "select send_contact('Luis','luis@test.cl','Hola, tengo una consulta')" >/dev/null; done
expect_err "límite de mensajes por correo" anon - - "select send_contact('Luis','luis@test.cl','Hola, otra consulta más')" DEMASIADOS_MENSAJES
expect_err "anónimo no lee mensajes de contacto" anon - - "select * from contact_messages" "permission denied"

echo; echo "Resultado: $pass ok, $fail con falla"; [ $fail -eq 0 ]
