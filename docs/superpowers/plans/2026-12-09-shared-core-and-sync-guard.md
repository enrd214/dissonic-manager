# Shared Core and Sync Guard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move Build Manager's pure domain logic out of `App.js` into a tested, shareable `lib/` package, and stop the phone's Drive sync from overwriting a newer cloud file without asking.

**Architecture:** Code moves verbatim from `App.js` into focused modules under `lib/`, each covered by characterization tests written before the move. `App.js` imports them, so phone behaviour does not change. The sync decision becomes a pure function in `lib/sync.js` that compares the Drive file's server-set `modifiedTime` with the one last synced. The phone's debounced upload checks it first.

**Tech Stack:** Expo SDK 58 / React Native 0.88 (`App.js`), plain ES modules in `lib/`, `node --test` (Node 26), `react-native-cloud-storage` (Google Drive provider; `stat()` returns `mtimeMs` from Drive's `modifiedTime`).

**Spec:** `docs/superpowers/specs/2026-12-09-desktop-web-design.md` (sections 1 and 3, and Order of work step 1). The website itself is a separate plan, written once its repo exists.

## Global Constraints

- Commit and push only to `claude/session-fixes`. Never `main`.
- Never commit `assets/*.png` or `link-to-github.bat`.
- `lib/` stays pure JavaScript: no `react`, `react-native`, `expo-*` or browser-only imports. `node --test lib/` must run it.
- No phone behaviour change except the upload guard. That includes copy, numbers, sort order, CSV output and data shape.
- The data shape stays `{ inventory, builds, expenses, settings }`. The Drive file stays `build-manager-data.json`, shaped `{ savedAt, data }`.
- Keep every existing comment in moved code.

## Review Focus

1. **First launch after the update.** Sync metadata has no `remoteModifiedAt` yet. If nothing changed elsewhere, there must be no "Which data should we keep?" prompt. Pinned in Task 4 (`decideSync falls back to savedAt when remoteModifiedAt is unknown`).
2. **Two saves close together.** A second debounced push starting while the first is still uploading must not trip the guard on the app's own write, which would show a bogus conflict prompt. Pinned in Task 5 (pushes are serialised; manual check step).
3. **The cloud file was deleted from another device.** Uploading recreates it with no prompt and no crash. Pinned in Task 4 (`uploadAllowed is true when the file is gone`).
4. **Old saved data and old backups** (`items` / `parts` keys, `Available` status). They must load exactly as before. Pinned in Task 3 (`migrateState` tests).
5. **Choosing "Use this phone's data" in the conflict prompt.** It must upload even though the cloud file is newer; the user chose. Pinned in Task 5 (forced push).

---

### Task 1: Package `lib/` and move constants, theme and money logic

**Files:**
- Modify: `lib/package.json`
- Create: `lib/constants.js`, `lib/theme.js`, `lib/money.js`, `lib/index.js`
- Test: `lib/money.test.js`
- Modify: `App.js` (remove the moved definitions; import them)

**Interfaces:**
- Produces, `lib/constants.js`: `CATS, EXP_CATS, INVENTORY_STATUSES, BUILD_STATUSES, PLATFORMS, FREQ, STEP, PER_MONTH, CHECKLIST, STATUS_COLORS, BUILD_SORTS, INVENTORY_SORTS, EMPTY, DAY, platformFees(prefs)`.
- Produces, `lib/theme.js`: `LIGHT, DARK` (plain colour-token objects, unchanged).
- Produces, `lib/money.js`: `n(v) -> number`, `money(v) -> string`, `signed(v) -> string`, `buildTotal(b) -> number`, `statusOf(b) -> string`, `buildProfit(b) -> { cost, sp, fee, ship, loss, profit, margin }`, `generateSku(b, allBuilds, when) -> string`.
- Produces, `lib/index.js`: re-exports every public name from every `lib/*.js` module (excluding tests). Later tasks add their modules to it.

- [ ] **Step 1: Write the failing tests** in `lib/money.test.js`, importing from `./money.js`:
  - `buildProfit with % fee`: parts `{ CPU: { price: '100' }, GPU: { price: '200' } }`, sell `{ price: '500', fee: '12', feeType: '%', shipping: '20', loss: '5' }` gives `cost 300, fee 60, profit 115`, and `margin` 23.
  - `buildProfit with $ fee`: same, but `fee: '15', feeType: '$'` gives `fee 15, profit 160`.
  - `buildProfit with no sale price` gives `margin 0`.
  - `money(-3.5) === '-$3.50'`, `signed(2) === '+$2.00'`, `n('abc') === 0`.
  - `statusOf({ sold: true }) === 'Sold'`, `statusOf({}) === 'Planned'`.
  - `generateSku`: before moving it, run the current function in `App.js` on two sample builds and paste its output as the expected values.
  - `platformFees({ fee: '12', feeType: '%', platformFees: null })`: expected value captured from the current function the same way.
- [ ] **Step 2: Run** `node --test lib/`. Expected: FAIL, cannot find `./money.js`.
- [ ] **Step 3: Move the definitions** verbatim from `App.js` into the three modules, with `export` added. Move any helper they reference along with them. Set `lib/package.json` to `{ "name": "@build-manager/core", "version": "1.0.0", "type": "module", "main": "index.js", "exports": { ".": "./index.js", "./*": "./*.js" } }`. In `App.js`, delete the moved definitions and import them from `./lib`. `P`, `Icon`, `copyText` and styles stay in `App.js`.
- [ ] **Step 4: Run** `node --test lib/`. Expected: all tests pass, including the existing 21 inventory tests.
- [ ] **Step 5: Check the app still compiles:** `npx expo export --platform ios --output-dir <scratchpad>/export-ios`. Expected: bundle completes with no errors.
- [ ] **Step 6: Commit:** `git add lib App.js && git commit -m "refactor: move constants, theme and profit logic into lib"`

### Task 2: Move expenses, sorting, reports and importers

**Files:**
- Create: `lib/expenses.js`, `lib/sort.js`, `lib/reports.js`, `lib/importers.js`
- Test: `lib/expenses.test.js`, `lib/sort.test.js`, `lib/reports.test.js`, `lib/importers.test.js`
- Modify: `App.js`, `lib/index.js`

**Interfaces:**
- Consumes: Task 1 modules.
- Produces, `lib/expenses.js`: `noon(d)`, `fmtDate(t)`, `dateInput(d)`, `charges(e, from, to) -> number[]`, `expenseTotal(list, from, to) -> number`.
- Produces, `lib/sort.js`: `daysSince(t)`, `buildAge(b)`, `itemAge(p)`, `ageText(age, limit)`, `sortBuilds(rows, key)`, `sortInventory(rows, key)`.
- Produces, `lib/reports.js`: `RANGE_LABELS`, `TAX_EXPENSE_LINES`, `rangeFor(key) -> { from, to }`, `csvCell`, `csvRow`, `iso`, `taxExpenseLine(category)`, `buildCsv(data, range) -> string`.
- Produces, `lib/importers.js`: `OLD_CATS`, `oldCat`, `parseDesktopExport(sheets)`, `applyImport(data, parsed, mode)`, `categorizeTitle(title) -> category`, `parseEbayText(text, makeId) -> part[]`.

- [ ] **Step 1: Write the failing tests:**
  - `charges` for a monthly expense dated Jan 31 over Feb–Apr returns 3 dates. Weekly over 28 days returns 4. One-time outside the range returns `[]`.
  - `expenseTotal` of a $10 monthly expense over a quarter is 30.
  - `sortBuilds` and `sortInventory`: one test per sort key in `BUILD_SORTS` and `INVENTORY_SORTS`, each asserting the id order on a fixed 3-row sample.
  - `buildCsv`: take a fixed small dataset (2 sold builds, 1 sold part, 1 expense) and run the current function on it before the move. Snapshot its exact string output as the expected value.
  - `categorizeTitle('RTX 3070 Founders') === 'GPU'`, `('Ryzen 7 5800X') === 'CPU'`, `('Corsair DDR4 32GB') === 'RAM'`, `('Nike shirt')` is excluded by `parseEbayText`.
  - `parseEbayText('RTX 3070 Founders Edition, $250.00', () => 1)` returns `[{ id: 1, name: 'RTX 3070 Founders Edition', category: 'GPU', buy_price: '250.00', quantity: '1', status: 'In Stock', notes: 'Imported from eBay CSV' }]`.
  - `parseDesktopExport` and `applyImport`: one round-trip test on a minimal two-sheet input, with expected output captured from the current code.
- [ ] **Step 2: Run** `node --test lib/`. Expected: FAIL on the missing modules.
- [ ] **Step 3: Move verbatim:**
  - Move the definitions into the modules.
  - Extract `processEbayImport`'s per-line logic into `parseEbayText` and `categorizeTitle`. The exclude list and regexes stay unchanged.
  - Inject ids through `makeId`. `App.js` passes `() => Date.now() + Math.random()`.
  - `processEbayImport` keeps its UI part (state, alerts) and calls `parseEbayText`.
- [ ] **Step 4: Run** `node --test lib/`. Expected: all pass.
- [ ] **Step 5: Compile check**, as in Task 1 Step 5.
- [ ] **Step 6: Commit:** `refactor: move expenses, sorting, reports and importers into lib`

### Task 3: Move state loading and defaults

**Files:**
- Create: `lib/state.js`
- Test: `lib/state.test.js`
- Modify: `App.js` (the load effect and `takeCloud`), `lib/index.js`

**Interfaces:**
- Produces: `migrateState(parsed) -> state` (the body of today's load effect after `JSON.parse`: merges `inventory` / `parts` / `items`, maps `Available` to `In Stock`, sets `quantity: 1` on migrated items, then spreads over `EMPTY`), `withDefaults(d) -> state` (`{ ...EMPTY, ...d, settings: { ...EMPTY.settings, ...(d.settings || {}) } }`), `hasAnyData(d) -> boolean`.

- [ ] **Step 1: Write the failing tests:**
  - `migrateState` with an old `{ items: [{ id: 1, status: 'Available' }], parts: [{ id: 2 }] }` gives inventory ids `[2, 1]`, item 1 with `status 'In Stock'` and `quantity 1`, plus `EMPTY.settings`.
  - Same input with item id 2 duplicated: no duplicate added.
  - Unknown top-level field `foo: 1` survives `migrateState` and `withDefaults`. This is the spec's data-compatibility rule.
  - `withDefaults({ settings: { fee: '10' } }).settings` has `fee '10'` and `theme 'system'`.
  - `hasAnyData(EMPTY) === false`.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** by moving the code. The load effect becomes `setData(migrateState(JSON.parse(s)))`. `takeCloud` uses `withDefaults(remote.data)`.
- [ ] **Step 4: Run.** Expected: pass.
- [ ] **Step 5: Commit:** `refactor: move state migration and defaults into lib`

### Task 4: Sync rules with the upload guard

**Files:**
- Create: `lib/sync.js`
- Test: `lib/sync.test.js`
- Modify: `lib/index.js`

**Interfaces:**
- Produces: `decideSync({ localHasData, meta, remote, accountId }) -> 'push' | 'take' | 'ask' | 'none'`.
  - `meta` is `{ userId, syncedAt, localChangedAt, remoteModifiedAt }`.
  - `remote` is `null`, or `{ savedAt, modifiedAt, data }`. `modifiedAt` is Drive's `modifiedTime` in ms.
- Produces: `uploadAllowed(meta, remoteModifiedAt) -> boolean`. `remoteModifiedAt` is `null` when the file doesn't exist.

Rules, which keep today's `reconcile` logic and change only how "cloud newer" is detected:

```
if (!remote) return 'push'
if (!localHasData) return 'take'
sameAccount = meta.userId === accountId
cloudNewer  = !sameAccount || (meta.remoteModifiedAt != null
                ? remote.modifiedAt !== meta.remoteModifiedAt
                : remote.savedAt > (meta.syncedAt || 0))
localDirty  = !sameAccount || (meta.localChangedAt || 0) > (meta.syncedAt || 0)
cloudNewer && localDirty -> 'ask'; cloudNewer -> 'take'; localDirty -> 'push'; else 'none'

uploadAllowed: remoteModifiedAt == null || remoteModifiedAt === meta.remoteModifiedAt
```

- [ ] **Step 1: Write the failing tests**, one per rule:
  - `no remote file -> push`
  - `empty phone -> take`
  - `different account -> ask`
  - `same modifiedAt, local edits -> push`
  - `different modifiedAt, no local edits -> take`
  - `different modifiedAt and local edits -> ask`
  - `decideSync falls back to savedAt when remoteModifiedAt is unknown`: meta `{ userId: 'google:1', syncedAt: 100, localChangedAt: 100 }`, remote `savedAt 100` gives `'none'`
  - `uploadAllowed is true when the file is gone`
  - `uploadAllowed is false when modifiedAt moved`
  - `uploadAllowed is false when remoteModifiedAt was never recorded but a file exists`
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement** in `lib/sync.js` per the rules above.
- [ ] **Step 4: Run.** Expected: pass.
- [ ] **Step 5: Commit:** `feat: sync rules that compare Drive modifiedTime`

### Task 5: Wire the guard into the phone's sync

**Files:**
- Modify: `App.js` (`cloudPull`, `cloudPush`, `pushNow`, `save`, `reconcile`)

**Interfaces:**
- Consumes: `decideSync`, `uploadAllowed` (Task 4), `withDefaults`, `hasAnyData` (Task 3).
- Changes:
  - `cloudPull()` adds `modifiedAt: (await store.stat(CLOUD_FILE)).mtimeMs`.
  - `cloudPush(d)` returns `{ savedAt, modifiedAt }`, reading `stat` after `writeFile`.
  - New `cloudModifiedAt() -> number | null`.
  - `pushNow(c, { force })` stores `remoteModifiedAt` in sync meta alongside `syncedAt`.

- [ ] **Step 1: Change `pushNow(c, { force = false } = {})`:**
  - Pushes run one at a time. A `pushing` ref holds the in-flight push. A push requested while one runs waits for it, then runs once more.
  - Unless `force`, call `cloudModifiedAt()` first. If `!uploadAllowed(meta, it)`, call `reconcile(c)` instead of uploading.
  - After a successful write, `setMeta({ syncedAt, remoteModifiedAt })`.
- [ ] **Step 2: Rewrite `reconcile`'s decision on `decideSync`:**
  - Pass `{ localHasData: hasAnyData(local), meta, remote, accountId: c.id }`.
  - Map the result: `'push'` calls `pushNow(c, { force: true })`, `'take'` calls `takeCloud`, `'ask'` shows today's alert unchanged, `'none'` sets status `synced`.
  - The alert's "Use this phone's data" calls `pushNow(c, { force: true })`.
  - `takeCloud` also records `remoteModifiedAt: remote.modifiedAt`.
- [ ] **Step 3: Run** `node --test lib/` and the babel parse check (`NODE_PATH="$PWD/node_modules" node -e "require('@babel/parser').parse(require('fs').readFileSync('App.js','utf8'),{sourceType:'module',plugins:['jsx']})"`). Expected: tests pass, parse OK.
- [ ] **Step 4: Compile check**, as in Task 1 Step 5.
- [ ] **Step 5: Smoke-test in the web preview** (web deps installed with `--no-save`). Overview, Builds, Inventory, Money, the profit breakdown and Settings render with the same numbers as before on the same data. The console shows no new errors.
- [ ] **Step 6: Commit:** `feat: don't upload over a newer Drive file without asking`

### Task 6: Phone check, push and tag

- [ ] **Step 1: Push** `claude/session-fixes`.
- [ ] **Step 2: Ask the owner to run** `npm run build:ios:dev` and test on the phone:
  - (a) Data and numbers look unchanged.
  - (b) Edit, wait 3 s, then reopen the app. There's no prompt.
  - (c) Make two quick edits in a row. There's no prompt. This is the manual check for Review Focus 2.
  - (d) Settings > Sync now works.
- [ ] **Step 3: Tag the core** as `core-v1` on the tested commit, after the owner confirms. Ask before pushing the tag: it is a new ref on GitHub outside `claude/session-fixes`.
