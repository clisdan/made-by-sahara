-- Made by Sahara: Phase 1 database setup
-- Paste this whole file into Supabase > SQL Editor > New query, then press Run.
-- It is safe to read top to bottom: every block has a plain-English note.
--
-- What it creates
--   soaps        one row per soap: stock count, internal price, shown or hidden
--   orders       one row per order request from the website
--   order_items  which soaps (and how many) are in each order
--   admins       the logins allowed to use the dashboard (your mom, you)
--
-- Who can do what (enforced by the database itself, not by the website)
--   Anyone on the website  can ONLY send an order request and ask "which soaps are sold out?"
--   Admins (logged in)     can see and change everything
--   Everyone else          nothing

---------------------------------------------------------------------------
-- 1. Tables
---------------------------------------------------------------------------

create table public.soaps (
  slug        text primary key,                 -- short id used by the website, e.g. 'cacao'
  name        text not null,
  stock       integer not null default 0 check (stock >= 0),
  price_php   integer check (price_php >= 0),   -- internal only, never shown on the site
  active      boolean not null default true,    -- false = hidden from ordering
  sort_order  integer not null default 0,
  updated_at  timestamptz not null default now()
);

create table public.orders (
  id               bigint generated always as identity primary key,
  created_at       timestamptz not null default now(),
  customer_name    text not null check (char_length(customer_name) between 1 and 80),
  contact          text not null check (char_length(contact) between 3 and 120),
  area             text not null check (char_length(area) between 2 and 160),
  notes            text check (char_length(notes) <= 500),
  status           text not null default 'new'
                   check (status in ('new', 'confirmed', 'paid', 'shipped', 'done', 'cancelled')),
  delivery_fee_php integer check (delivery_fee_php >= 0),
  admin_notes      text check (char_length(admin_notes) <= 1000),
  stock_taken      boolean not null default false,  -- true once this order's soaps were taken out of stock
  updated_at       timestamptz not null default now()
);

create table public.order_items (
  order_id   bigint not null references public.orders (id) on delete cascade,
  soap_slug  text   not null references public.soaps (slug),
  qty        integer not null check (qty between 1 and 99),
  primary key (order_id, soap_slug)
);

create table public.admins (
  user_id  uuid primary key references auth.users (id) on delete cascade,
  label    text                                   -- e.g. 'Mom', 'Me'
);

create index orders_status_created_idx on public.orders (status, created_at desc);

---------------------------------------------------------------------------
-- 2. The 9 soaps (stock starts at 0: set the real numbers in the dashboard)
---------------------------------------------------------------------------

insert into public.soaps (slug, name, sort_order) values
  ('cacao',                 'Cacao',                    1),
  ('carrot',                'Carrot',                   2),
  ('spirulina',             'Spirulina',                3),
  ('cacao-turmeric',        'Cacao + Turmeric',         4),
  ('himalayan-salt',        'Himalayan Salt',           5),
  ('oats',                  'Oats',                     6),
  ('coffee',                'Coffee',                   7),
  ('papaya',                'Papaya',                   8),
  ('charcoal-tea-tree-oil', 'Charcoal + Tea Tree Oil',  9);

---------------------------------------------------------------------------
-- 3. "Is this person an admin?" helper
---------------------------------------------------------------------------

create function public.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.admins where user_id = (select auth.uid()));
$$;

---------------------------------------------------------------------------
-- 4. Lock every table, then open only what admins need
--    (row level security = the database checks each row against these rules)
---------------------------------------------------------------------------

alter table public.soaps       enable row level security;
alter table public.orders      enable row level security;
alter table public.order_items enable row level security;
alter table public.admins      enable row level security;

revoke all on public.soaps, public.orders, public.order_items, public.admins from anon, authenticated;

grant select, insert, update, delete on public.soaps       to authenticated;
grant select, update, delete         on public.orders      to authenticated;
grant select, insert, update, delete on public.order_items to authenticated;
grant select                         on public.admins      to authenticated;

create policy "admins manage soaps"       on public.soaps       for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admins manage orders"      on public.orders      for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admins manage order items" on public.order_items for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admins see admins"         on public.admins      for select to authenticated
  using ((select public.is_admin()));

---------------------------------------------------------------------------
-- 5. What the public website may call
---------------------------------------------------------------------------

-- 5a. Which soaps can be ordered right now (no stock numbers, no prices).
create function public.soap_availability()
returns table (slug text, available boolean)
language sql stable security definer set search_path = ''
as $$
  select s.slug, s.stock > 0
  from public.soaps s
  where s.active
  order by s.sort_order;
$$;

-- 5b. Send an order request. items looks like [{"slug":"cacao","qty":2}, ...]
--     Returns the new order number. Checks everything before saving.
create function public.place_order(
  customer_name text,
  contact       text,
  area          text,
  notes         text,
  items         jsonb
) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  new_id bigint;
  item   jsonb;
  n_soap text;
  n_qty  integer;
begin
  -- Simple flood guard: at most 20 new requests in 10 minutes for the whole shop.
  if (select count(*) from public.orders where created_at > now() - interval '10 minutes') >= 20 then
    raise exception 'Too many order requests right now. Please message us on Instagram instead.';
  end if;

  if jsonb_typeof(items) is distinct from 'array'
     or jsonb_array_length(items) not between 1 and 20 then
    raise exception 'The cart is empty or too long.';
  end if;

  insert into public.orders (customer_name, contact, area, notes)
  values (btrim(customer_name), btrim(contact), btrim(area), nullif(btrim(coalesce(notes, '')), ''))
  returning id into new_id;

  for item in select * from jsonb_array_elements(items) loop
    n_soap := item ->> 'slug';
    n_qty  := (item ->> 'qty')::integer;
    if not exists (select 1 from public.soaps where slug = n_soap and active) then
      raise exception 'Unknown soap: %', n_soap;
    end if;
    if n_qty is null or n_qty not between 1 and 99 then
      raise exception 'Amount must be between 1 and 99.';
    end if;
    insert into public.order_items (order_id, soap_slug, qty) values (new_id, n_soap, n_qty);
  end loop;

  return new_id;
end;
$$;

-- Functions are callable by everyone by default; make it explicit.
revoke execute on function public.place_order(text, text, text, text, jsonb) from public;
revoke execute on function public.soap_availability() from public;
revoke execute on function public.is_admin() from public;
grant  execute on function public.place_order(text, text, text, text, jsonb) to anon, authenticated;
grant  execute on function public.soap_availability() to anon, authenticated;
grant  execute on function public.is_admin() to authenticated;

---------------------------------------------------------------------------
-- 6. Stock moves automatically with the order status
--    new -> confirmed (or later): soaps are taken out of stock
--    -> cancelled, or back to new:  soaps go back into stock
---------------------------------------------------------------------------

create function public.sync_stock_with_status() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  short text;
begin
  new.updated_at := now();

  if new.status in ('confirmed', 'paid', 'shipped', 'done') and not old.stock_taken then
    select string_agg(s.name, ', ') into short
    from public.order_items i join public.soaps s on s.slug = i.soap_slug
    where i.order_id = new.id and s.stock < i.qty;
    if short is not null then
      raise exception 'Not enough stock for: %. Update the stock first.', short;
    end if;
    update public.soaps s set stock = s.stock - i.qty, updated_at = now()
    from public.order_items i where i.order_id = new.id and s.slug = i.soap_slug;
    new.stock_taken := true;

  elsif new.status in ('new', 'cancelled') and old.stock_taken then
    update public.soaps s set stock = s.stock + i.qty, updated_at = now()
    from public.order_items i where i.order_id = new.id and s.slug = i.soap_slug;
    new.stock_taken := false;

  else
    new.stock_taken := old.stock_taken;  -- nobody can flip this by hand
  end if;

  return new;
end;
$$;

create trigger orders_sync_stock
before update on public.orders
for each row execute function public.sync_stock_with_status();

-- Deleting an order that already took stock gives the soaps back first.
create function public.return_stock_on_delete() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.stock_taken then
    update public.soaps s set stock = s.stock + i.qty, updated_at = now()
    from public.order_items i where i.order_id = old.id and s.slug = i.soap_slug;
  end if;
  return old;
end;
$$;

create trigger orders_return_stock
before delete on public.orders
for each row execute function public.return_stock_on_delete();

revoke execute on function public.sync_stock_with_status() from public;
revoke execute on function public.return_stock_on_delete() from public;
