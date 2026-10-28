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
