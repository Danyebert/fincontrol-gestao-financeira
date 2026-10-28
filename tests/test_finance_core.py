from datetime import date
from decimal import Decimal

import pytest

from finance_core import amount_decimal, due_date, merge_month_entries, month_start, recurrence_active, summarize


RULE = {
    "id": "00000000-0000-0000-0000-000000000011",
    "description": "Internet", "kind": "expense", "category_id": "category-expense",
    "amount": "139.90", "due_day": 31, "starts_on": "2026-01-01", "ends_on": None,
}


def test_recurring_rule_appears_each_month_without_materialization():
    october = merge_month_entries(date(2026, 10, 1), [], [RULE])
    november = merge_month_entries(date(2026, 11, 1), [], [RULE])
    assert len(october) == len(november) == 1
    assert october[0]["virtual"] and november[0]["virtual"]
    assert october[0]["due_date"] == "2026-10-31"
    assert november[0]["due_date"] == "2026-11-30"


def test_february_clamps_payment_date_including_leap_year():
    assert due_date(date(2028, 2, 1), 31) == date(2028, 2, 29)
    assert due_date(date(2027, 2, 1), 31) == date(2027, 2, 28)


def test_saved_occurrence_overrides_only_its_month():
    saved = [{
        "id": "saved", "recurrence_id": RULE["id"], "competence": "2026-10-01",
        "description": "Internet promocional", "amount": "100.00", "category_id": RULE["category_id"],
        "kind": "expense", "due_date": "2026-10-18", "status": "settled",
        "settled_at": "2026-10-18", "skipped": False,
    }]
    october = merge_month_entries(date(2026, 10, 1), saved, [RULE])
    november = merge_month_entries(date(2026, 11, 1), [], [RULE])
    assert len(october) == 1
    assert october[0]["amount"] == "100.00"
    assert not october[0]["virtual"]
    assert november[0]["amount"] == "139.90"


def test_skip_discounts_monthly_totals():
    entry = merge_month_entries(date(2026, 10, 1), [], [RULE])[0]
    assert summarize([entry])["expense"] == "139.90"
    entry["skipped"] = True
    assert summarize([entry])["expense"] == "0.00"


def test_month_window_of_rules():
    old = dict(RULE, starts_on="2025-01-01", ends_on="2026-09-01")
    new = dict(RULE, id="00000000-0000-0000-0000-000000000012", starts_on="2026-10-01", amount="149.90")
    september = merge_month_entries(date(2026, 9, 1), [], [old, new])
    october = merge_month_entries(date(2026, 10, 1), [], [old, new])
    assert [e["amount"] for e in september] == ["139.90"]
    assert [e["amount"] for e in october] == ["149.90"]


def test_stopping_in_first_month_prevents_projection_without_erasing_saved_entries():
    future = dict(RULE, starts_on="2026-11-01", ends_on="2026-11-01",
                  stops_before="2026-11-01")
    assert not recurrence_active(future, date(2026, 11, 1))
    assert merge_month_entries(date(2026, 11, 1), [], [future]) == []
    saved = [{"id":"registered", "recurrence_id":future["id"], "competence":"2026-11-01",
              "description":"Internet", "kind":"expense", "category_id":future["category_id"],
              "amount":"120.00", "due_date":"2026-11-10", "status":"settled",
              "settled_at":"2026-11-10", "skipped":False}]
    actual = merge_month_entries(date(2026, 11, 1), saved, [future])
    assert len(actual) == 1 and actual[0]["id"] == "registered"


def test_stopping_in_later_month_keeps_prior_months():
    stopped = dict(RULE, starts_on="2026-10-01", stops_before="2026-12-01")
    assert recurrence_active(stopped, date(2026, 10, 1))
    assert recurrence_active(stopped, date(2026, 11, 1))
    assert not recurrence_active(stopped, date(2026, 12, 1))


def test_recurring_income_starts_pending_until_month_is_received():
    salary = dict(RULE, kind="income", category_id="salary", amount="2300.00",
                  description="Salário")
    row = merge_month_entries(date(2026, 11, 1), [], [salary])[0]
    assert row["status"] == "pending"
    assert row["settled_at"] is None
    summary = summarize([row])
    assert summary["income"] == "2300.00"
    assert summary["received"] == "0.00"
    assert summary["realized_balance"] == "0.00"
    assert summary["pending_count"] == 1
    assert summary["pending_income"] == "2300.00"


def test_pending_income_status_is_preserved_without_silent_conversion():
    old_income = {
        "id":"salary-saved", "kind":"income", "recurrence_id":None,
        "category_id":"salary", "description":"Salário", "amount":"2300.00",
        "competence":"2026-11-01", "due_date":"2026-11-10",
        "status":"pending", "settled_at":None, "skipped":False,
    }
    rows = merge_month_entries(date(2026, 11, 1), [old_income], [])
    assert rows[0]["status"] == "pending"
    assert rows[0]["settled_at"] is None
    assert old_income["status"] == "pending"  # read projection does not mutate DB rows
    report = summarize(rows)
    assert report["received"] == "0.00" and report["pending_count"] == 1
    assert report["pending_income"] == "2300.00"
    expense = dict(old_income, id="expense", kind="expense", amount="100.00")
    expense_report = summarize([expense])
    assert expense_report["pending_count"] == 1
    assert expense_report["pending_expense"] == "100.00"


def test_receiving_one_month_of_salary_does_not_receive_other_months():
    salary = dict(RULE, kind="income", category_id="salary", amount="2300.00",
                  description="Salário")
    saved = [{"id":"payment-nov", "kind":"income", "recurrence_id":salary["id"],
              "category_id":"salary", "description":"Salário", "amount":"2300.00",
              "competence":"2026-11-01", "due_date":"2026-11-30",
              "status":"settled", "settled_at":"2026-11-28", "skipped":False}]
    november = merge_month_entries(date(2026, 11, 1), saved, [salary])
    december = merge_month_entries(date(2026, 12, 1), [], [salary])
    assert len(november) == 1 and not november[0]["virtual"]
    assert november[0]["status"] == "settled"
    assert summarize(november)["received"] == "2300.00"
    assert december[0]["status"] == "pending"
    assert summarize(december)["received"] == "0.00"


def test_existing_received_income_keeps_its_settlement_date():
    received = {"id":"paid", "kind":"income", "recurrence_id":None,
                "category_id":"salary", "description":"Salário", "amount":"1800.00",
                "competence":"2026-10-01", "due_date":"2026-10-10",
                "status":"settled", "settled_at":"2026-10-12", "skipped":False}
    row = merge_month_entries(date(2026, 10, 1), [received], [])[0]
    assert row["settled_at"] == "2026-10-12"
    assert summarize([row])["received"] == "1800.00"


def test_pending_income_and_expense_are_both_counted_as_pending():
    rows = [
        {"kind":"income", "amount":"1000.00", "status":"pending", "category_id":"salary"},
        {"kind":"expense", "amount":"100.00", "status":"pending", "category_id":"home"},
        {"kind":"income", "amount":"250.00", "status":"settled", "category_id":"salary"},
        {"kind":"expense", "amount":"50.00", "status":"settled", "category_id":"home"},
    ]
    report = summarize(rows)
    assert report["income"] == "1250.00"
    assert report["expense"] == "150.00"
    assert report["received"] == "250.00"
    assert report["paid"] == "50.00"
    assert report["realized_balance"] == "200.00"
    assert report["pending_income"] == "1000.00"
    assert report["pending_expense"] == "100.00"
    assert report["pending_count"] == 2


def test_skipped_income_is_not_counted_as_received():
    salary = dict(RULE, kind="income", category_id="salary", amount="2300.00")
    skipped = dict(merge_month_entries(date(2026, 11, 1), [], [salary])[0],
                   skipped=True, status="pending", settled_at=None)
    report = summarize([skipped])
    assert report["received"] == "0.00"
    assert report["pending_count"] == 0


def test_summary_sums_cents_exactly_and_tracks_settlement():
    entries = [
        {"kind": "income", "amount": "5000.50", "status": "settled", "category_id":"income", "skipped":False},
        {"kind": "expense", "amount": "0.10", "status": "pending", "category_id":"expense", "skipped":False},
        {"kind": "expense", "amount": "0.20", "status": "settled", "category_id":"expense", "skipped":False},
    ]
    results = summarize(entries)
    assert results["income"] == "5000.50"
    assert results["expense"] == "0.30"
    assert results["balance"] == "5000.20"
    assert results["realized_balance"] == "5000.30"
    assert results["pending_count"] == 1


@pytest.mark.parametrize("value", ["NaN", "Infinity", "-1", "0", "1.001", "100000000000"])
def test_invalid_amounts_rejected(value):
    with pytest.raises(ValueError):
        amount_decimal(value)


@pytest.mark.parametrize("value", ["2026-13", "2026-00", "2026-10-02", "now", "2026-2"])
def test_invalid_months_rejected(value):
    with pytest.raises(ValueError):
        month_start(value)
