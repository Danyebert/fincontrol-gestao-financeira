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

const state = {month: monthValue(now), view: 'dashboard', reportYear: now.getFullYear(), data: null, report: null, me: null, users:[], editor: null, busy: false, pages:{dashboard:1, entries:1}, entriesPageSize:10};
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
  } catch (error) {
    if (requestId !== dashboardRequest) return;
    $('#error-details').textContent = error.message;
    $('#error-banner').classList.remove('hidden');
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
  renderDashboard(); renderEntries(); renderRecurrences();
  if (state.reportYear === Number(state.month.slice(0,4))) renderReports(state.data);
}

function navigate(view) {
  if (view === 'users' && state.me?.role !== 'admin') return;
  state.view = view;
  $$('.view').forEach(item => item.classList.toggle('active-view', item.id === `view-${view}`));
  $$('.nav-item').forEach(item => item.classList.toggle('active', item.dataset.view === view));
  $('#crumb-label').textContent = viewTitles[view];
  $('#sidebar').classList.remove('open');
  $('#sidebar-overlay').classList.remove('active');
  if (view === 'users') loadUsers();
  if (view === 'reports') loadReportYear();
  window.scrollTo({top: 0, behavior:'smooth'});
}

function renderDashboard() {
  const report = state.data.summary;
  $('#kpi-income').textContent = money(report.income);
  $('#kpi-expense').textContent = money(report.expense);
  $('#kpi-balance').textContent = money(report.balance);
  $('#kpi-pending').textContent = report.pending_count;
  $('#income-hint').textContent = `Recebido: ${money(report.received)}`;
  $('#expense-hint').textContent = `Pago: ${money(report.paid)}`;
  $('#pending-hint').textContent = `A receber: ${money(report.pending_income)} · A pagar: ${money(report.pending_expense)}`;
  renderTrend(state.data.year);
  renderCategory(report.expenses_by_category || [], Number(report.expense));
  const page = pager.paginate(state.data.entries, state.pages.dashboard, 7);
  $('#dashboard-entries').innerHTML = page.total
    ? page.items.map(entryRow).join('')
    : `<tr><td class="empty-row" colspan="6">Nenhum lançamento para este mês. Comece pelo botão "Novo lançamento".</td></tr>`;
  renderEntryPagination('dashboard', page);
}

function renderTrend(months) {
  $('#trend-chart').innerHTML = viz.trendSvg(months, state.month, money, safe);
}

function renderCategory(categories, total) {
  $('#category-breakdown').innerHTML = viz.donutSvg(categories, total, money, safe);
}

function categoryById(id) {return state.data?.categories.find(item => item.id === id);}
function categoryName(id) {return categoryById(id)?.name || 'Sem categoria';}
function categoryChip(id) {
  const category = categoryById(id) || {name:'Sem categoria',kind:'expense',color:'#64748b'};
  return `<span class="category-chip">${viz.categoryIcon(category)}<span>${safe(category.name)}</span></span>`;
}
function statusTag(entry) {
  if (entry.skipped) return `<span class="tag skipped">Ignorado</span>`;
  if (entry.status === 'settled') return `<span class="tag settled">${entry.kind === 'income' ? 'Recebido' : 'Quitado'}</span>`;
  return `<span class="tag pending">${entry.kind === 'income' ? 'A receber' : 'Pendente'}</span>`;
}
function entryRow(entry) {
  const identifier = safe(entry.id);
  const recurring = entry.recurrence_id ? `<span class="entry-note">↻ Recorrente</span>` : '';
  const action = entry.skipped
    ? `<button class="action-button" data-action="restore" data-id="${identifier}">Restaurar</button>`
    : entry.status === 'pending'
      ? `<button class="action-button" data-action="settle" data-id="${identifier}">${entry.kind==='income'?'Receber':'Dar baixa'}</button>`
      : `<button class="action-button quiet" data-action="unsettle" data-id="${identifier}">${entry.kind==='income'?'Desfazer':'Reabrir'}</button>`;
  return `<tr><td><span class="entry-name">${safe(entry.description)}</span>${recurring}</td><td>${categoryChip(entry.category_id)}</td><td>${formatDate(entry.due_date)}</td><td class="amount ${entry.kind==='income'?'income-amount':''}">${entry.kind==='income'?'+':'−'} ${money(entry.amount)}</td><td>${statusTag(entry)}</td><td class="align-right"><div class="row-actions">${action}<button class="action-button quiet" data-action="edit" data-id="${identifier}">Editar</button><button class="action-button quiet" data-action="delete" data-id="${identifier}" aria-label="${entry.recurrence_id?'Restaurar ou ignorar lançamento':'Excluir lançamento'}">⋯</button></div></td></tr>`;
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
  return (state.data?.entries || []).filter(item => {
    if (kind !== 'all' && kind !== item.kind) return false;
    if (status !== 'all' && status !== (item.skipped ? 'skipped' : item.status)) return false;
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
    : `<tr><td class="empty-row" colspan="6">Não encontramos lançamentos com estes filtros.</td></tr>`;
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
    const ending = cancelled || (item.ends_on && item.ends_on < selected) || (item.stops_before && item.stops_before <= selected);
    const scheduled = !ending && item.starts_on > selected;
    const label = cancelled ? 'Cancelada' : ending ? 'Encerrada' : scheduled ? 'Programada' : 'Ativa';
    const action = state.me.role === 'admin' ? `<button class="action-button" data-action="edit-rule" data-id="${safe(item.id)}">Editar</button>${!ending ? `<button class="action-button quiet" data-action="stop-rule" data-id="${safe(item.id)}">Encerrar</button>` : ''}` : '';
    const end = [item.ends_on, item.stops_before ? addMonths(item.stops_before.slice(0,7),-1)+'-01' : null].filter(Boolean).sort()[0];
    const window = cancelled ? 'Cancelada antes do início' : `${safe(item.starts_on.slice(0,7))} ${end?'→ '+safe(end.slice(0,7)):'→ contínua'}`;
    return `<tr><td><span class="entry-name">${safe(item.description)}</span><span class="entry-note">${item.kind==='income'?'Receita fixa':'Despesa fixa'}</span></td><td>${categoryChip(item.category_id)}</td><td class="amount ${item.kind==='income'?'income-amount':''}">${money(item.amount)}</td><td>Dia ${item.due_day}</td><td><span class="recurrence-status ${ending?'ended':''}">${label}</span><span class="entry-note">${window}</span></td><td class="align-right"><div class="row-actions">${action}</div></td></tr>`;
  };
  for (const kind of ['income','expense']) {
    const selectedRows = rows.filter(item => item.kind === kind);
    $(`#recurrence-${kind}-count`).textContent = `${selectedRows.length} regra${selectedRows.length === 1 ? '' : 's'}`;
    $(`#recurrence-${kind}-table`).innerHTML = selectedRows.length
      ? selectedRows.map(rowHtml).join('')
      : `<tr><td class="empty-row" colspan="6">Nenhuma ${kind === 'income' ? 'receita' : 'despesa'} fixa cadastrada para este ano.</td></tr>`;
  }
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
  $('#form-help').textContent = editingRule ? 'A edição altera esta mesma regra nos meses projetados, sem criar outra linha. Meses com lançamentos já salvos mantêm seus valores registrados; o período original não muda.' : mode === 'revise' ? 'A revisão vale a partir do mês escolhido. Meses anteriores mantêm a regra antiga.' : recurring ? 'Se escolher um dia que não exista no mês, será usado o último dia (ex.: dia 31 em fevereiro).' : 'Selecione A receber/Pendente enquanto não houver confirmação. Ao marcar Recebido/Quitado, informe a data; uma ocorrência recorrente altera apenas este mês.';
}

function openEditor(mode='entry', item=null) {
  state.editor = {mode,item};
  $('#editor-form').reset();
  $('#form-alert').classList.add('hidden');
  setFormMode(mode);
  const recurringSaved = mode === 'entry' && item && !!item.recurrence_id;
  $('#skip-occurrence').classList.toggle('hidden', !recurringSaved);
  $('#new-category').classList.toggle('hidden', state.me?.role !== 'admin' || recurringSaved);
  $('#skip-occurrence').textContent = item?.skipped ? 'Reativar neste mês' : 'Ignorar neste mês';
  $('#f-kind').disabled = !!item && mode !== 'recurrence';
  $('#f-category').disabled = recurringSaved;
  $('#f-month').disabled = recurringSaved;
  $('#f-kind').value = item?.kind || 'expense';
  updateCategorySelect(item?.category_id);
  $('#f-amount').value = item ? Number(item.amount) : '';
  $('#f-description').value = item?.description || '';
  $('#f-note').value = item?.note || '';
  $('#f-month').value = item?.competence?.slice(0,7) || state.month;
  $('#f-due-date').value = item?.due_date || `${state.month}-10`;
  $('#f-status').value = item?.status || 'pending';
  $('#f-settled-at').value = item?.settled_at || '';
  updateSettlementFields();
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

function formPayload() {
  const mode = state.editor.mode;
  const shared = {
    description: $('#f-description').value.trim(), kind: $('#f-kind').value,
    amount: $('#f-amount').value, category_id: $('#f-category').value,
    note: $('#f-note').value.trim(),
  };
  if (!shared.description || !shared.amount || !shared.category_id) throw new Error('Preencha a descrição, o valor e a categoria.');
  if (Number(shared.amount) <= 0) throw new Error('O valor deve ser maior que zero.');
  if (mode === 'edit-recurrence') return {...shared, due_day:Number($('#f-due-day').value)};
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
    toast('Informações salvas com sucesso.');
    await loadDashboard();
  } catch(error) { formError(error); }
  finally {state.busy=false; $('#save-editor').disabled=false;}
}

function asEntryPayload(item, overrides={}) {
  const body = {
    description:item.description, kind:item.kind, category_id:item.category_id,
    amount:String(item.amount), competence:item.competence, due_date:item.due_date,
    status:item.status, settled_at:item.settled_at || null, note:item.note || '', ...overrides,
  };
  if (item.recurrence_id) {body.recurrence_id=item.recurrence_id;body.skipped=Boolean(overrides.skipped ?? item.skipped);}
  return body;
}

async function persistEntry(item, overrides) {
  const body = asEntryPayload(item, overrides);
  if (item.recurrence_id) return api('/api/occurrences','PUT',body);
  return api(`/api/entries/${encodeURIComponent(item.id)}`,'PUT',body);
}

async function actionEntry(action, id) {
  const item = state.data.entries.find(row => row.id === id);
  if (!item) return;
  if (action === 'edit') {openEditor('entry', item);return;}
  try {
    if (action === 'settle') await persistEntry(item,{status:'settled',settled_at:localToday(),skipped:false});
    else if (action === 'unsettle' || action === 'restore') await persistEntry(item,{status:'pending',settled_at:null,skipped:false});
    else if (action === 'delete') {
      if (item.recurrence_id && item.virtual) {
        if (!confirm(`Ignorar "${item.description}" apenas em ${formatMonth(state.month)}?`)) return;
        await persistEntry(item,{skipped:true,status:'pending',settled_at:null});
      } else {
        const message = item.recurrence_id ? 'Remover o ajuste deste mês e restaurar o valor da recorrência?' : `Excluir o lançamento "${item.description}"?`;
        if (!confirm(message)) return;
        await api(`/api/entries/${encodeURIComponent(item.id)}`,'DELETE');
      }
    }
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
  try {state.users = await api('/api/users');renderUsers();}
  catch(error){toast(error.message,true);}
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
  if (['edit','settle','unsettle','restore','delete'].includes(action)) return actionEntry(action,id);
  if (action === 'edit-rule' || action === 'stop-rule') {
    const item = state.data.recurrences.find(row => row.id === id);
    if (item) {if(action==='edit-rule')openEditor('edit-recurrence',item);else stopRule(item);}
  }
  if (action === 'user-toggle') {
    const user = state.users.find(row => row.id===id);
    if (!user || !confirm(`${user.active?'Desativar':'Reativar'} acesso de ${user.full_name}?`))return;
    try{await api(`/api/users/${encodeURIComponent(id)}`,'PATCH',{active:!user.active});toast('Permissão atualizada.');loadUsers();}catch(error){toast(error.message,true);}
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
  $('#f-kind').addEventListener('change',()=>{updateCategorySelect();updateSettlementFields();});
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
  $('#close-invite').addEventListener('click',()=>$('#invite-dialog').close());
  $('#cancel-invite').addEventListener('click',()=>$('#invite-dialog').close());
  $('#logout').addEventListener('click',async()=>{
    try{await api('/api/auth/logout','POST',{});window.location.href='/login';}catch(error){toast(error.message,true);}
  });
  $('#mobile-menu').addEventListener('click',()=>{$('#sidebar').classList.add('open');$('#sidebar-overlay').classList.add('active');});
  $('#sidebar-overlay').addEventListener('click',()=>{$('#sidebar').classList.remove('open');$('#sidebar-overlay').classList.remove('active');});
  $('#today-date').textContent=new Intl.DateTimeFormat('pt-BR',{day:'numeric',month:'long',year:'numeric'}).format(now);
}

installEvents();
loadDashboard();
