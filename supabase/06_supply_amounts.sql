-- Made by Sahara: amounts for raw materials
-- Run this ONCE, after 05_supplies.sql, in Supabase > SQL Editor > New query.
-- Running it a second time by accident is harmless.
--
-- What it adds
--   supplies   how much of each raw material is left (amount + unit: g, kg,
--              ml, L or pcs), and an optional "running low at" amount.
--              The enough / running low / out level then follows the amount:
--                - an amount of 0 means Out
--                - at or below "running low at" means Running low
--                - above it means Enough
--              The level buttons still work for anyone who doesn't count.
--   expenses   how much was bought (amount + unit). Recording a purchase adds
--              it to the amount left.
--
-- Who can use it: only signed-in admins, as before.

begin;

---------------------------------------------------------------------------
-- 1. Amounts on raw materials
---------------------------------------------------------------------------

alter table public.supplies
  add column if not exists amount numeric(10, 2) check (amount >= 0),
  add column if not exists unit   text check (unit in ('g', 'kg', 'ml', 'L', 'pcs')),
  add column if not exists low_at numeric(10, 2) check (low_at >= 0);

-- Amounts are for raw materials only (equipment has its own count), and an
-- amount always says what it's measured in.
alter table public.supplies drop constraint if exists supplies_amount_needs_unit;
alter table public.supplies add constraint supplies_amount_needs_unit check (
  (amount is null and low_at is null) or unit is not null
);
alter table public.supplies drop constraint if exists supplies_amount_for_materials;
alter table public.supplies add constraint supplies_amount_for_materials check (
  kind = 'material' or (amount is null and low_at is null and unit is null)
);

-- The level follows the amount whenever the amount (or "running low at") changes.
create or replace function public.supply_level_from_amount() returns trigger
language plpgsql set search_path = ''
as $$
declare
  changed boolean;
begin
  if new.kind <> 'material' then
    return new;
  end if;
  if tg_op = 'INSERT' then
    changed := new.amount is not null;
  else
    changed := new.amount is distinct from old.amount or new.low_at is distinct from old.low_at;
  end if;

  if changed and new.amount is not null then
    if new.amount = 0 then
      new.level := 'out';
    elsif new.low_at is not null and new.amount <= new.low_at then
      new.level := 'low';
    elsif new.low_at is not null then
      new.level := 'enough';
    elsif new.level = 'out' then
      new.level := 'enough';  -- some is left, so it can't be "out"
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.supply_level_from_amount() from public;

drop trigger if exists supplies_level on public.supplies;
create trigger supplies_level before insert or update on public.supplies
  for each row execute function public.supply_level_from_amount();

---------------------------------------------------------------------------
-- 2. How much was bought, on each expense
---------------------------------------------------------------------------

alter table public.expenses
  add column if not exists bought_amount numeric(10, 2) check (bought_amount > 0),
  add column if not exists bought_unit   text check (bought_unit in ('g', 'kg', 'ml', 'L', 'pcs'));

alter table public.expenses drop constraint if exists expenses_bought_amount_needs_unit;
alter table public.expenses add constraint expenses_bought_amount_needs_unit check (
  (bought_amount is null) = (bought_unit is null)
);

-- Buying a supply restocks it (same as before), and now also:
--   - with an amount bought: adds it to the amount left
--   - without one: the old amount is no longer right, so it is cleared
--     (shown as "?") until it's typed in again
create or replace function public.restock_bought_supply() returns trigger
language plpgsql set search_path = ''
as $$
declare
  s public.supplies%rowtype;
begin
  select * into s from public.supplies where id = new.supply_id;
  if not found then
    return new;
  end if;

  if new.bought_amount is not null then
    if s.kind <> 'material' then
      raise exception 'Amounts are only for raw materials. Leave "how much" empty for equipment.';
    end if;
    if s.unit is not null and s.unit <> new.bought_unit then
      raise exception 'Use the same unit as the item (%).', s.unit;
    end if;
  end if;

  update public.supplies x
  set level     = case when x.kind = 'material'  then 'enough' else x.level end,
      condition = case when x.kind = 'equipment' then 'good'   else x.condition end,
      unit      = case when new.bought_amount is not null then new.bought_unit else x.unit end,
      amount    = case
                    when x.kind <> 'material'          then null
                    when new.bought_amount is not null then coalesce(x.amount, 0) + new.bought_amount
                    else null
                  end
  where x.id = new.supply_id;
  return new;
end;
$$;

revoke execute on function public.restock_bought_supply() from public;

commit;
