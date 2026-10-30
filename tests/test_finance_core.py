from datetime import date
from decimal import Decimal

import pytest

from finance_core import (amount_decimal, due_date, merge_month_entries, month_start,
                          recurrence_active, recurrence_amount_for_month, summarize, summarize_people)


def test_edited_fixed_expense_updates_current_and_future_without_repricing_past():
    rule = {
        "id": "00000000-0000-0000-0000-000000000079", "description": "Condomínio",
        "kind": "expense", "category_id": "home", "amount": "650.00",
        "starts_on": "2026-01-01", "ends_on": None, "due_day": 10,
        "amount_history": [
            {"from": "2026-01-01", "amount": "500.00"},
            {"from": "2026-10-01", "amount": "650.00"},
        ],
    }
    earlier = merge_month_entries(date(2026, 9, 1), [], [rule])
    october = merge_month_entries(date(2026, 10, 1), [], [rule])
    november = merge_month_entries(date(2026, 11, 1), [], [rule])
    assert recurrence_amount_for_month(rule, date(2026, 9, 1)) == 500
    assert [summarize(rows)["expense"] for rows in (earlier, october, november)] == [
        "500.00", "650.00", "650.00",
    ]
    extra = dict(rule, id="00000000-0000-0000-0000-000000000080",
                 description="Energia", amount="180.00", amount_history=[])
    october_with_extra = merge_month_entries(date(2026, 10, 1), [], [rule, extra])
    assert summarize(october_with_extra)["expense"] == "830.00"
    assert summarize(october_with_extra)["pending_expense"] == "830.00"


def test_saved_paid_and_pending_months_override_the_rule_until_database_sync():
    rule = {
        "id": "00000000-0000-0000-0000-000000000079", "description": "Condomínio",
        "kind": "expense", "category_id": "home", "amount": "650.00",
        "starts_on": "2026-01-01", "ends_on": None, "due_day": 10,
        "amount_history": [
            {"from": "2026-01-01", "amount": "500.00"},
            {"from": "2026-10-01", "amount": "650.00"},
        ],
    }
    paid = {"id": "paid", "recurrence_id": rule["id"], "description": "Condomínio",
            "kind": "expense", "category_id": "home", "amount": "500.00",
            "competence": "2026-10-01", "due_date": "2026-10-10", "status": "settled"}
    adjusted = dict(paid, id="adjusted", competence="2026-11-01", due_date="2026-11-10",
                    amount="480.00", status="pending")
    assert summarize(merge_month_entries(date(2026, 10, 1), [paid], [rule]))["expense"] == "500.00"
    assert summarize(merge_month_entries(date(2026, 11, 1), [adjusted], [rule]))["expense"] == "480.00"


def test_extra_expense_is_counted_once_alongside_a_paid_fixed_expense():
    rule = {
        "id": "00000000-0000-0000-0000-000000000079", "description": "Apartamento",
        "kind": "expense", "category_id": "home", "amount": "1460.00",
        "starts_on": "2026-01-01", "ends_on": None, "due_day": 10,
    }
    fixed_paid = {
        "id": "paid", "recurrence_id": rule["id"], "description": "Apartamento",
        "kind": "expense", "category_id": "home", "amount": "1460.00",
        "competence": "2026-11-01", "due_date": "2026-11-10", "status": "settled",
    }
    extra = {
        "id": "extra", "recurrence_id": None, "description": "Extra: Apartamento",
        "kind": "expense", "category_id": "home", "amount": "150.00",
        "competence": "2026-11-01", "due_date": "2026-11-15", "status": "pending",
    }
    rows = merge_month_entries(date(2026, 11, 1), [fixed_paid, extra], [rule])
    total = summarize(rows)
    assert len(rows) == 2
    assert total["expense"] == "1610.00"
    assert total["paid"] == "1460.00"
    assert total["pending_expense"] == "150.00"


PERSON_A = "00000000-0000-0000-0000-000000000031"
PERSON_B = "00000000-0000-0000-0000-000000000032"
PEOPLE = [{"id":PERSON_A,"name":"Danyebert"},{"id":PERSON_B,"name":"Esposa"}]


def test_income_2000_plus_3000_pays_all_family_bills_as_one_cash_pool():
    month = [
        {"kind":"income","income_person_id":PERSON_A,"amount":"2000.00","status":"settled"},
        {"kind":"income","income_person_id":PERSON_B,"amount":"3000.00","status":"settled"},
        {"kind":"expense","amount":"1460.00","status":"pending"},
        {"kind":"expense","amount":"2540.00","status":"settled"},
    ]
    joint = summarize([dict(row,category_id="test") for row in month])
    origins = summarize_people(month, PEOPLE)
    assert joint["income"] == "5000.00"
    assert joint["expense"] == "4000.00"
    assert joint["balance"] == "1000.00"
    assert [x["income"] for x in origins["people"]] == ["2000.00", "3000.00"]
    assert "expense" not in origins["people"][0]


def test_couple_budget_pools_both_incomes_and_pays_whole_apartment_once():
    rows = [
        {"kind":"income","income_person_id":PERSON_A,"amount":"3200.00","status":"settled","skipped":False},
        {"kind":"income","income_person_id":PERSON_B,"amount":"2700.00","status":"pending","skipped":False},
        {"kind":"income","income_person_id":PERSON_B,"amount":"400.00","status":"settled","skipped":False},
        {"kind":"expense","amount":"1460.00","status":"pending","skipped":False,
         "expense_person_a_id":PERSON_A,"expense_person_b_id":PERSON_B,"expense_person_a_amount":"730.00"},
    ]
    origin = summarize_people(rows, PEOPLE)
    combined = summarize([dict(row,category_id="test") for row in rows])
    assert origin["people"][0]["income"] == "3200.00"
    assert origin["people"][1]["income"] == "3100.00"
    assert origin["people"][1]["received"] == "400.00"
    assert combined["income"] == "6300.00"
    assert combined["expense"] == "1460.00"
    assert combined["balance"] == "4840.00"
    assert "expense" not in origin["people"][0]


def test_old_transactions_remain_visible_but_unassigned_until_edited():
    rows = [
        {"kind":"income","amount":"120.00","status":"settled","skipped":False},
        {"kind":"expense","amount":"85.00","status":"settled","skipped":False},
    ]
    report = summarize_people(rows, PEOPLE)
    assert report["unassigned_income"] == "120.00"
    assert "unassigned_expense" not in report
    assert summarize([dict(row,category_id="test") for row in rows])["expense"] == "85.00"
    assert all(row["income"] == "0.00" for row in report["people"])


def test_previous_split_metadata_does_not_affect_shared_budget():
    rule = dict(RULE,amount="1460.00",expense_person_a_id=PERSON_A,
                expense_person_b_id=PERSON_B,expense_person_a_amount="730.00")
    virtual = merge_month_entries(date(2026,11,1),[],[rule])[0]
    result = summarize_people([virtual],PEOPLE)
    assert [row["income"] for row in result["people"]] == ["0.00","0.00"]
    assert summarize([virtual])["expense"] == "1460.00"
    single = dict(virtual,expense_person_b_id=None,expense_person_a_amount="1460.00",status="settled")
    result = summarize_people([single],PEOPLE)
    assert [row["income"] for row in result["people"]] == ["0.00","0.00"]
    assert summarize([single])["paid"] == "1460.00"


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
    assert results["after_pending_bills"] == "5000.20"
    assert results["pending_count"] == 1


def test_monthly_cash_flow_matches_received_minus_paid_and_pending_bills():
    rows = [
        {"kind": "income", "amount": "5281.00", "status": "pending", "received_amount": "4816.00",
         "category_id": "income"},
        {"kind": "expense", "amount": "2859.37", "status": "settled", "category_id": "home"},
        {"kind": "expense", "amount": "2870.89", "status": "pending", "category_id": "home"},
    ]
    report = summarize(rows)
    assert report["received"] == "4816.00"
    assert report["paid"] == "2859.37"
    assert report["realized_balance"] == "1956.63"
    assert report["pending_expense"] == "2870.89"
    assert report["pending_income"] == "465.00"
    assert report["after_pending_bills"] == "-914.26"
    assert report["balance"] == "-449.26"
    assert Decimal(report["after_pending_bills"]) + Decimal(report["pending_income"]) == Decimal(report["balance"])


def test_cash_flow_with_no_receipts_and_open_bills_is_negative():
    rows = [
        {"kind": "income", "amount": "1000.00", "status": "pending", "category_id": "income"},
        {"kind": "expense", "amount": "400.00", "status": "pending", "category_id": "home"},
    ]
    report = summarize(rows)
    assert report["realized_balance"] == "0.00"
    assert report["pending_expense"] == "400.00"
    assert report["after_pending_bills"] == "-400.00"


def test_partial_freelance_receipts_count_once_in_couple_budget():
    freelance = {"id":"freelance","description":"Site","kind":"income", "amount":"1500.00",
                 "category_id":"freelance", "income_person_id":PERSON_A,
                 "competence":"2026-10-01","due_date":"2026-10-31",
                 "status":"pending","settled_at":None,"skipped":False}
    history = {"freelance":[
        {"amount":"400.00","received_on":"2026-10-05","voided_at":None},
        {"amount":"600.00","received_on":"2026-10-15","voided_at":None},
    ]}
    entries = merge_month_entries(date(2026, 10, 1), [freelance], [], history)
    report = summarize(entries)
    person = summarize_people(entries, PEOPLE)["people"][0]
    assert entries[0]["received_amount"] == "1000.00"
    assert entries[0]["remaining_amount"] == "500.00"
    assert report["income"] == "1500.00"  # no second revenue row
    assert report["received"] == "1000.00"
    assert report["pending_income"] == "500.00"
    assert report["pending_count"] == 1
    assert person["received"] == "1000.00" and person["pending_income"] == "500.00"
    history["freelance"].append({"amount":"500.00","received_on":"2026-10-28","voided_at":None})
    paid = merge_month_entries(date(2026, 10, 1), [dict(freelance,status="settled")], [], history)
    assert summarize(paid)["received"] == "1500.00"
    assert summarize(paid)["pending_count"] == 0
    history["freelance"][1]["voided_at"] = "2026-10-29T12:00:00Z"
    reversed_entry = merge_month_entries(date(2026, 10, 1),
                                         [dict(freelance,status="pending")], [], history)
    assert summarize(reversed_entry)["received"] == "900.00"
    assert summarize(reversed_entry)["pending_income"] == "600.00"


def test_archiving_recurring_income_changes_only_months_from_cutoff():
    rule = dict(RULE,kind="income",category_id="salary",amount="2000.00",
                archived_from="2026-11-01")
    october = merge_month_entries(date(2026, 10, 1), [], [rule])
    november = merge_month_entries(date(2026, 11, 1), [], [rule])
    assert summarize(october)["income"] == "2000.00"
    assert november == []
    saved_future = {"id":"saved-future","recurrence_id":rule["id"],"kind":"income",
                    "category_id":"salary","description":"Salário","amount":"2000.00",
                    "competence":"2026-11-01","due_date":"2026-11-10",
                    "status":"pending","skipped":False}
    # A saved future occurrence is retained in the DB, but is hidden from new reports.
    assert merge_month_entries(date(2026, 11, 1), [saved_future], [rule]) == []
    saved_october = dict(saved_future,id="saved-oct",competence="2026-10-01")
    assert len(merge_month_entries(date(2026, 10, 1), [saved_october], [rule])) == 1


def test_archiving_one_off_never_changes_older_months():
    october = {"id":"oct","kind":"expense","description":"Mercado","category_id":"home",
               "amount":"100.00","due_date":"2026-10-15","competence":"2026-10-01",
               "status":"pending","skipped":False,"archived_from":"2026-11-01"}
    assert len(merge_month_entries(date(2026, 10, 1), [october], [])) == 1
    november = dict(october,id="nov",competence="2026-11-01")
    assert merge_month_entries(date(2026, 11, 1), [november], []) == []


@pytest.mark.parametrize("value", ["NaN", "Infinity", "-1", "0", "1.001", "100000000000"])
def test_invalid_amounts_rejected(value):
    with pytest.raises(ValueError):
        amount_decimal(value)


@pytest.mark.parametrize("value", ["2026-13", "2026-00", "2026-10-02", "now", "2026-2"])
def test_invalid_months_rejected(value):
    with pytest.raises(ValueError):
        month_start(value)
