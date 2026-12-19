-- =============================================================================
-- Rhea Supplements · esquema de base de datos (Supabase = PostgreSQL + Auth)
-- Ejecutar completo en: Supabase → SQL Editor → New query → Run.
-- Principios: (1) los precios y totales los calcula SIEMPRE el servidor,
--             (2) cada usuaria/o solo ve sus datos (RLS),
--             (3) nunca se guardan datos de tarjeta: de eso se encarga Mercado Pago.
-- =============================================================================

-- ---------- 1. Configuración (la edita solo el administrador) ----------------
create table public.settings (
  key   text primary key,
  value jsonb not null,
  note  text
);
insert into public.settings (key, value, note) values
  ('free_shipping_from', '40000', 'Envío gratis desde este monto (CLP). Dato publicado en el sitio.'),
  ('shipping_flat',      'null',  'POR DEFINIR: costo de envío (CLP) bajo el mínimo. Mientras sea null no se aceptan pedidos bajo el mínimo de envío gratis.'),
  ('coupon_pct',         '15',    'Descuento (%) de la primera compra para quien se suscribió al boletín.'),
  ('combo_pct',          'null',  'POR DEFINIR: % del Combo Duo (2 o más productos distintos). Mientras sea null no se aplica. No se suma al cupón: rige el mayor.');

-- ---------- 2. Productos (fuente única de precios) ---------------------------
create table public.products (
  key       text primary key,
  name      text not null,
  detail    text not null,
  price_clp integer not null check (price_clp > 0),
  active    boolean not null default true,
  sort      integer not null default 0
);
insert into public.products (key, name, detail, price_clp, sort) values
  ('zinc', 'Zinc',               '15 mg · 90 cápsulas',     6820, 1),
  ('e',    'Vitamina E',         '400 UI · 60 cápsulas',    5220, 2),
  ('d3',   'Vitamina D3',        '800 UI · 60 cápsulas',    5090, 3),
  ('p',    'Citrato de potasio', '60 cápsulas',             5240, 4),
  ('b',    'Complejo B',         'B-complex · 60 cápsulas', 5290, 5);

-- ---------- 3. Perfiles (1 por usuaria/o de Supabase Auth) -------------------
create table public.profiles (
  id                uuid primary key references auth.users (id) on delete cascade,
  name              text not null check (char_length(name) between 1 and 80),
  phone             text check (char_length(phone) <= 30),
  is_admin          boolean not null default false,
  accepted_terms_at timestamptz,
  created_at        timestamptz not null default now()
);

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, name, accepted_terms_at)
  values (
    new.id,
    left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'name'), ''), split_part(new.email, '@', 1)), 80),
    case when (new.raw_user_meta_data ->> 'accepted_terms') = 'true' then now() end
  );
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false)
$$;

-- ---------- 4. Pedidos --------------------------------------------------------
create table public.orders (
  id              uuid primary key default gen_random_uuid(),
  number          bigint generated always as identity (start with 1001),
  user_id         uuid not null references auth.users (id),
  status          text not null default 'pendiente_pago'
                  check (status in ('pendiente_pago','pagado','rechazado','cancelado','reembolsado')),
  subtotal_clp    integer not null check (subtotal_clp > 0),
  discount_clp    integer not null default 0 check (discount_clp >= 0),
  shipping_clp    integer not null default 0 check (shipping_clp >= 0),
  total_clp       integer not null check (total_clp > 0),
  coupon_applied  boolean not null default false,
  ship_name       text not null,
  ship_phone      text not null,
  ship_address    text not null,
  ship_comuna     text not null,
  ship_region     text not null,
  ship_notes      text,
  mp_preference_id text,
  mp_payment_id    text,
  paid_at         timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index orders_user_idx on public.orders (user_id, created_at desc);

create table public.order_items (
  id             bigint generated always as identity primary key,
  order_id       uuid not null references public.orders (id) on delete cascade,
  product_key    text not null references public.products (key),
  name           text not null,               -- copia del nombre al comprar
  unit_price_clp integer not null check (unit_price_clp > 0),   -- copia del precio al comprar
  qty            integer not null check (qty between 1 and 99)
);
create index order_items_order_idx on public.order_items (order_id);

-- Registro de auditoría de cada aviso de pago (nunca se borra desde la web).
create table public.payment_events (
  id            bigint generated always as identity primary key,
  order_id      uuid references public.orders (id),
  mp_payment_id text not null,
  mp_status     text not null,
  amount        numeric,
  currency      text,
  result        text,
  created_at    timestamptz not null default now(),
  unique (mp_payment_id, mp_status)
);

create function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;
create trigger orders_touch before update on public.orders
  for each row execute function public.touch_updated_at();

-- ---------- 5. Opiniones ------------------------------------------------------
create table public.reviews (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid references auth.users (id) on delete set null,
  name       text not null check (char_length(name) between 1 and 60),
  product    text not null check (product in ('Zinc','Vitamina E','Vitamina D3','Citrato de potasio','Complejo B','Combinación de productos')),
  rating     integer check (rating between 1 and 5),
  text       text not null check (char_length(text) between 8 and 500),
  status     text not null default 'pendiente' check (status in ('pendiente','aprobada','rechazada')),
  created_at timestamptz not null default now()
);
-- una opinión por persona y producto (evita spam)
create unique index reviews_one_per_user_product on public.reviews (user_id, product) where user_id is not null;

-- Opiniones iniciales (reportadas por clientes, parafraseadas), ya aprobadas.
insert into public.reviews (name, product, rating, text, status, created_at) values
  ('Camila Fernández Muñoz',   'Zinc',                     null, 'Menos resfriados.',             'aprobada', '2024-03-10'),
  ('Juan Pablo Araya González','Vitamina E',               null, 'Piel más hidratada.',           'aprobada', '2024-04-15'),
  ('Sofía Rojas Sepúlveda',    'Vitamina D3',              null, 'Más energía y mejor ánimo.',    'aprobada', '2024-05-20'),
  ('Martín Castro Valenzuela', 'Citrato de potasio',       null, 'Menos calambres.',              'aprobada', '2024-06-05'),
  ('Valentina Díaz Contreras', 'Complejo B',               null, 'Más energía y concentración.',  'aprobada', '2024-06-25'),
  ('Rodrigo Silva Paredes',    'Combinación de productos', null, 'Más fuerza y ánimo.',           'aprobada', '2024-07-10');

-- Vista pública: solo opiniones aprobadas y sin datos internos.
create view public.public_reviews as
  select id, name, product, rating, text, created_at
  from public.reviews where status = 'aprobada';

-- ---------- 6. Boletín y contacto --------------------------------------------
create table public.newsletter_subscribers (
  email      text primary key check (email = lower(email) and char_length(email) <= 200),
  created_at timestamptz not null default now()
);
create table public.contact_messages (
  id         bigint generated always as identity primary key,
  name       text not null,
  email      text not null,
  message    text not null,
  created_at timestamptz not null default now()
);

-- ---------- 7. Funciones de negocio (se ejecutan en el servidor) -------------
create function public.create_order(p_items jsonb, p_ship jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(coalesce(auth.jwt() ->> 'email', ''));
  v_subtotal integer := 0; v_distinct integer := 0; v_maxqty integer := 0; v_lines jsonb;
  v_coupon_pct integer; v_combo_pct integer; v_coupon_off integer := 0; v_combo_off integer := 0;
  v_off integer; v_free_from integer; v_flat integer; v_ship integer := 0; v_total integer;
  v_order public.orders; r record;
  v_name text := btrim(p_ship ->> 'name');   v_phone text := btrim(p_ship ->> 'phone');
  v_addr text := btrim(p_ship ->> 'address'); v_comuna text := btrim(p_ship ->> 'comuna');
  v_region text := btrim(p_ship ->> 'region'); v_notes text := nullif(btrim(coalesce(p_ship ->> 'notes','')), '');
begin
  if v_uid is null then raise exception 'AUTH_REQUIRED' using errcode = '28000'; end if;

  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 20 then
    raise exception 'ITEMS_INVALIDOS';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) i
    where jsonb_typeof(i) <> 'object'
       or case when (i ->> 'qty') ~ '^[0-9]{1,2}$' then (i ->> 'qty')::int else 0 end not between 1 and 99
       or not exists (select 1 from public.products p where p.key = i ->> 'key' and p.active)
  ) then raise exception 'ITEMS_INVALIDOS'; end if;

  if coalesce(char_length(v_name),0) not between 2 and 120 or coalesce(char_length(v_phone),0) not between 6 and 30
     or coalesce(char_length(v_addr),0) not between 4 and 160 or coalesce(char_length(v_comuna),0) not between 2 and 80
     or coalesce(char_length(v_region),0) not between 2 and 80 or char_length(coalesce(v_notes,'')) > 200 then
    raise exception 'ENVIO_INVALIDO';
  end if;

  select jsonb_agg(jsonb_build_object('key', t.key, 'name', t.name, 'price', t.price_clp, 'qty', t.qty)),
         sum(t.price_clp * t.qty)::int, count(*)::int, coalesce(max(t.qty), 0)
    into v_lines, v_subtotal, v_distinct, v_maxqty
    from (select p.key, p.name, p.price_clp, sum((i ->> 'qty')::int)::int as qty
            from jsonb_array_elements(p_items) i join public.products p on p.key = i ->> 'key'
           group by p.key, p.name, p.price_clp) t;
  if v_maxqty > 99 then raise exception 'ITEMS_INVALIDOS'; end if;

  -- Cupón de bienvenida: suscrita/o al boletín con el correo de su cuenta y sin compras pagadas.
  select (value #>> '{}')::int into v_coupon_pct from public.settings where key = 'coupon_pct';
  if coalesce(v_coupon_pct,0) > 0 and v_email <> ''
     and exists (select 1 from public.newsletter_subscribers where email = v_email)
     and not exists (select 1 from public.orders where user_id = v_uid and status in ('pagado','reembolsado')) then
    v_coupon_off := round(v_subtotal * v_coupon_pct / 100.0)::int;
  end if;
  select (value #>> '{}')::int into v_combo_pct from public.settings where key = 'combo_pct';
  if v_combo_pct is not null and v_distinct >= 2 then
    v_combo_off := round(v_subtotal * v_combo_pct / 100.0)::int;
  end if;
  v_off := greatest(v_coupon_off, v_combo_off);

  select (value #>> '{}')::int into v_free_from from public.settings where key = 'free_shipping_from';
  select (value #>> '{}')::int into v_flat from public.settings where key = 'shipping_flat';
  if v_subtotal - v_off < coalesce(v_free_from, 0) then
    if v_flat is null then raise exception 'ENVIO_NO_CONFIGURADO'; end if;
    v_ship := v_flat;
  end if;
  v_total := v_subtotal - v_off + v_ship;

  -- Un solo pedido pendiente por persona: los anteriores sin pago iniciado se anulan.
  update public.orders set status = 'cancelado'
   where user_id = v_uid and status = 'pendiente_pago' and mp_payment_id is null;

  insert into public.orders (user_id, subtotal_clp, discount_clp, shipping_clp, total_clp, coupon_applied,
                             ship_name, ship_phone, ship_address, ship_comuna, ship_region, ship_notes)
  values (v_uid, v_subtotal, v_off, v_ship, v_total, (v_coupon_off > 0 and v_coupon_off >= v_combo_off),
          v_name, v_phone, v_addr, v_comuna, v_region, v_notes)
  returning * into v_order;
  insert into public.order_items (order_id, product_key, name, unit_price_clp, qty)
    select v_order.id, l.key, l.name, l.price, l.qty
      from jsonb_to_recordset(v_lines) as l(key text, name text, price integer, qty integer);

  return jsonb_build_object('id', v_order.id, 'number', v_order.number, 'subtotal', v_subtotal,
         'discount', v_off, 'shipping', v_ship, 'total', v_total, 'coupon', v_order.coupon_applied);
end $$;

-- Lo llama SOLO el servidor (Edge Functions con service_role) tras consultar a Mercado Pago.
create function public.apply_payment(p_order uuid, p_payment_id text, p_mp_status text, p_amount numeric, p_currency text)
returns text language plpgsql security definer set search_path = public as $$
declare o public.orders; v_new text; v_result text;
begin
  select * into o from public.orders where id = p_order for update;
  if not found then return 'pedido_no_existe'; end if;
  v_new := case p_mp_status
    when 'approved' then 'pagado' when 'rejected' then 'rechazado' when 'cancelled' then 'rechazado'
    when 'refunded' then 'reembolsado' when 'charged_back' then 'reembolsado' else null end;
  if v_new is null then v_result := o.status;                      -- pendiente / en proceso: no cambia
  elsif v_new = 'pagado' and (p_currency is distinct from 'CLP' or p_amount is distinct from o.total_clp::numeric) then
    v_result := 'monto_no_coincide';                                -- se registra, NO se marca pagado
  elsif v_new = 'pagado' and o.status in ('pendiente_pago','rechazado','cancelado') then
    update public.orders set status = 'pagado', mp_payment_id = p_payment_id, paid_at = now() where id = o.id;
    v_result := 'pagado';
  elsif v_new = 'rechazado' and o.status = 'pendiente_pago' then
    update public.orders set status = 'rechazado' where id = o.id; v_result := 'rechazado';
  elsif v_new = 'reembolsado' and o.status = 'pagado' then
    update public.orders set status = 'reembolsado' where id = o.id; v_result := 'reembolsado';
  else v_result := o.status; end if;
  insert into public.payment_events (order_id, mp_payment_id, mp_status, amount, currency, result)
    values (o.id, p_payment_id, p_mp_status, p_amount, p_currency, v_result)
    on conflict (mp_payment_id, mp_status) do nothing;
  return v_result;
end $$;

create function public.subscribe_newsletter(p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare v text := lower(btrim(coalesce(p_email, '')));
begin
  if v !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v) > 200 then raise exception 'CORREO_INVALIDO'; end if;
  insert into public.newsletter_subscribers (email) values (v) on conflict do nothing;   -- no revela si ya existía
end $$;

create function public.send_contact(p_name text, p_email text, p_message text) returns void
language plpgsql security definer set search_path = public as $$
declare e text := lower(btrim(coalesce(p_email, '')));
begin
  if char_length(btrim(coalesce(p_name,''))) not between 1 and 80 or char_length(btrim(coalesce(p_message,''))) not between 5 and 2000
     or e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'CONTACTO_INVALIDO'; end if;
  if (select count(*) from public.contact_messages where email = e and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'DEMASIADOS_MENSAJES'; end if;
  insert into public.contact_messages (name, email, message) values (btrim(p_name), e, btrim(p_message));
end $$;

-- ---------- 8. Seguridad por filas (RLS) --------------------------------------
alter table public.settings               enable row level security;
alter table public.products               enable row level security;
alter table public.profiles               enable row level security;
alter table public.orders                 enable row level security;
alter table public.order_items            enable row level security;
alter table public.payment_events         enable row level security;
alter table public.reviews                enable row level security;
alter table public.newsletter_subscribers enable row level security;
alter table public.contact_messages       enable row level security;

create policy products_read  on public.products for select to anon, authenticated using (active);
create policy settings_admin on public.settings for all    to authenticated using (public.is_admin()) with check (public.is_admin());

create policy profiles_own_read   on public.profiles for select to authenticated using (id = auth.uid() or public.is_admin());
create policy profiles_own_update on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

create policy orders_read   on public.orders      for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy orders_admin  on public.orders      for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy items_read    on public.order_items for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id and (o.user_id = auth.uid() or public.is_admin())));
create policy events_admin  on public.payment_events for select to authenticated using (public.is_admin());

create policy reviews_own_read on public.reviews for select to authenticated using (user_id = auth.uid() or public.is_admin());
create policy reviews_insert   on public.reviews for insert to authenticated
  with check (user_id = auth.uid() and status = 'pendiente');
create policy reviews_admin    on public.reviews for update to authenticated using (public.is_admin()) with check (public.is_admin());

create policy subs_admin    on public.newsletter_subscribers for select to authenticated using (public.is_admin());
create policy contact_admin on public.contact_messages       for select to authenticated using (public.is_admin());

-- ---------- 9. Permisos explícitos (mínimo necesario) -------------------------
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

grant select on public.products to anon, authenticated;
grant select on public.public_reviews to anon, authenticated;
grant select on public.profiles, public.orders, public.order_items, public.reviews,
                public.payment_events, public.newsletter_subscribers, public.contact_messages to authenticated;
grant select, insert, update, delete on public.settings to authenticated;               -- solo admin por RLS
grant update (name, phone) on public.profiles to authenticated;                         -- nunca is_admin
grant update (status)      on public.orders   to authenticated;                         -- solo admin por RLS
grant update (status)      on public.reviews  to authenticated;                         -- solo admin por RLS
grant insert (user_id, name, product, rating, text) on public.reviews to authenticated;

grant execute on function public.is_admin()                          to anon, authenticated;
grant execute on function public.create_order(jsonb, jsonb)          to authenticated;
grant execute on function public.subscribe_newsletter(text)          to anon, authenticated;
grant execute on function public.send_contact(text, text, text)      to anon, authenticated;
grant execute on function public.apply_payment(uuid, text, text, numeric, text) to service_role;

-- ---------- 10. Primer administrador (ejecutar una vez, con tu correo) --------
-- update public.profiles set is_admin = true where id = (select id from auth.users where email = 'tu-correo@ejemplo.cl');
