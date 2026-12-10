// Manager
import React, { useEffect, useRef, useState } from 'react';
import {
  SafeAreaView,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  Modal,
  ScrollView,
  StyleSheet,
  StatusBar,
  Alert,
  Animated,
  Dimensions,
  Easing,
  Image,
  Pressable,
  Switch,
  Share,
  Linking,
  Platform,
  AppState,
  Keyboard,
  useColorScheme,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Haptics from 'expo-haptics';
import Svg, { Path } from 'react-native-svg';
import * as Clipboard from 'expo-clipboard';
import { snapshotCsv, saveToDrive, EXPORT_NAME } from './lib/export';
import { linkBuildParts, returnToStock, stockOptionsFor, slotFor, nameSuggestions, partProfit, partSales, linkedPartIds, qtyOf, addedAt, stampStatus, sellUnits } from './lib/inventory';

// Optional packages: if one isn't installed in Snack yet, the app still opens and that feature tells you what to add.
let SecureStore = null;
try { SecureStore = require('expo-secure-store'); } catch (e) {}
let DateTimePicker = null;
try { DateTimePicker = require('@react-native-community/datetimepicker').default; } catch (e) {}
let Notifications = null;
try { Notifications = require('expo-notifications'); } catch (e) {}
let ImagePicker = null;
try { ImagePicker = require('expo-image-picker'); } catch (e) {}
let FS = null;
try { FS = require('expo-file-system'); } catch (e) {}
let DocPicker = null;
try { DocPicker = require('expo-document-picker'); } catch (e) {}
let XLSX = null;
try { XLSX = require('xlsx'); } catch (e) {}
let Constants = null;
try { Constants = require('expo-constants').default; } catch (e) {}
let ContextMenu = null;
const runningInExpoGo = Constants?.executionEnvironment === 'storeClient' || Constants?.appOwnership === 'expo';
if (!runningInExpoGo) {
  try { ContextMenu = require('react-native-context-menu-view').default; } catch (e) {}
}
let NativeContextMenu = null;
if (!runningInExpoGo && Platform.OS === 'ios') {
  try { NativeContextMenu = require('./modules/native-context-menu/src/NativeContextMenu').default; } catch (e) {}
}
let CloudLib = null;
try { CloudLib = require('react-native-cloud-storage'); } catch (e) {}
let GoogleSignin = null;
try { GoogleSignin = require('@react-native-google-signin/google-signin').GoogleSignin; } catch (e) {}

// ---- Sync through the user's own Google Drive ----
// There is no server. The app keeps one hidden file in the private app folder of the user's
// Google Drive. Sync turns on once googleIosClientId is set under "extra" in app.json.
// Setup steps: docs/sync-setup.md
const CLOUD = Constants?.expoConfig?.extra || {};
const SYNC_KEY = 'manager-sync';
const CLOUD_FILE = '/build-manager-data.json';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
// Asked for only when the user exports: lets the app see the files it creates in their Drive, nothing else
const EXPORT_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const GOOGLE_OK = !!GoogleSignin && !!CloudLib && !!CLOUD.googleIosClientId && !runningInExpoGo;
if (GOOGLE_OK) {
  try { GoogleSignin.configure({ iosClientId: CLOUD.googleIosClientId, scopes: [DRIVE_SCOPE] }); } catch (e) {}
}
let driveStore = null;
function cloudStore() {
  if (!driveStore) {
    const { CloudStorage, CloudStorageProvider, CloudStorageScope } = CloudLib;
    driveStore = new CloudStorage(CloudStorageProvider.GoogleDrive, {
      scope: CloudStorageScope.AppData,
      accessToken: async () => (await GoogleSignin.getTokens()).accessToken,
    });
  }
  return driveStore;
}
async function cloudPull() {
  const store = cloudStore();
  if (!(await store.exists(CLOUD_FILE))) return null;
  const saved = JSON.parse(await store.readFile(CLOUD_FILE));
  return { data: saved.data || {}, savedAt: saved.savedAt || 0 };
}
async function cloudPush(d) {
  const savedAt = Date.now();
  await cloudStore().writeFile(CLOUD_FILE, JSON.stringify({ savedAt, data: d }));
  return savedAt;
}
// Write a readable copy of everything to one visible file in the user's Drive, replacing the last one
async function exportToDrive(d) {
  const user = GoogleSignin.getCurrentUser();
  if (!(user?.scopes || []).includes(EXPORT_SCOPE)) {
    const r = await GoogleSignin.addScopes({ scopes: [EXPORT_SCOPE] });
    if (!r || !(r.data?.scopes || []).includes(EXPORT_SCOPE)) return false;
  }
  const body = snapshotCsv(d, { cats: CATS, statusOf, buildProfit, charges, partSales: (inv, builds) => partSales(inv, linkedPartIds(builds)) });
  const { accessToken } = await GoogleSignin.getTokens();
  await saveToDrive({ fetch, token: accessToken, name: EXPORT_NAME, body, mimeType: 'text/csv' });
  return true;
}
async function cloudDelete() {
  const store = cloudStore();
  if (await store.exists(CLOUD_FILE)) await store.unlink(CLOUD_FILE);
}
const hasAnyData = (d) => (d.builds || []).length + (d.inventory || []).length + (d.expenses || []).length > 0;

const keyStore = {
  get: () =>
    SecureStore
      ? SecureStore.getItemAsync('jawa-key')
      : AsyncStorage.getItem('jawa-key'),
  set: (v) =>
    SecureStore
      ? SecureStore.setItemAsync('jawa-key', v)
      : AsyncStorage.setItem('jawa-key', v),
};

const KEY = 'manager-v1';
// Where earlier versions saved data. Read once to carry it over, and left in place as a safety copy.
const LEGACY_KEY = 'panda-v1';
let hapticsOn = true;
const tick = () => hapticsOn && Haptics.selectionAsync();
const bump = () =>
  hapticsOn && Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

const INVENTORY_STATUSES = ['In Stock', 'In Build', 'Listed', 'Sold'];
const CATS = [
  'CPU',
  'Cooler',
  'MOBO',
  'RAM',
  'Storage',
  'GPU',
  'PSU',
  'Case',
  'Etc.',
];

// ---- Expenses & subscriptions ----
const EXP_CATS = [
  'Advertising',
  'Bank / payment fees',
  'Tools',
  'Supplies',
  'Shipping supplies',
  'Software',
  'Subscription',
  'Fuel / travel',
  'Insurance',
  'Professional services',
  'Office expense',
  'Repairs & maintenance',
  'Taxes & licenses',
  'Utilities',
  'Meals',
  'Other',
];
const FREQ = { none: 'One-time', weekly: 'Weekly', monthly: 'Monthly', quarterly: 'Every 3 months', yearly: 'Yearly' };
const STEP = { monthly: 1, quarterly: 3, yearly: 12 };
const PLATFORMS = ['Jawa', 'eBay', 'Facebook Marketplace', 'OfferUp', 'Local sale', 'Other'];
// Default fee for each platform. Jawa falls back to the older single default-fee setting.
const platformFees = (prefs) => ({
  ...Object.fromEntries(PLATFORMS.map((p) => [p, { fee: '', feeType: '%' }])),
  Jawa: { fee: prefs.fee ?? '', feeType: prefs.feeType || '%' },
  ...(prefs.platformFees || {}),
});
const PER_MONTH = { none: 0, weekly: 52 / 12, monthly: 1, quarterly: 1 / 3, yearly: 1 / 12 };
const noon = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTime();
const fmtDate = (t) => new Date(t).toLocaleDateString('default', { month: 'short', day: 'numeric', year: 'numeric' });
const dateInput = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// every date (ms) an expense is charged between from and to
function charges(e, from, to) {
  const out = [];
  const start = new Date(e.date);
  const end = e.ended ? Math.min(e.ended, to) : to;
  if (e.recurring === 'weekly') {
    for (let t = +start; t <= end; t += 7 * DAY) if (t >= from) out.push(t);
  } else if (STEP[e.recurring]) {
    for (let k = 0; k < 600; k++) {
      const d = new Date(start.getFullYear(), start.getMonth() + k * STEP[e.recurring], 1, 12);
      d.setDate(Math.min(start.getDate(), new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
      if (+d > end) break;
      if (+d >= from) out.push(+d);
    }
  } else if (e.date >= from && e.date <= end) out.push(+start);
  return out;
}
// ---- Look and feel helpers ----
let P = null; // the active colour palette, set on every render
const ICON_PATHS = {
  add: 'M24 8v32M8 24h32',
  'settings-outline': 'M24 15a9 9 0 1 0 0 18 9 9 0 0 0 0-18M24 4v6M24 38v6M4 24h6M38 24h6M9.9 9.9l4.2 4.2M33.9 33.9l4.2 4.2M38.1 9.9l-4.2 4.2M14.1 33.9l-4.2 4.2',
  search: 'M21 11a10 10 0 1 0 0 20 10 10 0 0 0 0-20M29 29l11 11',
  'swap-vertical': 'M18 8v32M18 8l-7 7M18 8l7 7M30 40V8M30 40l-7-7M30 40l7-7',
  'file-tray-outline': 'M8 17h32v21H8zM8 17l7-8h18l7 8M17 26h14',
  home: 'M6 23 24 8l18 15M10 22v18h28V22M18 40V29h12v11',
  'home-outline': 'M6 23 24 8l18 15M10 22v18h28V22M18 40V29h12v11',
  desktop: 'M6 10h36v24H6zM17 40h14M24 34v6',
  'desktop-outline': 'M6 10h36v24H6zM17 40h14M24 34v6',
  cube: 'M24 6 41 15 24 24 7 15 24 6M7 15v19l17 9 17-9V15M24 24v19',
  'cube-outline': 'M24 6 41 15 24 24 7 15 24 6M7 15v19l17 9 17-9V15M24 24v19',
  'stats-chart': 'M8 40V29h6v11M21 40V20h6v20M34 40V10h6v30',
  'stats-chart-outline': 'M8 40V29h6v11M21 40V20h6v20M34 40V10h6v30',
  'hammer-outline': 'M12 42l16-19M20 8h18v8H20zM20 12l-8 8',
  'receipt-outline': 'M12 7h24v33l-5-3-5 3-5-3-5 3-4-3zM18 16h12M18 23h12M18 30h8',
  chevron: 'M18 10l14 14-14 14',
  'chevron-left': 'M30 10 16 24l14 14',
  'chevron-down': 'M10 18l14 14 14-14',
  check: 'M10 25l9 9 19-20',
  'calculator-outline': 'M10 6h28v36H10zM16 12h16v7H16zM16 25h5v5h-5zM27 25h5v5h-5zM16 34h5v5h-5zM27 34h5v5h-5z',
};
const Icon = React.memo(({ name, size = 22, color, style }) => (
  <Svg pointerEvents="none" width={size} height={size} viewBox="0 0 48 48" style={style}>
    <Path
      d={ICON_PATHS[name] || ICON_PATHS['file-tray-outline']}
      fill="none"
      stroke={color}
      strokeWidth="4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));
const STATUS_COLORS = { Planned: '#8A94A3', 'In progress': '#D18A10', Listed: '#3E63F0', Sold: '#16946A', 'In Stock': '#7A8592', 'In Build': '#D18A10' };

const BUILD_SORTS = [
  { key: 'newest', label: 'Newest first' },
  { key: 'oldest', label: 'Oldest first' },
  { key: 'soldNewest', label: 'Sold date newest' },
  { key: 'soldOldest', label: 'Sold date oldest' },
  { key: 'costHigh', label: 'Highest cost' },
  { key: 'costLow', label: 'Lowest cost' },
  { key: 'profitHigh', label: 'Biggest profit' },
  { key: 'profitLow', label: 'Smallest profit' },
  { key: 'name', label: 'Name A to Z' },
];
const INVENTORY_SORTS = [
  { key: 'newest', label: 'Newest first' },
  { key: 'oldest', label: 'Oldest first' },
  { key: 'name', label: 'Name A to Z' },
  { key: 'costHigh', label: 'Highest cost' },
  { key: 'costLow', label: 'Lowest cost' },
  { key: 'status', label: 'Status' },
];
// Builds without a sell price have no profit yet, so they always sort to the bottom of the profit views
function sortBuilds(rows, key) {
  const cost = (b) => buildTotal(b);
  const profit = (b) => (n(b.sell?.price) > 0 ? buildProfit(b).profit : null);
  if (key === 'profitHigh' || key === 'profitLow') {
    const dir = key === 'profitHigh' ? -1 : 1;
    return [...rows].sort((a, b) => {
      const pa = profit(a), pb = profit(b);
      if (pa == null && pb == null) return 0;
      if (pa == null) return 1;
      if (pb == null) return -1;
      return (pa - pb) * dir;
    });
  }
  const by = {
    newest: (a, b) => b.id - a.id,
    oldest: (a, b) => a.id - b.id,
    soldNewest: (a, b) => (b.soldAt || 0) - (a.soldAt || 0) || b.id - a.id,
    soldOldest: (a, b) => {
      if (!a.soldAt && !b.soldAt) return b.id - a.id;
      if (!a.soldAt) return 1;
      if (!b.soldAt) return -1;
      return a.soldAt - b.soldAt || b.id - a.id;
    },
    costHigh: (a, b) => cost(b) - cost(a),
    costLow: (a, b) => cost(a) - cost(b),
    name: (a, b) => (a.name || '').localeCompare(b.name || ''),
  };
  return [...rows].sort(by[key] || by.newest);
}

function sortInventory(rows, key) {
  const by = {
    newest: (a, b) => (addedAt(b) || 0) - (addedAt(a) || 0),
    oldest: (a, b) => (addedAt(a) || 0) - (addedAt(b) || 0),
    name: (a, b) => (a.name || '').localeCompare(b.name || ''),
    costHigh: (a, b) => n(b.buy_price) - n(a.buy_price),
    costLow: (a, b) => n(a.buy_price) - n(b.buy_price),
    status: (a, b) => (a.status || 'In Stock').localeCompare(b.status || 'In Stock') || (b.id || 0) - (a.id || 0),
  };
  return [...rows].sort(by[key] || by.newest);
}

// ---- Days in stock ----
const daysSince = (t) => Math.max(0, Math.floor((Date.now() - t) / DAY));
const buildAge = (b) => { const st = statusOf(b); return st === 'In progress' ? daysSince(b.id) : st === 'Listed' ? daysSince(b.listedAt || b.id) : null; };
const itemAge = (p) => (['In Stock', 'Listed'].includes(p.status || 'In Stock') ? daysSince(addedAt(p)) : null);
const ageText = (age, limit) => (age == null ? '' : ` · ${age}d${limit > 0 && age >= limit ? ' ⚠︎' : ''}`);
const expenseTotal = (list, from, to) => list.reduce((a, e) => a + n(e.amount) * charges(e, from, to).length, 0);

// Optional packages: if Snack doesn't have them yet the app still opens, and photos just ask you to add them.

const CHECKLIST = [
  'Powers on / POST / BIOS',
  'OS installed and activated',
  'Stress tests passed',
  'Temps under control',
  'Wi-Fi, drivers, software all working',
];
const DAY = 86400000;

// Photos are stored by file name so they survive app updates
const photoUri = (f) => (!FS || /^(file|http|ph|content):/.test(f) ? f : new FS.File(FS.Paths.document, f).uri);
function keepPhoto(uri, i) {
  try {
    if (!FS) return uri;
    const name = `photo-${Date.now()}-${i}.jpg`;
    new FS.File(uri).copySync(new FS.File(FS.Paths.document, name));
    return name;
  } catch (e) {
    return uri;
  }
}

const BUILD_STATUSES = ['Planned', 'In progress', 'Listed', 'Sold'];

const n = (v) => parseFloat(v) || 0;
const money = (v) => (v < 0 ? '-$' : '$') + Math.abs(v).toFixed(2);
const buildTotal = (b) => CATS.reduce((t, c) => t + n(b.parts?.[c]?.price), 0);
const statusOf = (b) => b.status || (b.sold ? 'Sold' : 'Planned');

const generateSku = (b, allBuilds, when) => {
  if (b.sku) return b.sku;
  const now = when || new Date();
  const yy = String(now.getFullYear()).slice(-2);
  const mm = String(now.getMonth() + 1).padStart(2, '0');

  const gpuName = b.parts?.GPU?.name || '';
  const cpuName = b.parts?.CPU?.name || '';

  const gpuMatch =
    gpuName.match(/(?:rtx|gtx|rx)?\s*(\d{3,4}\s*(?:ti|xt|super)?)/i) ||
    gpuName.match(/(\d{3,4})/);
  const cpuMatch =
    cpuName.match(/(\d{4,5}[a-z]*)/i) || cpuName.match(/(\d{4})/);

  const gpuCode = gpuMatch
    ? gpuMatch[1].replace(/\s+/g, '').toUpperCase()
    : 'GEN';
  const cpuCode = cpuMatch
    ? cpuMatch[1].replace(/\s+/g, '').toUpperCase()
    : 'CPU';

  const seq = String(allBuilds.length + 1).padStart(2, '0');
  return `${yy}${mm}-${gpuCode}-${cpuCode}-${seq}`;
};

const buildProfit = (b) => {
  const sl = b.sell || {};
  const cost = buildTotal(b),
    sp = n(sl.price);
  const fee = sl.feeType === '%' ? (sp * n(sl.fee)) / 100 : n(sl.fee);
  const profit = sp - fee - n(sl.shipping) - cost - n(sl.loss);
  return {
    cost,
    sp,
    fee,
    ship: n(sl.shipping),
    loss: n(sl.loss),
    profit,
    margin: sp > 0 ? (profit / sp) * 100 : 0,
  };
};

async function copyText(value, label) {
  if (!value) return;
  await Clipboard.setStringAsync(String(value));
  bump();
  Alert.alert('Copied', `${label} copied to the clipboard.`);
}

const EMPTY = {
  inventory: [],
  builds: [],
  expenses: [],
  settings: {
    theme: 'system',
    haptics: true,
    hideSoldInAll: false,
    staleDays: '30',
    reminders: false,
    lastBackupAt: null,
    fee: '12',
    feeType: '%',
    shipping: '',
    platform: 'Jawa',
    platformFees: null,
    autoBackup: true,
    lastAutoBackupDay: null,
  },
};

export default function App() {
  const [data, setData] = useState(EMPTY);
  const [tab, setTab] = useState('home');
  const [listFilter, setListFilter] = useState('All');
  const [showSettings, setShowSettings] = useState(false);
  const [showProfit, setShowProfit] = useState(false);
  const [showOffer, setShowOffer] = useState(false);
  const [expEdit, setExpEdit] = useState(null);
  const saveExpense = (rec) => {
    const list = data.expenses || [];
    const next = rec.id ? list.map((x) => (x.id === rec.id ? rec : x)) : [...list, { ...rec, id: Date.now() }];
    save({ ...data, expenses: next });
    setExpEdit(null);
  };
  const deleteExpense = (id) => {
    save({ ...data, expenses: (data.expenses || []).filter((x) => x.id !== id) });
    setExpEdit(null);
  };
  const scheme = useColorScheme();
  const [edit, setEdit] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [cloud, setCloud] = useState(null); // { provider: 'google', id, email }
  const [sync, setSync] = useState({ status: 'idle' });
  const [exporting, setExporting] = useState(false);
  const dataRef = useRef(data);
  dataRef.current = data;
  const cloudRef = useRef(null);
  cloudRef.current = cloud;
  const syncMeta = useRef({});
  const pushTimer = useRef(null);
  const reconciling = useRef(false);

  useEffect(() => {
    AsyncStorage.getItem(KEY).then(async (current) => {
      try { syncMeta.current = JSON.parse((await AsyncStorage.getItem(SYNC_KEY)) || '{}'); } catch (e) {}
      const s = current ?? (await AsyncStorage.getItem(LEGACY_KEY));
      if (s && !current) AsyncStorage.setItem(KEY, s);
      setLoaded(true);
      if (s) {
        const parsed = JSON.parse(s);
        let mergedInventory = parsed.inventory || parsed.parts || [];
        if (parsed.items && parsed.items.length > 0) {
          const migratedItems = parsed.items.map((it) => ({
            ...it,
            status:
              it.status === 'Available' ? 'In Stock' : it.status || 'In Stock',
            quantity: 1,
          }));
          const existingIds = new Set(mergedInventory.map((p) => p.id));
          migratedItems.forEach((it) => {
            if (!existingIds.has(it.id)) mergedInventory.push(it);
          });
        }
        setData({ ...EMPTY, ...parsed, inventory: mergedInventory });
      }
    });
  }, []);

  // Keep data on this phone only (used when taking the cloud copy)
  const keepLocal = (d) => {
    setData(d);
    dataRef.current = d;
    AsyncStorage.setItem(KEY, JSON.stringify(d));
  };
  const setMeta = (patch) => {
    syncMeta.current = { ...syncMeta.current, ...patch };
    AsyncStorage.setItem(SYNC_KEY, JSON.stringify(syncMeta.current));
  };
  const pushNow = async (c) => {
    setSync({ status: 'syncing' });
    try {
      const at = await cloudPush(dataRef.current);
      setMeta({ userId: c.id, provider: c.provider, syncedAt: at });
      setSync({ status: 'synced', at });
    } catch (e) {
      setSync({ status: 'error', error: String(e.message || e) });
    }
  };
  const save = (d) => {
    keepLocal(d);
    const c = cloudRef.current;
    if (!c) return;
    setMeta({ localChangedAt: Date.now() });
    clearTimeout(pushTimer.current);
    pushTimer.current = setTimeout(() => pushNow(c), 2500);
  };

  // Decide which copy wins: the cloud file, this phone, or ask when both changed
  const reconcile = async (c) => {
    if (!c || reconciling.current) return;
    reconciling.current = true;
    let hold = false;
    setSync({ status: 'syncing' });
    try {
      const meta = syncMeta.current;
      const sameAccount = meta.userId === c.id;
      const remote = await cloudPull();
      const local = dataRef.current;
      const takeCloud = () => {
        const d = remote.data;
        keepLocal({ ...EMPTY, ...d, settings: { ...EMPTY.settings, ...(d.settings || {}) } });
        setMeta({ userId: c.id, provider: c.provider, syncedAt: remote.savedAt, localChangedAt: remote.savedAt });
        setSync({ status: 'synced', at: remote.savedAt });
      };
      if (!remote) return await pushNow(c);
      if (!hasAnyData(local)) return takeCloud();
      const cloudNewer = !sameAccount || remote.savedAt > (meta.syncedAt || 0);
      const localDirty = !sameAccount || (meta.localChangedAt || 0) > (meta.syncedAt || 0);
      if (cloudNewer && localDirty) {
        const r = remote.data;
        const where = 'Google Drive';
        setSync({ status: 'waiting' });
        hold = true;
        const release = (fn) => () => { reconciling.current = false; fn(); };
        Alert.alert(
          'Which data should we keep?',
          `${where} has ${(r.builds || []).length} builds and ${(r.inventory || []).length} parts, saved ${fmtDate(remote.savedAt)}. ` +
            `This phone has ${(local.builds || []).length} builds and ${(local.inventory || []).length} parts. The one you don't pick is replaced.`,
          [
            { text: `Use ${where} data`, onPress: release(takeCloud) },
            { text: "Use this phone's data", style: 'destructive', onPress: release(() => pushNow(c)) },
          ],
          { cancelable: false }
        );
        return;
      }
      if (cloudNewer) return takeCloud();
      if (localDirty) return await pushNow(c);
      setSync({ status: 'synced', at: meta.syncedAt });
    } catch (e) {
      setSync({ status: 'error', error: String(e.message || e) });
    } finally {
      if (!hold) reconciling.current = false;
    }
  };

  // Reconnect to whatever was set up last time
  useEffect(() => {
    if (!loaded) return;
    const m = syncMeta.current;
    if (m.provider === 'google' && GOOGLE_OK) {
      GoogleSignin.signInSilently()
        .then((r) => { if (r.type === 'success') setCloud({ provider: 'google', id: 'google:' + r.data.user.id, email: r.data.user.email }); })
        .catch(() => setSync({ status: 'error', error: 'Signed out of Google. Sign in again to keep syncing.' }));
    }
  }, [loaded]);
  const cloudId = cloud?.id;
  useEffect(() => {
    if (!loaded || !cloudId) return;
    reconcile(cloudRef.current);
    // Pick up changes made on another device when the app comes back to the front
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active') reconcile(cloudRef.current); });
    return () => sub.remove();
  }, [loaded, cloudId]);

  const disconnect = async () => {
    clearTimeout(pushTimer.current);
    try { await GoogleSignin.signOut(); } catch (e) {}
    setMeta({ provider: null });
    setCloud(null);
    setSync({ status: 'idle' });
  };
  const account = {
    google: GOOGLE_OK,
    provider: cloud?.provider,
    email: cloud?.email,
    sync,
    signInGoogle: async () => {
      try {
        const r = await GoogleSignin.signIn();
        if (r.type !== 'success') return;
        if (!(r.data.scopes || []).includes(DRIVE_SCOPE)) {
          await GoogleSignin.signOut();
          return Alert.alert('Drive access needed', 'Sign in again and allow Build Manager to use its own folder in your Google Drive. It cannot see your other files.');
        }
        setMeta({ provider: 'google' });
        setCloud({ provider: 'google', id: 'google:' + r.data.user.id, email: r.data.user.email });
      } catch (e) {
        Alert.alert('Could not sign in with Google', String(e.message || e));
      }
    },
    syncNow: () => reconcile(cloudRef.current),
    exporting,
    exportToDrive: async () => {
      if (exporting) return;
      setExporting(true);
      try {
        if (await exportToDrive(data)) Alert.alert('Exported to Google Drive', `Saved as "${EXPORT_NAME}" in My Drive. Exporting again replaces it.`);
        else Alert.alert('Drive access needed', 'Allow Build Manager to create its export file in your Google Drive. It can only see files it creates.');
      } catch (e) {
        Alert.alert('Could not export to Drive', String(e.message || e));
      } finally {
        setExporting(false);
      }
    },
    stop: () =>
      Alert.alert('Stop syncing?', 'Your data stays on this phone and the cloud copy is kept. You can turn sync back on any time.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Stop syncing', onPress: disconnect },
      ]),
    deleteCloudCopy: () =>
      Alert.alert('Delete the cloud copy?', 'This permanently deletes the copy of your data in your Google Drive and stops syncing. Data on this phone stays. This cannot be undone.', [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete cloud copy',
          style: 'destructive',
          onPress: async () => {
            try {
              await cloudDelete();
              await disconnect();
              setMeta({ userId: null, syncedAt: 0 });
              Alert.alert('Cloud copy deleted', 'Everything on this phone is still here.');
            } catch (e) {
              Alert.alert('Could not delete the cloud copy', String(e.message || e));
            }
          },
        },
      ]),
  };

  // Sell some or all units of a part on its own; selling part of the quantity splits the record
  const sellPart = (part, sale) => {
    const r = sellUnits(data.inventory || [], part, sale, Date.now());
    save({ ...data, inventory: r.inventory });
    setEdit(null);
  };

  // Put a stock part into a build's slot for its category, asking before replacing a filled slot
  const putInBuild = (part, buildId) => {
    const build = data.builds.find((b) => b.id === buildId);
    if (!build) return;
    const slot = slotFor(part.category, CATS);
    const old = build.parts?.[slot];
    // Keep any unsaved edits from the part form
    const inv = (data.inventory || []).map((p) => (p.id === part.id ? { ...p, ...part } : p));
    const place = () =>
      saveBuild({ ...build, parts: { ...build.parts, [slot]: { name: part.name, price: part.buy_price, partId: part.id } } }, inv);
    if (!old?.name) return place();
    Alert.alert('Replace part?', `${build.name || 'This build'}'s ${slot} slot has "${old.name}". Replace it with "${part.name}"?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Replace', style: 'destructive', onPress: place },
    ]);
  };

  const upsertInventoryItem = (rec) => {
    const list = data.inventory || [];
    rec = stampStatus(list.find((r) => r.id === rec.id), rec, Date.now());
    const next = rec.id
      ? list.map((r) => (r.id === rec.id ? rec : r))
      : [...list, { ...rec, id: Date.now() }];
    save({ ...data, inventory: next });
    setEdit(null);
  };

  // Copy a build's part list (not the inventory links, photos, or checklist) into a fresh Planned build
  const duplicateBuild = (b) => {
    const parts = {};
    Object.entries(b.parts || {}).forEach(([k, v]) => {
      if (v && (v.name || v.price)) parts[k] = { name: v.name, price: v.price };
    });
    const copy = { name: (b.name || 'Build') + ' (copy)', parts, status: 'Planned', sell: { ...b.sell, loss: '' } };
    setEdit(null);
    setTimeout(() => setEdit({ kind: 'builds', rec: copy }), 450);
  };

  const saveBuild = (newBuild, baseInventory) => {
    const oldBuild = data.builds.find((b) => b.id === newBuild.id);
    const targetStatus = statusOf(newBuild) === 'Sold' ? 'Sold' : 'In Build';
    // Linking a part with several units takes one unit; unlinked units go back to stock
    let seq = Date.now();
    const linked = linkBuildParts(baseInventory || data.inventory || [], oldBuild?.parts, newBuild.parts, targetStatus, () => ++seq);
    const updatedInventory = linked.inventory;
    newBuild = { ...newBuild, parts: linked.parts };

    const isSold = statusOf(newBuild) === 'Sold';
    const buildWithSku = {
      ...newBuild,
      sku: generateSku(newBuild, data.builds),
      soldAt: isSold ? newBuild.soldAt || oldBuild?.soldAt || Date.now() : null,
      listedAt: newBuild.listedAt || oldBuild?.listedAt || (statusOf(newBuild) === 'Listed' ? Date.now() : null),
      updatedAt: Date.now(),
    };

    const updatedBuilds = newBuild.id
      ? data.builds.map((b) => (b.id === newBuild.id ? buildWithSku : b))
      : [...data.builds, { ...buildWithSku, id: Date.now() }];

    save({ ...data, inventory: updatedInventory, builds: updatedBuilds });
    setEdit(null);
  };

  const quickUpdateBuild = (build, patch) => {
    const next = { ...build, ...patch, updatedAt: Date.now() };
    if (patch.status === 'Sold' && !next.soldAt) next.soldAt = Date.now();
    saveBuild(next);
  };

  const removeBuild = (id) => {
    const target = data.builds.find((b) => b.id === id);
    const assignedIds = target
      ? Object.values(target.parts || {})
          .map((p) => p?.partId)
          .filter(Boolean)
      : [];

    const updatedInventory = assignedIds.reduce((inv, pid) => returnToStock(inv, pid), data.inventory || []);

    save({
      ...data,
      inventory: updatedInventory,
      builds: data.builds.filter((b) => b.id !== id),
    });
    setEdit(null);
  };

  const remove = (kind, id) => {
    if (kind === 'builds') return removeBuild(id);
    save({
      ...data,
      inventory: (data.inventory || []).filter((r) => r.id !== id),
    });
    setEdit(null);
  };

  const prefs = { ...EMPTY.settings, ...(data.settings || {}) };
  const fees = platformFees(prefs);
  const defaultPlatform = PLATFORMS.includes(prefs.platform) ? prefs.platform : 'Jawa';
  const dark =
    prefs.theme === 'system' ? scheme === 'dark' : prefs.theme === 'dark';
  const s = makeStyles(dark ? DARK : LIGHT);
  P = dark ? DARK : LIGHT;
  hapticsOn = prefs.haptics !== false;
  const staleLimit = prefs.staleDays == null || prefs.staleDays === '' ? 30 : n(prefs.staleDays);
  useEffect(() => { syncReminders(data.expenses || [], !!prefs.reminders); }, [data.expenses, prefs.reminders]);
  // Daily on-device backup, once the saved data has loaded
  useEffect(() => {
    if (!loaded || prefs.autoBackup === false) return;
    const today = dateInput(new Date());
    const hasData = data.builds.length + (data.inventory || []).length + (data.expenses || []).length > 0;
    if (!hasData || prefs.lastAutoBackupDay === today) return;
    if (writeAutoBackup(data)) save({ ...data, settings: { ...prefs, lastAutoBackupDay: today } });
  }, [loaded, data]);

  const setPrefs = (patch) =>
    save({ ...data, settings: { ...prefs, ...patch } });
  const restore = (d) =>
    save({ ...EMPTY, ...d, settings: { ...EMPTY.settings, ...d.settings } });

  const newRec = (kind) =>
    kind === 'builds'
      ? { parts: {}, sell: { platform: defaultPlatform, fee: fees[defaultPlatform].fee, feeType: fees[defaultPlatform].feeType, shipping: prefs.shipping } }
      : { status: 'In Stock', quantity: '1' };
  const openNew = (kind) => setEdit({ kind, rec: newRec(kind) });
  const goTab = (k, filter) => {
    tick();
    setListFilter(filter || 'All');
    setTab(k);
  };
  const usedInventoryPartIds = new Set(
    (data.builds || []).flatMap((b) => Object.values(b.parts || {}).map((part) => part?.partId).filter(Boolean))
  );
  const ageMeta = (age) => (age == null ? null : { text: `${age} days`, tone: staleLimit > 0 && age >= staleLimit ? 'warn' : null });

  return (
    <SafeAreaView style={s.root}>
      <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />
      <View style={s.head}>
        <Text style={s.title}>{{ home: 'Overview', builds: 'Builds', inventory: 'Inventory', money: 'Money' }[tab]}</Text>
        <TouchableOpacity style={s.iconBtn} hitSlop={8} accessibilityLabel="Settings" onPress={() => { tick(); setShowSettings(true); }}>
          <Icon name="settings-outline" size={20} color={P.text} />
        </TouchableOpacity>
      </View>

      {tab === 'home' && (
        <Home
          data={data}
          styles={s}
          onProfit={() => { tick(); setShowProfit(true); }}
          onOffer={() => setShowOffer(true)}
          onExpense={() => setExpEdit({})}
          onSettings={() => { tick(); setShowSettings(true); }}
          goTab={goTab}
          onOpen={setEdit}
          onNew={openNew}
        />
      )}
      {tab === 'builds' && (
        <List
          key={'builds-' + listFilter}
          initialFilter={listFilter}
          rows={data.builds}
          kind="builds"
          onOpen={setEdit}
          onQuickAction={quickUpdateBuild}
          onDuplicate={duplicateBuild}
          hideSoldInAll={prefs.hideSoldInAll}
          sortKey={prefs.buildSort || 'newest'}
          onSort={(k) => setPrefs({ buildSort: k })}
          styles={s}
          sub={(r) => [
            `${CATS.filter((c) => r.parts?.[c]?.name).length}/${CATS.length} parts`,
            `${money(buildTotal(r))} cost`,
            statusOf(r) === 'Sold' && r.soldAt ? `Sold ${fmtDate(r.soldAt)}` : null,
            ['Listed', 'Sold'].includes(statusOf(r)) && r.sell?.platform ? r.sell.platform : null,
            ageMeta(buildAge(r)),
            r.sku ? { text: r.sku, tone: 'faint' } : null,
          ]}
          right={(r) => {
            if (!(n(r.sell?.price) > 0)) return null;
            const p = buildProfit(r).profit;
            return { text: signed(p), color: p < 0 ? P.neg : P.pos };
          }}
        />
      )}
      {tab === 'inventory' && (
        <List
          key={'inventory-' + listFilter}
          initialFilter={listFilter}
          rows={data.inventory || []}
          kind="inventory"
          onOpen={setEdit}
          hideSoldInAll={prefs.hideSoldInAll}
          usedInventoryPartIds={usedInventoryPartIds}
          sortKey={prefs.inventorySort || 'newest'}
          onSort={(k) => setPrefs({ inventorySort: k })}
          styles={s}
          sub={(r) => [r.category || null, `Qty ${r.quantity || 1}`, `${money(n(r.buy_price))} paid`, ageMeta(itemAge(r))]}
          right={(r) => (r.sell_price ? { text: money(n(r.sell_price)) } : null)}
        />
      )}
      {tab === 'money' && <Financials builds={data.builds} parts={data.inventory || []} expenses={data.expenses || []} styles={s} onProfit={() => { tick(); setShowProfit(true); }} onExpense={(e) => { tick(); setExpEdit(e || {}); }} />}

      {(tab === 'builds' || tab === 'inventory') && (
        <TouchableOpacity style={s.fab} activeOpacity={0.8} accessibilityLabel={tab === 'builds' ? 'New build' : 'Add part'} onPress={() => { tick(); openNew(tab); }}>
          <Icon name="add" size={26} color={P.btnT} />
        </TouchableOpacity>
      )}

      <View style={s.tabs}>
        {[['home', 'Overview', 'home'], ['builds', 'Builds', 'desktop'], ['inventory', 'Inventory', 'cube'], ['money', 'Money', 'stats-chart']].map(([k, l, ic]) => {
          const on = tab === k;
          return (
            <TouchableOpacity key={k} style={s.tab} onPress={() => goTab(k)} accessibilityRole="tab" accessibilityState={{ selected: on }}>
              <View style={[s.tabPill, on && s.tabPillOn]}>
                <Icon name={ic} size={22} color={on ? P.link : P.sub} />
              </View>
              <Text style={[s.tabT, on && s.tabOn]}>{l}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {expEdit && <ExpenseEditor rec={expEdit} builds={data.builds} dark={dark} styles={s} onSave={saveExpense} onDelete={deleteExpense} onClose={() => setExpEdit(null)} />}
      {showProfit && <ProfitBreakdown builds={data.builds} parts={data.inventory || []} expenses={data.expenses || []} styles={s} onClose={() => setShowProfit(false)} />}
      {showOffer && <MaxOffer prefs={prefs} fee={fees[defaultPlatform]} styles={s} onClose={() => setShowOffer(false)} />}
      {showSettings && (
        <SettingsScreen
          data={data}
          account={account}
          styles={s}
          onChange={setPrefs}
          onRestore={restore}
          onImportEbay={(newParts) => {
            const nextInv = [...(data.inventory || []), ...newParts];
            save({ ...data, inventory: nextInv });
          }}
          onClose={() => setShowSettings(false)}
        />
      )}
      {edit && edit.kind === 'builds' && (
        <BuildEditor
          rec={edit.rec}
          inventoryParts={data.inventory || []}
          fees={fees}
          styles={s}
          onClose={() => setEdit(null)}
          onSave={saveBuild}
          onDelete={(id) => remove('builds', id)}
          onDuplicate={duplicateBuild}
        />
      )}
      {edit && edit.kind === 'inventory' && (
        <Editor
          key={edit.next || 'part'}
          edit={edit}
          styles={s}
          onClose={() => setEdit(null)}
          onSave={upsertInventoryItem}
          onDelete={(id) => remove('inventory', id)}
          builds={data.builds}
          onPutInBuild={putInBuild}
          onSell={sellPart}
          fees={fees}
          defaultPlatform={defaultPlatform}
          suggestFrom={{ inventory: data.inventory || [], builds: data.builds }}
          onSaveAndNext={(rec) => {
            upsertInventoryItem(rec);
            // Start the next part with the same category and status
            setEdit({ kind: 'inventory', rec: { status: rec.status || 'In Stock', quantity: '1', category: rec.category || '' }, next: Date.now() });
          }}
        />
      )}
    </SafeAreaView>
  );
}

const List = ({ rows, kind, initialFilter, onOpen, onQuickAction, onDuplicate, sub, right, hideSoldInAll, usedInventoryPartIds, sortKey, onSort, styles: s }) => {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState(initialFilter || 'All');

  const filterOptions = kind === 'inventory' ? ['All', ...INVENTORY_STATUSES] : ['All', ...BUILD_STATUSES];

  const filtered = rows.filter((r) => {
    const query = search.toLowerCase();
    const nameMatch = (r.name || '').toLowerCase().includes(query);
    const catMatch = (r.category || '').toLowerCase().includes(query);
    const skuMatch = (r.sku || '').toLowerCase().includes(query);
    const status = kind === 'builds' ? statusOf(r) : r.status || 'In Stock';
    const filterMatch =
      filter === 'All'
        ? !(
            kind === 'inventory' &&
            (status === 'Sold' || (hideSoldInAll && usedInventoryPartIds?.has(r.id)))
          )
        : status === filter;
    return (nameMatch || catMatch || skuMatch) && filterMatch;
  });
  const filteredRows = kind === 'builds'
    ? sortBuilds(filtered, sortKey || 'newest')
    : sortInventory(filtered, sortKey || 'newest');

  const [quickMenu, setQuickMenu] = useState(null);
  const quickMenuY = useRef(new Animated.Value(8)).current;
  const quickMenuOpacity = useRef(new Animated.Value(0)).current;

  const showQuickActions = (item, event) => {
    if (kind !== 'builds') return;
    const { pageX, pageY } = event.nativeEvent;
    const { height: screenHeight } = Dimensions.get('window');
    const menuHeight = 220;
    const top = pageY + 12 + menuHeight < screenHeight - 24 ? pageY + 12 : pageY - menuHeight - 12;
    quickMenuY.setValue(8);
    quickMenuOpacity.setValue(0);
    bump();
    setQuickMenu({ item, top, left: Math.max(12, Math.min(pageX - 24, Dimensions.get('window').width - 232)) });
  };

  useEffect(() => {
    if (!quickMenu) return;
    Animated.parallel([
      Animated.spring(quickMenuY, { toValue: 0, tension: 260, friction: 18, useNativeDriver: true }),
      Animated.timing(quickMenuOpacity, { toValue: 1, duration: 120, useNativeDriver: true }),
    ]).start();
  }, [quickMenu]);

  const closeQuickMenu = () => setQuickMenu(null);
  const applyQuickAction = (item, action) => {
    if (!item) return;
    tick();
    if (action === 'edit') onOpen({ kind, rec: item });
    if (action === 'duplicate') onDuplicate(item);
    if (action === 'listed') onQuickAction(item, { status: 'Listed', listedAt: item.listedAt || Date.now() });
    if (action === 'sold') onQuickAction(item, { status: 'Sold', soldAt: item.soldAt || Date.now() });
  };
  const runQuickAction = (action) => {
    const item = quickMenu?.item;
    closeQuickMenu();
    applyQuickAction(item, action);
  };
  const noun = kind === 'builds' ? 'builds' : 'parts';

  return (
    <View style={{ flex: 1 }}>
      <View style={s.listTools}>
        <View style={s.searchWrap}>
          <Icon name="search" size={16} color={P.sub} />
          <TextInput style={s.searchInput} placeholder={`Search ${noun}`} placeholderTextColor={P.faint} value={search} onChangeText={setSearch} clearButtonMode="while-editing" autoCorrect={false} />
        </View>
        <MenuButton
          styles={s}
          align="right"
          style={s.toolBtn}
          label={<Icon name="swap-vertical" size={18} color={P.text} />}
          options={kind === 'builds' ? BUILD_SORTS : INVENTORY_SORTS}
          selected={sortKey || 'newest'}
          onPick={onSort}
        />
      </View>
      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filterBar}>
          {filterOptions.map((st) => {
            const on = filter === st;
            return (
              <TouchableOpacity key={st} style={[s.filter, on && s.filterOn]} onPress={() => { tick(); setFilter(st); }} accessibilityState={{ selected: on }}>
                <Text style={[s.filterT, on && s.filterTOn]}>{st}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      <FlatList
        data={filteredRows}
        keyExtractor={(r) => String(r.id)}
        contentContainerStyle={s.listBody}
        keyboardDismissMode="on-drag"
        ListEmptyComponent={
          <View style={s.emptyWrap}>
            <Icon name="file-tray-outline" size={36} color={P.faint} />
            <Text style={s.empty}>
              {search || filter !== 'All'
                ? `No ${noun} match. Try another search or filter.`
                : kind === 'builds'
                ? 'No builds yet. Tap + to start one.'
                : 'No parts yet. Tap + to add one.'}
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const r = right ? right(item) : null;
          const status = kind === 'builds' ? statusOf(item) : item.status || 'In Stock';
          const row = (
            <TouchableOpacity
              style={s.item}
              activeOpacity={0.6}
              onPress={() => onOpen({ kind, rec: item })}
              onLongPress={NativeContextMenu ? undefined : (event) => showQuickActions(item, event)}
              delayLongPress={350}>
              <View style={s.itemTop}>
                {kind === 'builds' && item.photos?.[0] && (
                  <Image source={{ uri: photoUri(item.photos[0]) }} style={s.thumb} />
                )}
                <View style={{ flex: 1 }}>
                  <View style={s.itemTop}>
                    <Text style={s.itemName} numberOfLines={1}>{item.name || (kind === 'builds' ? 'Untitled build' : 'Untitled part')}</Text>
                    {r && <Text style={[s.amount, r.color && { color: r.color }]}>{r.text}</Text>}
                  </View>
                  <Meta items={[{ text: status, color: STATUS_COLORS[status] }, ...sub(item)]} styles={s} />
                </View>
              </View>
              {kind === 'builds' && <StatusRail status={status} styles={s} />}
            </TouchableOpacity>
          );
          if (kind === 'builds' && NativeContextMenu) {
            const nativeActions = [
              { title: 'Edit build', action: 'edit' },
              { title: 'Duplicate build', action: 'duplicate' },
              ...(statusOf(item) !== 'Listed' ? [{ title: 'Mark as listed', action: 'listed' }] : []),
              ...(statusOf(item) !== 'Sold' ? [{ title: 'Mark as sold', action: 'sold' }] : []),
            ];
            return (
              <NativeContextMenu
                key={String(item.id)}
                actions={nativeActions.map((o) => o.title)}
                onAction={(event) => {
                  const action = nativeActions[event.nativeEvent.index];
                  if (action) applyQuickAction(item, action.action);
                }}>
                {row}
              </NativeContextMenu>
            );
          }
          return row;
        }}
      />
      {quickMenu && (
        <Modal transparent animationType="none" onRequestClose={closeQuickMenu}>
          <Pressable style={StyleSheet.absoluteFill} onPress={closeQuickMenu}>
            <Animated.View style={[s.quickMenuShade, { opacity: quickMenuOpacity }]} />
          </Pressable>
          <Animated.View
            style={[
              s.quickMenu,
              { top: quickMenu.top, left: quickMenu.left, opacity: quickMenuOpacity, transform: [{ translateY: quickMenuY }] },
            ]}>
            <Text style={s.quickMenuTitle} numberOfLines={1}>{quickMenu.item.name || 'Untitled build'}</Text>
            <TouchableOpacity style={s.quickMenuRow} onPress={() => runQuickAction('edit')}>
              <Text style={s.quickMenuText}>Edit build</Text>
            </TouchableOpacity>
            <TouchableOpacity style={s.quickMenuRow} onPress={() => runQuickAction('duplicate')}>
              <Text style={s.quickMenuText}>Duplicate build</Text>
            </TouchableOpacity>
            {statusOf(quickMenu.item) !== 'Listed' && (
              <TouchableOpacity style={s.quickMenuRow} onPress={() => runQuickAction('listed')}>
                <Text style={s.quickMenuText}>Mark as listed</Text>
              </TouchableOpacity>
            )}
            {statusOf(quickMenu.item) !== 'Sold' && (
              <TouchableOpacity style={s.quickMenuRow} onPress={() => runQuickAction('sold')}>
                <Text style={s.quickMenuText}>Mark as sold</Text>
              </TouchableOpacity>
            )}
          </Animated.View>
        </Modal>
      )}
    </View>
  );
};

function confirmDelete(b, onDelete) {
  if (hapticsOn)
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
  Alert.alert(
    'Delete build?',
    `"${
      b.name || 'This build'
    }" will be permanently deleted. Linked parts will return to stock.`,
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          if (hapticsOn)
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          onDelete(b.id);
        },
      },
    ]
  );
}

function MenuButton({
  style,
  label,
  options,
  selected,
  onPick,
  styles: s,
  align = 'left',
}) {
  const ref = useRef(null);
  const { marginBottom, ...inner } = StyleSheet.flatten(style) || {};
  const [pos, setPos] = useState(null);
  const ty = useRef(new Animated.Value(6)).current;
  const op = useRef(new Animated.Value(0)).current;

  const open = () => {
    bump();
    op.setValue(0);
    ty.setValue(6);
    if (ref.current && ref.current.measureInWindow)
      ref.current.measureInWindow((x, y, w, h) => setPos({ x, y, w, h }));
    else setPos({ x: 16, y: 300, w: 200, h: 44 });
  };
  const close = () => setPos(null);

  useEffect(() => {
    if (!pos) return;
    const ease = Easing.out(Easing.cubic);
    Animated.parallel([
      Animated.timing(op, { toValue: 1, duration: 140, easing: ease, useNativeDriver: true }),
      Animated.timing(ty, { toValue: 0, duration: 140, easing: ease, useNativeDriver: true }),
    ]).start();
  }, [pos]);

  let box = {};
  if (pos) {
    const { width: SW, height: SH } = Dimensions.get('window');
    const W = 250,
      H = options.length * 52 + 8;
    const left = Math.min(
      Math.max(12, align === 'right' ? pos.x + pos.w - W : pos.x),
      SW - W - 12
    );
    const below = pos.y + pos.h + 8 + H < SH - 40;
    box = { left, width: W, top: below ? pos.y + pos.h + 8 : pos.y - H - 8 };
  }

  const trigger = (
    <View ref={ref} collapsable={false} style={{ marginBottom }}>
      <TouchableOpacity style={inner} onPress={ContextMenu ? undefined : open}>
        {label}
      </TouchableOpacity>
    </View>
  );

  return (
    <>
      {ContextMenu ? (
        <ContextMenu
          dropdownMenuMode
          previewBackgroundColor={P.card}
          actions={options.map((o) => ({
            title: o.label,
            selected: selected === o.key,
          }))}
          onPress={(event) => {
            const option = options[event.nativeEvent.index];
            if (!option) return;
            tick();
            onPick(option.key);
          }}>
          {trigger}
        </ContextMenu>
      ) : trigger}
      {pos && (
        <Modal transparent animationType="none" onRequestClose={close}>
          <Pressable style={StyleSheet.absoluteFill} onPress={close} />
          <Animated.View
            style={[
              s.popShadow,
              box,
              { opacity: op, transform: [{ translateY: ty }] },
            ]}>
            <View style={s.popBlur}>
              {options.map((o, i) => (
                <TouchableOpacity
                  key={o.key}
                  style={[s.popRow, i > 0 && s.popSep]}
                  onPress={() => {
                    tick();
                    onPick(o.key);
                    close();
                  }}>
                  <Text style={s.popT}>{o.label}</Text>
                  {selected === o.key && <Icon name="check" size={16} color={P.link} />}
                </TouchableOpacity>
              ))}
            </View>
          </Animated.View>
        </Modal>
      )}
    </>
  );
}

function SettingsScreen({
  data,
  account = {},
  onChange,
  onRestore,
  onImportEbay,
  onClose,
  styles: s,
}) {
  const st = { ...EMPTY.settings, ...(data.settings || {}) };
  const [key, setKey] = useState('');
  const [paste, setPaste] = useState(null);
  const [range, setRange] = useState('year');
  const [ebayText, setEbayText] = useState('');
  const [showEbayModal, setShowEbayModal] = useState(false);
  const [showFees, setShowFees] = useState(false);
  const [autoList, setAutoList] = useState(null);
  const fees = platformFees(st);
  const setPlatformFee = (p, patch) => onChange({ platformFees: { ...fees, [p]: { ...fees[p], ...patch } } });

  useEffect(() => {
    keyStore.get().then((k) => k && setKey(k));
  }, []);

  const saveKey = async () => {
    await keyStore.set(key.trim());
    Alert.alert(
      'Saved',
      SecureStore
        ? 'Your Jawa key is stored securely on this phone.'
        : 'Saved on this phone.'
    );
  };

  const testJawa = async () => {
    try {
      const res = await fetch('https://www.jawa.gg/ims/v1/listings', {
        headers: { Authorization: `Bearer ${key.trim()}` },
      });
      const j = await res.json();
      if (!res.ok) throw new Error(j.message || `Error ${res.status}`);
      Alert.alert(
        'Connected',
        `Found ${j.total} listing(s) on your Jawa account.`
      );
    } catch (e) {
      Alert.alert('Could not connect', String(e.message || e));
    }
  };

  const processEbayImport = () => {
    try {
      const lines = ebayText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const excludedKeywords = [
        'shirt',
        'shoe',
        'book',
        'toy',
        'pokemon',
        'card',
        'vinyl',
        'cd',
        'jacket',
        'pants',
        'hat',
        'decor',
        'lamp',
        'kitchen',
        'mug',
        'poster',
      ];
      let imported = [];

      lines.forEach((line) => {
        const parts = line
          .split(/,|\t/)
          .map((p) => p.replace(/^["']|["']$/g, '').trim());
        const title = parts.find((p) => p.length > 8) || parts[0] || '';
        const lowerTitle = title.toLowerCase();

        const isExcluded = excludedKeywords.some((kw) =>
          lowerTitle.includes(kw)
        );
        if (isExcluded || lowerTitle.length < 3) return;

        let category = 'Etc.';
        if (
          /rtx|gtx|rx\s*\d|geforce|radeon|gpu|graphics|ti|super/i.test(
            lowerTitle
          )
        )
          category = 'GPU';
        else if (/ryzen|intel|core|i3|i5|i7|i9|cpu|processor/i.test(lowerTitle))
          category = 'CPU';
        else if (/ddr4|ddr5|ram|memory|dimm/i.test(lowerTitle)) category = 'RAM';
        else if (/ssd|nvme|hdd|storage|drive|m\.2/i.test(lowerTitle))
          category = 'Storage';
        else if (/motherboard|board|am4|am5|lga/i.test(lowerTitle))
          category = 'MOBO';
        else if (/psu|power supply|watts|watt/i.test(lowerTitle))
          category = 'PSU';
        else if (/case|chassis|tower/i.test(lowerTitle)) category = 'Case';
        else if (/cooler|aio|fan|heatsink/i.test(lowerTitle))
          category = 'Cooler';

        const priceMatch = line.match(/\$?(\d+\.\d{2})/);
        const price = priceMatch ? priceMatch[1] : '';

        imported.push({
          id: Date.now() + Math.random(),
          name: title,
          category,
          buy_price: price,
          quantity: '1',
          status: 'In Stock',
          notes: 'Imported from eBay CSV',
        });
      });

      if (imported.length === 0) {
        Alert.alert(
          'No valid PC parts found',
          'Ensure your text contains item titles and prices. Non-hardware items were automatically filtered out.'
        );
        return;
      }

      onImportEbay(imported);
      setShowEbayModal(false);
      setEbayText('');
      Alert.alert(
        'Success',
        `Successfully imported ${imported.length} PC part(s) into Inventory!`
      );
    } catch (e) {
      Alert.alert('Import Error', 'Could not parse eBay text/CSV data.');
    }
  };

  const toggleReminders = async (v) => {
    if (v && !Notifications) return Alert.alert('Reminders need expo-notifications', 'Add expo-notifications to your Snack dependencies, then try again.');
    if (v) {
      const p = await Notifications.requestPermissionsAsync();
      if (!p.granted) return Alert.alert('Notifications are off', 'Allow notifications in the iPhone Settings app, then try again.');
    }
    onChange({ reminders: v });
  };
  // Saves a .json file you can keep in Files, iCloud Drive or send anywhere
  const exportBackup = async () => {
    const json = JSON.stringify(data);
    let res = null;
    try {
      const f = new FS.File(FS.Paths.cache, `build-manager-backup-${dateInput(new Date())}.json`);
      if (f.exists) f.delete();
      f.create();
      f.writeSync(json);
      res = await Share.share({ url: f.uri });
    } catch (e) {
      try { res = await Share.share({ message: json }); } catch (e2) {}
    }
    if (res && res.action === Share.sharedAction) onChange({ lastBackupAt: Date.now() });
  };
  const restoreFromText = (text, after) => {
    try {
      const d = JSON.parse(text);
      if (!Array.isArray(d.builds)) throw new Error('not a backup');
      Alert.alert('Replace all data?', `This backup has ${d.builds.length} builds and ${(d.inventory || []).length} parts. Everything in the app now is replaced.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Restore', style: 'destructive', onPress: () => { onRestore(d); after && after(); } },
      ]);
    } catch (e) {
      Alert.alert('Not a backup', 'That is not a Build Manager backup. Pick a .json file saved from Backup in Settings.');
    }
  };
  const restoreFromFile = async () => {
    if (!DocPicker) return Alert.alert('Restore needs expo-document-picker', 'Add expo-document-picker to your dependencies, then try again.');
    try {
      const res = await DocPicker.getDocumentAsync({ type: ['application/json', 'text/plain', '*/*'], copyToCacheDirectory: true, multiple: false });
      if (res.canceled) return;
      const uri = res.assets[0].uri;
      let text;
      try { text = await new FS.File(uri).text(); } catch (e) { text = await (await fetch(uri)).text(); }
      restoreFromText(text);
    } catch (e) {
      Alert.alert('Could not open file', String(e.message || e));
    }
  };
  const importXlsx = async () => {
    if (!DocPicker || !XLSX) return Alert.alert('Import needs two packages', 'Add expo-document-picker and xlsx to your Snack dependencies, then try again.');
    try {
      const res = await DocPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
      if (res.canceled) return;
      const uri = res.assets[0].uri;
      let bytes;
      try { bytes = await new FS.File(uri).bytes(); } catch (e) { bytes = new Uint8Array(await (await fetch(uri)).arrayBuffer()); }
      const wb = XLSX.read(bytes, { type: 'array' });
      const sheets = {};
      wb.SheetNames.forEach((nm) => { sheets[nm] = XLSX.utils.sheet_to_json(wb.Sheets[nm], { header: 1, defval: null, raw: true }); });
      const parsed = parseDesktopExport(sheets);
      if (!parsed.builds.length && !parsed.inventory.length) throw new Error('That file has none of the expected sheets: Builds Summary, Builds Detail or Parts Inventory.');
      const done = (mode) => {
        onRestore(applyImport(data, parsed, mode));
        Alert.alert('Imported', `${parsed.builds.length} builds and ${parsed.inventory.length} parts.${parsed.notes.length ? '\n\n' + parsed.notes.join('\n') : ''}`);
      };
      Alert.alert('Import spreadsheet', `Found ${parsed.builds.length} builds and ${parsed.inventory.length} parts. Importing the same file twice won't create duplicates.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Add to my data', onPress: () => done('merge') },
        { text: 'Replace my data', style: 'destructive', onPress: () => done('replace') },
      ]);
    } catch (e) {
      Alert.alert('Could not import', String(e.message || e));
    }
  };
  const doRestore = () => restoreFromText(paste, () => setPaste(null));

  const backupText = st.lastBackupAt
    ? `Last backup ${daysSince(st.lastBackupAt) === 0 ? 'today' : daysSince(st.lastBackupAt) + ' days ago'}`
    : 'No backup yet';
  const smallInput = (value, onText, ph, kb = 'decimal-pad') => (
    <TextInput style={s.cellInput} placeholder={ph} placeholderTextColor={P.faint} keyboardType={kb} value={value} onChangeText={onText} />
  );

  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <SheetHeader title="Settings" onDone={onClose} doneLabel="Done" styles={s} />
        <FormScroll contentContainerStyle={s.sheetBody} keyboardShouldPersistTaps="handled">
          <AccountSection account={account} styles={s} />

          <Section title="Appearance" styles={s}>
            <Group styles={s}>
              <View style={{ padding: 12 }}>
                <Segmented options={[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]} value={st.theme} onChange={(k) => onChange({ theme: k })} styles={s} />
              </View>
              <Row title="Haptics" right={<Switch value={st.haptics !== false} onValueChange={(v) => onChange({ haptics: v })} />} styles={s} />
            </Group>
          </Section>

          <Section title="Defaults for new builds" styles={s}>
            <Group styles={s}>
              <Row
                title="Platform"
                right={<Select compact value={st.platform || 'Jawa'} options={PLATFORMS.map((p) => ({ key: p, label: p }))} selected={st.platform || 'Jawa'} onPick={(k) => onChange({ platform: k })} styles={s} align="right" />}
                styles={s}
              />
              <Row title="Platform fees" detail="Filled in when you pick a platform on a build." chevron onPress={() => setShowFees(true)} styles={s} />
              <Row title="Shipping" right={smallInput(String(st.shipping ?? ''), (t) => onChange({ shipping: t }), '$0.00')} styles={s} />
            </Group>
          </Section>

          <Section title="Inventory and alerts" styles={s}>
            <Group styles={s}>
              <Row title="Hide parts used in builds" detail='Keeps them out of the "All" filter.' right={<Switch value={!!st.hideSoldInAll} onValueChange={(v) => onChange({ hideSoldInAll: v })} />} styles={s} />
              <Row title="Flag unsold after" detail="Days before a part or build shows in To do. 0 turns it off." right={smallInput(String(st.staleDays ?? '30'), (t) => onChange({ staleDays: t }), '30', 'number-pad')} styles={s} />
              <Row title="Subscription reminders" detail="9 AM the day before each charge." right={<Switch value={!!st.reminders} onValueChange={toggleReminders} />} styles={s} />
            </Group>
          </Section>

          <Section title="Jawa" styles={s}>
            <Group styles={s}>
              <View style={s.cell}>
                <TextInput
                  style={[s.cellT, { flex: 1, paddingVertical: 4 }]}
                  placeholder="Paste your Jawa API key"
                  placeholderTextColor={P.faint}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  value={key}
                  onChangeText={setKey}
                />
              </View>
              <Row title="Save key" tone="link" onPress={saveKey} styles={s} />
              <Row title="Test connection" detail="Read-only. Counts your listings." tone="link" onPress={testJawa} styles={s} />
            </Group>
          </Section>

          <Section title="Import" styles={s}>
            <Group styles={s}>
              <Row title="eBay orders" detail="Paste Seller Hub CSV rows or order text." chevron onPress={() => setShowEbayModal(true)} styles={s} />
              <Row title="Desktop spreadsheet" detail="The .xlsx exported from the Windows app." chevron onPress={importXlsx} styles={s} />
            </Group>
          </Section>

          <Section title="Tax report" styles={s}>
            <Group styles={s}>
              <Row
                title="Period"
                right={<Select compact value={RANGE_LABELS[range]} options={Object.keys(RANGE_LABELS).map((k) => ({ key: k, label: RANGE_LABELS[k] }))} selected={range} onPick={setRange} styles={s} align="right" />}
                styles={s}
              />
              <Row title="Export CSV" tone="link" onPress={() => shareCsv(buildCsv(data, range), rangeFor(range).label)} styles={s} />
            </Group>
            <Text style={s.fieldH}>Sales, cost of goods sold, sorted expenses, inventory basis and a Schedule C summary. Review it with your tax professional before filing.</Text>
          </Section>

          <Section title="Backup" detail={backupText} styles={s}>
            <Group styles={s}>
              <Row title="Save backup file" detail="Keep it in Files, iCloud Drive or email it to yourself." tone="link" onPress={exportBackup} styles={s} />
              <Row title="Restore from file" tone="link" onPress={restoreFromFile} styles={s} />
            </Group>
            <Group styles={s} style={{ marginTop: 12 }}>
              <Row title="Daily backup on this phone" detail="Keeps the last 7 days. Lost if the app is deleted." right={<Switch value={st.autoBackup !== false} onValueChange={(v) => onChange({ autoBackup: v })} />} styles={s} />
              <Row title="Restore a daily backup" chevron onPress={() => setAutoList(listAutoBackups())} styles={s} />
              <Row title={paste === null ? 'Paste backup text' : 'Hide pasted backup'} detail={paste === null ? 'For backups saved as text by older versions.' : null} tone="link" onPress={() => setPaste(paste === null ? '' : null)} styles={s} />
            </Group>
            {paste !== null && (
              <View style={{ marginTop: 12 }}>
                <Field label="Paste the backup text you exported" styles={s}>
                  <TextInput style={[s.input, { height: 120, textAlignVertical: 'top' }]} multiline value={paste} onChangeText={setPaste} autoCapitalize="none" autoCorrect={false} />
                </Field>
                <TouchableOpacity style={[s.btn, { backgroundColor: P.neg }]} onPress={doRestore}>
                  <Text style={[s.btnT, { color: '#fff' }]}>Restore and replace all data</Text>
                </TouchableOpacity>
              </View>
            )}
          </Section>
        </FormScroll>

        {showFees && (
          <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setShowFees(false)}>
            <SafeAreaView style={s.root}>
              <SheetHeader title="Platform fees" onDone={() => setShowFees(false)} doneLabel="Done" styles={s} />
              <FormScroll contentContainerStyle={s.sheetBody} keyboardShouldPersistTaps="handled">
                <Group styles={s}>
                  {PLATFORMS.map((p) => (
                    <Row
                      key={p}
                      title={p}
                      right={
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                          {smallInput(String(fees[p].fee ?? ''), (t) => setPlatformFee(p, { fee: t }), fees[p].feeType === '%' ? '0' : '$0.00')}
                          <Select compact value={fees[p].feeType || '%'} options={[{ key: '$', label: 'Dollar amount ($)' }, { key: '%', label: 'Percent of sell price (%)' }]} selected={fees[p].feeType || '%'} onPick={(k) => setPlatformFee(p, { feeType: k })} styles={s} align="right" />
                        </View>
                      }
                      styles={s}
                    />
                  ))}
                </Group>
                <Text style={s.fieldH}>Leave a fee blank to keep whatever the build already has.</Text>
              </FormScroll>
            </SafeAreaView>
          </Modal>
        )}

        {autoList && (
          <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setAutoList(null)}>
            <SafeAreaView style={s.root}>
              <SheetHeader title="Daily backups" onDone={() => setAutoList(null)} doneLabel="Done" styles={s} />
              <FormScroll contentContainerStyle={s.sheetBody}>
                {autoList.length === 0 ? (
                  <Text style={s.emptyLine}>No daily backups yet. One is saved the first time you open the app each day.</Text>
                ) : (
                  <Group styles={s}>
                    {autoList.map((b) => (
                      <Row
                        key={b.day}
                        title={fmtDate(new Date(b.day + 'T12:00:00'))}
                        tone="link"
                        onPress={() => {
                          try { restoreFromText(b.file.textSync(), () => setAutoList(null)); } catch (e) { Alert.alert('Could not read backup', String(e.message || e)); }
                        }}
                        styles={s}
                      />
                    ))}
                  </Group>
                )}
              </FormScroll>
            </SafeAreaView>
          </Modal>
        )}

        {showEbayModal && (
          <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setShowEbayModal(false)}>
            <SafeAreaView style={s.root}>
              <SheetHeader title="Import eBay orders" onCancel={() => setShowEbayModal(false)} onDone={processEbayImport} doneLabel="Import" styles={s} />
              <FormScroll contentContainerStyle={s.sheetBody} keyboardShouldPersistTaps="handled">
                <Text style={[s.cellD, { marginBottom: 12, fontSize: 15, lineHeight: 21 }]}>
                  Paste your eBay Seller Hub CSV rows or order text. Non-PC items like clothing and media are skipped, and hardware is sorted into categories.
                </Text>
                <TextInput
                  style={[s.input, { height: 220, textAlignVertical: 'top' }]}
                  multiline
                  placeholder="Paste CSV or text here"
                  placeholderTextColor={P.faint}
                  value={ebayText}
                  onChangeText={setEbayText}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </FormScroll>
            </SafeAreaView>
          </Modal>
        )}
      </SafeAreaView>
    </Modal>
  );
}

function BuildEditor({
  rec,
  inventoryParts = [],
  fees = {},
  onClose,
  onSave,
  onDelete,
  onDuplicate,
  styles: s,
}) {
  const [b, setB] = useState(rec);
  const [sub, setSub] = useState('parts');
  const [soldText, setSoldText] = useState(rec.soldAt ? dateInput(new Date(rec.soldAt)) : '');
  const setSell = (field, v) => setB({ ...b, sell: { ...b.sell, [field]: v } });
  const r = buildProfit(b);
  const feeType = b.sell?.feeType || '$';

  const setPartField = (c, field, v) =>
    setB((prev) => ({
      ...prev,
      parts: {
        ...prev.parts,
        [c]: { ...prev.parts?.[c], [field]: v },
      },
    }));

  const linkInventoryPart = (c, item) => {
    if (!item) {
      setB((prev) => ({
        ...prev,
        parts: { ...prev.parts, [c]: { name: '', price: '', partId: null } },
      }));
      return;
    }
    setB((prev) => ({
      ...prev,
      parts: {
        ...prev.parts,
        [c]: {
          name: item.name,
          price: item.buy_price,
          partId: item.id,
        },
      },
    }));
  };

  const priceStr = (v) => (v == null ? '' : String(v));
  const hasSale = n(b.sell?.price) > 0;

  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <SheetHeader title={b.id ? b.name || 'Edit build' : 'New build'} onCancel={onClose} onDone={() => onSave(b)} styles={s} />

        <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
          <Segmented options={[['parts', 'Parts'], ['sell', 'Sale'], ['details', 'Details']]} value={sub} onChange={setSub} styles={s} />
        </View>

        {sub === 'details' ? (
          <DetailsTab b={b} setB={setB} styles={s} />
        ) : sub === 'sell' ? (
          <FormScroll contentContainerStyle={s.sheetBody} keyboardShouldPersistTaps="handled">
            <Field label="Status" styles={s}>
              <Segmented options={BUILD_STATUSES.map((st) => [st, st])} value={statusOf(b)} onChange={(k) => setB({ ...b, status: k })} styles={s} />
            </Field>

            <Field label="Platform" hint={b.sell?.platform ? null : 'Where it is listed or sold. Picking one fills in its fee.'} styles={s}>
              <Select
                value={b.sell?.platform || 'Choose a platform'}
                options={PLATFORMS.map((p) => ({ key: p, label: p }))}
                selected={b.sell?.platform}
                onPick={(k) => {
                  const f = fees[k];
                  setB({ ...b, sell: { ...b.sell, platform: k, ...(f && f.fee !== '' ? { fee: f.fee, feeType: f.feeType } : {}) } });
                }}
                styles={s}
              />
            </Field>

            <Field label="Sell price" styles={s}>
              <TextInput style={[s.input, s.num]} placeholder="$0.00" placeholderTextColor={P.faint} keyboardType="decimal-pad" value={priceStr(b.sell?.price)} onChangeText={(t) => setSell('price', t)} />
            </Field>

            <View style={s.fieldRow}>
              <Field label="Fee" styles={s} style={{ flex: 1.2 }}>
                <View style={s.fieldRow}>
                  <TextInput style={[s.input, s.num, { flex: 1 }]} placeholder={feeType === '%' ? '0' : '$0.00'} placeholderTextColor={P.faint} keyboardType="decimal-pad" value={priceStr(b.sell?.fee)} onChangeText={(t) => setSell('fee', t)} />
                  <Select compact value={feeType} options={[{ key: '$', label: 'Dollar amount ($)' }, { key: '%', label: 'Percent of sell price (%)' }]} selected={feeType} onPick={(k) => setSell('feeType', k)} styles={s} align="right" />
                </View>
              </Field>
              <Field label="Shipping" styles={s} style={{ flex: 1 }}>
                <TextInput style={[s.input, s.num]} placeholder="$0.00" placeholderTextColor={P.faint} keyboardType="decimal-pad" value={priceStr(b.sell?.shipping)} onChangeText={(t) => setSell('shipping', t)} />
              </Field>
            </View>

            <View style={s.fieldRow}>
              <Field label="Refund or loss" styles={s} style={{ flex: 1 }}>
                <TextInput style={[s.input, s.num]} placeholder="$0.00" placeholderTextColor={P.faint} keyboardType="decimal-pad" value={priceStr(b.sell?.loss)} onChangeText={(t) => setSell('loss', t)} />
              </Field>
              <Field label="Date sold" styles={s} style={{ flex: 1 }}>
                {DateTimePicker ? (
                  <DateTimePicker
                    value={new Date(b.soldAt || Date.now())}
                    mode="date"
                    display="compact"
                    themeVariant={P === DARK ? 'dark' : 'light'}
                    style={{ alignSelf: 'flex-start', marginTop: 4 }}
                    onChange={(_, d) => {
                      if (!d) return;
                      setSoldText(dateInput(d));
                      setB({ ...b, soldAt: noon(d) });
                    }}
                  />
                ) : (
                  <TextInput
                    style={s.input}
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor={P.faint}
                    value={soldText}
                    onChangeText={(t) => {
                      setSoldText(t);
                      if (/^\d{4}-\d{2}-\d{2}$/.test(t)) {
                        const d = new Date(t + 'T12:00:00');
                        if (!Number.isNaN(d.getTime()) && dateInput(d) === t) setB({ ...b, soldAt: noon(d) });
                      } else if (!t) setB({ ...b, soldAt: null });
                    }}
                  />
                )}
              </Field>
            </View>
            {!b.soldAt && statusOf(b) === 'Sold' && (
              <Text style={[s.fieldH, { marginTop: -6, marginBottom: 12 }]}>Set the real sale date so this build counts in the right month.</Text>
            )}

            <Group styles={s} pad style={{ marginTop: 6 }}>
              <Line l="Sell price" v={money(r.sp)} styles={s} />
              <Line l="Parts cost" v={'-' + money(r.cost)} styles={s} />
              <Line l={feeType === '%' ? `Fees (${n(b.sell?.fee)}%)` : 'Fees'} v={'-' + money(r.fee)} styles={s} />
              <Line l="Shipping" v={'-' + money(r.ship)} styles={s} />
              {r.loss > 0 && <Line l="Refund or loss" v={'-' + money(r.loss)} styles={s} />}
              <View style={s.hr} />
              <Line l="Profit" v={money(r.profit)} bold color={r.profit < 0 ? P.neg : P.pos} styles={s} />
              <Line l="Margin" v={r.margin.toFixed(1) + '%'} styles={s} />
            </Group>
          </FormScroll>
        ) : (
          <FormScroll contentContainerStyle={s.sheetBody} keyboardShouldPersistTaps="handled">
            <Field label="Build name" styles={s}>
              <TextInput style={s.input} placeholder="Name this build" placeholderTextColor={P.faint} value={b.name || ''} onChangeText={(t) => setB({ ...b, name: t })} />
            </Field>

            <Field label="SKU" hint={b.sku ? null : 'Filled in for you when you save.'} styles={s}>
              <View style={s.fieldRow}>
                <TextInput style={[s.input, s.num, { flex: 1 }]} placeholder="2610-4070-5600-01" placeholderTextColor={P.faint} value={b.sku || ''} onChangeText={(t) => setB({ ...b, sku: t })} />
                {!!b.sku && (
                  <TouchableOpacity style={[s.copyBtn, { alignSelf: 'center' }]} onPress={() => copyText(b.sku, 'SKU')}>
                    <Text style={s.copyT}>Copy</Text>
                  </TouchableOpacity>
                )}
              </View>
            </Field>

            <Section title="Parts" detail={`${CATS.filter((c) => b.parts?.[c]?.name).length} of ${CATS.length}`} styles={s}>
              <Group styles={s}>
                {CATS.map((c) => {
                  const currentPartId = b.parts?.[c]?.partId;
                  // Parts of this slot's category first, then the rest labeled with their category
                  const { matching, other } = stockOptionsFor(inventoryParts, c, currentPartId);
                  const availableInStock = [...matching, ...other];
                  const stockOptions = [
                    { key: 'none', label: 'None, type it in' },
                    ...matching.map((p) => ({ key: String(p.id), label: `${p.name} ($${p.buy_price || 0})`, raw: p })),
                    ...other.map((p) => ({ key: String(p.id), label: `${p.category || 'Other'} · ${p.name} ($${p.buy_price || 0})`, raw: p })),
                  ];
                  return (
                    <View key={c} style={s.partBlock}>
                      <View style={s.partHead}>
                        <Text style={s.partCat}>{c}</Text>
                        {availableInStock.length > 0 && (
                          <MenuButton
                            align="right"
                            styles={s}
                            style={s.partLink}
                            label={
                              <>
                                {currentPartId && <Icon name="check" size={12} color={P.link} />}
                                <Text style={s.partLinkT}>{currentPartId ? 'From stock' : 'Pick from stock'}</Text>
                              </>
                            }
                            options={stockOptions}
                            selected={currentPartId ? String(currentPartId) : 'none'}
                            onPick={(k) => {
                              const option = stockOptions.find((o) => o.key === k);
                              linkInventoryPart(c, option?.raw || null);
                            }}
                          />
                        )}
                      </View>
                      <View style={s.fieldRow}>
                        <TextInput style={[s.partInput, { flex: 1 }]} placeholder="Part name" placeholderTextColor={P.faint} value={b.parts?.[c]?.name || ''} onChangeText={(t) => setPartField(c, 'name', t)} />
                        <TextInput style={[s.partInput, s.num, { width: 92, textAlign: 'right' }]} placeholder="$0" placeholderTextColor={P.faint} keyboardType="decimal-pad" value={priceStr(b.parts?.[c]?.price)} onChangeText={(t) => setPartField(c, 'price', t)} />
                      </View>
                    </View>
                  );
                })}
              </Group>
            </Section>

            {b.id && (
              <Group styles={s} style={{ marginTop: 26 }}>
                <Row title="Duplicate build" detail="Copies the part list into a new planned build." tone="link" onPress={() => onDuplicate(b)} styles={s} />
                <Row title="Delete build" tone="danger" onPress={() => confirmDelete(b, onDelete)} styles={s} />
              </Group>
            )}
          </FormScroll>
        )}

        <View style={s.footer}>
          <View style={{ flex: 1 }}>
            <Text style={s.footL}>Parts total</Text>
            <Text style={s.footV}>{money(buildTotal(b))}</Text>
          </View>
          {hasSale && (
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={s.footL}>Profit</Text>
              <Text style={[s.footV, { color: r.profit < 0 ? P.neg : P.pos }]}>{signed(r.profit)}</Text>
            </View>
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const Line = ({ l, v, bold, color, styles: s }) => (
  <View style={s.line}>
    <Text style={[s.lineL, bold && { color: P.text, fontWeight: '600' }]} numberOfLines={2}>{l}</Text>
    <Text style={[s.lineV, bold && { fontWeight: '700' }, color && { color }]}>{v}</Text>
  </View>
);


// ---------- Profit breakdown (tap the profit card) ----------
function ProfitBreakdown({ builds, parts = [], expenses = [], styles: s, onClose }) {
  const now = new Date();
  const [mode, setMode] = useState('month');
  const [y, setY] = useState(now.getFullYear());
  const [m, setM] = useState(now.getMonth());
  const all = builds
    .filter((b) => statusOf(b) === 'Sold')
    .map((b) => ({ b, r: buildProfit(b), t: new Date(b.soldAt || b.id) }));
  const inPeriod = ({ t }) => t.getFullYear() === y && (mode === 'year' || t.getMonth() === m);
  const inP = all.filter(inPeriod);
  // Parts sold on their own
  const pIn = partSales(parts, linkedPartIds(builds)).map((x) => ({ ...x, t: new Date(x.t) })).filter(inPeriod);
  const sum = (k) => [...inP, ...pIn].reduce((a, x) => a + x.r[k], 0);
  const from = mode === 'year' ? +new Date(y, 0, 1) : +new Date(y, m, 1);
  const to = mode === 'year' ? +new Date(y, 11, 31, 23, 59, 59) : +new Date(y, m + 1, 0, 23, 59, 59);
  const rev = sum('sp'), cost = sum('cost'), fees = sum('fee'), ship = sum('ship'), loss = sum('loss');
  const exp = expenseTotal(expenses, from, to);
  const profit = sum('profit') - exp;
  const margin = rev > 0 ? (profit / rev) * 100 : 0;
  const best = [...inP].sort((a, b) => b.r.profit - a.r.profit)[0];
  const dated = inP.filter(({ b }) => b.soldAt);
  const avgDays = dated.length ? dated.reduce((a, { b }) => a + Math.max(0, b.soldAt - b.id) / DAY, 0) / dated.length : null;

  const nb = mode === 'year' ? 12 : new Date(y, m + 1, 0).getDate();
  const bars = Array(nb).fill(0);
  [...inP, ...pIn].forEach(({ r, t }) => { bars[mode === 'year' ? t.getMonth() : t.getDate() - 1] += r.profit; });
  expenses.forEach((e) => charges(e, from, to).forEach((t) => { const d = new Date(t); bars[mode === 'year' ? d.getMonth() : d.getDate() - 1] -= n(e.amount); }));
  const hi = Math.max(0, ...bars), lo = Math.min(0, ...bars), span = hi - lo || 1, H = 110;

  const shift = (d) => {
    tick();
    if (mode === 'year') setY(y + d);
    else { const dt = new Date(y, m + d, 1); setY(dt.getFullYear()); setM(dt.getMonth()); }
  };
  const atEnd = mode === 'year' ? y >= now.getFullYear() : y > now.getFullYear() || (y === now.getFullYear() && m >= now.getMonth());
  const title = mode === 'year' ? String(y) : new Date(y, m, 1).toLocaleString('default', { month: 'long', year: 'numeric' });

  const sorted = [...inP].sort((a, b) => b.t - a.t);

  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <SheetHeader title="Profit" onDone={onClose} doneLabel="Done" styles={s} />
        <FormScroll contentContainerStyle={s.sheetBody}>
          <Segmented options={[['month', 'Month'], ['year', 'Year']]} value={mode} onChange={setMode} styles={s} />

          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 16 }}>
            <TouchableOpacity style={s.toolBtn} onPress={() => shift(-1)} accessibilityLabel="Previous period">
              <Icon name="chevron-left" size={16} color={P.text} />
            </TouchableOpacity>
            <Text style={s.sheetTitle}>{title}</Text>
            <TouchableOpacity style={[s.toolBtn, atEnd && { opacity: 0.35 }]} disabled={atEnd} onPress={() => shift(1)} accessibilityLabel="Next period">
              <Icon name="chevron" size={16} color={P.text} />
            </TouchableOpacity>
          </View>

          <View style={[s.hero, { paddingTop: 16 }]}>
            <Text style={s.heroL}>Net profit</Text>
            <Text style={[s.heroV, { color: profit < 0 ? P.neg : P.text }]}>{money(profit)}</Text>
            <Meta items={[`${margin.toFixed(1)}% margin`, `${inP.length} build${inP.length === 1 ? '' : 's'} sold`, pIn.length ? `${pIn.length} part${pIn.length === 1 ? '' : 's'} sold` : null].filter(Boolean)} styles={s} />
          </View>

          <Group styles={s} pad style={{ marginTop: 14, paddingVertical: 16 }}>
            <View style={{ flexDirection: 'row', height: H }}>
              <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: (hi / span) * H, height: StyleSheet.hairlineWidth, backgroundColor: P.line }} />
              {bars.map((v, i) => (
                <TouchableOpacity key={i} disabled={mode !== 'year'} style={{ flex: 1, marginHorizontal: mode === 'year' ? 3 : 1 }}
                  onPress={() => { tick(); setMode('month'); setM(i); }}>
                  <View style={{ position: 'absolute', left: 0, right: 0, top: ((v >= 0 ? hi - v : hi) / span) * H,
                    height: v ? Math.max(2, (Math.abs(v) / span) * H) : 0, backgroundColor: v < 0 ? P.neg : P.pos, borderRadius: 3 }} />
                </TouchableOpacity>
              ))}
            </View>
            <View style={{ flexDirection: 'row', marginTop: 6 }}>
              {bars.map((_, i) => (
                <Text key={i} style={[s.metaT, { flex: 1, fontSize: 10, textAlign: 'center' }]}>
                  {mode === 'year' ? 'JFMAMJJASOND'[i] : i % 5 === 0 ? i + 1 : ''}
                </Text>
              ))}
            </View>
            {mode === 'year' && <Text style={[s.cellD, { marginTop: 10 }]}>Tap a bar to open that month.</Text>}
          </Group>

          <Section title="Where it went" styles={s}>
            <Group styles={s} pad>
              <Line l="Revenue" v={money(rev)} styles={s} />
              <Line l="Parts cost" v={'-' + money(cost)} styles={s} />
              <Line l="Fees" v={'-' + money(fees)} styles={s} />
              <Line l="Shipping" v={'-' + money(ship)} styles={s} />
              <Line l="Refunds and losses" v={'-' + money(loss)} styles={s} />
              <Line l="Expenses and subscriptions" v={'-' + money(exp)} styles={s} />
              <View style={s.hr} />
              <Line l="Net profit" v={money(profit)} bold color={profit < 0 ? P.neg : P.pos} styles={s} />
            </Group>
          </Section>

          {inP.length > 0 && (
            <Section title="Highlights" styles={s}>
              <Group styles={s} pad>
                <Line l="Average profit per build" v={money(inP.reduce((a, x) => a + x.r.profit, 0) / inP.length)} styles={s} />
                {best && <Line l={`Best flip: ${best.b.name || 'Untitled build'}`} v={money(best.r.profit)} styles={s} />}
                {avgDays != null && <Line l="Average days to sell" v={avgDays.toFixed(1)} styles={s} />}
              </Group>
            </Section>
          )}

          {inP.length + pIn.length > 0 && (
            <Section title="By platform" styles={s}>
              <Group styles={s}>
                {Object.entries(
                  [...inP, ...pIn].reduce((acc, { b, p, r }) => {
                    const k = (b ? b.sell?.platform : p.sale?.platform) || 'Not set';
                    acc[k] = acc[k] || { count: 0, profit: 0 };
                    acc[k].count += 1;
                    acc[k].profit += r.profit;
                    return acc;
                  }, {})
                )
                  .sort((a, b) => b[1].profit - a[1].profit)
                  .map(([k, v]) => (
                    <View key={k} style={s.cell}>
                      <View style={{ flex: 1 }}>
                        <Text style={[s.cellT, k === 'Not set' && { color: P.sub }]}>{k}</Text>
                        <Text style={s.cellD}>{v.count} sold</Text>
                      </View>
                      <Text style={[s.amount, { color: v.profit < 0 ? P.neg : P.pos }]}>{signed(v.profit)}</Text>
                    </View>
                  ))}
              </Group>
            </Section>
          )}

          <Section title="Sold builds" detail={inP.length ? String(inP.length) : null} styles={s}>
            {inP.length === 0 ? (
              <Text style={s.emptyLine}>No builds sold this {mode}.</Text>
            ) : (
              <Group styles={s}>
                {sorted.map(({ b, r, t }) => (
                  <View key={b.id} style={s.cellTall}>
                    <View style={s.cellTop}>
                      <Text style={[s.cellT, { flex: 1 }]} numberOfLines={1}>{b.name || 'Untitled build'}</Text>
                      <Text style={[s.amount, { color: r.profit < 0 ? P.neg : P.pos }]}>{signed(r.profit)}</Text>
                    </View>
                    <Meta items={[t.toLocaleDateString('default', { month: 'short', day: 'numeric' })]} styles={s} />
                  </View>
                ))}
              </Group>
            )}
          </Section>

          {pIn.length > 0 && (
            <Section title="Parts sold" detail={String(pIn.length)} styles={s}>
              <Group styles={s}>
                {[...pIn].sort((a, b) => b.t - a.t).map(({ p, r, t }) => (
                  <View key={p.id} style={s.cellTall}>
                    <View style={s.cellTop}>
                      <Text style={[s.cellT, { flex: 1 }]} numberOfLines={1}>{p.name || 'Untitled part'}</Text>
                      <Text style={[s.amount, { color: r.profit < 0 ? P.neg : P.pos }]}>{signed(r.profit)}</Text>
                    </View>
                    <Meta items={[t.toLocaleDateString('default', { month: 'short', day: 'numeric' }), p.sale?.platform].filter(Boolean)} styles={s} />
                  </View>
                ))}
              </Group>
            </Section>
          )}
        </FormScroll>
      </SafeAreaView>
    </Modal>
  );
}

// ---------- Max offer calculator ----------
function MaxOffer({ prefs, fee: defaultFee, styles: s, onClose }) {
  const [sell, setSell] = useState('');
  const [fee, setFee] = useState(String(defaultFee?.fee ?? prefs.fee ?? ''));
  const [feeT, setFeeT] = useState(defaultFee?.feeType || prefs.feeType || '$');
  const [ship, setShip] = useState(String(prefs.shipping ?? ''));
  const [other, setOther] = useState('');
  const [tT, setTT] = useState('%');
  const [tV, setTV] = useState('20');
  const [ask, setAsk] = useState('');

  const sp = n(sell);
  const feeAmt = feeT === '%' ? (sp * n(fee)) / 100 : n(fee);
  const target = tT === '%' ? (sp * n(tV)) / 100 : n(tV);
  const costs = feeAmt + n(ship) + n(other);
  const max = sp - costs - target;
  const askProfit = sp - costs - n(ask);
  const money$ = (value, set, ph = '$0.00') => (
    <TextInput style={[s.input, s.num]} placeholder={ph} placeholderTextColor={P.faint} keyboardType="decimal-pad" value={value} onChangeText={set} />
  );
  const good = sp > 0 && max >= 0;

  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <SheetHeader title="Max offer" onDone={onClose} doneLabel="Done" styles={s} />
        <FormScroll contentContainerStyle={s.sheetBody} keyboardShouldPersistTaps="handled">
          <View style={[s.hero, { paddingTop: 4, paddingBottom: 18 }]}>
            <Text style={s.heroL}>Most you should pay</Text>
            <Text style={[s.heroV, { color: sp > 0 && max < 0 ? P.neg : P.text }]}>{sp > 0 ? money(Math.max(max, 0)) : '$0.00'}</Text>
            <Text style={s.cellD}>
              {sp <= 0 ? 'Enter what you expect to sell it for.' : max < 0 ? 'No offer reaches your target at these numbers.' : 'Pay more than this and you miss your target.'}
            </Text>
          </View>

          <Field label="Expected sell price" styles={s}>{money$(sell, setSell)}</Field>

          <View style={s.fieldRow}>
            <Field label="Fees" styles={s} style={{ flex: 1 }}>
              <View style={s.fieldRow}>
                <View style={{ flex: 1 }}>{money$(fee, setFee, feeT === '%' ? '0' : '$0.00')}</View>
                <Select compact value={feeT} options={[{ key: '$', label: 'Dollar amount ($)' }, { key: '%', label: 'Percent of sell price (%)' }]} selected={feeT} onPick={setFeeT} styles={s} align="right" />
              </View>
            </Field>
            <Field label="Shipping" styles={s} style={{ flex: 0.8 }}>{money$(ship, setShip)}</Field>
          </View>

          <Field label="Other costs" hint="Repairs, extra parts, cleaning." styles={s}>{money$(other, setOther)}</Field>

          <Field label="Your target" styles={s}>
            <View style={s.fieldRow}>
              <View style={{ flex: 1 }}>{money$(tV, setTV, '0')}</View>
              <Select compact value={tT === '%' ? '% margin' : '$ profit'} options={[{ key: '%', label: 'Profit margin (%)' }, { key: '$', label: 'Profit in dollars ($)' }]} selected={tT} onPick={setTT} styles={s} align="right" />
            </View>
          </Field>

          <Group styles={s} pad style={{ marginTop: 6 }}>
            <Line l="Sell price" v={money(sp)} styles={s} />
            <Line l="Fees" v={'-' + money(feeAmt)} styles={s} />
            <Line l="Shipping" v={'-' + money(n(ship))} styles={s} />
            <Line l="Other costs" v={'-' + money(n(other))} styles={s} />
            <Line l="Your target profit" v={'-' + money(target)} styles={s} />
            <View style={s.hr} />
            <Line l="Max offer" v={sp > 0 ? money(Math.max(max, 0)) : '$0.00'} bold color={good ? P.pos : sp > 0 ? P.neg : null} styles={s} />
          </Group>

          <Section title="Check their price" styles={s}>
            <Field label="Their asking price" styles={s}>{money$(ask, setAsk)}</Field>
            {n(ask) > 0 && sp > 0 && (
              <Group styles={s} pad>
                <Line l="Profit at their price" v={money(askProfit)} bold color={askProfit < 0 ? P.neg : P.pos} styles={s} />
                <Line l="Margin" v={((askProfit / sp) * 100).toFixed(1) + '%'} styles={s} />
                <Text style={[s.cellD, { marginTop: 4, marginBottom: 4 }]}>
                  {n(ask) <= max ? 'Under your max. Good deal.' : `Counter at ${money(Math.max(max, 0))} or lower.`}
                </Text>
              </Group>
            )}
          </Section>
        </FormScroll>
      </SafeAreaView>
    </Modal>
  );
}

// ---------- Build details: test checklist + photos ----------
function DetailsTab({ b, setB, styles: s }) {
  const checks = b.checks || {};
  const done = CHECKLIST.filter((_, i) => checks[i]).length;
  const photos = b.photos || [];
  const [view, setView] = useState(null);

  const toggle = (i) => {
    tick();
    setB((p) => ({ ...p, checks: { ...(p.checks || {}), [i]: !(p.checks || {})[i] } }));
  };
  const add = async (camera) => {
    if (!ImagePicker) return Alert.alert('Photos need expo-image-picker', 'Add expo-image-picker to your Snack dependencies, then try again.');
    try {
      let res;
      if (camera) {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) return Alert.alert('Camera is off', 'Allow camera access in the iPhone Settings app.');
        res = await ImagePicker.launchCameraAsync({ quality: 0.6 });
      } else {
        res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, quality: 0.6 });
      }
      if (res.canceled) return;
      const saved = res.assets.map((a, i) => keepPhoto(a.uri, i));
      setB((p) => ({ ...p, photos: [...(p.photos || []), ...saved] }));
    } catch (e) {
      Alert.alert('Could not add photo', String(e.message || e));
    }
  };
  const remove = (f) => {
    Alert.alert('Delete photo?', 'This removes the photo from this build.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => {
          try { if (FS && !/^(file|http|ph|content):/.test(f)) new FS.File(FS.Paths.document, f).delete(); } catch (e) {}
          setB((p) => ({ ...p, photos: (p.photos || []).filter((x) => x !== f) }));
          setView(null);
        } },
    ]);
  };
  const tracking = String(b.trackingNumber || '').trim();
  const trackingUrl = tracking ? `https://www.17track.net/en?nums=${encodeURIComponent(tracking)}` : '';
  const openTracking = async () => {
    if (!trackingUrl) return;
    try {
      await Linking.openURL(trackingUrl);
    } catch (e) {
      Alert.alert('Could not open tracking', 'Check the tracking number and try again.');
    }
  };

  return (
    <FormScroll contentContainerStyle={s.sheetBody} keyboardShouldPersistTaps="handled">
      <Section title="Test checklist" detail={done === CHECKLIST.length ? 'Ready to list' : `${done} of ${CHECKLIST.length}`} styles={s}>
        <Group styles={s}>
          {CHECKLIST.map((label, i) => (
            <TouchableOpacity key={label} style={s.cell} activeOpacity={0.6} onPress={() => toggle(i)} accessibilityRole="checkbox" accessibilityState={{ checked: !!checks[i] }}>
              <View style={[s.check, checks[i] && s.checkOn]}>
                {checks[i] && <Icon name="check" size={14} color="#fff" />}
              </View>
              <Text style={[s.cellT, { flex: 1 }, checks[i] && { color: P.sub }]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </Group>
      </Section>

      <View style={{ height: 18 }} />
      <Field label="Test notes" hint="Temps, benchmark scores, serials." styles={s}>
        <TextInput style={[s.input, s.multi]} multiline value={b.testNotes || ''} onChangeText={(t) => setB((p) => ({ ...p, testNotes: t }))} />
      </Field>

      <Field label="System serial number" styles={s}>
        <View style={s.fieldRow}>
          <TextInput
            style={[s.input, { flex: 1 }]}
            placeholder="Optional"
            placeholderTextColor={P.faint}
            autoCapitalize="characters"
            value={b.serialNumber || ''}
            onChangeText={(t) => setB((p) => ({ ...p, serialNumber: t }))}
          />
          {!!b.serialNumber && (
            <TouchableOpacity style={[s.copyBtn, { alignSelf: 'center' }]} onPress={() => copyText(b.serialNumber, 'Serial number')}>
              <Text style={s.copyT}>Copy</Text>
            </TouchableOpacity>
          )}
        </View>
      </Field>

      <Field label="Tracking number" styles={s}>
        <View style={s.fieldRow}>
          <TextInput
            style={[s.input, { flex: 1 }]}
            placeholder="Carrier tracking number"
            placeholderTextColor={P.faint}
            autoCapitalize="characters"
            value={b.trackingNumber || ''}
            onChangeText={(t) => setB((p) => ({ ...p, trackingNumber: t }))}
          />
          {!!tracking && (
            <TouchableOpacity style={[s.copyBtn, { alignSelf: 'center' }]} onPress={() => copyText(tracking, 'Tracking number')}>
              <Text style={s.copyT}>Copy</Text>
            </TouchableOpacity>
          )}
        </View>
        {!!tracking && (
          <TouchableOpacity onPress={openTracking} hitSlop={8} style={{ marginTop: 8, paddingHorizontal: 2 }}>
            <Text style={s.cellLink}>Track package</Text>
          </TouchableOpacity>
        )}
      </Field>

      <Section title="Photos" detail={photos.length ? String(photos.length) : null} styles={s}>
        <View style={s.fieldRow}>
          <Button label="Take photo" kind="secondary" onPress={() => add(true)} styles={s} style={{ flex: 1 }} />
          <Button label="Choose photos" kind="secondary" onPress={() => add(false)} styles={s} style={{ flex: 1 }} />
        </View>
        {photos.length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
            {photos.map((f) => (
              <TouchableOpacity key={f} onPress={() => setView(f)} accessibilityLabel="Open photo">
                <Image source={{ uri: photoUri(f) }} style={s.photo} />
              </TouchableOpacity>
            ))}
          </View>
        )}
      </Section>

      {view && (
        <Modal animationType="fade" onRequestClose={() => setView(null)}>
          <SafeAreaView style={{ flex: 1, backgroundColor: '#000' }}>
            <Image source={{ uri: photoUri(view) }} style={{ flex: 1 }} resizeMode="contain" />
            <View style={{ flexDirection: 'row', gap: 10, padding: 16 }}>
              <TouchableOpacity style={[s.btn, { flex: 1, backgroundColor: '#2A2F36' }]} onPress={() => setView(null)}>
                <Text style={[s.btnT, { color: '#fff' }]}>Close</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[s.btn, { flex: 1, backgroundColor: P.neg }]} onPress={() => remove(view)}>
                <Text style={[s.btnT, { color: '#fff' }]}>Delete photo</Text>
              </TouchableOpacity>
            </View>
          </SafeAreaView>
        </Modal>
      )}
    </FormScroll>
  );
}

// ---- Import from the Windows desktop app's spreadsheet export ----
const OLD_CATS = { cpu: 'CPU', cooler: 'Cooler', mobo: 'MOBO', ram: 'RAM', storage: 'Storage', gpu: 'GPU', psu: 'PSU', case: 'Case', other: 'Etc.' };
const oldCat = (c) => OLD_CATS[String(c || '').trim().toLowerCase()] || 'Etc.';
const PM_SUMMARY_LABELS = ['total cost', 'extra costs', 'shipping out', 'listed price', 'sold price', 'profit'];
const pmNum = (v) => { const x = parseFloat(v); return Number.isFinite(x) ? x : null; };
const pmStr = (v) => { const x = pmNum(v); return x == null || x === 0 ? '' : String(Math.round(x * 100) / 100); };
const pmStamp = (v) => {
  if (v instanceof Date) return +v;
  if (typeof v === 'number' && v > 20000 && v < 80000) return +new Date(1899, 11, 30 + Math.floor(v), 12); // Excel date number
  const m = String(v == null ? '' : v).match(/(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  return m ? +new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 12), +(m[5] || 0), +(m[6] || 0)) : null;
};
const pmTable = (rows) => {
  if (!rows || !rows.length) return [];
  const head = rows[0].map((h) => String(h == null ? '' : h).trim());
  return rows.slice(1).filter((r) => r.some((x) => x != null && x !== '')).map((r) => {
    const o = {};
    head.forEach((h, i) => { o[h] = r[i] == null ? null : r[i]; });
    return o;
  });
};
// The app has one slot per category, so a second part in the same category goes into Etc.
function pmAddSlot(parts, cat, name, price) {
  const cur = parts[cat];
  if (!cur) { parts[cat] = { name, price: pmStr(price) }; return; }
  if (cat !== 'Etc.') return pmAddSlot(parts, 'Etc.', name, price);
  parts['Etc.'] = { name: [cur.name, name].filter(Boolean).join(' + '), price: pmStr((pmNum(cur.price) || 0) + (price || 0)) };
}

// sheets = { 'Builds Summary': [[...rows]], 'Builds Detail': [[...]], 'Parts Inventory': [[...]] }
function parseDesktopExport(sheets) {
  const notes = [];
  const builds = [];
  const byName = {};

  pmTable(sheets['Builds Summary']).forEach((r) => {
    const name = String(r['Name'] || '').trim();
    if (!name) return;
    const listed = pmNum(r['Listed Price']) || 0;
    const sold = pmNum(r['Sell Price']) || 0;
    const st = String(r['Status'] || '').toLowerCase();
    const status = st === 'sold' ? 'Sold' : st === 'listed' ? 'Listed' : st.includes('progress') ? 'In progress' : listed > 0 ? 'Listed' : 'In progress';
    const created = pmStamp(r['Created']) || Date.now();
    const soldAt = status === 'Sold' ? pmStamp(r['Sold On']) : null;
    if (status === 'Sold' && !soldAt) notes.push(`"${name}" is sold but has no sold date, so it counts in the month it was created.`);
    const b = {
      id: created + (pmNum(r['ID']) || 0),
      name,
      status,
      parts: {},
      sell: { price: pmStr(sold || listed), fee: '', feeType: '$', shipping: pmStr(r['Shipping Out']), loss: '' },
      soldAt,
      listedAt: null,
      updatedAt: created,
      testNotes: [status === 'Sold' && r['Buyer'] ? `Sold via ${r['Buyer']}.` : '', r['Notes']].filter(Boolean).join('\n'),
    };
    builds.push(b);
    byName[name] = b;
  });

  // Builds Detail: one block per build (header row ends in "Price | Market"), then its parts, then totals
  let cur = null, lastCat = 'Etc.';
  (sheets['Builds Detail'] || []).forEach((row) => {
    const [a, nm, price, market] = row;
    if (price === 'Price' && market === 'Market') {
      const title = String(a || '').trim();
      cur = byName[title] || null;
      lastCat = 'Etc.';
      if (!cur) notes.push(`Parts for "${title}" were skipped because that build isn't in Builds Summary.`);
      return;
    }
    if (!cur) return;
    const label = String(a == null ? '' : a).trim().toLowerCase();
    if (PM_SUMMARY_LABELS.includes(label)) {
      if (label === 'extra costs') cur.sell.fee = pmStr(price);
      if (label === 'shipping out' && !cur.sell.shipping) cur.sell.shipping = pmStr(price);
      return;
    }
    const partName = String(nm == null ? '' : nm).trim();
    if (!partName && pmNum(price) == null) return;
    const cat = label ? oldCat(a) : lastCat;
    lastCat = cat;
    pmAddSlot(cur.parts, cat, partName, pmNum(price));
  });

  const inventory = [];
  pmTable(sheets['Parts Inventory']).forEach((r) => {
    const name = String(r['Name'] || '').trim();
    if (!name) return;
    const st = String(r['Status'] || '').toLowerCase();
    const item = {
      id: (pmStamp(r['Added']) || Date.now()) + (pmNum(r['ID']) || 0),
      name,
      category: oldCat(r['Category']),
      quantity: String(pmNum(r['Qty']) || 1),
      buy_price: pmStr(r['Buy Price']),
      status: st === 'sold' ? 'Sold' : st === 'assigned' ? 'In Build' : st === 'listed' ? 'Listed' : 'In Stock',
      notes: r['Notes'] ? String(r['Notes']) : '',
    };
    inventory.push(item);
    const b = byName[String(r['Assigned To'] || '').trim()];
    const slot = b && Object.values(b.parts).find((p) => !p.partId && p.name.toLowerCase() === name.toLowerCase());
    if (slot) slot.partId = item.id;
  });

  return { builds, inventory, notes };
}

// mode: 'merge' keeps what's already in the app (re-importing never duplicates), 'replace' starts over
function applyImport(data, parsed, mode) {
  const keepB = mode === 'replace' ? [] : data.builds || [];
  const keepI = mode === 'replace' ? [] : data.inventory || [];
  const haveB = new Set(keepB.map((b) => b.id));
  const haveI = new Set(keepI.map((p) => p.id));
  const builds = [...keepB];
  parsed.builds.filter((b) => !haveB.has(b.id)).sort((a, b) => a.id - b.id).forEach((b) => builds.push({ ...b, sku: generateSku(b, builds, new Date(b.id)) }));
  const inventory = [...keepI, ...parsed.inventory.filter((p) => !haveI.has(p.id))];
  return { ...data, builds, inventory };
}

// ---- CSV export for taxes ----
function rangeFor(key) {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  const r = (a, b, label) => ({ from: +a, to: Math.min(+b, Date.now()), label });
  if (key === 'month') return r(new Date(y, m, 1), new Date(y, m + 1, 0, 23, 59, 59), 'this-month');
  if (key === 'lastmonth') return r(new Date(y, m - 1, 1), new Date(y, m, 0, 23, 59, 59), 'last-month');
  if (key === 'lastyear') return r(new Date(y - 1, 0, 1), new Date(y - 1, 11, 31, 23, 59, 59), String(y - 1));
  if (key === 'all') return r(new Date(2000, 0, 1), new Date(), 'all-time');
  return r(new Date(y, 0, 1), new Date(y, 11, 31, 23, 59, 59), String(y));
}
const RANGE_LABELS = { month: 'This month', lastmonth: 'Last month', year: 'This year', lastyear: 'Last year', all: 'All time' };
const csvCell = (v) => { const t = v == null ? '' : String(v); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
const csvRow = (a) => a.map(csvCell).join(',');
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const TAX_EXPENSE_LINES = {
  Advertising: 'Schedule C line 8 - Advertising',
  'Bank / payment fees': 'Schedule C line 27a - Other expenses: bank/payment fees',
  Tools: 'Schedule C line 22 - Supplies (tools)',
  Supplies: 'Schedule C line 22 - Supplies',
  'Shipping supplies': 'Schedule C line 27a - Other expenses: shipping supplies',
  Software: 'Schedule C line 18 - Office expense (software)',
  Subscription: 'Schedule C line 18 - Office expense (subscriptions)',
  'Fuel / travel': 'Schedule C lines 9/24a - Car and truck or travel (review)',
  Insurance: 'Schedule C line 15 - Insurance',
  'Professional services': 'Schedule C line 17 - Legal and professional services',
  'Office expense': 'Schedule C line 18 - Office expense',
  'Repairs & maintenance': 'Schedule C line 21 - Repairs and maintenance',
  'Taxes & licenses': 'Schedule C line 23 - Taxes and licenses',
  Utilities: 'Schedule C line 25 - Utilities',
  Meals: 'Schedule C line 24b - Deductible meals (review limits)',
  Other: 'Schedule C line 27a - Other expenses (review)',
};

function taxExpenseLine(category) {
  return TAX_EXPENSE_LINES[category] || TAX_EXPENSE_LINES.Other;
}

function buildCsv(data, range) {
  const { from, to } = rangeFor(range);
  const rows = [
    csvRow(['COMPUTER SALES BUSINESS TAX BOOKKEEPING REPORT']),
    csvRow(['Period', rangeFor(range).label]),
    csvRow(['Prepared', iso(Date.now())]),
    csvRow(['Important', 'Bookkeeping support only; review classification, basis, depreciation, mileage, meals, inventory, and filing method with a qualified tax professional.']),
    '',
  ];
  const sold = (data.builds || [])
    .filter((b) => statusOf(b) === 'Sold')
    .map((b) => ({ b, r: buildProfit(b), t: b.soldAt || b.id }))
    .filter((x) => x.t >= from && x.t <= to)
    .sort((a, b) => a.t - b.t);
  const sales = { gross: 0, cost: 0, fee: 0, ship: 0, loss: 0, profit: 0 };
  rows.push(csvRow(['SALES AND COST OF GOODS SOLD']));
  rows.push(csvRow(['Date sold', 'SKU', 'Build', 'Sold on', 'Gross receipts', 'COGS - parts', 'Platform/payment fees', 'Shipping/fulfillment', 'Refunds/losses', 'Build profit']));
  sold.forEach(({ b, r, t }) => {
    rows.push(csvRow([iso(t), b.sku, b.name, b.sell?.platform || '', r.sp.toFixed(2), r.cost.toFixed(2), r.fee.toFixed(2), r.ship.toFixed(2), r.loss.toFixed(2), r.profit.toFixed(2)]));
    sales.gross += r.sp;
    sales.cost += r.cost;
    sales.fee += r.fee;
    sales.ship += r.ship;
    sales.loss += r.loss;
    sales.profit += r.profit;
  });
  // Parts sold on their own
  partSales(data.inventory || [], linkedPartIds(data.builds))
    .filter((x) => x.t >= from && x.t <= to)
    .sort((a, b) => a.t - b.t)
    .forEach(({ p, r, t }) => {
      rows.push(csvRow([iso(t), '', p.name, p.sale?.platform || '', r.sp.toFixed(2), r.cost.toFixed(2), r.fee.toFixed(2), r.ship.toFixed(2), r.loss.toFixed(2), r.profit.toFixed(2)]));
      sales.gross += r.sp;
      sales.cost += r.cost;
      sales.fee += r.fee;
      sales.ship += r.ship;
      sales.profit += r.profit;
    });
  rows.push(csvRow(['TOTAL', '', '', '', sales.gross.toFixed(2), sales.cost.toFixed(2), sales.fee.toFixed(2), sales.ship.toFixed(2), sales.loss.toFixed(2), sales.profit.toFixed(2)]), '');

  rows.push(csvRow(['OPERATING EXPENSES']));
  rows.push(csvRow(['Date', 'Name', 'App category', 'Suggested Schedule C treatment', 'Amount', 'Repeats', 'Build']));
  const lines = [];
  (data.expenses || []).forEach((e) => charges(e, from, to).forEach((t) => lines.push({ t, e })));
  const expenseTotals = {};
  lines.sort((a, b) => a.t - b.t).forEach(({ t, e }) => {
    const amount = n(e.amount);
    const category = e.category || 'Other';
    rows.push(csvRow([iso(t), e.name, category, taxExpenseLine(category), amount.toFixed(2), FREQ[e.recurring || 'none'], e.buildName || '']));
    expenseTotals[category] = (expenseTotals[category] || 0) + amount;
  });
  const expTotal = Object.values(expenseTotals).reduce((a, v) => a + v, 0);
  rows.push(csvRow(['TOTAL', '', '', '', expTotal.toFixed(2)]), '');

  rows.push(csvRow(['SCHEDULE C-ORIENTED SUMMARY']));
  rows.push(csvRow(['Concept', 'Amount', 'Suggested line / treatment']));
  rows.push(csvRow(['Gross receipts from sold builds', sales.gross.toFixed(2), 'Schedule C line 1 - Gross receipts or sales']));
  rows.push(csvRow(['Returns/refunds/losses recorded against sales', sales.loss.toFixed(2), 'Review whether treated as returns/allowances or other expense']));
  rows.push(csvRow(['Cost of goods sold - parts in sold builds', sales.cost.toFixed(2), 'Schedule C Part III - Cost of goods sold']));
  rows.push(csvRow(['Gross profit before operating expenses', (sales.gross - sales.loss - sales.cost).toFixed(2), 'Schedule C line 7 - Gross income']));
  rows.push(csvRow(['Platform/payment fees', sales.fee.toFixed(2), TAX_EXPENSE_LINES['Bank / payment fees']]));
  rows.push(csvRow(['Shipping/fulfillment on sold builds', sales.ship.toFixed(2), TAX_EXPENSE_LINES['Shipping supplies']]));
  Object.keys(expenseTotals).sort().forEach((category) => rows.push(csvRow([`Operating expense - ${category}`, expenseTotals[category].toFixed(2), taxExpenseLine(category)])));
  rows.push(csvRow(['Total operating expenses including sale fees/shipping', (expTotal + sales.fee + sales.ship).toFixed(2), 'Review classification before filing']));
  rows.push(csvRow(['Book profit after recorded expenses', (sales.gross - sales.loss - sales.cost - expTotal - sales.fee - sales.ship).toFixed(2), 'Not a completed tax return']));
  rows.push('');

  rows.push(csvRow(['INVENTORY AND BASIS (NOT AUTOMATICALLY EXPENSED)']));
  rows.push(csvRow(['Added date', 'Item', 'Category', 'Status', 'Quantity', 'Unit cost', 'Extended cost', 'Treatment note']));
  (data.inventory || []).filter((p) => addedAt(p) >= from && addedAt(p) <= to).sort((a, b) => addedAt(a) - addedAt(b)).forEach((p) => {
    const qty = n(p.quantity) || 1;
    const unit = n(p.buy_price);
    rows.push(csvRow([iso(addedAt(p)), p.name, p.category || 'Etc.', p.status || 'In Stock', qty, unit.toFixed(2), (qty * unit).toFixed(2), 'Inventory basis; generally flows to COGS when sold, subject to accounting method']));
  });
  rows.push('');
  rows.push(csvRow(['DATA REVIEW FLAGS']));
  rows.push(csvRow(['Check', 'Details']));
  if (sold.some(({ b }) => !b.soldAt)) rows.push(csvRow(['Missing sale date', 'One or more sold builds use the build creation date as a fallback.']));
  if ((data.inventory || []).some((p) => p.status === 'Sold' && !n(p.sell_price))) rows.push(csvRow(['Inventory sold separately', 'Sold inventory items without a sale price need separate revenue records.']));
  if (lines.some(({ e }) => e.category === 'Fuel / travel')) rows.push(csvRow(['Mileage/travel review', 'Fuel/travel expenses may require mileage, business purpose, and substantiation.']));
  if (lines.some(({ e }) => e.category === 'Meals')) rows.push(csvRow(['Meals review', 'Deductibility and limits vary; retain receipts and business purpose.']));
  rows.push(csvRow(['Tax professional review', 'Confirm entity type, accounting method, inventory method, depreciation, home office, mileage, and Schedule SE implications.']));
  return rows.join('\n');
}

// ---- Backups ----
// Daily copies live in the app's documents folder; the newest 7 are kept.
const backupDir = () => (FS ? new FS.Directory(FS.Paths.document, 'backups') : null);
function writeAutoBackup(data) {
  try {
    const dir = backupDir();
    if (!dir) return false;
    if (!dir.exists) dir.create({ intermediates: true });
    const f = new FS.File(dir, `backup-${dateInput(new Date())}.json`);
    if (f.exists) f.delete();
    f.create();
    f.writeSync(JSON.stringify(data));
    listAutoBackups().slice(7).forEach((b) => { try { b.file.delete(); } catch (e) {} });
    return true;
  } catch (e) {
    return false;
  }
}
function listAutoBackups() {
  try {
    const dir = backupDir();
    if (!dir || !dir.exists) return [];
    return dir
      .list()
      .map((x) => ({ uri: x.uri, m: String(x.uri).match(/backup-(\d{4}-\d{2}-\d{2})\.json$/) }))
      .filter((x) => x.m)
      .map((x) => ({ file: new FS.File(x.uri), day: x.m[1] }))
      .sort((a, b) => b.day.localeCompare(a.day));
  } catch (e) {
    return [];
  }
}

async function shareCsv(csv, label) {
  try {
    const f = new FS.File(FS.Paths.cache, `build-manager-${label}.csv`);
    if (f.exists) f.delete();
    f.create();
    f.writeSync(csv);
    await Share.share({ url: f.uri });
  } catch (e) {
    await Share.share({ message: csv });
  }
}

// ---- Subscription reminders: a notification at 9 AM the day before each charge ----
if (Notifications) Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});
async function syncReminders(expenses, on) {
  try {
    if (!Notifications) return;
    await Notifications.cancelAllScheduledNotificationsAsync();
    if (!on) return;
    const perm = await Notifications.getPermissionsAsync();
    if (!perm.granted) return;
    const now = Date.now();
    const items = [];
    expenses.forEach((e) => {
      if (!e.recurring || e.recurring === 'none' || e.ended) return;
      charges(e, now, now + 75 * DAY).forEach((t) => {
        const d = new Date(t);
        d.setDate(d.getDate() - 1);
        d.setHours(9, 0, 0, 0);
        if (+d > now) items.push({ when: d, e });
      });
    });
    for (const { when, e } of items.sort((a, b) => a.when - b.when).slice(0, 50)) {
      await Notifications.scheduleNotificationAsync({
        content: { title: 'Subscription charges tomorrow', body: `${e.name || 'Subscription'}: ${money(n(e.amount))}` },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: when },
      });
    }
  } catch (err) {}
}

function ExpenseRow({ e, styles: s, onPress }) {
  const rec = e.recurring && e.recurring !== 'none';
  const next = rec && !e.ended ? charges(e, Date.now(), Date.now() + 400 * DAY)[0] : null;
  const bits = [
    e.category,
    rec ? FREQ[e.recurring] : fmtDate(e.date),
    rec ? (e.ended ? { text: 'Cancelled ' + fmtDate(e.ended), tone: 'faint' } : next ? 'Next ' + fmtDate(next) : null) : null,
    e.buildName ? 'For ' + e.buildName : null,
  ];
  return (
    <TouchableOpacity activeOpacity={0.6} style={s.cellTall} onPress={onPress}>
      <View style={s.cellTop}>
        <Text style={[s.cellT, { flex: 1 }]} numberOfLines={1}>{e.name || 'Untitled expense'}</Text>
        <Text style={s.amount}>{'-' + money(n(e.amount))}</Text>
      </View>
      <Meta items={bits} styles={s} />
    </TouchableOpacity>
  );
}

function ExpenseEditor({ rec, builds, dark, styles: s, onSave, onDelete, onClose }) {
  const [r, setR] = useState({ name: '', category: 'Supplies', recurring: 'none', date: noon(new Date()), ...rec, amount: rec.amount == null ? '' : String(rec.amount) });
  const [dtext, setDtext] = useState(new Date(r.date).toISOString().slice(0, 10));
  const isRec = r.recurring !== 'none';
  const recentBuilds = [...builds].sort((a, b) => (b.updatedAt || b.id || 0) - (a.updatedAt || a.id || 0)).slice(0, 12);

  const save = () => {
    if (n(r.amount) <= 0) return Alert.alert('Enter an amount', 'The expense needs an amount above $0.');
    onSave({ ...r, amount: n(r.amount) });
  };
  const confirm = (title, msg, label, fn) =>
    Alert.alert(title, msg, [{ text: 'Cancel', style: 'cancel' }, { text: label, style: 'destructive', onPress: fn }]);

  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <SheetHeader title={r.id ? 'Edit expense' : 'New expense'} onCancel={onClose} onDone={save} styles={s} />
        <FormScroll contentContainerStyle={s.sheetBody} keyboardShouldPersistTaps="handled">
          <Field label="Name" styles={s}>
            <TextInput style={s.input} placeholder="Thermal paste, tape gun, Adobe..." placeholderTextColor={P.faint} value={r.name} onChangeText={(t) => setR({ ...r, name: t })} />
          </Field>
          <View style={s.fieldRow}>
            <Field label="Amount" styles={s} style={{ flex: 1 }}>
              <TextInput style={[s.input, s.num]} placeholder="$0.00" placeholderTextColor={P.faint} keyboardType="decimal-pad" value={r.amount} onChangeText={(t) => setR({ ...r, amount: t })} />
            </Field>
            <Field label="Category" styles={s} style={{ flex: 1.3 }}>
              <Select value={r.category} options={EXP_CATS.map((c) => ({ key: c, label: c }))} selected={r.category} onPick={(k) => setR({ ...r, category: k })} styles={s} align="right" />
            </Field>
          </View>

          <Field label="Repeats" styles={s}>
            <Select value={FREQ[r.recurring]} options={Object.keys(FREQ).map((k) => ({ key: k, label: FREQ[k] }))} selected={r.recurring}
              onPick={(k) => setR({ ...r, recurring: k, ended: k === 'none' ? null : r.ended })} styles={s} />
          </Field>

          <Field label={isRec ? 'First charged on' : 'Date bought'} styles={s}>
            {DateTimePicker ? (
              <DateTimePicker value={new Date(r.date)} mode="date" display="compact" themeVariant={dark ? 'dark' : 'light'}
                style={{ alignSelf: 'flex-start' }} onChange={(_, d) => d && setR({ ...r, date: noon(d) })} />
            ) : (
              <TextInput style={s.input} placeholder="YYYY-MM-DD" placeholderTextColor={P.faint} value={dtext} autoCorrect={false}
                onChangeText={(t) => { setDtext(t); if (/^\d{4}-\d{2}-\d{2}$/.test(t)) setR({ ...r, date: noon(new Date(t + 'T12:00:00')) }); }} />
            )}
          </Field>

          <Field label="Build (optional)" styles={s}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {[{ id: null, name: 'None' }, ...recentBuilds].map((b) => {
                const on = (r.buildId || null) === b.id;
                return (
                  <TouchableOpacity key={String(b.id)} style={[s.chip, on && s.chipOn]}
                    onPress={() => { tick(); setR({ ...r, buildId: b.id, buildName: b.id ? b.name || 'Untitled build' : null }); }}>
                    <Text style={[s.chipT, on && s.chipTOn]}>{b.name || 'Untitled build'}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </Field>

          <Field label="Note" styles={s}>
            <TextInput style={[s.input, s.multi]} multiline value={r.note || ''} onChangeText={(t) => setR({ ...r, note: t })} />
          </Field>

          {r.id ? (
            <Group styles={s} style={{ marginTop: 12 }}>
              {isRec && r.id && !r.ended && (
                <Row title="Cancel subscription" detail="Stops counting from today. Past charges stay." onPress={() => confirm('Cancel subscription?', 'It stops counting as an expense from today. Past charges stay in your history.', 'Cancel it', () => setR({ ...r, ended: noon(new Date()) }))} tone="link" styles={s} />
              )}
              {isRec && r.ended && (
                <Row title="Resume subscription" detail={'Cancelled ' + fmtDate(r.ended)} onPress={() => setR({ ...r, ended: null })} tone="link" styles={s} />
              )}
              {r.id && (
                <Row title="Delete expense" onPress={() => confirm('Delete expense?', isRec ? 'All of its past and future charges will be removed from your numbers.' : "This can't be undone.", 'Delete', () => onDelete(r.id))} tone="danger" styles={s} />
              )}
            </Group>
          ) : null}
        </FormScroll>
      </SafeAreaView>
    </Modal>
  );
}

function Financials({ builds, parts = [], expenses = [], onProfit, onExpense, styles: s }) {
  const t = { rev: 0, cost: 0, fees: 0, ship: 0, profit: 0, sold: [], tied: 0, proj: 0 };
  builds.forEach((b) => {
    const r = buildProfit(b);
    if (statusOf(b) === 'Sold') {
      t.sold.push({ b, r });
      t.rev += r.sp;
      t.cost += r.cost;
      t.fees += r.fee;
      t.ship += r.ship;
      t.profit += r.profit;
    } else {
      t.tied += r.cost;
      if (r.sp > 0) t.proj += r.profit;
    }
  });
  const partsSold = partSales(parts, linkedPartIds(builds)).sort((a, b) => b.t - a.t);
  partsSold.forEach(({ r }) => {
    t.rev += r.sp;
    t.cost += r.cost;
    t.fees += r.fee;
    t.ship += r.ship;
    t.profit += r.profit;
  });

  const expAll = expenseTotal(expenses, 0, Date.now());
  const lossAll = t.sold.reduce((a, { r }) => a + r.loss, 0);
  const net = t.profit - expAll;
  const margin = t.rev > 0 ? (net / t.rev) * 100 : 0;
  const subs = expenses.filter((e) => e.recurring && e.recurring !== 'none');
  const once = expenses.filter((e) => !e.recurring || e.recurring === 'none').sort((a, b) => b.date - a.date);
  const monthlySubs = subs.filter((e) => !e.ended).reduce((a, e) => a + n(e.amount) * PER_MONTH[e.recurring], 0);
  const mk = (d) => new Date(d).toLocaleString('default', { month: 'long', year: 'numeric' });
  const soldSorted = [...t.sold].sort((a, b) => (b.b.soldAt || b.b.id) - (a.b.soldAt || a.b.id));

  return (
    <ScrollView contentContainerStyle={s.page}>
      <TouchableOpacity activeOpacity={0.7} onPress={onProfit} style={s.hero}>
        <Text style={s.heroL}>Net profit, all time</Text>
        <Text style={[s.heroV, { color: net < 0 ? P.neg : P.text }]}>{money(net)}</Text>
        <View style={s.statRow}>
          <Stat label="Margin" value={margin.toFixed(1) + '%'} styles={s} />
          <Stat label={partsSold.length ? 'Sold' : 'Builds sold'} value={partsSold.length ? `${t.sold.length} build${t.sold.length === 1 ? '' : 's'}, ${partsSold.length} part${partsSold.length === 1 ? '' : 's'}` : `${t.sold.length} of ${builds.length}`} styles={s} />
          <Stat label="Revenue" value={money(t.rev)} styles={s} />
        </View>
        <Text style={s.heroLink}>Breakdown by month</Text>
      </TouchableOpacity>

      <Section title="Where it went" styles={s}>
        <Group styles={s} pad>
          <Line l="Revenue" v={money(t.rev)} styles={s} />
          <Line l="Parts cost" v={'-' + money(t.cost)} styles={s} />
          <Line l="Fees" v={'-' + money(t.fees)} styles={s} />
          <Line l="Shipping" v={'-' + money(t.ship)} styles={s} />
          <Line l="Refunds and losses" v={'-' + money(lossAll)} styles={s} />
          <Line l="Expenses and subscriptions" v={'-' + money(expAll)} styles={s} />
          <View style={s.hr} />
          <Line l="Net profit" v={money(net)} bold color={net < 0 ? P.neg : P.pos} styles={s} />
        </Group>
      </Section>

      <Section title="Unsold builds" styles={s}>
        <Group styles={s} pad>
          <Line l="Money tied up in parts" v={money(t.tied)} styles={s} />
          <Line l="Profit if they sell at list price" v={money(t.proj)} styles={s} />
        </Group>
      </Section>

      <Section title="Subscriptions" detail={subs.length ? `${money(monthlySubs)} a month` : null} styles={s}>
        {subs.length === 0 ? (
          <Text style={s.emptyLine}>None yet. Add an expense and set it to repeat.</Text>
        ) : (
          <Group styles={s}>{subs.map((e) => <ExpenseRow key={e.id} e={e} styles={s} onPress={() => onExpense(e)} />)}</Group>
        )}
      </Section>

      <Section title="Expenses" action="Add" onAction={() => onExpense(null)} styles={s}>
        {once.length === 0 ? (
          <Text style={s.emptyLine}>No one-time expenses yet.</Text>
        ) : (
          once.map((e, i) => {
            const startsMonth = i === 0 || mk(once[i - 1].date) !== mk(e.date);
            if (!startsMonth) return null;
            const month = once.filter((x) => mk(x.date) === mk(e.date));
            return (
              <View key={'m' + e.id}>
                <Text style={s.groupLabel}>{mk(e.date)}</Text>
                <Group styles={s}>{month.map((x) => <ExpenseRow key={x.id} e={x} styles={s} onPress={() => onExpense(x)} />)}</Group>
              </View>
            );
          })
        )}
      </Section>

      {soldSorted.length > 0 && (
        <Section title="Sold builds" action={soldSorted.length > 5 ? 'See all' : null} onAction={onProfit} styles={s}>
          <Group styles={s}>
            {soldSorted.slice(0, 5).map(({ b, r }) => (
              <View key={b.id} style={s.cellTall}>
                <View style={s.cellTop}>
                  <Text style={[s.cellT, { flex: 1 }]} numberOfLines={1}>{b.name || 'Untitled build'}</Text>
                  <Text style={[s.amount, { color: r.profit < 0 ? P.neg : P.pos }]}>{signed(r.profit)}</Text>
                </View>
                <Meta items={[b.soldAt ? `Sold ${fmtDate(b.soldAt)}` : { text: 'Sale date not set', tone: 'warn' }]} styles={s} />
              </View>
            ))}
          </Group>
        </Section>
      )}

      {partsSold.length > 0 && (
        <Section title="Parts sold" action={partsSold.length > 5 ? 'See all' : null} onAction={onProfit} styles={s}>
          <Group styles={s}>
            {partsSold.slice(0, 5).map(({ p, r, t: at }) => (
              <View key={p.id} style={s.cellTall}>
                <View style={s.cellTop}>
                  <Text style={[s.cellT, { flex: 1 }]} numberOfLines={1}>{p.name || 'Untitled part'}</Text>
                  <Text style={[s.amount, { color: r.profit < 0 ? P.neg : P.pos }]}>{signed(r.profit)}</Text>
                </View>
                <Meta items={[`Sold ${fmtDate(at)}`, p.sale?.platform].filter(Boolean)} styles={s} />
              </View>
            ))}
          </Group>
        </Section>
      )}
    </ScrollView>
  );
}

function Home({ data, styles: s, goTab, onOpen, onNew, onProfit, onOffer, onExpense, onSettings }) {
  const builds = data.builds || [];
  const inv = data.inventory || [];
  const [showAllTodo, setShowAllTodo] = useState(false);

  // This month (builds sold before the update use the date they were created)
  const now = new Date();
  const monthName = now.toLocaleString('default', { month: 'long' });
  let rev = 0, profit = 0, soldCount = 0;
  builds.forEach((b) => {
    if (statusOf(b) !== 'Sold') return;
    const d = new Date(b.soldAt || b.id);
    if (d.getFullYear() !== now.getFullYear() || d.getMonth() !== now.getMonth()) return;
    const r = buildProfit(b);
    rev += r.sp;
    profit += r.profit;
    soldCount++;
  });
  // Parts sold on their own count too
  partSales(inv, linkedPartIds(builds)).forEach(({ r, t }) => {
    const d = new Date(t);
    if (d.getFullYear() !== now.getFullYear() || d.getMonth() !== now.getMonth()) return;
    rev += r.sp;
    profit += r.profit;
    soldCount++;
  });
  const expM = expenseTotal(data.expenses || [], +new Date(now.getFullYear(), now.getMonth(), 1), +new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59));
  const net = profit - expM;
  const margin = rev > 0 ? (net / rev) * 100 : 0;

  // Pipeline
  const counts = BUILD_STATUSES.map((st) => [st, builds.filter((b) => statusOf(b) === st).length]);
  const listed = builds.filter((b) => statusOf(b) === 'Listed');
  const listedProfit = listed.reduce((t, b) => t + (n(b.sell?.price) > 0 ? buildProfit(b).profit : 0), 0);
  const inBuilds = builds.filter((b) => statusOf(b) !== 'Sold').reduce((t, b) => t + buildTotal(b), 0);

  // One to-do list: backup reminder, missing build details, then anything sitting too long
  const limit = data.settings?.staleDays == null || data.settings.staleDays === '' ? 30 : n(data.settings.staleDays);
  const lastB = data.settings?.lastBackupAt;
  const backupDue = builds.length + inv.length + (data.expenses || []).length > 0 && (!lastB || daysSince(lastB) >= 14);
  const todo = [];
  if (backupDue) todo.push({ key: 'backup', name: 'Back up your data', issue: lastB ? `Last backup ${daysSince(lastB)} days ago` : 'No backup yet', onPress: onSettings });
  builds.forEach((b) => {
    const status = statusOf(b);
    const add = (issue) => todo.push({ key: `${b.id}-${issue}`, name: b.name || 'Untitled build', issue, onPress: () => onOpen({ kind: 'builds', rec: b }) });
    if (status === 'Listed' && !(b.photos || []).length) add('Add listing photos');
    if (status === 'Sold' && !b.soldAt) add('Add sale date');
    if (status === 'Sold' && !(n(b.sell?.price) > 0)) add('Add sale price');
    if ((status === 'Listed' || status === 'Sold') && !String(b.trackingNumber || '').trim()) add('Add tracking number');
  });
  if (limit > 0) {
    [
      ...builds.map((b) => ({ key: 'b' + b.id, name: b.name || 'Untitled build', kind: 'builds', rec: b, age: buildAge(b) })),
      ...inv.map((p) => ({ key: 'p' + p.id, name: p.name || 'Untitled part', kind: 'inventory', rec: p, age: itemAge(p) })),
    ]
      .filter((x) => x.age != null && x.age >= limit)
      .sort((a, b) => b.age - a.age)
      .forEach((x) => todo.push({ key: 'age' + x.key, name: x.name, issue: `Unsold for ${x.age} days`, onPress: () => onOpen({ kind: x.kind, rec: x.rec }) }));
  }
  const todoShown = showAllTodo ? todo : todo.slice(0, 4);

  const recent = [...builds].sort((a, b) => (b.updatedAt || b.id || 0) - (a.updatedAt || a.id || 0)).slice(0, 3);
  const stock = inv.filter((p) => (p.status || 'In Stock') === 'In Stock');
  const units = stock.reduce((t, p) => t + (n(p.quantity) || 1), 0);
  const stockCost = stock.reduce((t, p) => t + n(p.buy_price) * (n(p.quantity) || 1), 0);

  return (
    <ScrollView contentContainerStyle={s.page}>
      <TouchableOpacity activeOpacity={0.7} style={s.hero} onPress={onProfit}>
        <Text style={s.heroL}>Net profit in {monthName}</Text>
        <Text style={[s.heroV, { color: net < 0 ? P.neg : P.text }]}>{money(net)}</Text>
        <View style={s.statRow}>
          <Stat label="Revenue" value={money(rev)} styles={s} />
          <Stat label="Sold" value={String(soldCount)} styles={s} />
          <Stat label="Expenses" value={money(expM)} styles={s} />
          <Stat label="Margin" value={margin.toFixed(0) + '%'} styles={s} />
        </View>
      </TouchableOpacity>

      <View style={s.actions}>
        {[
          ['hammer-outline', 'New build', () => onNew('builds')],
          ['cube-outline', 'Add part', () => onNew('inventory')],
          ['receipt-outline', 'Expense', () => onExpense()],
          ['calculator-outline', 'Max offer', () => onOffer()],
        ].map(([ic, label, fn]) => (
          <TouchableOpacity key={label} style={s.action} activeOpacity={0.6} onPress={() => { tick(); fn(); }}>
            <Icon name={ic} size={22} color={P.text} />
            <Text style={s.actionT}>{label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {todo.length > 0 && (
        <Section title="To do" detail={String(todo.length)} styles={s}>
          <Group styles={s}>
            {todoShown.map((x) => (
              <TouchableOpacity key={x.key} activeOpacity={0.6} style={s.cell} onPress={() => { tick(); x.onPress(); }}>
                <View style={s.todoDot} />
                <View style={{ flex: 1 }}>
                  <Text style={s.cellT} numberOfLines={1}>{x.name}</Text>
                  <Text style={s.cellD} numberOfLines={1}>{x.issue}</Text>
                </View>
                <Icon name="chevron" size={14} color={P.faint} />
              </TouchableOpacity>
            ))}
            {todo.length > 4 && (
              <TouchableOpacity style={s.cell} onPress={() => { tick(); setShowAllTodo(!showAllTodo); }}>
                <Text style={s.cellLink}>{showAllTodo ? 'Show less' : `Show ${todo.length - 4} more`}</Text>
              </TouchableOpacity>
            )}
          </Group>
        </Section>
      )}

      <Section title="Pipeline" styles={s}>
        <Group styles={s}>
          <View style={s.pipe}>
            {counts.map(([st, c]) => (
              <TouchableOpacity key={st} style={s.pipeCol} activeOpacity={0.6} onPress={() => goTab('builds', st)} accessibilityLabel={`${c} ${st}. Show these builds.`}>
                <Text style={[s.pipeN, !c && { color: P.faint }]}>{c}</Text>
                <Text style={s.pipeL} numberOfLines={1}>{st}</Text>
                <View style={[s.pipeBar, { backgroundColor: c ? STATUS_COLORS[st] : P.chip }]} />
              </TouchableOpacity>
            ))}
          </View>
          {listed.length > 0 && (
            <View style={s.cell}>
              <Text style={[s.cellD, { flex: 1, marginTop: 0 }]}>Profit if the {listed.length} listed sell</Text>
              <Text style={[s.amount, { color: listedProfit < 0 ? P.neg : P.pos }]}>{signed(listedProfit)}</Text>
            </View>
          )}
        </Group>
      </Section>

      <Section title="Recent builds" action={builds.length ? 'See all' : null} onAction={() => goTab('builds')} styles={s}>
        {recent.length === 0 ? (
          <Text style={s.emptyLine}>No builds yet. Tap New build to start one.</Text>
        ) : (
          <Group styles={s}>
            {recent.map((b) => {
              const r = buildProfit(b);
              const st = statusOf(b);
              return (
                <TouchableOpacity key={b.id} activeOpacity={0.6} style={s.cellTall} onPress={() => { tick(); onOpen({ kind: 'builds', rec: b }); }}>
                  <View style={s.cellTop}>
                    <Text style={[s.cellT, { flex: 1 }]} numberOfLines={1}>{b.name || 'Untitled build'}</Text>
                    {r.sp > 0 && <Text style={[s.amount, { color: r.profit < 0 ? P.neg : P.pos }]}>{signed(r.profit)}</Text>}
                  </View>
                  <Meta items={[{ text: st, color: STATUS_COLORS[st] }, `${money(buildTotal(b))} in parts`]} styles={s} />
                </TouchableOpacity>
              );
            })}
          </Group>
        )}
      </Section>

      <Section title="Inventory" action="See all" onAction={() => goTab('inventory')} styles={s}>
        <Group styles={s} pad>
          <Line l="Parts in stock" v={`${units} unit${units === 1 ? '' : 's'}`} styles={s} />
          <Line l="Stock at cost" v={money(stockCost)} styles={s} />
          <Line l="Parts in unsold builds" v={money(inBuilds)} styles={s} />
        </Group>
      </Section>
    </ScrollView>
  );
}

const FIELDS = {
  inventory: [
    ['name', 'Item / Part Name'],
    ['category', 'Category (GPU, CPU, Laptop, etc.)'],
    ['quantity', 'Quantity', 1],
    ['buy_price', 'Buy price', 1],
    ['sell_price', 'Sold / Listed price', 1],
    ['notes', 'Notes'],
  ],
};

function Editor({ edit, onClose, onSave, onDelete, builds = [], onPutInBuild, onSell, fees, defaultPlatform, suggestFrom, onSaveAndNext, styles: s }) {
  const [rec, setRec] = useState(edit.rec);
  const [selling, setSelling] = useState(false);
  const canSell = !!rec.id && ['In Stock', 'Listed'].includes(edit.rec.status || 'In Stock');
  const [nameFocus, setNameFocus] = useState(false);
  const suggestions = nameFocus && suggestFrom ? nameSuggestions(rec.name, suggestFrom.inventory, suggestFrom.builds) : [];
  const useSuggestion = (x) => {
    tick();
    setNameFocus(false);
    setRec({ ...rec, name: x.name, category: x.category || rec.category, buy_price: x.price || rec.buy_price });
  };
  const [picking, setPicking] = useState(false);
  const inStock = !!rec.id && (edit.rec.status || 'In Stock') === 'In Stock';
  const openBuilds = builds.filter((b) => statusOf(b) !== 'Sold');
  const slot = slotFor(rec.category, CATS);
  const set = (k) => (t) => setRec({ ...rec, [k]: t });
  const val = (k) => (rec[k] == null ? '' : String(rec[k]));
  const askDelete = () =>
    Alert.alert('Delete part?', `"${rec.name || 'This part'}" will be removed from inventory.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => onDelete(rec.id) },
    ]);

  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <SheetHeader title={rec.id ? 'Edit part' : 'New part'} onCancel={onClose} onDone={() => onSave(rec)} styles={s} />
        <FormScroll contentContainerStyle={s.sheetBody} keyboardShouldPersistTaps="handled">
          <Field label="Name" styles={s}>
            <TextInput
              style={s.input}
              placeholder="RTX 3070 Founders Edition"
              placeholderTextColor={P.faint}
              value={val('name')}
              onChangeText={set('name')}
              autoFocus={!!edit.next}
              onFocus={() => setNameFocus(true)}
              onBlur={() => setTimeout(() => setNameFocus(false), 200)}
            />
            {suggestions.length > 0 && (
              <Group styles={s} style={{ marginTop: 8 }}>
                {suggestions.map((x) => (
                  <Row
                    key={x.name}
                    title={x.name}
                    detail={[x.category, n(x.price) ? `${money(n(x.price))} last paid` : null].filter(Boolean).join(' · ')}
                    onPress={() => useSuggestion(x)}
                    styles={s}
                  />
                ))}
              </Group>
            )}
          </Field>
          <Field label="Category" styles={s}>
            <TextInput style={s.input} placeholder="GPU, CPU, Laptop..." placeholderTextColor={P.faint} value={val('category')} onChangeText={set('category')} />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, paddingTop: 8 }} keyboardShouldPersistTaps="handled">
              {CATS.map((c) => {
                const on = rec.category === c;
                return (
                  <TouchableOpacity key={c} style={[s.chipSm, on && s.chipOn]} onPress={() => { tick(); setRec({ ...rec, category: c }); }}>
                    <Text style={[s.chipSmT, on && s.chipTOn]}>{c}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </Field>
          <View style={s.fieldRow}>
            <Field label="Quantity" styles={s} style={{ flex: 0.7 }}>
              <TextInput style={[s.input, s.num]} keyboardType="number-pad" value={val('quantity')} onChangeText={set('quantity')} />
            </Field>
            <Field label="Paid each" styles={s} style={{ flex: 1 }}>
              <TextInput style={[s.input, s.num]} placeholder="$0.00" placeholderTextColor={P.faint} keyboardType="decimal-pad" value={val('buy_price')} onChangeText={set('buy_price')} />
            </Field>
            <Field label="Sold/listed each" styles={s} style={{ flex: 1.2 }}>
              <TextInput style={[s.input, s.num]} placeholder="$0.00" placeholderTextColor={P.faint} keyboardType="decimal-pad" value={val('sell_price')} onChangeText={set('sell_price')} />
            </Field>
          </View>
          <Field label="Status" styles={s}>
            <Segmented options={INVENTORY_STATUSES.map((st) => [st, st])} value={rec.status} onChange={(k) => setRec({ ...rec, status: k })} styles={s} />
          </Field>
          <Field label="Notes" styles={s}>
            <TextInput style={[s.input, s.multi]} multiline value={val('notes')} onChangeText={set('notes')} />
          </Field>
          {!rec.id && onSaveAndNext && (
            <Button label="Save & add another" kind="secondary" onPress={() => onSaveAndNext(rec)} styles={s} style={{ marginTop: 12 }} />
          )}
          {rec.id && (
            <Group styles={s} style={{ marginTop: 12 }}>
              {canSell && <Row title="Sell…" tone="link" onPress={() => setSelling(true)} styles={s} />}
              {inStock && <Row title="Put in build…" tone="link" onPress={() => setPicking(true)} styles={s} />}
              <Row title="Delete part" tone="danger" onPress={askDelete} styles={s} />
            </Group>
          )}
        </FormScroll>
      </SafeAreaView>
      {selling && (
        <SellPart part={rec} fees={fees} defaultPlatform={defaultPlatform} styles={s} onClose={() => setSelling(false)}
          onSell={(sale) => { setSelling(false); onSell(rec, sale); }} />
      )}
      {picking && (
        <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setPicking(false)}>
          <SafeAreaView style={s.root}>
            <SheetHeader title="Put in build" onCancel={() => setPicking(false)} styles={s} />
            <ScrollView contentContainerStyle={s.sheetBody}>
              {openBuilds.length === 0 ? (
                <Text style={s.emptyLine}>No unsold builds. Start one from the Builds tab.</Text>
              ) : (
                <>
                  <Text style={[s.fieldH, { marginTop: 0, marginBottom: 12 }]}>Goes in the {slot} slot.</Text>
                  <Group styles={s}>
                    {openBuilds.map((b) => {
                      const filled = b.parts?.[slot]?.name;
                      return (
                        <Row
                          key={b.id}
                          title={b.name || 'Untitled build'}
                          detail={`${statusOf(b)} · ${filled ? `${slot}: ${filled}` : `${slot} slot empty`}`}
                          chevron
                          onPress={() => { setPicking(false); onPutInBuild(rec, b.id); }}
                          styles={s}
                        />
                      );
                    })}
                  </Group>
                </>
              )}
            </ScrollView>
          </SafeAreaView>
        </Modal>
      )}
    </Modal>
  );
}

// Record a sale of a part on its own. The price is the total for the units sold.
function SellPart({ part, fees = {}, defaultPlatform = 'Jawa', styles: s, onClose, onSell }) {
  const have = qtyOf(part);
  const f0 = fees[defaultPlatform] || {};
  const [sale, setSale] = useState({ qty: 1, platform: defaultPlatform, price: part.sell_price || '', fee: f0.fee || '', feeType: f0.feeType || '%', shipping: '', at: noon(new Date()) });
  const [dtext, setDtext] = useState(dateInput(new Date()));
  const set = (k) => (v) => setSale({ ...sale, [k]: v });
  const r = partProfit({ ...part, sale });
  const ok = n(sale.price) > 0;
  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={s.root}>
        <SheetHeader title={`Sell ${part.name || 'part'}`} onCancel={onClose} onDone={ok ? () => onSell(sale) : null} doneLabel="Sell" styles={s} />
        <FormScroll contentContainerStyle={s.sheetBody} keyboardShouldPersistTaps="handled">
          {have > 1 && (
            <Field label="How many" hint={`You have ${have}.`} styles={s}>
              <Segmented options={Array.from({ length: Math.min(have, 6) }, (_, i) => [i + 1, String(i + 1)])} value={sale.qty} onChange={set('qty')} styles={s} />
            </Field>
          )}
          <Field label="Platform" styles={s}>
            <Select value={sale.platform} options={PLATFORMS.map((p) => ({ key: p, label: p }))} selected={sale.platform}
              onPick={(k) => { const f = fees[k] || {}; setSale({ ...sale, platform: k, ...(f.fee !== '' && f.fee != null ? { fee: f.fee, feeType: f.feeType || '%' } : {}) }); }} styles={s} />
          </Field>
          <Field label={sale.qty > 1 ? `Sold for (all ${sale.qty})` : 'Sold for'} styles={s}>
            <TextInput style={[s.input, s.num]} placeholder="$0.00" placeholderTextColor={P.faint} keyboardType="decimal-pad" value={String(sale.price)} onChangeText={set('price')} />
          </Field>
          <View style={s.fieldRow}>
            <Field label="Fee" styles={s} style={{ flex: 1.2 }}>
              <View style={s.fieldRow}>
                <TextInput style={[s.input, s.num, { flex: 1 }]} placeholder={sale.feeType === '%' ? '0' : '$0.00'} placeholderTextColor={P.faint} keyboardType="decimal-pad" value={String(sale.fee)} onChangeText={set('fee')} />
                <Select compact value={sale.feeType} options={[{ key: '$', label: 'Dollar amount ($)' }, { key: '%', label: 'Percent of sell price (%)' }]} selected={sale.feeType} onPick={set('feeType')} styles={s} align="right" />
              </View>
            </Field>
            <Field label="Shipping" styles={s} style={{ flex: 1 }}>
              <TextInput style={[s.input, s.num]} placeholder="$0.00" placeholderTextColor={P.faint} keyboardType="decimal-pad" value={String(sale.shipping)} onChangeText={set('shipping')} />
            </Field>
          </View>
          <Field label="Date sold" styles={s}>
            {DateTimePicker ? (
              <DateTimePicker value={new Date(sale.at)} mode="date" display="compact" themeVariant={P === DARK ? 'dark' : 'light'}
                style={{ alignSelf: 'flex-start' }} onChange={(_, d) => d && setSale({ ...sale, at: noon(d) })} />
            ) : (
              <TextInput style={s.input} placeholder="YYYY-MM-DD" placeholderTextColor={P.faint} value={dtext} autoCorrect={false}
                onChangeText={(v) => { setDtext(v); if (/^\d{4}-\d{2}-\d{2}$/.test(v)) setSale({ ...sale, at: noon(new Date(v + 'T12:00:00')) }); }} />
            )}
          </Field>
          <Group styles={s} pad style={{ marginTop: 12 }}>
            <Line l="Sold for" v={money(r.sp)} styles={s} />
            <Line l={`Cost (${sale.qty} × ${money(n(part.buy_price))})`} v={'-' + money(r.cost)} styles={s} />
            <Line l="Fees and shipping" v={'-' + money(r.fee + r.ship)} styles={s} />
            <View style={s.hr} />
            <Line l="Profit" v={money(r.profit)} bold color={r.profit < 0 ? P.neg : P.pos} styles={s} />
          </Group>
        </FormScroll>
      </SafeAreaView>
    </Modal>
  );
}

function AccountSection({ account: a, styles: s }) {
  if (!a.google) {
    return (
      <Section title="Sync" styles={s}>
        <Group styles={s}>
          <Row title="Sync is not available here" detail="It works in the phone app build once Google sign-in is set up, as described in docs/sync-setup.md." styles={s} />
        </Group>
      </Section>
    );
  }
  if (!a.provider) {
    return (
      <Section title="Sync" styles={s}>
        <Text style={[s.fieldH, { marginTop: 0, marginBottom: 12 }]}>
          Optional. Keep your data in your own Google Drive and sync it between devices. It is not stored anywhere else. Photos stay on this phone.
        </Text>
        <TouchableOpacity style={[s.btn, s.authBtn, s.authGoogle]} activeOpacity={0.8} onPress={a.signInGoogle} accessibilityLabel="Continue with Google">
          <Text style={[s.btnT, { color: '#1F1F1F' }]}>Continue with Google</Text>
        </TouchableOpacity>
      </Section>
    );
  }
  const st = a.sync || {};
  const status =
    st.status === 'syncing' ? 'Syncing...'
    : st.status === 'waiting' ? 'Waiting for you to pick which data to keep'
    : st.status === 'error' ? 'Sync failed: ' + st.error
    : st.at ? `Synced ${daysSince(st.at) === 0 ? 'today at ' + new Date(st.at).toLocaleTimeString('default', { hour: 'numeric', minute: '2-digit' }) : fmtDate(st.at)}`
    : 'Connected';
  return (
    <Section title="Sync" styles={s}>
      <Group styles={s}>
        <Row title={a.email || 'Google Drive'} detail="Saved in your Google Drive" styles={s} />
        <Row title="Sync now" detail={status} tone="link" onPress={a.syncNow} styles={s} />
        <Row title={a.exporting ? 'Exporting...' : 'Export to Drive'} detail={`Saves "${EXPORT_NAME}" to My Drive, replacing the last export`} tone="link" onPress={a.exportToDrive} styles={s} />
        <Row title="Stop syncing" tone="link" onPress={a.stop} styles={s} />
        <Row title="Delete cloud copy" tone="danger" onPress={a.deleteCloudCopy} styles={s} />
      </Group>
    </Section>
  );
}

// ---- Shared building blocks ----

// Scroll view for forms. When the keyboard opens, or you tap another field while it is open,
// it scrolls so the field you are typing in sits just above the keyboard.
const FormScroll = ({ children, onScroll, ...props }) => {
  const ref = useRef(null);
  const offset = useRef(0);
  const reveal = (keyboardTop) => {
    const input = TextInput.State?.currentlyFocusedInput?.();
    if (!input || !ref.current || !keyboardTop) return;
    input.measureInWindow((x, y, w, h) => {
      const overlap = y + h + 24 - keyboardTop;
      if (overlap > 0) ref.current.scrollTo({ y: offset.current + overlap, animated: true });
    });
  };
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', (e) => reveal(e.endCoordinates?.screenY));
    return () => sub.remove();
  }, []);
  return (
    <ScrollView
      ref={ref}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      scrollEventThrottle={16}
      onScroll={(e) => { offset.current = e.nativeEvent.contentOffset.y; onScroll && onScroll(e); }}
      onTouchEnd={() => setTimeout(() => { const m = Keyboard.metrics?.(); if (m) reveal(m.screenY); }, 300)}
      {...props}>
      {children}
    </ScrollView>
  );
};
const signed = (v) => (v > 0 ? '+' : '') + money(v);

const SheetHeader = ({ title, onCancel, onDone, doneLabel = 'Save', cancelLabel = 'Cancel', styles: s }) => (
  <View style={s.sheetHead}>
    <View style={s.sheetSide}>
      {onCancel && (
        <TouchableOpacity hitSlop={12} onPress={onCancel}>
          <Text style={s.sheetCancel}>{cancelLabel}</Text>
        </TouchableOpacity>
      )}
    </View>
    <Text style={s.sheetTitle} numberOfLines={1}>{title}</Text>
    <View style={[s.sheetSide, { alignItems: 'flex-end' }]}>
      {onDone && (
        <TouchableOpacity hitSlop={12} onPress={onDone}>
          <Text style={s.sheetDone}>{doneLabel}</Text>
        </TouchableOpacity>
      )}
    </View>
  </View>
);

const Section = ({ title, detail, action, onAction, children, styles: s }) => (
  <View style={s.section}>
    {(title || action) && (
      <View style={s.sectionHead}>
        <Text style={s.sectionT}>{title}</Text>
        {!!detail && <Text style={s.sectionD}>{detail}</Text>}
        <View style={{ flex: 1 }} />
        {!!action && (
          <TouchableOpacity hitSlop={10} onPress={() => { tick(); onAction(); }}>
            <Text style={s.sectionA}>{action}</Text>
          </TouchableOpacity>
        )}
      </View>
    )}
    {children}
  </View>
);

// A rounded surface; direct children get a hairline between them
const Group = ({ children, styles: s, style, pad }) => {
  const kids = React.Children.toArray(children);
  return (
    <View style={[s.group, pad && s.groupPad, style]}>
      {pad
        ? kids
        : kids.map((k, i) => (
            <React.Fragment key={k.key || i}>
              {i > 0 && <View style={s.groupSep} />}
              {k}
            </React.Fragment>
          ))}
    </View>
  );
};

const Row = ({ title, detail, value, onPress, right, chevron, tone, styles: s }) => {
  const body = (
    <View style={s.cell}>
      <View style={{ flex: 1 }}>
        <Text style={[s.cellT, tone === 'danger' && { color: P.neg }, tone === 'link' && { color: P.link }]}>{title}</Text>
        {!!detail && <Text style={s.cellD}>{detail}</Text>}
      </View>
      {value != null && <Text style={s.cellV}>{value}</Text>}
      {right}
      {chevron && <Icon name="chevron" size={14} color={P.faint} />}
    </View>
  );
  return onPress ? (
    <TouchableOpacity activeOpacity={0.6} onPress={() => { tick(); onPress(); }}>{body}</TouchableOpacity>
  ) : body;
};

const Field = ({ label, hint, children, style, styles: s }) => (
  <View style={[s.field, style]}>
    {!!label && <Text style={s.fieldL}>{label}</Text>}
    {children}
    {!!hint && <Text style={s.fieldH}>{hint}</Text>}
  </View>
);

const Select = ({ value, options, selected, onPick, styles: s, align, compact }) => (
  <MenuButton
    styles={s}
    align={align}
    style={compact ? s.selectSm : s.select}
    label={
      <>
        <Text style={[s.selectT, compact && { fontSize: 15 }]} numberOfLines={1}>{value}</Text>
        <Icon name="chevron-down" size={13} color={P.sub} />
      </>
    }
    options={options}
    selected={selected}
    onPick={onPick}
  />
);

const Segmented = ({ options, value, onChange, styles: s, style }) => (
  <View style={[s.seg, style]}>
    {options.map(([k, l]) => {
      const on = value === k;
      return (
        <TouchableOpacity key={k} style={[s.segBtn, on && s.segOn]} onPress={() => { tick(); onChange(k); }} accessibilityState={{ selected: on }}>
          <Text style={[s.segT, on && s.segTOn]} numberOfLines={1}>{l}</Text>
        </TouchableOpacity>
      );
    })}
  </View>
);

const Button = ({ label, onPress, kind = 'primary', styles: s, style }) => (
  <TouchableOpacity
    activeOpacity={0.75}
    style={[s.btn, kind === 'secondary' && s.btn2, style]}
    onPress={onPress}>
    <Text style={[s.btnT, kind === 'secondary' && s.btn2T]}>{label}</Text>
  </TouchableOpacity>
);

const Stat = ({ label, value, color, styles: s }) => (
  <View style={{ flex: 1 }}>
    <Text style={s.statL} numberOfLines={1}>{label}</Text>
    <Text style={[s.statV, color && { color }]} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
  </View>
);

// Small facts under a row title, spaced apart rather than joined into one string
const Meta = ({ items, styles: s }) => (
  <View style={s.meta}>
    {items.filter(Boolean).map((it, i) => {
      const o = typeof it === 'string' ? { text: it } : it;
      const color = o.color || (o.tone === 'warn' ? P.warn : o.tone === 'faint' ? P.faint : null);
      return (
        <Text key={i} style={[s.metaT, color && { color }, o.color && { fontWeight: '600' }]} numberOfLines={1}>
          {o.text}
        </Text>
      );
    })}
  </View>
);

// The four build stages as one track, filled up to where the build is
const StatusRail = ({ status, styles: s }) => {
  const at = BUILD_STATUSES.indexOf(status);
  const c = STATUS_COLORS[status] || P.faint;
  return (
    <View style={s.rail}>
      {BUILD_STATUSES.map((st, k) => (
        <View key={st} style={[s.railSeg, { backgroundColor: k <= at ? c : P.chip }]} />
      ))}
    </View>
  );
};

const LIGHT = {
  bg: '#EDF0F3', card: '#FFFFFF', raised: '#F4F6F8', text: '#14181D', sub: '#69727D', faint: '#A1A8B1',
  line: '#E1E5EA', chip: '#E3E7EC', link: '#2F54EB', accentSoft: '#E5EAFD',
  btn: '#14181D', btnT: '#FFFFFF', pos: '#11805A', neg: '#C2412D', warn: '#B86E00',
  pop: '#FFFFFF', popLine: '#E6E9ED', shade: 'rgba(20,24,29,0.18)',
};
const DARK = {
  bg: '#0D1013', card: '#171B20', raised: '#1E2329', text: '#EBEEF2', sub: '#8E97A2', faint: '#5D6671',
  line: '#262C33', chip: '#262C33', link: '#7E96FF', accentSoft: '#1E2645',
  btn: '#EBEEF2', btnT: '#0D1013', pos: '#3DBE89', neg: '#F2705B', warn: '#E5A33A',
  pop: '#22272E', popLine: '#30373F', shade: 'rgba(0,0,0,0.45)',
};
P = LIGHT;

const makeStyles = (c) => {
  const tab = { fontVariant: ['tabular-nums'] };
  return StyleSheet.create({
    root: { flex: 1, backgroundColor: c.bg },
    head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20, paddingTop: 10, paddingBottom: 8 },
    title: { color: c.text, fontSize: 32, fontWeight: '700', letterSpacing: -0.8 },
    iconBtn: { width: 38, height: 38, borderRadius: 19, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center' },
    page: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 48 },

    // Hero number
    hero: { paddingHorizontal: 4, paddingTop: 8, paddingBottom: 6 },
    heroL: { color: c.sub, fontSize: 15, fontWeight: '500' },
    heroV: { color: c.text, fontSize: 44, fontWeight: '700', letterSpacing: -1.4, marginTop: 2, ...tab },
    heroLink: { color: c.link, fontSize: 15, fontWeight: '500', marginTop: 12 },
    statRow: { flexDirection: 'row', gap: 12, marginTop: 14 },
    statL: { color: c.sub, fontSize: 12, fontWeight: '500' },
    statV: { color: c.text, fontSize: 16, fontWeight: '600', marginTop: 2, ...tab },

    // Quick actions
    actions: { flexDirection: 'row', gap: 8, marginTop: 18 },
    action: { flex: 1, backgroundColor: c.card, borderRadius: 14, paddingVertical: 14, alignItems: 'center', gap: 8 },
    actionT: { color: c.text, fontSize: 12, fontWeight: '600' },

    // Sections and grouped lists
    section: { marginTop: 26 },
    sectionHead: { flexDirection: 'row', alignItems: 'baseline', gap: 8, paddingHorizontal: 4, marginBottom: 8 },
    sectionT: { color: c.text, fontSize: 17, fontWeight: '600',letterSpacing: -0.2 },
    sectionD: { color: c.sub, fontSize: 15, ...tab },
    sectionA: { color: c.link, fontSize: 15, fontWeight: '500' },
    group: { backgroundColor: c.card, borderRadius: 14, overflow: 'hidden' },
    groupPad: { paddingHorizontal: 16, paddingVertical: 10 },
    groupSep: { height: StyleSheet.hairlineWidth, backgroundColor: c.line, marginLeft: 16 },
    groupLabel: { color: c.sub, fontSize: 13, fontWeight: '500', paddingHorizontal: 4, marginTop: 10, marginBottom: 6 },
    cell: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, minHeight: 50, paddingVertical: 11 },
    cellTall: { paddingHorizontal: 16, paddingVertical: 12 },
    cellTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    cellT: { color: c.text, fontSize: 16, fontWeight: '500' },
    cellD: { color: c.sub, fontSize: 13, marginTop: 2, lineHeight: 18 },
    cellV: { color: c.sub, fontSize: 16, ...tab },
    cellLink: { color: c.link, fontSize: 15, fontWeight: '500' },
    cellInput: { color: c.text, fontSize: 16, textAlign: 'right', width: 84, paddingVertical: 6, ...tab },
    amount: { color: c.text, fontSize: 16, fontWeight: '600', ...tab },
    meta: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 12, rowGap: 2, marginTop: 4 },
    metaT: { color: c.sub, fontSize: 13, ...tab },
    emptyLine: { color: c.sub, fontSize: 15, paddingHorizontal: 4, lineHeight: 21 },
    todoDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.warn },
    hr: { height: StyleSheet.hairlineWidth, backgroundColor: c.line, marginVertical: 8 },
    line: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, paddingVertical: 6 },
    lineL: { color: c.sub, fontSize: 15, flexShrink: 1 },
    lineV: { color: c.text, fontSize: 15, fontWeight: '500', ...tab },

    // Pipeline (signature)
    pipe: { flexDirection: 'row', paddingHorizontal: 10, paddingTop: 14, paddingBottom: 14, gap: 6 },
    pipeCol: { flex: 1, paddingHorizontal: 6 },
    pipeN: { color: c.text, fontSize: 26, fontWeight: '700', letterSpacing: -0.6, ...tab },
    pipeL: { color: c.sub, fontSize: 12, fontWeight: '500', marginTop: 1 },
    pipeBar: { height: 4, borderRadius: 2, marginTop: 10 },
    rail: { flexDirection: 'row', gap: 3, marginTop: 10 },
    railSeg: { flex: 1, height: 3, borderRadius: 2 },

    // Lists
    listTools: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 2 },
    searchWrap: { flex: 1, flexDirection: 'row', alignItems: 'center', backgroundColor: c.card, borderRadius: 12, paddingHorizontal: 12, gap: 8, height: 42 },
    searchInput: { flex: 1, color: c.text, fontSize: 16, paddingVertical: 8 },
    toolBtn: { width: 42, height: 42, borderRadius: 12, backgroundColor: c.card, alignItems: 'center', justifyContent: 'center' },
    filterBar: { paddingHorizontal: 16, paddingVertical: 12, gap: 6 },
    filter: { paddingVertical: 7, paddingHorizontal: 14, borderRadius: 999 },
    filterOn: { backgroundColor: c.text },
    filterT: { color: c.sub, fontSize: 14, fontWeight: '600' },
    filterTOn: { color: c.bg },
    listBody: { paddingHorizontal: 16, paddingBottom: 120, gap: 8 },
    item: { backgroundColor: c.card, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 14 },
    itemTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    itemName: { color: c.text, fontSize: 16, fontWeight: '600', flex: 1 },
    thumb: { width: 48, height: 48, borderRadius: 10, backgroundColor: c.chip },
    emptyWrap: { alignItems: 'center', marginTop: 72, gap: 12, paddingHorizontal: 32 },
    empty: { textAlign: 'center', color: c.sub, fontSize: 15, lineHeight: 21 },

    // Forms
    sheetHead: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, height: 54, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: c.line, backgroundColor: c.bg },
    sheetSide: { width: 80 },
    sheetTitle: { flex: 1, textAlign: 'center', color: c.text, fontSize: 17, fontWeight: '600' },
    sheetCancel: { color: c.sub, fontSize: 17 },
    sheetDone: { color: c.link, fontSize: 17, fontWeight: '600' },
    sheetBody: { padding: 16, paddingBottom: 80 },
    field: { marginBottom: 14, minWidth: 0 },
    fieldRow: { flexDirection: 'row', gap: 10 },
    fieldL: { color: c.sub, fontSize: 13, fontWeight: '500', marginBottom: 6, paddingHorizontal: 2 },
    fieldH: { color: c.sub, fontSize: 13, marginTop: 6, paddingHorizontal: 2, lineHeight: 18 },
    input: { color: c.text, backgroundColor: c.card, borderRadius: 12, paddingVertical: 12, paddingHorizontal: 14, fontSize: 16, minWidth: 0 },
    num: { ...tab },
    multi: { minHeight: 88, textAlignVertical: 'top', paddingTop: 12 },
    select: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, backgroundColor: c.card, borderRadius: 12, paddingVertical: 13, paddingHorizontal: 14 },
    selectSm: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: c.chip, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10 },
    selectT: { color: c.text, fontSize: 16, flexShrink: 1 },
    copyBtn: { backgroundColor: c.accentSoft, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
    copyT: { color: c.link, fontSize: 14, fontWeight: '600' },
    btn: { backgroundColor: c.btn, paddingVertical: 14, borderRadius: 12, alignItems: 'center' },
    btnT: { color: c.btnT, fontWeight: '600', fontSize: 16 },
    btn2: { backgroundColor: c.card },
    authBtn: { marginBottom: 10, minHeight: 50, justifyContent: 'center' },
    authGoogle: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#DADCE0' },
    btn2T: { color: c.text },
    chip: { paddingVertical: 8, paddingHorizontal: 14, borderRadius: 999, backgroundColor: c.card },
    chipSm: { paddingVertical: 5, paddingHorizontal: 11, borderRadius: 999, backgroundColor: c.chip },
    chipOn: { backgroundColor: c.text },
    chipT: { color: c.text, fontSize: 14 },
    chipSmT: { color: c.sub, fontSize: 13, fontWeight: '500' },
    chipTOn: { color: c.bg, fontWeight: '600' },
    seg: { flexDirection: 'row', backgroundColor: c.chip, borderRadius: 11, padding: 3 },
    segBtn: { flex: 1, minHeight: 34, paddingHorizontal: 6, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
    segOn: { backgroundColor: c.card, shadowColor: '#000', shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.08, shadowRadius: 2, elevation: 1 },
    segT: { color: c.sub, fontSize: 14, fontWeight: '500' },
    segTOn: { color: c.text, fontWeight: '600' },

    // Build editor
    partHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
    partCat: { color: c.text, fontSize: 15, fontWeight: '600' },
    partLink: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4, paddingHorizontal: 10, borderRadius: 999, backgroundColor: c.raised },
    partLinkT: { color: c.link, fontSize: 13, fontWeight: '600' },
    partInput: { color: c.text, backgroundColor: c.raised, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 12, fontSize: 15 },
    partBlock: { paddingHorizontal: 16, paddingVertical: 12 },
    footer: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingHorizontal: 20, paddingVertical: 14, backgroundColor: c.card, borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.line },
    footL: { color: c.sub, fontSize: 12, fontWeight: '500' },
    footV: { color: c.text, fontSize: 18, fontWeight: '700', ...tab },
    check: { width: 24, height: 24, borderRadius: 7, borderWidth: 1.5, borderColor: c.faint, alignItems: 'center', justifyContent: 'center' },
    checkOn: { backgroundColor: c.pos, borderColor: c.pos },
    photo: { width: 96, height: 96, borderRadius: 12, backgroundColor: c.chip },

    // Tab bar
    tabs: { flexDirection: 'row', backgroundColor: c.card, borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.line, paddingTop: 8, paddingBottom: 22, marginBottom: -22 },
    tab: { flex: 1, alignItems: 'center', gap: 3 },
    tabPill: { width: 54, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
    tabPillOn: { backgroundColor: c.accentSoft },
    tabT: { fontSize: 11, fontWeight: '600', color: c.sub },
    tabOn: { color: c.link },
    fab: { position: 'absolute', right: 20, bottom: 96, width: 56, height: 56, borderRadius: 18, backgroundColor: c.btn, justifyContent: 'center', alignItems: 'center', shadowColor: '#000', shadowOffset: { width: 0, height: 6 }, shadowOpacity: 0.22, shadowRadius: 12, elevation: 6 },

    // Menus
    popShadow: { position: 'absolute', shadowColor: '#000', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.18, shadowRadius: 24, elevation: 8 },
    popBlur: { borderRadius: 16, overflow: 'hidden', backgroundColor: c.pop, paddingVertical: 4 },
    popRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 48, paddingHorizontal: 18, gap: 12 },
    popSep: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.popLine },
    popT: { color: c.text, fontSize: 16, flexShrink: 1 },
    quickMenuShade: { ...StyleSheet.absoluteFillObject, backgroundColor: c.shade },
    quickMenu: { position: 'absolute', width: 220, paddingVertical: 6, borderRadius: 16, backgroundColor: c.pop, shadowColor: '#000', shadowOffset: { width: 0, height: 10 }, shadowOpacity: 0.18, shadowRadius: 24, elevation: 8 },
    quickMenuTitle: { color: c.sub, fontSize: 13, fontWeight: '500', paddingHorizontal: 16, paddingVertical: 8 },
    quickMenuRow: { minHeight: 46, justifyContent: 'center', paddingHorizontal: 16, borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.popLine },
    quickMenuText: { color: c.text, fontSize: 16 },
  });
};