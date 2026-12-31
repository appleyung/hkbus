// ======== [1/2] 綠色小巴（GMB／專線小巴）數據模組——第23輪新增 ========
// 純 JS、零寫死：所有路線／站點／座標均由運輸署開放數據動態抓取，本檔不含任何型號對照表。
// 數據來源（線上優先＋localStorage 快照備援，7 天过期自動背景更新）：
//   1. https://static.data.gov.hk/td/routes-fares-geojson/JSON_GMB.json（約20MB GeoJSON：全部綠巴站座標＋路線代碼＋車資）
//   2. https://data.etagmb.gov.hk（運輸署官方實時 ETA API，無需 key，每分鐘更新，覆蓋全部綠巴路線）
window.GMB = (function () {
  const GEOJSON_URL = 'https://static.data.gov.hk/td/routes-fares-geojson/' + 'JSON_GMB.json';
  const ETA_BASE = 'https://' + 'data.etagmb' + '.gov.hk';
  const CACHE_KEY = 'gmb_index_v1';
  const TTL_MS = 7 * 24 * 3600 * 1000; // 快照 7 天过期

  // 索引結構（由 GeoJSON 動態建立）：
  // stopsById:    { stopId: { lat, lng, name, routes:[code...] } }        —— 畀「附近小巴站」350米篩選用
  // routesByCode: { code: { dirs:[[routeId,seq,orig,dest,fare]...], stops:{ "routeId_seq": [[stopSeq,stopId,nameC]...] } } }
  // ridToCode:    { routeId: code }                                        —— 畀 ETA API 回傳嘅 route_id 反查路線代碼
  let stopsById = {};
  let routesByCode = {};
  let ridToCode = {};
  let cacheTs = 0;

  function haversine(lat1, lon1, lat2, lon2) {
    const R = 6371000, rad = Math.PI / 180;
    const p1 = lat1 * rad, p2 = lat2 * rad;
    const dp = (lat2 - lat1) * rad, dl = (lon2 - lon1) * rad;
    const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  // 由 GeoJSON features 建立全部索引（零寫死：路線代碼、站名、座標全部來自官方數據）
  function buildIndex(features) {
    const stops = {}, routes = {}, rid2code = {};
    (features || []).forEach(f => {
      const p = f.properties; if (!p) return;
      const code = String(p.routeNameC || p.routeNameS || p.routeNameE || '').trim();
      const stopId = p.stopId, lnglat = f.geometry && f.geometry.coordinates;
      if (!code || stopId == null || !lnglat) return;
      // 站點索引（同一站可能被多條路線途經，合併 routes 清單）
      if (!stops[stopId]) stops[stopId] = { lat: lnglat[1], lng: lnglat[0], name: String(p.stopNameC || p.stopNameE || ''), routes: {} };
      stops[stopId].routes[code] = true;
      // 路線索引：方向清單（去重）＋途經站（保留官方 stopSeq 次序）
      if (!routes[code]) routes[code] = { dirs: {}, stops: {} };
      const rid = p.routeId, seq = p.routeSeq;
      if (rid != null && seq != null) {
        routes[code].dirs[rid + '_' + seq] = [rid, seq, String(p.locStartNameC || ''), String(p.locEndNameC || ''), p.fullFare];
        const key = rid + '_' + seq;
        if (!routes[code].stops[key]) routes[code].stops[key] = [];
        routes[code].stops[key].push([p.stopSeq, stopId, String(p.stopNameC || p.stopNameE || '')]);
      }
      if (rid != null && !rid2code[rid]) rid2code[rid] = code;
    });
    // Set 轉陣列＋方向／站點按序排列
    Object.keys(stops).forEach(id => { stops[id].routes = Object.keys(stops[id].routes); });
    Object.keys(routes).forEach(code => {
      routes[code].dirs = Object.values(routes[code].dirs).sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
      Object.keys(routes[code].stops).forEach(k => { routes[code].stops[k].sort((a, b) => a[0] - b[0]); });
    });
    stopsById = stops; routesByCode = routes; ridToCode = rid2code;
  }

  function saveCache() {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), stops: stopsById, routes: routesByCode, rid: ridToCode })); }
    catch (e) { console.warn('GMB 快照寫入失敗（可能超出配額），本次僅記憶體有效:', e); }
  }

  // 背景向官方抓最新數據；成功後更新索引＋快照，並通知 app.js 重渲染一次附近站列表
  async function refreshNetwork() {
    try {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 60000); // GeoJSON 約20MB，畀 60 秒
      const res = await fetch(GEOJSON_URL, { signal: ctrl.signal });
      clearTimeout(tid);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      let txt = await res.text();
      if (txt.charCodeAt(0) === 0xFEFF) txt = txt.slice(1); // 移除 UTF-8 BOM（同 JSON_BUS.json 一樣）
      const json = JSON.parse(txt);
      buildIndex(json.features || []);
      cacheTs = Date.now(); saveCache();
      if (typeof window.__onExtData === 'function') window.__onExtData('gmb');
    } catch (e) { console.warn('GMB 線上更新失敗，沿用本機快照:', e); }
  }

  // 開機初始化：先同步讀 localStorage 快照（第一渲染就包含小巴站），再背景更新
  function init() {
    try {
      const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (c && c.ts && c.stops) { stopsById = c.stops; routesByCode = c.routes || {}; ridToCode = c.rid || {}; cacheTs = c.ts; }
    } catch (e) { /* 快照壞掉就當冇，靠背景更新補救 */ }
    if (!cacheTs || Date.now() - cacheTs > TTL_MS) refreshNetwork();
    return Promise.resolve(true);
  }

  // ===== 對外 API（app.js 使用）=====
  return {
    init,
    // [小巴] 篩選分頁路線池：每條綠巴路線代碼一條 entry（畀 routePool()／鍵盤搜尋用）
    routeList() {
      return Object.keys(routesByCode).sort().map(code => ({
        op: 'GMB', route: code,
        dest_tc: (routesByCode[code].dirs[0] || [])[3] || ''
      }));
    },
    // 某條綠巴路線嘅方向清單（畀搜尋模式「往目的地」下拉）
    directionsFor(code) {
      const r = routesByCode[String(code).trim()];
      return r ? r.dirs.map(d => ({ routeId: d[0], seq: d[1], orig: d[2], dest: d[3] })) : [];
    },
    // 某條綠巴路線（指定方向）嘅途經站，按官方 stopSeq 次序；回傳已格式化嘅顯示字串
    stopsForRoute(code, routeId, seq) {
      const r = routesByCode[String(code).trim()]; if (!r) return [];
      const list = r.stops[routeId + '_' + seq] || [];
      return list.map(s => ({ id: s[1], name: s[0] + '. ' + s[2] }));
    },
    // 第27輪：單一綠巴站座標查詢（畀詳細頁顯示距離用）
    stopPos(stopId) {
      const s = stopsById[String(stopId)];
      return s ? { lat: s.lat, lng: s.lng } : null;
    },
    // 第27輪：綠巴路線全程車資（畀詳細頁顯示；取第一個方向嘅 fullFare）
    routeFare(code) {
      const r = routesByCode[String(code).trim()];
      if (!r || !r.dirs.length) return null;
      return r.dirs[0][4] != null ? r.dirs[0][4] : null;
    },
    // radiusM 米內嘅綠巴站（Haversine，同 app.js 巴士站同一邏輯；半徑由 app.js NEARBY_RADIUS_M 传入，第25輪起＝250米）
    nearbyStops(lat, lng, radiusM) {
      const out = [];
      Object.keys(stopsById).forEach(id => {
        const s = stopsById[id];
        const d = haversine(lat, lng, s.lat, s.lng);
        if (d <= radiusM) out.push({ stop: String(id), lat: s.lat, lng: s.lng, name_tc: s.name, routes: s.routes, op: 'GMB', dist: Math.round(d) });
      });
      return out.sort((a, b) => a.dist - b.dist);
    },
    // 特定綠巴路線方向喺特定站嘅實時 ETA（官方 API /eta/route-stop/{route_id}/{stop_id}）；畀搜尋模式 loadRouteEta 用
    async etaRowsForRouteStop(routeId, seq, stopId) {
      try {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 8000);
        const res = await fetch(ETA_BASE + '/eta/route-stop/' + encodeURIComponent(routeId) + '/' + encodeURIComponent(stopId), { signal: ctrl.signal });
        clearTimeout(tid);
        if (!res.ok) return [];
        const json = JSON.parse(await res.text());
        const rows = [];
        (Array.isArray(json.data) ? json.data : []).forEach(entry => {
          if (entry.enabled === false || !Array.isArray(entry.eta)) return;
          if (seq != null && String(entry.route_seq) !== String(seq)) return; // 只顯示揀選方向嘅 ETA
          const dirs = (routesByCode[ridToCode[routeId]] || {}).dirs || [];
          const match = dirs.find(d => d[1] === entry.route_seq);
          const dest = match ? match[3] : '';
          entry.eta.forEach(e => { if (e.diff != null) rows.push({ mins: Math.max(0, e.diff), dest }); });
        });
        return rows;
      } catch (e) { console.warn('GMB 路線 ETA 查詢失敗:', e); return []; }
    },
    // 某個綠巴站嘅實時 ETA（官方 API，每分鐘更新）；回傳同 KMB 行相同格式嘅原始到站項目
    async etaRowsForStop(stopId) {
      try {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 8000);
        const res = await fetch(ETA_BASE + '/eta/stop/' + encodeURIComponent(stopId), { signal: ctrl.signal });
        clearTimeout(tid);
        if (!res.ok) return [];
        const json = JSON.parse(await res.text());
        const rows = [];
        (json.data || []).forEach(entry => {
          if (entry.enabled === false || !Array.isArray(entry.eta)) return;
          const code = ridToCode[entry.route_id]; if (!code) return;
          // 目的地：優先用符合該方向 seq 嘅 dest，冇就用地圖第一方向
          const dirs = (routesByCode[code] || {}).dirs || [];
          const match = dirs.find(d => d[1] === entry.route_seq);
          const dest = match ? match[3] : ((dirs[0] || [])[3] || '');
          const fare = match ? match[4] : null;
          entry.eta.forEach(e => {
            if (e.diff == null) return;
            rows.push({ route: code, dest_tc: dest, mins: Math.max(0, e.diff), op: 'GMB', fare: fare, stop: String(stopId), stopName: stopsById[stopId] ? stopsById[stopId].name : '' });
          });
        });
        return rows;
      } catch (e) { console.warn('GMB ETA 查詢失敗（站 ' + stopId + '）:', e); return []; }
    }
  };
})();
// ======== [1/2] END ========
