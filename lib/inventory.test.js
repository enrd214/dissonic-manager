import test from 'node:test';
import assert from 'node:assert/strict';
import {
  qtyOf,
  splitUnits,
  returnToStock,
  partProfit,
  partSales,
  stockOptionsFor,
  nameSuggestions,
  slotFor,
  linkBuildParts,
  linkedPartIds,
  addedAt,
  stampStatus,
  sellUnits,
} from './inventory.js';

const ram = (over = {}) => ({ id: 1, name: 'Test RAM', category: 'RAM', quantity: '3', buy_price: '40', status: 'In Stock', ...over });

test('qtyOf treats blank and invalid quantity as 1', () => {
  assert.equal(qtyOf({ quantity: '' }), 1);
  assert.equal(qtyOf({ quantity: '0' }), 1);
  assert.equal(qtyOf({ quantity: '4' }), 4);
});

test('splitUnits takes one unit off a multi-quantity record', () => {
  const { inventory, id } = splitUnits([ram()], 1, 1, { status: 'In Build' }, 99);
  assert.equal(id, 99);
  assert.equal(inventory.length, 2);
  assert.deepEqual(
    inventory.map((p) => [p.id, p.quantity, p.status]),
    [[1, '2', 'In Stock'], [99, '1', 'In Build']]
  );
});

test('splitUnits patches a quantity-1 record in place', () => {
  const { inventory, id } = splitUnits([ram({ quantity: '1' })], 1, 1, { status: 'In Build' }, 99);
  assert.equal(id, 1);
  assert.equal(inventory.length, 1);
  assert.equal(inventory[0].status, 'In Build');
});

test('splitUnits taking the full quantity patches in place', () => {
  const { inventory, id } = splitUnits([ram()], 1, 3, { status: 'Sold' }, 99);
  assert.equal(id, 1);
  assert.equal(inventory.length, 1);
  assert.equal(inventory[0].quantity, '3');
  assert.equal(inventory[0].status, 'Sold');
});

test('returnToStock merges a unit into a matching in-stock record', () => {
  const inv = [ram({ quantity: '2' }), ram({ id: 99, quantity: '1', status: 'In Build', name: ' test ram ' })];
  const out = returnToStock(inv, 99);
  assert.equal(out.length, 1);
  assert.equal(out[0].id, 1);
  assert.equal(out[0].quantity, '3');
});

test('returnToStock without a matching record sets the unit back to In Stock', () => {
  const inv = [ram({ quantity: '2', buy_price: '35' }), ram({ id: 99, quantity: '1', status: 'In Build' })];
  const out = returnToStock(inv, 99);
  assert.equal(out.length, 2);
  assert.equal(out[1].status, 'In Stock');
});

test('partProfit uses the sale record', () => {
  const r = partProfit(ram({ sale: { qty: 2, price: '120', fee: '10', feeType: '%', shipping: '8' } }));
  assert.equal(r.sp, 120);
  assert.equal(r.cost, 80);
  assert.equal(r.fee, 12);
  assert.equal(r.ship, 8);
  assert.equal(r.profit, 20);
});

test('partProfit falls back to sell_price for older sold parts', () => {
  const r = partProfit({ status: 'Sold', sell_price: '50', buy_price: '30', quantity: '1' });
  assert.equal(r.profit, 20);
  assert.equal(r.fee, 0);
});

test('partSales skips parts linked to builds and sold parts without a price', () => {
  const inv = [
    ram({ id: 1, status: 'Sold', sell_price: '60', quantity: '1' }),
    ram({ id: 2, status: 'Sold', sell_price: '60', quantity: '1' }),
    ram({ id: 3, status: 'Sold', quantity: '1' }),
    ram({ id: 4, status: 'Sold', quantity: '1', sale: { qty: 1, price: '70', at: 5000 } }),
  ];
  const out = partSales(inv, new Set([2]));
  assert.deepEqual(out.map((x) => x.p.id), [1, 4]);
  assert.equal(out[1].t, 5000);
});

test('stockOptionsFor puts matching category first and skips parts in builds', () => {
  const parts = [
    { id: 1, category: 'GPU', status: 'In Stock' },
    { id: 2, category: 'RAM', status: 'In Stock' },
    { id: 3, category: 'GPU', status: 'In Build' },
    { id: 4, category: 'GPU', status: 'In Build' },
  ];
  const { matching, other } = stockOptionsFor(parts, 'GPU', 4);
  assert.deepEqual(matching.map((p) => p.id), [1, 4]);
  assert.deepEqual(other.map((p) => p.id), [2]);
});

test('nameSuggestions dedupes names across inventory and builds, keeping the newest', () => {
  const inv = [{ id: 10, name: 'RTX 3070', category: 'GPU', buy_price: '250' }];
  const builds = [{ id: 20, parts: { GPU: { name: 'rtx 3070', price: '280' }, CPU: { name: 'Ryzen 5 5600', price: '90' } } }];
  const out = nameSuggestions('rtx', inv, builds);
  assert.equal(out.length, 1);
  assert.deepEqual(out[0], { name: 'rtx 3070', category: 'GPU', price: '280' });
  assert.deepEqual(nameSuggestions('r', inv, builds), []);
  assert.deepEqual(nameSuggestions('RTX 3070', inv, builds), []);
});

test('slotFor maps unknown categories to Etc.', () => {
  assert.equal(slotFor('Laptop', ['GPU', 'Etc.']), 'Etc.');
  assert.equal(slotFor('GPU', ['GPU', 'Etc.']), 'GPU');
});

test('linkBuildParts splits one unit for a newly linked slot and repoints the slot', () => {
  const { inventory, parts } = linkBuildParts([ram()], {}, { RAM: { name: 'Test RAM', price: '40', partId: 1 } }, 'In Build', () => 99);
  assert.equal(parts.RAM.partId, 99);
  assert.deepEqual(inventory.map((p) => [p.id, p.quantity, p.status]), [[1, '2', 'In Stock'], [99, '1', 'In Build']]);
});

test('linkBuildParts keeps an already linked unit and updates its status', () => {
  const inv = [ram({ quantity: '2' }), ram({ id: 99, quantity: '1', status: 'In Build' })];
  const slot = { RAM: { name: 'Test RAM', price: '40', partId: 99 } };
  const { inventory, parts } = linkBuildParts(inv, slot, slot, 'Sold', () => 100);
  assert.equal(parts.RAM.partId, 99);
  assert.equal(inventory.length, 2);
  assert.equal(inventory[1].status, 'Sold');
});

test('linkBuildParts returns an unlinked unit to stock and merges it', () => {
  const inv = [ram({ quantity: '2' }), ram({ id: 99, quantity: '1', status: 'In Build' })];
  const { inventory } = linkBuildParts(inv, { RAM: { partId: 99 } }, { RAM: { name: '', price: '' } }, 'In Build', () => 100);
  assert.deepEqual(inventory.map((p) => [p.id, p.quantity, p.status]), [[1, '3', 'In Stock']]);
});

test('linkedPartIds collects stock part ids used by any build', () => {
  const ids = linkedPartIds([{ parts: { CPU: { partId: 5 }, GPU: { name: 'typed' } } }, { parts: { RAM: { partId: 7 } } }, {}]);
  assert.deepEqual([...ids].sort(), [5, 7]);
});

test('splitUnits keeps the purchase date on the split-off record', () => {
  const { inventory } = splitUnits([ram({ id: 1000 })], 1000, 1, { status: 'In Build' }, 99999);
  assert.equal(addedAt(inventory[1]), 1000);
  assert.equal(addedAt(ram({ id: 5 })), 5);
});

test('stampStatus dates a part when it is first marked Sold by hand', () => {
  const next = stampStatus(ram(), ram({ status: 'Sold', sell_price: '50' }), 7777);
  assert.equal(next.soldAt, 7777);
  const kept = stampStatus(ram({ status: 'Sold', soldAt: 1 }), ram({ status: 'Sold', soldAt: 1 }), 7777);
  assert.equal(kept.soldAt, 1);
});

test('stampStatus clears sale details when a part is no longer Sold', () => {
  const next = stampStatus(ram({ status: 'Sold', soldAt: 1, sale: { qty: 1, price: '60' } }), ram({ status: 'In Stock', soldAt: 1, sale: { qty: 1, price: '60' } }), 7777);
  assert.equal(next.sale, undefined);
  assert.equal(next.soldAt, undefined);
});

test('partProfit treats sell_price as per unit for older sold parts', () => {
  const r = partProfit({ status: 'Sold', sell_price: '40', buy_price: '25', quantity: '4' });
  assert.equal(r.sp, 160);
  assert.equal(r.profit, 60);
});

test('sellUnits uses unsaved edits and stores sell_price per unit', () => {
  const edited = ram({ buy_price: '45' });
  const { inventory } = sellUnits([ram()], edited, { qty: 2, price: '120', at: 5 }, 99);
  const sold = inventory.find((p) => p.id === 99);
  assert.equal(sold.buy_price, '45');
  assert.equal(sold.sell_price, '60');
  assert.equal(sold.status, 'Sold');
  assert.equal(inventory.find((p) => p.id === 1).buy_price, '45');
  assert.equal(partProfit(sold).profit, 30);
});
