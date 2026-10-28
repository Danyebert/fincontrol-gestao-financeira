-- FinControl v1.6: income can be pending until it is explicitly received.
-- Apply to existing Supabase projects AFTER migration 003 and BEFORE deploying v1.6.
-- No entry is deleted, rewritten, or automatically marked as received/pending.
-- Previously confirmed income keeps its current status and settled_at date.
begin;

alter table public.entries
  drop constraint if exists entries_income_received_check;

commit;
