"""Pure finance domain rules, independent of FastAPI and Supabase."""

from __future__ import annotations

from calendar import monthrange
from datetime import date
from decimal import Decimal, InvalidOperation
from uuid import UUID


def month_start(value: str) -> date:
    """Accept only an ISO YYYY-MM or an ISO first-day YYYY-MM-01."""
    try:
        if len(value) == 7 and value[4] == "-":
            parsed = date.fromisoformat(value + "-01")
        else:
            parsed = date.fromisoformat(value)
            if parsed.day != 1:
                raise ValueError("Month must start on day one")
        return parsed.replace(day=1)
    except (TypeError, ValueError) as error:
        raise ValueError("Use um mês válido no formato AAAA-MM") from error


def next_month(month: date) -> date:
    return date(month.year + (month.month == 12), (month.month % 12) + 1, 1)


def previous_month(month: date) -> date:
    return date(month.year - (month.month == 1), ((month.month - 2) % 12) + 1, 1)


def due_date(month: date, day: int) -> date:
    return date(month.year, month.month, min(day, monthrange(month.year, month.month)[1]))


def amount_decimal(value: object) -> Decimal:
    try:
        amount = Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError) as error:
        raise ValueError("Valor monetário inválido") from error
    if not amount.is_finite() or not Decimal("0") < amount <= Decimal("99999999999.99"):
        raise ValueError("Valor deve ser maior que zero e válido")
    if amount.as_tuple().exponent < -2:
        raise ValueError("Use no máximo duas casas decimais")
    return amount.quantize(Decimal("0.01"))


def recurrence_active(rule: dict, month: date) -> bool:
    start = date.fromisoformat(rule["starts_on"])
    end = date.fromisoformat(rule["ends_on"]) if rule.get("ends_on") else None
    stop = date.fromisoformat(rule["stops_before"]) if rule.get("stops_before") else None
    archived = date.fromisoformat(rule["archived_from"]) if rule.get("archived_from") else None
    return (start <= month and (end is None or month <= end)
            and (stop is None or month < stop) and (archived is None or month < archived))


def recurrence_amount_for_month(rule: dict, month: date) -> Decimal:
    """Use the amount in effect for this month, retaining old projected totals."""
    history = rule.get("amount_history") or []
    value = amount_decimal(history[0]["amount"]) if history else amount_decimal(rule["amount"])
    for change in history:
        if date.fromisoformat(change["from"]) > month:
            break
        value = amount_decimal(change["amount"])
    return value


def income_received_amount(entry: dict) -> Decimal:
    """Use recorded partial receipts; retain full settlement for legacy income."""
    if entry["kind"] != "income":
        return Decimal("0.00")
    if "received_amount" in entry:
        return Decimal(str(entry["received_amount"]))
    return amount_decimal(entry["amount"]) if entry["status"] == "settled" else Decimal("0.00")


def entry_archived(entry: dict, month: date, rule: dict | None = None) -> bool:
    def reached(record: dict | None) -> bool:
        return bool(record and record.get("archived_from")
                    and date.fromisoformat(record["archived_from"]) <= month)
    return reached(entry) or reached(rule)


def merge_month_entries(month: date, saved: list[dict], rules: list[dict],
                        receipts_by_entry: dict[str, list[dict]] | None = None) -> list[dict]:
    """Project recurrence occurrences without writing on reads.

    Saved occurrences replace the projection for their specific month.
    Standalone entries are unaffected. A skipped occurrence remains visible
    as a crossed-out item but is omitted from totals.
    """
    by_rule = {str(rule["id"]): rule for rule in rules}
    # A saved occurrence still suppresses its projection after being archived.
    # Historical months before the effective date retain their original values.
    merged = []
    for item in saved:
        rule = by_rule.get(str(item.get("recurrence_id")))
        if entry_archived(item, month, rule):
            continue
        record = dict(item, virtual=False)
        if record["kind"] == "income":
            history = (receipts_by_entry or {}).get(str(record["id"]), [])
            total = sum((amount_decimal(r["amount"]) for r in history if not r.get("voided_at")),
                        Decimal("0.00"))
            if not history and record["status"] == "settled":
                total = amount_decimal(record["amount"])  # pre-v1.9 paid records
            record["receipts"] = history
            record["received_amount"] = str(total)
            record["remaining_amount"] = str(max(Decimal("0.00"), amount_decimal(record["amount"]) - total))
        merged.append(record)
    overrides = {str(item["recurrence_id"]) for item in saved if item.get("recurrence_id")}
    for rule in rules:
        rule_id = str(rule["id"])
        if not recurrence_active(rule, month) or rule_id in overrides:
            continue
        merged.append({
            "id": f"virtual:{rule_id}:{month.strftime('%Y-%m')}",
            "description": rule["description"],
            "kind": rule["kind"],
            "category_id": rule["category_id"],
            "amount": str(recurrence_amount_for_month(rule, month)),
            "competence": month.isoformat(),
            "due_date": due_date(month, int(rule["due_day"])).isoformat(),
            "status": "pending", "settled_at": None,
            "note": rule.get("note", ""), "recurrence_id": rule_id,
            "income_person_id": rule.get("income_person_id"),
            "expense_person_a_id": rule.get("expense_person_a_id"),
            "expense_person_b_id": rule.get("expense_person_b_id"),
            "expense_person_a_amount": rule.get("expense_person_a_amount"),
            "skipped": False, "virtual": True,
            "received_amount": "0.00" if rule["kind"] == "income" else None,
            "remaining_amount": str(recurrence_amount_for_month(rule, month)) if rule["kind"] == "income" else None,
            "receipts": [],
        })
    merged.sort(key=lambda item: (item["due_date"], item["description"].lower(), str(item["id"])))
    return merged


def summarize(entries: list[dict], categories: list[dict] | None = None) -> dict:
    zero = Decimal("0.00")
    results = {
        "income": zero, "expense": zero, "received": zero, "paid": zero,
        "pending_income": zero, "pending_expense": zero,
    }
    expense_by_category: dict[str, Decimal] = {}
    income_by_category: dict[str, Decimal] = {}
    for entry in entries:
        if entry.get("skipped"):
            continue
        amount = amount_decimal(entry["amount"])
        kind = entry["kind"]
        results[kind] += amount
        if kind == "income":
            received = income_received_amount(entry)
            results["received"] += received
            results["pending_income"] += amount - received
        elif entry["status"] == "settled":
            results["paid"] += amount
        else:
            results["pending_expense"] += amount
        bucket = income_by_category if kind == "income" else expense_by_category
        category = str(entry["category_id"])
        bucket[category] = bucket.get(category, zero) + amount
    results["balance"] = results["income"] - results["expense"]
    results["realized_balance"] = results["received"] - results["paid"]
    # Cash already received, minus paid bills and still-open expenses. Do not
    # include expected income here; it has not entered the household cash pool.
    results["after_pending_bills"] = results["realized_balance"] - results["pending_expense"]

    names = {str(c["id"]): c["name"] for c in (categories or [])}
    colors = {str(c["id"]): c["color"] for c in (categories or [])}

    def items(values: dict[str, Decimal]) -> list[dict]:
        return [
            {"id": key, "name": names.get(key, "Outros"), "color": colors.get(key, "#94a3b8"), "total": str(value)}
            for key, value in sorted(values.items(), key=lambda kv: kv[1], reverse=True)
        ]

    return {
        **{key: str(value) for key, value in results.items()},
        "expenses_by_category": items(expense_by_category),
        "income_by_category": items(income_by_category),
        "count": sum(not x.get("skipped", False) for x in entries),
        "pending_count": sum(not x.get("skipped", False) and (
            (x["kind"] == "income" and income_received_amount(x) < amount_decimal(x["amount"]))
            or (x["kind"] == "expense" and x["status"] == "pending")) for x in entries),
    }


def summarize_people(entries: list[dict], people: list[dict]) -> dict:
    """Attribute income to its earner; expenses belong to the shared pool.

    A salary or freelance is tagged with a person, but family bills are paid
    from the combined income, regardless of previous optional split metadata.
    """
    zero = Decimal("0.00")
    totals = {str(p["id"]): {
        "id": str(p["id"]), "name": p["name"],
        "income": zero, "received": zero, "pending_income": zero,
    } for p in people}
    missing_income = zero
    for entry in entries:
        if entry.get("skipped") or entry["kind"] != "income":
            continue
        amount = amount_decimal(entry["amount"])
        person = totals.get(str(entry.get("income_person_id")))
        if person is None:
            missing_income += amount
        else:
            person["income"] += amount
            received = income_received_amount(entry)
            person["received"] += received
            person["pending_income"] += amount - received

    rows = []
    for item in totals.values():
        rows.append({key: str(value) if isinstance(value, Decimal) else value
                     for key, value in item.items()})
    return {
        "people": rows,
        "unassigned_income": str(missing_income),
    }


def valid_uuid(value: str) -> str:
    try:
        return str(UUID(value))
    except (ValueError, AttributeError, TypeError) as error:
        raise ValueError("Identificador inválido") from error
