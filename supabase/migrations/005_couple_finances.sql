-- FinControl v1.7: run on the EXISTING Supabase project after migration 004.
-- Additive, preserving all saved entries, settlements, users and categories.
-- Run once after a backup and before deploying the v1.7 application.
begin;

create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 2 and 100),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Set up a first finance person from the oldest administrator. No existing
-- transaction is silently reclassified as belonging to that person.
insert into public.people (name)
select left(coalesce(nullif(btrim(full_name), ''), 'Titular'), 100)
from public.app_users
where role = 'admin' and active and not exists (select 1 from public.people)
order by created_at asc
limit 1;

alter table public.recurrences
  add column if not exists income_person_id uuid references public.people(id) on delete restrict,
  add column if not exists expense_person_a_id uuid references public.people(id) on delete restrict,
  add column if not exists expense_person_b_id uuid references public.people(id) on delete restrict,
  add column if not exists expense_person_a_amount numeric(14,2);

alter table public.entries
  add column if not exists income_person_id uuid references public.people(id) on delete restrict,
  add column if not exists expense_person_a_id uuid references public.people(id) on delete restrict,
  add column if not exists expense_person_b_id uuid references public.people(id) on delete restrict,
  add column if not exists expense_person_a_amount numeric(14,2);

alter table public.recurrences drop constraint if exists recurrence_distribution_check;
alter table public.recurrences add constraint recurrence_distribution_check check (
  (kind = 'income' and expense_person_a_id is null and expense_person_b_id is null and expense_person_a_amount is null)
  or (kind = 'expense' and income_person_id is null and (
    (expense_person_a_id is null and expense_person_b_id is null and expense_person_a_amount is null)
    or (expense_person_a_id is not null and expense_person_a_amount is not null and (
      (expense_person_b_id is null and expense_person_a_amount = amount)
      or (expense_person_b_id is not null and expense_person_b_id <> expense_person_a_id
          and expense_person_a_amount > 0 and expense_person_a_amount < amount)
    ))
  ))
);
alter table public.entries drop constraint if exists entry_distribution_check;
alter table public.entries add constraint entry_distribution_check check (
  (kind = 'income' and expense_person_a_id is null and expense_person_b_id is null and expense_person_a_amount is null)
  or (kind = 'expense' and income_person_id is null and (
    (expense_person_a_id is null and expense_person_b_id is null and expense_person_a_amount is null)
    or (expense_person_a_id is not null and expense_person_a_amount is not null and (
      (expense_person_b_id is null and expense_person_a_amount = amount)
      or (expense_person_b_id is not null and expense_person_b_id <> expense_person_a_id
          and expense_person_a_amount > 0 and expense_person_a_amount < amount)
    ))
  ))
);

-- The historical revision endpoint copies the responsibility and proportional
-- allocation to the successor rule. Month-specific saved records stay intact.
create or replace function public.revise_recurrence(
  p_id uuid, p_month date, p_description text, p_category_id uuid,
  p_amount numeric, p_due_day integer, p_note text
) returns public.recurrences
language plpgsql security invoker set search_path = '' as $$
declare
  previous public.recurrences%rowtype;
  successor public.recurrences%rowtype;
begin
  if not (select public.is_admin()) then
    raise exception 'Admin access required';
  end if;
  select * into previous from public.recurrences where id = p_id for update;
  if not found then raise exception 'Recurrence not found'; end if;
  if extract(day from p_month) <> 1 or p_month <= previous.starts_on or
     (previous.ends_on is not null and p_month > previous.ends_on) or
     (previous.stops_before is not null and p_month >= previous.stops_before) then
    raise exception 'New rule must start after original start and within its period';
  end if;
  update public.recurrences
  set ends_on = (p_month - interval '1 month')::date where id = p_id;
  insert into public.recurrences
    (description, kind, category_id, amount, due_day, starts_on, ends_on, stops_before, note,
     income_person_id, expense_person_a_id, expense_person_b_id, expense_person_a_amount, created_by)
  values (p_description, previous.kind, p_category_id, p_amount, p_due_day,
          p_month, previous.ends_on, previous.stops_before, p_note,
          previous.income_person_id, previous.expense_person_a_id,
          previous.expense_person_b_id,
          case when previous.kind = 'expense' and previous.expense_person_a_id is not null
               then case when previous.expense_person_b_id is null then p_amount
                         else greatest(0.01, least(p_amount - 0.01,
                              round(previous.expense_person_a_amount * p_amount / previous.amount, 2))) end
               else null end, (select auth.uid()))
  returning * into successor;
  update public.entries
  set recurrence_id = successor.id, category_id = successor.category_id
  where recurrence_id = previous.id and competence >= p_month;
  return successor;
end;
$$;

alter table public.people enable row level security;
drop policy if exists people_read on public.people;
create policy people_read on public.people for select to authenticated
using ((select public.is_approved()));
drop policy if exists people_admin_insert on public.people;
create policy people_admin_insert on public.people for insert to authenticated
with check ((select public.is_admin()));
drop policy if exists people_admin_update on public.people;
create policy people_admin_update on public.people for update to authenticated
using ((select public.is_admin())) with check ((select public.is_admin()));

revoke all on public.people from public, anon, authenticated;
grant select, insert, update on public.people to authenticated;

commit;
