-- Made by Sahara: supplies (raw materials and equipment)
-- Run this ONCE, after 04_business_tools.sql, in Supabase > SQL Editor > New query.
-- Running it a second time by accident is harmless: it skips what already exists
-- and doesn't add the starting list twice.
--
-- What it adds
--   supplies   every raw material and piece of equipment the shop has.
--              Raw materials get a simple level: enough, running low, or out.
--              Equipment gets how many there are and whether it needs replacing.
--   expenses   an optional link to the supply that was bought, so each supply
--              can show when it was last bought, where, and for how much.
--              Buying a supply puts it back to "enough" (or "good").
--
-- Who can use it: only signed-in admins. Nothing here is visible on the public
-- website.

begin;

---------------------------------------------------------------------------
-- 1. The supplies list
---------------------------------------------------------------------------

create table if not exists public.supplies (
  id          bigint generated always as identity primary key,
  kind        text not null check (kind in ('material', 'equipment')),
  section     text not null,
  name        text not null check (char_length(name) between 1 and 80 and name = btrim(name)),
  level       text check (level in ('enough', 'low', 'out')),
  qty         integer check (qty between 0 and 999),
  condition   text check (condition in ('good', 'replace')),
  notes       text check (char_length(notes) <= 300),
  updated_at  timestamptz not null default now(),
  -- Raw materials have a level; equipment has a count and a condition.
  constraint supplies_fields_match_kind check (
    (kind = 'material'  and level is not null and qty is null and condition is null)
    or (kind = 'equipment' and level is null and condition is not null)
  ),
  constraint supplies_section_matches_kind check (
    (kind = 'material' and section in ('base', 'essential_oils', 'fragrance_oils', 'extracts', 'colours', 'add_ins', 'packaging'))
    or (kind = 'equipment' and section = 'equipment')
  )
);

-- The same name can't be on the list twice ("Coconut oil" and "coconut oil").
create unique index if not exists supplies_name_key on public.supplies (lower(name));

create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists supplies_touch on public.supplies;
create trigger supplies_touch before update on public.supplies
  for each row execute function public.touch_updated_at();

alter table public.supplies enable row level security;
revoke all on public.supplies from anon, authenticated;
grant select, insert, update, delete on public.supplies to authenticated;

drop policy if exists "admins manage supplies" on public.supplies;
create policy "admins manage supplies" on public.supplies for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

---------------------------------------------------------------------------
-- 2. Link an expense to the supply that was bought
--    If a supply is removed from the list later, its expenses stay, with
--    their own description; only the link is cleared.
---------------------------------------------------------------------------

alter table public.expenses
  add column if not exists supply_id bigint references public.supplies (id) on delete set null;

create index if not exists expenses_supply_idx on public.expenses (supply_id, spent_on desc);

-- Buying a supply restocks it: a raw material goes back to "enough",
-- equipment goes back to "good".
create or replace function public.restock_bought_supply() returns trigger
language plpgsql set search_path = ''
as $$
begin
  update public.supplies s
  set level     = case when s.kind = 'material'  then 'enough' else s.level end,
      condition = case when s.kind = 'equipment' then 'good'   else s.condition end
  where s.id = new.supply_id;
  return new;
end;
$$;

revoke execute on function public.touch_updated_at() from public;
revoke execute on function public.restock_bought_supply() from public;

drop trigger if exists expenses_restock on public.expenses;
create trigger expenses_restock after insert on public.expenses
  for each row when (new.supply_id is not null)
  execute function public.restock_bought_supply();

---------------------------------------------------------------------------
-- 3. The starting list, from the shop's handwritten notebook (December 2026)
--    Raw materials start at "enough"; change them in the dashboard.
--    Plastic containers have no count yet, so the owner can type it in.
--    Items that are already on the list are skipped.
---------------------------------------------------------------------------

insert into public.supplies (kind, section, name, level, qty, condition, notes)
select v.kind, v.section, v.name, v.level, v.qty, v.condition, v.notes
from (values
  ('material', 'base',           'Coconut oil',               'enough', null::integer, null, null),
  ('material', 'base',           'Palm oil',                  'enough', null, null, null),
  ('material', 'base',           'Olive oil',                 'enough', null, null, null),
  ('material', 'base',           'Caustic soda flakes',       'enough', null, null, null),
  ('material', 'essential_oils', 'Rose essential oil',        'enough', null, null, null),
  ('material', 'essential_oils', 'Tea tree essential oil',    'enough', null, null, null),
  ('material', 'essential_oils', 'Lemongrass essential oil',  'enough', null, null, 'For a new product.'),
  ('material', 'fragrance_oils', 'Coffee fragrance oil',      'enough', null, null, null),
  ('material', 'fragrance_oils', 'Orange fragrance oil',      'enough', null, null, null),
  ('material', 'fragrance_oils', 'Papaya fragrance oil',      'enough', null, null, null),
  ('material', 'fragrance_oils', 'Jo Malone fragrance oil',   'enough', null, null, null),
  ('material', 'extracts',       'Licorice extract',          'enough', null, null, null),
  ('material', 'extracts',       'Papaya extract',            'enough', null, null, null),
  ('material', 'extracts',       'Niacinamide',               'enough', null, null, null),
  ('material', 'colours',        'Charcoal',                  'enough', null, null, null),
  ('material', 'colours',        'Turmeric powder',           'enough', null, null, null),
  ('material', 'colours',        'Paprika powder',            'enough', null, null, null),
  ('material', 'colours',        'Annatto seed powder',       'enough', null, null, null),
  ('material', 'colours',        'Pink clay',                 'enough', null, null, null),
  ('material', 'colours',        'Green clay',                'enough', null, null, null),
  ('material', 'add_ins',        'Rolled oatmeal',            'enough', null, null, null),
  ('material', 'add_ins',        'Himalayan salt',            'enough', null, null, null),
  ('equipment', 'equipment',     'Silicone mould',            null, 3, 'good', null),
  ('equipment', 'equipment',     'Hand mixer',                null, 1, 'good', null),
  ('equipment', 'equipment',     'Stainless cutter',          null, 1, 'good', null),
  ('equipment', 'equipment',     'Weighing scale',            null, 1, 'good', null),
  ('equipment', 'equipment',     'Silicone spatula',          null, 3, 'good', null),
  ('equipment', 'equipment',     'Plastic containers',        null, null, 'good', null)
) as v (kind, section, name, level, qty, condition, notes)
where not exists (select 1 from public.supplies s where lower(s.name) = lower(v.name));

commit;
