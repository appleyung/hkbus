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
  useGoogleMap: false,
  lat: 22.3822,
  lng: 114.1884
};

const API = {
  KMB: 'https://' + 'data.etabus' + '.gov.hk/v1/transport/kmb',
  CTB: 'https://' + 'rt.data' + '.gov.hk/v2/transport/citybus',
  MTR: 'https://' + 'rt.data' + '.gov.hk/v1/transport/mtr/bus/getSchedule'
};

function getStopTag(rawName, id) {
  const m = String(rawName || '').match(/\(([A-Z]{2}\d{3})\)/);
  if (m) return m[1];
  return id ? String(id).slice(-5).toUpperCase() : '';
}

function fmtKmbStop(rawName, id) {
  const clean = String(rawName || id).replace(/\s*\([A-Z]{2}\d{3}\)/, '').trim();
  const tag = getStopTag(rawName, id);
  return tag ? `${clean} (${tag})` : clean;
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
    const cdn = 'https://' + 'unpkg.com' + '/leaflet@1.9.4/dist';
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = `${cdn}/leaflet.css`;
    document.head.appendChild(css);
    const js = document.createElement('script'); js.src = `${cdn}/leaflet.js`;
    js.onload = () => resolve(true); js.onerror = () => resolve(false);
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

window.pickNearbyStop = async idx => {
  const s = state.nearStops[idx];
  if (!s) return;
  document.getElementById('nearby-stop-select').value = s.stop;
  updateGoogleMapFrame(s.lat, s.long);
  const tag = getStopTag(s.name_tc, s.stop);
  const res = await safeFetch(`${API.KMB}/stop-eta/${s.stop}`);
  const now = Date.now();
  const sorted = (res.data || []).filter(x => x.eta)
    .map(x => ({ ...x, mins: Math.max(0, Math.round((new Date(x.eta) - now) / 60000)) }))
    .sort((a, b) => a.mins - b.mins);
  document.getElementById('nearby-eta-list').innerHTML = sorted.slice(0, 8).map(x =>
    `<div style="padding:4px 0;border-bottom:1px solid #f3f4f6;display:flex;justify-content:space-between;align-items:center;font-size:0.8rem;"><span><strong>${x.route}</strong> 往 ${x.dest_tc} <span style="color:#6b7280;">(${tag})</span></span><strong style="color:#e31937;white-space:nowrap;margin-left:6px;">${x.mins === 0 ? '即將抵達' : x.mins + ' 分鐘'}</strong></div>`
  ).join('') || '<p style="color:#6b7280;font-size:0.78rem;padding:4px 0;">此站暫無班次</p>';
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

window.pressKey = async ch => {
  state.typed += ch;
  renderKeypad();
  const pool = state.filterOp === 'ALL' ? state.allRoutes : state.allRoutes.filter(r => r.op === state.filterOp);
  const matched = pool.filter(r => r.route === state.typed);
  if (matched.length > 0) await selectMatchedRoutes(matched);
  else { $('dir-row').classList.add('hidden'); $('stop-select').classList.add('hidden'); $('route-eta-box').classList.add('hidden'); }
};

async function selectMatchedRoutes(matched) {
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
  await loadRouteStops();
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
    `<div style="padding:3px 0;display:flex;justify-content:space-between;font-size:0.8rem;"><span><strong>${rt}</strong> 往 ${x.dest || ''} (${tag})</span><strong style="color:var(--theme);">${x.mins === 0 ? '即將抵達' : x.mins + ' 分鐘'}</strong></div>`
  ).join('') || '<p style="color:#6b7280;font-size:0.78rem;">暫無班次資料</p>';
}

async function boot() {
  initAppleIcon(); renderKeypad();
  document.addEventListener('gesturestart', e => e.preventDefault());
  document.body.addEventListener('touchmove', e => { if (!e.target.closest('#nearby-eta-list, .alpha-grid, .map-wrap')) e.preventDefault(); }, { passive: false });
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
