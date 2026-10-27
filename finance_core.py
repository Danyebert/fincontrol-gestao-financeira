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
    return start <= month and (end is None or month <= end) and (stop is None or month < stop)


def merge_month_entries(month: date, saved: list[dict], rules: list[dict]) -> list[dict]:
    """Project recurrence occurrences without writing on reads.

    Saved occurrences replace the projection for their specific month.
    Standalone entries are unaffected. A skipped occurrence remains visible
    as a crossed-out item but is omitted from totals.
    """
    merged = []
    for item in saved:
        saved_item = dict(item, virtual=False)
        # Legacy income entries could be pending before v1.3. Income is
        # recognized when registered; only expenses require manual settlement.
        if saved_item["kind"] == "income" and not saved_item.get("skipped"):
            saved_item["status"] = "settled"
            saved_item["settled_at"] = saved_item.get("settled_at") or saved_item["due_date"]
        merged.append(saved_item)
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
            "amount": str(amount_decimal(rule["amount"])),
            "competence": month.isoformat(),
            "due_date": due_date(month, int(rule["due_day"])).isoformat(),
            "status": "settled" if rule["kind"] == "income" else "pending",
            "settled_at": due_date(month, int(rule["due_day"])).isoformat()
            if rule["kind"] == "income" else None,
            "note": rule.get("note", ""), "recurrence_id": rule_id,
            "skipped": False, "virtual": True,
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
            results["received"] += amount
        elif entry["status"] == "settled":
            results["paid"] += amount
        else:
            results["pending_expense"] += amount
        bucket = income_by_category if kind == "income" else expense_by_category
        category = str(entry["category_id"])
        bucket[category] = bucket.get(category, zero) + amount
    results["balance"] = results["income"] - results["expense"]
    results["realized_balance"] = results["received"] - results["paid"]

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
        "pending_count": sum(x["kind"] == "expense" and x["status"] == "pending"
                             and not x.get("skipped", False) for x in entries),
    }


def valid_uuid(value: str) -> str:
    try:
        return str(UUID(value))
    except (ValueError, AttributeError, TypeError) as error:
        raise ValueError("Identificador inválido") from error
