const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setupUI() {
  const elements = new Map();
  const element = selector => {
    if (!elements.has(selector)) elements.set(selector, {
      value:'', textContent:'', disabled:false,
      reset(){},showModal(){},close(){},focus(){},
      classList:{toggle(){},add(){},remove(){}},
    });
    return elements.get(selector);
  };
  const window = {FinControlViz:{categoryIcon:()=>'<svg></svg>'},FinControlPager:{}};
  const context = vm.createContext({window,document:{querySelector:element},Date,Intl,console});
  const file = path.join(__dirname,'../static/app.js');
  const source = fs.readFileSync(file,'utf8');
  assert.match(source,/installEvents\(\);\s*loadDashboard\(\);\s*$/);
  vm.runInContext(source.replace(/installEvents\(\);\s*loadDashboard\(\);\s*$/, ''), context);
  vm.runInContext("state.data={categories:[{id:'salary',kind:'income',name:'Salário'},{id:'home',kind:'expense',name:'Moradia'}]}; state.editor={mode:'entry',item:null};",context);
  return {context,element};
}

const base = {id:'entry',description:'Salário',kind:'income',category_id:'salary',
  amount:'2300.00',competence:'2026-11-01',due_date:'2026-11-10',
  status:'pending',settled_at:null,skipped:false};

test('dashboard cash flow distinguishes received, paid, unpaid bills and future income',()=>{
  const {context,element}=setupUI();
  let afterBillsIsNegative;
  element('#kpi-after-bills').classList.toggle=(name,enabled)=>{
    if(name==='negative') afterBillsIsNegative=enabled;
  };
  context.report={received:'4816.00',paid:'2859.37',realized_balance:'1956.63',
    pending_expense:'2870.89',pending_income:'465.00',after_pending_bills:'-914.26'};
  vm.runInContext('renderCashFlow(report)',context);
  assert.match(element('#kpi-realized-balance').textContent,/1\.956,63/);
  assert.match(element('#cash-received').textContent,/4\.816,00/);
  assert.match(element('#cash-paid').textContent,/2\.859,37/);
  assert.match(element('#kpi-to-pay').textContent,/2\.870,89/);
  assert.match(element('#kpi-after-bills').textContent,/914,26/);
  assert.match(element('#cash-to-receive').textContent,/465,00/);
  assert.equal(afterBillsIsNegative,true);
  const template=fs.readFileSync(path.join(__dirname,'../static/index.html'),'utf8');
  assert.match(template,/Quanto sobrou e o que falta pagar/);
});

test('pending income displays A receber and a Receber action',()=>{
  const {context}=setupUI();
  context.row = {...base};
  const html=vm.runInContext('entryRow(row)',context);
  assert.match(html,/>A receber</);
  assert.match(html,/>Receber</);
  assert.doesNotMatch(html,/>Dar baixa</);
});

test('received income offers a reversible action',()=>{
  const {context}=setupUI();
  context.row = {...base,status:'settled',settled_at:'2026-11-10'};
  const html=vm.runInContext('entryRow(row)',context);
  assert.match(html,/>Recebido</);
  assert.match(html,/>Desfazer</);
  assert.doesNotMatch(html,/>Receber</);
});

test('expense continues to use Dar baixa / Quitado',()=>{
  const {context}=setupUI();
  context.row = {...base,kind:'expense',category_id:'home',status:'pending'};
  assert.match(vm.runInContext('entryRow(row)',context),/>Dar baixa</);
  context.row.status='settled';
  const html=vm.runInContext('entryRow(row)',context);
  assert.match(html,/>Quitado</);
  assert.match(html,/>Reabrir</);
});

test('settling a standalone entry never sends skipped to the strict PUT endpoint',()=>{
  const {context}=setupUI();
  context.entry={...base,kind:'expense',category_id:'home',skipped:false};
  context.changes={status:'settled',settled_at:'2026-11-10',skipped:false};
  const payload=vm.runInContext('asEntryPayload(entry,changes)',context);
  assert.equal(payload.status,'settled');
  assert.equal(payload.settled_at,'2026-11-10');
  assert.equal(Object.hasOwn(payload,'skipped'),false);
  assert.equal(Object.hasOwn(payload,'recurrence_id'),false);
});

test('a recurring occurrence still sends skipped for its dedicated endpoint',()=>{
  const {context}=setupUI();
  context.entry={...base,kind:'expense',category_id:'home',
    recurrence_id:'00000000-0000-0000-0000-000000000079',skipped:false};
  context.changes={status:'pending',settled_at:null,skipped:true};
  const payload=vm.runInContext('asEntryPayload(entry,changes)',context);
  assert.equal(payload.skipped,true);
  assert.equal(payload.recurrence_id,context.entry.recurrence_id);
});

test('income form no longer forces settled and captures exact receipt date',()=>{
  const {context,element}=setupUI();
  const values={
    '#f-description':'Salário','#f-kind':'income','#f-amount':'2300',
    '#f-category':'salary','#f-note':'','#f-month':'2026-11',
    '#f-due-date':'2026-11-10','#f-status':'pending','#f-settled-at':''
  };
  for (const [selector,value] of Object.entries(values)) element(selector).value=value;
  let payload=vm.runInContext('formPayload()',context);
  assert.equal(payload.status,'pending');
  assert.equal(payload.settled_at,null);
  element('#f-status').value='settled';
  element('#f-settled-at').value='2026-11-12';
  payload=vm.runInContext('formPayload()',context);
  assert.equal(payload.status,'settled');
  assert.equal(payload.settled_at,'2026-11-12');
});

test('income and expense editor labels follow selected kind and status',()=>{
  const {context,element}=setupUI();
  element('#f-kind').value='income';
  element('#f-status').value='pending';
  vm.runInContext('updateSettlementFields()',context);
  assert.equal(element('#f-status-pending').textContent,'A receber');
  assert.equal(element('#f-status-settled').textContent,'Recebido');
  assert.equal(element('#f-settled-label').textContent,'Data do recebimento');
  assert.equal(element('#f-status').value,'pending');
  assert.equal(element('#f-settled-at').disabled,true);
  element('#f-kind').value='expense';
  vm.runInContext('updateSettlementFields()',context);
  assert.equal(element('#f-status-pending').textContent,'Pendente');
  assert.equal(element('#f-status-settled').textContent,'Quitado');
  assert.equal(element('#f-settled-label').textContent,'Data da quitação');
});

test('the full apartment bill is one expense for the shared household budget',()=>{
  const {context,element}=setupUI();
  const values={
    '#f-description':'Apartamento','#f-kind':'expense','#f-amount':'1460.00',
    '#f-category':'home','#f-note':'','#f-month':'2026-11',
    '#f-due-date':'2026-11-10','#f-status':'pending','#f-settled-at':''
  };
  for (const [selector,value] of Object.entries(values)) element(selector).value=value;
  const payload=vm.runInContext('formPayload()',context);
  assert.equal(payload.amount,'1460.00');
  assert.equal(payload.expense_person_a_amount,null);
  assert.equal(payload.expense_person_b_id,null);
  context.apartment=payload;
  const html=vm.runInContext('attributionHtml(apartment)',context);
  assert.match(html,/Conta do casal/);
  assert.doesNotMatch(html,/730,00/);
});

test('salaries of 2000 and 3000 retain distinct earners in the same budget',()=>{
  const {context,element}=setupUI();
  const first='00000000-0000-0000-0000-000000000031';
  const second='00000000-0000-0000-0000-000000000032';
  context.people = [{id:first,name:'Danyebert',active:true},{id:second,name:'Esposa',active:true}];
  vm.runInContext('state.data.people = people',context);
  const values={
    '#f-description':'Salário','#f-kind':'income','#f-amount':'2000.00',
    '#f-category':'salary','#f-note':'','#f-month':'2026-11',
    '#f-due-date':'2026-11-10','#f-status':'pending','#f-settled-at':'',
    '#f-income-person':first
  };
  for (const [selector,value] of Object.entries(values)) element(selector).value=value;
  const husband=vm.runInContext('formPayload()',context);
  element('#f-amount').value='3000.00';
  element('#f-income-person').value=second;
  const wife=vm.runInContext('formPayload()',context);
  assert.equal(husband.income_person_id,first);
  assert.equal(wife.income_person_id,second);
  assert.equal(Number(husband.amount)+Number(wife.amount),5000);
  assert.equal(husband.expense_person_a_amount,null);
  assert.equal(wife.expense_person_b_id,null);
});

test('editing an old bill does not erase stored allocation metadata',()=>{
  const {context}=setupUI();
  context.legacy={amount:'1460.00',expense_person_a_id:'00000000-0000-0000-0000-000000000031',
    expense_person_b_id:'00000000-0000-0000-0000-000000000032',expense_person_a_amount:'730.00'};
  const metadata=vm.runInContext('previousExpenseMetadata(legacy,"1460.00")',context);
  assert.equal(metadata.expense_person_a_amount,'730.00');
  assert.equal(metadata.expense_person_b_id,context.legacy.expense_person_b_id);
});

test('editing a fixed expense requests recalculation of customized pending months',()=>{
  const {context,element}=setupUI();
  vm.runInContext("state.editor={mode:'edit-recurrence',item:null}",context);
  const values={
    '#f-description':'Condomínio','#f-kind':'expense','#f-amount':'650.00',
    '#f-category':'home','#f-note':'','#f-due-day':'10',
  };
  for (const [selector,value] of Object.entries(values)) element(selector).value=value;
  element('#f-sync-custom-pending').checked=true;
  assert.equal(vm.runInContext('formPayload().sync_custom_pending',context),true);
  element('#f-sync-custom-pending').checked=false;
  assert.equal(vm.runInContext('formPayload().sync_custom_pending',context),false);
  const template=fs.readFileSync(path.join(__dirname,'../static/index.html'),'utf8');
  assert.match(template,/id="f-sync-custom-pending"/);
});

test('recurring expenses show the month amount used by reports, not a different rule value',()=>{
  const {context,element}=setupUI();
  context.rule={id:'rule-1',kind:'expense',description:'Condomínio',category_id:'home',
    amount:'650.00',due_day:10,starts_on:'2026-01-01',ends_on:null,stops_before:null,
    amount_history:[{from:'2026-01-01',amount:'500.00'},{from:'2026-10-01',amount:'650.00'}]};
  context.saved={id:'saved-1',recurrence_id:'rule-1',kind:'expense',amount:'550.00',
    competence:'2026-11-01',status:'pending',skipped:false};
  vm.runInContext("state.month='2026-11'; state.me={role:'admin'}; state.data={categories:[{id:'home',name:'Moradia',kind:'expense'}],people:[],recurrences:[rule],entries:[saved]}; renderRecurrences()",context);
  const html=element('#recurrence-expense-table').innerHTML;
  assert.match(html,/550,00/);
  assert.match(html,/Valor da regra:.*650,00/);
  assert.match(html,/data-action="extra-rule"/);
});

test('an extra recurring expense creates an independent one-off entry without changing the fixed rule',()=>{
  const {context,element}=setupUI();
  context.rule={id:'rule-1',kind:'expense',description:'Apartamento',category_id:'home',
    amount:'1460.00',due_day:10,starts_on:'2026-01-01'};
  vm.runInContext("state.month='2099-11'; state.me={role:'admin'}; openExtraExpense(rule)",context);
  assert.equal(element('#f-description').value,'Extra: Apartamento');
  assert.equal(element('#f-category').value,'home');
  assert.equal(element('#f-amount').value,'');
  element('#f-amount').value='150.00';
  const payload=vm.runInContext('formPayload()',context);
  assert.equal(payload.amount,'150.00');
  assert.equal(payload.competence,'2099-11-01');
  assert.equal(payload.kind,'expense');
  assert.equal(payload.recurrence_id,undefined);
  assert.equal(context.rule.amount,'1460.00');
});

test('partially received income shows its actual payment without doubling expected income',()=>{
  const {context}=setupUI();
  context.row={...base,amount:'1500.00',received_amount:'1000.00',remaining_amount:'500.00',
    receipts:[{id:'partial-1',amount:'400.00',voided_at:null}]};
  const html=vm.runInContext('entryRow(row)',context);
  assert.match(html,/Parcial/);
  assert.match(html,/R\$\s*1\.000,00/);
  assert.match(html,/>Receber \+</);
  assert.doesNotMatch(html,/>Desfazer</);
});

test('logical exclusion stays visible only in audit view and never calls DELETE',()=>{
  const {context}=setupUI();
  context.row={...base,kind:'expense',archived:true,archived_from:'2026-11-01'};
  const archived=vm.runInContext('entryRow(row)',context);
  assert.match(archived,/Excluído desde 2026-11/);
  assert.doesNotMatch(archived,/data-action="edit"/);
  assert.doesNotMatch(archived,/data-action="archive"/);
  context.row={...base,kind:'expense'};
  const active=vm.runInContext('entryRow(row)',context);
  assert.match(active,/data-action="archive"/);
  const source=fs.readFileSync(path.join(__dirname,'../static/app.js'),'utf8');
  assert.doesNotMatch(source,/api\(`\/api\/entries\/\$\{encodeURIComponent\(item\.id\)\}`,'DELETE'/);
});
