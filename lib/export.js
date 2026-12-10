// Export a readable copy of all app data to a normal file in the user's Google Drive.
// The sync file lives in Drive's hidden app folder; this one is visible, so other tools
// the user connects to Drive (like an AI assistant) can read it.

export const EXPORT_NAME = 'Build Manager export.csv';

const num = (v) => { const x = parseFloat(String(v == null ? '' : v).replace(/[$,]/g, '')); return Number.isFinite(x) ? x : 0; };
const cell = (v) => { const t = v == null ? '' : String(v); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
const row = (a) => a.map(cell).join(',');
const day = (t) => (t ? new Date(t).toISOString().slice(0, 10) : '');
const usd = (v) => num(v).toFixed(2);
const qty = (p) => Math.max(1, Math.floor(num(p && p.quantity)) || 1);
const added = (p) => (p.addedAt != null ? p.addedAt : p.id);

// One CSV with a section per kind of data. The App.js money helpers are passed in so the
// numbers match what the app shows: { cats, statusOf, buildProfit, charges, partSales, now }.
export function snapshotCsv(data, h) {
  const builds = data.builds || [];
  const inventory = data.inventory || [];
  const expenses = data.expenses || [];
  const now = h.now || Date.now();
  const sold = builds.filter((b) => h.statusOf(b) === 'Sold').map((b) => h.buildProfit(b));
  const parts = h.partSales(inventory, builds);
  const revenue = sold.reduce((t, r) => t + r.sp, 0) + parts.reduce((t, x) => t + x.r.sp, 0);
  const profit = sold.reduce((t, r) => t + r.profit, 0) + parts.reduce((t, x) => t + x.r.profit, 0);
  const spent = expenses.reduce((t, e) => t + h.charges(e, 0, now).length * num(e.amount), 0);
  const unsold = inventory.filter((p) => ['In Stock', 'Listed', undefined, ''].includes(p.status));
  const stockValue = unsold.reduce((t, p) => t + qty(p) * num(p.buy_price), 0);
  const byStatus = {};
  builds.forEach((b) => { const s = h.statusOf(b); byStatus[s] = (byStatus[s] || 0) + 1; });

  const out = [
    row(['BUILD MANAGER DATA EXPORT']),
    row(['Exported', new Date(now).toISOString()]),
    row(['Note', 'Written by the Build Manager app. It is replaced each time you export, so edits here are lost.']),
    '',
    'SUMMARY',
    row(['Metric', 'Value']),
    row(['Builds', builds.length]),
    ...Object.keys(byStatus).sort().map((s) => row([`Builds ${s}`, byStatus[s]])),
    row(['Parts sold on their own', parts.length]),
    row(['Inventory records', inventory.length]),
    row(['Unsold parts (units)', unsold.reduce((t, p) => t + qty(p), 0)]),
    row(['Unsold stock value', usd(stockValue)]),
    row(['Revenue (all time)', usd(revenue)]),
    row(['Profit before expenses (all time)', usd(profit)]),
    row(['Expenses (all time)', usd(spent)]),
    row(['Profit after expenses (all time)', usd(profit - spent)]),
    '',
    'BUILDS',
    row(['SKU', 'Name', 'Status', 'Parts cost', 'Sold for', 'Sold on', 'Fee', 'Shipping', 'Loss', 'Profit', 'Date sold', 'Parts', 'Created']),
  ];
  builds.forEach((b) => {
    const r = h.buildProfit(b);
    const isSold = h.statusOf(b) === 'Sold';
    const list = Object.entries(b.parts || {})
      .filter(([, p]) => p && p.name)
      .sort(([a], [c]) => (h.cats.indexOf(a) + 1 || 99) - (h.cats.indexOf(c) + 1 || 99))
      .map(([c, p]) => `${c}: ${p.name}${num(p.price) ? ` ($${num(p.price)})` : ''}`)
      .join('; ');
    out.push(row([b.sku || '', b.name || '', h.statusOf(b), usd(r.cost), usd(r.sp), b.sell?.platform || '', usd(r.fee), usd(r.ship), usd(r.loss), isSold ? usd(r.profit) : '', isSold ? day(b.soldAt || b.id) : '', list, day(b.id)]));
  });

  out.push('', 'INVENTORY', row(['Name', 'Category', 'Status', 'Quantity', 'Paid each', 'Sold/listed each', 'Total paid', 'Added', 'Date sold', 'Notes']));
  inventory.forEach((p) => {
    out.push(row([p.name || '', p.category || '', p.status || 'In Stock', qty(p), usd(p.buy_price), num(p.sell_price) ? usd(p.sell_price) : '', usd(qty(p) * num(p.buy_price)), day(added(p)), p.status === 'Sold' ? day(p.sale?.at || p.soldAt) : '', p.notes || '']));
  });

  out.push('', 'PART SALES', row(['Date', 'Part', 'Quantity', 'Sold on', 'Sold for', 'Cost', 'Fee', 'Shipping', 'Profit']));
  parts.forEach(({ p, r, t }) => {
    out.push(row([day(t), p.name || '', p.sale?.qty || qty(p), p.sale?.platform || '', usd(r.sp), usd(r.cost), usd(r.fee), usd(r.ship), usd(r.profit)]));
  });

  out.push('', 'EXPENSES', row(['Date', 'Name', 'Category', 'Amount', 'Repeats', 'Ended', 'Build']));
  expenses.forEach((e) => {
    out.push(row([day(e.date), e.name || '', e.category || 'Other', usd(e.amount), e.recurring || 'none', day(e.ended), e.buildName || '']));
  });
  return out.join('\n') + '\n';
}

// Write body to the file with this name in the user's Drive, replacing it if the app made one
// before. With the drive.file permission the app only ever sees files it created itself.
export async function saveToDrive({ fetch, token, name, body, mimeType }) {
  const auth = { Authorization: `Bearer ${token}` };
  const check = async (res) => {
    if (!res.ok) throw new Error(`Google Drive error ${res.status}: ${res.text ? await res.text() : ''}`);
    return res.json();
  };
  const q = `name='${name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}' and trashed=false`;
  const found = await check(await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&spaces=drive&fields=files(id)&pageSize=1`, { headers: auth }));
  const id = found.files && found.files[0] && found.files[0].id;
  if (id) {
    await check(await fetch(`https://www.googleapis.com/upload/drive/v3/files/${id}?uploadType=media`, {
      method: 'PATCH', headers: { ...auth, 'Content-Type': mimeType }, body,
    }));
    return id;
  }
  const boundary = 'build-manager-' + Math.random().toString(36).slice(2);
  const multipart =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, mimeType })}\r\n` +
    `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n${body}\r\n--${boundary}--`;
  const made = await check(await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
    method: 'POST', headers: { ...auth, 'Content-Type': `multipart/related; boundary=${boundary}` }, body: multipart,
  }));
  return made.id;
}
