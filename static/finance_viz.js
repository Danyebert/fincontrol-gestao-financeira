/* FinControl visualizations: no external libraries, database writes or runtime dependencies. */
'use strict';

(function (global) {
  const MONTHS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const ICONS = Object.freeze({
    home: '<path d="m3 11 9-7 9 7v9H3z"/><path d="M9 20v-6h6v6"/>',
    salary: '<rect x="3" y="7" width="18" height="14" rx="3"/><path d="M3 11h18M7 7V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v2"/><path d="M16 16h2"/>',
    repeat: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M5 9a7 7 0 0 1 12-2l3 5M19 15a7 7 0 0 1-12 2l-3-5"/>',
    food: '<path d="M5 3v8M8 3v8M11 3v8M5 8h6M8 11v10M18 21V3c-5 1-5 9 0 11"/>',
    car: '<path d="m5 17-1 3M19 17l1 3M3 12l2-6h14l2 6v6H3zM3 12h18M7 15h1M16 15h1"/>',
    health: '<path d="M20.7 5.5a5 5 0 0 0-7.1 0L12 7l-1.6-1.5a5 5 0 0 0-7.1 7.1L12 21l8.7-8.4a5 5 0 0 0 0-7.1Z"/>',
    book: '<path d="M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1Z"/><path d="M12 6v14"/>',
    leisure: '<path d="m12 2 2.5 6.5L21 11l-6.5 2.5L12 20l-2.5-6.5L3 11l6.5-2.5Z"/><path d="m19 18 1 2 2 1-2 1"/>',
    receipt: '<path d="M5 3h14v18l-3-2-4 2-4-2-3 2z"/><path d="M8 8h8M8 12h8M8 16h4"/>',
    work: '<rect x="3" y="7" width="18" height="14" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18M10 13v2h4v-2"/>',
    shopping: '<path d="M4 9h16l-1 12H5zM9 9V6a3 3 0 0 1 6 0v3"/>',
    invest: '<path d="M3 18 9 12l4 4 8-9M15 7h6v6"/>',
    income: '<circle cx="12" cy="12" r="9"/><path d="M12 17V7M9 10l3-3 3 3"/>',
    expense: '<circle cx="12" cy="12" r="9"/><path d="M12 7v10M9 14l3 3 3-3"/>',
  });

  function iconKind(category) {
    const name = String(category?.name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    if (/moradia|aluguel|condominio|casa|apartamento|habitacao/.test(name)) return 'home';
    if (/salario|remuneracao|ordenado|pro labore/.test(name)) return 'salary';
    if (/assinatura|mensalidade|streaming|celular|telefone|internet|plano/.test(name)) return 'repeat';
    if (/aliment|mercado|restaurante|comida|supermercado/.test(name)) return 'food';
    if (/transporte|combustivel|veiculo|uber|carro|gasolina/.test(name)) return 'car';
    if (/saude|farmacia|medic|academia|consulta/.test(name)) return 'health';
    if (/educacao|curso|faculdade|escola|livro/.test(name)) return 'book';
    if (/lazer|viagem|passeio|entretenimento/.test(name)) return 'leisure';
    if (/imposto|tributo|taxa|fiscal/.test(name)) return 'receipt';
    if (/servico|freelanc|trabalho/.test(name)) return 'work';
    if (/venda|loja|comercio/.test(name)) return 'shopping';
    if (/invest|aplicacao|dividendo|rendimento/.test(name)) return 'invest';
    return category?.kind === 'income' ? 'income' : 'expense';
  }

  function colorOf(value) {
    return /^#[\da-f]{6}$/i.test(String(value || '')) ? value : '#64748b';
  }

  function categoryIcon(category) {
    const icon = ICONS[iconKind(category)];
    return `<span class="category-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${icon}</svg></span>`;
  }

  function compactMoney(value) {
    return new Intl.NumberFormat('pt-BR', {notation:'compact', maximumFractionDigits:1}).format(value);
  }

  function trendSvg(rows, selectedMonth, money, safe) {
    const points = rows.map(row => ({
      month: String(row.month),
      income: Math.max(0, Number(row.income) || 0),
      expense: Math.max(0, Number(row.expense) || 0),
    }));
    const maximum = Math.max(0, ...points.flatMap(p => [p.income, p.expense]));
    if (!maximum) return '<div class="no-chart-data">O gráfico será preenchido conforme suas receitas e despesas forem cadastradas.</div>';
    const baseline = 195, plotHeight = 157, left = 46, step = 55;
    const maxLabel = safe(compactMoney(maximum));
    const grid = [0, 0.5, 1].map(fraction => {
      const y = baseline - plotHeight * fraction;
      const amount = safe(compactMoney(maximum * fraction));
      return `<line x1="44" x2="715" y1="${y.toFixed(2)}" y2="${y.toFixed(2)}" stroke="#e9efef" stroke-dasharray="${fraction?'3 5':'0'}"/><text x="38" y="${(y+3).toFixed(2)}" text-anchor="end" class="chart-axis-label">${amount}</text>`;
    }).join('');
    const columns = points.map((point, index) => {
      const x = left + index * step + step / 2;
      const active = point.month === selectedMonth;
      const monthIndex = Number(point.month.slice(5,7)) - 1;
      const label = MONTHS[monthIndex] || safe(point.month.slice(5,7));
      const highlight = active ? `<rect x="${(x-23).toFixed(2)}" y="26" width="46" height="197" rx="9" fill="#ecf7f2"/>` : '';
      const bar = (value, delta, color, title) => {
        if (value <= 0) return '';
        const height = Math.max(3, value / maximum * plotHeight);
        return `<rect x="${(x+delta).toFixed(2)}" y="${(baseline-height).toFixed(2)}" width="13" height="${height.toFixed(2)}" rx="3" fill="${color}"><title>${safe(point.month)} • ${title}: ${safe(money(value))}</title></rect>`;
      };
      return `${highlight}${bar(point.income,-15,active?'#16836c':'#39b494','Receitas')}${bar(point.expense,2,active?'#d48751':'#f0b27f','Despesas')}<text x="${x.toFixed(2)}" y="222" text-anchor="middle" class="chart-month-label${active?' selected':''}">${label}</text>`;
    }).join('');
    return `<svg class="trend-svg" viewBox="0 0 720 236" role="img" aria-label="Comparativo mensal de receitas e despesas; maior valor ${maxLabel}"><title>Comparação das receitas e despesas por mês</title>${grid}${columns}</svg>`;
  }

  function donutSvg(categories, total, money, safe) {
    const rows = categories.filter(row => Number(row.total) > 0);
    const denominator = rows.reduce((sum,row) => sum + Number(row.total),0);
    if (!denominator) return '<p class="no-categories">Suas despesas por categoria aparecerão aqui quando você cadastrar uma despesa.</p>';
    const radius = 73;
    const circumference = 2 * Math.PI * radius;
    let progress = 0;
    const arcs = rows.map(row => {
      const value = Number(row.total);
      const proportion = value / denominator;
      const length = Math.max(0, Math.min(circumference, circumference * proportion));
      const offset = circumference * progress;
      progress += proportion;
      return `<circle cx="110" cy="110" r="${radius}" fill="none" stroke="${colorOf(row.color)}" stroke-width="32" stroke-dasharray="${length.toFixed(3)} ${(circumference-length).toFixed(3)}" stroke-dashoffset="${(-offset).toFixed(3)}" transform="rotate(-90 110 110)"><title>${safe(row.name)}: ${safe(money(value))} (${(proportion*100).toFixed(1)}%)</title></circle>`;
    }).join('');
    const items = rows.map(row => {
      const value = Number(row.total);
      const percent = Math.round(value / denominator * 100);
      return `<div class="category-legend-item"><span class="category-legend-name"><svg class="category-key" viewBox="0 0 8 8" aria-hidden="true"><circle cx="4" cy="4" r="4" fill="${colorOf(row.color)}" stroke="none"/></svg>${categoryIcon(row)}<span title="${safe(row.name)}">${safe(row.name)}</span></span><strong>${percent}%</strong><small>${safe(money(value))}</small></div>`;
    }).join('');
    return `<div class="expense-donut-wrap"><svg class="donut-svg" viewBox="0 0 220 220" role="img" aria-label="Despesas distribuídas por categoria, total de ${safe(money(total))}"><title>Despesas por categoria</title><circle cx="110" cy="110" r="${radius}" fill="none" stroke="#edf3f1" stroke-width="32"/>${arcs}<text x="110" y="106" class="donut-center-caption" text-anchor="middle">Total</text><text x="110" y="126" class="donut-center-total" text-anchor="middle">${safe(money(total))}</text></svg><div class="category-legend">${items}</div></div>`;
  }

  const api = Object.freeze({categoryIcon, iconKind, trendSvg, donutSvg});
  global.FinControlViz = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
