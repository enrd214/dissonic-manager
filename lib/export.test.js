import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshotCsv, saveToDrive, EXPORT_NAME } from './export.js';

// Small stand-ins for the App.js helpers the export is given
const num = (v) => parseFloat(v) || 0;
const helpers = {
  cats: ['CPU', 'GPU'],
  statusOf: (b) => b.status || 'Planned',
  buildProfit: (b) => {
    const cost = num(b.parts?.CPU?.price) + num(b.parts?.GPU?.price);
    const sp = num(b.sell?.price);
    return { cost, sp, fee: 0, ship: 0, loss: 0, profit: sp - cost };
  },
  charges: (e, from, to) => (e.date >= from && e.date <= to ? [e.date] : []),
  now: Date.UTC(2026, 11, 10, 12),
};
const T = (m, d) => Date.UTC(2026, m - 1, d, 12);

const data = {
  builds: [
    { id: T(1, 2), sku: '2601-4070-5800X-01', name: 'Blue build', status: 'Sold', soldAt: T(2, 1), sell: { price: '900', platform: 'eBay' }, parts: { CPU: { name: '5800X', price: '120' }, GPU: { name: 'RTX 4070', price: '450' } } },
    { id: T(3, 1), name: 'Work, in progress', status: 'In Progress', parts: { CPU: { name: '7600', price: '150' } } },
  ],
  inventory: [
    { id: T(1, 5), name: 'B550 board', category: 'Motherboard', quantity: '2', buy_price: '80', status: 'In Stock' },
    { id: T(1, 6), name: '16GB DDR4', category: 'RAM', quantity: '1', buy_price: '30', status: 'Sold', sell_price: '50', sale: { qty: 1, platform: 'OfferUp', price: '50', fee: '0', feeType: '$', shipping: '0', at: T(2, 3) } },
  ],
  expenses: [{ id: 1, name: 'Thermal paste', category: 'Supplies', amount: '12', date: T(1, 10) }],
};
const sale = (p) => ({ sp: num(p.sale.price), cost: num(p.buy_price), fee: 0, ship: 0, loss: 0, profit: num(p.sale.price) - num(p.buy_price) });
const partSales = (inv) => inv.filter((p) => p.status === 'Sold' && p.sale).map((p) => ({ p, r: sale(p), t: p.sale.at }));

test('export file has a fixed name', () => {
  assert.equal(EXPORT_NAME, 'Build Manager export.csv');
});

test('snapshot has a section for each kind of data', () => {
  const csv = snapshotCsv(data, { ...helpers, partSales });
  for (const h of ['SUMMARY', 'BUILDS', 'INVENTORY', 'PART SALES', 'EXPENSES']) assert.match(csv, new RegExp('^' + h + '$', 'm'));
});

test('snapshot lists builds with profit and their parts', () => {
  const csv = snapshotCsv(data, { ...helpers, partSales });
  assert.match(csv, /2601-4070-5800X-01,Blue build,Sold,570\.00,900\.00,eBay,0\.00,0\.00,0\.00,330\.00,2026-02-01,CPU: 5800X \(\$120\); GPU: RTX 4070 \(\$450\)/);
  // commas inside a value are quoted
  assert.match(csv, /,"Work, in progress",In Progress,150\.00,/);
});

test('snapshot lists every inventory part', () => {
  const csv = snapshotCsv(data, { ...helpers, partSales });
  assert.match(csv, /B550 board,Motherboard,In Stock,2,80\.00,,160\.00,2026-01-05/);
  assert.match(csv, /16GB DDR4,RAM,Sold,1,30\.00,50\.00,30\.00,2026-01-06/);
});

test('snapshot summary totals builds and part sales together', () => {
  const csv = snapshotCsv(data, { ...helpers, partSales });
  assert.match(csv, /^Revenue \(all time\),950\.00$/m);
  assert.match(csv, /^Profit before expenses \(all time\),350\.00$/m);
  assert.match(csv, /^Expenses \(all time\),12\.00$/m);
  assert.match(csv, /^Profit after expenses \(all time\),338\.00$/m);
  assert.match(csv, /^Unsold stock value,160\.00$/m);
  assert.match(csv, /^2026-02-03,16GB DDR4,1,OfferUp,50\.00,30\.00,0\.00,0\.00,20\.00$/m);
});

test('snapshot of empty data still has headers', () => {
  const csv = snapshotCsv({}, { ...helpers, partSales: () => [] });
  assert.match(csv, /^Revenue \(all time\),0\.00$/m);
  assert.match(csv, /^INVENTORY$/m);
});

// Fake Drive API that records each request
function fakeDrive(existing) {
  const calls = [];
  const fetch = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body });
    if (url.startsWith('https://www.googleapis.com/drive/v3/files?')) return { ok: true, json: async () => ({ files: existing }) };
    return { ok: true, json: async () => ({ id: existing[0]?.id || 'new-id' }) };
  };
  return { fetch, calls };
}

test('saveToDrive creates the file when none exists', async () => {
  const d = fakeDrive([]);
  const id = await saveToDrive({ fetch: d.fetch, token: 'tok', name: 'Build Manager export.csv', body: 'a,b', mimeType: 'text/csv' });
  assert.equal(id, 'new-id');
  assert.equal(d.calls.length, 2);
  const q = decodeURIComponent(d.calls[0].url);
  assert.match(q, /name='Build Manager export\.csv' and trashed=false/);
  assert.equal(d.calls[0].headers.Authorization, 'Bearer tok');
  assert.equal(d.calls[1].method, 'POST');
  assert.match(d.calls[1].url, /upload\/drive\/v3\/files\?uploadType=multipart/);
  assert.match(d.calls[1].body, /"name":"Build Manager export\.csv"/);
  assert.match(d.calls[1].body, /a,b/);
});

test('saveToDrive overwrites the same file when it exists', async () => {
  const d = fakeDrive([{ id: 'abc' }]);
  const id = await saveToDrive({ fetch: d.fetch, token: 'tok', name: 'Build Manager export.csv', body: 'x', mimeType: 'text/csv' });
  assert.equal(id, 'abc');
  assert.equal(d.calls[1].method, 'PATCH');
  assert.match(d.calls[1].url, /upload\/drive\/v3\/files\/abc\?uploadType=media/);
  assert.equal(d.calls[1].body, 'x');
});

test('saveToDrive escapes quotes in the file name query', async () => {
  const d = fakeDrive([]);
  await saveToDrive({ fetch: d.fetch, token: 't', name: "Shop's export.csv", body: '', mimeType: 'text/csv' });
  assert.match(decodeURIComponent(d.calls[0].url), /name='Shop\\'s export\.csv'/);
});

test('saveToDrive reports a Drive error', async () => {
  const fetch = async () => ({ ok: false, status: 403, text: async () => 'insufficient scope' });
  await assert.rejects(saveToDrive({ fetch, token: 't', name: 'x.csv', body: '', mimeType: 'text/csv' }), /403.*insufficient scope/);
});
