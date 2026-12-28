// ======== [1/4] 全域狀態、GPS 距離計算與站柱編號解析 ========
const state = {
  typed: '',
  reqSeq: 0,
  allRoutes: [],
  kmbStopsList: [],
  kmbStopsMap: {},
  ctbStops: {},
  mtrStops: [],
  nearStops: [],
  currentRouteStops: [],
  userLat: 22.3822,
  userLng: 114.1884,
  map: null,
  useGoogleMap: true
};

const API = {
  KMB: 'https://' + 'data.etabus' + '.gov.hk/v1/transport/kmb',
  CTB: 'https://' + 'rt.data' + '.gov.hk/v2/transport/citybus',
  MTR: 'https://' + 'rt.data' + '.gov.hk/v1/transport/mtr/bus/getSchedule'
};

function calcDist(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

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
// ======== [2/4] 三大來源路線合併載入與零閃爍靜態鍵盤 ========
async function loadAllDataFast() {
  try {
    const cRoutes = localStorage.getItem('all_routes_slim');
    const cStops = localStorage.getItem('kmb_stops_slim');
    if (cRoutes) { state.allRoutes = JSON.parse(cRoutes); updateKeypadState(); }
    if (cStops) {
      state.kmbStopsList = JSON.parse(cStops);
      state.kmbStopsList.forEach(s => { state.kmbStopsMap[s.stop] = s; });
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
  if (kmbR.status === 'fulfilled' && kmbR.value.data) kmbR.value.data.forEach(r => merged.push({ op: 'KMB', route: r.route, bound: r.bound, service_type: r.service_type, orig_tc: r.orig_tc, dest_tc: r.dest_tc }));
  if (ctbR.status === 'fulfilled' && ctbR.value.data) ctbR.value.data.forEach(r => merged.push({ op: 'CTB', route: r.route, orig_tc: r.orig_tc, dest_tc: r.dest_tc }));
  if (merged.length > mtrList.length) {
    state.allRoutes = merged;
    try { localStorage.setItem('all_routes_slim', JSON.stringify(merged)); } catch (e) {}
    updateKeypadState();
  }
  if (kmbS.status === 'fulfilled' && kmbS.value.data) {
    state.kmbStopsList = kmbS.value.data.map(s => ({ stop: s.stop, name_tc: s.name_tc, lat: s.lat, long: s.long }));
    try { localStorage.setItem('kmb_stops_slim', JSON.stringify(state.kmbStopsList)); } catch (e) {}
    state.kmbStopsList.forEach(s => { state.kmbStopsMap[s.stop] = s; });
  }
}

function buildKeypadOnce() {
  const nums = ['1','2','3','4','5','6','7','8','9','0'];
  const alphas = ['A','B','C','D','E','F','H','K','M','N','P','R','S','T','W','X'];
  document.getElementById('num-pad').innerHTML = nums.map(k => `<button type="button" class="key-btn" data-key="${k}">${k}</button>`).join('');
  document.getElementById('alpha-pad').innerHTML = alphas.map(k => `<button type="button" class="key-btn" data-key="${k}">${k}</button>`).join('');
}

function updateKeypadState() {
  const allowed = new Set();
  state.allRoutes.forEach(r => { if (r.route.startsWith(state.typed) && r.route.length > state.typed.length) allowed.add(r.route[state.typed.length]); });
  document.querySelectorAll('#keypad-card .key-btn').forEach(btn => { btn.disabled = !allowed.has(btn.dataset.key); });
  const disp = document.getElementById('typed-route');
  disp.textContent = state.typed || '輸入路線號碼';
  disp.style.color = state.typed ? '#1f2937' : '#9ca3af';
}

function renderNearbyGrid(rows) {
  const el = document.getElementById('nearby-eta-list');
  el.innerHTML = rows.slice(0, 8).map(x => {
    const poleStr = x.pole ? ` (${x.pole})` : '', timeStr = x.mins === 0 ? '即將抵達' : `${x.mins} 分鐘`;
    return `<div class="eta-row" data-rt="${x.route}" data-op="${x.op}" data-dir="${x.dir || 'O'}" data-dest="${x.dest}" data-stopid="${x.stopId}">
      <strong style="font-size:1rem;">${x.route}</strong>
      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">往 ${x.dest}</span>
      <span style="color:#4b5563;font-size:0.76rem;white-space:nowrap;">${x.stop}${poleStr}</span>
      <span class="badge b-${x.op}">${x.op}</span>
      <strong style="color:#e31937;text-align:right;white-space:nowrap;">${timeStr}</strong>
    </div>`;
  }).join('') || '<p style="color:#6b7280;font-size:0.84rem;padding:8px 0;">此站柱暫無即將到站班次</p>';
}
// ======== [2/4] END ========
// ======== [3/4] 獨立列出每個站柱（不合併同名站）與可移動地圖 ========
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
  if (frame) frame.src = `https://${gHost}/maps?q=${lat},${lng}&hl=zh-HK&z=17&output=embed`;
}

async function renderMaps(lat, lng) {
  state.userLat = lat; state.userLng = lng;
  setGoogleMap(lat, lng);
  if (!(await loadLeaflet()) || typeof L === 'undefined') return;
  if (!state.map) {
    state.map = L.map('osm-map', { zoomControl: false, dragging: true, touchZoom: true }).setView([lat, lng], 16);
    L.tileLayer('https://' + 'tile.openstreetmap' + '.org/{z}/{x}/{y}.png').addTo(state.map);
    state.map.on('click', e => updateNearby(e.latlng.lat, e.latlng.lng));
  } else { state.map.setView([lat, lng], 16); }
}

window.pickSingleStop = async idx => {
  const st = state.nearStops[idx];
  if (!st) return;
  document.getElementById('nearby-stop-select').selectedIndex = idx;
  setGoogleMap(st.lat, st.long);
  document.getElementById('nearby-eta-list').innerHTML = '<p style="color:#6b7280;font-size:0.84rem;padding:8px 0;">正在更新此站柱班次...</p>';
  const res = await safeFetch(`${API.KMB}/stop-eta/${st.stop}`);
  const now = Date.now(), pole = extractRealPole(st.name_tc), clean = cleanStopName(st.name_tc);
  const rows = (res.data || []).filter(x => x.eta).map(x => ({
    route: x.route, dest: x.dest_tc, stop: clean, stopId: st.stop, pole, op: 'KMB', dir: x.dir,
    mins: Math.max(0, Math.round((new Date(x.eta) - now) / 60000))
  })).sort((a, b) => a.mins - b.mins);
  renderNearbyGrid(rows);
};

async function updateNearby(lat, lng) {
  await renderMaps(lat, lng);
  state.nearStops = state.kmbStopsList.map(s => ({
    ...s, dist: Math.round(calcDist(lat, lng, parseFloat(s.lat), parseFloat(s.long)))
  })).filter(s => s.dist <= 350).sort((a, b) => a.dist - b.dist);
  const sel = document.getElementById('nearby-stop-select');
  sel.innerHTML = state.nearStops.map((s, i) => {
    const pole = extractRealPole(s.name_tc);
    return `<option value="${i}">${i + 1}. ${cleanStopName(s.name_tc)}${pole ? ' (' + pole + ')' : ''} - ${s.dist}米</option>`;
  }).join('') || '<option>350米內無巴士站</option>';
  if (state.nearStops.length > 0) window.pickSingleStop(0);
}
// ======== [3/4] END ========
// ======== [4/4] 精準匹配目的地方向與指定上車站、無阻擋地圖手勢 ========
const $ = id => document.getElementById(id);

function showTopMode(mode) {
  $('nearby-view').classList.toggle('hidden', mode !== 'NEARBY');
  $('route-view').classList.toggle('hidden', mode !== 'ROUTE');
}

async function handleTypedChange() {
  updateKeypadState();
  const matched = state.allRoutes.filter(r => r.route === state.typed);
  if (matched.length > 0) await openRouteDetail(state.typed);
  else if (!state.typed) showTopMode('NEARBY');
  else { showTopMode('ROUTE'); $('route-view-title').textContent = `輸入中：${state.typed}...`; $('dir-select').innerHTML = ''; $('next-3-box').innerHTML = '<span style="color:#6b7280;">請繼續輸入完整路線號碼</span>'; $('route-stops-list').innerHTML = ''; }
}

async function openRouteDetail(rt, preferOp = '', preferDir = '', preferDest = '', preferStopId = '') {
  state.typed = rt; updateKeypadState();
  const matched = state.allRoutes.filter(r => r.route === rt);
  if (matched.length === 0) return;
  showTopMode('ROUTE');
  $('route-view-title').textContent = `路線 ${rt} 詳情`;
  $('next-3-box').innerHTML = '<span style="color:#6b7280;">載入中...</span>';
  $('route-stops-list').innerHTML = '';
  const opts = [];
  matched.forEach(r => {
    if (r.op === 'KMB' && r.service_type === '1') opts.push(`<option value="KMB|${r.bound}|${r.orig_tc}|${r.dest_tc}">[KMB] ${r.orig_tc} → ${r.dest_tc}</option>`);
    if (r.op === 'CTB') { opts.push(`<option value="CTB|outbound|${r.orig_tc}|${r.dest_tc}">[CTB] ${r.orig_tc} → ${r.dest_tc}</option>`); opts.push(`<option value="CTB|inbound|${r.dest_tc}|${r.orig_tc}">[CTB] ${r.dest_tc} → ${r.orig_tc}</option>`); }
    if (r.op === 'MTR') opts.push(`<option value="MTR|all|港鐵|${r.route}">[MTR] 港鐵巴士 ${r.route}</option>`);
  });
  $('dir-select').innerHTML = opts.join('');
  if (preferDest) {
    const byDest = Array.from($('dir-select').options).findIndex(o => o.value.endsWith(`|${preferDest}`));
    if (byDest >= 0) $('dir-select').selectedIndex = byDest;
  } else if (preferOp) {
    const byOp = Array.from($('dir-select').options).findIndex(o => o.value.startsWith(`${preferOp}|${preferDir}`));
    if (byOp >= 0) $('dir-select').selectedIndex = byOp;
  }
  await loadRouteStopsAndNearest(preferStopId);
}

async function loadRouteStopsAndNearest(preferStopId = '') {
  const seq = ++state.reqSeq, rt = state.typed, [op, dirVal, orig, dest] = $('dir-select').value.split('|');
  let stops = [];
  if (op === 'KMB') {
    const res = await safeFetch(`${API.KMB}/route-stop/${rt}/${dirVal === 'O' ? 'outbound' : 'inbound'}/1`);
    stops = (res.data || []).map(s => { const info = state.kmbStopsMap[s.stop] || { name_tc: s.stop, lat: 0, long: 0 }; const dist = info.lat ? Math.round(calcDist(state.userLat, state.userLng, parseFloat(info.lat), parseFloat(info.long))) : 99999; return { id: s.stop, seq: s.seq, raw: info.name_tc, dist }; });
  } else if (op === 'CTB') {
    const res = await safeFetch(`${API.CTB}/route-stop/ctb/${rt}/${dirVal}`);
    stops = await Promise.all((res.data || []).map(async s => { if (!state.ctbStops[s.stop]) { const sr = await safeFetch(`${API.CTB}/stop/${s.stop}`); state.ctbStops[s.stop] = sr.data || { name_tc: s.stop }; } const info = state.ctbStops[s.stop], dist = info.lat ? Math.round(calcDist(state.userLat, state.userLng, parseFloat(info.lat), parseFloat(info.long))) : 99999; return { id: s.stop, seq: s.seq, raw: info.name_tc, dist }; }));
  } else {
    const res = await safeFetch(API.MTR, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ language: 'zh', routeName: rt }) });
    state.mtrStops = res.busStop || []; stops = state.mtrStops.map((s, i) => ({ id: s.busStopId, seq: i + 1, raw: `站點 ${s.busStopId}`, dist: 99999 }));
  }
  if (seq !== state.reqSeq) return;
  state.currentRouteStops = stops;
  let targetIdx = 0, minD = 99999;
  stops.forEach((s, i) => { if (s.dist < minD) { minD = s.dist; targetIdx = i; } });
  if (preferStopId) { const exact = stops.findIndex(s => s.id === preferStopId); if (exact >= 0) targetIdx = exact; }
  $('route-stops-list').innerHTML = stops.map((s, i) => { const p = extractRealPole(s.raw), tag = i === targetIdx && minD < 3000 ? `<span style="color:#e31937;font-size:0.74rem;">📍目前(${s.dist}米)</span>` : ''; return `<div class="stop-item" data-idx="${i}" id="st-row-${i}"><span>${s.seq}. ${cleanStopName(s.raw)}${p ? ' (' + p + ')' : ''}</span>${tag}</div>`; }).join('');
  $('route-sched-box').innerHTML = `<strong>🚌 路線 ${rt} 服務時間及班次</strong><br>起點：${orig}<br>終點：${dest}<br>營辦商：${op}<br>頭班車：約 05:30 - 06:00<br>尾班車：約 23:30 - 00:30<br>班次頻率：繁忙約 8-15 分鐘；非繁忙約 15-25 分鐘`;
  await pickDetailStop(targetIdx, seq);
}

async function pickDetailStop(idx, seq = state.reqSeq) {
  const st = state.currentRouteStops[idx]; if (!st) return;
  document.querySelectorAll('.stop-item').forEach((el, i) => el.classList.toggle('active', i === idx));
  const activeEl = $(`st-row-${idx}`); if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
  const rt = state.typed, [op, dir] = $('dir-select').value.split('|'), now = Date.now();
  let items = [];
  if (op === 'KMB') { const r = await safeFetch(`${API.KMB}/eta/${st.id}/${rt}/1`); items = (r.data || []).filter(x => x.dir === dir && x.eta).map(x => ({ mins: Math.max(0, Math.round((new Date(x.eta) - now) / 60000)), t: new Date(x.eta).toTimeString().slice(0, 5), r: x.rmk_tc })); }
  else if (op === 'CTB') { const r = await safeFetch(`${API.CTB}/eta/ctb/${st.id}/${rt}`); items = (r.data || []).filter(x => x.dir === (dir === 'outbound' ? 'O' : 'I') && x.eta).map(x => ({ mins: Math.max(0, Math.round((new Date(x.eta) - now) / 60000)), t: new Date(x.eta).toTimeString().slice(0, 5), r: x.rmk_tc })); }
  else { const m = state.mtrStops.find(s => s.busStopId === st.id); items = (m?.bus || []).map(b => ({ mins: Math.max(0, Math.floor(parseInt(b.departureTimeInSecond || 0, 10) / 60)), t: '', r: b.busRemark })); }
  if (seq !== state.reqSeq) return;
  const p = extractRealPole(st.raw);
  $('next-3-box').innerHTML = `<div style="font-weight:700;margin-bottom:2px;">上車站：${cleanStopName(st.raw)}${p ? ' (' + p + ')' : ''}</div>` + (items.slice(0, 3).map((x, i) => `<div style="display:flex;justify-content:space-between;padding:1px 0;"><span>第 ${i + 1} 班 ${x.t ? '(' + x.t + ')' : ''} <small style="color:#6b7280">${x.r || ''}</small></span><strong style="color:#e31937;">${x.mins === 0 ? '即將抵達' : x.mins + ' 分鐘'}</strong></div>`).join('') || '<span style="color:#6b7280;">暫無未來班次資料</span>');
}

async function boot() {
  initAppleIcon(); buildKeypadOnce(); updateKeypadState();
  document.addEventListener('click', e => {
    const keyBtn = e.target.closest('.key-btn'); if (keyBtn && !keyBtn.disabled) { state.typed += keyBtn.dataset.key; handleTypedChange(); return; }
    const etaRow = e.target.closest('.eta-row'); if (etaRow) { openRouteDetail(etaRow.dataset.rt, etaRow.dataset.op, etaRow.dataset.dir, etaRow.dataset.dest, etaRow.dataset.stopid); return; }
    const stopItem = e.target.closest('.stop-item'); if (stopItem) { pickDetailStop(parseInt(stopItem.dataset.idx, 10)); }
  });
  $('toggle-map-btn').onclick = () => { state.useGoogleMap = !state.useGoogleMap; $('osm-map').classList.toggle('hidden', state.useGoogleMap); $('gmap-frame').classList.toggle('hidden', !state.useGoogleMap); $('toggle-map-btn').textContent = state.useGoogleMap ? '切換街道圖' : '切換 Google Map'; if (!state.useGoogleMap && state.map) setTimeout(() => state.map.invalidateSize(), 200); };
  $('tab-stops-btn').onclick = () => { $('route-stops-list').classList.remove('hidden'); $('route-sched-box').classList.add('hidden'); };
  $('tab-info-btn').onclick = () => { $('route-stops-list').classList.add('hidden'); $('route-sched-box').classList.remove('hidden'); };
  $('clear-btn').onclick = () => { state.reqSeq++; state.typed = ''; updateKeypadState(); showTopMode('NEARBY'); };
  $('back-nearby-btn').onclick = () => { state.reqSeq++; state.typed = ''; updateKeypadState(); showTopMode('NEARBY'); };
  $('back-btn').onclick = () => { state.typed = state.typed.slice(0, -1); handleTypedChange(); };
  $('flip-dir-btn').onclick = () => { const el = $('dir-select'); if (el.options.length > 1) { el.selectedIndex = (el.selectedIndex + 1) % el.options.length; loadRouteStopsAndNearest(); } };
  $('dir-select').onchange = () => loadRouteStopsAndNearest();
  $('nearby-stop-select').onchange = e => window.pickSingleStop(e.target.selectedIndex);
  $('locate-btn').onclick = () => navigator.geolocation.getCurrentPosition(p => updateNearby(p.coords.latitude, p.coords.longitude), () => updateNearby(22.3822, 114.1884));
  await loadAllDataFast(); $('locate-btn').click();
}

boot();
// ======== [4/4] END ========
