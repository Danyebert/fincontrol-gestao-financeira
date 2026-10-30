-- FinControl v1.9.3: synchronize edited recurring expenses with pending months.
-- Apply after 007. Reuses the existing history-aware edit transaction and
-- can also synchronize manually customized pending amounts, even on retries.
begin;

create or replace function public.edit_recurrence_and_sync_pending(
  p_id uuid,
  p_description text,
  p_category_id uuid,
  p_amount numeric,
  p_due_day integer,
  p_note text,
  p_income_person_id uuid,
  p_expense_person_a_id uuid,
  p_expense_person_b_id uuid,
  p_expense_person_a_amount numeric,
  p_sync_custom_pending boolean
)
returns setof public.recurrences
language plpgsql security definer set search_path = '' as $$
declare
  previous public.recurrences%rowtype;
  effective_month date;
begin
  if not (select public.is_admin()) then
    raise exception 'Administrator access required';
  end if;

  select * into previous from public.recurrences where id = p_id for update;
  if not found then
    raise exception 'Recurrence not found';
  end if;

  effective_month := greatest(
    date_trunc('month', now() at time zone 'America/Sao_Paulo')::date,
    previous.starts_on
  );

  -- This RPC already synchronizes unpaid months with the prior default and
  -- records the amount versions, preserving reports from previous months.
  perform public.edit_recurrence_with_history(
    p_id, p_description, p_category_id, p_amount, p_due_day, p_note,
    p_income_person_id, p_expense_person_a_id, p_expense_person_b_id,
    p_expense_person_a_amount
  );

  -- The previous implementation intentionally excluded customized pending
  -- installments. When requested explicitly, synchronize those too, even
  -- if the rule already had the desired amount after an earlier edit.
  if previous.kind = 'expense' and coalesce(p_sync_custom_pending, false) then
    update public.entries as e
      set amount = p_amount,
          expense_person_a_amount = case
            when e.expense_person_a_id is null then null
            when e.expense_person_b_id is null then p_amount
            else greatest(0.01, least(p_amount - 0.01,
              round(e.expense_person_a_amount * p_amount / e.amount, 2)))
          end
      where e.recurrence_id = p_id
        and e.kind = 'expense'
        and e.competence >= effective_month
        and (previous.ends_on is null or e.competence <= previous.ends_on)
        and (previous.stops_before is null or e.competence < previous.stops_before)
        and (previous.archived_from is null or e.competence < previous.archived_from)
        and e.status = 'pending'
        and not e.skipped
        and e.amount is distinct from p_amount
        and (e.archived_from is null or e.archived_from > e.competence);
  end if;

  return query select * from public.recurrences where id = p_id;
end;
$$;

revoke all on function public.edit_recurrence_and_sync_pending(
  uuid,text,uuid,numeric,integer,text,uuid,uuid,uuid,numeric,boolean
) from public, anon;
grant execute on function public.edit_recurrence_and_sync_pending(
  uuid,text,uuid,numeric,integer,text,uuid,uuid,uuid,numeric,boolean
) to authenticated;

notify pgrst, 'reload schema';

commit;
