// ======== [1/4] 全域狀態、全形半形站牌編號解析與安全抓取 ========
const state = {
  typed: '',
  allRoutes: [],
  kmbStopsList: [],
  kmbStopsMap: {},
  ctbStops: {},
  mtrStops: [],
  groupedStops: [],
  map: null,
  markers: [],
  useGoogleMap: true
};

const API = {
  KMB: 'https://' + 'data.etabus' + '.gov.hk/v1/transport/kmb',
  CTB: 'https://' + 'rt.data' + '.gov.hk/v2/transport/citybus',
  MTR: 'https://' + 'rt.data' + '.gov.hk/v1/transport/mtr/bus/getSchedule'
};

function extractRealPole(rawName) {
  const m = String(rawName || '').match(/[\(（]([A-Z]{1,3}\d{2,4})[\)）]/);
  return m ? m[1] : '';
}

function cleanStopName(rawName) {
  return String(rawName || '').replace(/\s*[\(（][A-Z]{1,3}\d{2,4}[\)）]/, '').trim();
}

async function safeFetch(url, opt = {}) {
  const ctrl = new AbortController();
  const tid = setTimeout(() => ctrl.abort(), 5000);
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

// ======== [2/4] 瘦身快取載入（自動清舊爆滿快取）與鍵盤渲染 ========
async function loadAllDataFast() {
  try {
    ['kmb_stops_v4', 'all_routes_v4', 'cache_kmb_stops', 'cache_kmb_routes'].forEach(k => localStorage.removeItem(k));
    const cRoutes = localStorage.getItem('all_routes_slim');
    const cStops = localStorage.getItem('kmb_stops_slim');
    if (cRoutes) { state.allRoutes = JSON.parse(cRoutes); renderKeypad(); }
    if (cStops) {
      state.kmbStopsList = JSON.parse(cStops);
      state.kmbStopsList.forEach(s => { state.kmbStopsMap[s.stop] = s.name_tc; });
    }
  } catch (e) {}
  const mtrList = ['506','K12','K14','K17','K18','K51','K51A','K52','K52A','K53','K54','K58','K65','K66','K68','K73','K74','K75A','K76']
    .map(r => ({ op: 'MTR', route: r, orig_tc: '港鐵接駁巴士', dest_tc: '' }));
  const [kmbR, ctbR, kmbS] = await Promise.allSettled([
    safeFetch(`${API.KMB}/route/`),
    safeFetch(`${API.CTB}/route/ctb`),
    safeFetch(`${API.KMB}/stop`)
  ]);
  const merged = [...mtrList];
  if (kmbR.status === 'fulfilled' && kmbR.value.data) kmbR.value.data.forEach(r => merged.push({ op: 'KMB', route: r.route, bound: r.bound, service_type: r.service_type, dest_tc: r.dest_tc }));
  if (ctbR.status === 'fulfilled' && ctbR.value.data) ctbR.value.data.forEach(r => merged.push({ op: 'CTB', route: r.route, orig_tc: r.orig_tc, dest_tc: r.dest_tc }));
  if (merged.length > mtrList.length) {
    state.allRoutes = merged;
    try { localStorage.setItem('all_routes_slim', JSON.stringify(merged)); } catch (e) {}
    renderKeypad();
  }
  if (kmbS.status === 'fulfilled' && kmbS.value.data) {
    state.kmbStopsList = kmbS.value.data.map(s => ({ stop: s.stop, name_tc: s.name_tc, lat: s.lat, long: s.long }));
    try { localStorage.setItem('kmb_stops_slim', JSON.stringify(state.kmbStopsList)); } catch (e) {}
    state.kmbStopsList.forEach(s => { state.kmbStopsMap[s.stop] = s.name_tc; });
  }
}

function renderKeypad() {
  const allowed = new Set();
  state.allRoutes.forEach(r => {
    if (r.route.startsWith(state.typed) && r.route.length > state.typed.length) allowed.add(r.route[state.typed.length]);
  });
  const nums = ['1','2','3','4','5','6','7','8','9','0'];
  const alphas = ['A','B','C','D','E','F','H','K','M','N','P','R','S','T','W','X'];
  document.getElementById('num-pad').innerHTML = nums.map(k => `<button class="key-btn" ${allowed.has(k) ? '' : 'disabled'} onclick="pressKey('${k}')">${k}</button>`).join('');
  document.getElementById('alpha-pad').innerHTML = alphas.map(k => `<button class="key-btn" ${allowed.has(k) ? '' : 'disabled'} onclick="pressKey('${k}')">${k}</button>`).join('');
  const disp = document.getElementById('typed-route');
  disp.textContent = state.typed || '輸入路線號碼';
  disp.style.color = state.typed ? '#1f2937' : '#9ca3af';
}

function renderEtaGrid(targetId, rows) {
  const el = document.getElementById(targetId);
  el.innerHTML = rows.slice(0, 8).map(x => {
    const poleStr = x.pole ? ` (${x.pole})` : '';
    const timeStr = x.mins === 0 ? '即將抵達' : `${x.mins} 分鐘`;
    return `<div class="eta-row">
      <strong style="font-size:0.88rem;">${x.route}</strong>
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">往 ${x.dest}</span>
      <span style="color:#4b5563;font-size:0.72rem;white-space:nowrap;">${x.stop}${poleStr}</span>
      <span class="badge b-${x.op}">${x.op}</span>
      <strong style="color:#e31937;text-align:right;white-space:nowrap;">${timeStr}</strong>
    </div>`;
  }).join('') || '<p style="color:#6b7280;font-size:0.8rem;padding:8px 0;">暫無即將到站班次</p>';
}
// ======== [2/4] END ========

// ======== [3/4] 修復 Google Map 嵌入、同名站合併與班次抓取 ========
function loadLeaflet() {
  return new Promise(resolve => {
    if (typeof L !== 'undefined') return resolve(true);
    const cdn = 'https://' + 'unpkg.com' + '/leaflet@1.9.4/dist';
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = `${cdn}/leaflet.css`;
    document.head.appendChild(css);
    const js = document.createElement('script'); js.src = `${cdn}/leaflet.js`;
    js.onload = () => resolve(true); js.onerror = () => resolve(false);
    document.body.appendChild(js);
  });
}

function setGoogleMap(lat, lng) {
  const gHost = 'www.google' + '.com';
  const frame = document.getElementById('gmap-frame');
  if (frame) frame.src = `https://${gHost}/maps?q=${lat},${lng}&hl=zh-HK&z=16&output=embed`;
}

async function renderMaps(lat, lng) {
  setGoogleMap(lat, lng);
  if (!(await loadLeaflet()) || typeof L === 'undefined') return;
  if (!state.map) {
    state.map = L.map('osm-map', { zoomControl: false }).setView([lat, lng], 16);
    L.tileLayer('https://' + 'tile.openstreetmap' + '.org/{z}/{x}/{y}.png').addTo(state.map);
    state.map.on('click', e => updateNearby(e.latlng.lat, e.latlng.lng));
  } else { state.map.setView([lat, lng], 16); }
}

window.pickGroupedStop = async idx => {
  const grp = state.groupedStops[idx];
  if (!grp) return;
  document.getElementById('nearby-stop-select').selectedIndex = idx;
  setGoogleMap(grp.lat, grp.long);
  const now = Date.now();
  const results = await Promise.allSettled(grp.bays.map(b => safeFetch(`${API.KMB}/stop-eta/${b.stop}`)));
  const mergedRows = [];
  results.forEach((r, bIdx) => {
    if (r.status !== 'fulfilled' || !r.value.data) return;
    const pole = extractRealPole(grp.bays[bIdx].name_tc);
    r.value.data.filter(x => x.eta).forEach(x => {
      mergedRows.push({
        route: x.route, dest: x.dest_tc, stop: grp.cleanName, pole, op: 'KMB',
        mins: Math.max(0, Math.round((new Date(x.eta) - now) / 60000))
      });
    });
  });
  mergedRows.sort((a, b) => a.mins - b.mins);
  renderEtaGrid('nearby-eta-list', mergedRows);
};

async function updateNearby(lat, lng) {
  await renderMaps(lat, lng);
  const rad = Math.PI / 180;
  const rawNear = state.kmbStopsList.map(s => {
    const dLat = (parseFloat(s.lat) - lat) * rad, dLon = (parseFloat(s.long) - lng) * rad;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat * rad) * Math.cos(parseFloat(s.lat) * rad) * Math.sin(dLon / 2) ** 2;
    return { ...s, dist: Math.round(6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))) };
  }).filter(s => s.dist <= 350).sort((a, b) => a.dist - b.dist);
  const mapGroup = new Map();
  rawNear.forEach(s => {
    const clean = cleanStopName(s.name_tc);
    if (!mapGroup.has(clean)) mapGroup.set(clean, { cleanName: clean, lat: s.lat, long: s.long, minDist: s.dist, bays: [] });
    mapGroup.get(clean).bays.push(s);
  });
  state.groupedStops = Array.from(mapGroup.values());
  const sel = document.getElementById('nearby-stop-select');
  sel.innerHTML = state.groupedStops.map((g, i) => `<option value="${i}">${i + 1}. ${g.cleanName} (${g.bays.length}個站位) - ${g.minDist}米</option>`).join('') || '<option>350米內無巴士站</option>';
  if (state.groupedStops.length > 0) window.pickGroupedStop(0);
}
// ======== [3/4] END ========

// ======== [4/4] 上方路線結果切換、方向調轉與手勢鎖定初始化 ========
const $ = id => document.getElementById(id);

function showTopMode(mode) {
  $('nearby-view').classList.toggle('hidden', mode !== 'NEARBY');
  $('route-view').classList.toggle('hidden', mode !== 'ROUTE');
}

window.pressKey = async ch => {
  state.typed += ch;
  renderKeypad();
  const matched = state.allRoutes.filter(r => r.route === state.typed);
  if (matched.length > 0) await selectMatchedRoutes(matched);
};

async function selectMatchedRoutes(matched) {
  showTopMode('ROUTE');
  $('route-view-title').textContent = `路線 ${state.typed} 實時班次`;
  const opts = [];
  matched.forEach(r => {
    if (r.op === 'KMB' && r.service_type === '1') opts.push(`<option value="KMB|${r.bound}|${r.dest_tc}">[KMB] 往 ${r.dest_tc}</option>`);
    if (r.op === 'CTB') {
      opts.push(`<option value="CTB|outbound|${r.dest_tc}">[CTB] 往 ${r.dest_tc}</option>`);
      opts.push(`<option value="CTB|inbound|${r.orig_tc}">[CTB] 往 ${r.orig_tc}</option>`);
    }
    if (r.op === 'MTR') opts.push(`<option value="MTR|all|${r.route}">[MTR] 港鐵接駁巴士 ${r.route}</option>`);
  });
  $('dir-select').innerHTML = opts.join('');
  await loadRouteStops();
}

async function loadRouteStops() {
  const rt = state.typed, [op, dirVal] = $('dir-select').value.split('|');
  let stops = [];
  if (op === 'KMB') {
    const res = await safeFetch(`${API.KMB}/route-stop/${rt}/${dirVal === 'O' ? 'outbound' : 'inbound'}/1`);
    stops = (res.data || []).map(s => { const raw = state.kmbStopsMap[s.stop] || s.stop; const p = extractRealPole(raw); return { id: s.stop, raw, name: `${s.seq}. ${cleanStopName(raw)}${p ? ' (' + p + ')' : ''}` }; });
  } else if (op === 'CTB') {
    const res = await safeFetch(`${API.CTB}/route-stop/ctb/${rt}/${dirVal}`);
    stops = await Promise.all((res.data || []).map(async s => {
      if (!state.ctbStops[s.stop]) { const sr = await safeFetch(`${API.CTB}/stop/${s.stop}`); state.ctbStops[s.stop] = sr.data?.name_tc || s.stop; }
      return { id: s.stop, raw: state.ctbStops[s.stop], name: `${s.seq}. ${state.ctbStops[s.stop]}` };
    }));
  } else {
    const res = await safeFetch(API.MTR, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language: 'zh', routeName: rt }) });
    state.mtrStops = res.busStop || [];
    stops = state.mtrStops.map((s, i) => ({ id: s.busStopId, raw: s.busStopId, name: `${i + 1}. 站點 ${s.busStopId}` }));
  }
  $('stop-select').innerHTML = stops.map(s => `<option value="${s.id}" data-raw="${s.raw}">${s.name}</option>`).join('');
  await loadRouteEta();
}

async function loadRouteEta() {
  const rt = state.typed, [op, dir, destName] = $('dir-select').value.split('|');
  const stopEl = $('stop-select'), stopId = stopEl.value;
  if (!rt || !stopId) return;
  const rawName = stopEl.options[stopEl.selectedIndex]?.dataset.raw || '';
  const pole = extractRealPole(rawName), cleanStop = cleanStopName(rawName), now = Date.now();
  let rows = [];
  if (op === 'KMB') {
    const r = await safeFetch(`${API.KMB}/eta/${stopId}/${rt}/1`);
    rows = (r.data || []).filter(x => x.dir === dir && x.eta).map(x => ({ route: rt, dest: x.dest_tc || destName, stop: cleanStop, pole, op: 'KMB', mins: Math.max(0, Math.round((new Date(x.eta) - now) / 60000)) }));
  } else if (op === 'CTB') {
    const r = await safeFetch(`${API.CTB}/eta/ctb/${stopId}/${rt}`);
    rows = (r.data || []).filter(x => x.dir === (dir === 'outbound' ? 'O' : 'I') && x.eta).map(x => ({ route: rt, dest: x.dest_tc || destName, stop: cleanStop, pole: '', op: 'CTB', mins: Math.max(0, Math.round((new Date(x.eta) - now) / 60000)) }));
  } else {
    const st = state.mtrStops.find(s => s.busStopId === stopId);
    rows = (st?.bus || []).map(b => ({ route: rt, dest: destName, stop: cleanStop, pole: '', op: 'MTR', mins: Math.max(0, Math.floor(parseInt(b.departureTimeInSecond || 0, 10) / 60)) }));
  }
  rows.sort((a, b) => a.mins - b.mins);
  renderEtaGrid('route-eta-list', rows);
}

async function boot() {
  initAppleIcon(); renderKeypad();
  document.addEventListener('gesturestart', e => e.preventDefault());
  document.body.addEventListener('touchmove', e => { if (!e.target.closest('.eta-scroll, .alpha-grid, .map-wrap')) e.preventDefault(); }, { passive: false });
  $('toggle-map-btn').onclick = () => { state.useGoogleMap = !state.useGoogleMap; $('osm-map').classList.toggle('hidden', state.useGoogleMap); $('gmap-frame').classList.toggle('hidden', !state.useGoogleMap); $('toggle-map-btn').textContent = state.useGoogleMap ? '切換街道圖' : '切換 Google Map'; if (!state.useGoogleMap && state.map) setTimeout(() => state.map.invalidateSize(), 200); };
  $('clear-btn').onclick = () => { state.typed = ''; renderKeypad(); showTopMode('NEARBY'); };
  $('back-nearby-btn').onclick = () => { state.typed = ''; renderKeypad(); showTopMode('NEARBY'); };
  $('back-btn').onclick = () => { state.typed = state.typed.slice(0, -1); renderKeypad(); if (!state.typed) showTopMode('NEARBY'); };
  $('flip-dir-btn').onclick = () => { const el = $('dir-select'); if (el.options.length > 1) { el.selectedIndex = (el.selectedIndex + 1) % el.options.length; loadRouteStops(); } };
  $('dir-select').onchange = loadRouteStops;
  $('stop-select').onchange = loadRouteEta;
  $('nearby-stop-select').onchange = e => window.pickGroupedStop(e.target.selectedIndex);
  $('locate-btn').onclick = () => navigator.geolocation.getCurrentPosition(p => updateNearby(p.coords.latitude, p.coords.longitude), () => updateNearby(22.3822, 114.1884));
  await loadAllDataFast();
  $('locate-btn').click();
}

boot();
// ======== [4/4] END ========

