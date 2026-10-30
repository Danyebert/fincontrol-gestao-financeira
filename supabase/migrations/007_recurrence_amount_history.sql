-- FinControl v1.9.2: edit a recurring amount without losing the past.
-- Apply once after 006. A single transactional RPC updates the rule and any
-- future/current unpaid occurrences still using the previous default amount.
begin;

alter table public.recurrences
  add column if not exists amount_history jsonb not null default '[]'::jsonb;

create or replace function public.edit_recurrence_with_history(
  p_id uuid,
  p_description text,
  p_category_id uuid,
  p_amount numeric,
  p_due_day integer,
  p_note text,
  p_income_person_id uuid,
  p_expense_person_a_id uuid,
  p_expense_person_b_id uuid,
  p_expense_person_a_amount numeric
)
returns setof public.recurrences
language plpgsql security definer set search_path = '' as $$
declare
  previous public.recurrences%rowtype;
  effective_month date;
  history jsonb;
  last_idx integer;
begin
  if not (select public.is_admin()) then
    raise exception 'Administrator access required';
  end if;

  select * into previous from public.recurrences where id = p_id for update;
  if not found then
    raise exception 'Recurrence not found';
  end if;

  if (p_category_id is distinct from previous.category_id) and exists (
    select 1 from public.entries where recurrence_id = p_id
  ) then
    raise exception 'Cannot change the category of a recurrence with saved entries';
  end if;

  effective_month := greatest(
    date_trunc('month', now() at time zone 'America/Sao_Paulo')::date,
    previous.starts_on
  );
  history := previous.amount_history;

  if p_amount is distinct from previous.amount then
    -- Capture the old default for months before the change; the prior months
    -- need no materialized entries and remain consistent in yearly reports.
    if jsonb_array_length(history) = 0 then
      history := jsonb_build_array(jsonb_build_object(
        'from', previous.starts_on::text, 'amount', previous.amount::text
      ));
    end if;

    last_idx := jsonb_array_length(history) - 1;
    if (history -> last_idx ->> 'from')::date = effective_month then
      -- Multiple edits this month replace only this month's version.
      history := jsonb_set(history, array[last_idx::text, 'amount'], to_jsonb(p_amount::text));
    else
      history := history || jsonb_build_array(jsonb_build_object(
        'from', effective_month::text, 'amount', p_amount::text
      ));
    end if;
  end if;

  update public.recurrences
    set description = p_description,
        category_id = p_category_id,
        amount = p_amount,
        due_day = p_due_day,
        note = p_note,
        income_person_id = p_income_person_id,
        expense_person_a_id = p_expense_person_a_id,
        expense_person_b_id = p_expense_person_b_id,
        expense_person_a_amount = p_expense_person_a_amount,
        amount_history = history
    where id = p_id;

  if p_amount is distinct from previous.amount then
    -- Apply the edited amount to unpaid, uncustomized saved months only.
    -- Paid months, previous months, skipped/archived months, explicit monthly
    -- discounts and income with receipts retain their recorded amounts.
    update public.entries as e
      set amount = p_amount,
          expense_person_a_amount = case
            when e.expense_person_a_id is null then null
            when e.expense_person_b_id is null then p_amount
            else greatest(0.01, least(p_amount - 0.01,
              round(e.expense_person_a_amount * p_amount / e.amount, 2)))
          end
      where e.recurrence_id = p_id
        and e.competence >= effective_month
        and e.status = 'pending'
        and not e.skipped
        and e.amount = previous.amount
        and (e.archived_from is null or e.archived_from > e.competence)
        and not exists (
          select 1 from public.income_receipts ir
          where ir.entry_id = e.id and ir.voided_at is null
        );
  end if;

  return query select * from public.recurrences where id = p_id;
end;
$$;

revoke all on function public.edit_recurrence_with_history(
  uuid,text,uuid,numeric,integer,text,uuid,uuid,uuid,numeric
) from public, anon;
grant execute on function public.edit_recurrence_with_history(
  uuid,text,uuid,numeric,integer,text,uuid,uuid,uuid,numeric
) to authenticated;

notify pgrst, 'reload schema';

commit;
