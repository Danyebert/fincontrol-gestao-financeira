/* Small client-side pager for already-authorized, month-scoped entries. */
(function (root) {
  'use strict';

  function paginate(items, requestedPage, requestedPageSize) {
    const size = Math.max(1, Math.floor(Number(requestedPageSize) || 10));
    const total = items.length;
    const pages = Math.max(1, Math.ceil(total / size));
    const requested = Number(requestedPage);
    const page = Number.isSafeInteger(requested) ? Math.min(pages, Math.max(1, requested)) : 1;
    const offset = (page - 1) * size;
    return {
      items: items.slice(offset, offset + size),
      page, pages, total,
      from: total ? offset + 1 : 0,
      to: Math.min(total, offset + size)
    };
  }

  function pageNumbers(page, pages) {
    if (pages <= 7) return Array.from({length: pages}, (_, index) => index + 1);
    const visible = new Set([1, pages, page - 1, page, page + 1]);
    if (page <= 3) [2, 3, 4].forEach(number => visible.add(number));
    if (page >= pages - 2) [pages - 3, pages - 2, pages - 1].forEach(number => visible.add(number));
    const ordered = [...visible].filter(number => number >= 1 && number <= pages).sort((a, b) => a - b);
    const result = [];
    ordered.forEach((number, index) => {
      if (index && number > ordered[index - 1] + 1) result.push('…');
      result.push(number);
    });
    return result;
  }

  const pager = Object.freeze({paginate, pageNumbers});
  root.FinControlPager = pager;
  if (typeof module === 'object' && module.exports) module.exports = pager;
})(typeof window === 'undefined' ? globalThis : window);
