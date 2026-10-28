-- FinControl v1.9: transactional partial receipts and forward-only logical exclusion.
-- Apply once, after 005, to an existing database. Does NOT delete historical rows.
begin;

alter table public.entries
  add column if not exists archived_from date,
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references auth.users(id);
alter table public.recurrences
  add column if not exists archived_from date,
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references auth.users(id);

alter table public.entries drop constraint if exists entries_archive_month_check;
alter table public.entries add constraint entries_archive_month_check
  check (archived_from is null or extract(day from archived_from) = 1);
alter table public.recurrences drop constraint if exists recurrences_archive_month_check;
alter table public.recurrences add constraint recurrences_archive_month_check
  check (archived_from is null or extract(day from archived_from) = 1);

create table if not exists public.income_receipts (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references public.entries(id) on delete restrict,
  amount numeric(14,2) not null check (amount > 0 and amount <= 99999999999.99),
  received_on date not null,
  note text not null default '' check (length(note) <= 500),
  request_id uuid not null unique,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  voided_at timestamptz,
  voided_by uuid references auth.users(id)
);
create index if not exists income_receipts_entry_idx on public.income_receipts(entry_id, received_on);
alter table public.income_receipts enable row level security;
drop policy if exists income_receipts_read on public.income_receipts;
create policy income_receipts_read on public.income_receipts for select to authenticated
  using ((select public.is_approved()));
revoke all on public.income_receipts from public, anon, authenticated;
grant select on public.income_receipts to authenticated;

-- Prevent backdating exclusions, unaudited unarchive, or hiding actual paid money.
create or replace function public.guard_forward_archive()
returns trigger language plpgsql set search_path = '' as $$
declare
  first_allowed date := date_trunc('month', now() at time zone 'America/Sao_Paulo')::date;
begin
  if tg_op = 'INSERT' then
    if new.archived_from is not null or new.archived_at is not null or new.archived_by is not null then
      raise exception 'Archiving must use an authenticated update';
    end if;
  elsif new.archived_from is distinct from old.archived_from then
    if old.archived_from is not null then
      raise exception 'Archived records cannot be backdated, restored, or re-archived';
    end if;
    if new.archived_from is null or new.archived_from < first_allowed then
      raise exception 'Archive may only start in the current or a future month';
    end if;
    if tg_table_name = 'entries' then
      if old.competence < new.archived_from then
        raise exception 'Single entries only exist in their own month';
      end if;
      if old.status = 'settled' or exists (
        select 1 from public.income_receipts r
        where r.entry_id = old.id and r.voided_at is null
      ) then
        raise exception 'Reopen or reverse recorded payments before excluding this entry';
      end if;
    elsif exists (
      select 1 from public.entries e where e.recurrence_id = old.id
        and e.competence >= new.archived_from and (
          e.status = 'settled' or exists (
            select 1 from public.income_receipts r
            where r.entry_id = e.id and r.voided_at is null
          )
        )
    ) then
      raise exception 'There are received or paid future installments; correct them before archiving';
    end if;
    new.archived_at := now();
    new.archived_by := (select auth.uid());
  elsif tg_op = 'UPDATE' then
    new.archived_at := old.archived_at;
    new.archived_by := old.archived_by;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_entry_archive on public.entries;
create trigger trg_entry_archive before insert or update on public.entries
  for each row execute function public.guard_forward_archive();
drop trigger if exists trg_recurrence_archive on public.recurrences;
create trigger trg_recurrence_archive before insert or update on public.recurrences
  for each row execute function public.guard_forward_archive();

-- Existing v1.8 fully received entries have no receipt events: keep their
-- historical status. New v1.9 receipts must always agree with their parent.
create or replace function public.guard_income_receipt_total()
returns trigger language plpgsql set search_path = '' as $$
declare
  total numeric(14,2);
  latest date;
begin
  select coalesce(sum(amount), 0), max(received_on) into total, latest
  from public.income_receipts where entry_id = new.id and voided_at is null;
  if total > 0 then
    if new.kind <> 'income' or new.skipped or new.competence is distinct from old.competence
       or new.amount < total then
      raise exception 'Income must agree with its recorded receipts';
    end if;
    if total = new.amount then
      if new.status <> 'settled' or new.settled_at is distinct from latest then
        raise exception 'Fully received income must be settled on its latest receipt date';
      end if;
    else
      if new.status <> 'pending' or new.settled_at is not null then
        raise exception 'Partially received income must remain pending';
      end if;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_income_receipt_total on public.entries;
create trigger trg_income_receipt_total before update on public.entries
  for each row execute function public.guard_income_receipt_total();

-- Database RPCs serialize all money operations on the parent entry row.
-- Clients have SELECT-only access to income_receipts, so they cannot bypass
-- total limits or the immutable receipt audit trail.
create or replace function public.record_income_receipt(
  p_entry_id uuid, p_amount numeric, p_received_on date, p_note text, p_request_id uuid
) returns public.income_receipts
language plpgsql security definer set search_path = '' as $$
declare
  entry_row public.entries%rowtype;
  existing public.income_receipts%rowtype;
  created public.income_receipts%rowtype;
  total numeric(14,2);
  latest date;
begin
  if (select auth.uid()) is null or not (select public.is_approved()) then
    raise exception 'Unauthorized receipt' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2)
     or p_amount > 99999999999.99 or p_received_on is null or p_request_id is null
     or p_note is null or length(p_note) > 500 then
    raise exception 'Invalid receipt information';
  end if;
  select * into entry_row from public.entries where id = p_entry_id for update;
  if not found or entry_row.kind <> 'income' or entry_row.skipped
     or (entry_row.archived_from is not null and entry_row.competence >= entry_row.archived_from)
     or exists (select 1 from public.recurrences r where r.id = entry_row.recurrence_id
                and r.archived_from is not null and entry_row.competence >= r.archived_from) then
    raise exception 'Income is not eligible for a receipt';
  end if;
  select * into existing from public.income_receipts where request_id = p_request_id;
  if found then
    if existing.entry_id <> p_entry_id or existing.amount <> p_amount
      or existing.received_on <> p_received_on or existing.note <> p_note then
      raise exception 'Receipt request already used for different information';
    end if;
    return existing; -- retry after a network timeout; never collect twice
  end if;
  select coalesce(sum(amount), 0) into total from public.income_receipts
    where entry_id = p_entry_id and voided_at is null;
  if entry_row.status = 'settled' and total = 0 then
    raise exception 'Reopen this legacy paid income before adding partial receipts';
  end if;
  if total + p_amount > entry_row.amount then
    raise exception 'Receipt exceeds remaining income value';
  end if;
  insert into public.income_receipts(entry_id, amount, received_on, note, request_id, created_by)
    values (p_entry_id, p_amount, p_received_on, p_note, p_request_id, (select auth.uid()))
    returning * into created;
  select max(received_on) into latest from public.income_receipts
    where entry_id = p_entry_id and voided_at is null;
  update public.entries set status = case when total + p_amount = entry_row.amount
                                     then 'settled' else 'pending' end,
    settled_at = case when total + p_amount = entry_row.amount then latest else null end
    where id = p_entry_id;
  return created;
end;
$$;

create or replace function public.void_income_receipt(p_receipt_id uuid)
returns public.income_receipts
language plpgsql security definer set search_path = '' as $$
declare
  receipt public.income_receipts%rowtype;
  entry_row public.entries%rowtype;
  remaining numeric(14,2);
  latest date;
begin
  if (select auth.uid()) is null or not (select public.is_approved()) then
    raise exception 'Unauthorized reversal' using errcode = '42501';
  end if;
  select * into receipt from public.income_receipts where id = p_receipt_id;
  if not found then raise exception 'Receipt not found'; end if;
  select * into entry_row from public.entries where id = receipt.entry_id for update;
  select * into receipt from public.income_receipts where id = p_receipt_id for update;
  if receipt.voided_at is not null then return receipt; end if;
  update public.income_receipts set voided_at = now(), voided_by = (select auth.uid())
    where id = p_receipt_id returning * into receipt;
  select coalesce(sum(amount), 0), max(received_on) into remaining, latest
    from public.income_receipts where entry_id = receipt.entry_id and voided_at is null;
  update public.entries set status = case when remaining = entry_row.amount
                                     then 'settled' else 'pending' end,
    settled_at = case when remaining = entry_row.amount then latest else null end
    where id = entry_row.id;
  return receipt;
end;
$$;

revoke all on function public.record_income_receipt(uuid,numeric,date,text,uuid) from public, anon;
revoke all on function public.void_income_receipt(uuid) from public, anon;
grant execute on function public.record_income_receipt(uuid,numeric,date,text,uuid) to authenticated;
grant execute on function public.void_income_receipt(uuid) to authenticated;

-- The application now uses logical exclusion, never permanent DELETE.
revoke delete on public.entries from authenticated;
drop policy if exists entries_delete on public.entries;
commit;
