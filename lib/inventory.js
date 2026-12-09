// Pure inventory helpers. No React Native imports, so they can be tested with `node --test lib/`.

const num = (v) => {
  const x = parseFloat(String(v == null ? '' : v).replace(/[$,]/g, ''));
  return Number.isFinite(x) ? x : 0;
};
const key = (s) => String(s || '').trim().toLowerCase();

// Units in a record; blank or anything under 1 counts as 1
export const qtyOf = (p) => Math.max(1, Math.floor(num(p && p.quantity)) || 1);

// Take `qty` units out of a record. Whole record: patch it in place. Otherwise the units become a new record.
export function splitUnits(inventory, id, qty, patch, newId) {
  const src = inventory.find((p) => p.id === id);
  if (!src) return { inventory, id };
  const have = qtyOf(src);
  if (have <= qty) {
    return { inventory: inventory.map((p) => (p.id === id ? { ...p, ...patch } : p)), id };
  }
  const left = inventory.map((p) => (p.id === id ? { ...p, quantity: String(have - qty) } : p));
  return { inventory: [...left, { ...src, ...patch, id: newId, quantity: String(qty) }], id: newId };
}

// Put a record back in stock, merging it into a matching in-stock record (same name, category and price)
export function returnToStock(inventory, id) {
  const unit = inventory.find((p) => p.id === id);
  if (!unit) return inventory;
  const twin = inventory.find(
    (p) =>
      p.id !== id &&
      (p.status || 'In Stock') === 'In Stock' &&
      key(p.name) === key(unit.name) &&
      key(p.category) === key(unit.category) &&
      num(p.buy_price) === num(unit.buy_price)
  );
  if (!twin) return inventory.map((p) => (p.id === id ? { ...p, status: 'In Stock' } : p));
  return inventory
    .filter((p) => p.id !== id)
    .map((p) => (p.id === twin.id ? { ...p, quantity: String(qtyOf(p) + qtyOf(unit)) } : p));
}

// Profit on a part sold on its own. `sale.price` is the total for the units sold.
export function partProfit(p) {
  const sale = p.sale;
  const units = sale ? Math.max(1, num(sale.qty)) : qtyOf(p);
  const sp = sale ? num(sale.price) : num(p.sell_price);
  const fee = sale ? (sale.feeType === '%' ? (sp * num(sale.fee)) / 100 : num(sale.fee)) : 0;
  const ship = sale ? num(sale.shipping) : 0;
  const cost = num(p.buy_price) * units;
  const profit = sp - fee - ship - cost;
  return { sp, cost, fee, ship, loss: 0, profit, margin: sp > 0 ? (profit / sp) * 100 : 0 };
}

// Parts sold on their own (not as part of a build), with their profit and sale time
export function partSales(inventory, linkedIds) {
  return (inventory || [])
    .filter((p) => p.status === 'Sold' && !linkedIds.has(p.id) && (p.sale || num(p.sell_price) > 0))
    .map((p) => ({ p, r: partProfit(p), t: (p.sale && p.sale.at) || p.soldAt || p.id }));
}

// In-stock parts for a build slot: that category first, then everything else
export function stockOptionsFor(parts, cat, currentId) {
  const avail = (parts || []).filter((p) => (p.status || 'In Stock') === 'In Stock' || p.id === currentId);
  return {
    matching: avail.filter((p) => p.category === cat),
    other: avail.filter((p) => p.category !== cat),
  };
}

// Names seen before, newest first, for the part name field
export function nameSuggestions(query, inventory, builds, limit = 5) {
  const q = key(query);
  if (q.length < 2) return [];
  const seen = [];
  (inventory || []).forEach((p) => seen.push({ name: p.name, category: p.category || '', price: p.buy_price || '', at: p.id || 0 }));
  (builds || []).forEach((b) =>
    Object.entries(b.parts || {}).forEach(([cat, part]) => {
      if (part && part.name) seen.push({ name: part.name, category: cat, price: part.price || '', at: b.id || 0 });
    })
  );
  const best = new Map();
  seen
    .filter((x) => x.name && key(x.name).includes(q))
    .forEach((x) => {
      const k = key(x.name);
      if (!best.has(k) || best.get(k).at < x.at) best.set(k, x);
    });
  return [...best.values()]
    .filter((x) => key(x.name) !== q)
    .sort((a, b) => b.at - a.at)
    .slice(0, limit)
    .map(({ name, category, price }) => ({ name: String(name).trim(), category, price: String(price) }));
}

// Build slot for a part category; anything unknown goes in Etc.
export const slotFor = (category, cats) => (cats.includes(category) ? category : 'Etc.');

// Sync inventory with a build's slots on save. A newly linked part gives up one unit (its own record);
// already linked units take the build's status; units no longer linked go back to stock.
export function linkBuildParts(inventory, oldParts, newParts, status, nextId) {
  const ids = (parts) => Object.values(parts || {}).map((p) => p && p.partId).filter(Boolean);
  const before = new Set(ids(oldParts));
  let inv = inventory || [];
  const parts = {};
  Object.entries(newParts || {}).forEach(([slot, part]) => {
    if (!part || !part.partId) return (parts[slot] = part);
    if (before.has(part.partId)) {
      inv = inv.map((p) => (p.id === part.partId ? { ...p, status } : p));
      return (parts[slot] = part);
    }
    const r = splitUnits(inv, part.partId, 1, { status }, nextId());
    inv = r.inventory;
    parts[slot] = { ...part, partId: r.id };
  });
  const after = new Set(ids(parts));
  before.forEach((id) => {
    if (!after.has(id)) inv = returnToStock(inv, id);
  });
  return { inventory: inv, parts };
}

// Stock part ids used by any build
export const linkedPartIds = (builds) =>
  new Set((builds || []).flatMap((b) => Object.values(b.parts || {}).map((p) => p && p.partId).filter(Boolean)));
