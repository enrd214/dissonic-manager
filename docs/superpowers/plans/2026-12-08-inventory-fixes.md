# Inventory Fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Faster part entry, correct quantity handling when linking parts, parts sold on their own counted as profit, and category-aware stock picking.

**Architecture:** Pure inventory logic moves to a new `lib/inventory.js` (no React Native imports) so it can be unit tested with `node --test`. `App.js` imports it and wires the UI: part editor, build editor stock picker, a new Sell sheet, a Put-in-build picker, and the four profit consumers (Home, Money tab, profit breakdown, tax CSV).

**Tech Stack:** Expo SDK 58, React Native 0.88, single-file `App.js`, Node 26 built-in test runner.

**Spec:** `docs/superpowers/specs/2026-12-08-inventory-fixes-design.md`

## Global Constraints

- Existing data keeps working with no migration. Parts without sale fields behave as today.
- Old "Sold" parts that only have `sell_price` (and are not linked to a build) count as a sale at that price with no fees, dated by `soldAt` if present, else `id`.
- `buy_price` is per unit. The editor label becomes "Paid each".
- Inventory `quantity` is stored as a string (existing convention); `n()`-style parsing treats blank as 1.
- Reuse shared components (`Field`, `Select`, `Row`, `Group`, `Segmented`, `Button`, `FormScroll`, `SheetHeader`).

## Review Focus

- Linking a quantity-1 part must not create a new record (patch in place).
- Unlinking a split unit whose stock sibling was since deleted or renamed: unit returns to stock as its own record.
- Selling the full quantity: record becomes Sold in place, no zero-quantity leftover.
- A build-linked part whose build is Sold must not also count as a part sale (no double counting).
- Part category not in `CATS` (free text like "Laptop"): Put in build uses the `Etc.` slot.

---

### Task 1: Pure inventory helpers

**Files:**
- Create: `lib/inventory.js`
- Test: `lib/inventory.test.js`

**Interfaces:**
- Produces (all named ES exports; records are plain inventory objects `{ id, name, category, quantity, buy_price, status, sell_price, notes, sale? }`):
  - `qtyOf(p) -> number` — parsed `quantity`, blank or <1 means 1.
  - `splitUnits(inventory, id, qty, patch, newId) -> { inventory, id }` — if record qty <= `qty`, apply `patch` in place and return its id; else decrement source by `qty` and append `{ ...source, ...patch, id: newId, quantity: String(qty) }`.
  - `returnToStock(inventory, id) -> inventory` — if another `In Stock` record has the same trimmed lowercase name, same category and same `buy_price`, add this record's qty to it and drop this one; else set this record `status: 'In Stock'`.
  - `partProfit(p) -> { sp, cost, fee, ship, loss, profit, margin }` — from `p.sale = { qty, platform, price, fee, feeType, shipping, at }`; `price` is the total for the units sold; `cost = buy_price * sale.qty`; fee `%` is of `price`. Legacy (no `sale`): `sp = sell_price`, `cost = buy_price * qtyOf(p)`, fee/ship 0.
  - `partSales(inventory, linkedIds: Set) -> [{ p, r, t }]` — Sold parts not in `linkedIds`, with `sale` or a positive `sell_price`; `t = sale.at || soldAt || id`.
  - `stockOptionsFor(parts, cat, currentId) -> { matching, other }` — In Stock parts (or `currentId`), split by `category === cat`.
  - `nameSuggestions(query, inventory, builds, limit = 5) -> [{ name, category, price }]` — query < 2 chars returns `[]`; case-insensitive substring match on names from inventory (category, buy_price) and build part slots (slot key, price); dedupe by lowercase name keeping the newest (highest `id`); exclude an exact match of the query.
  - `slotFor(category, cats) -> string` — `category` if in `cats`, else `'Etc.'`.

- [ ] **Step 1: Write failing tests** in `lib/inventory.test.js` using `node:test` and `node:assert/strict`:
  - `splitUnits` on qty "3", taking 1 with `{ status: 'In Build' }`, newId 99 → source quantity "2" In Stock; new record id 99 quantity "1" In Build; returned id 99.
  - `splitUnits` on qty "1" → same id returned, status patched, list length unchanged.
  - `splitUnits` taking 3 of "3" → in place, no new record.
  - `returnToStock` with matching sibling (qty "2") → sibling quantity "3", unit removed.
  - `returnToStock` with no sibling → unit status `In Stock`.
  - `partProfit` with `buy_price "40"`, sale `{ qty: 2, price: "120", fee: "10", feeType: "%", shipping: "8" }` → `{ sp: 120, cost: 80, fee: 12, ship: 8, profit: 20 }`.
  - `partProfit` legacy `{ status: 'Sold', sell_price: "50", buy_price: "30", quantity: "1" }` → profit 20, fee 0.
  - `partSales` skips a Sold part whose id is in `linkedIds`, and skips Sold with no price and no sale.
  - `stockOptionsFor` puts a GPU in `matching` for cat GPU and a RAM in `other`; excludes In Build unless it is `currentId`.
  - `nameSuggestions('rtx', ...)` returns one entry for "RTX 3070" seen in both inventory and a build, with the newer price; `nameSuggestions('r', ...)` returns `[]`.
  - `slotFor('Laptop', ['GPU','Etc.'])` → `'Etc.'`.

- [ ] **Step 2: Run** `node --test lib/` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** the exports above in `lib/inventory.js`. Own `num(v)` helper (`parseFloat` of string with `$`/`,` stripped, NaN → 0); no imports.
- [ ] **Step 4: Run** `node --test lib/` — Expected: all pass.
- [ ] **Step 5: Commit** `feat: pure inventory helpers for splitting, sales and suggestions`.

### Task 2: Quantity-aware linking (fix 4)

**Files:** Modify `App.js` (`saveBuild` ~line 620, `removeBuild` ~line 666, part `Editor` Paid label ~line 2931).

**Interfaces:** Consumes `splitUnits`, `returnToStock` from Task 1.

- [ ] **Step 1:** In `saveBuild`, for each slot whose `partId` was not linked in the old build, call `splitUnits(inv, partId, 1, { status: targetStatus }, Date.now() + i)` and rewrite that slot's `partId` to the returned id before saving the build. Already-linked ids keep the current status update. Unassigned ids go through `returnToStock` instead of the plain `In Stock` map.
- [ ] **Step 2:** `removeBuild` runs `returnToStock` for each assigned id.
- [ ] **Step 3:** Editor label "Paid" → "Paid each".
- [ ] **Step 4: Verify** in the web preview: add part "Test RAM" qty 3 at $40; link to a new build's RAM slot; save → inventory shows "Test RAM" qty 2 In Stock and qty 1 In Build. Unlink and save → one record, qty 3.
- [ ] **Step 5: Commit** `fix: link one unit of a multi-quantity part to a build`.

### Task 3: Category-aware stock picking and Put in build (fix 6)

**Files:** Modify `App.js` (BuildEditor stock picker ~line 1756, part `Editor`, App part handlers).

**Interfaces:** Consumes `stockOptionsFor`, `slotFor`. Produces App handler `putInBuild(part, buildId)`; Editor props `builds`, `onPutInBuild(part, buildId)`.

- [ ] **Step 1:** Picker options: "None, type it in", then `matching` as `` `${p.name} ($${p.buy_price || 0})` ``, then `other` as `` `${p.category || 'Other'} · ${p.name} ($${p.buy_price || 0})` ``. Show the "Pick from stock" button when either list is non-empty.
- [ ] **Step 2:** In `Editor`, for a saved part with status `In Stock`, add Row "Put in build…" (tone link) opening a sheet that lists unsold builds (status not Sold) by name and status; empty state text "No unsold builds. Start one from the Builds tab."
- [ ] **Step 3:** `putInBuild`: slot = `slotFor(part.category, CATS)`; if that slot already has a name, `Alert.alert('Replace part?', `${build.name}'s ${slot} slot has "${old}". Replace it with "${part.name}"?`)` with Cancel/Replace; then `saveBuild` with the slot set to `{ name, price: buy_price, partId: part.id }` (Task 2 handles splitting and returning the replaced part).
- [ ] **Step 4: Verify** in preview: GPU slot picker lists GPUs first and RAM with "RAM ·" prefix; Put in build places a CPU in the CPU slot and asks before replacing.
- [ ] **Step 5: Commit** `feat: category-first stock picker and put a part in a build`.

### Task 4: Faster manual entry (fix 2)

**Files:** Modify `App.js` (part `Editor`, App `upsertInventoryItem` and `edit` state).

**Interfaces:** Consumes `nameSuggestions`. Editor gets props `suggestFrom = { inventory, builds }`, `onSaveAndNext(rec)`.

- [ ] **Step 1:** Under the Name input, while focused and `nameSuggestions(rec.name, ...)` is non-empty, show up to 5 tappable rows: name, with category and last price as detail. Tap sets `name`, `category` (if blank or if suggestion has one) and `buy_price`.
- [ ] **Step 2:** For new parts only, a secondary `Button` "Save & add another" below Notes. App saves via the same path as `upsertInventoryItem`, then reopens the editor with `{ category, status, quantity: '1' }` carried over and the name field focused (`autoFocus` on name when `edit.next`).
- [ ] **Step 3: Verify** in preview: type "Te" after adding "Test RAM" → suggestion appears; tap fills category and price; Save & add another reopens a blank form with RAM still selected.
- [ ] **Step 4: Commit** `feat: save and add another, and name suggestions for parts`.

### Task 5: Sell parts on their own (fix 5)

**Files:** Modify `App.js` (part `Editor`, new `SellPart` sheet component, App handlers, `Home` ~2736, `Financials` ~2620, `ProfitBreakdown` ~1830, `buildCsv` ~2376, App props passing `inventory`).

**Interfaces:** Consumes `splitUnits`, `partProfit`, `partSales`, `qtyOf`. Produces App handler `sellPart(part, sale)` where `sale = { qty, platform, price, fee, feeType, shipping, at }`; a `linkedIds` Set built from all builds' slot `partId`s.

- [ ] **Step 1:** `SellPart` sheet (from Editor Row "Sell…" on saved In Stock or Listed parts): Quantity (only if `qtyOf > 1`, default 1, max qty), Platform `Select` (default `defaultPlatform`), "Sold for (total)" price, Fee + `$`/`%` `Select` prefilled from `fees[platform]` and refilled when platform changes, Shipping, Date (`dateInput` text, default today). Save disabled until price > 0. Shows live "Profit" using `partProfit`.
- [ ] **Step 2:** `sellPart`: `splitUnits(inv, part.id, sale.qty, { status: 'Sold', sell_price: sale.price, soldAt: sale.at, sale }, Date.now())`, save, close editor.
- [ ] **Step 3:** Home month hero: add `partSales` in the month to revenue, profit and the Sold count.
- [ ] **Step 4:** Financials: add part sales to `rev`, `cost`, `fees`, `ship`, `profit`; recent-sold list shows parts with their name and platform.
- [ ] **Step 5:** ProfitBreakdown: new prop `parts`; sums include part sales in range; new Section "Parts sold" listing each (name, date, platform, profit). "By platform" includes part sales.
- [ ] **Step 6:** `buildCsv`: part sales in range append rows to the sales table with SKU blank, Build column = part name, and add to `sales` totals.
- [ ] **Step 7: Verify** in preview: sell 1 of 2 "Test RAM" for $60 on eBay → one Sold record qty 1, one In Stock qty 1; Overview revenue +$60 and profit shown; Money tab and breakdown "Parts sold" list it; a Sold build's linked parts are not listed there.
- [ ] **Step 8: Commit** `feat: sell parts on their own and count them as profit`.

### Task 6: Final check and push

- [ ] **Step 1:** `node --test lib/` passes; `App.js` parses (babel parse check).
- [ ] **Step 2:** Light and dark mode pass through Inventory, part editor, Sell sheet, build editor in the web preview with no new console errors (the web-only SecureStore error is pre-existing).
- [ ] **Step 3:** Push `claude/session-fixes` only.
