const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const staticDir = path.join(__dirname, '../static');
const html = fs.readFileSync(path.join(staticDir, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(staticDir, 'app.css'), 'utf8');

function pocketContext() {
  const elements = new Map();
  const $ = selector => {
    if (!elements.has(selector)) elements.set(selector, {
      innerHTML: '', textContent: '', value: '',
      classList: {toggle(){},add(){},remove(){}},
      focus(){}, close(){}, showModal(){},
    });
    return elements.get(selector);
  };
  const context = vm.createContext({window:{FinControlViz:{categoryIcon:()=>'<svg></svg>'},FinControlPager:{}},document:{querySelector:$},Date,Intl,console});
  const code = fs.readFileSync(path.join(staticDir, 'app.js'), 'utf8');
  vm.runInContext(code.replace(/installEvents\(\);\s*loadDashboard\(\);\s*$/, ''), context);
  return {context,element:$};
}

test('mobile Pocket is a separate view layer and desktop elements remain intact', () => {
  for (const id of ['pocket-balance','pocket-to-pay','pocket-to-receive','pocket-after-bills','pocket-upcoming-list','mobile-dashboard-entries','mobile-all-entries','mobile-receipt-picker']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  for (const id of ['kpi-realized-balance','kpi-income','kpi-expense','kpi-balance','dashboard-entries','all-entries']) {
    assert.match(html, new RegExp(`id="${id}"`));
  }
  assert.match(css,/\.mobile-topbar-brand,\.mobile-bottom-nav,\.pocket-home,\.mobile-entry-list\{display:none\}/);
  assert.match(css,/@media\(max-width:800px\)/);
  assert.match(css,/\.pocket-home\{display:block/);
  assert.match(html,/data-mobile-quick="income"/);
  assert.match(html,/data-mobile-quick="expense"/);
  assert.match(html,/data-mobile-quick="partial"/);
});

test('Pocket reflects realized cash flow and excludes skipped or paid bills from upcoming', () => {
  const {context,element} = pocketContext();
  context.report = {
    realized_balance:'1956.63', received:'4816.00', paid:'2859.37',
    pending_expense:'2870.89', pending_income:'465.00', after_pending_bills:'-914.26',
  };
  vm.runInContext(`state.data = {categories: [{id:'home',name:'Moradia'}], entries: [
    {id:'p1', description:'Apartamento',kind:'expense',amount:'1460.00',category_id:'home',due_date:'2026-11-10',status:'pending',skipped:false},
    {id:'p2', description:'Ignorada',kind:'expense',amount:'100.00',category_id:'home',due_date:'2026-11-01',status:'pending',skipped:true},
    {id:'p3', description:'Paga',kind:'expense',amount:'50.00',category_id:'home',due_date:'2026-11-04',status:'settled',skipped:false},
  ]}; renderPocket(report);`, context);
  assert.match(element('#pocket-balance').textContent,/1\.956,63/);
  assert.match(element('#pocket-to-pay').textContent,/2\.870,89/);
  assert.match(element('#pocket-to-receive').textContent,/465,00/);
  assert.match(element('#pocket-after-bills').textContent,/914,26/);
  assert.match(element('#pocket-upcoming-list').innerHTML,/Apartamento/);
  assert.doesNotMatch(element('#pocket-upcoming-list').innerHTML,/Ignorada|Paga/);
});

test('mobile cards reuse existing server actions and escape transaction titles', () => {
  const {context}=pocketContext();
  context.entry={id:'e1',description:'<b>Aluguel</b>',kind:'expense',amount:'730.00',status:'pending',due_date:'2026-11-11'};
  let card=vm.runInContext('entryCard(entry)',context);
  assert.match(card,/&lt;b&gt;Aluguel&lt;\/b&gt;/);
  assert.match(card,/data-action="settle"/);
  assert.match(card,/data-action="edit"/);
  assert.match(card,/data-action="archive"/);
  context.entry.kind='income';
  card=vm.runInContext('entryCard(entry)',context);
  assert.match(card,/data-action="receipts"/);
  assert.doesNotMatch(card,/data-action="settle"/);
});

test('partial receipt shortcut only lists receivables from the selected month', () => {
  const {context,element} = pocketContext();
  vm.runInContext(`state.data={people:[],entries:[
    {id:'a', description:'Freelance',kind:'income',amount:'1000.00',remaining_amount:'350.00',status:'pending',due_date:'2026-11-15'},
    {id:'b', description:'Salário pago',kind:'income',amount:'1000.00',remaining_amount:'0.00',status:'settled',due_date:'2026-11-10'},
    {id:'c', description:'Conta ignorada',kind:'income',amount:'1000.00',remaining_amount:'1000.00',status:'pending',skipped:true,due_date:'2026-11-12'},
  ]}; openMobileReceiptPicker();`, context);
  const contents=element('#mobile-receipt-options').innerHTML;
  assert.match(contents,/Freelance/);
  assert.match(contents,/data-quick-receipt-id="a"/);
  assert.doesNotMatch(contents,/Salário pago|Conta ignorada/);
});

test('quick entry shortcuts open the existing editor with the requested type', () => {
  const {context,element}=pocketContext();
  vm.runInContext(`state.data={categories:[],people:[],entries:[]};
    openEditor=()=>{};updateCategorySelect=()=>{};updatePersonFields=()=>{};updateSettlementFields=()=>{};
    openMobileQuickEntry('income');`,context);
  assert.equal(element('#f-kind').value,'income');
  vm.runInContext("openMobileQuickEntry('expense')",context);
  assert.equal(element('#f-kind').value,'expense');
});
