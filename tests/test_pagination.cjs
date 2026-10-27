const test = require('node:test');
const assert = require('node:assert/strict');
const {paginate, pageNumbers} = require('../static/entry_pagination.js');

const entries = Array.from({length: 23}, (_, index) => ({id:index+1}));

test('overview shows exactly 7 entries per page without dropping records', () => {
  const first = paginate(entries,1,7);
  const second = paginate(entries,2,7);
  const last = paginate(entries,4,7);
  assert.deepEqual(first.items.map(entry=>entry.id),[1,2,3,4,5,6,7]);
  assert.deepEqual(second.items.map(entry=>entry.id),[8,9,10,11,12,13,14]);
  assert.deepEqual(last.items.map(entry=>entry.id),[22,23]);
  assert.deepEqual([last.page,last.pages,last.from,last.to,last.total],[4,4,22,23,23]);
});

test('full list page size can change from 10 to 20 or 50', () => {
  assert.deepEqual([paginate(entries,3,10).from,paginate(entries,3,10).to],[21,23]);
  assert.deepEqual([paginate(entries,2,20).from,paginate(entries,2,20).to],[21,23]);
  assert.equal(paginate(entries,1,50).items.length,23);
});

test('pagination clamps removed records or old page after applying a filter', () => {
  const result = paginate(entries.slice(0,3),5,10);
  assert.equal(result.page,1);
  assert.deepEqual(result.items.map(entry=>entry.id),[1,2,3]);
  assert.equal(paginate(entries,-12,7).page,1);
  assert.equal(paginate(entries,999,7).page,4);
});

test('empty list displays no phantom records or out-of-range counters', () => {
  const result = paginate([],3,7);
  assert.deepEqual(result,{items:[],page:1,pages:1,total:0,from:0,to:0});
});

test('pagination displays compact accessible page windows for many entries', () => {
  assert.deepEqual(pageNumbers(1,14),[1,2,3,4,'…',14]);
  assert.deepEqual(pageNumbers(7,14),[1,'…',6,7,8,'…',14]);
  assert.deepEqual(pageNumbers(14,14),[1,'…',11,12,13,14]);
  assert.deepEqual(pageNumbers(3,4),[1,2,3,4]);
});
