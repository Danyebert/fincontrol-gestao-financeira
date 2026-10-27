-- FinControl v1.3: run once in Supabase SQL Editor after migration 002.
-- Makes income recognized on registration; "dar baixa" is for expenses only.
-- Idempotent; existing saved income records are kept (no DELETE).

-- Align income rows from older versions with the new rule.
-- The original due_date is used when a received date was not recorded.
update public.entries
set status = 'settled', settled_at = coalesce(settled_at, due_date)
where kind = 'income' and not skipped and status = 'pending';

alter table public.entries
  drop constraint if exists entries_income_received_check;

alter table public.entries
  add constraint entries_income_received_check
  check (kind <> 'income' or skipped or status = 'settled');
