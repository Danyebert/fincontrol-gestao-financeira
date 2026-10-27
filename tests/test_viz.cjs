'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const viz = require('../static/finance_viz.js');

const money = value => `R$ ${Number(value).toFixed(2)}`;
const safe = value => String(value).replace(/[&<>"']/g, c => ({
  '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'
}[c]));

test('ícones associados ao nome das categorias existentes', () => {
  assert.equal(viz.iconKind({name:'Salário',kind:'income'}), 'salary');
  assert.equal(viz.iconKind({name:'Moradia',kind:'expense'}), 'home');
  assert.equal(viz.iconKind({name:'Assinaturas',kind:'expense'}), 'repeat');
  assert.equal(viz.iconKind({name:'Alimentação',kind:'expense'}), 'food');
  assert.equal(viz.iconKind({name:'Saúde',kind:'expense'}), 'health');
  assert.equal(viz.iconKind({name:'Categoria personalizada',kind:'income'}), 'income');
});

test('gráfico anual mostra barras escaladas pelos valores efetivos', () => {
  const rows = Array.from({length:12}, (_,i) => ({
    month:`2026-${String(i+1).padStart(2,'0')}`, income:'0', expense:'0'
  }));
  rows[10] = {month:'2026-11',income:'2300.00',expense:'994.99'};
  const svg = viz.trendSvg(rows,'2026-11',money,safe);
  assert.match(svg,/viewBox="0 0 720 236"/);
  assert.match(svg,/height="157\.00" rx="3" fill="#16836c"/);
  assert.match(svg,/height="67\.92" rx="3" fill="#d48751"/);
  assert.match(svg,/Comparação das receitas e despesas por mês/);
  assert.match(svg,/2,3\s+mil/);
  assert.doesNotMatch(svg,/height="3\.00" rx="3"/); // no false 2px bars in months without entries
  assert.doesNotMatch(svg,/style=/); // CSP blocks inline styles
});

test('gráfico anual sem valores apresenta estado vazio', () => {
  assert.match(viz.trendSvg([{month:'2026-01',income:'0',expense:'0'}], '2026-01',money,safe), /O gráfico será preenchido/);
});

test('rosca mostra todas as categorias com valores e percentuais', () => {
  const rows = [
    {name:'Moradia',color:'#e38e46',total:'730.00',kind:'expense'},
    {name:'Assinaturas',color:'#64748b',total:'264.99',kind:'expense'},
  ];
  const svg = viz.donutSvg(rows,994.99,money,safe);
  assert.match(svg,/class="donut-svg"/);
  assert.match(svg,/Moradia/);
  assert.match(svg,/Assinaturas/);
  assert.match(svg,/73%/);
  assert.match(svg,/27%/);
  assert.match(svg,/R\$ 994\.99/);
  assert.equal((svg.match(/stroke-dasharray=/g)||[]).length,2);
  assert.doesNotMatch(svg,/style=/);
});

test('nomes de categorias são escapados e cor inválida não entra em HTML', () => {
  const svg = viz.donutSvg([{name:'<script>alert(1)</script>',color:'red; background:url(x)',total:'1',kind:'expense'}],1,money,safe);
  assert.doesNotMatch(svg,/<script>/);
  assert.doesNotMatch(svg,/background:url/);
  assert.match(svg,/#64748b/);
});
