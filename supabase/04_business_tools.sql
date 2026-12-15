-- Made by Sahara: business tools
-- Run this ONCE, after 01_setup.sql, in Supabase > SQL Editor > New query.
-- Running it a second time by accident is harmless: it skips what already exists.
--
-- What it adds
--   orders       where the order came from (website, Instagram, in person),
--                payment details, and delivery tracking
--   order_items  the price of each soap at the moment the order was confirmed,
--                so later price changes don't rewrite past sales
--   expenses     what the shop spends (ingredients, packaging, delivery...)
--   admin_add_order()  lets a signed-in admin record Instagram and in-person orders
--
-- Who can use it: only signed-in admins. The public website can't see or call
-- any of this. Its only abilities stay the same: send an order request, and ask
-- which soaps are sold out.

begin;

---------------------------------------------------------------------------
-- 1. New details on each order
---------------------------------------------------------------------------

alter table public.orders
  add column if not exists source text not null default 'website'
    check (source in ('website', 'instagram', 'in_person', 'other')),
  add column if not exists payment_method text
    check (payment_method in ('gcash', 'bank', 'cash', 'cod', 'other')),
  add column if not exists amount_paid_php integer check (amount_paid_php >= 0),
  add column if not exists paid_on date,
  add column if not exists payment_ref text check (char_length(payment_ref) <= 100),
  add column if not exists courier text check (char_length(courier) <= 60),
  add column if not exists tracking_no text check (char_length(tracking_no) <= 100),
  add column if not exists shipped_on date;

alter table public.order_items
  add column if not exists unit_price_php integer check (unit_price_php >= 0);

create index if not exists orders_created_idx on public.orders (created_at desc);

---------------------------------------------------------------------------
-- 2. Stock and dates move with the order status
--    Same stock rules as before, plus:
--    - when the soaps are taken out of stock, each soap's current price is
--      saved on the order (unit_price_php)
--    - "Paid" fills in today's date as the payment date if it is empty
--    - "Shipped" fills in today's date as the shipping date if it is empty
---------------------------------------------------------------------------

create or replace function public.sync_stock_with_status() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  short text;
  today date := (now() at time zone 'Asia/Manila')::date;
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
    update public.order_items i set unit_price_php = s.price_php
    from public.soaps s
    where i.order_id = new.id and s.slug = i.soap_slug and i.unit_price_php is null;
    new.stock_taken := true;

  elsif new.status in ('new', 'cancelled') and old.stock_taken then
    update public.soaps s set stock = s.stock + i.qty, updated_at = now()
    from public.order_items i where i.order_id = new.id and s.slug = i.soap_slug;
    new.stock_taken := false;

  else
    new.stock_taken := old.stock_taken;  -- nobody can flip this by hand
  end if;

  if new.status = 'paid' and old.status is distinct from 'paid' and new.paid_on is null then
    new.paid_on := today;
  end if;
  if new.status = 'shipped' and old.status is distinct from 'shipped' and new.shipped_on is null then
    new.shipped_on := today;
  end if;

  return new;
end;
$$;

revoke execute on function public.sync_stock_with_status() from public;

---------------------------------------------------------------------------
-- 3. Record an order from Instagram or in person (admins only)
--    items looks like [{"slug":"cacao","qty":2}, ...]
--    mark_done = true means "already paid and handed over": the order is saved
--    as Done, the soaps come out of stock now, and today is the payment date.
--    If anything is wrong (for example not enough stock), nothing is saved.
---------------------------------------------------------------------------

create or replace function public.admin_add_order(
  customer_name text,
  contact       text,
  area          text,
  notes         text,
  source        text,
  items         jsonb,
  mark_done     boolean default false
) returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  new_id bigint;
  item   jsonb;
  n_soap text;
  n_qty  integer;
begin
  if not public.is_admin() then
    raise exception 'Only the shop can add orders here.';
  end if;

  if source is null or source not in ('instagram', 'in_person', 'other') then
    raise exception 'Choose where the order came from.';
  end if;

  customer_name := btrim(coalesce(customer_name, ''));
  contact       := nullif(btrim(coalesce(contact, '')), '');
  area          := nullif(btrim(coalesce(area, '')), '');
  notes         := nullif(btrim(coalesce(notes, '')), '');

  if customer_name = '' then
    raise exception 'Please enter the customer''s name.';
  end if;
  if source = 'in_person' then
    contact := coalesce(contact, 'In person');
    area    := coalesce(area, 'In person');
  end if;
  if contact is null then
    raise exception 'Please enter their Instagram handle or mobile number.';
  end if;
  if area is null then
    raise exception 'Please enter the delivery area.';
  end if;
  -- Same limits as the table, but with plain-English messages.
  if char_length(customer_name) > 80 then
    raise exception 'The name is too long (80 characters at most).';
  end if;
  if char_length(contact) not between 3 and 120 then
    raise exception 'The Instagram handle or mobile number should be 3 to 120 characters.';
  end if;
  if char_length(area) not between 2 and 160 then
    raise exception 'The delivery area should be 2 to 160 characters.';
  end if;
  if char_length(notes) > 500 then
    raise exception 'The notes are too long (500 characters at most).';
  end if;

  if jsonb_typeof(items) is distinct from 'array'
     or jsonb_array_length(items) not between 1 and 20 then
    raise exception 'Add at least one soap.';
  end if;

  insert into public.orders (customer_name, contact, area, notes, source)
  values (customer_name, contact, area, notes, source)
  returning id into new_id;

  for item in select * from jsonb_array_elements(items) loop
    n_soap := item ->> 'slug';
    n_qty  := (item ->> 'qty')::integer;
    if not exists (select 1 from public.soaps where slug = n_soap) then
      raise exception 'Unknown soap: %', n_soap;
    end if;
    if n_qty is null or n_qty not between 1 and 99 then
      raise exception 'Amount must be between 1 and 99.';
    end if;
    insert into public.order_items (order_id, soap_slug, qty)
    values (new_id, n_soap, n_qty)
    on conflict (order_id, soap_slug) do update set qty = public.order_items.qty + excluded.qty;
  end loop;

  if mark_done then
    update public.orders
    set status = 'done', paid_on = (now() at time zone 'Asia/Manila')::date
    where id = new_id;
  end if;

  return new_id;
end;
$$;

revoke execute on function public.admin_add_order(text, text, text, text, text, jsonb, boolean) from public;
grant  execute on function public.admin_add_order(text, text, text, text, text, jsonb, boolean) to authenticated;

---------------------------------------------------------------------------
-- 4. Expenses
---------------------------------------------------------------------------

create table if not exists public.expenses (
  id          bigint generated always as identity primary key,
  spent_on    date not null default ((now() at time zone 'Asia/Manila')::date),
  item        text not null check (char_length(item) between 1 and 120),
  category    text not null default 'ingredients'
              check (category in ('ingredients', 'packaging', 'delivery', 'equipment', 'other')),
  amount_php  numeric(10, 2) not null check (amount_php >= 0),
  supplier    text check (char_length(supplier) <= 120),
  notes       text check (char_length(notes) <= 500),
  created_at  timestamptz not null default now()
);

create index if not exists expenses_spent_on_idx on public.expenses (spent_on desc);

alter table public.expenses enable row level security;
revoke all on public.expenses from anon, authenticated;
grant select, insert, update, delete on public.expenses to authenticated;

drop policy if exists "admins manage expenses" on public.expenses;
create policy "admins manage expenses" on public.expenses for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

commit;
