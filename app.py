"""Vercel-compatible FastAPI backend with Supabase Auth and PostgREST.

Only the Python server sees Supabase credentials and HTTP-only auth cookies.
The database enforces its own RLS for every user-facing data operation.
"""

from __future__ import annotations

import csv
import hmac
import io
import os
import secrets
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

import httpx
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from finance_core import (
    amount_decimal,
    merge_month_entries,
    month_start,
    summarize,
    valid_uuid,
)

load_dotenv()
ROOT = Path(__file__).parent
PUBLIC = ROOT / "static"
COOKIE_ACCESS = "ff_access"
COOKIE_REFRESH = "ff_refresh"
COOKIE_CSRF = "ff_csrf"
app = FastAPI(title="FinControl - Gestão Financeira", docs_url=None, redoc_url=None, openapi_url=None)


def settings() -> tuple[str, str]:
    url = os.getenv("SUPABASE_URL", "").rstrip("/")
    key = os.getenv("SUPABASE_ANON_KEY", "")
    if not url.startswith("https://") or not key:
        raise HTTPException(503, "Configure SUPABASE_URL e SUPABASE_ANON_KEY no servidor.")
    return url, key


def base_url() -> str:
    value = os.getenv("APP_BASE_URL", "").rstrip("/")
    if not value.startswith(("https://", "http://127.0.0.1:", "http://localhost:")):
        raise HTTPException(503, "Configure APP_BASE_URL corretamente.")
    if os.getenv("APP_ENV") == "production" and not value.startswith("https://"):
        raise HTTPException(503, "APP_BASE_URL deve utilizar HTTPS em produção.")
    return value


async def sb_call(
    method: str, path: str, *, token: str | None = None,
    params: dict | None = None, payload: dict | list | None = None,
    service: bool = False, prefer: str | None = None,
) -> httpx.Response:
    url, public_key = settings()
    auth_key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "") if service else public_key
    if not auth_key:
        raise HTTPException(503, "Configure SUPABASE_SERVICE_ROLE_KEY para gerenciar usuários.")
    headers = {
        "apikey": auth_key,
        "Accept": "application/json",
    }
    # Modern sb_publishable_* keys are API keys, not JWT bearer tokens.
    # Public Auth endpoints need apikey only; user data calls carry a JWT.
    if service or token:
        headers["Authorization"] = "Bearer " + (auth_key if service else token)
    if prefer:
        headers["Prefer"] = prefer
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            response = await client.request(method, url + path, headers=headers, params=params, json=payload)
        return response
    except httpx.RequestError as error:
        raise HTTPException(503, "Supabase indisponível. Tente novamente em instantes.") from error


def assert_ok(response: httpx.Response, message: str = "Falha ao consultar os dados") -> None:
    if response.status_code >= 400:
        if response.status_code == 401:
            raise HTTPException(401, "Sessão inválida. Entre novamente.")
        if response.status_code == 403:
            raise HTTPException(403, "Operação não permitida.")
        if response.status_code in (409, 422):
            raise HTTPException(409, "Registro em conflito com os dados existentes.")
        raise HTTPException(502, message)


async def rest_list(table: str, token: str, params: dict | None = None) -> list[dict]:
    result: list[dict] = []
    for offset in range(0, 30_000, 1000):
        query = dict(params or {})
        query.update({"limit": "1000", "offset": str(offset)})
        response = await sb_call("GET", f"/rest/v1/{table}", token=token, params=query)
        assert_ok(response)
        rows = response.json()
        result.extend(rows)
        if len(rows) < 1000:
            return result
    raise HTTPException(413, "Volume excessivo. Use um período menor.")


async def rest_one(table: str, token: str, row_id: str) -> dict:
    rows = await rest_list(table, token, {"id": "eq." + valid_uuid(row_id), "select": "*"})
    if not rows:
        raise HTTPException(404, "Registro não encontrado.")
    return rows[0]


async def rest_write(method: str, table: str, token: str, payload: dict | list | None,
                     params: dict | None = None, prefer: str = "return=representation") -> list[dict]:
    response = await sb_call(method, f"/rest/v1/{table}", token=token, payload=payload,
                             params=params, prefer=prefer)
    assert_ok(response, "Não foi possível salvar. Verifique os campos e tente novamente.")
    return response.json() if response.content else []


async def auth_user(token: str) -> dict | None:
    response = await sb_call("GET", "/auth/v1/user", token=token)
    return response.json() if response.status_code == 200 else None


async def approved_profile(token: str, user_id: str) -> dict | None:
    rows = await rest_list("app_users", token, {"id": "eq." + valid_uuid(user_id),
                                               "select": "id,email,full_name,role,active"})
    return rows[0] if rows and rows[0]["active"] else None


class Session(BaseModel):
    token: str
    user: dict
    profile: dict


async def get_session(request: Request) -> Session:
    token = request.cookies.get(COOKIE_ACCESS)
    refresh = request.cookies.get(COOKIE_REFRESH)
    if not token and not refresh:
        raise HTTPException(401, "Faça login para continuar.")
    user = await auth_user(token) if token else None
    if not user and refresh:
        response = await sb_call("POST", "/auth/v1/token", params={"grant_type": "refresh_token"},
                                 payload={"refresh_token": refresh})
        if response.status_code == 200:
            renewed = response.json()
            token = renewed["access_token"]
            request.state.renewed = renewed
            user = await auth_user(token)
    if not user or not token:
        raise HTTPException(401, "Sessão expirada. Entre novamente.")
    profile = await approved_profile(token, user["id"])
    if not profile:
        raise HTTPException(403, "Sua conta não tem acesso autorizado.")
    return Session(token=token, user=user, profile=profile)


async def require_admin(session: Annotated[Session, Depends(get_session)]) -> Session:
    if session.profile["role"] != "admin":
        raise HTTPException(403, "Somente administradores podem realizar esta ação.")
    return session


UserSession = Annotated[Session, Depends(get_session)]
AdminSession = Annotated[Session, Depends(require_admin)]


def csrf_guard(request: Request) -> None:
    origin = request.headers.get("origin")
    expected_origin = base_url()
    if origin and origin.rstrip("/") != expected_origin:
        raise HTTPException(403, "Origem inválida.")
    sent = request.headers.get("X-CSRF-Token", "")
    stored = request.cookies.get(COOKIE_CSRF, "")
    if not sent or not stored or not hmac.compare_digest(sent, stored):
        raise HTTPException(403, "Sessão de segurança inválida. Atualize a página.")


def origin_guard(request: Request) -> None:
    origin = request.headers.get("origin")
    if origin and origin.rstrip("/") != base_url():
        raise HTTPException(403, "Origem inválida.")


def set_session_cookies(response: Response, session: dict, csrf: str | None = None) -> None:
    secure = os.getenv("APP_ENV") == "production" or os.getenv("APP_BASE_URL", "").startswith("https://")
    options = {"secure": secure, "httponly": True, "samesite": "strict", "path": "/"}
    response.set_cookie(COOKIE_ACCESS, session["access_token"], max_age=3600, **options)
    response.set_cookie(COOKIE_REFRESH, session["refresh_token"], max_age=60 * 60 * 24 * 60, **options)
    if csrf is not None:
        response.set_cookie(COOKIE_CSRF, csrf, max_age=60 * 60 * 24 * 60,
                            secure=secure, httponly=False, samesite="strict", path="/")


def remove_session_cookies(response: Response) -> None:
    for name in (COOKIE_ACCESS, COOKIE_REFRESH, COOKIE_CSRF):
        response.delete_cookie(name, path="/", samesite="strict")


@app.middleware("http")
async def headers_middleware(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; script-src 'self'; style-src 'self'; "
        "img-src 'self' data:; font-src 'self'; connect-src 'self'; "
        "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
    )
    response.headers["Cache-Control"] = "no-store" if request.url.path.startswith("/api/") else "no-cache"
    if getattr(request.state, "renewed", None):
        set_session_cookies(response, request.state.renewed)
    return response


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.get("/", include_in_schema=False)
async def root_page(request: Request):
    try:
        await get_session(request)
    except HTTPException:
        return RedirectResponse("/login", status_code=303)
    return FileResponse(PUBLIC / "index.html")


@app.get("/login", include_in_schema=False)
async def login_page():
    return FileResponse(PUBLIC / "login.html")


@app.get("/activate", include_in_schema=False)
async def activate_page():
    return FileResponse(PUBLIC / "activate.html")


@app.get("/assets/{asset}", include_in_schema=False)
async def static_asset(asset: str):
    allowed = {"app.css", "app.js", "auth.js", "finance_viz.js", "entry_pagination.js", "favicon.svg"}
    if asset not in allowed:
        raise HTTPException(404, "Arquivo não encontrado.")
    return FileResponse(PUBLIC / asset)


class LoginInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=200)


class RecoverInput(BaseModel):
    email: str = Field(min_length=3, max_length=254)


class ActivateInput(BaseModel):
    access_token: str = Field(min_length=20, max_length=5000)
    refresh_token: str = Field(min_length=8, max_length=5000)
    password: str = Field(min_length=10, max_length=128)


@app.post("/api/auth/login")
async def login(data: LoginInput, request: Request):
    origin_guard(request)
    response = await sb_call("POST", "/auth/v1/token", params={"grant_type": "password"},
                             payload={"email": data.email.strip().lower(), "password": data.password})
    if response.status_code != 200:
        raise HTTPException(401, "E-mail ou senha inválidos.")
    logged = response.json()
    user = await auth_user(logged["access_token"])
    profile = await approved_profile(logged["access_token"], user["id"]) if user else None
    if not profile:
        raise HTTPException(403, "Conta sem acesso liberado pelo administrador.")
    result = JSONResponse({"ok": True, "profile": profile})
    set_session_cookies(result, logged, secrets.token_urlsafe(32))
    return result


@app.post("/api/auth/logout")
async def logout(request: Request):
    csrf_guard(request)
    token = request.cookies.get(COOKIE_ACCESS)
    if token:
        try:
            await sb_call("POST", "/auth/v1/logout", token=token)
        except HTTPException:
            pass  # Clear browser credentials even if Supabase is temporarily offline.
    response = JSONResponse({"ok": True})
    remove_session_cookies(response)
    return response


@app.post("/api/auth/forgot")
async def forgot_password(request: Request, data: RecoverInput):
    origin_guard(request)
    await sb_call("POST", "/auth/v1/recover", payload={"email": data.email.strip().lower()},
                  params={"redirect_to": base_url() + "/activate"})
    return {"message": "Se o e-mail estiver cadastrado, você receberá instruções."}


@app.post("/api/auth/activate")
async def activate(request: Request, data: ActivateInput):
    origin_guard(request)
    user = await auth_user(data.access_token)
    profile = await approved_profile(data.access_token, user["id"]) if user else None
    if not profile:
        raise HTTPException(403, "Convite inválido ou acesso não autorizado.")
    updated = await sb_call("PUT", "/auth/v1/user", token=data.access_token,
                            payload={"password": data.password})
    if updated.status_code >= 400:
        raise HTTPException(400, "Não foi possível definir a senha. Solicite um novo link.")
    response = JSONResponse({"ok": True})
    set_session_cookies(response, {"access_token": data.access_token,
                                   "refresh_token": data.refresh_token}, secrets.token_urlsafe(32))
    return response


@app.get("/api/me")
async def me(session: UserSession):
    return session.profile


class AmountInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    description: str = Field(min_length=1, max_length=160)
    kind: Literal["income", "expense"]
    category_id: str
    amount: Decimal
    note: str = Field(default="", max_length=1000)

    @field_validator("description")
    @classmethod
    def description_required(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Informe a descrição")
        return value.strip()

    @field_validator("amount")
    @classmethod
    def money_valid(cls, value: Decimal) -> Decimal:
        return amount_decimal(value)

    @field_validator("category_id")
    @classmethod
    def category_valid(cls, value: str) -> str:
        return valid_uuid(value)


class EntryInput(AmountInput):
    competence: date
    due_date: date
    status: Literal["pending", "settled"] = "pending"
    settled_at: date | None = None

    @model_validator(mode="after")
    def check_settlement(self):
        if self.competence.day != 1:
            raise ValueError("Competência deve ser o primeiro dia do mês")
        if self.kind == "income":
            # Revenues are recognized on entry; manual "dar baixa" applies
            # exclusively to expense installments.
            self.status = "settled"
            self.settled_at = self.settled_at or self.due_date
            return self
        if self.status == "settled" and not self.settled_at:
            self.settled_at = datetime.now(ZoneInfo("America/Sao_Paulo")).date()
        if self.status == "pending":
            self.settled_at = None
        return self


class OccurrenceInput(EntryInput):
    recurrence_id: str
    skipped: bool = False

    @field_validator("recurrence_id")
    @classmethod
    def recurrence_valid(cls, value: str) -> str:
        return valid_uuid(value)

    @model_validator(mode="after")
    def check_skipped(self):
        if self.skipped:
            self.status = "pending"
            self.settled_at = None
        return self


class RecurrenceInput(AmountInput):
    due_day: int = Field(ge=1, le=31)
    starts_on: date
    ends_on: date | None = None

    @model_validator(mode="after")
    def check_months(self):
        if self.starts_on.day != 1 or (self.ends_on and self.ends_on.day != 1):
            raise ValueError("As datas devem iniciar no primeiro dia do mês")
        if self.ends_on and self.ends_on < self.starts_on:
            raise ValueError("O término precisa ser posterior ao início")
        return self


class RevisionInput(AmountInput):
    month: date
    due_day: int = Field(ge=1, le=31)


class RecurrenceEditInput(AmountInput):
    due_day: int = Field(ge=1, le=31)


class StopInput(BaseModel):
    month: date


class CategoryInput(BaseModel):
    name: str = Field(min_length=1, max_length=70)
    kind: Literal["income", "expense"]
    color: str = Field(default="#64748b", pattern=r"^#[0-9A-Fa-f]{6}$")


async def check_category(token: str, category_id: str, kind: str) -> None:
    categories = await rest_list("categories", token,
                                 {"id": "eq." + valid_uuid(category_id), "kind": "eq." + kind, "select": "id"})
    if not categories:
        raise HTTPException(422, "Categoria incompatível com o tipo de lançamento.")


def entry_payload(data: EntryInput) -> dict:
    payload = data.model_dump(mode="json")
    payload["amount"] = str(data.amount)
    return payload


def csv_safe(value: object) -> str:
    """Prevent spreadsheet formula execution when CSV is opened in Excel."""
    text = str(value or "")
    if text.lstrip().startswith(("=", "+", "-", "@")) or text[:1] in ("\t", "\r", "\n"):
        return "'" + text
    return text


async def financial_year(token: str, year: int) -> tuple[list[dict], list[dict], list[dict]]:
    if not 2000 <= year <= 2100:
        raise HTTPException(422, "Ano inválido.")
    start, end = date(year, 1, 1), date(year + 1, 1, 1)
    entries = await rest_list("entries", token,
                              {"and": f"(competence.gte.{start},competence.lt.{end})", "select": "*"})
    rules = await rest_list("recurrences", token,
                            {"starts_on": "lt." + end.isoformat(),
                             "or": f"(ends_on.is.null,ends_on.gte.{start})", "select": "*"})
    categories = await rest_list("categories", token, {"select": "id,name,kind,color", "order": "name.asc"})
    return entries, rules, categories


async def dashboard_data(token: str, month: date) -> dict:
    saved, rules, categories = await financial_year(token, month.year)
    years: list[dict] = []
    requested: list[dict] = []
    for number in range(1, 13):
        current = date(month.year, number, 1)
        monthly_saved = [e for e in saved if e["competence"] == current.isoformat()]
        combined = merge_month_entries(current, monthly_saved, rules)
        report = summarize(combined, categories)
        years.append({"month": current.strftime("%Y-%m"), **report})
        if current == month:
            requested = combined
    summary = next(item for item in years if item["month"] == month.strftime("%Y-%m"))
    return {"month": month.strftime("%Y-%m"), "entries": requested,
            "categories": categories, "recurrences": rules,
            "summary": summary, "year": years}


@app.get("/api/dashboard")
async def dashboard(month: str, session: UserSession):
    try:
        month_date = month_start(month)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    return {**(await dashboard_data(session.token, month_date)), "user": session.profile}


@app.post("/api/entries")
async def create_entry(data: EntryInput, request: Request, session: UserSession):
    csrf_guard(request)
    await check_category(session.token, data.category_id, data.kind)
    saved = await rest_write("POST", "entries", session.token,
                             {**entry_payload(data), "created_by": session.user["id"], "skipped": False})
    return saved[0]


@app.put("/api/entries/{entry_id}")
async def update_entry(entry_id: str, data: EntryInput, request: Request, session: UserSession):
    csrf_guard(request)
    existing = await rest_one("entries", session.token, entry_id)
    if existing.get("recurrence_id"):
        if data.competence.isoformat() != existing["competence"] or data.kind != existing["kind"] or data.category_id != existing["category_id"]:
            raise HTTPException(422, "Uma ocorrência recorrente mantém competência, tipo e categoria.")
    await check_category(session.token, data.category_id, data.kind)
    saved = await rest_write("PATCH", "entries", session.token, entry_payload(data),
                             {"id": "eq." + valid_uuid(entry_id)})
    return saved[0] if saved else {"ok": True}


@app.delete("/api/entries/{entry_id}")
async def delete_entry(entry_id: str, request: Request, session: UserSession):
    csrf_guard(request)
    await rest_one("entries", session.token, entry_id)
    await rest_write("DELETE", "entries", session.token, None,
                     {"id": "eq." + valid_uuid(entry_id)})
    return {"ok": True}


@app.put("/api/occurrences")
async def save_occurrence(data: OccurrenceInput, request: Request, session: UserSession):
    csrf_guard(request)
    rule = await rest_one("recurrences", session.token, data.recurrence_id)
    if (rule["kind"] != data.kind or rule["category_id"] != data.category_id
            or data.competence < date.fromisoformat(rule["starts_on"])
            or (rule["ends_on"] and data.competence > date.fromisoformat(rule["ends_on"]))):
        raise HTTPException(422, "Recorrência incompatível com o mês, tipo ou categoria.")
    payload = entry_payload(data)
    payload["created_by"] = session.user["id"]
    if rule.get("stops_before") and data.competence >= date.fromisoformat(rule["stops_before"]):
        # Previously saved future installments stay editable, but no NEW one
        # may be inserted after cancellation. Avoid INSERT ... ON CONFLICT:
        # PostgreSQL BEFORE INSERT triggers run even for an upsert update.
        existing = await rest_list("entries", session.token, {
            "recurrence_id": "eq." + data.recurrence_id,
            "competence": "eq." + data.competence.isoformat(), "select": "id",
        })
        if not existing:
            raise HTTPException(422, "A recorrência foi encerrada para este mês.")
        payload.pop("created_by")
        saved = await rest_write("PATCH", "entries", session.token, payload,
                                 {"id": "eq." + valid_uuid(existing[0]["id"])})
        if not saved:
            raise HTTPException(404, "Lançamento salvo não encontrado.")
        return saved[0]
    saved = await rest_write("POST", "entries", session.token, payload,
                             {"on_conflict": "recurrence_id,competence"},
                             "resolution=merge-duplicates,return=representation")
    return saved[0]


@app.post("/api/recurrences")
async def create_recurrence(data: RecurrenceInput, request: Request, session: AdminSession):
    csrf_guard(request)
    await check_category(session.token, data.category_id, data.kind)
    payload = data.model_dump(mode="json")
    payload.update({"amount": str(data.amount), "created_by": session.user["id"]})
    saved = await rest_write("POST", "recurrences", session.token, payload)
    return saved[0]


@app.patch("/api/recurrences/{recurrence_id}")
async def edit_recurrence(recurrence_id: str, data: RecurrenceEditInput,
                          request: Request, session: AdminSession):
    """Edit the existing rule without creating a second recurrence."""
    csrf_guard(request)
    rule = await rest_one("recurrences", session.token, recurrence_id)
    if data.kind != rule["kind"]:
        raise HTTPException(422, "O tipo da recorrência não pode ser alterado.")
    if rule["category_id"] != data.category_id:
        # A category change would invalidate the category/kind reference of
        # previously saved monthly occurrences. Keep their audit trail intact.
        linked = await rest_list("entries", session.token,
                                 {"recurrence_id": "eq." + valid_uuid(recurrence_id), "select": "id"})
        if linked:
            raise HTTPException(422, "Esta recorrência já possui lançamentos salvos. Mantenha a categoria original.")
    await check_category(session.token, data.category_id, data.kind)
    payload = data.model_dump(mode="json")
    payload["amount"] = str(data.amount)
    saved = await rest_write("PATCH", "recurrences", session.token, payload,
                             {"id": "eq." + valid_uuid(recurrence_id)})
    if not saved:
        raise HTTPException(404, "Recorrência não encontrada.")
    return saved[0]


@app.post("/api/recurrences/{recurrence_id}/revise")
async def revise_recurrence(recurrence_id: str, data: RevisionInput,
                            request: Request, session: AdminSession):
    csrf_guard(request)
    rule = await rest_one("recurrences", session.token, recurrence_id)
    if data.kind != rule["kind"] or data.month.day != 1:
        raise HTTPException(422, "Tipo e competência não podem ser alterados nesta revisão.")
    await check_category(session.token, data.category_id, data.kind)
    response = await sb_call("POST", "/rest/v1/rpc/revise_recurrence", token=session.token, payload={
        "p_id": rule["id"], "p_month": data.month.isoformat(),
        "p_description": data.description, "p_category_id": data.category_id,
        "p_amount": str(data.amount), "p_due_day": data.due_day, "p_note": data.note,
    })
    assert_ok(response, "Não foi possível revisar a recorrência. Escolha um mês posterior ao início.")
    return response.json()


@app.post("/api/recurrences/{recurrence_id}/stop")
async def stop_recurrence(recurrence_id: str, data: StopInput, request: Request, session: AdminSession):
    csrf_guard(request)
    rule = await rest_one("recurrences", session.token, recurrence_id)
    if data.month.day != 1:
        raise HTTPException(422, "Informe o primeiro dia do mês para o encerramento.")
    effective_month = max(data.month, date.fromisoformat(rule["starts_on"]))
    if rule["ends_on"] and effective_month > date.fromisoformat(rule["ends_on"]):
        raise HTTPException(422, "A regra já está encerrada.")
    if rule.get("stops_before") and effective_month >= date.fromisoformat(rule["stops_before"]):
        raise HTTPException(422, "A regra já está encerrada a partir deste mês.")
    saved = await rest_write("PATCH", "recurrences", session.token,
                             {"stops_before": effective_month.isoformat()},
                             {"id": "eq." + valid_uuid(recurrence_id)})
    if not saved:
        raise HTTPException(404, "Recorrência não encontrada.")
    return saved[0]


@app.post("/api/categories")
async def create_category(data: CategoryInput, request: Request, session: AdminSession):
    csrf_guard(request)
    if not data.name.strip():
        raise HTTPException(422, "Nome da categoria obrigatório.")
    saved = await rest_write("POST", "categories", session.token,
                             {"name": data.name.strip(), "kind": data.kind, "color": data.color})
    return saved[0]


@app.get("/api/report.csv")
async def csv_report(year: int, session: UserSession):
    if not 2000 <= year <= 2100:
        raise HTTPException(422, "Ano inválido.")
    saved, rules, categories = await financial_year(session.token, year)
    category_names = {c["id"]: c["name"] for c in categories}
    buffer = io.StringIO()
    buffer.write("\ufeff")
    writer = csv.writer(buffer, delimiter=";")
    writer.writerow(["Competência", "Vencimento", "Tipo", "Descrição", "Categoria",
                     "Valor (R$)", "Situação", "Data de quitação", "Recorrente", "Observação"])
    for number in range(1, 13):
        current = date(year, number, 1)
        rows = merge_month_entries(current,
                                   [e for e in saved if e["competence"] == current.isoformat()], rules)
        for entry in rows:
            if entry["skipped"]:
                continue
            writer.writerow([
                current.strftime("%m/%Y"), entry["due_date"],
                "Receita" if entry["kind"] == "income" else "Despesa", csv_safe(entry["description"]),
                csv_safe(category_names.get(entry["category_id"], "")),
                str(amount_decimal(entry["amount"])).replace(".", ","),
                "Recebido" if entry["kind"] == "income" else
                "Quitado" if entry["status"] == "settled" else "Pendente",
                entry.get("settled_at") or "", "Sim" if entry.get("recurrence_id") else "Não",
                csv_safe(entry.get("note") or ""),
            ])
    return Response(buffer.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="relatorio_financeiro_{year}.csv"'})


class InviteInput(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    full_name: str = Field(min_length=2, max_length=120)


class UserStatusInput(BaseModel):
    active: bool


@app.get("/api/users")
async def list_users(session: AdminSession):
    return await rest_list("app_users", session.token,
                           {"select": "id,email,full_name,role,active,created_at", "order": "created_at.asc"})


@app.post("/api/users/invite")
async def invite_user(data: InviteInput, request: Request, session: AdminSession):
    csrf_guard(request)
    email = data.email.strip().lower()
    if "@" not in email or not email.split("@", 1)[1]:
        raise HTTPException(422, "E-mail inválido.")
    result = await sb_call("POST", "/auth/v1/invite", service=True,
                           params={"redirect_to": base_url() + "/activate"},
                           payload={"email": email, "data": {"full_name": data.full_name.strip()}})
    if result.status_code >= 400:
        raise HTTPException(409, "Convite não enviado. Verifique o SMTP e se o usuário já existe.")
    invited = result.json()
    provisioned = await sb_call("POST", "/rest/v1/app_users", service=True,
                                params={"on_conflict": "id"}, prefer="resolution=merge-duplicates,return=representation",
                                payload={"id": invited["id"], "email": email,
                                         "full_name": data.full_name.strip(), "role": "member", "active": True})
    assert_ok(provisioned, "Convite enviado, mas a autorização do usuário falhou. Contate o suporte.")
    return {"ok": True, "message": "Convite enviado. O usuário definirá uma senha pelo e-mail."}


@app.patch("/api/users/{user_id}")
async def change_user_status(user_id: str, data: UserStatusInput,
                             request: Request, session: AdminSession):
    csrf_guard(request)
    uid = valid_uuid(user_id)
    if uid == session.user["id"] and not data.active:
        raise HTTPException(422, "Você não pode desativar seu próprio acesso.")
    existing = await rest_list("app_users", session.token, {"id": "eq." + uid, "select": "id"})
    if not existing:
        raise HTTPException(404, "Usuário não encontrado.")
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
    if not key:
        raise HTTPException(503, "Chave de gestão não configurada.")
    response = await sb_call("PATCH", "/rest/v1/app_users", token=key, service=True,
                             params={"id": "eq." + uid}, payload={"active": data.active},
                             prefer="return=representation")
    assert_ok(response, "Não foi possível atualizar o usuário.")
    return response.json()[0]
