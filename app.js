// ======== [1/4] 狀態、站柱編號格式化與極速快取讀取 ========
const state = {
  filterOp: 'ALL', // 第25輪：預設篩選改做「全部」（附近列表＋搜尋鍵盤同步；可揀 巴士/小巴/叮叮）
  typed: '',
  allRoutes: [],
  kmbStopsList: [],
  kmbStopsMap: {},
  ctbStops: {},
  mtrStops: [],
  nearStops: [],
  map: null,
  markers: [],
  useGoogleMap: false, // 問題1：預設使用街道圖（Leaflet/OSM），Google Map 列為備選
  lat: 22.361836, // 第19輪：用戶指定預設位置（屯門）；第20輪更新座標
  lng: 114.103109,
  stopPoleMap: {}, // 站柱編號對照表（從官方 Stop List API 載入）
  fareMap: {}, // 路線 -> 全程車資映射
  stopFareIndex: {} // 第28輪：分站車資索引——key「op|路線」-> {站ID(大寫): 車資}；data.hkbus.app routeFareList 嘅 fares[i] 對應 stops[op][i]（由此站上車去終點嘅車資）
};

// ======== [0/4] 全域輔助變數（月台編號索引／自動更新防護／地圖 moveend 防護）========
let poleNameIndex = null;      // 站名 -> 月台編號 反轉索引（延遲建立）
let stopRawNameById = {};      // stop ID -> 原始站名（供月台編號查詢）
let etaRefreshing = false;     // 10秒 ETA 自動更新防重疊
let programmaticMove = false;  // 地圖 moveend 防護（區分用戶拖曳 vs 程式 setView）
let moveEndTimer = null;
const DEFAULT_ZOOM = 17;       // 第10輪：地圖預設縮放層級（用户反映 z16 揀唔到附近站，可在此調整）
let pinnedRoutes = [];          // 第15輪：置頂路線編號陣列（localStorage 持久化，最多4部）
let lastEtaRows = [];           // 第15輪：最近一次渲染嘅 ETA 行（置頂切換後即時重排用）
let lastAllRows = [];           // 第38輪：最近一次完整未篩選嘅 ETA 行（畀篩選鍵即時客戶端篩选用）
let refreshCountdown = 20;      // 第38輪：【更新】按鈕倒數秒數改 20 秒（原 30）
let selectedStopId = null;       // 第16輪：用戶揀選嘅站 ID（列表刷新後還原下拉選項，唔會跳返「0.全部」）
// 第17輪：位置記憶——上次成功定位存喺 localStorage，開機直接用做背景位置，唔反复彈權限視窗
// 第19輪：用戶指定嘅預設位置座標（無背景位置記錄時嘅保底基準點）；第37輪更正為青衣長安邨（房屋委員會官方座標 22.35992, 114.10435）
const DEFAULT_POS = { lat: 22.35992, lng: 114.10435 };
let lastPosForUpdate = { lat: DEFAULT_POS.lat, lng: DEFAULT_POS.lng }; // 第27輪：上次更新列表嘅位置，畀移動距離閾值比較（必須喺 DEFAULT_POS 之後宣告，否則 TDZ 報錯成個 app.js 死）
// 第27輪：Haversine 距離（米）——移動閾值比較用
function haversineM(lat1, lon1, lat2, lon2) {
  const R = 6371000, rad = Math.PI / 180;
  const p1 = lat1 * rad, p2 = lat2 * rad;
  const dp = (lat2 - lat1) * rad, dl = (lon2 - lon1) * rad;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2; // 第27輪修正：sin(dl/2) 要平方，之前漏咗令距離計錯（99公里 bug）
  return 2 * R * Math.asin(Math.sqrt(a));
}
// 第27輪：附近站搜尋半徑＝250米（直徑500米）——用戶指定；KMB／綠巴／電車三來源統一用呢個值
const NEARBY_RADIUS_M = 250;
// 第37輪：移動閾值拆兩個——GPS 持續定位每移動 50 米更新一次；地圖拖曳超過 100 米→熄定位燈＋更新一次
const GPS_MOVE_THRESHOLD_M = 50;
const MOVE_UPDATE_THRESHOLD_M = 100;
let autoRefreshS = 20;          // 第38輪：自動刷新間隔秒數改 20（原 30；未能取得位置時改10）
let bootGeoPending = true;      // 第37輪：開機後首次 GPS 定位標記——攞到位置等2秒再強制更新一次車輛列表
// 第27輪：位置更新冷卻——用戶其後取消咗呢個限制，UPDATE_COOLDOWN_S = 0 即無冷卻；保留機制備用
const UPDATE_COOLDOWN_S = 0;
let lastUpdateTs = 0;          // 上次成功觸發更新嘅時間戳（ms）
let cooldownTimer = null;      // 倒數計時器（顯示「更新 Xs」）
const POS_KEY = 'last_position_v1';
// 第27輪：ETA 快照——每次成功渲染車輛列表後存低，開頁第一時間即時還原（用戶要求「一開APP就起碼見到有車」）
const ETA_SNAP_KEY = 'eta_snapshot_v1';
function saveEtaSnapshot(rows) { try { localStorage.setItem(ETA_SNAP_KEY, JSON.stringify({ ts: Date.now(), rows: rows || [] })); } catch (e) {} } // 第37輪：快照不再截40行，配合列表無限制
function loadEtaSnapshot() { try { const s = JSON.parse(localStorage.getItem(ETA_SNAP_KEY)); return (s && Array.isArray(s.rows) && s.rows.length > 0) ? s.rows : null; } catch (e) { return null; } }
function loadLastPos() { try { const p = JSON.parse(localStorage.getItem(POS_KEY)); return (p && typeof p.lat === 'number' && typeof p.lng === 'number') ? p : null; } catch (e) { return null; } }
function saveLastPos(lat, lng) { try { localStorage.setItem(POS_KEY, JSON.stringify({ lat: lat, lng: lng, ts: Date.now() })); } catch (e) {} }

const API = {
  KMB: 'https://' + 'data.etabus' + '.gov.hk/v1/transport/kmb',
  CTB: 'https://' + 'rt.data' + '.gov.hk/v2/transport/citybus',
  MTR: 'https://' + 'rt.data' + '.gov.hk/v1/transport/mtr/bus/getSchedule',
  KMB_STOP_LIST: 'https://' + 'data.etabus' + '.gov.hk/v1/transport/kmb/stop',
  FARE_DATA: 'https://static.data.gov.hk/td/routes-fares-geojson/JSON_BUS.json',
  HKBUS_ROUTEFARELIST: 'https://data.hkbus.app/routeFareList.min.json'
};

// 站名對照表：KMB 16位hex ID -> GitHub(hk-bus-crawling) 站名（含月台號，如 "葵芳邨 (KW126)"）
// 注意：GitHub stopList 嘅 key 係聚合 ID，唔係 KMB hex ID，所以必須用 stopMap 做轉譯
let ghStopNameMap = {};

async function loadStopPoleMap() {
  try {
    const cached = localStorage.getItem('gh_stop_names_v2');
    if (cached) { ghStopNameMap = JSON.parse(cached); return; }
    const res = await getRouteFareList(); // 第28輪：同 loadStopFares 共用同一個 fetch promise，避免重複下載 8MB
    if (res && res.stopList) {
      // 途徑一：stopMap 入面 ["kmb", "4A68E282FEB3DAED"] -> 聚合ID -> stopList[聚合ID].name.zh
      const stopMap = res.stopMap || {};
      Object.entries(stopMap).forEach(([aggId, pairs]) => {
        if (!Array.isArray(pairs)) return;
        const kmbPair = pairs.find(p => Array.isArray(p) && p[0] === 'kmb');
        if (kmbPair && res.stopList[aggId]) {
          const zh = res.stopList[aggId].name ? res.stopList[aggId].name.zh : '';
          if (zh) ghStopNameMap[String(kmbPair[1]).toUpperCase()] = zh;
        }
      });
      // 途徑二：如果 stopList key 本身就係 KMB hex ID，直接用
      Object.entries(res.stopList).forEach(([id, info]) => {
        const zh = info && info.name ? info.name.zh : '';
        if (zh && !ghStopNameMap[String(id).toUpperCase()]) ghStopNameMap[String(id).toUpperCase()] = zh;
      });
      try { localStorage.setItem('gh_stop_names_v2', JSON.stringify(ghStopNameMap)); } catch (e) {}
    }
  } catch (e) {
    console.warn('無法載入站名對照表:', e);
  }
}

function getStopTag(rawName, id) {
  // 優先從站名提取括號內嘅官方站柱編號，格式如 (KW126)、(SS445)
  const m = String(rawName || '').match(/\(([A-Z]{2}\d{3})\)/);
  if (m) return `[${m[1]}]`;
  
  // 第34輪：唔再顯示完整 16 位 hex ID（用戶要求改返做車站位名）——搵唔到有意義編號就留空
  
  // fallback: 從 stop ID 提取有意義的識別碼
  if (id) {
    const idStr = String(id).toUpperCase();
    // 嘗試匹配 ID 中的字母+數字組合（如 AC944）
    const m2 = idStr.match(/([A-Z]{2}\d{3})/);
    if (m2) return `[${m2[1]}]`;
    // 第34輪：最後 fallback 不再露出 16 位 hex ID，改回空字串（寧願無 tag 都唔好顯示醜樣 code）
    return '';
  }
  return '';
}

function fmtKmbStop(rawName, id) {
  // 移除站名中已有的括號編號，避免重複
  let clean = String(rawName || '').replace(/\s*\([A-Z]{2}\d{3}\)/g, '').trim();
  if (!clean && id) clean = String(id);
  // 月台編號：優先用 Fandom wiki 對照表（source/pole_map.js）按 ID 直接查
  const poleMap = window.POLE_MAP || {};
  let code = id ? (poleMap[String(id).toUpperCase()] || '') : '';
  // 月台編號 fallback：如果呢個 ID 唔在 POLE_MAP，試下用站名反查（同站名嘅其他站可能有編號）
  if (!code && clean) code = getPoleCodeByName(clean);
  if (code) return `${clean} (${code})`;
  const tag = getStopTag(rawName, id);
  return tag ? `${clean} ${tag}` : clean;
}

// 將一個 KMB 站物件寫入快取映射（同時記錄原始站名供月台編號反查）
function indexKmbStop(s) {
  state.kmbStopsMap[s.stop] = fmtKmbStop(s.name_tc, s.stop);
  stopRawNameById[String(s.stop).toUpperCase()] = String(s.name_tc || '');
}

// ======== 第34輪：站名解析保底——確保任何情況下都唔會喺 UI 露出 16 位 hex ID ========
// KMB 全站點清單只載入一次（背景載入失敗／超時時，詳細面板同搜尋都會即場補載入）
let kmbStopsPromise = null;
function ensureKmbStops() {
  if (state.kmbStopsList.length > 0 && Object.keys(state.kmbStopsMap).length > 0) return Promise.resolve(true);
  if (!kmbStopsPromise) {
    kmbStopsPromise = safeFetch(`${API.KMB}/stop`).then(res => {
      const data = res && res.data;
      if (Array.isArray(data) && data.length) {
        state.kmbStopsList = data;
        try { localStorage.setItem('kmb_stops_v3', JSON.stringify(data)); } catch (e) {}
        poleNameIndex = null; // 站點清單更新後重建月台編號反查索引
        data.forEach(indexKmbStop);
        return true;
      }
      kmbStopsPromise = null; // 失敗就重置，下次再試
      return false;
    }).catch(() => { kmbStopsPromise = null; return false; });
  }
  return kmbStopsPromise;
}
// 站名三層查詢：KMB 站點清單 → GitHub 站名對照表（ghStopNameMap）→ 空字串（呼叫端自己决定最後 fallback）
function stopNameOf(id) {
  const up = String(id == null ? '' : id).toUpperCase();
  if (!up) return '';
  return state.kmbStopsMap[up] || state.kmbStopsMap[id] || ghStopNameMap[up] || ghStopNameMap[String(id)] || '';
}
// ======== 第34輪：站名解析保底 END ========

// 月台編號「站名反查」索引：站名 -> 月台編號（延遲建立，補 POLE_MAP 漏咗嘅 ID）
function getPoleCodeByName(name) {
  if (!poleNameIndex) buildPoleNameIndex();
  return poleNameIndex[String(name || '').trim()] || '';
}

function buildPoleNameIndex() {
  const map = window.POLE_MAP || {};
  poleNameIndex = {};
  state.kmbStopsList.forEach(s => {
    const code = map[String(s.stop).toUpperCase()];
    if (code) {
      const clean = String(s.name_tc || '').replace(/\s*\([A-Z]{2}\d{3}\)/g, '').trim();
      if (clean && !poleNameIndex[clean]) poleNameIndex[clean] = code;
    }
  });
}

// 移除 UTF-8 BOM（JSON_BUS.json 開頭有 \uFEFF，直接 JSON.parse 會報錯）
function stripBom(s) {
  return s.charCodeAt(0) === 0xFEFF ? s.slice(1) : s;
}

async function safeFetch(url, opt = {}) {
  // 第34輪：timeout 分級——車資大檔 30 秒；KMB 全站點清單（/stop，數 MB）20 秒（iOS Safari 網絡較慢，原本 4.5 秒成日超时，令站名對照表空晒、詳細資料退化做 16 位 code）；其他 API 維持 4.5 秒
  let msTimeout = 4500;
  if (url.indexOf('routes-fares-geojson') >= 0 || url.indexOf('routeFareList') >= 0) msTimeout = 30000;
  else if (/\/stop\/?$/.test(url)) msTimeout = 20000;
  // 第34輪：網絡唔穩時自動多試一次（iOS Safari 偶發超时／斷流係「搜尋冇資料」根因之一）；每次尝试都用全新 AbortController，避免重試時沿用已 abort 嘅 signal
  let lastErr;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const ctrl = new AbortController();
    const tid = setTimeout(() => ctrl.abort(), msTimeout);
    try {
      const res = await fetch(url, { ...opt, signal: ctrl.signal });
      clearTimeout(tid);
      const txt = stripBom(await res.text());
      return txt ? JSON.parse(txt) : {};
    } catch (e) {
      clearTimeout(tid); lastErr = e;
      if (attempt === 1) await new Promise(r => setTimeout(r, 400)); // 短咁等再重试一次
    }
  }
  throw lastErr;
}

// 車資本地快照：fetch_pole_map.py 一併產生 source/fare_map.js（window.FARE_MAP）
function applyFareSnapshot() {
  const snap = window.FARE_MAP;
  if (!snap || Object.keys(state.fareMap).length > 0) return;
  state.fareMap = snap;
}

// ======== 第28輪：分站車資（分段收費）索引 ========
// 數據來源：data.hkbus.app/routeFareList.min.json（同 loadStopPoleMap 共用同一個 fetch promise，唔會重複下載 8MB）。
// 對齊規則（已用運輸署官方 FARE_BUS.xml／FARE_GMB.xml 交叉驗證）：每個路線方向 entry 入面，
// fares[i] ＝喺 stops[op][i] 呢個站上車、去終點嘅車資；fares 長度＝stops 長度－1（終點站冇「上車站車資」）。
// 顯示語意：「由此站搭去終點要幾錢」——所以同一條路線不同站嘅車資會唔同（分段收費），正係用戶要求嘅效果。
const STOP_FARE_CACHE_KEY = 'stop_fares_v1';
const STOP_FARE_TTL_MS = 7 * 24 * 3600 * 1000; // 快照 7 天過期，过期自動背景更新
let rflPromise = null;
function getRouteFareList() {
  if (!rflPromise) rflPromise = safeFetch(API.HKBUS_ROUTEFARELIST).catch(e => { rflPromise = null; throw e; });
  return rflPromise;
}
// 由 routeList 建立「op|路線 -> {站ID: 車資}」索引；同一站 ID 喺多個方向／服務類型出現時，以第一個為準（分段收費基本上同方向無關）
function buildStopFareIndex(routeListObj) {
  const idx = {};
  Object.values(routeListObj || {}).forEach(v => {
    if (!v || !v.route) return;
    const co = (v.co || [])[0]; if (!co) return;
    const fares = v.fares; if (!Array.isArray(fares)) return;
    const stopsObj = v.stops || {};
    let arr = stopsObj[co];
    if (!Array.isArray(arr)) { const k = Object.keys(stopsObj).find(kk => Array.isArray(stopsObj[kk])); arr = k ? stopsObj[k] : null; }
    if (!Array.isArray(arr)) return;
    const key = String(co).toLowerCase() + '|' + String(v.route).trim();
    const map = idx[key] || (idx[key] = {});
    const n = Math.min(arr.length, fares.length);
    for (let i = 0; i < n; i++) {
      const sid = String(arr[i]).toUpperCase(); // KMB hex ID 統一大寫；GMB 數字 ID 不受影響
      if (!(sid in map)) map[sid] = fares[i];
    }
  });
  state.stopFareIndex = idx;
}
// 載入分站車資：先讀 localStorage 快照（7天 TTL），过期／冇快照就先同步等网络更新；成功後通知 app.js 重渲染車輛列表
async function loadStopFares() {
  try {
    const c = JSON.parse(localStorage.getItem(STOP_FARE_CACHE_KEY) || 'null');
    if (c && c.ts && Date.now() - c.ts < STOP_FARE_TTL_MS && c.idx && typeof c.idx === 'object') { state.stopFareIndex = c.idx; return true; }
  } catch (e) { /* 快照壞掉就當冇，靠网络更新補救 */ }
  const res = await getRouteFareList();
  if (!res || !res.routeList) throw new Error('routeFareList 缺少 routeList');
  buildStopFareIndex(res.routeList);
  try { localStorage.setItem(STOP_FARE_CACHE_KEY, JSON.stringify({ ts: Date.now(), idx: state.stopFareIndex })); }
  catch (e) { console.warn('分站車資快照寫入失敗（可能超出配額），本次僅記憶體有效:', e); }
  return true;
}
// 查詢某站嘅「由此站去終點」車資；查唔到回傳 null，由呼叫端 fallback 做全程車資
function stopFareOf(op, route, stopId) {
  if (stopId == null || stopId === '') return null;
  const m = state.stopFareIndex[String(op || 'KMB').toLowerCase() + '|' + String(route == null ? '' : route).trim()];
  if (!m) return null;
  const f = m[String(stopId).toUpperCase()];
  return (f === undefined || f === null || f === '') ? null : f;
}
// ======== 第28輪：分站車資索引 END ========

// 第30輪：SVG icon——巴士＋時鐘圖案，代表交通工具到站時間查詢
function initAppleIcon() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180" viewBox="0 0 100 100">
    <rect width="100" height="100" rx="22" fill="#e31937"/>
    <!-- 巴士車身 -->
    <rect x="18" y="35" width="64" height="38" rx="8" fill="#fff"/>
    <!-- 巴士窗 -->
    <rect x="24" y="40" width="20" height="14" rx="3" fill="#e31937" opacity=".3"/>
    <rect x="56" y="40" width="20" height="14" rx="3" fill="#e31937" opacity=".3"/>
    <!-- 巴士車頭燈 -->
    <circle cx="28" cy="65" r="4" fill="#fbbf24"/>
    <circle cx="72" cy="65" r="4" fill="#fbbf24"/>
    <!-- 巴士車輪 -->
    <circle cx="30" cy="78" r="6" fill="#1f2937"/>
    <circle cx="70" cy="78" r="6" fill="#1f2937"/>
    <!-- 時鐘（右上角）-->
    <circle cx="75" cy="25" r="14" fill="#fff" stroke="#e31937" stroke-width="2.5"/>
    <line x1="75" y1="25" x2="75" y2="18" stroke="#e31937" stroke-width="2.5" stroke-linecap="round"/>
    <line x1="75" y1="25" x2="80" y2="25" stroke="#e31937" stroke-width="2" stroke-linecap="round"/>
  </svg>`;
  const img = new Image();
  img.onload = () => {
    const c = document.createElement('canvas'); c.width = 180; c.height = 180;
    c.getContext('2d').drawImage(img, 0, 0);
    const link = document.getElementById('apple-icon');
    if (link) link.href = c.toDataURL('image/png');
  };
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}
// ======== [1/4] END ========
// ======== [2/4] 三大巴士路線合併載入與泡泡篩選鍵盤 ========
async function loadAllDataFast() {
  const cRoutes = localStorage.getItem('all_routes_v3');
  const cStops = localStorage.getItem('kmb_stops_v3');
  if (cRoutes) { state.allRoutes = JSON.parse(cRoutes); renderKeypad(); }
  if (cStops) {
    state.kmbStopsList = JSON.parse(cStops);
    poleNameIndex = null; // 站點清單更新後，月台編號反查索引需要重建
    state.kmbStopsList.forEach(indexKmbStop);
  }
  const mtrList = ['506','K12','K14','K17','K18','K51','K51A','K52','K52A','K53','K54','K58','K65','K66','K68','K73','K74','K75A','K76']
    .map(r => ({ op: 'MTR', route: r, orig_tc: '港鐵接駁巴士', dest_tc: '' }));
  const [kmbR, ctbR, kmbS] = await Promise.allSettled([
    safeFetch(`${API.KMB}/route/`),
    safeFetch(`${API.CTB}/route/ctb`),
    safeFetch(`${API.KMB}/stop`)
  ]);
  const merged = [...mtrList];
  if (kmbR.status === 'fulfilled' && kmbR.value.data) {
    kmbR.value.data.forEach(r => merged.push({ ...r, op: 'KMB' }));
  }
  if (ctbR.status === 'fulfilled' && ctbR.value.data) {
    ctbR.value.data.forEach(r => merged.push({ ...r, op: 'CTB' }));
  }
  if (merged.length > mtrList.length) {
    state.allRoutes = merged;
    localStorage.setItem('all_routes_v3', JSON.stringify(merged));
    renderKeypad();
  }
  if (kmbS.status === 'fulfilled' && kmbS.value.data) {
    state.kmbStopsList = kmbS.value.data;
    localStorage.setItem('kmb_stops_v3', JSON.stringify(state.kmbStopsList));
    poleNameIndex = null; // 站點清單更新後，月台編號反查索引需要重建
    state.kmbStopsList.forEach(indexKmbStop);
  }
}

// 第14輪：路線編號→營運商顏色統一函數（KMB紅＞CTB黃褐＞MTR藍），主列表同搜尋結果共用
function opColorOf(route) {
  return /^[1-9]/.test(route) ? '#e31937' : (['A','E','N','S'].some(p => String(route).startsWith(p)) ? '#b45309' : (/^K\d/.test(route) ? '#1e40af' : '#6b7280'));
}

// 第11輪：路線池篩選——「巴士」= KMB+CTB+MTR 合併；第23輪：小巴/叮叮接入 GMB/TRAM 模組（動態數據、零寫死）
function routePool() {
  if (state.filterOp === 'BUS') return state.allRoutes.filter(r => ['KMB', 'CTB', 'MTR'].includes(r.op));
  if (state.filterOp === 'MINIBUS') return window.GMB ? window.GMB.routeList() : [];
  if (state.filterOp === 'TRAM') return window.TRAM ? window.TRAM.routeList() : [];
  if (state.filterOp === 'ALL') return state.allRoutes;
  return state.allRoutes.filter(r => r.op === state.filterOp);
}

function renderKeypad() {
  const pool = routePool();
  const allowed = new Set();
  pool.forEach(r => { if (r.route.startsWith(state.typed) && r.route.length > state.typed.length) allowed.add(r.route[state.typed.length]); });
  const nums = ['1','2','3','4','5','6','7','8','9','0'];
  const alphas = ['A','B','C','D','E','F','H','K','M','N','P','R','S','T','W','X'];
  // 第27輪：英文鍵首個字顏色——N＝黃（綠巴）、A＝紅（城巴）；NA 開頭用黃。只喺未輸入任何字時先 coloring，避免影響後續按鍵
  const alphaColor = k => {
    if (state.typed) return '';
    if (k === 'N') return '#b45309';
    if (k === 'A') return '#e31937';
    return '';
  };
  document.getElementById('num-pad').innerHTML = nums.map(k => `<button class="key-btn" ${allowed.has(k) ? '' : 'disabled'} onclick="pressKey('${k}')">${k}</button>`).join('');
  document.getElementById('alpha-pad').innerHTML = alphas.map(k => { const c = alphaColor(k); return `<button class="key-btn" style="${c ? `color:${c};` : ''}" ${allowed.has(k) ? '' : 'disabled'} onclick="pressKey('${k}')">${k}</button>`; }).join('');
  const disp = document.getElementById('typed-route');
  disp.textContent = state.typed || '輸入路線';
  disp.style.color = state.typed ? '#1f2937' : '#9ca3af';
  // 問題4：英文選字區同數字鍵盤（底部「0」鍵）保持完全相同高度
  const numPad = document.getElementById('num-pad');
  const alphaPad = document.getElementById('alpha-pad');
  if (numPad && alphaPad) alphaPad.style.maxHeight = numPad.offsetHeight ? numPad.offsetHeight + 'px' : '';
}
// ======== [2/4] END ========
// ======== [3/4] 雙地圖切換、8班最快班次顯示與尾端 (編號) 格式 ========
function loadLeaflet() {
  return new Promise(resolve => {
    if (typeof L !== 'undefined') return resolve(true);
    
    // 检测是否为 file:// 协议或本地文件
    const isLocal = location.protocol === 'file:' || 
                    location.hostname === '' || 
                    location.hostname === 'localhost' ||
                    location.hostname === '127.0.0.1';
    
    // CSS: 先尝试 CDN，失败则用本地
    const css = document.createElement('link'); 
    css.rel = 'stylesheet'; 
    if (isLocal) {
      css.href = 'vendor/leaflet.css';
    } else {
      css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      css.onerror = () => { css.href = 'vendor/leaflet.css'; };
    }
    document.head.appendChild(css);
    
    // JS: 先尝试 CDN，失败则用本地
    const js = document.createElement('script'); 
    if (isLocal) {
      js.src = 'vendor/leaflet.js';
    } else {
      js.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      js.onerror = () => { js.src = 'vendor/leaflet.js'; js.onload = () => resolve(true); js.onerror = () => resolve(false); };
    }
    js.onload = () => resolve(true); 
    document.body.appendChild(js);
  });
}

// 第12輪背景：OSM 會將「Access blocked」封鎖頁面當成正常圖片（HTTP 200）派給被鎖客戶端，tileerror 唔觸發
// 第13輪：實測發現 CARTO basemaps 已改成要 API key（無 key 就派 2KB「API KEY REQUIRED」警告圖），
// 所以備援鏈改用實測可用嘅 OSM DE（d.tile.openstreetmap.de）＋ OSM FR HOT（a.tile.openstreetmap.fr/hot）
const TILE_SOURCES = [
  { url: 'https://' + 'tile.openstreetmap' + '.org/{z}/{x}/{y}.png', attr: '&copy; OpenStreetMap contributors' },
  { url: 'https://' + 'd.tile.openstreetmap' + '.de/{z}/{x}/{y}.png', attr: '&copy; OpenStreetMap contributors (OSM DE)' },
  { url: 'https://a.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png', attr: '&copy; OpenStreetMap contributors (OSM FR HOT)' }
];

// 探測一個磚塊來源有冇被鎖：fetch 三張地理位置相距好遠嘅磚塊（亞洲/歐洲/美洲），
// 任何一張 !ok，或三張位元組完全相同（=全部係同一張封鎖圖）→ 判定被鎖
async function probeTileSource(urlTemplate) {
  try {
    const xs = [6694, 2000, 6000];
    const bufs = [];
    for (const x of xs) {
      const res = await fetch(urlTemplate.replace('{z}', '13').replace('{x}', String(x)).replace('{y}', '3200'), { cache: 'no-store' });
      if (!res.ok) return false; // 403/429 → 被鎖
      bufs.push(new Uint8Array(await res.arrayBuffer()));
    }
    const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    return !(same(bufs[0], bufs[1]) && same(bufs[1], bufs[2])); // 三張完全一樣 → 封鎖圖
  } catch (e) { return false; }
}

function createTileLayerWithFallback(map) {
  let current = null, osmErrors = 0;
  const useSource = idx => {
    if (idx >= TILE_SOURCES.length || !TILE_SOURCES[idx]) return;
    if (current) map.removeLayer(current);
    osmErrors = 0;
    current = L.tileLayer(TILE_SOURCES[idx].url, { attribution: TILE_SOURCES[idx].attr, maxZoom: 19 });
    current.on('tileerror', () => { if (++osmErrors >= 3) useSource(idx + 1); }); // HTTP 錯誤路徑：自動升級去下一個來源
    current.addTo(map);
  };
  // 初始化探測：平行探測所有來源，揀第一個可用嘅；全部探測失敗就用返第一個（交由 tileerror 路徑接手）
  Promise.all(TILE_SOURCES.map(s => probeTileSource(s.url))).then(results => {
    const firstGood = results.findIndex(Boolean);
    useSource(firstGood >= 0 ? firstGood : 0);
  }).catch(() => useSource(0));
}

// Google Map iframe - 使用正確嘅 embed URL（唔需要 API key）
function updateGoogleMapFrame(lat, lng) {
  const gHost = 'maps.google' + '.com';
  // 使用簡單嘅 embed URL，支援基本互動
  document.getElementById('gmap-frame').src = `https://${gHost}/maps?q=${lat},${lng}&z=${DEFAULT_ZOOM}&output=embed`;
}

// Google Map markers - 使用 Leaflet overlay
function updateGoogleMapMarkers(lat, lng) {
  // 如果係 Google Map 模式，隱藏 Leaflet map
  if (state.useGoogleMap) {
    document.getElementById('osm-map').classList.add('hidden');
    return;
  }
}

async function renderMaps(lat, lng) {
  state.lat = lat; state.lng = lng;
  updateGoogleMapFrame(lat, lng);
  if (!(await loadLeaflet()) || typeof L === 'undefined') return;
  programmaticMove = true; // 防護：程式 setView 引起嘅 moveend 唔好觸發附近站更新
  if (!state.map) {
    state.map = L.map('osm-map', { zoomControl: false }).setView([lat, lng], DEFAULT_ZOOM);
    createTileLayerWithFallback(state.map);
    state.map.on('click', e => updateNearby(e.latlng.lat, e.latlng.lng));
    // 問題5：用戶拖曳地圖放手（moveend）後，自動以新中心點更新附近站
    state.map.on('moveend', () => {
      if (programmaticMove) return;
      setLocateActive(false); // 第16輪：用戶拖曳改咗位置 → 取消「定位」鍵揀中狀態
      clearTimeout(moveEndTimer);
      moveEndTimer = setTimeout(() => {
        const c = state.map.getCenter();
        updateNearbyIfMoved(c.lat, c.lng); // 第37輪：移動超過100米先更新＋重置倒數（拖曳會熄定位燈）
      }, 300);
    });
  } else { state.map.setView([lat, lng], DEFAULT_ZOOM); }
  setTimeout(() => { programmaticMove = false; if (state.map) state.map.invalidateSize(); }, 400);
}


// 載入路線車資資料（從運輸署開放數據 - GeoJSON格式）
async function loadFareData() {
  try {
    const res = await safeFetch(API.FARE_DATA);
    // JSON_BUS.json 係 GeoJSON FeatureCollection 格式
    if (res && res.type === 'FeatureCollection' && Array.isArray(res.features)) {
      // 建立 routeNameC -> fullFare 映射（取每條路線第一個出現的 fullFare）
      const fareMap = {};
      res.features.forEach(feature => {
        if (!feature.properties) return;
        
        const props = feature.properties;
        const routeName = props.routeNameC || props.routeNameS || props.routeNameE;
        const fullFare = props.fullFare;
        
        // 只儲存每條路線第一次出現嘅 fullFare（避免重複）
        if (routeName && fullFare !== undefined && !fareMap[routeName]) {
          fareMap[routeName] = fullFare;
        }
      });
      
      state.fareMap = fareMap;
    }
  } catch (e) {
    console.warn('無法載入車資資料:', e);
  }
}

// 車資 fallback：如果 JSON_BUS.json 失敗，改用 hk-bus-crawling routeList 嘅 fares 欄位
async function loadFareDataFallback() {
  if (Object.keys(state.fareMap).length > 0) return;
  try {
    const res = await safeFetch(API.HKBUS_ROUTEFARELIST);
    if (res && res.routeList) {
      const fareMap = {};
      Object.values(res.routeList).forEach(entry => {
        const route = entry.route;
        const fares = entry.fares;
        if (route && Array.isArray(fares)) {
          // 取該路線第一個非 null 嘅車資
          const firstFare = fares.find(f => f !== null && f !== undefined);
          if (firstFare !== undefined && !fareMap[route]) fareMap[route] = firstFare;
        }
      });
      state.fareMap = fareMap;
    }
  } catch (e) {
    console.warn('車資 fallback 載入失敗:', e);
  }
}

function getPoleNumber(stopId, stopName) {
  // 先查官方對照表（從 API 動態載入）
  if (state.stopPoleMap[stopId]) return state.stopPoleMap[stopId];
  
  // KMB Stop List API 唔包含站柱編號，所以呢度會返回空字串
  // 站柱編號需要從其他來源（如 KMB官網）獲取
  return '';
}

// pickNearbyStop 而家只係用嚟高亮地圖 marker，ETA 已經由 loadAllNearbyEtas() 載入
// 第16輪：記錄用戶揀選嘅站（selectedStopId）＋停用定位highlight＋防護 moveend 唔好重置下拉選項
// 第32輪：持續定位（watchPosition）——之前只用 getCurrentPosition 攞一次，移動緊時列表唔會跟住更新，但定位燈又著住，好誤導。
// 而家【定位】鍵係開關制：撳一下開始持續定位（燈著＋移動超過300米自動更新列表），再撳一下關閉（燈熄）；用戶拖曳地圖／揀站都會自動停返持續定位
let geoWatchId = null;
let geoPollTimer = null;        // 第38輪：定位開啟期間每2秒主動攞一次位置（用戶要求）
let geoForceUpdate = false;     // 第39輪：每次開定位後首次攞到位置→強制更新車輛列表（唔受50米閾值限制），解決「定完位列表消失」
function stopGeoWatch() {
  if (geoWatchId !== null) { try { navigator.geolocation.clearWatch(geoWatchId); } catch (e) {} geoWatchId = null; }
  if (geoPollTimer !== null) { clearInterval(geoPollTimer); geoPollTimer = null; } // 第38輪：停輪詢
}
function startGeoWatch() {
  if (!navigator.geolocation) return false;
  stopGeoWatch();
  geoForceUpdate = true; // 第39輪：每次撳定位／開機自動定位→首次成功攞到位置就強制更新列表
  const onPos = p => { // 第37輪：每次 GPS 更新→存低位置＋著燈；第39輪：開定位後首次定位強制更新（開機首次等2秒），其後移動超過50米先更新
    selectedStopId = null; saveLastPos(p.coords.latitude, p.coords.longitude); setLocateActive(true);
    autoRefreshS = 20; // 第38輪：攞到位置→還原20秒自動刷新
    if (geoForceUpdate) {
      geoForceUpdate = false;
      const la = p.coords.latitude, ln = p.coords.longitude, delay = bootGeoPending ? 2000 : 0; // 開機首次定位等2秒（第37輪要求），其後即時更新
      if (bootGeoPending) bootGeoPending = false;
      setTimeout(() => updateNearby(la, ln), delay);
    } else {
      updateNearbyIfMoved(p.coords.latitude, p.coords.longitude, GPS_MOVE_THRESHOLD_M);
    }
  };
  const onErr = () => { // 定位失敗（拒絕授權／無訊號）→停watch＋熄燈，fallback 上次背景位置或預設座標；第37輪：未能取得位置→自動刷新改10秒一次
    stopGeoWatch(); setLocateActive(false);
    autoRefreshS = 10; refreshCountdown = Math.min(refreshCountdown, 10);
    const lp = loadLastPos();
    if (lp) updateNearbyIfMoved(lp.lat, lp.lng); else updateNearbyIfMoved(DEFAULT_POS.lat, DEFAULT_POS.lng);
  };
  geoWatchId = navigator.geolocation.watchPosition(onPos, onErr, { enableHighAccuracy: true, timeout: 8000, maximumAge: 120000 }); // 第37輪：高精度定位
  // 第38輪：每2秒主動攞一次位置（用戶要求「地圖定位改為每2秒更新一次位置」）；手動拖曳地圖會經 moveend→setLocateActive(false)→stopGeoWatch 取消晒所有追蹤
  geoPollTimer = setInterval(() => {
    if (geoWatchId === null) { clearInterval(geoPollTimer); geoPollTimer = null; return; } // 定位已關閉→停輪詢
    navigator.geolocation.getCurrentPosition(onPos, () => {}, { enableHighAccuracy: true, timeout: 8000, maximumAge: 0 });
  }, 2000);
  return true;
}
function setLocateActive(on) { const b = document.getElementById('locate-btn'); if (b) b.classList.toggle('active', !!on); if (!on) stopGeoWatch(); }
window.pickNearbyStop = async idx => {
  const s = state.nearStops[idx];
  if (!s) return;
  selectedStopId = String(s.stop); // 第16輪：記住揀選站，updateNearby 重建下拉後還原，唔會跳返「0.全部」
  setLocateActive(false);          // 第16輪：用戶手動揀咗車站 → 取消「定位」鍵嘅揀中狀態
  document.getElementById('nearby-stop-select').value = s.stop;
  updateGoogleMapFrame(s.lat, s.long);
  // 問題5：手機點擊列表行時，地圖同步移到該站并高亮该行；第16輪：加 programmaticMove 防護，避免 moveend 觸發 updateNearby 重置下拉
  if (state.map) {
    programmaticMove = true;
    state.map.setView([parseFloat(s.lat), parseFloat(s.long)], DEFAULT_ZOOM);
    clearTimeout(moveEndTimer);
    moveEndTimer = setTimeout(() => { programmaticMove = false; }, 400);
  }
  // 第37輪：揀咗站→重排列表（該站嘅車排喺置頂下面、其他車前面）＋滾返最頂
  if (lastEtaRows.length > 0) { renderEtaList(lastEtaRows); const le = document.getElementById('nearby-eta-list'); if (le) le.scrollTop = 0; }
};

// 更新車資顯示
function updateFareDisplay() {
  const fareDiv = document.getElementById('fare-display');
  if (!fareDiv) return;
  
  // 取得目前選擇嘅路線（從 ETA 列表）
  const etaList = document.getElementById('nearby-eta-list');
  if (!etaList || !state.fareMap || Object.keys(state.fareMap).length === 0) {
    fareDiv.style.display = 'none';
    return;
  }
  
  // 提取所有路線編號
  const routes = new Set();
  etaList.querySelectorAll('strong:not([data-ext])').forEach(el => { // 第23輪：排除綠巴/電車行（車資已喺行內顯示，唔混入巴士車資總結）
    const text = el.textContent.trim();
    if (/^[A-Z0-9]+$/i.test(text)) routes.add(text);
  });
  
  // 顯示有車資資料嘅路線
  const fareInfo = Array.from(routes).map(r => {
    const fare = state.fareMap[r];
    return fare ? `${r}: $${fare}` : null;
  }).filter(Boolean);
  
  if (fareInfo.length > 0) {
    fareDiv.innerHTML = `<strong>💰 全程車資：</strong>${fareInfo.join('、')}`;
    fareDiv.style.display = 'block';
  } else {
    fareDiv.style.display = 'none';
  }
}

// 載入所有附近站嘅 ETA，按時間排序
async function loadAllNearbyEtas() {
  if (etaRefreshing) return; // 防止 10 秒自動更新重疊請求
  etaRefreshing = true;
  try {
  // 確保站名對照表已載入（避免渲染時 ghStopNameMap 仲係空）
  if (Object.keys(ghStopNameMap).length === 0) await loadStopPoleMap();
  // 第27輪：未有列表前唔刪除本身數據——nearStops 空嘅原因好多（站點清單未載入／查詢失敗），
  // 呢啲情況保留現有列表＋快照；只有成功取得資訊但附近完全無車，先可以用空數據顯示
  if (state.nearStops.length === 0) {
    const stopsReady = state.kmbStopsList.length > 0 || !!(window.GMB && window.GMB.routeList().length);
    if (!stopsReady) return; // 站點清單仲未載入→保留現有列表，唔清空
    document.getElementById('nearby-eta-list').innerHTML = `<p style="color:#6b7280;font-size:0.78rem;padding:4px 0;">${NEARBY_RADIUS_M}米內無附近站</p>`;
    return;
  }
  
  // 第23輪：按來源分派 ETA 查詢——KMB 用官方 stop-eta API；綠巴用運輸署 etagmb 實時 API；電車無實時數據（另行附加 presence 行）
  // 第27輪：改用 allSettled——單一站失敗／超時唔會拖死成個列表渲染
  const etaPromises = state.nearStops.map(async (stop, idx) => {
    try {
      if (stop.op === 'GMB') {
        const rows = await window.GMB.etaRowsForStop(stop.stop);
        return rows.map(r => ({ ...r, stopIdx: idx }));
      }
      const res = await safeFetch(`${API.KMB}/stop-eta/${stop.stop}`);
      return (res.data || []).filter(x => x.eta).map(x => ({ ...x, op: 'KMB', stopIdx: idx }));
    } catch (e) {
      console.warn(`無法載入站點 ${stop.stop} 嘅 ETA:`, e);
      return [];
    }
  });
  
  // 第27輪：區分「成功但無車」同「全部失敗」——全部失敗（例如網絡斷）保留現有列表＋快照，唔清空
  const settled = await Promise.allSettled(etaPromises);
  const anyFulfilled = settled.some(r => r.status === 'fulfilled');
  if (!anyFulfilled && state.nearStops.length > 0) return; // 全部查詢失敗→保留現有數據，唔刪除
  const allRows = settled.filter(r => r.status === 'fulfilled').flatMap(r => r.value);
  
  // 合併所有 ETA，按時間排序（第23輪：KMB＋綠巴統一合并；key 仍係 route+stopIdx）
  const mergedRoutes = {};
  allRows.forEach(x => {
    // 綠巴 diff 本身係分鐘數；KMB 係 timestamp 要計差值
    const mins = x.op === 'GMB' ? Math.max(0, x.mins) : Math.max(0, Math.round((new Date(x.eta) - Date.now()) / 60000));
    const key = `${x.route}_${x.stopIdx}`; // 用 route+stopIdx 做 unique key
    
    if (!mergedRoutes[key]) {
      mergedRoutes[key] = { ...x, mins, etas: [mins], stop: state.nearStops[x.stopIdx]?.stop || '' };
    } else if (mergedRoutes[key].etas.length < 2) {
      mergedRoutes[key].etas.push(mins);
      mergedRoutes[key].etas.sort((a, b) => a - b);
      mergedRoutes[key].mins = mergedRoutes[key].etas[0];
    }
  });
  
  // 按第一個時間排序；第27輪：成功攞到數據就存快照，畀下次開頁即時還原
  const sortedRoutes = Object.values(mergedRoutes).sort((a, b) => a.mins - b.mins);
  if (sortedRoutes.length > 0) saveEtaSnapshot(sortedRoutes);
  lastAllRows = sortedRoutes; // 第38輪：記錄完整未篩選行，畀篩選鍵即時篩選
  
  // 第23輪：電車停 Station（電車站）無官方實時 API——喺列表尾部附加「無實時到站」presence 行（叮叮徽章點著）
  const tramRows = state.nearStops.filter(s => s.op === 'TRAM').map(s => ({
    route: '叮叮', dest_tc: '', mins: 9999, etas: [], op: 'TRAM', stop: s.stop, stopName: s.name_tc
  }));
  
  renderNearbyFiltered(sortedRoutes, tramRows); // 第25輪：先按篩選 chips（BUS/小巴/叮叮）過濾，再顯示最多20條路線＋電車 presence 行
  } finally { etaRefreshing = false; }
}

// 第38輪：純客戶端篩選——直接喺完整行陣列入面篩，唔使等網絡請求（篩選鍵即時生效）
function filterRowsByOp(rows) {
  if (state.filterOp === 'BUS') return rows.filter(x => (x.op || 'KMB') === 'KMB');
  if (state.filterOp === 'MINIBUS') return rows.filter(x => x.op === 'GMB');
  if (state.filterOp === 'TRAM') return rows.filter(x => x.op === 'TRAM');
  return rows;
}
// 第25輪：附近站列表來源篩選——state.filterOp 同時控制搜尋鍵盤同附近列表；'ALL'/其他＝全部顯示
function renderNearbyFiltered(sortedRoutes, tramRows) {
  const all = sortedRoutes.concat(tramRows);
  lastAllRows = all; // 第38輪：記錄完整行，畀篩選鍵即時篩选用
  renderEtaList(filterRowsByOp(all));
}
// 第25輪：篩選 chips 同步；第26輪：合併晒喺下方 op-bubbles（4粒：全部/巴士/小巴/叮叮）
function syncFilterChips() {
  document.querySelectorAll('#op-bubbles .pill').forEach(b => b.classList.toggle('active', b.dataset.op === state.filterOp));
}

// ======== 第26輪：點擊車輛列表行→彈出 iframe 詳細資料面板（佔據車輛列表＋搜尋區），顯示該路線途經站；內有 ✕ 關閉制 ========
let vehicleDetailOv = null;
// 第27輪：關閉詳細面板——移除所有殘留嘅 #vehicle-detail-ov（用戶反映開咗多個時得一個關到，其他卡住；
// 根因係快速連點時舊面板未被追蹤，所以呢度直接清晒 DOM 入面所有同名面板）
window.closeVehicleDetail = () => {
  document.querySelectorAll('#vehicle-detail-ov').forEach(el => el.remove());
  vehicleDetailOv = null;
  document.body.classList.remove('detail-open'); // 第27輪：關閉後搜尋區回復正常
};
// 第27輪：詳細頁站點距離徽章——用而家位置（state.lat/lng）計呢個站幾遠；查唔到座標就空白
// 格式：<1公里＝XXX米；≥1公里＝X.X公里；最近嘅嗰個站另加「最近」高亮徽章
function detailStopDist(lat, lng) {
  if (lat == null || lng == null || !isFinite(state.lat)) return '';
  const d = haversineM(state.lat, state.lng, parseFloat(lat), parseFloat(lng));
  if (!isFinite(d)) return '';
  const txt = d < 1000 ? `${Math.round(d)}米` : `${(d / 1000).toFixed(1)}公里`;
  return ` <span class="eta-dist">${txt}</span>`;
}
// 第27輪：搵出成個路線站點清單入面距離而家位置最近嘅一站，畀詳細頁高亮用
function nearestStopIdxInList(list, getLat, getLng) {
  let best = -1, bestD = Infinity;
  list.forEach((s, i) => {
    const la = getLat(s), ln = getLng(s);
    if (la == null || ln == null || !isFinite(state.lat)) return;
    const d = haversineM(state.lat, state.lng, parseFloat(la), parseFloat(ln));
    if (isFinite(d) && d < bestD) { bestD = d; best = i; }
  });
  return best;
}

// 第27輪：詳細頁站點可點擊——地圖移到該站位置＋以該站為中心重新取得車輛列表資訊
window.focusDetailStop = (lat, lng) => {
  const la = parseFloat(lat), ln = parseFloat(lng);
  if (!isFinite(la) || !isFinite(ln)) return;
  selectedStopId = null; // 新位置→清除舊揀選站
  setLocateActive(false);
  if (state.map) {
    programmaticMove = true;
    state.map.setView([la, ln], DEFAULT_ZOOM);
    clearTimeout(moveEndTimer);
    moveEndTimer = setTimeout(() => { programmaticMove = false; }, 400);
  }
  updateNearby(la, ln); // 以該站為中心重新搵附近站＋刷新車輛列表
};

// 第27輪：詳細面板定位——用 requestAnimationFrame 延後一影，確保瀏覽器已完成佈局／滾動還原，
// 避免「開面板時企喺左下角、要改視窗大小先正常」嘅問題（getBoundingClientRect 喺版面未穩定時會影到舊位置）
function scheduleVehicleDetailPosition() {
  requestAnimationFrame(() => { positionVehicleDetail(); setTimeout(positionVehicleDetail, 60); });
}

window.showVehicleDetail = async x => {
  window.closeVehicleDetail(); // 每次彈新面板先關舊嗰個
  const op = x.op || 'KMB';
  let title = `${x.route}${x.dest_tc ? ' 往 ' + x.dest_tc : ''}`;
  let bodyHtml = '<p style="color:#6b7280;padding:8px 10px;">載入中...</p>';
  try {
    if (op === 'GMB') {
      // 綠巴：本機索引攞途經站（零額外 API call）；用目的地名配對方向，配唔中就揀第一個
      const dirs = window.GMB.directionsFor(x.route) || [];
      const d = dirs.find(dd => String(dd.dest).includes(String(x.dest_tc || ''))) || dirs[0];
      if (d && d.dest) title += `（往 ${d.dest}）`;
      const stops = d ? window.GMB.stopsForRoute(x.route, d.routeId, d.seq) : [];
      // 第27輪：每個站顯示距離而家幾遠（座標來自 GMB 索引 stopPos）；最近嘅一站高亮
      const gmbNearest = nearestStopIdxInList(stops, s => (window.GMB.stopPos(s.id) || {}).lat, s => (window.GMB.stopPos(s.id) || {}).lng);
      // 第27輪：綠巴車資（全程）顯示喺每行；第28輪：改用分站車資「由此站去終點」（每站可以唔同），查唔到先 fallback 全程
      const gmbFare = window.GMB.routeFare(x.route);
      bodyHtml = stops.length ? '<ol>' + stops.map((s, i) => { const p = window.GMB.stopPos(s.id); const fw = stopFareOf('GMB', x.route, s.id); const fare = fw != null ? fw : gmbFare; return `<li class="${i === gmbNearest ? 'nearest-stop' : ''}"${p ? ` onclick="focusDetailStop(${p.lat},${p.lng})"` : ''}>${String(s.name).replace(/^\d+\.\s*/, '')}${p ? detailStopDist(p.lat, p.lng) : ''}${i === gmbNearest ? ' <span class="nearest-badge">最近</span>' : ''}${fare != null ? ` <span class="eta-fare">$${fare}</span>` : ''}</li>`; }).join('') + '</ol>' : '<p style="color:#6b7280;padding:8px 10px;">搵唔到呢條綠巴路線嘅站點資料</p>';
    } else if (op === 'TRAM') {
      bodyHtml = '<p style="color:#6b7280;padding:8px 10px;font-size:0.85rem;">電車無實時到站數據（官方無公開 API）。請用下方搜尋鍵輸入路線編號（1～6）查看途經站。</p>';
    } else {
      // 第34輪：先確保全站點清單已載入（Safari 背景載入可能超时／未完成），否則站名會退化做 16 位 code
      await ensureKmbStops().catch(() => {});
      // KMB：兩個方向平行查詢，用「最後一個站名」配對目的地方向；配唔中就預設 outbound
      const [obRes, ibRes] = await Promise.allSettled([
        safeFetch(`${API.KMB}/route-stop/${x.route}/outbound/1`),
        safeFetch(`${API.KMB}/route-stop/${x.route}/inbound/1`)
      ]);
      const listOf = res => (res.status === 'fulfilled' ? (res.value.data || []) : []);
      let list = listOf(obRes);
      const ibList = listOf(ibRes);
      if (ibList.length && x.dest_tc) {
        const lastName = arr => state.kmbStopsMap[arr[arr.length - 1] && arr[arr.length - 1].stop] || '';
        if (!String(lastName(list)).includes(String(x.dest_tc)) && String(lastName(ibList)).includes(String(x.dest_tc))) list = ibList;
      }
      // 第27輪：每個站顯示距離而家幾遠（座標來自 KMB 站點清單 kmbStopsList）；最近嘅一站高亮
      const coordMap = {};
      state.kmbStopsList.forEach(s => { coordMap[String(s.stop).toUpperCase()] = s; });
      const kmbNearest = nearestStopIdxInList(list, s => (coordMap[String(s.stop).toUpperCase()] || {}).lat, s => (coordMap[String(s.stop).toUpperCase()] || {}).long);
      // 第27輪：KMB 車資（全程）顯示喺每行；第28輪：改用分站車資「由此站去終點」（每站可以唔同），查唔到先 fallback 全程
      const kmbFare = state.fareMap[x.route];
      bodyHtml = list.length ? '<ol>' + list.map((s, i) => { const c = coordMap[String(s.stop).toUpperCase()]; const fw = stopFareOf('KMB', x.route, s.stop); const fare = fw != null ? fw : kmbFare; return `<li class="${i === kmbNearest ? 'nearest-stop' : ''}"${c ? ` onclick="focusDetailStop(${c.lat},${c.long})"` : ''}>${stopNameOf(s.stop) || s.stop}${c ? detailStopDist(c.lat, c.long) : ''}${i === kmbNearest ? ' <span class="nearest-badge">最近</span>' : ''}${fare != null ? ` <span class="eta-fare">$${fare}</span>` : ''}</li>`; }).join('') + '</ol>' : '<p style="color:#6b7280;padding:8px 10px;">搵唔到呢條巴士路線嘅站點資料</p>';
    }
  } catch (err) { bodyHtml = `<p style="color:#991b1b;padding:8px 10px;">載入失敗：${(err && err.message) || err}</p>`; }
  // 第27輪：詳細面板改用純 DOM overlay（彻底移除 iframe）——iframe 內 dvh／滾動喺手機版不可靠，係「出界＋撥唔動」嘅根因
  const ov = document.createElement('div');
  ov.id = 'vehicle-detail-ov';
  // 第27輪：面板位置抽成獨立函數，視窗縮放／放大時會自動重新對位（原本開面板後一 zoom 就走位）
  ov.style.cssText = `position:fixed;z-index:10000;background:#fff;border-top:2px solid #e31937;display:flex;flex-direction:column;overflow:hidden;max-width:100vw;`;
  // 第27輪：手機版詳細面板高度用 calc(100dvh - 頂部偏移)，確保一定喺視窗入面；--vd-top 同步計多次（rAF＋60ms）
  const setVdTop = () => { if (vehicleDetailOv) vehicleDetailOv.style.setProperty('--vd-top', Math.max(document.getElementById('section-nearby').getBoundingClientRect().top, 0) + 'px'); };
  window.removeEventListener('resize', positionVehicleDetail);
  window.addEventListener('resize', positionVehicleDetail);
  scheduleVehicleDetailPosition();
  setVdTop();
  setTimeout(() => { setVdTop(); }, 60);
  // 第28輪：打開後即時自動滾動到「最近」站位置（用戶要求；原本延遲1秒，改用雙重 requestAnimationFrame——等瀏覽器完成首次佈局即刻碌，唔使等）
  const scrollToNearest = () => {
    const body = ov.querySelector('.detail-body');
    const nearestLi = body && body.querySelector('li.nearest-stop');
    if (body && nearestLi) body.scrollTop = Math.max(0, nearestLi.offsetTop - body.clientHeight / 2 + nearestLi.offsetHeight / 2);
  };
  requestAnimationFrame(() => requestAnimationFrame(scrollToNearest));
  const head = document.createElement('div');
  head.className = 'detail-head';
  head.innerHTML = `<span>${title}</span><button onclick="closeVehicleDetail()">✕ 關閉</button>`;
  // 第33輪：服務時間資料列（首班車／尾班車／班次）——數據來自運輸署官方「公共交通服務班次資料」数据集（headway.js 動態抓取，零寫死）
  const svc = window.HEADWAY ? window.HEADWAY.infoFor(x.route) : null;
  const bodyBox = document.createElement('div');
  bodyBox.className = 'detail-body';
  bodyBox.innerHTML = bodyHtml;
  ov.appendChild(head);
  if (svc) {
    const svcBar = document.createElement('div');
    svcBar.className = 'detail-svc';
    svcBar.innerHTML = `<span>首班車 <b>${svc.f}</b></span><span>尾班車 <b>${svc.l}</b></span><span>約 <b>${svc.h}</b> 分鐘一班</span>`;
    ov.appendChild(svcBar);
  }
  ov.appendChild(bodyBox);
  document.body.appendChild(ov);
  vehicleDetailOv = ov;
  document.body.classList.add('detail-open'); // 第27輪：開咗詳細頁→搜尋區禁用（CSS pointer-events:none＋半透明）
};

// 第15輪：置頂功能——最多 PIN_MAX 部車置頂喺車輛列表最頂，localStorage 持久化
const PIN_KEY = 'pinned_routes_v1';
const PIN_MAX = 4;
function loadPinned() { try { const a = JSON.parse(localStorage.getItem(PIN_KEY) || '[]'); return Array.isArray(a) ? a.slice(0, PIN_MAX) : []; } catch (e) { return []; } }
// 第21輪：置頂 key 改用「路線＋方向」（如 42M|青衣(長亨邨)），同一路線唔同方向各自計一個
window.togglePin = pinKey => {
  const arr = loadPinned();
  const i = arr.indexOf(pinKey);
  if (i >= 0) arr.splice(i, 1); // 取消置頂
  else {
    if (arr.length >= PIN_MAX) { alert(`最多置頂 ${PIN_MAX} 部車`); return; }
    arr.push(pinKey);
  }
  try { localStorage.setItem(PIN_KEY, JSON.stringify(arr)); } catch (e) {}
  renderEtaList(lastEtaRows); // 置頂切換後即時重排再渲染
};
// 第16輪：一鍵取消所有置頂（【取消置頂】鍵）
window.unpinAll = () => {
  try { localStorage.removeItem(PIN_KEY); } catch (e) {}
  renderEtaList(lastEtaRows);
};

// 第27輪：詳細面板重新對位（開面板時＋視窗縮放／放大時）——修正「電腦版放大之後走左位」
// 第27輪修正：面板只取代「車輛列表區」位置（高度＝section-nearby），唔再蓋埋下面搜尋區；
// 開咗詳細頁期間搜尋區禁用（body.detail-open），關閉後回復正常
function positionVehicleDetail() {
  if (!vehicleDetailOv) return;
  const sec = document.getElementById('section-nearby').getBoundingClientRect();
  vehicleDetailOv.style.left = sec.left + 'px';
  vehicleDetailOv.style.top = Math.max(sec.top, 0) + 'px';
  vehicleDetailOv.style.width = sec.width + 'px';
  vehicleDetailOv.style.height = sec.height + 'px'; // 只蓋車輛列表區，唔係由頂到底
}
window.addEventListener('resize', positionVehicleDetail);

// 第27輪：單行巴士／小巴／電車 ETA 行（由舊 renderEtaList 抽出，供分組渲染重用）
function renderEtaBusRow(x, ridx) {
  const rowOp = x.op || 'KMB';
  const etas = x.etas || [];
  const timeText1 = rowOp === 'TRAM' ? '<span style="color:#9ca3af;font-weight:400;">無實時到站</span>' : (etas.length === 0 ? '' : (etas[0] === 0 ? '即將抵達' : `${etas[0]}分鐘`));
  const timeText2 = rowOp !== 'TRAM' && etas.length > 1 ? (etas[1] === 0 ? '即將抵達' : `${etas[1]}分鐘`) : '';
  const hasKMB = /^[1-9]/.test(x.route);
  const hasCTB = ['A','E','N','S'].some(p => x.route.startsWith(p));
  const hasMTR = /^K\d/.test(x.route);
  let opColor = hasKMB ? '#e31937' : (hasCTB ? '#b45309' : (hasMTR ? '#1e40af' : '#6b7280'));
  let busCls = hasKMB ? 'bus-red' : (hasCTB ? 'bus-yellow' : (hasMTR ? 'bus-blue' : 'badge-off'));
  if (rowOp === 'GMB') opColor = '#047857';
  else if (rowOp === 'TRAM') opColor = '#c2410c';
  // 第28輪：分站車資——優先顯示「由此站搭去終點」嘅分段車資，先至 fallback 全程車資
  let fareData = stopFareOf(rowOp, x.route, x.stop);
  if (fareData == null) fareData = rowOp === 'GMB' ? (x.fare != null ? x.fare : null) : state.fareMap[x.route];
  let fareText = '$?';
  if (fareData !== undefined && fareData !== null) fareText = `$${fareData}`;
  const stopId = x.stop || '';
  const sIdx = state.nearStops.findIndex(s => String(s.stop) === String(stopId) && (s.op || 'KMB') === rowOp);
  const poleMap = window.POLE_MAP || {};
  // 第34輪：站名改用三層查詢 stopNameOf()（KMB站點清單→GitHub對照表），確保唔會露出 16 位 hex ID
  const rawStopName = stopNameOf(stopId) || x.stopName || '';
  let poleCode = poleMap[String(stopId).toUpperCase()] || getPoleCodeByName(rawStopName);
  if (!poleCode) { const m = String(rawStopName).match(/\(([A-Z]{2}\d{3})\)/); if (m) poleCode = m[1]; }
  const stopNameClean = String(rawStopName).replace(/\s*\([A-Z]{2}\d{3}\)/g, '').trim() || String(stopId);
  const t2Html = timeText2 ? `<span><strong style="color:#6b7280;">${timeText2}</strong></span>` : '<span>&nbsp;</span>';
  const badgesHtml = rowOp === 'GMB'
    ? '<span class="bus-badge badge-off">BUS</span><span class="bus-badge bus-green">小巴</span><span class="bus-badge badge-off">叮叮</span>'
    : (rowOp === 'TRAM'
      ? '<span class="bus-badge badge-off">BUS</span><span class="bus-badge badge-off">小巴</span><span class="bus-badge bus-orange">叮叮</span>'
      : `<span class="bus-badge ${busCls}">BUS</span><span class="bus-badge badge-off">小巴</span><span class="bus-badge badge-off">叮叮</span>`);
  const destHtml = (rowOp === 'TRAM' || !x.dest_tc) ? '' : `<span class="eta-dest-line" title="往 ${x.dest_tc}">往 ${x.dest_tc}</span>`;
  const pinKey = `${x.route}|${x.dest_tc}`;
  const isPinned = pinnedRoutes.includes(pinKey);
  return `<div class="eta-row ${isPinned ? 'pinned' : ''}" data-sidx="${sIdx}" data-ridx="${ridx}">
    <div class="eta-cell"><span class="eta-head"><button class="pin-btn ${isPinned ? 'pinned' : ''}" data-pinkey="${pinKey}" title="${isPinned ? '取消置頂呢部車' : '置頂呢部車（最多4部）'}">📌</button><strong${rowOp === 'KMB' ? '' : ' data-ext="1"'} style="color:${opColor};">${x.route}</strong>${destHtml}</span><span class="eta-badges">${badgesHtml}</span></div>
    <div class="eta-cell"><span class="eta-stop-name" title="${stopNameClean}${poleCode ? ' ' + poleCode : ''}">${poleCode ? `<span class="eta-pole">(${poleCode})</span> ` : ''}${stopNameClean}</span><span class="eta-fare">${fareText}</span></div>
    <div class="eta-cell eta-time"><span><strong style="color:#e31937;">${timeText1}</strong></span>${t2Html}</div>
  </div>`;
}

// 第27輪：按站分組版已停用（用戶要求距離顯示喺詳細頁而唔係列表），保留做 renderEtaListGrouped 備查
function renderEtaListGrouped(sortedRoutes) {
  const listEl = document.getElementById('nearby-eta-list');
  const prevScroll = listEl.scrollTop; // 問題3：10秒自動更新時保留用戶滾動位置，唔會跳返去頂
  lastEtaRows = sortedRoutes; // 第15輪：記錄最近行，畀置頂切換後重排用
  pinnedRoutes = loadPinned();
  // 第18輪：自動修剪——部車走左（唔再喺列表）就自動清除對應置頂；第21輪：key 改用「路線＋方向」
  {
    const present = new Set(sortedRoutes.map(x => `${x.route}|${x.dest_tc}`));
    const pruned = pinnedRoutes.filter(r => present.has(String(r)));
    if (pruned.length !== pinnedRoutes.length) {
      pinnedRoutes = pruned;
      try { localStorage.setItem(PIN_KEY, JSON.stringify(pinnedRoutes)); } catch (e) {}
    }
  }
  // 第27輪：按站分組（key＝站ID＋來源），記錄每行喺 sortedRoutes 原始索引畀詳細面板用
  const groups = []; const gMap = {};
  sortedRoutes.forEach((x, idx) => {
    const op = x.op || 'KMB';
    const key = `${x.stop}_${op}`;
    if (!gMap[key]) { gMap[key] = { stop: x.stop, op, rows: [] }; groups.push(gMap[key]); }
    gMap[key].rows.push({ x, idx });
  });
  // 每個站塊距離而家位置幾遠（用 state.lat/lng ＋ nearStops 座標）
  const distOfGroup = g => {
    const n = state.nearStops.find(s => String(s.stop) === String(g.stop) && (s.op || 'KMB') === g.op);
    if (!n) return Infinity;
    const la = parseFloat(n.lat), ln = parseFloat(n.long != null ? n.long : n.lng);
    return haversineM(state.lat, state.lng, la, ln);
  };
  groups.forEach(g => { g.dist = distOfGroup(g); });
  groups.sort((a, b) => a.dist - b.dist); // 由近至遠
  listEl.innerHTML = groups.map(g => {
    const stopId = g.stop;
    // 第34輪：站名改用三層查詢 stopNameOf()，確保唔會露出 16 位 hex ID
    const rawStopName = stopNameOf(stopId) || (g.rows[0] && g.rows[0].x.stopName) || '';
    const poleMap = window.POLE_MAP || {};
    let poleCode = poleMap[String(stopId).toUpperCase()] || getPoleCodeByName(rawStopName);
    if (!poleCode) { const m = String(rawStopName).match(/\(([A-Z]{2}\d{3})\)/); if (m) poleCode = m[1]; }
    const stopNameClean = String(rawStopName).replace(/\s*\([A-Z]{2}\d{3}\)/g, '').trim() || String(stopId);
    const isSel = selectedStopId && String(selectedStopId) === String(stopId);
    const distText = g.dist === Infinity ? '' : `<span class="eta-dist">${Math.round(g.dist)}米</span>`;
    // 組內：置頂優先，再按時間；用戶要求每個站顯示兩部車嘅時間
    const rowsInGroup = [...g.rows].sort((a, b) => {
      const pa = pinnedRoutes.includes(`${a.x.route}|${a.x.dest_tc}`) ? 1 : 0;
      const pb = pinnedRoutes.includes(`${b.x.route}|${b.x.dest_tc}`) ? 1 : 0;
      if (pa !== pb) return pb - pa;
      return (a.x.mins != null ? a.x.mins : 9999) - (b.x.mins != null ? b.x.mins : 9999);
    }).slice(0, 2);
    const sIdx = state.nearStops.findIndex(s => String(s.stop) === String(stopId) && (s.op || 'KMB') === g.op);
    const busRowsHtml = rowsInGroup.map(({ x, idx }) => renderEtaBusRow(x, idx)).join('');
    return `<div class="eta-stop-block ${isSel ? 'sel-stop' : ''}">
      <div class="eta-stop-head"${sIdx >= 0 ? ` onclick="pickNearbyStop(${sIdx})"` : ''}><strong>${stopNameClean}</strong>${poleCode ? ` <span class="eta-pole">(${poleCode})</span>` : ''}${distText}<span class="bus-badge ${g.op === 'GMB' ? 'bus-green' : (g.op === 'TRAM' ? 'bus-orange' : 'badge-off')}">${g.op === 'GMB' ? '小巴' : (g.op === 'TRAM' ? '叮叮' : 'BUS')}</span></div>
      ${busRowsHtml || '<p style="color:#9ca3af;font-size:0.75rem;padding:2px 0;">無實時到站</p>'}
    </div>`;
  }).join('') || '<p style="color:#6b7280;font-size:0.78rem;padding:4px 0;">此區暫無班次</p>';
  listEl.scrollTop = prevScroll; // 問題3：還原滾動位置，更新期間唔影響用戶瀏覽
  // 第18輪：【取消置頂】鍵顯示目前置頂數量（如「取消置頂(2)」），每次渲染同步更新
  const unpinBtn = document.getElementById('unpin-all-btn');
  if (unpinBtn) unpinBtn.textContent = pinnedRoutes.length > 0 ? `取消置頂(${pinnedRoutes.length})` : '取消置頂';
}

// 第27輪：車輛列表用返原本 flat 格式（用戶要求：距離資料喺詳細頁顯示，列表保持原樣）
function renderEtaList(sortedRoutes) {
  const listEl = document.getElementById('nearby-eta-list');
  const prevScroll = listEl.scrollTop; // 問題3：10秒自動更新時保留用戶滾動位置，唔會跳返去頂
  lastEtaRows = sortedRoutes; // 第15輪：記錄最近行，畀置頂切換後重排用
  pinnedRoutes = loadPinned();
  // 第18輪：自動修剪——部車走左（唔再喺列表）就自動清除對應置頂；第21輪：key 改用「路線＋方向」
  {
    const present = new Set(sortedRoutes.map(x => `${x.route}|${x.dest_tc}`));
    const pruned = pinnedRoutes.filter(r => present.has(String(r)));
    if (pruned.length !== pinnedRoutes.length) {
      pinnedRoutes = pruned;
      try { localStorage.setItem(PIN_KEY, JSON.stringify(pinnedRoutes)); } catch (e) {}
    }
  }
  // 第16輪：去重——同一「路線＋目的地」只顯示最快嗰行（原本同一車號喺唔同站柱會重複出現）
  const seenRD = new Set();
  const deduped = sortedRoutes.filter(x => {
    const k = `${x.route}|${x.dest_tc}`;
    if (seenRD.has(k)) return false;
    seenRD.add(k); return true;
  });
  // 第15輪：置頂路線永遠排最頂；第37輪：用戶喺下拉揀咗某個站→該站嘅車排喺置頂下面、其他車前面
  const rowScore = x => pinnedRoutes.includes(`${x.route}|${x.dest_tc}`) ? 2 : ((selectedStopId && String(x.stop) === String(selectedStopId)) ? 1 : 0);
  const rowsData = [...deduped].sort((a, b) => rowScore(b) - rowScore(a));
  listEl.innerHTML = rowsData.map((x, ridx) => {
    // 第23輪：來源判定——巴士行點著[BUS]、綠巴行點著[小巴]（綠）、電車行點著[叮叮]（橙）
    const rowOp = x.op || 'KMB';
    const etas = x.etas || [];
    const timeText1 = rowOp === 'TRAM' ? '<span style="color:#9ca3af;font-weight:400;">無實時到站</span>' : (etas.length === 0 ? '' : (etas[0] === 0 ? '即將抵達' : `${etas[0]}分鐘`));
    const timeText2 = rowOp !== 'TRAM' && etas.length > 1 ? (etas[1] === 0 ? '即將抵達' : `${etas[1]}分鐘`) : '';
    
    // 第10輪：營運商判定 → 路線編號顏色＋BUS 徽章（優先序：有KMB紅色 > 無KMB有CTB黃色 > 淨MTR藍色）
    const hasKMB = /^[1-9]/.test(x.route);
    const hasCTB = ['A','E','N','S'].some(p => x.route.startsWith(p));
    const hasMTR = /^K\d/.test(x.route); // MTR巴士通常係 K 開頭
    let opColor = hasKMB ? '#e31937' : (hasCTB ? '#b45309' : (hasMTR ? '#1e40af' : '#6b7280'));
    let busCls = hasKMB ? 'bus-red' : (hasCTB ? 'bus-yellow' : (hasMTR ? 'bus-blue' : 'badge-off'));
    // 第23輪：綠巴＝綠、電車＝橙——路線編號顏色override
    if (rowOp === 'GMB') opColor = '#047857';
    else if (rowOp === 'TRAM') opColor = '#c2410c';
    
    // 第28輪：分站車資——優先顯示「由此站搭去終點」嘅分段車資（每站唔同），先至 fallback 全程車資
    let fareData = stopFareOf(rowOp, x.route, x.stop);
    if (fareData == null) fareData = rowOp === 'GMB' ? (x.fare != null ? x.fare : null) : state.fareMap[x.route];
    let fareText = '$?';
    if (fareData !== undefined && fareData !== null) {
      fareText = `$${fareData}`;
    }
    
    // 取得完整 stop ID（從 x.stop 欄位）
    const stopId = x.stop || '';
    // 問題5：記錄呢行屬於邊個附近站，畀手機點擊揀選用；第23輪：加埋來源判定（綠巴/電車數字 ID 同 KMB hex ID 唔同命名空間，避免誤配）
    const sIdx = state.nearStops.findIndex(s => String(s.stop) === String(stopId) && (s.op || 'KMB') === rowOp);
    
    // 第10輪：站名＋月台編號分開（單行格式：路線往目的地 (月台) $車資 站名 [BUS][小巴][叮叮] 時間）
    const poleMap = window.POLE_MAP || {};
    // 第34輪：站名改用三層查詢 stopNameOf()，確保唔會露出 16 位 hex ID
    const rawStopName = stopNameOf(stopId) || x.stopName || '';
    let poleCode = poleMap[String(stopId).toUpperCase()] || getPoleCodeByName(rawStopName);
    if (!poleCode) { const m = String(rawStopName).match(/\(([A-Z]{2}\d{3})\)/); if (m) poleCode = m[1]; }
    const stopNameClean = String(rawStopName).replace(/\s*\([A-Z]{2}\d{3}\)/g, '').trim() || String(stopId);
    
    // 第21輪：「往目的地」放喺巴士號右邊同一行；置頂 key＝路線＋方向（data-pinkey）
    const t2Html = timeText2 ? `<span><strong style="color:#6b7280;">${timeText2}</strong></span>` : '<span>&nbsp;</span>';
    // 第23輪：徽章按來源點著；電車行無目的地所以唔顯示「往」
    const badgesHtml = rowOp === 'GMB'
      ? '<span class="bus-badge badge-off">BUS</span><span class="bus-badge bus-green">小巴</span><span class="bus-badge badge-off">叮叮</span>'
      : (rowOp === 'TRAM'
        ? '<span class="bus-badge badge-off">BUS</span><span class="bus-badge badge-off">小巴</span><span class="bus-badge bus-orange">叮叮</span>'
        : `<span class="bus-badge ${busCls}">BUS</span><span class="bus-badge badge-off">小巴</span><span class="bus-badge badge-off">叮叮</span>`);
    const destHtml = (rowOp === 'TRAM' || !x.dest_tc) ? '' : `<span class="eta-dest-line" title="往 ${x.dest_tc}">往 ${x.dest_tc}</span>`;
    const pinKey = `${x.route}|${x.dest_tc}`;
    const isPinned = pinnedRoutes.includes(pinKey);
    return `<div class="eta-row ${isPinned ? 'pinned' : ''} ${(selectedStopId && String(stopId) === String(selectedStopId)) ? ' selected' : ''}" data-sidx="${sIdx}" data-ridx="${ridx}">
      <div class="eta-cell"><span class="eta-head"><button class="pin-btn ${isPinned ? 'pinned' : ''}" data-pinkey="${pinKey}" title="${isPinned ? '取消置頂呢部車' : '置頂呢部車（最多4部）'}">📌</button><strong${rowOp === 'KMB' ? '' : ' data-ext="1"'} style="color:${opColor};">${x.route}</strong>${destHtml}</span><span class="eta-badges">${badgesHtml}</span></div>
      <div class="eta-cell"><span class="eta-stop-name" title="${stopNameClean}${poleCode ? ' ' + poleCode : ''}">${poleCode ? `<span class="eta-pole">(${poleCode})</span> ` : ''}${stopNameClean}</span><span class="eta-fare">${fareText}</span></div>
      <div class="eta-cell eta-time"><span><strong style="color:#e31937;">${timeText1}</strong></span>${t2Html}</div>
    </div>`;
  }).join('') || '<p style="color:#6b7280;font-size:0.78rem;padding:4px 0;">此站暫無班次</p>';
  listEl.scrollTop = prevScroll; // 問題3：還原滾動位置，更新期間唔影響用戶瀏覽
  // 第24輪修正：唔再喺 JS 度強制改 listEl.style.height——手機版改用外層 #section-nearby 單一滾動（見 index.html CSS），內層固定高度係造成「切開／空白」嘅根因
  // 第18輪：【取消置頂】鍵顯示目前置頂數量（如「取消置頂(2)」），每次渲染同步更新
  const unpinBtn = document.getElementById('unpin-all-btn');
  if (unpinBtn) unpinBtn.textContent = pinnedRoutes.length > 0 ? `取消置頂(${pinnedRoutes.length})` : '取消置頂';
}

// 第37輪：統一入口——位置移動超過閾值先即時更新車輛列表＋重置倒數；閾值內嘅微調不觸發
// thresholdM 可自訂（GPS watch 用 50 米、地圖拖曳用 100 米）
async function updateNearbyIfMoved(lat, lng, thresholdM = MOVE_UPDATE_THRESHOLD_M) {
  if (haversineM(lastPosForUpdate.lat, lastPosForUpdate.lng, lat, lng) < thresholdM) return; // 閾值內不觸發
  const now = Date.now();
  const waitS = Math.ceil((lastUpdateTs + UPDATE_COOLDOWN_S * 1000 - now) / 1000);
  if (waitS > 0) { startCooldownCountdown(waitS); return; } // 冷卻期內：話用户知仲有幾秒，唔刷新
  lastUpdateTs = now;
  lastPosForUpdate = { lat: lat, lng: lng };
  refreshCountdown = autoRefreshS; // 重置【更新】按鈕倒數
  const rb = document.getElementById('refresh-nearby-btn');
  if (rb) rb.textContent = `更新 ${autoRefreshS}`;
  await updateNearby(lat, lng);
}

// 第27輪：冷卻倒數顯示——【更新】鍵 temporarily 顯示「更新 Xs」，歸零後還原做正常 30→1 倒數
function startCooldownCountdown(sec) {
  const rb = document.getElementById('refresh-nearby-btn');
  if (!rb) return;
  let left = sec;
  clearInterval(cooldownTimer);
  cooldownTimer = setInterval(() => {
    left--;
    if (left <= 0) { clearInterval(cooldownTimer); cooldownTimer = null; rb.textContent = `更新 ${refreshCountdown}`; return; }
    rb.textContent = `更新 ${left}s`;
  }, 1000);
  rb.textContent = `更新 ${left}s`;
}

async function updateNearby(lat, lng) {
  lastPosForUpdate = { lat: lat, lng: lng }; // 第27輪：記錄本次更新位置，畀移動閾值比較
  await renderMaps(lat, lng);
  const rad = Math.PI / 180;
  const kmbNear = state.kmbStopsList.map(s => {
    const dLat = (parseFloat(s.lat) - lat) * rad, dLon = (parseFloat(s.long) - lng) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat * rad) * Math.cos(parseFloat(s.lat) * rad) * Math.sin(dLon / 2) ** 2;
    return { ...s, op: 'KMB', dist: Math.round(6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))) };
  }).filter(s => s.dist <= NEARBY_RADIUS_M).sort((a, b) => a.dist - b.dist);
  // 第25輪：半徑由 350米改做 250米（NEARBY_RADIUS_M 統一控制，KMB／綠巴／電車三來源一致）；打開全圖不受影響
  const gmbNear = window.GMB ? window.GMB.nearbyStops(lat, lng, NEARBY_RADIUS_M) : [];
  const tramNear = window.TRAM ? window.TRAM.nearbyStops(lat, lng, NEARBY_RADIUS_M) : [];
  state.nearStops = [...kmbNear, ...gmbNear, ...tramNear];
  const sel = document.getElementById('nearby-stop-select');
  // 加入「全部」選項作為第0項
  const allOption = state.nearStops.length > 0 ? `<option value="ALL">0. 全部附近站 (${state.nearStops.length}個)</option>` : '';
  sel.innerHTML = allOption + state.nearStops.map((s, i) => `<option value="${s.stop}">${i + 1}. ${fmtKmbStop(s.name_tc, s.stop)} - ${s.dist}米${s.op === 'GMB' ? ' [小巴]' : (s.op === 'TRAM' ? ' [叮叮]' : '')}</option>`).join('') || `<option>${NEARBY_RADIUS_M}米內沒有附近站</option>`;
  // 第16輪：重建下拉後還原用戶揀選嘅站（唔會跳返「0.全部」）；若該站已不在附近清單就清除揀選
  if (selectedStopId) {
    const keep = Array.from(sel.options).some(o => o.value === selectedStopId);
    sel.value = keep ? selectedStopId : 'ALL';
    if (!keep) selectedStopId = null;
  }
  // 確保月台編號對照表已載入後重新渲染 dropdown（首次載入時 POLE_MAP 可能未就緒）
  if (Object.keys(window.POLE_MAP || {}).length === 0) {
    loadStopPoleMap().then(() => updateNearby(lat, lng)).catch(() => {});
  }
  if (state.map) {
    state.markers.forEach(m => state.map.removeLayer(m));
    state.markers = [L.circleMarker([lat, lng], { radius: 7, color: '#2563eb', fillOpacity: 0.9 }).addTo(state.map)];
    state.nearStops.forEach((s, i) => {
      // 第23輪：綠巴＝綠色圓點、電車＝橙色圓點、巴士保留預設藍色 pin——一眼分來源
      const mk = (s.op === 'GMB' || s.op === 'TRAM')
        ? L.circleMarker([parseFloat(s.lat), parseFloat(s.long)], { radius: 6, color: s.op === 'GMB' ? '#047857' : '#c2410c', fillOpacity: 0.9 }).addTo(state.map)
        : L.marker([parseFloat(s.lat), parseFloat(s.long)]).addTo(state.map);
      mk.bindPopup(`${i + 1}. ${fmtKmbStop(s.name_tc, s.stop)}`);
      mk.on('click', () => window.pickNearbyStop(i));
      state.markers.push(mk);
    });
  }
  // 載入所有附近站嘅 ETA
  await loadAllNearbyEtas();
}
// ======== [3/4] END ========
// ======== [4/4] 合併路線查詢、最快班次排序與手勢鎖定初始化 ========
const $ = id => document.getElementById(id);

// 防抖計時器
let pressKeyTimer = null;

window.pressKey = ch => {
  state.typed += ch;
  renderKeypad();
  
  // 清除之前的計時器
  if (pressKeyTimer) clearTimeout(pressKeyTimer);
  
  // 延遲 150ms 後執行路線匹配（避免每次按鍵都觸發 API）
  pressKeyTimer = setTimeout(() => {
    const pool = routePool();
    const matched = pool.filter(r => r.route === state.typed);
    if (matched.length > 0) {
      // 問題6：手機版進入搜尋模式，搜尋結果畫面取代「地圖＋附近站列表」位置
      document.body.classList.add('search-mode');
      selectMatchedRoutes(matched); // 不使用 await，讓它在背景執行
    } else {
      exitSearchMode();
    }
  }, 150);
};

// 第37輪：搜尋模式搵站座標——KMB/CTB hex ID 查 KMB 站點清單、綠巴查 GMB.stopPos、電車查 TRAM.stopPos；搵唔到回傳 null
function findStopCoords(id) {
  const k = String(id).toUpperCase();
  const ks = (state.kmbStopsList || []).find(s => String(s.stop).toUpperCase() === k);
  if (ks && isFinite(parseFloat(ks.lat))) return { lat: parseFloat(ks.lat), lng: parseFloat(ks.long) };
  if (window.GMB) { const g = window.GMB.stopPos(id); if (g) return g; }
  if (window.TRAM && window.TRAM.stopPos) { const t = window.TRAM.stopPos(id); if (t) return t; }
  return null;
}
// 第37輪：搜尋模式揀咗站→地圖同步移到該站（复用 focusDetailStop：programmaticMove 防護＋以該站為中心刷新列表）
function syncMapToSearchStop() {
  const id = $('stop-select').value; if (!id) return;
  const c = findStopCoords(id); if (!c) return;
  window.focusDetailStop(c.lat, c.lng);
}

// 第12輪：統一退出搜尋模式（還原附近站列表＋地圖尺寸重新計算）
function exitSearchMode() {
  document.body.classList.remove('search-mode');
  $('dir-row').classList.add('hidden');
  $('route-eta-box').classList.add('hidden');
  setTimeout(() => { if (state.map) state.map.invalidateSize(); }, 60);
}

async function selectMatchedRoutes(matched) {
  // 立即顯示方向選擇列，不等待 API
  $('dir-row').classList.remove('hidden');
  
  // 第13輪：方向選項唔再加 [九巴]/[城巴] 前綴；相同目的地文字整合做一個選項（用戶反映下拉有重複）
  const seenLabels = new Set();
  const opts = [];
  const pushOpt = (value, label) => {
    if (seenLabels.has(label)) return;
    seenLabels.add(label);
    opts.push(`<option value="${value}">${label}</option>`);
  };
  matched.forEach(r => {
    if (r.op === 'KMB' && r.service_type === '1') pushOpt(`KMB|${r.bound}`, `往 ${r.dest_tc}`);
    if (r.op === 'CTB') {
      pushOpt('CTB|outbound', `往 ${r.dest_tc}`);
      pushOpt('CTB|inbound', `往 ${r.orig_tc}`);
    }
    if (r.op === 'MTR') pushOpt('MTR|all', `${r.route} 港鐵接駁巴士`);
    // 第23輪：綠巴方向選項（routeId+seq unique 一個方向）；電車方向選項（relation＝行車方向，from/to tag 提供總站名）
    if (r.op === 'GMB') window.GMB.directionsFor(r.route).forEach(d => pushOpt(`GMB|${d.routeId}|${d.seq}`, `往 ${d.dest}`));
    if (r.op === 'TRAM') window.TRAM.directionsFor(r.route).forEach(d => pushOpt(`TRAM|${d.relId || 'wiki'}`, d.from && d.to ? `${d.from} ⇄ ${d.to}` : (d.to || d.from || '電車路線')));
  });
  $('dir-select').innerHTML = opts.join('');
  
  // 在背景載入站點，不阻塞 UI；第34輪：失敗時喺畫面顯示明確訊息（原本只 console.error，用戶見「冇資料」唔知發生咩事）
  loadRouteStops().catch(err => {
    console.error('loadRouteStops error:', err);
    const box = $('route-eta-box');
    if (box) { box.classList.remove('hidden'); box.innerHTML = '<p style="color:#991b1b;font-size:0.78rem;padding:4px 0;">路線站點資料載入失敗（網絡問題），請撳【清除】再試或稍後重試。</p>'; }
  });
}

// 第12輪：將相同站名整合做一個選項（循環線/同名重複站隻係留第一個）
function dedupeStopsByName(stops) {
  const seen = new Set(), out = [];
  stops.forEach(s => {
    const key = String(s.name).replace(/^\d+\.\s*/, '').replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
    if (seen.has(key)) return;
    seen.add(key); out.push(s);
  });
  return out;
}

async function loadRouteStops() {
  const rt = state.typed;
  const parts = $('dir-select').value.split('|'); // 第23輪：GMB 用「GMB|routeId|seq」、TRAM 用「TRAM|relId」
  const op = parts[0], dirVal = parts[1];
  let stops = [];
  if (op === 'KMB') {
    // 第34輪：確保站名對照表已載入先渲染，避免下拉選項露出 16 位 hex ID
    await ensureKmbStops().catch(() => {});
    const res = await safeFetch(`${API.KMB}/route-stop/${rt}/${dirVal === 'O' ? 'outbound' : 'inbound'}/1`);
    stops = (res.data || []).map(s => ({ id: s.stop, name: `${s.seq}. ${stopNameOf(s.stop) || s.stop}` }));
  } else if (op === 'CTB') {
    const res = await safeFetch(`${API.CTB}/route-stop/ctb/${rt}/${dirVal}`);
    stops = await Promise.all((res.data || []).map(async s => {
      if (!state.ctbStops[s.stop]) { const sr = await safeFetch(`${API.CTB}/stop/${s.stop}`); state.ctbStops[s.stop] = sr.data?.name_tc || s.stop; }
      return { id: s.stop, name: `${s.seq}. ${state.ctbStops[s.stop]} (${s.stop})` };
    }));
  } else if (op === 'GMB') {
    // 第23輪：綠巴站點完全來自本機索引（JSON_GMB.json 快照），無需額外 API call
    stops = window.GMB.stopsForRoute(rt, dirVal, parts[2]);
  } else if (op === 'TRAM') {
    // 第23輪：電車站點次序來自 OSM relation 成員順序（快取快照）
    stops = window.TRAM.stopsForRoute(rt, dirVal);
  } else {
    const res = await safeFetch(API.MTR, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language: 'zh', routeName: rt }) });
    state.mtrStops = res.busStop || [];
    stops = state.mtrStops.map((s, i) => ({ id: s.busStopId, name: `${i + 1}. 站點 (${s.busStopId})` }));
  }
  // 第12輪：stop-select 已合併入 dir-row（永遠可見），唔再需要 hidden 切換；同名站整合做一個選項
  $('stop-select').innerHTML = dedupeStopsByName(stops).map(s => `<option value="${s.id}">${s.name}</option>`).join('');
  await loadRouteEta();
}

// 第35輪：服務時間列 HTML（首班車／尾班車／班次間隔）——同詳細面板 .detail-svc 一樣，數據來自 HEADWAY.infoFor()
function svcBarHtml(route) {
  const svc = window.HEADWAY ? window.HEADWAY.infoFor(route) : null;
  if (!svc) return '';
  return `<div class="detail-svc" style="border:1px solid #f3f4f6;border-radius:6px;margin-bottom:2px;"><span>首班車 <b>${svc.f}</b></span><span>尾班車 <b>${svc.l}</b></span><span>約 <b>${svc.h}</b> 分鐘一班</span></div>`;
}

async function loadRouteEta() {
  const rt = state.typed;
  if (!rt) return;
  const parts = $('dir-select').value.split('|'); // 第23輪：GMB「GMB|routeId|seq」、TRAM「TRAM|relId」
  const op = parts[0], dir = parts[1];
  // 第23輪：電車無官方實時到站 API——直接顯示路線資訊（唔需要揀站）；OSM 配對成功時 stop-select 會有行車次序站點
  if (op === 'TRAM') {
    const d0 = window.TRAM.directionsFor(rt)[0] || {};
    $('route-eta-box').classList.remove('hidden');
    $('route-eta-box').innerHTML = svcBarHtml(rt) + `<p style="color:#6b7280;font-size:0.78rem;padding:3px 0;">電車路線 ${rt}${d0.from && d0.to ? '：' + d0.from + ' ⇄ ' + d0.to : ''}（來源：維基百科）；電車暫時無實時到站數據${d0.relId ? '，上面嘅站點下拉已按行車次序排列' : ''}。</p>`;
    return;
  }
  const stopId = $('stop-select').value;
  if (!stopId) return;
  const now = Date.now();
  // 月台編號顯示：優先 POLE_MAP 直接查，再試站名反查；都冇就唔好顯示醜樣嘅 hex ID
  const poleCode = (window.POLE_MAP || {})[String(stopId).toUpperCase()] || getPoleCodeByName(stopRawNameById[String(stopId).toUpperCase()] || '');
  const tag = poleCode ? `(${poleCode})` : '';
  // 第14輪：揀選站名（去掉序號前綴同括號編號），畀 MTR 站點比對用
  const selOpt = $('stop-select').selectedOptions[0];
  const cleanSelName = String(selOpt ? selOpt.textContent : '').replace(/^\d+\.\s*/, '').replace(/\s*\([^)]*\)\s*$/, '').trim();

  // 第14輪：所有相關車號 chips——用色區分唔同來源（KMB紅＞CTB黃褐＞MTR藍）
  const matchedRoutes = routePool().filter(r => r.route === rt);
  const chipHtml = Array.from(new Set(matchedRoutes.map(r => r.route)))
    .map(n => `<span class="bus-badge" style="color:#fff;background:${opColorOf(n)};border:none;">${n}</span>`).join(' ');


  // 第14輪：平行查詢三大來源（KMB＋CTB 用同一個 hex stop ID；MTR 用站名比對），邊個有數據就顯示邊個
  const [kmbRes, ctbRes] = await Promise.allSettled([
    safeFetch(`${API.KMB}/eta/${stopId}/${rt}/1`),
    safeFetch(`${API.CTB}/eta/ctb/${stopId}/${rt}`)
  ]);
  let items = [];
  // 第23輪：綠巴實時 ETA（運輸署官方 etagmb API，按 route ID＋站 ID 查詢）
  if (op === 'GMB') {
    const gmbItems = await window.GMB.etaRowsForRouteStop(parts[1], parts[2], stopId); // 第35輪修正：原本誤用唔存在嘅 dirVal（ReferenceError），GMB 格式係「GMB|routeId|seq」
    items.push(...gmbItems.map(g => ({ mins: g.mins, route: rt, dest: g.dest })));
  }
  if (kmbRes.status === 'fulfilled') {
    const d = dir || 'O';
    items.push(...(kmbRes.value.data || []).filter(x => x.eta && (!d || x.dir === d)).map(x => ({ mins: Math.max(0, Math.round((new Date(x.eta) - now) / 60000)), route: rt, dest: x.dest_tc })));
  }
  if (ctbRes.status === 'fulfilled') {
    const d = dir === 'outbound' ? 'O' : 'I';
    items.push(...(ctbRes.value.data || []).filter(x => x.eta && (!d || x.dir === d)).map(x => ({ mins: Math.max(0, Math.round((new Date(x.eta) - now) / 60000)), route: rt, dest: x.dest_tc })));
  }
  // MTR 接駁巴士：喺 getSchedule 回傳嘅站點入面用站名比對（包含/被包含都算）
  if (matchedRoutes.some(r => r.op === 'MTR') && cleanSelName) {
    try {
      const res = await safeFetch(API.MTR, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language: 'zh', routeName: rt }) });
      const stops = res.busStop || [];
      state.mtrStops = stops;
      const st = stops.find(s => {
        const nm = String(s.name_tc || s.name || '');
        return nm.includes(cleanSelName) || (cleanSelName && cleanSelName.includes(nm));
      });
      if (st) items.push(...(st.bus || []).map(b => ({ mins: Math.max(0, Math.floor(parseInt(b.departureTimeInSecond || 0, 10) / 60)), route: rt, dest: rt })));
    } catch (e) { console.warn('MTR ETA 查詢失敗:', e); }
  }
  items.sort((a, b) => a.mins - b.mins);
  $('route-eta-box').classList.remove('hidden');
  // 第14輪：ETA 行路線編號用 opColorOf() 標色（每行獨立判定來源）
  const rows = items.slice(0, 6).map(x =>
    `<div style="padding:3px 0;display:flex;justify-content:space-between;font-size:0.78rem;"><span><strong style="color:${opColorOf(x.route)};">${x.route}</strong> 往 ${x.dest || ''} ${tag}</span><strong style="color:var(--theme);">${x.mins === 0 ? '即將抵達' : x.mins + ' 分鐘'}</strong></div>`
  ).join('');
  // 第35輪：搜尋結果頁永遠顯示服務時間列（首班／尾班／班次），空資料時改用清晰嘅「未有車輛資訊」訊息
  const svcHtml = svcBarHtml(rt);
  const emptyMsg = '<p style="color:#6b7280;font-size:0.78rem;padding:3px 0;">暫無實時車輛資訊（可能係頭班車未開出、已收車或呢個站冇班次途經）</p>';
  $('route-eta-box').innerHTML = `<div style="display:flex;gap:4px;flex-wrap:wrap;padding:3px 0;border-bottom:1px dashed #e5e7eb;margin-bottom:2px;">${chipHtml || '<span style="color:#9ca3af;font-size:0.78rem;">沒有相關路線</span>'}</div>` + svcHtml + (rows || emptyMsg);
}

async function boot() {
  initAppleIcon(); renderKeypad();
  
  // 載入站名對照表（從 hk-bus-crawling，含月台號）
  loadStopPoleMap().catch(err => console.warn('站名對照表載入失敗:', err));
  
  // 第23輪：綠巴／電車數據模組——開機同步讀 localStorage 快照（第一渲染已包含小巴/電車站），背景更新後經 __onExtData 通知重渲染一次
  let extRefreshTimer = null;
  window.__onExtData = () => { clearTimeout(extRefreshTimer); extRefreshTimer = setTimeout(() => updateNearby(state.lat, state.lng), 800); };
  if (window.GMB) window.GMB.init().catch(err => console.warn('GMB 初始化失敗:', err));
  if (window.TRAM) window.TRAM.init().catch(err => console.warn('電車初始化失敗:', err));
  // 第33輪：班次資料模組（首班／尾班／班次間隔）——開機同步讀快照，背景更新運輸署官方數據
  if (window.HEADWAY) window.HEADWAY.init().catch(err => console.warn('HEADWAY 初始化失敗:', err));
  
  // 載入路線車資資料：先用本地快照（即時），再背景更新官方數據
  applyFareSnapshot();
  loadFareData().then(() => {
    if (Object.keys(state.fareMap).length === 0) return loadFareDataFallback();
  }).catch(err => console.warn('車資資料載入失敗:', err));
  // 第28輪：分站車資索引（分段收費）——載入後重渲染一次車輛列表，每行顯示「由此站搭去終點」嘅真實車資
  loadStopFares().then(() => {
    if (lastEtaRows.length > 0) renderEtaList(lastEtaRows);
  }).catch(err => console.warn('分站車資載入失敗（沿用全程車資顯示）:', err));
  
  // 初始化地圖顯示狀態（預設 Google Map）
  $('osm-map').classList.toggle('hidden', state.useGoogleMap);
  $('gmap-frame').classList.toggle('hidden', !state.useGoogleMap);
  $('toggle-map-btn').textContent = state.useGoogleMap ? '切換街道圖' : '切換 Google Map';
  
  document.addEventListener('gesturestart', e => e.preventDefault());
  // 允許地圖區域和列表區域的觸控滑動
  document.body.addEventListener('touchmove', e => {
    const target = e.target;
    if (target.closest('#nearby-eta-list, .alpha-grid, #osm-map, .map-wrap, select')) return;
    // 不阻止地圖和列表區域的默認行為
  }, { passive: true });
  $('toggle-map-btn').onclick = () => {
    state.useGoogleMap = !state.useGoogleMap;
    $('osm-map').classList.toggle('hidden', state.useGoogleMap);
    $('gmap-frame').classList.toggle('hidden', !state.useGoogleMap);
    $('toggle-map-btn').textContent = state.useGoogleMap ? '切換街道圖' : '切換 Google Map';
    // 如果切換到 Leaflet，重新渲染 markers
    if (!state.useGoogleMap && state.nearStops.length > 0) {
      updateNearby(state.lat, state.lng);
    }
  };
  
  // 全螢幕地圖功能
  let isFullscreen = false;
  $('fullscreen-map-btn').onclick = () => {
    const mapWrap = document.querySelector('.map-wrap');
    if (!isFullscreen) {
      // 進入全螢幕模式
      mapWrap.style.position = 'fixed';
      mapWrap.style.top = '0';
      mapWrap.style.left = '0';
      mapWrap.style.width = '100vw';
      mapWrap.style.height = '100dvh';
      mapWrap.style.zIndex = '9999';
      mapWrap.style.borderRadius = '0';
      $('fullscreen-map-btn').textContent = '✕ 關閉';
      isFullscreen = true;
    } else {
      // 退出全螢幕模式
      // 第26輪：地图自成一區（#section-map）後唔再需要 sticky，退出全螢幕還原做清空內聯樣式（CSS class 本身係 relative）
      mapWrap.style.position = '';
      mapWrap.style.top = '';
      mapWrap.style.left = '';
      mapWrap.style.width = '';
      mapWrap.style.height = '';
      mapWrap.style.zIndex = '';
      mapWrap.style.borderRadius = '';
      $('fullscreen-map-btn').textContent = '⛶ 放大';
      isFullscreen = false;
    }
    // 重新調整地圖大小
    setTimeout(() => {
      if (state.map) state.map.invalidateSize();
    }, 300);
  };
  // 第26輪：篩選鍵合併晒喺下方 op-bubbles（4粒：全部/巴士/小巴/叮叮），同時控制搜尋鍵盤＋車輛列表
  $('op-bubbles').onclick = e => {
    if (!e.target.dataset.op) return;
    state.filterOp = e.target.dataset.op;
    syncFilterChips();
    renderKeypad();
    // 第38輪：篩選鍵即時篩選車輛列表——直接用已載入嘅完整行客戶端篩選，唔再等 loadAllNearbyEtas 網絡請求（原本有 lock／站點未載入時篩選會失效）
    if (lastAllRows.length > 0) { renderEtaList(filterRowsByOp(lastAllRows)); const le = document.getElementById('nearby-eta-list'); if (le) le.scrollTop = 0; }
    else loadAllNearbyEtas();
  };
  $('clear-btn').onclick = () => {
    state.typed = ''; state.filterOp = 'ALL'; // 第25輪：清除鍵還原篩選做「全部」
    document.body.classList.remove('search-mode');
    syncFilterChips();
    renderKeypad(); exitSearchMode();
  };
  $('back-btn').onclick = async () => {
    state.typed = state.typed.slice(0, -1);
    if (!state.typed) exitSearchMode(); // 第12輪：刪到空字時一併還原附近站列表
    renderKeypad();
  };
  $('flip-dir-btn').onclick = () => { const el = $('dir-select'); if (el.options.length > 1) { el.selectedIndex = (el.selectedIndex + 1) % el.options.length; loadRouteStops(); } };
  $('dir-select').onchange = loadRouteStops;
  $('stop-select').onchange = () => { loadRouteEta(); syncMapToSearchStop(); }; // 第37輪：搜尋模式揀站→地圖同步移到該站位置
  // 問題7：「0. 全部附近站」唔好再跳返去第一站；個別站先用 ID 搵正確索引
  $('nearby-stop-select').onchange = e => {
    if (e.target.value === 'ALL') return; // 保留顯示所有站嘅 ETA，唔還原選項
    const idx = state.nearStops.findIndex(s => s.stop === e.target.value);
    window.pickNearbyStop(idx >= 0 ? idx : 0);
  };
  // 問題5：手機點擊下方車輛列表行 → 揀選該站（地圖移過去＋高亮）；第26輪：同時彈出 iframe 詳細資料面板（該路線途經站）；第15輪：📌置頂按鈕優先處理
  $('nearby-eta-list').addEventListener('click', e => {
    const pinBtn = e.target.closest('.pin-btn');
    if (pinBtn) { window.togglePin(pinBtn.dataset.pinkey); return; } // 第21輪：置頂 key＝路線＋方向，唔觸發揀站
    const row = e.target.closest('.eta-row');
    if (!row) return;
    if (row.dataset.sidx !== undefined && row.dataset.sidx !== '') window.pickNearbyStop(parseInt(row.dataset.sidx, 10)); // 地圖移到該站位置
    const ridx = parseInt(row.dataset.ridx, 10);
    if (!isNaN(ridx) && lastEtaRows[ridx]) window.showVehicleDetail(lastEtaRows[ridx]); // 第26輪：彈出詳細資料面板
  });
  // 第32輪：【定位】鍵改做開關制——開始／停止持續定位（watchPosition）；之前係 getCurrentPosition 攞一次就算，移動緊時列表唔會跟住郁但燈又著住
  $('locate-btn').onclick = () => {
    if (geoWatchId !== null) { stopGeoWatch(); setLocateActive(false); return; } // 再撳一下→關閉持續定位＋熄燈
    startGeoWatch();
  };
  // 第16輪：【取消置頂】鍵一鍵清除所有置頂
  $('unpin-all-btn').onclick = () => window.unpinAll();
  // 問題4＋第15輪：【更新】按鈕強制立即重新整理並重設倒數；第38輪：倒數改 20 秒（原 30）
  $('refresh-nearby-btn').textContent = `更新 ${autoRefreshS}`;
  // 第27輪：【更新】鍵手動強制刷新——都受 UPDATE_COOLDOWN_S 冷卻限制，太密撳會話用户知仲有幾秒
  $('refresh-nearby-btn').onclick = () => {
    const now = Date.now();
    const waitS = Math.ceil((lastUpdateTs + UPDATE_COOLDOWN_S * 1000 - now) / 1000);
    if (waitS > 0) { startCooldownCountdown(waitS); return; }
    lastUpdateTs = now;
    loadAllNearbyEtas(); refreshCountdown = autoRefreshS; $('refresh-nearby-btn').textContent = `更新 ${autoRefreshS}`;
  };
  // 問題3：車輛列表自動更新（第38輪：間隔改用 autoRefreshS——預設20秒；未能取得位置時變10秒）
  setInterval(() => {
    refreshCountdown--;
    if (refreshCountdown <= 0) { refreshCountdown = autoRefreshS; if (state.nearStops.length > 0) loadAllNearbyEtas(); }
    $('refresh-nearby-btn').textContent = `更新 ${refreshCountdown}`;
  }, 1000);
  // 第27輪：開機第一時間即時還原上次嘅 ETA 快照——用戶一開 APP 就見到有車（唔使等任何網絡請求）
  const snapRows = loadEtaSnapshot();
  if (snapRows) renderEtaList(snapRows);
  // 第27輪：開機唔再 block 住等網絡——立即用上次背景位置（或預設座標）渲染車輛列表；路線／站點數據喺背景載入，完成後自動多更新一次
  const lastPos = loadLastPos();
  if (lastPos) { setLocateActive(true); updateNearby(lastPos.lat, lastPos.lng); }
  else updateNearby(DEFAULT_POS.lat, DEFAULT_POS.lng);
  loadAllDataFast().then(() => {
    // 數據到咗（尤其首次訪問無快取時站點清單由空變满）→ 用而家位置重新搵附近站＋ETA
    if (state.kmbStopsList.length > 0) updateNearby(state.lat, state.lng);
  }).catch(err => console.warn('路線數據載入失敗:', err));
  // 第37輪：開機即時取地址（不再等2秒）——授權成功自動攞真實位置＋著燈，首次定位等2秒再更新列表；拒絕／失敗就用記憶位置或預設青衣長安邨＋10秒刷新
  $('locate-btn').click();
}

boot();
// ======== [4/4] END ========
