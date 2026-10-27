-- FinControl v1.2: execute once in Supabase SQL Editor on an EXISTING database.
-- Keeps all old rules and entries. Safe to re-run.
-- For a brand-new database, schema.sql already includes this migration.

alter table public.recurrences
  add column if not exists stops_before date;

alter table public.recurrences
  drop constraint if exists recurrences_stops_before_check;

alter table public.recurrences
  add constraint recurrences_stops_before_check
  check (stops_before is null or (extract(day from stops_before) = 1 and stops_before >= starts_on));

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

-- Keep previous versioning RPC compatible even for rules that were stopped.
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
    (description, kind, category_id, amount, due_day, starts_on, ends_on, stops_before, note, created_by)
  values (p_description, previous.kind, p_category_id, p_amount, p_due_day,
          p_month, previous.ends_on, previous.stops_before, p_note, (select auth.uid()))
  returning * into successor;
  update public.entries
  set recurrence_id = successor.id, category_id = successor.category_id
  where recurrence_id = previous.id and competence >= p_month;
  return successor;
end;
$$;

revoke all on function public.validate_entry_recurrence() from public, anon, authenticated;
revoke all on function public.revise_recurrence(uuid,date,text,uuid,numeric,integer,text) from public, anon;
grant execute on function public.revise_recurrence(uuid,date,text,uuid,numeric,integer,text) to authenticated;
