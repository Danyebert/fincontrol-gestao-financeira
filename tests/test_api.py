import asyncio
from unittest.mock import AsyncMock

import httpx
import pytest

import app as module
from app import app, get_session, Session


PROFILE = {
    "id": "00000000-0000-0000-0000-000000000001",
    "full_name": "Administrador", "email": "admin@example.com", "role": "admin", "active": True,
}
CATEGORY = {"id":"00000000-0000-0000-0000-000000000002", "kind":"expense", "name":"Moradia", "color":"#e38e46"}
RULE_ID = "00000000-0000-0000-0000-000000000003"
ENTRY = {"description":"Aluguel", "kind":"expense", "amount":"1000.00", "category_id":CATEGORY["id"],
         "competence":"2026-10-01", "due_date":"2026-10-10", "status":"pending", "note":""}
RULE = {"id":RULE_ID,"description":"Aluguel", "kind":"expense", "category_id":CATEGORY["id"],
        "amount":"1000.00", "due_day":10, "starts_on":"2026-11-01", "ends_on":"2026-11-01",
        "stops_before":None, "note":""}


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("APP_BASE_URL", "http://127.0.0.1:8000")
    app.dependency_overrides.clear()
    yield ASGIClient()
    app.dependency_overrides.clear()


class ASGIClient:
    """In-process HTTP client without TestClient's background thread."""

    def __init__(self):
        self.cookies = httpx.Cookies()

    def request(self, method, path, *, follow_redirects=True, **kwargs):
        async def exchange():
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app),
                                         base_url="http://127.0.0.1:8000", cookies=self.cookies) as client:
                response = await client.request(method, path, follow_redirects=follow_redirects, **kwargs)
                self.cookies.update(client.cookies)
                return response
        return asyncio.run(exchange())

    def get(self, path, **kwargs):
        return self.request("GET", path, **kwargs)

    def post(self, path, **kwargs):
        return self.request("POST", path, **kwargs)


def authorize(client, role="admin"):
    profile = dict(PROFILE, role=role)
    async def mock_session():
        return Session(token="test-access", user={"id":PROFILE["id"]}, profile=profile)
    app.dependency_overrides[get_session] = mock_session
    client.cookies.set("ff_csrf", "secret")


def test_private_routes_require_authentication(client):
    response = client.get("/", follow_redirects=False)
    assert response.status_code == 303
    assert response.headers["location"] == "/login"
    assert client.get("/api/dashboard?month=2026-10").status_code == 401
    assert client.get("/api/users").status_code == 401


def test_login_page_and_assets_render_without_db(client):
    # FileResponse uses a threadpool; this sandbox forbids worker threads.
    assert "Entre na sua conta" in (module.PUBLIC / "login.html").read_text()
    assert ".kpi-card" in (module.PUBLIC / "app.css").read_text()
    assert client.get("/assets/not-present").status_code == 404
    assert client.get("/health").json() == {"status":"ok"}


def test_month_data_and_projection(client,monkeypatch):
    authorize(client)
    rule = {"id":"00000000-0000-0000-0000-000000000003", "description":"Aluguel",
            "amount":"1000.00","kind":"expense","category_id":CATEGORY["id"],"due_day":10,
            "starts_on":"2026-01-01","ends_on":None}
    monkeypatch.setattr(module,"financial_year",AsyncMock(return_value=([],[rule],[CATEGORY])))
    response = client.get("/api/dashboard?month=2026-10")
    assert response.status_code == 200
    data = response.json()
    assert data["summary"]["expense"] == "1000.00"
    assert data["summary"]["pending_count"] == 1
    assert data["entries"][0]["virtual"] is True
    assert len(data["year"]) == 12
    assert client.get("/api/dashboard?month=2026-13").status_code == 422


def test_create_entry_requires_csrf_and_uses_member_permissions(client,monkeypatch):
    authorize(client,role="member")
    monkeypatch.setattr(module,"check_category",AsyncMock(return_value=None))
    write = AsyncMock(return_value=[dict(ENTRY,id="new-id")])
    monkeypatch.setattr(module,"rest_write",write)
    client.cookies.clear()
    assert client.post("/api/entries",json=ENTRY).status_code == 403
    client.cookies.set("ff_csrf","secret")
    response = client.post("/api/entries",json=ENTRY,headers={"X-CSRF-Token":"secret"})
    assert response.status_code == 200
    assert write.await_count == 1
    assert write.await_args.args[0] == "POST"


def test_creating_income_can_be_pending_or_received(client,monkeypatch):
    authorize(client,role="member")
    monkeypatch.setattr(module,"check_category",AsyncMock(return_value=None))
    write = AsyncMock(return_value=[{"id":"saved"}])
    monkeypatch.setattr(module,"rest_write",write)
    salary = dict(ENTRY,description="Salário",kind="income",amount="2300.00")
    response = client.post("/api/entries",json=salary,headers={"X-CSRF-Token":"secret"})
    assert response.status_code == 200
    payload = write.await_args.args[3]
    assert payload["status"] == "pending"
    assert payload["settled_at"] is None
    assert payload["kind"] == "income"
    received = dict(salary,status="settled",settled_at="2026-10-12")
    response = client.post("/api/entries",json=received,headers={"X-CSRF-Token":"secret"})
    assert response.status_code == 200
    assert write.await_args.args[3]["status"] == "settled"
    assert write.await_args.args[3]["settled_at"] == "2026-10-12"


def test_skipping_income_occurrence_always_stays_pending():
    from app import OccurrenceInput
    salary = dict(ENTRY,kind="income",recurrence_id=RULE_ID,skipped=True)
    row = OccurrenceInput.model_validate(salary)
    assert row.skipped
    assert row.status == "pending"
    assert row.settled_at is None


def test_receiving_recurring_income_persists_only_current_competence(client,monkeypatch):
    authorize(client,role="member")
    income_rule = dict(RULE,kind="income",category_id=CATEGORY["id"],
                       starts_on="2026-10-01",ends_on=None)
    monkeypatch.setattr(module,"rest_one",AsyncMock(return_value=income_rule))
    write = AsyncMock(return_value=[{"id":"received-month"}])
    monkeypatch.setattr(module,"rest_write",write)
    payload = dict(ENTRY,kind="income",recurrence_id=RULE_ID,amount="2300.00",
                   status="settled",settled_at="2026-10-20")
    response = client.request("PUT","/api/occurrences",json=payload,
                              headers={"X-CSRF-Token":"secret"})
    assert response.status_code == 200
    assert write.await_args.args[:2] == ("POST","entries")
    assert write.await_args.args[3]["status"] == "settled"
    assert write.await_args.args[3]["settled_at"] == "2026-10-20"
    assert write.await_args.args[3]["competence"] == "2026-10-01"
    assert write.await_args.args[4] == {"on_conflict":"recurrence_id,competence"}


def test_reopening_received_income_clears_receipt_date(client,monkeypatch):
    authorize(client,role="member")
    previous = dict(ENTRY,id="00000000-0000-0000-0000-000000000008",
                    kind="income",status="settled",settled_at="2026-10-20")
    monkeypatch.setattr(module,"rest_one",AsyncMock(return_value=previous))
    monkeypatch.setattr(module,"check_category",AsyncMock(return_value=None))
    write = AsyncMock(return_value=[{"id":previous["id"]}])
    monkeypatch.setattr(module,"rest_write",write)
    data = dict(previous,status="pending",settled_at="2026-10-20")
    data.pop("id")
    response = client.request("PUT",f"/api/entries/{previous['id']}",json=data,
                              headers={"X-CSRF-Token":"secret"})
    assert response.status_code == 200
    assert write.await_args.args[3]["status"] == "pending"
    assert write.await_args.args[3]["settled_at"] is None


def test_csv_report_distinguishes_pending_and_received_income(client,monkeypatch):
    authorize(client)
    rows = [dict(ENTRY,id="pending-income",kind="income",status="pending",settled_at=None,skipped=False),
            dict(ENTRY,id="received-income",kind="income",status="settled",
                 settled_at="2026-10-12",skipped=False)]
    monkeypatch.setattr(module,"financial_year",AsyncMock(return_value=(rows,[],[CATEGORY])))
    response = client.get("/api/report.csv?year=2026")
    assert response.status_code == 200
    assert "A receber" in response.text
    assert "Recebido" in response.text
    assert "Data de pagamento/recebimento" in response.text


def test_admin_routes_forbidden_to_member(client):
    authorize(client,role="member")
    assert client.get("/api/users").status_code == 403
    assert client.post("/api/recurrences",json={},headers={"X-CSRF-Token":"secret"}).status_code == 403


def test_edit_recurrence_patches_existing_id_and_does_not_create_new_row(client,monkeypatch):
    authorize(client)
    monkeypatch.setattr(module,"rest_one",AsyncMock(return_value=dict(RULE)))
    monkeypatch.setattr(module,"check_category",AsyncMock(return_value=None))
    write = AsyncMock(return_value=[dict(RULE,amount="2300.00")])
    monkeypatch.setattr(module,"rest_write",write)
    response = client.request("PATCH",f"/api/recurrences/{RULE_ID}",json={
        "description":"Salário", "kind":"expense", "amount":"2300.00",
        "category_id":CATEGORY["id"], "due_day":10, "note":""},
        headers={"X-CSRF-Token":"secret"})
    assert response.status_code == 200
    assert write.await_count == 1
    assert write.await_args.args[:2] == ("PATCH", "recurrences")
    assert write.await_args.args[3]["amount"] == "2300.00"
    assert "starts_on" not in write.await_args.args[3]
    assert write.await_args.args[2] == "test-access"
    assert write.await_args.args[4] == {"id":"eq."+RULE_ID}


def test_edit_recurrence_cannot_change_kind_or_category_with_saved_months(client,monkeypatch):
    authorize(client)
    monkeypatch.setattr(module,"rest_one",AsyncMock(return_value=dict(RULE)))
    read = AsyncMock(return_value=[{"id":"registered"}])
    monkeypatch.setattr(module,"rest_list",read)
    write = AsyncMock(return_value=[dict(RULE)])
    monkeypatch.setattr(module,"rest_write",write)
    payload = {"description":"Aluguel", "kind":"income", "amount":"500.00",
               "category_id":CATEGORY["id"], "due_day":10}
    response = client.request("PATCH",f"/api/recurrences/{RULE_ID}",json=payload,
                              headers={"X-CSRF-Token":"secret"})
    assert response.status_code == 422
    assert write.await_count == 0
    second = dict(payload,kind="expense",category_id="00000000-0000-0000-0000-000000000004")
    response = client.request("PATCH",f"/api/recurrences/{RULE_ID}",json=second,
                              headers={"X-CSRF-Token":"secret"})
    assert response.status_code == 422
    assert write.await_count == 0


@pytest.mark.parametrize("month,expected", [("2026-10-01","2026-11-01"),
                                              ("2026-11-01","2026-11-01")])
def test_stop_single_month_or_future_recurrence(client,monkeypatch,month,expected):
    authorize(client)
    monkeypatch.setattr(module,"rest_one",AsyncMock(return_value=dict(RULE)))
    write = AsyncMock(return_value=[dict(RULE,stops_before=expected)])
    monkeypatch.setattr(module,"rest_write",write)
    response = client.post(f"/api/recurrences/{RULE_ID}/stop",json={"month":month},
                           headers={"X-CSRF-Token":"secret"})
    assert response.status_code == 200
    assert write.await_args.args[3] == {"stops_before":expected}
    assert write.await_args.args[4] == {"id":"eq."+RULE_ID}


def test_saved_future_occurrence_remains_editable_after_stop(client,monkeypatch):
    authorize(client)
    stopped = dict(RULE,stops_before="2026-11-01")
    monkeypatch.setattr(module,"rest_one",AsyncMock(return_value=stopped))
    read = AsyncMock(return_value=[{"id":"00000000-0000-0000-0000-000000000006"}])
    monkeypatch.setattr(module,"rest_list",read)
    write = AsyncMock(return_value=[{"id":"00000000-0000-0000-0000-000000000006"}])
    monkeypatch.setattr(module,"rest_write",write)
    payload = dict(ENTRY,competence="2026-11-01",due_date="2026-11-10",recurrence_id=RULE_ID)
    response = client.request("PUT","/api/occurrences",json=payload,
                              headers={"X-CSRF-Token":"secret"})
    assert response.status_code == 200
    assert write.await_args.args[:2] == ("PATCH","entries")
    assert write.await_args.args[4] == {"id":"eq.00000000-0000-0000-0000-000000000006"}
    read.return_value = []
    response = client.request("PUT","/api/occurrences",json=payload,
                              headers={"X-CSRF-Token":"secret"})
    assert response.status_code == 422
    assert write.await_count == 1


def test_incorrect_money_and_competence_rejected(client):
    authorize(client)
    response = client.post("/api/entries",json=dict(ENTRY,amount="2.333"),headers={"X-CSRF-Token":"secret"})
    assert response.status_code == 422
    response = client.post("/api/entries",json=dict(ENTRY,competence="2026-10-02"),headers={"X-CSRF-Token":"secret"})
    assert response.status_code == 422


def test_wrong_origin_rejected_even_if_csrf_matches(client):
    authorize(client)
    response = client.post("/api/entries",json=ENTRY,
                           headers={"Origin":"https://attacker.example","X-CSRF-Token":"secret"})
    assert response.status_code == 403


def test_unknown_account_does_not_receive_cookies(client,monkeypatch):
    monkeypatch.setenv("SUPABASE_URL","https://test.supabase.co")
    monkeypatch.setenv("SUPABASE_ANON_KEY","test-key")
    fake = AsyncMock(return_value=httpx.Response(200,json={"access_token":"a", "refresh_token":"r"}))
    monkeypatch.setattr(module,"sb_call",fake)
    monkeypatch.setattr(module,"auth_user",AsyncMock(return_value={"id":PROFILE["id"]}))
    monkeypatch.setattr(module,"approved_profile",AsyncMock(return_value=None))
    response = client.post("/api/auth/login",json={"email":"nobody@example.com","password":"testpassword"})
    assert response.status_code == 403
    assert "ff_access" not in response.headers.get("set-cookie","")


@pytest.mark.parametrize("value", ["=1+1", "+cmd", "-SUM(1,2)", "@formula", "  =SUM(A1:A2)", "\t=HYPERLINK(...)"])
def test_excel_formula_injection_is_escaped(value):
    assert module.csv_safe(value).startswith("'")


def test_normal_csv_values_are_preserved():
    assert module.csv_safe("Aluguel e condomínio") == "Aluguel e condomínio"
