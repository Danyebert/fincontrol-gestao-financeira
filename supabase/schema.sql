-- Run once in Supabase SQL Editor, in an empty project.
-- Never expose a Supabase secret/service-role key in a browser.

create extension if not exists pgcrypto;

create table if not exists public.app_users (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '',
  role text not null check (role in ('admin', 'member')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Finance people are separate from logins: a spouse can have a financial
-- identity before accepting the invitation, and historical owners survive.
create table if not exists public.people (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 2 and 100),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 70),
  kind text not null check (kind in ('income','expense')),
  color text not null default '#64748b' check (color ~ '^#[0-9a-fA-F]{6}$'),
  created_at timestamptz not null default now(),
  unique (name, kind),
  unique (id, kind)
);

create table if not exists public.recurrences (
  id uuid primary key default gen_random_uuid(),
  description text not null check (length(btrim(description)) between 1 and 160),
  kind text not null check (kind in ('income','expense')),
  category_id uuid not null,
  amount numeric(14,2) not null check (amount > 0 and amount <= 99999999999.99),
  due_day integer not null check (due_day between 1 and 31),
  starts_on date not null check (extract(day from starts_on) = 1),
  ends_on date check (ends_on is null or (extract(day from ends_on) = 1 and ends_on >= starts_on)),
  stops_before date check (stops_before is null or (extract(day from stops_before) = 1 and stops_before >= starts_on)),
  note text not null default '' check (length(note) <= 1000),
  income_person_id uuid references public.people(id) on delete restrict,
  expense_person_a_id uuid references public.people(id) on delete restrict,
  expense_person_b_id uuid references public.people(id) on delete restrict,
  expense_person_a_amount numeric(14,2),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint recurrence_distribution_check check (
    (kind = 'income' and expense_person_a_id is null and expense_person_b_id is null and expense_person_a_amount is null)
    or (kind = 'expense' and income_person_id is null and (
      (expense_person_a_id is null and expense_person_b_id is null and expense_person_a_amount is null)
      or (expense_person_a_id is not null and expense_person_a_amount is not null and (
        (expense_person_b_id is null and expense_person_a_amount = amount)
        or (expense_person_b_id is not null and expense_person_b_id <> expense_person_a_id
            and expense_person_a_amount > 0 and expense_person_a_amount < amount)
      ))
    ))
  ),
  foreign key (category_id, kind) references public.categories(id, kind)
);

create table if not exists public.entries (
  id uuid primary key default gen_random_uuid(),
  description text not null check (length(btrim(description)) between 1 and 160),
  kind text not null check (kind in ('income','expense')),
  category_id uuid not null,
  amount numeric(14,2) not null check (amount > 0 and amount <= 99999999999.99),
  competence date not null check (extract(day from competence) = 1),
  due_date date not null,
  status text not null default 'pending' check (status in ('pending','settled')),
  settled_at date,
  note text not null default '' check (length(note) <= 1000),
  income_person_id uuid references public.people(id) on delete restrict,
  expense_person_a_id uuid references public.people(id) on delete restrict,
  expense_person_b_id uuid references public.people(id) on delete restrict,
  expense_person_a_amount numeric(14,2),
  recurrence_id uuid references public.recurrences(id) on delete restrict,
  skipped boolean not null default false,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint entries_recurrence_month unique (recurrence_id, competence),
  constraint entries_category_kind foreign key (category_id, kind) references public.categories(id, kind),
  constraint entries_settlement_check check
    ((status = 'pending' and settled_at is null) or (status = 'settled' and settled_at is not null)),
  constraint entries_skipped_check check (not skipped or status = 'pending'),
  constraint entry_distribution_check check (
    (kind = 'income' and expense_person_a_id is null and expense_person_b_id is null and expense_person_a_amount is null)
    or (kind = 'expense' and income_person_id is null and (
      (expense_person_a_id is null and expense_person_b_id is null and expense_person_a_amount is null)
      or (expense_person_a_id is not null and expense_person_a_amount is not null and (
        (expense_person_b_id is null and expense_person_a_amount = amount)
        or (expense_person_b_id is not null and expense_person_b_id <> expense_person_a_id
            and expense_person_a_amount > 0 and expense_person_a_amount < amount)
      ))
    ))
  )
);

create index if not exists entries_competence_idx on public.entries(competence);
create index if not exists entries_due_date_idx on public.entries(due_date);
create index if not exists recurrences_window_idx on public.recurrences(starts_on, ends_on);

create or replace function public.touch_entry_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists trg_entry_updated_at on public.entries;
create trigger trg_entry_updated_at before update on public.entries
for each row execute function public.touch_entry_updated_at();

-- A member cannot forge another user's audit identifier using PostgREST.
create or replace function public.stamp_created_by()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := (select auth.uid());
  else
    new.created_by := old.created_by;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_entry_actor on public.entries;
create trigger trg_entry_actor before insert or update on public.entries
for each row execute function public.stamp_created_by();
drop trigger if exists trg_recurrence_actor on public.recurrences;
create trigger trg_recurrence_actor before insert or update on public.recurrences
for each row execute function public.stamp_created_by();

create or replace function public.validate_entry_recurrence()
returns trigger language plpgsql set search_path = '' as $$
declare r public.recurrences%rowtype;
begin
  if new.recurrence_id is not null then
    select * into r from public.recurrences where id = new.recurrence_id;
    if not found or r.kind <> new.kind or r.category_id <> new.category_id or
       new.competence < r.starts_on or
       (r.ends_on is not null and new.competence > r.ends_on) then
      raise exception 'Invalid recurrence/period/category relationship';
    end if;
    -- An already recorded month is still editable after the schedule stops,
    -- but users cannot create new future occurrences for a stopped schedule.
    if r.stops_before is not null and new.competence >= r.stops_before then
      if tg_op = 'INSERT' then
        raise exception 'Recurrence stopped for this month';
      elsif old.recurrence_id is distinct from new.recurrence_id or
            old.competence is distinct from new.competence then
        raise exception 'Recurrence stopped for this month';
      end if;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_entry_recurrence on public.entries;
create trigger trg_entry_recurrence before insert or update on public.entries
for each row execute function public.validate_entry_recurrence();

-- Close the previous rule and create its successor atomically. Historical
-- months retain the old recurring amount/category even after a revision.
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
  -- Preserve adjustments and payments already recorded in later months without
  -- showing the old instance alongside the new projected recurrence.
  update public.entries
  set recurrence_id = successor.id, category_id = successor.category_id
  where recurrence_id = previous.id and competence >= p_month;
  return successor;
end;
$$;

-- A SECURITY DEFINER helper avoids recursive RLS policies on app_users.
-- Functions have pinned search_path and are owned by the SQL Editor role.
create or replace function public.is_approved()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.app_users u
    where u.id = (select auth.uid()) and u.active
  );
$$;
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(
    select 1 from public.app_users u
    where u.id = (select auth.uid()) and u.active and u.role = 'admin'
  );
$$;

alter table public.app_users enable row level security;
alter table public.people enable row level security;
alter table public.categories enable row level security;
alter table public.recurrences enable row level security;
alter table public.entries enable row level security;

drop policy if exists users_read on public.app_users;
create policy users_read on public.app_users for select to authenticated
using (id = (select auth.uid()) or (select public.is_admin()));
-- No direct INSERT/UPDATE/DELETE policies for app_users: trusted backend only.

drop policy if exists people_read on public.people;
create policy people_read on public.people for select to authenticated
using ((select public.is_approved()));
drop policy if exists people_admin_insert on public.people;
create policy people_admin_insert on public.people for insert to authenticated
with check ((select public.is_admin()));
drop policy if exists people_admin_update on public.people;
create policy people_admin_update on public.people for update to authenticated
using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists categories_read on public.categories;
create policy categories_read on public.categories for select to authenticated
using ((select public.is_approved()));
drop policy if exists categories_admin_insert on public.categories;
create policy categories_admin_insert on public.categories for insert to authenticated
with check ((select public.is_admin()));
drop policy if exists categories_admin_update on public.categories;
create policy categories_admin_update on public.categories for update to authenticated
using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists recurrences_read on public.recurrences;
create policy recurrences_read on public.recurrences for select to authenticated
using ((select public.is_approved()));
drop policy if exists recurrences_admin_insert on public.recurrences;
create policy recurrences_admin_insert on public.recurrences for insert to authenticated
with check ((select public.is_admin()));
drop policy if exists recurrences_admin_update on public.recurrences;
create policy recurrences_admin_update on public.recurrences for update to authenticated
using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists entries_read on public.entries;
create policy entries_read on public.entries for select to authenticated
using ((select public.is_approved()));
drop policy if exists entries_insert on public.entries;
create policy entries_insert on public.entries for insert to authenticated
with check ((select public.is_approved()));
drop policy if exists entries_update on public.entries;
create policy entries_update on public.entries for update to authenticated
using ((select public.is_approved())) with check ((select public.is_approved()));
drop policy if exists entries_delete on public.entries;
create policy entries_delete on public.entries for delete to authenticated
using ((select public.is_approved()));

-- Restrict API grants; unlike RLS this also controls table-level capabilities.
revoke all on public.app_users, public.people, public.categories, public.recurrences, public.entries from anon, authenticated;
grant select on public.app_users to authenticated;
grant select, insert, update on public.people to authenticated;
grant select, insert, update, delete on public.entries to authenticated;
grant select, insert, update on public.categories, public.recurrences to authenticated;
revoke all on function public.touch_entry_updated_at() from public, anon, authenticated;
revoke all on function public.stamp_created_by() from public, anon, authenticated;
revoke all on function public.validate_entry_recurrence() from public, anon, authenticated;
revoke all on function public.is_approved() from public, anon;
revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_approved() to authenticated;
grant execute on function public.is_admin() to authenticated;
revoke all on function public.revise_recurrence(uuid,date,text,uuid,numeric,integer,text) from public, anon;
grant execute on function public.revise_recurrence(uuid,date,text,uuid,numeric,integer,text) to authenticated;

insert into public.categories(name, kind, color) values
  ('Salário', 'income', '#16a34a'),
  ('Serviços', 'income', '#0d9488'),
  ('Vendas', 'income', '#0284c7'),
  ('Investimentos', 'income', '#6366f1'),
  ('Outras receitas', 'income', '#64748b'),
  ('Moradia', 'expense', '#e38e46'),
  ('Alimentação', 'expense', '#e6a23c'),
  ('Transporte', 'expense', '#3b82f6'),
  ('Saúde', 'expense', '#ec4899'),
  ('Educação', 'expense', '#8b5cf6'),
  ('Assinaturas', 'expense', '#64748b'),
  ('Lazer', 'expense', '#ef6d75'),
  ('Impostos', 'expense', '#dc2626'),
  ('Outras despesas', 'expense', '#94a3b8')
on conflict (name, kind) do nothing;

-- FIRST ADMIN: after manually creating a user in Supabase Auth > Users,
-- run this statement separately, replacing the email (case-insensitive).
-- insert into public.app_users (id, email, full_name, role)
-- select id, email, 'Administrador', 'admin'
-- from auth.users where lower(email) = lower('seu-email@exemplo.com');
