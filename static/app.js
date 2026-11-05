/* FinControl: all finance operations go through same-origin FastAPI endpoints. */
'use strict';

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const now = new Date();
const two = number => String(number).padStart(2, '0');
const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${two(d.getMonth()+1)}-${two(d.getDate())}`; };
const monthValue = date => `${date.getFullYear()}-${two(date.getMonth() + 1)}`;
const addMonths = (value, count) => { const [y, m] = value.split('-').map(Number); return monthValue(new Date(y, m - 1 + count, 1)); };
const formatMonth = value => new Intl.DateTimeFormat('pt-BR', {month: 'long', year:'numeric'}).format(new Date(`${value}-02T12:00:00`));
const formatDate = value => value ? new Intl.DateTimeFormat('pt-BR').format(new Date(`${value}T12:00:00`)) : '—';
const money = number => new Intl.NumberFormat('pt-BR', {style: 'currency', currency: 'BRL'}).format(Number(number || 0));
const safe = input => String(input ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const viz = window.FinControlViz;
const pager = window.FinControlPager;
const csrf = () => decodeURIComponent((document.cookie.match(/(?:^|; )ff_csrf=([^;]+)/) || [,''])[1]);

const state = {month: monthValue(now), view: 'dashboard', reportYear: now.getFullYear(), data: null, report: null, me: null, users:[], editor: null, editPerson:null, receiptEntry:null, archiveEntry:null, receiptRequestId:null, busy: false, pages:{dashboard:1, entries:1}, entriesPageSize:10};
let dashboardRequest = 0;
const viewTitles = {dashboard:'Visão geral', entries:'Lançamentos', recurrences:'Fixas e recorrentes', reports:'Relatórios', users:'Usuários e acesso'};

async function api(path, method='GET', body, options={}) {
  const headers = {'Accept':'application/json'};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (!['GET','HEAD'].includes(method)) headers['X-CSRF-Token'] = csrf();
  const response = await fetch(path, {method, credentials:'same-origin', headers, body:body === undefined ? undefined : JSON.stringify(body)});
  if (response.status === 401) { window.location.href = '/login'; throw new Error('Sessão expirada.'); }
  if (!response.ok) {
    let detail;
    try { detail = (await response.json()).detail; } catch { detail = null; }
    if (Array.isArray(detail)) detail = detail.map(item => item.msg).join(' • ');
    throw new Error(typeof detail === 'string' ? detail : 'Não foi possível concluir a operação.');
  }
  return options.raw ? response : response.status === 204 ? null : response.json();
}

function toast(message, error=false) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.toggle('error', error);
  element.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => element.classList.add('hidden'), 3800);
}

async function loadDashboard() {
  const requestId = ++dashboardRequest;
  $('#loading').classList.remove('hidden');
  $('#error-banner').classList.add('hidden');
  try {
    const data = await api(`/api/dashboard?month=${encodeURIComponent(state.month)}`);
    if (requestId !== dashboardRequest) return;
    state.data = data;
    state.me = data.user;
    if (state.reportYear === Number(state.month.slice(0,4))) state.report = data;
    updateProfile();
    renderAll();
    return true;
  } catch (error) {
    if (requestId !== dashboardRequest) return;
    $('#error-details').textContent = error.message;
    $('#error-banner').classList.remove('hidden');
    return false;
  } finally { if (requestId === dashboardRequest) $('#loading').classList.add('hidden'); }
}

function updateProfile() {
  const person = state.me;
  if (!person) return;
  $('#profile-name').textContent = person.full_name || person.email;
  $('#profile-role').textContent = person.role === 'admin' ? 'Administrador' : 'Membro autorizado';
  $('#profile-avatar').textContent = (person.full_name || person.email).slice(0,1).toUpperCase();
  $$('.admin-only').forEach(item => item.classList.toggle('hidden', person.role !== 'admin'));
}

function renderAll() {
  if (!state.data) return;
  $('#selected-month').textContent = formatMonth(state.month);
  const filter = $('#filter-person');
  const chosen = filter.value;
  filter.innerHTML = '<option value="all">Toda a renda e despesas</option>' +
    (state.data.people || []).map(item => `<option value="${safe(item.id)}">Receitas de ${safe(item.name)}</option>`).join('');
  if ([...filter.options].some(item => item.value === chosen)) filter.value = chosen;
  renderDashboard(); renderEntries(); renderRecurrences();
  if (state.reportYear === Number(state.month.slice(0,4))) renderReports(state.data);
}

function navigate(view) {
  if (view === 'users' && state.me?.role !== 'admin') return;
  state.view = view;
  $$('.view').forEach(item => item.classList.toggle('active-view', item.id === `view-${view}`));
  $$('.nav-item').forEach(item => item.classList.toggle('active', item.dataset.view === view));
  $$('.mobile-nav-item').forEach(item => {
    const current = item.dataset.view === view;
    item.classList.toggle('active', current);
    if (current) item.setAttribute('aria-current','page'); else item.removeAttribute('aria-current');
  });
  $('#crumb-label').textContent = viewTitles[view];
  $('#sidebar').classList.remove('open');
  $('#sidebar-overlay').classList.remove('active');
  $('#mobile-menu').setAttribute('aria-expanded','false');
  if (view === 'users') loadUsers();
  if (view === 'reports') loadReportYear();
  window.scrollTo({top: 0, behavior:'smooth'});
}

function renderDashboard() {
  const report = state.data.summary;
  renderPocket(report);
  $('#kpi-income').textContent = money(report.income);
  $('#kpi-expense').textContent = money(report.expense);
  $('#kpi-balance').textContent = money(report.balance);
  $('#kpi-pending').textContent = report.pending_count;
  $('#income-hint').textContent = `Recebido: ${money(report.received)}`;
  $('#expense-hint').textContent = `Pago: ${money(report.paid)}`;
  $('#pending-hint').textContent = `A receber: ${money(report.pending_income)} · A pagar: ${money(report.pending_expense)}`;
  renderCashFlow(report);
  renderCouple(report);
  renderTrend(state.data.year);
  renderCategory(report.expenses_by_category || [], Number(report.expense));
  const page = pager.paginate(state.data.entries, state.pages.dashboard, 7);
  $('#dashboard-entries').innerHTML = page.total
    ? page.items.map(entryRow).join('')
    : `<tr><td class="empty-row" colspan="7">Nenhum lançamento para este mês. Comece pelo botão "Novo lançamento".</td></tr>`;
  $('#mobile-dashboard-entries').innerHTML = page.total
    ? page.items.map(entryCard).join('')
    : '<p class="mobile-empty">Nenhum lançamento neste mês.</p>';
  renderEntryPagination('dashboard', page);
}

function renderPocket(report) {
  $('#pocket-balance').textContent = money(report.realized_balance);
  $('#pocket-received').textContent = money(report.received);
  $('#pocket-paid').textContent = money(report.paid);
  $('#pocket-to-pay').textContent = money(report.pending_expense);
  $('#pocket-to-receive').textContent = money(report.pending_income);
  $('#pocket-after-bills').textContent = money(report.after_pending_bills);
  $('#pocket-balance').classList.toggle('negative', Number(report.realized_balance) < 0);
  $('#pocket-after-bills').classList.toggle('negative', Number(report.after_pending_bills) < 0);
  const upcoming = (state.data.entries || []).filter(item => item.kind === 'expense'
    && item.status === 'pending' && !item.skipped && !item.archived)
    .sort((a,b) => String(a.due_date).localeCompare(String(b.due_date))).slice(0,3);
  $('#pocket-upcoming-list').innerHTML = upcoming.length ? upcoming.map(item => `
    <article class="pocket-upcoming-item"><div class="pocket-upcoming-icon" aria-hidden="true">⌂</div>
      <div class="pocket-upcoming-info"><strong>${safe(item.description)}</strong><small>Vence ${formatDate(item.due_date)} · ${safe(categoryName(item.category_id))}</small></div>
      <div class="pocket-upcoming-end"><strong>${money(item.amount)}</strong><button type="button" data-action="settle" data-id="${safe(item.id)}">Dar baixa</button></div>
    </article>`).join('') : '<p class="mobile-empty">Nenhuma despesa pendente neste mês. Tudo em dia!</p>';
}

function renderCashFlow(report) {
  $('#kpi-realized-balance').textContent = money(report.realized_balance);
  $('#cash-received').textContent = money(report.received);
  $('#cash-paid').textContent = money(report.paid);
  $('#kpi-to-pay').textContent = money(report.pending_expense);
  $('#kpi-after-bills').textContent = money(report.after_pending_bills);
  $('#cash-to-receive').textContent = money(report.pending_income);
  $('#kpi-realized-balance').classList.toggle('negative', Number(report.realized_balance) < 0);
  $('#kpi-after-bills').classList.toggle('negative', Number(report.after_pending_bills) < 0);
}

function renderCouple(report) {
  const rows = report.people || [];
  $('#couple-breakdown').innerHTML = rows.length ? rows.map(person => `
    <article class="couple-person-card"><div class="couple-person-heading"><span class="couple-avatar">${safe(person.name.slice(0,1).toUpperCase())}</span><div><strong>${safe(person.name)}</strong><small>Renda que entra no orçamento do casal</small></div></div>
      <div class="couple-line"><span>Salário, freelances e outras receitas</span><strong class="income-amount">${money(person.income)}</strong></div>
      <div class="couple-line"><span>Já recebido</span><strong>${money(person.received)}</strong></div>
      <div class="couple-person-total"><span>A receber</span><strong>${money(person.pending_income)}</strong></div>
    </article>`).join('') : '<p class="empty-people">Cadastre as pessoas do casal em Usuários e acesso para identificar a renda de cada um.</p>';
  const unassignedIncome = Number(report.unassigned_income || 0);
  const warning = $('#couple-warning');
  const hasUnassigned = unassignedIncome !== 0;
  warning.classList.toggle('hidden', !hasUnassigned);
  warning.textContent = hasUnassigned ? `Há ${money(unassignedIncome)} em receitas antigas sem identificação da pessoa. Elas já estão no total do casal. Edite os lançamentos ou regras para indicar quem recebeu.` : '';
}

function renderTrend(months) {
  $('#trend-chart').innerHTML = viz.trendSvg(months, state.month, money, safe);
}

function renderCategory(categories, total) {
  $('#category-breakdown').innerHTML = viz.donutSvg(categories, total, money, safe);
}

function categoryById(id) {return state.data?.categories.find(item => item.id === id);}
function categoryName(id) {return categoryById(id)?.name || 'Sem categoria';}
function personName(id) {return (state.data?.people || []).find(item => item.id === id)?.name || 'Não atribuído';}
function attributionHtml(entry) {
  if (entry.kind === 'income') return `<span class="allocation-person">${safe(personName(entry.income_person_id))}</span>`;
  return '<span class="allocation-person">Conta do casal</span>';
}
function categoryChip(id) {
  const category = categoryById(id) || {name:'Sem categoria',kind:'expense',color:'#64748b'};
  return `<span class="category-chip">${viz.categoryIcon(category)}<span>${safe(category.name)}</span></span>`;
}
function receivedValue(entry) {
  return Number(entry.received_amount ?? (entry.kind === 'income' && entry.status === 'settled' ? entry.amount : 0));
}
function partialIncome(entry) { return entry.kind === 'income' && receivedValue(entry) > 0 && receivedValue(entry) < Number(entry.amount); }
function entryStatus(entry) {
  if (entry.archived) return 'archived';
  if (entry.skipped) return 'skipped';
  if (partialIncome(entry)) return 'partial';
  return entry.status;
}
function statusTag(entry) {
  if (entry.archived) return `<span class="tag skipped">Excluído desde ${safe(entry.archived_from?.slice(0,7) || state.month)}</span>`;
  if (entry.skipped) return `<span class="tag skipped">Ignorado</span>`;
  if (partialIncome(entry)) return `<span class="tag partial">Parcial · ${money(receivedValue(entry))} de ${money(entry.amount)}</span>`;
  if (entry.status === 'settled') return `<span class="tag settled">${entry.kind === 'income' ? 'Recebido' : 'Quitado'}</span>`;
  return `<span class="tag pending">${entry.kind === 'income' ? 'A receber' : 'Pendente'}</span>`;
}
function entryRow(entry) {
  const identifier = safe(entry.id);
  const recurring = entry.recurrence_id ? `<span class="entry-note">↻ Recorrente</span>` : '';
  return `<tr><td><span class="entry-name">${safe(entry.description)}</span>${recurring}</td><td>${categoryChip(entry.category_id)}</td><td>${formatDate(entry.due_date)}</td><td class="amount ${entry.kind==='income'?'income-amount':''}">${entry.kind==='income'?'+':'−'} ${money(entry.amount)}</td><td class="allocation-cell">${attributionHtml(entry)}</td><td>${statusTag(entry)}</td><td class="align-right"><div class="row-actions">${entryActions(entry,identifier)}</div></td></tr>`;
}

function entryActions(entry, identifier=safe(entry.id)) {
  const action = entry.archived ? '<span class="entry-note">Histórico preservado</span>'
    : entry.skipped ? `<button class="action-button" data-action="restore" data-id="${identifier}">Restaurar</button>`
    : entry.kind === 'income'
      ? `<button class="action-button" data-action="receipts" data-id="${identifier}">${Number(entry.remaining_amount ?? (Number(entry.amount)-receivedValue(entry)))>0?(receivedValue(entry)>0?'Receber +':'Receber'):'Histórico'}</button>${entry.status === 'settled' && !(entry.receipts||[]).some(r=>!r.voided_at) ? `<button class="action-button quiet" data-action="unsettle" data-id="${identifier}">Desfazer</button>` : ''}`
      : entry.status === 'pending'
        ? `<button class="action-button" data-action="settle" data-id="${identifier}">Dar baixa</button>`
        : `<button class="action-button quiet" data-action="unsettle" data-id="${identifier}">Reabrir</button>`;
  const management = entry.archived ? '' : `<button class="action-button quiet" data-action="edit" data-id="${identifier}">Editar</button><button class="action-button danger" data-action="archive" data-id="${identifier}" aria-label="Excluir sem apagar histórico">Excluir</button>`;
  return action+management;
}

function entryCard(entry) {
  return `<article class="mobile-entry-card ${entry.kind==='income'?'mobile-income':'mobile-expense'}">
    <div class="mobile-entry-main"><div class="mobile-entry-symbol" aria-hidden="true">${entry.kind==='income'?'↙':'↗'}</div>
      <div class="mobile-entry-description"><strong>${safe(entry.description)}</strong><small>${safe(categoryName(entry.category_id))} · ${formatDate(entry.due_date)}${entry.recurrence_id?' · Recorrente':''}</small></div>
      <strong class="mobile-entry-amount">${entry.kind==='income'?'+':'−'} ${money(entry.amount)}</strong></div>
    <div class="mobile-entry-meta">${statusTag(entry)}${attributionHtml(entry)}</div>
    <div class="mobile-entry-actions">${entryActions(entry)}</div>
  </article>`;
}

function renderEntryPagination(table, page) {
  state.pages[table] = page.page;
  const container = $(`#${table === 'dashboard' ? 'dashboard-pagination' : 'entries-pagination'}`);
  container.hidden = page.total === 0;
  if (!page.total) { container.innerHTML = ''; return; }
  const paginationButton = (label, destination, disabled, title, current=false) =>
    `<button type="button" class="pagination-button ${current?'is-current':''} ${label==='‹'||label==='›'?'is-arrow':''}" data-page-table="${table}" data-page-number="${destination}" aria-label="${title}" ${current?'aria-current="page"':''} ${disabled?'disabled':''}>${label}</button>`;
  const numbers = pager.pageNumbers(page.page, page.pages).map(number =>
    number === '…' ? '<span class="pagination-ellipsis" aria-hidden="true">…</span>' :
      paginationButton(number, number, false, `Página ${number} de ${page.pages}`, number === page.page)
  ).join('');
  const pageSizeControl = table === 'entries' ? `<label class="pagination-size-label">Por página
    <select id="entries-page-size" aria-label="Quantidade de lançamentos por página">
      ${[10,20,50].map(size => `<option value="${size}" ${state.entriesPageSize===size?'selected':''}>${size}</option>`).join('')}
    </select></label>` : '';
  container.innerHTML = `<div class="pagination-summary">Mostrando <strong>${page.from}–${page.to}</strong> de <strong>${page.total}</strong> lançamentos</div>
    <div class="pagination-controls">${pageSizeControl}
      ${paginationButton('‹',page.page-1,page.page===1,'Página anterior')}
      <span class="pagination-numbers">${numbers}</span>
      ${paginationButton('›',page.page+1,page.page===page.pages,'Próxima página')}
      <span class="pagination-progress">${page.page} / ${page.pages}</span>
    </div>`;
}

function filteredEntries() {
  const term = ($('#entry-search').value || '').toLocaleLowerCase('pt-BR');
  const kind = $('#filter-kind').value;
  const status = $('#filter-status').value;
  const person = $('#filter-person').value;
  const includeArchived = $('#show-archived').checked;
  const rows = [...(state.data?.entries || []), ...(includeArchived ? (state.data?.archived_entries || []).map(item=>({...item,archived:true})) : [])];
  return rows.filter(item => {
    if (kind !== 'all' && kind !== item.kind) return false;
    if (status !== 'all' && status !== entryStatus(item)) return false;
    if (person !== 'all' && (item.kind !== 'income' || item.income_person_id !== person)) return false;
    const search = `${item.description} ${categoryName(item.category_id)}`.toLocaleLowerCase('pt-BR');
    return search.includes(term);
  });
}

function renderEntries() {
  const entries = filteredEntries();
  $('#entries-count').textContent = `${entries.length} lançamento${entries.length===1?'':'s'} no filtro`;
  const page = pager.paginate(entries, state.pages.entries, state.entriesPageSize);
  $('#all-entries').innerHTML = page.total
    ? page.items.map(entryRow).join('')
    : `<tr><td class="empty-row" colspan="7">Não encontramos lançamentos com estes filtros.</td></tr>`;
  $('#mobile-all-entries').innerHTML = page.total
    ? page.items.map(entryCard).join('')
    : '<p class="mobile-empty">Nenhum lançamento com estes filtros.</p>';
  renderEntryPagination('entries', page);
}

function renderRecurrences() {
  const rows = state.data.recurrences.filter(item => {
    const yearStart = `${state.month.slice(0,4)}-01-01`;
    return item.starts_on <= `${state.month.slice(0,4)}-12-01` && (!item.ends_on || item.ends_on >= yearStart);
  });
  const rowHtml = item => {
    const selected = `${state.month}-01`;
    const cancelled = item.stops_before && item.stops_before <= item.starts_on;
    const archived = item.archived_from && item.archived_from <= selected;
    const archivedScheduled = item.archived_from && item.archived_from > selected;
    const ending = cancelled || archived || (item.ends_on && item.ends_on < selected) || (item.stops_before && item.stops_before <= selected);
    const scheduled = !ending && item.starts_on > selected;
    const label = archived ? 'Excluída' : archivedScheduled ? 'Exclusão agendada' : cancelled ? 'Cancelada' : ending ? 'Encerrada' : scheduled ? 'Programada' : 'Ativa';
    const extraAction = item.kind === 'expense' && !ending && !scheduled
      ? `<button class="action-button" data-action="extra-rule" data-id="${safe(item.id)}">+ Gasto extra</button>` : '';
    const adminActions = state.me.role === 'admin' ? `<button class="action-button" data-action="edit-rule" data-id="${safe(item.id)}">Editar</button>${!ending && !item.archived_from ? `<button class="action-button quiet" data-action="stop-rule" data-id="${safe(item.id)}">Encerrar</button><button class="action-button danger" data-action="archive-rule" data-id="${safe(item.id)}">Excluir</button>` : ''}` : '';
    const action = extraAction + adminActions;
    const end = [item.ends_on, item.stops_before ? addMonths(item.stops_before.slice(0,7),-1)+'-01' : null, item.archived_from ? addMonths(item.archived_from.slice(0,7),-1)+'-01' : null].filter(Boolean).sort()[0];
    const window = cancelled ? 'Cancelada antes do início' : `${safe(item.starts_on.slice(0,7))} ${end?'→ '+safe(end.slice(0,7)):'→ contínua'}`;
    const planned = recurringAmountInMonth(item, selected);
    const occurrence = state.data.entries.find(entry => entry.recurrence_id === item.id && entry.competence === selected && !entry.skipped);
    const monthlyAmount = occurrence ? Number(occurrence.amount) : planned;
    const differenceNote = occurrence && Math.abs(monthlyAmount - planned) >= 0.01
      ? `<span class="entry-note">Valor da regra: ${money(planned)} · ${occurrence.status === 'settled' ? 'mês quitado' : 'ajuste mensal'}</span>` : '';
    return `<tr><td><span class="entry-name">${safe(item.description)}</span><span class="entry-note">${item.kind==='income'?'Receita fixa':'Despesa fixa'}</span></td><td>${categoryChip(item.category_id)}</td><td class="amount ${item.kind==='income'?'income-amount':''}">${money(monthlyAmount)}${differenceNote}</td><td class="allocation-cell">${attributionHtml(item)}</td><td>Dia ${item.due_day}</td><td><span class="recurrence-status ${ending?'ended':''}">${label}</span><span class="entry-note">${window}</span></td><td class="align-right"><div class="row-actions">${action}</div></td></tr>`;
  };
  for (const kind of ['income','expense']) {
    const selectedRows = rows.filter(item => item.kind === kind);
    $(`#recurrence-${kind}-count`).textContent = `${selectedRows.length} regra${selectedRows.length === 1 ? '' : 's'}`;
    $(`#recurrence-${kind}-table`).innerHTML = selectedRows.length
      ? selectedRows.map(rowHtml).join('')
      : `<tr><td class="empty-row" colspan="7">Nenhuma ${kind === 'income' ? 'receita' : 'despesa'} fixa cadastrada para este ano.</td></tr>`;
  }
}

function recurringAmountInMonth(rule, selected) {
  const history = rule.amount_history || [];
  let amount = Number(history.length ? history[0].amount : rule.amount);
  for (const change of history) {
    if (change.from > selected) break;
    amount = Number(change.amount);
  }
  return amount;
}

async function loadReportYear() {
  if (!state.me) return;
  if (state.reportYear === Number(state.month.slice(0,4))) { renderReports(state.data); return; }
  try { state.report = await api(`/api/dashboard?month=${state.reportYear}-01`); renderReports(state.report); }
  catch (error) {toast(error.message,true);}
}

function renderReports(source) {
  if (!source) return;
  $('#report-year').textContent = state.reportYear;
  const sum = field => source.year.reduce((total,row) => total+Number(row[field]),0);
  $('#annual-income').textContent = money(sum('income'));
  $('#annual-expense').textContent = money(sum('expense'));
  $('#annual-balance').textContent = money(sum('balance'));
  $('#yearly-table').innerHTML = source.year.map(row => `<tr><td class="entry-name">${safe(formatMonth(row.month))}</td><td class="income-amount amount">${money(row.income)}</td><td class="amount">${money(row.expense)}</td><td class="amount">${money(row.balance)}</td><td>${money(row.realized_balance)}</td></tr>`).join('');
  const people = source.people || [];
  $('#yearly-people-table').innerHTML = people.map(person => {
    const totals = source.year.reduce((sum, month) => {
      const row = (month.people || []).find(item => item.id === person.id);
      for (const field of ['income','received','pending_income']) sum[field] += Number(row?.[field] || 0);
      return sum;
    },{income:0, received:0, pending_income:0});
    return `<tr><td class="entry-name">${safe(person.name)}</td><td class="income-amount amount">${money(totals.income)}</td><td class="amount">${money(totals.received)}</td><td class="amount">${money(totals.pending_income)}</td></tr>`;
  }).join('') || '<tr><td class="empty-row" colspan="4">Nenhuma pessoa cadastrada.</td></tr>';
}

function showModal(dialog) {dialog.showModal();}
function closeModal() { $('#editor').close(); state.editor = null; $('#form-alert').classList.add('hidden'); }
function formError(error) {$('#form-alert').textContent = error.message; $('#form-alert').classList.remove('hidden');}

function updateCategorySelect(chosen) {
  const kind = $('#f-kind').value;
  const rows = state.data.categories.filter(item => item.kind === kind);
  $('#f-category').innerHTML = rows.map(row => `<option value="${safe(row.id)}">${safe(row.name)}</option>`).join('');
  if (chosen && rows.some(item => item.id === chosen)) $('#f-category').value = chosen;
}

function populatePeopleSelect(element, value) {
  const people = (state.data?.people || []).filter(person => person.active);
  element.innerHTML = '<option value="">Selecione uma pessoa</option>' +
    people.map(person => `<option value="${safe(person.id)}">${safe(person.name)}</option>`).join('');
  if (value && people.some(person => person.id === value)) element.value = value;
}

function updatePersonFields(item=null) {
  const income = $('#f-kind').value === 'income';
  $('#f-income-person-fields').classList.toggle('hidden', !income);
  $('#f-shared-expense-note').classList.toggle('hidden', income);
  $('#recurrence-sync-option').classList.toggle('hidden', income || state.editor?.mode !== 'edit-recurrence');
  const people = (state.data?.people || []).filter(person => person.active);
  populatePeopleSelect($('#f-income-person'), item?.income_person_id || (people.length === 1 ? people[0].id : null));
}

function previousExpenseMetadata(item, totalAmount) {
  // Preserve historical v1.7 allocation metadata without continuing to apply
  // it to the shared household budget or asking the user to split new bills.
  if (!item?.expense_person_a_id) return {expense_person_a_id:null,expense_person_b_id:null,expense_person_a_amount:null};
  const first = item.expense_person_a_id;
  const second = item.expense_person_b_id || null;
  const oldAmount = Number(item.amount);
  const newAmount = Number(totalAmount);
  let part = Number(item.expense_person_a_amount);
  if (!second) part = newAmount;
  else if (newAmount !== oldAmount && oldAmount > 0) {
    const cents = Math.round(newAmount * 100);
    if (cents < 2) throw new Error('Essa conta antiga tem uma divisão salva. Informe pelo menos R$ 0,02 ou contate o administrador.');
    const priorRatio = part / oldAmount;
    part = Math.max(1,Math.min(cents-1,Math.round(cents*priorRatio))) / 100;
  }
  return {expense_person_a_id:first,expense_person_b_id:second,expense_person_a_amount:part.toFixed(2)};
}

function updateSettlementFields() {
  const isIncome = $('#f-kind').value === 'income';
  $('#f-due-label').textContent = isIncome ? 'Previsão de recebimento' : 'Vencimento';
  $('#f-status-pending').textContent = isIncome ? 'A receber' : 'Pendente';
  $('#f-status-settled').textContent = isIncome ? 'Recebido' : 'Quitado';
  $('#f-settled-label').textContent = isIncome ? 'Data do recebimento' : 'Data da quitação';
  const settled = $('#f-status').value === 'settled';
  $('#f-settled-at').disabled = !settled;
  if (settled && !$('#f-settled-at').value) $('#f-settled-at').value = localToday();
  if (!settled) $('#f-settled-at').value = '';
}

function setFormMode(mode) {
  const editingRule = mode === 'edit-recurrence';
  const recurring = mode === 'recurrence' || mode === 'revise' || editingRule;
  $('#entry-fields').classList.toggle('hidden', recurring);
  $('#recurrence-fields').classList.toggle('hidden', !recurring);
  $('#ends-label').classList.toggle('hidden', mode === 'revise');
  $('#rec-month-label').textContent = mode === 'revise' ? 'Alterar a partir de' : editingRule ? 'Início (não alterável)' : 'Início da recorrência';
  $('#f-starts-on').disabled = editingRule;
  $('#f-ends-on').disabled = editingRule;
  $('#editor-eyebrow').textContent = editingRule ? 'EDITAR REGRA EXISTENTE' : mode === 'revise' ? 'NOVA VERSÃO DA REGRA' : recurring ? 'PLANEJAMENTO MENSAL' : 'MOVIMENTAÇÃO FINANCEIRA';
  $('#editor-title').textContent = editingRule ? 'Editar recorrência' : mode === 'revise' ? 'Revisar recorrência' : recurring ? 'Nova recorrência' : 'Lançamento financeiro';
  $('#save-editor').textContent = editingRule ? 'Salvar alterações' : mode === 'revise' ? 'Criar nova regra' : 'Salvar';
  $('#form-help').textContent = editingRule ? 'Informe o valor TOTAL atualizado da conta fixa, não apenas o acréscimo. A alteração vale a partir do mês atual; meses anteriores e contas quitadas continuam preservados. Se o gasto adicional for pontual, use + Gasto extra na lista de despesas fixas.' : mode === 'revise' ? 'A revisão vale a partir do mês escolhido. Meses anteriores mantêm a regra antiga.' : recurring ? 'Se escolher um dia que não exista no mês, será usado o último dia (ex.: dia 31 em fevereiro).' : 'Selecione A receber/Pendente enquanto não houver confirmação. Ao marcar Recebido/Quitado, informe a data; uma ocorrência recorrente altera apenas este mês.';
}

function openEditor(mode='entry', item=null) {
  state.editor = {mode,item};
  $('#editor-form').reset();
  $('#f-sync-custom-pending').checked = true;
  $('#form-alert').classList.add('hidden');
  setFormMode(mode);
  const recurringSaved = mode === 'entry' && item && !!item.recurrence_id;
  $('#skip-occurrence').classList.toggle('hidden', !recurringSaved);
  $('#new-category').classList.toggle('hidden', state.me?.role !== 'admin' || recurringSaved);
  $('#skip-occurrence').textContent = item?.skipped ? 'Reativar neste mês' : 'Ignorar neste mês';
  $('#f-kind').disabled = !!item && mode !== 'recurrence';
  const recordedReceipts = (item?.receipts || []).some(receipt => !receipt.voided_at);
  $('#f-status').disabled = recordedReceipts;
  $('#f-settled-at').disabled = recordedReceipts;
  $('#f-category').disabled = recurringSaved;
  $('#f-month').disabled = recurringSaved;
  $('#f-kind').value = item?.kind || 'expense';
  updateCategorySelect(item?.category_id);
  $('#f-amount').value = item ? Number(item.amount) : '';
  updatePersonFields(item);
  $('#f-description').value = item?.description || '';
  $('#f-note').value = item?.note || '';
  $('#f-month').value = item?.competence?.slice(0,7) || state.month;
  $('#f-due-date').value = item?.due_date || `${state.month}-10`;
  $('#f-status').value = item?.status || 'pending';
  $('#f-settled-at').value = item?.settled_at || '';
  updateSettlementFields();
  if (recordedReceipts) $('#f-settled-at').disabled = true;
  if (recordedReceipts) $('#form-help').textContent = 'Esta receita possui recebimentos registrados. O status é automático; use Recebimentos para registrar ou estornar parcelas. Se alterar o valor total, ele não pode ficar abaixo do já recebido.';
  if (mode === 'edit-recurrence') {
    const selected = state.data?.entries.find(entry => entry.recurrence_id === item.id && entry.competence === `${state.month}-01` && !entry.virtual && !entry.skipped);
    if (selected?.status === 'settled' && selected.kind === 'expense') {
      $('#form-help').textContent += ' Atenção: o lançamento exibido neste mês já está quitado; ele não será alterado pela edição da regra.';
    }
  }
  $('#f-due-day').value = item?.due_day || 10;
  $('#f-starts-on').value = mode === 'revise'
    ? [state.month, addMonths(item.starts_on.slice(0,7),1)].sort().reverse()[0]
    : mode === 'edit-recurrence' ? item.starts_on.slice(0,7) : state.month;
  $('#f-ends-on').value = item?.ends_on?.slice(0,7) || '';
  if (mode === 'revise' && item?.ends_on && $('#f-starts-on').value > item.ends_on.slice(0,7)) {
    $('#f-starts-on').value = item.ends_on.slice(0,7);
  }
  showModal($('#editor'));
  $('#f-description').focus();
}

function openExtraExpense(rule) {
  if (state.month < monthValue(new Date())) {
    toast('O histórico de meses anteriores deve permanecer preservado. Escolha o mês atual ou um futuro.', true);
    return;
  }
  openEditor('entry');
  $('#f-kind').value = 'expense';
  updateCategorySelect(rule.category_id);
  updatePersonFields();
  $('#f-description').value = `Extra: ${rule.description}`.slice(0,160);
  $('#f-note').value = `Acréscimo pontual da despesa fixa ${rule.description}`.slice(0,1000);
  $('#f-amount').value = '';
  $('#f-due-date').value = state.month === monthValue(new Date()) ? localToday() : `${state.month}-01`;
  $('#form-help').textContent = 'Informe somente o valor EXTRA deste mês. Ele será somado como uma despesa separada, sem mudar a regra fixa nem os pagamentos já quitados.';
  $('#f-amount').focus();
}

function openMobileQuickEntry(kind) {
  if (!state.data) { toast('Aguarde o carregamento dos lançamentos.', true); return; }
  openEditor('entry');
  $('#f-kind').value = kind;
  updateCategorySelect();
  updatePersonFields();
  updateSettlementFields();
  $('#f-description').focus();
}

function openMobileReceiptPicker() {
  if (!state.data) { toast('Aguarde o carregamento das receitas.', true); return; }
  const pending = (state.data.entries || []).filter(item => item.kind === 'income'
    && !item.skipped && !item.archived && Number(item.remaining_amount ?? Number(item.amount)-receivedValue(item)) > 0);
  $('#mobile-receipt-options').innerHTML = pending.length
    ? pending.map(item => `<button type="button" class="mobile-receipt-choice" data-quick-receipt-id="${safe(item.id)}">
        <span><strong>${safe(item.description)}</strong><small>${safe(personName(item.income_person_id))} · ${formatDate(item.due_date)}</small></span>
        <span class="mobile-receipt-remaining">${money(item.remaining_amount ?? Number(item.amount)-receivedValue(item))}<small>A receber</small></span>
      </button>`).join('')
    : '<p class="mobile-empty">Nenhuma receita pendente neste mês. Cadastre uma nova receita para registrar o recebimento.</p>';
  showModal($('#mobile-receipt-picker'));
}

function formPayload() {
  const mode = state.editor.mode;
  const shared = {
    description: $('#f-description').value.trim(), kind: $('#f-kind').value,
    amount: $('#f-amount').value, category_id: $('#f-category').value,
    note: $('#f-note').value.trim(),
  };
  if (!shared.description || !shared.amount || !shared.category_id) throw new Error('Preencha a descrição, o valor e a categoria.');
  if (Number(shared.amount) <= 0) throw new Error('O valor deve ser maior que zero.');
  const people = (state.data?.people || []).filter(person => person.active);
  const assignment = {income_person_id:null,expense_person_a_id:null,
    expense_person_b_id:null,expense_person_a_amount:null};
  if (shared.kind === 'income') {
    assignment.income_person_id = $('#f-income-person').value || null;
    if (people.length && !assignment.income_person_id) throw new Error('Selecione quem receberá essa receita.');
  } else {
    Object.assign(assignment, previousExpenseMetadata(state.editor.item, shared.amount));
  }
  Object.assign(shared, assignment);
  if (mode === 'edit-recurrence') return {...shared, due_day:Number($('#f-due-day').value),
    sync_custom_pending:shared.kind === 'expense' && $('#f-sync-custom-pending').checked};
  if (mode === 'recurrence') return {...shared, due_day:Number($('#f-due-day').value), starts_on:$('#f-starts-on').value+'-01', ends_on:$('#f-ends-on').value ? $('#f-ends-on').value+'-01' : null};
  if (mode === 'revise') return {...shared, due_day:Number($('#f-due-day').value), month:$('#f-starts-on').value+'-01'};
  const status = $('#f-status').value;
  const body = {...shared, competence:$('#f-month').value+'-01', due_date:$('#f-due-date').value,
    status, settled_at:status === 'settled' ? ($('#f-settled-at').value || localToday()) : null};
  if (state.editor.item?.recurrence_id) {body.recurrence_id=state.editor.item.recurrence_id; body.skipped=false;}
  return body;
}

async function submitEditor(event) {
  event.preventDefault();
  if (state.busy) return;
  try {
    const {mode,item} = state.editor;
    const payload = formPayload();
    state.busy = true;
    $('#save-editor').disabled = true;
    if (mode === 'recurrence') await api('/api/recurrences','POST',payload);
    else if (mode === 'edit-recurrence') await api(`/api/recurrences/${encodeURIComponent(item.id)}`,'PATCH',payload);
    else if (mode === 'revise') await api(`/api/recurrences/${encodeURIComponent(item.id)}/revise`,'POST',payload);
    else if (item?.recurrence_id) await api('/api/occurrences','PUT',payload);
    else if (item?.id) await api(`/api/entries/${encodeURIComponent(item.id)}`,'PUT',payload);
    else await api('/api/entries','POST',payload);
    closeModal();
    const refreshed = await loadDashboard();
    if (!refreshed) {
      toast('Alteração salva, mas não foi possível atualizar o painel. Use Tentar novamente.', true);
      return;
    }
    if (mode === 'edit-recurrence' && item.kind === 'expense') {
      const monthEntry = state.data?.entries?.find(entry => entry.recurrence_id === item.id && !entry.skipped);
      if (state.month < monthValue(new Date())) {
        toast('Regra atualizada. O mês exibido é anterior à alteração e mantém seu histórico.');
      } else if (monthEntry && Number(monthEntry.amount).toFixed(2) !== Number(payload.amount).toFixed(2)) {
        const reason = monthEntry.status === 'settled'
          ? 'Este mês já está quitado. Para um acréscimo pontual, use + Gasto extra na despesa fixa.'
          : payload.sync_custom_pending
            ? 'O lançamento deste mês não foi sincronizado. Confira a competência e as alterações.'
            : 'O lançamento possui um ajuste mensal próprio que foi preservado.';
        toast(`Regra atualizada. ${reason}`, true);
      } else {
        toast('Despesa fixa atualizada e valor do mês recalculado.');
      }
    } else {
      toast('Informações salvas com sucesso.');
    }
  } catch(error) { formError(error); }
  finally {state.busy=false; $('#save-editor').disabled=false;}
}

function asEntryPayload(item, overrides={}) {
  const body = {
    description:item.description, kind:item.kind, category_id:item.category_id,
    amount:String(item.amount), competence:item.competence, due_date:item.due_date,
    status:item.status, settled_at:item.settled_at || null, note:item.note || '',
    income_person_id:item.income_person_id || null,
    expense_person_a_id:item.expense_person_a_id || null,
    expense_person_b_id:item.expense_person_b_id || null,
    expense_person_a_amount:item.expense_person_a_amount ?? null, ...overrides,
  };
  if (item.recurrence_id) {
    body.recurrence_id = item.recurrence_id;
    body.skipped = Boolean(overrides.skipped ?? item.skipped);
  } else {
    // EntryInput forbids extra fields. Only the occurrences endpoint accepts
    // `skipped`; action buttons may include it in their generic overrides.
    delete body.skipped;
    delete body.recurrence_id;
  }
  return body;
}

function openReceiptDialog(item) {
  if (item.skipped || item.kind !== 'income') return;
  state.receiptEntry = item;
  state.receiptRequestId = crypto.randomUUID();
  $('#receipt-form').reset();
  $('#receipt-alert').classList.add('hidden');
  $('#receipt-description').textContent = `${item.description} · ${personName(item.income_person_id)} · competência ${formatMonth(item.competence.slice(0,7))}`;
  const received = receivedValue(item);
  const remaining = Math.max(0,Math.round((Number(item.amount)-received)*100)/100);
  $('#receipt-summary').innerHTML = `<div><small>Previsto</small><strong>${money(item.amount)}</strong></div><div><small>Recebido</small><strong class="income-amount">${money(received)}</strong></div><div><small>Falta receber</small><strong>${money(remaining)}</strong></div>`;
  const rows = item.receipts || [];
  $('#receipt-history').innerHTML = rows.length ? `<h3 class="receipt-subtitle">Histórico de entradas</h3>${rows.map(receipt => `<div class="receipt-history-row"><div><strong>${money(receipt.amount)}</strong><small>${formatDate(receipt.received_on)}${receipt.note?' · '+safe(receipt.note):''}${receipt.voided_at?' · Estornado':''}</small></div>${receipt.voided_at?'<span class="tag skipped">Estornado</span>':`<button class="action-button danger" type="button" data-action="void-receipt" data-id="${safe(receipt.id)}">Estornar</button>`}</div>`).join('')}` : '<p class="form-help">Nenhum recebimento parcial lançado até agora.</p>';
  const canRecord = remaining > 0 && !(item.status === 'settled' && received === Number(item.amount) && !rows.some(receipt => !receipt.voided_at));
  $('#receipt-new-fields').classList.toggle('hidden', !canRecord);
  $('#save-receipt').classList.toggle('hidden', !canRecord);
  $('#r-amount').value = canRecord ? remaining.toFixed(2) : '';
  $('#r-amount').max = remaining.toFixed(2);
  $('#r-date').value = localToday();
  if (item.status === 'settled' && rows.length === 0) $('#receipt-history').innerHTML = '<p class="form-help">Recebimento integral salvo na versão anterior. Use Desfazer no lançamento caso precise substituir por parcelas.</p>';
  showModal($('#receipt-dialog'));
  if (canRecord) $('#r-amount').focus();
}

async function submitReceipt(event) {
  event.preventDefault();
  if (state.busy || !state.receiptEntry) return;
  const item = state.receiptEntry;
  const amount = $('#r-amount').value;
  const receivedOn = $('#r-date').value;
  const notice = $('#receipt-alert');
  notice.classList.add('hidden');
  try {
    if (!receivedOn || !(Number(amount) > 0)) throw new Error('Informe uma data e um valor válido.');
    state.busy = true;
    $('#save-receipt').disabled = true;
    let entryId = item.id;
    if (item.virtual) {
      const saved = await persistEntry(item,{status:'pending',settled_at:null,skipped:false});
      entryId = saved.id;
    }
    await api('/api/income/receipts','POST',{
      entry_id:entryId,amount,received_on:receivedOn,note:$('#r-note').value.trim(),
      request_id:state.receiptRequestId,
    });
    $('#receipt-dialog').close();state.receiptEntry=null;
    toast('Recebimento registrado sem duplicar a receita.');
    await loadDashboard();
  } catch (error) {notice.textContent=error.message;notice.classList.remove('hidden');}
  finally {state.busy=false;$('#save-receipt').disabled=false;}
}

async function voidReceipt(id) {
  if (state.busy || !confirm('Estornar este recebimento? Ele ficará no histórico como estornado, sem contar no total recebido.')) return;
  try {
    state.busy = true;
    await api(`/api/income/receipts/${encodeURIComponent(id)}/void`,'POST',{});
    $('#receipt-dialog').close();state.receiptEntry=null;
    toast('Recebimento estornado com registro de auditoria.');
    await loadDashboard();
  } catch(error) {$('#receipt-alert').textContent=error.message;$('#receipt-alert').classList.remove('hidden');}
  finally {state.busy=false;}
}

function openArchiveDialog(item, recurrence=false) {
  state.archiveEntry = {item,recurrence};
  $('#archive-form').reset();
  $('#archive-alert').classList.add('hidden');
  const minimum = monthValue(new Date());
  $('#a-month').min = minimum;
  $('#a-month').value = [minimum,state.month].sort().reverse()[0];
  $('#archive-title').textContent = `Excluir ${item.kind==='income'?'receita':'despesa'}`;
  $('#archive-description').textContent = `${item.description} · ${money(item.amount)}. Exclusão sem apagar o histórico financeiro.`;
  const hasChoice = Boolean(item.recurrence_id && state.me?.role === 'admin' && !recurrence);
  $('#archive-scope-field').classList.toggle('hidden', !(hasChoice || recurrence));
  $('#a-scope').value = recurrence ? 'rule' : hasChoice ? 'rule' : 'month';
  $('#a-scope').disabled = recurrence;
  showModal($('#archive-dialog'));
}

async function submitArchive(event) {
  event.preventDefault();
  if (!state.archiveEntry || state.busy) return;
  const {item,recurrence} = state.archiveEntry;
  const month = $('#a-month').value;
  const scope = $('#a-scope').value;
  const notice = $('#archive-alert');notice.classList.add('hidden');
  try {
    if (!month || month < monthValue(new Date())) throw new Error('Selecione o mês atual ou um mês futuro.');
    state.busy = true;
    $('#save-archive').disabled = true;
    if (recurrence || (item.recurrence_id && scope === 'rule')) {
      await api(`/api/recurrences/${encodeURIComponent(recurrence?item.id:item.recurrence_id)}/archive`,'POST',{month:month+'-01'});
    } else if (item.recurrence_id) {
      if (month !== item.competence.slice(0,7)) throw new Error('Para ignorar apenas uma competência, selecione o mês do lançamento.');
      await persistEntry(item,{skipped:true,status:'pending',settled_at:null});
    } else {
      await api(`/api/entries/${encodeURIComponent(item.id)}/archive`,'POST',{month:month+'-01'});
    }
    $('#archive-dialog').close();state.archiveEntry=null;
    toast('Exclusão lógica registrada. Meses anteriores preservados.');
    await loadDashboard();
  } catch(error) {notice.textContent=error.message;notice.classList.remove('hidden');}
  finally {state.busy=false;$('#save-archive').disabled=false;}
}

async function persistEntry(item, overrides) {
  const body = asEntryPayload(item, overrides);
  if (item.recurrence_id) return api('/api/occurrences','PUT',body);
  return api(`/api/entries/${encodeURIComponent(item.id)}`,'PUT',body);
}

async function actionEntry(action, id) {
  const item = [...state.data.entries,...(state.data.archived_entries || [])].find(row => row.id === id);
  if (!item) return;
  if (action === 'edit') {openEditor('entry', item);return;}
  if (action === 'receipts') {openReceiptDialog(item);return;}
  if (action === 'archive') {openArchiveDialog(item);return;}
  try {
    if (action === 'settle') await persistEntry(item,{status:'settled',settled_at:localToday(),skipped:false});
    else if (action === 'unsettle' || action === 'restore') await persistEntry(item,{status:'pending',settled_at:null,skipped:false});
    toast('Lançamento atualizado.');
    await loadDashboard();
  } catch (error) {toast(error.message,true);}
}

async function stopRule(item) {
  const from = [state.month,item.starts_on.slice(0,7)].sort().reverse()[0];
  if (item.ends_on && from > item.ends_on.slice(0,7)) {toast('Esta recorrência já está encerrada.',true);return;}
  if (item.stops_before && from >= item.stops_before.slice(0,7)) {toast('Esta recorrência já está encerrada.',true);return;}
  if (!confirm(`Encerrar "${item.description}" a partir de ${formatMonth(from)}? Nenhuma nova parcela será prevista desse mês em diante. Os lançamentos já salvos serão preservados.`)) return;
  try {await api(`/api/recurrences/${encodeURIComponent(item.id)}/stop`,'POST',{month:from+'-01'});toast('Recorrência encerrada.');await loadDashboard();}
  catch(error){toast(error.message,true);}
}

async function loadUsers() {
  try {
    const [users, people] = await Promise.all([api('/api/users'),api('/api/people')]);
    state.users = users;
    if (state.data) state.data.people = people;
    renderUsers();renderPeopleAdmin();
  }
  catch(error){toast(error.message,true);}
}

function renderPeopleAdmin() {
  const people = state.data?.people || [];
  $('#people-admin-list').innerHTML = people.length ? people.map(person => `
    <div class="people-admin-row"><div class="couple-person-heading"><span class="couple-avatar">${safe(person.name.slice(0,1).toUpperCase())}</span><div><strong>${safe(person.name)}</strong><small>Pessoa cadastrada no financeiro</small></div></div><button class="action-button" data-action="person-rename" data-id="${safe(person.id)}">Renomear</button></div>`).join('') : '<p class="empty-people">Ainda não há pessoas. Cadastre você e sua esposa para começar.</p>';
}

function openPersonDialog(person=null) {
  state.editPerson = person;
  $('#person-title').textContent = person ? 'Renomear pessoa' : 'Cadastrar pessoa';
  $('#person-alert').classList.add('hidden');
  $('#person-form').reset();
  $('#p-name').value = person?.name || '';
  showModal($('#person-dialog'));
  $('#p-name').focus();
}

async function submitPerson(event) {
  event.preventDefault();
  const notice = $('#person-alert');notice.classList.add('hidden');
  const person = state.editPerson;
  try {
    const name = $('#p-name').value.trim();
    if (name.length < 2) throw new Error('Informe um nome com pelo menos dois caracteres.');
    if (person) await api(`/api/people/${encodeURIComponent(person.id)}`,'PATCH',{name});
    else await api('/api/people','POST',{name});
    $('#person-dialog').close();state.editPerson=null;
    toast('Pessoa salva no financeiro.');
    await loadDashboard();await loadUsers();
  } catch(error) {notice.textContent=error.message;notice.classList.remove('hidden');}
}

function renderUsers() {
  $('#users-table').innerHTML = state.users.map(user => {
    const self = user.id === state.me.id;
    const action = self ? `<span class="entry-note">Sua conta</span>` : `<button class="action-button ${user.active?'danger':''}" data-action="user-toggle" data-id="${safe(user.id)}">${user.active?'Desativar':'Reativar'}</button>`;
    return `<tr><td><span class="entry-name">${safe(user.full_name || 'Usuário')}</span><span class="entry-note">${safe(user.email)}</span></td><td><span class="category-chip">${user.role==='admin'?'Administrador':'Membro'}</span></td><td><span class="tag ${user.active?'settled':'inactive'}">${user.active?'Ativo':'Desativado'}</span></td><td class="align-right">${action}</td></tr>`;
  }).join('');
}

async function handleAction(event) {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const {action,id} = target.dataset;
  if (['edit','settle','unsettle','restore','archive','receipts'].includes(action)) return actionEntry(action,id);
  if (action === 'void-receipt') return voidReceipt(id);
  if (action === 'extra-rule') {
    const rule = state.data.recurrences.find(row => row.id === id);
    if (rule?.kind === 'expense') openExtraExpense(rule);
    return;
  }
  if (action === 'archive-rule') {
    const rule = state.data.recurrences.find(row => row.id === id);
    if (rule && state.me?.role === 'admin') openArchiveDialog(rule,true);
    return;
  }
  if (action === 'edit-rule' || action === 'stop-rule') {
    const item = state.data.recurrences.find(row => row.id === id);
    if (item) {if(action==='edit-rule')openEditor('edit-recurrence',item);else stopRule(item);}
  }
  if (action === 'user-toggle') {
    const user = state.users.find(row => row.id===id);
    if (!user || !confirm(`${user.active?'Desativar':'Reativar'} acesso de ${user.full_name}?`))return;
    try{await api(`/api/users/${encodeURIComponent(id)}`,'PATCH',{active:!user.active});toast('Permissão atualizada.');loadUsers();}catch(error){toast(error.message,true);}
  }
  if (action === 'person-rename') {
    const person = (state.data?.people || []).find(item => item.id === id);
    if (person) openPersonDialog(person);
  }
}

async function submitInvite(event) {
  event.preventDefault();
  const alert = $('#invite-alert');
  alert.classList.add('hidden');
  try {
    await api('/api/users/invite','POST',{full_name:$('#i-name').value.trim(),email:$('#i-email').value.trim()});
    $('#invite-dialog').close();
    toast('Convite enviado com sucesso.');
    await loadUsers();
  } catch(error){alert.textContent=error.message;alert.classList.remove('hidden');}
}

async function exportCSV() {
  try {
    const response = await api(`/api/report.csv?year=${state.reportYear}`,'GET',undefined,{raw:true});
    const blob = await response.blob();
    const link = document.createElement('a');
    const objectUrl = URL.createObjectURL(blob);
    link.href = objectUrl; link.download=`relatorio_financeiro_${state.reportYear}.csv`;
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(objectUrl),1500);
    toast('Relatório exportado.');
  }catch(error){toast(error.message,true);}
}

function installEvents() {
  document.addEventListener('click', event => {
    const quickReceipt = event.target.closest('[data-quick-receipt-id]');
    if (quickReceipt) {
      const entry = (state.data?.entries || []).find(item => item.id === quickReceipt.dataset.quickReceiptId);
      $('#mobile-receipt-picker').close();
      if (entry) openReceiptDialog(entry);
      return;
    }
    const quickAction = event.target.closest('[data-mobile-quick]');
    if (quickAction) {
      const choice = quickAction.dataset.mobileQuick;
      if (choice === 'income' || choice === 'expense') openMobileQuickEntry(choice);
      else if (choice === 'partial') openMobileReceiptPicker();
      return;
    }
    const pocketExpenses = event.target.closest('[data-pocket-show="expenses"]');
    if (pocketExpenses) {
      $('#entry-search').value = '';
      $('#filter-kind').value = 'expense';
      $('#filter-status').value = 'pending';
      $('#filter-person').value = 'all';
      state.pages.entries = 1;
      renderEntries();
      navigate('entries');
      return;
    }
    const pageButton = event.target.closest('[data-page-table]');
    if (pageButton && !pageButton.disabled) {
      const table = pageButton.dataset.pageTable;
      const page = Number(pageButton.dataset.pageNumber);
      if (['dashboard','entries'].includes(table) && Number.isSafeInteger(page) && page >= 1) {
        state.pages[table] = page;
        if (table === 'dashboard') renderDashboard(); else renderEntries();
        const active = $(`#${table === 'dashboard' ? 'dashboard-pagination' : 'entries-pagination'} [aria-current="page"]`);
        if (active) active.focus({preventScroll:true});
      }
      return;
    }
    const nav = event.target.closest('[data-view]');
    if (nav) navigate(nav.dataset.view);
    const add = event.target.closest('[data-add]');
    if (add) openEditor(add.dataset.add);
    handleAction(event);
  });
  const changeMonth = month => {if(month !== state.month){state.month=month;state.pages.dashboard=1;state.pages.entries=1;}loadDashboard();};
  $('#prev-month').addEventListener('click',()=>changeMonth(addMonths(state.month,-1)));
  $('#next-month').addEventListener('click',()=>changeMonth(addMonths(state.month,1)));
  $('#go-today').addEventListener('click',()=>changeMonth(monthValue(new Date())));
  $('#retry').addEventListener('click',loadDashboard);
  const resetEntryFilter = () => {state.pages.entries=1;renderEntries();};
  $('#entry-search').addEventListener('input',resetEntryFilter);
  $('#filter-kind').addEventListener('change',resetEntryFilter);
  $('#filter-status').addEventListener('change',resetEntryFilter);
  $('#filter-person').addEventListener('change',resetEntryFilter);
  $('#show-archived').addEventListener('change',resetEntryFilter);
  $('#entries-pagination').addEventListener('change', event => {
    if (event.target.id !== 'entries-page-size') return;
    const size = Number(event.target.value);
    if (![10,20,50].includes(size)) return;
    state.entriesPageSize=size;
    state.pages.entries=1;
    renderEntries();
  });
  $('#prev-year').addEventListener('click',()=>{state.reportYear--;loadReportYear();});
  $('#next-year').addEventListener('click',()=>{state.reportYear++;loadReportYear();});
  $('#export-csv').addEventListener('click',exportCSV);
  $('#editor-form').addEventListener('submit',submitEditor);
  $('#close-editor').addEventListener('click',closeModal);
  $('#cancel-editor').addEventListener('click',closeModal);
  $('#f-kind').addEventListener('change',()=>{updateCategorySelect();updateSettlementFields();updatePersonFields();});
  $('#new-category').addEventListener('click',async()=>{
    const kind=$('#f-kind').value;
    const name=prompt(`Nome da nova categoria de ${kind==='income'?'receita':'despesa'}:`);
    if(!name || !name.trim())return;
    try{
      const category=await api('/api/categories','POST',{name:name.trim(),kind,color:kind==='income'?'#169a7a':'#d78e5c'});
      state.data.categories.push(category);
      updateCategorySelect(category.id);
      toast('Categoria criada.');
    }catch(error){formError(error);}
  });
  $('#f-status').addEventListener('change',updateSettlementFields);
  $('#skip-occurrence').addEventListener('click',async()=>{
    const item=state.editor?.item;
    if(!item)return;
    try {await persistEntry(item,{skipped:!item.skipped,status:'pending',settled_at:null});closeModal();toast('Competência atualizada.');loadDashboard();}
    catch(error){formError(error);}
  });
  $('#invite-button').addEventListener('click',()=>{$('#invite-form').reset();$('#invite-alert').classList.add('hidden');showModal($('#invite-dialog'));});
  $('#invite-form').addEventListener('submit',submitInvite);
  $('#add-person').addEventListener('click',()=>openPersonDialog());
  $('#person-form').addEventListener('submit',submitPerson);
  $('#receipt-form').addEventListener('submit',submitReceipt);
  $('#close-receipt').addEventListener('click',()=>$('#receipt-dialog').close());
  $('#cancel-receipt').addEventListener('click',()=>$('#receipt-dialog').close());
  $('#receipt-form').addEventListener('input',()=>{state.receiptRequestId=crypto.randomUUID();});
  $('#archive-form').addEventListener('submit',submitArchive);
  $('#close-archive').addEventListener('click',()=>$('#archive-dialog').close());
  $('#cancel-archive').addEventListener('click',()=>$('#archive-dialog').close());
  $('#a-scope').addEventListener('change',()=>{
    if ($('#a-scope').value==='month' && state.archiveEntry?.item.competence) $('#a-month').value=state.archiveEntry.item.competence.slice(0,7);
  });
  $('#close-person').addEventListener('click',()=>$('#person-dialog').close());
  $('#cancel-person').addEventListener('click',()=>$('#person-dialog').close());
  $('#close-invite').addEventListener('click',()=>$('#invite-dialog').close());
  $('#cancel-invite').addEventListener('click',()=>$('#invite-dialog').close());
  $('#logout').addEventListener('click',async()=>{
    try{await api('/api/auth/logout','POST',{});window.location.href='/login';}catch(error){toast(error.message,true);}
  });
  $('#close-mobile-receipt-picker').addEventListener('click',()=>$('#mobile-receipt-picker').close());
  $('#cancel-mobile-receipt-picker').addEventListener('click',()=>$('#mobile-receipt-picker').close());
  $('#mobile-menu').addEventListener('click',()=>{$('#sidebar').classList.add('open');$('#sidebar-overlay').classList.add('active');$('#mobile-menu').setAttribute('aria-expanded','true');});
  $('#sidebar-overlay').addEventListener('click',()=>{$('#sidebar').classList.remove('open');$('#sidebar-overlay').classList.remove('active');$('#mobile-menu').setAttribute('aria-expanded','false');});
  $('#today-date').textContent=new Intl.DateTimeFormat('pt-BR',{day:'numeric',month:'long',year:'numeric'}).format(now);
}

installEvents();
loadDashboard();
