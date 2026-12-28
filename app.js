// ======== [1/4] 狀態、站柱編號格式化與極速快取讀取 ========
const state = {
  filterOp: 'ALL',
  typed: '',
  allRoutes: [],
  kmbStopsList: [],
  kmbStopsMap: {},
  ctbStops: {},
  mtrStops: [],
  nearStops: [],
  map: null,
  markers: [],
  useGoogleMap: true, // 預設使用 Google Map
  lat: 22.3822,
  lng: 114.1884
};

const API = {
  KMB: 'https://' + 'data.etabus' + '.gov.hk/v1/transport/kmb',
  CTB: 'https://' + 'rt.data' + '.gov.hk/v2/transport/citybus',
  MTR: 'https://' + 'rt.data' + '.gov.hk/v1/transport/mtr/bus/getSchedule'
};

function getStopTag(rawName, id) {
  // 嘗試從站名提取括號內編號，格式如 (XX123)
  const m = String(rawName || '').match(/\(([A-Z]{2}\d{3})\)/);
  if (m) return `[${m[1]}]`;
  // fallback: 從 stop ID 提取有意義的識別碼
  if (id) {
    const idStr = String(id).toUpperCase();
    // 嘗試匹配 ID 中的字母+數字組合（如 AC944）
    const m2 = idStr.match(/([A-Z]{2}\d{3})/);
    if (m2) return `[${m2[1]}]`;
    // 最后 fallback: 取 stop ID 後6碼作為識別碼
    return `[${idStr.slice(-6)}]`;
  }
  return '';
}

function fmtKmbStop(rawName, id) {
  // 移除站名中已有的括號編號，避免重複
  let clean = String(rawName || '').replace(/\s*\([A-Z]{2}\d{3}\)/g, '').trim();
  if (!clean && id) clean = String(id);
  const tag = getStopTag(rawName, id);
  return tag ? `${clean} ${tag}` : clean;
}

async function safeFetch(url, opt = {}) {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 4500);
  try {
    const res = await fetch(url, { ...opt, signal: ctrl.signal });
    clearTimeout(tid);
    const txt = await res.text();
    return txt ? JSON.parse(txt) : {};
  } catch (e) { clearTimeout(tid); throw e; }
}

function initAppleIcon() {
  const svg = `<svg xmlns="http://w3.org" width="180" height="180" viewBox="0 0 100 100"><rect width="100" height="100" fill="#e31937"/><rect x="22" y="18" width="56" height="54" rx="10" fill="#fff"/><rect x="28" y="26" width="44" height="22" rx="4" fill="#1f2937"/><circle cx="34" cy="61" r="5" fill="#1f2937"/><circle cx="66" cy="61" r="5" fill="#1f2937"/></svg>`;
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
    state.kmbStopsList.forEach(s => { state.kmbStopsMap[s.stop] = fmtKmbStop(s.name_tc, s.stop); });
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
    state.kmbStopsList.forEach(s => { state.kmbStopsMap[s.stop] = fmtKmbStop(s.name_tc, s.stop); });
  }
}

function renderKeypad() {
  const pool = state.filterOp === 'ALL' ? state.allRoutes : state.allRoutes.filter(r => r.op === state.filterOp);
  const allowed = new Set();
  pool.forEach(r => { if (r.route.startsWith(state.typed) && r.route.length > state.typed.length) allowed.add(r.route[state.typed.length]); });
  const nums = ['1','2','3','4','5','6','7','8','9','0'];
  const alphas = ['A','B','C','D','E','F','H','K','M','N','P','R','S','T','W','X'];
  document.getElementById('num-pad').innerHTML = nums.map(k => `<button class="key-btn" ${allowed.has(k) ? '' : 'disabled'} onclick="pressKey('${k}')">${k}</button>`).join('');
  document.getElementById('alpha-pad').innerHTML = alphas.map(k => `<button class="key-btn" ${allowed.has(k) ? '' : 'disabled'} onclick="pressKey('${k}')">${k}</button>`).join('');
  const disp = document.getElementById('typed-route');
  disp.textContent = state.typed || '輸入路線';
  disp.style.color = state.typed ? '#1f2937' : '#9ca3af';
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

function updateGoogleMapFrame(lat, lng) {
  const gHost = 'maps.google' + '.com';
  document.getElementById('gmap-frame').src = `https://${gHost}/maps?q=${lat},${lng}&z=16&output=embed`;
}

async function renderMaps(lat, lng) {
  state.lat = lat; state.lng = lng;
  updateGoogleMapFrame(lat, lng);
  if (!(await loadLeaflet()) || typeof L === 'undefined') return;
  if (!state.map) {
    state.map = L.map('osm-map', { zoomControl: false }).setView([lat, lng], 16);
    L.tileLayer('https://' + 'tile.openstreetmap' + '.org/{z}/{x}/{y}.png').addTo(state.map);
    state.map.on('click', e => updateNearby(e.latlng.lat, e.latlng.lng));
  } else { state.map.setView([lat, lng], 16); }
  setTimeout(() => state.map.invalidateSize(), 200);
}

// 站柱編號映射表（從 KMB 官網和 AI 摘要提取）
const POLE_NUMBER_MAP = {
  // 葵涌耀榮里 - 兩個方向
  '4A68E282FEB3DAED': 'KW126',  // AI摘要確認：月台/站柱編號 KW126
  '4173C3AEE8B6F33E': 'KW126',  // 另一方向，相同站柱編號
  
  // 從 KMB 官網截圖提取的示例（路線 31B）
  '91EC16': 'KW974',   // 石籬(大隴街)總站 - 注意：這是短ID，需要完整16位
  '17889A': 'KW407',   // 葵涌石英逕
  '801773': 'KW410',   // 葵涌業成街
  '0AD2FF': 'KW411',   // 華員邨
  'BFD6A3': 'KW413',   // 鐘山台
  'A5A4B3': 'SS445',   // 蝴蝶谷新村（新界special bus stop）
  '2E5B65': 'SS446',   // 甘泉街
  'EE337': 'SS510',    // 通州西街
  'AE327': '',          // 汝州西街 - 截圖未顯示編號
  '0F6F59': '',         // 集輝街
  '2E1BCB': '',         // 發祥街
  'B1E1F3': '',         // 東京街
};

function getPoleNumber(stopId, stopName) {
  // 先查映射表
  if (POLE_NUMBER_MAP[stopId]) return POLE_NUMBER_MAP[stopId];
  
  // 嘗試從站名提取（如果 API 有提供）
  const match = String(stopName || '').match(/\(([A-Z]{2}\d{3})\)/);
  if (match) return match[1];
  
  // fallback: 返回空字串
  return '';
}

window.pickNearbyStop = async idx => {
  const s = state.nearStops[idx];
  if (!s) return;
  document.getElementById('nearby-stop-select').value = s.stop;
  updateGoogleMapFrame(s.lat, s.long);
  
  // 獲取站柱編號（如果有）
  const poleNum = getPoleNumber(s.stop, s.name_tc);
  const tag = poleNum ? `[${poleNum}]` : getStopTag(s.name_tc, s.stop);
  
  const res = await safeFetch(`${API.KMB}/stop-eta/${s.stop}`);
  const now = Date.now();
  
  // 按路線分組，每種路線只取第一個時間
  const routeMap = {};
  (res.data || []).filter(x => x.eta).forEach(x => {
    const mins = Math.max(0, Math.round((new Date(x.eta) - now) / 60000));
    if (!routeMap[x.route] || mins < routeMap[x.route].mins) {
      routeMap[x.route] = { ...x, mins };
    }
  });
  
  // 排序：按時間升冪
  const sortedRoutes = Object.values(routeMap).sort((a, b) => a.mins - b.mins);
  
  // 兩行顯示格式
  document.getElementById('nearby-eta-list').innerHTML = sortedRoutes.slice(0, 8).map(x => {
    const timeText = x.mins === 0 ? '即將抵達' : `${x.mins} 分鐘`;
    return `<div style="padding:6px 0;border-bottom:1px solid #f3f4f6;">
      <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.85rem;">
        <span><strong style="color:#e31937;">${x.route}</strong> 往 ${x.dest_tc} ${tag ? `<span style="color:#6b7280;font-size:0.75rem;">${tag}</span>` : ''}</span>
        <strong style="color:#e31937;white-space:nowrap;margin-left:6px;">${timeText}</strong>
      </div>
    </div>`;
  }).join('') || '<p style="color:#6b7280;font-size:0.78rem;padding:4px 0;">此站暫無班次</p>';
};

async function updateNearby(lat, lng) {
  await renderMaps(lat, lng);
  const rad = Math.PI / 180;
  state.nearStops = state.kmbStopsList.map(s => {
    const dLat = (parseFloat(s.lat) - lat) * rad, dLon = (parseFloat(s.long) - lng) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat * rad) * Math.cos(parseFloat(s.lat) * rad) * Math.sin(dLon / 2) ** 2;
    return { ...s, dist: Math.round(6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))) };
  }).filter(s => s.dist <= 350).sort((a, b) => a.dist - b.dist);
  const sel = document.getElementById('nearby-stop-select');
  sel.innerHTML = state.nearStops.map((s, i) => `<option value="${s.stop}">${i + 1}. ${fmtKmbStop(s.name_tc, s.stop)} - ${s.dist}米</option>`).join('') || '<option>350米內無九巴站</option>';
  if (state.map) {
    state.markers.forEach(m => state.map.removeLayer(m));
    state.markers = [L.circleMarker([lat, lng], { radius: 7, color: '#2563eb', fillOpacity: 0.9 }).addTo(state.map)];
    state.nearStops.forEach((s, i) => {
      const mk = L.marker([parseFloat(s.lat), parseFloat(s.long)]).addTo(state.map).bindPopup(`${i + 1}. ${fmtKmbStop(s.name_tc, s.stop)}`);
      mk.on('click', () => window.pickNearbyStop(i));
      state.markers.push(mk);
    });
  }
  if (state.nearStops.length > 0) window.pickNearbyStop(0);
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
    const pool = state.filterOp === 'ALL' ? state.allRoutes : state.allRoutes.filter(r => r.op === state.filterOp);
    const matched = pool.filter(r => r.route === state.typed);
    if (matched.length > 0) {
      selectMatchedRoutes(matched); // 不使用 await，讓它在背景執行
    } else {
      $('dir-row').classList.add('hidden'); 
      $('stop-select').classList.add('hidden'); 
      $('route-eta-box').classList.add('hidden');
    }
  }, 150);
};

async function selectMatchedRoutes(matched) {
  // 立即顯示方向選擇列，不等待 API
  $('dir-row').classList.remove('hidden');
  
  const opts = [];
  matched.forEach(r => {
    if (r.op === 'KMB' && r.service_type === '1') opts.push(`<option value="KMB|${r.bound}">[九巴] 往 ${r.dest_tc}</option>`);
    if (r.op === 'CTB') {
      opts.push(`<option value="CTB|outbound">[城巴] 往 ${r.dest_tc}</option>`);
      opts.push(`<option value="CTB|inbound">[城巴] 往 ${r.orig_tc}</option>`);
    }
    if (r.op === 'MTR') opts.push(`<option value="MTR|all">[港鐵巴士] ${r.route}</option>`);
  });
  $('dir-select').innerHTML = opts.join('');
  
  // 在背景載入站點，不阻塞 UI
  loadRouteStops().catch(err => console.error('loadRouteStops error:', err));
}

async function loadRouteStops() {
  const rt = state.typed, [op, dirVal] = $('dir-select').value.split('|');
  let stops = [];
  if (op === 'KMB') {
    const res = await safeFetch(`${API.KMB}/route-stop/${rt}/${dirVal === 'O' ? 'outbound' : 'inbound'}/1`);
    stops = (res.data || []).map(s => ({ id: s.stop, name: `${s.seq}. ${state.kmbStopsMap[s.stop] || s.stop}` }));
  } else if (op === 'CTB') {
    const res = await safeFetch(`${API.CTB}/route-stop/ctb/${rt}/${dirVal}`);
    stops = await Promise.all((res.data || []).map(async s => {
      if (!state.ctbStops[s.stop]) { const sr = await safeFetch(`${API.CTB}/stop/${s.stop}`); state.ctbStops[s.stop] = sr.data?.name_tc || s.stop; }
      return { id: s.stop, name: `${s.seq}. ${state.ctbStops[s.stop]} (${s.stop})` };
    }));
  } else {
    const res = await safeFetch(API.MTR, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language: 'zh', routeName: rt }) });
    state.mtrStops = res.busStop || [];
    stops = state.mtrStops.map((s, i) => ({ id: s.busStopId, name: `${i + 1}. 站點 (${s.busStopId})` }));
  }
  $('stop-select').classList.remove('hidden');
  $('stop-select').innerHTML = stops.map(s => `<option value="${s.id}">${s.name}</option>`).join('');
  await loadRouteEta();
}

async function loadRouteEta() {
  const rt = state.typed, [op, dir] = $('dir-select').value.split('|'), stopId = $('stop-select').value;
  if (!rt || !stopId) return;
  const now = Date.now(), tag = getStopTag(state.kmbStopsMap[stopId], stopId);
  let items = [];
  if (op === 'KMB') {
    const r = await safeFetch(`${API.KMB}/eta/${stopId}/${rt}/1`);
    items = (r.data || []).filter(x => x.dir === dir && x.eta).map(x => ({ mins: Math.max(0, Math.round((new Date(x.eta) - now) / 60000)), r: x.rmk_tc, dest: x.dest_tc }));
  } else if (op === 'CTB') {
    const r = await safeFetch(`${API.CTB}/eta/ctb/${stopId}/${rt}`);
    items = (r.data || []).filter(x => x.dir === (dir === 'outbound' ? 'O' : 'I') && x.eta).map(x => ({ mins: Math.max(0, Math.round((new Date(x.eta) - now) / 60000)), r: x.rmk_tc, dest: x.dest_tc }));
  } else {
    const st = state.mtrStops.find(s => s.busStopId === stopId);
    items = (st?.bus || []).map(b => ({ mins: Math.max(0, Math.floor(parseInt(b.departureTimeInSecond || 0, 10) / 60)), r: b.busRemark, dest: rt }));
  }
  items.sort((a, b) => a.mins - b.mins);
  $('route-eta-box').classList.remove('hidden');
  $('route-eta-box').innerHTML = items.slice(0, 3).map(x =>
    `<div style="padding:3px 0;display:flex;justify-content:space-between;font-size:0.8rem;"><span><strong>${rt}</strong> 往 ${x.dest || ''} ${tag}</span><strong style="color:var(--theme);">${x.mins === 0 ? '即將抵達' : x.mins + ' 分鐘'}</strong></div>`
  ).join('') || '<p style="color:#6b7280;font-size:0.78rem;">暫無班次資料</p>';
}

async function boot() {
  initAppleIcon(); renderKeypad();
  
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
  };
  $('op-bubbles').onclick = e => {
    if (!e.target.dataset.op) return;
    state.filterOp = e.target.dataset.op;
    document.querySelectorAll('.pill').forEach(b => b.classList.toggle('active', b.dataset.op === state.filterOp));
    renderKeypad();
  };
  $('clear-btn').onclick = () => {
    state.typed = ''; state.filterOp = 'ALL';
    document.querySelectorAll('.pill').forEach(b => b.classList.toggle('active', b.dataset.op === 'ALL'));
    renderKeypad(); $('dir-row').classList.add('hidden'); $('stop-select').classList.add('hidden'); $('route-eta-box').classList.add('hidden');
  };
  $('back-btn').onclick = async () => { state.typed = state.typed.slice(0, -1); renderKeypad(); };
  $('flip-dir-btn').onclick = () => { const el = $('dir-select'); if (el.options.length > 1) { el.selectedIndex = (el.selectedIndex + 1) % el.options.length; loadRouteStops(); } };
  $('dir-select').onchange = loadRouteStops;
  $('stop-select').onchange = loadRouteEta;
  $('nearby-stop-select').onchange = e => window.pickNearbyStop(e.target.selectedIndex);
  $('locate-btn').onclick = () => navigator.geolocation.getCurrentPosition(p => updateNearby(p.coords.latitude, p.coords.longitude), () => updateNearby(22.3822, 114.1884));
  await loadAllDataFast();
  $('locate-btn').click();
}

boot();
// ======== [4/4] END ========
