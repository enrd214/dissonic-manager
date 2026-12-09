# Build Manager for desktop browsers: design

Date: 2026-12-09
Status: draft, awaiting approval

## Intent

The owner runs a PC-flipping business from the Build Manager iPhone app. They want to use the same app from a desktop computer when they are not on their phone. The website is a second front end on the same data, not a separate product: anything done on the desktop shows up on the phone and the other way round.

The owner's words: a "fresh web app, but everything should work the same and look the same (obviously not spot on bc from vertical phone screen to big landscape desktop)."

## Goals

- Every feature the phone app has works on the website, with the same rules and the same numbers (see Feature parity).
- Same data as the phone, through the Google Drive sync the phone already uses.
- Looks like the same app: same palettes (light and dark), same status colours, same type treatment, same names for screens and actions. The layout is rearranged for a wide landscape screen.
- Feels like a desktop tool: the mouse, keyboard and wide screen are used well.
- No server. The site is static files; the browser talks to Google directly.

## Non-goals

- Replacing the phone app, or a mobile-web layout. Phone users keep the native app. The site should not break on a narrow window, but it is not designed for one.
- New features. Anything not in the phone app today is out of scope for the first version.
- Multi-user or team accounts.

## Anti-goals (failure even if it works)

- **The two apps disagree about the data.** Different profit, fee, quantity, SKU or recurring-expense results on web and phone, or a web save that the phone reads wrong or that drops fields the phone wrote. This is the main risk the design is built around.
- **The website destroys phone data.** A sync bug that overwrites newer phone changes without asking.
- It looks like a generic admin template instead of Build Manager.

## Constraints

- The phone repo (`enrd214/dissonic-manager`, this repo) stays the home of the iOS app. Work for it goes only to the `claude/session-fixes` branch, never `main`.
- The website lives in a **new, separate repo**.
- Sync is Google Drive's hidden app-data folder only. The phone writes one file, `build-manager-data.json`, shaped `{ savedAt, data }`, where `data` is the whole app state `{ inventory, builds, expenses, settings }`. The scope is `https://www.googleapis.com/auth/drive.appdata`.
- The app-data folder belongs to the Google Cloud project, so a **web OAuth client in the same Cloud project** sees the same file the phone's iOS client writes. The owner already has that project; they add a web client with the site's address as an authorised JavaScript origin. The Cloud app stays in Testing mode with listed test users, as it is today.
- iCloud is out (removed from the phone because it needs a paid Apple account).

## Approaches considered

1. **Port the Expo app to web with react-native-web.** Fastest to a first version, since it already renders on web. Rejected: it stays a phone app in a browser, carries iOS workarounds, and the copy drifts from the phone repo.
2. **Fresh web app built for desktop, sharing one core of domain logic with the phone app.** Chosen by the owner. More work up front (every screen is rebuilt), but gives a real desktop UI, and the shared core removes the data-drift risk.
3. **Expo web target in the same repo with a responsive layout.** Ruled out: the owner wants a separate repo.

## Design

### 1. Shared core (in this repo first)

Today the domain logic is spread through `App.js`, except inventory logic, which is already in the tested, pure `lib/inventory.js`. Before the website is built, move the rest of the pure logic into `lib/` in this repo, with `node --test` tests, and have `App.js` import it. No behaviour change on the phone.

What moves (names as in `App.js` today):

- Constants: `CATS`, `EXP_CATS`, `INVENTORY_STATUSES`, `BUILD_STATUSES`, `PLATFORMS`, `FREQ`, `STEP`, `PER_MONTH`, `CHECKLIST`, `STATUS_COLORS`, `BUILD_SORTS`, `INVENTORY_SORTS`, `EMPTY`, `TAX_EXPENSE_LINES`, `RANGE_LABELS`.
- Money and builds: `n`, `money`, `signed`, `buildTotal`, `buildProfit`, `statusOf`, `generateSku`, `platformFees`.
- Expenses: `charges`, `expenseTotal`.
- Sorting and age: `sortBuilds`, `sortInventory`, `daysSince`, `buildAge`, `itemAge`.
- Reports and import: `rangeFor`, `buildCsv` (and its CSV helpers), `taxExpenseLine`, `parseDesktopExport` and helpers, `applyImport`, the eBay paste parser and keyword categoriser.
- State: the legacy-shape migration done on load, the merge with `EMPTY` and settings defaults done when cloud data is taken, and the sync rules (see Sync). The core owns the sync metadata shape (`userId`, `syncedAt`, `localChangedAt`, plus `remoteModifiedAt`, the Drive `modifiedTime` from section 3) and the "cloud newer / local dirty / different account" rules, and returns use-local / use-remote / ask. Each app stores its own metadata (AsyncStorage on the phone, `localStorage` on the web) and does its own I/O.
- The light and dark palettes (`LIGHT`, `DARK`) as plain colour tokens.

The core must stay pure JavaScript with no React Native or browser imports, so both apps can run it and Node can test it.

**How the website gets the core:** the website installs it as a git dependency of this repo (a `lib/` package with its own `package.json` and `exports`), pinned to a git tag such as `core-v1` (not a branch, which can be rebased or deleted). The repo is public, so the static host's build needs no credentials. Updating the core on the website is a deliberate version bump. The builder may choose a different mechanism (a git submodule, or a copy checked by a test that compares it with this repo) if the git dependency proves awkward, as long as there is one source of truth.

**Data compatibility rule:** the website must keep every field it does not understand when it saves (read the whole state, change only what the user edited, write the whole state back). Any change to the data shape goes into the core first and ships to the phone before or with the website.

### 2. Website stack

- React + Vite, plain JavaScript (matching the phone code), static build.
- No component library or CSS framework that would impose its own look. Styling comes from the shared palette tokens, so it reads as Build Manager.
- Data lives in memory, with a copy in `localStorage` (or IndexedDB if it outgrows it) so the site opens instantly and works offline until it can sync.
- Hosting: any static host. Builder's pick; the owner confirms the address, because it must be registered in the Google web client.

### 3. Sign-in and sync

- Google Identity Services in the browser (token model) asks for the `drive.appdata` scope. Calls go straight to the Drive REST API: find `build-manager-data.json` in `appDataFolder`, download it, and upload it with `PATCH` (or create it if missing).
- Same behaviour as the phone: on sign-in, on page load and when the tab regains focus, compare and reconcile with the shared core's decision function. If both sides changed, ask which copy to keep, with the same wording as the phone. Upload about 2.5 seconds after each change. Show the same sync status (synced, syncing, error, signed out).
- **Never overwrite a newer remote file without asking.** Today the phone uploads without re-checking the cloud file, which is safe with one device but not with two (an open web tab could wipe phone edits made since its last pull, and the other way round). So before every upload, each app reads the Drive file's `modifiedTime` (set by Google's servers; the phone's sync library exposes it through `stat()`) and compares it with the one it last synced. If the file moved, the app pulls and runs reconcile instead of uploading, which asks if both sides changed. The version comes from Drive, not from device clocks. This guard goes into the shared core and **ships to the phone first**, in step 1, before the website can write anything. (Designer's call, from the anti-goal above.)
- **Account identity:** the phone's "same account" test uses `'google:' + <Google user id>`. The web asks for `openid email` along with `drive.appdata` and uses the ID token's `sub` (the same Google user id) and email, so both apps produce the same `userId`. These are non-sensitive scopes; the owner adds them on the consent screen's Data Access page. (Designer's call.)
- Access tokens last about an hour and the browser token model has no refresh token. Renew silently where Google allows; when it can't, show "Sign in again" instead of losing changes, and keep edits in the local copy until they upload. Expect "Sign in again" to be common; that is accepted, because the alternative needs a server.
- Google Cloud setup for the owner: add a Web OAuth client in the existing project, with the site's address (and `http://localhost:5173` for development) as authorised JavaScript origins. The app stays in Testing mode with listed test users, as today.
- The site works signed out, with only the local copy, exactly like the phone without sync.

### 4. Layout

Same screens and names as the phone, arranged for a wide screen:

```
┌────────────┬───────────────────────────────┬────────────────────┐
│ Overview   │  Builds            [search][⇅]│  Ryzen 5800X build │
│ Builds     │  Planned · In progress · ...  │  Parts | Sale | ...│
│ Inventory  │  ───────────────────────────  │                    │
│ Money      │  SKU   Name   Status  Profit  │  (editor panel)    │
│            │  ...                          │                    │
│ Settings   │                               │        Cancel Save │
└────────────┴───────────────────────────────┴────────────────────┘
```

- **Sidebar** replaces the bottom tab bar: Overview, Builds, Inventory, Money, and Settings at the bottom. Sync status sits in the sidebar.
- **Lists become tables** with sortable columns, using the same sorts, filters and search as the phone. Status filter chips stay.
- **Editors open in a panel beside the list** instead of a full-screen sheet, with the same Cancel / title / Save header and the same tabs (a build's Parts, Sale and Details). Smaller sheets (Sell a part, Max offer, Put in build, conflict prompt) become centred dialogs.
- **Overview** keeps the same blocks (To do list, month summary, pipeline) in a grid.
- **Money** and the profit breakdown can show more at once (chart and tables side by side).
- **Menus:** long-press menus become right-click menus plus a "⋯" button. Dropdowns use the same options.
- **Keyboard:** `N` new item on the current list, `/` search, `Esc` closes a panel or dialog, `Ctrl+S` saves an open editor. Builder may add others.

### 5. Feature parity

| Phone feature | On the website |
|---|---|
| Builds, inventory, expenses: add, edit, delete, duplicate | Same |
| Part linking, quantity splits, Sell, Put in build, name suggestions, Save & add another | Same, using `lib/inventory.js` |
| Profit, platforms and fees, Max offer, profit breakdown | Same, using the shared core |
| Copy buttons (SKU, serial, tracking) | Same, with the browser clipboard |
| Tax CSV | Downloads a `.csv` file |
| Save backup file / Restore from file | Download a `.json` file / pick one |
| Paste backup text, eBay paste import | Same |
| Desktop spreadsheet import (`xlsx`) | Same, with the file picker; the `xlsx` library is loaded only when this import is used |
| Daily automatic backup on this device | Same idea: daily snapshot, keep 7, stored in the browser |
| Theme (system/light/dark) | Same, following the OS setting for "system" |
| Stale warnings, backup reminder | Same, shown in Overview's To do list |
| Jawa API key and connection test | Same; stored in browser storage, with a note that it lives on this computer |
| Build photos | **Not shown.** Photos stay on the phone and are not synced; the Details tab says so. Photo filenames already in the data are kept as they are, and Duplicate does not copy photos, same as the phone |
| Reminder notifications | Not on the web; the To do list covers them |
| Haptics | Not applicable |
| Account: Continue with Google, Sync now, Sign out, delete cloud copy | Same |

### 6. Testing

- The shared core has unit tests (`node --test`) in this repo; the phone and the website both run them.
- A round-trip test: load a real exported phone backup in the website, save it, and check that the saved state equals the input except for the edited fields.
- The website's sync is tested against a real Drive file with a test account, including the "both changed" prompt and the upload guard (edit on the phone while a web tab is open, then edit on the web).
- The phone app is re-checked after the core extraction (the existing web preview plus a phone build).

## Order of work

1. Extract the shared core in this repo, with tests, and add the upload guard to the phone's sync. Otherwise phone behaviour is unchanged. Push to `claude/session-fixes`, tag the core, and get a phone build tested before the website writes to Drive.
2. Create the website repo and scaffold the app on the shared core.
3. Sign-in and sync, tested against the phone's real data before any editing screens exist.
4. Screens: Builds, Inventory, Money, Overview, Settings, then import, export and backup.

## Left to the builder

- Exact table columns, panel widths and breakpoints.
- Static host, and the website repo's name (the owner creates or approves the repo).
- The core-sharing mechanism, within the rule above.
- Font loading, as long as it matches the phone's type look.
