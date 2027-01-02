// ======== [1/1] 電車（叮叮／Hong Kong Tramways）數據模組——第23輪新增 ========
// 純 JS、零寫死：路線編號＋總站由中文維基百科「香港電車」條目動態抓取；站點座標＋行車次序由 OpenStreetMap Overpass API 動態抓取。
// 備註：電車官方（港鐵／電車公司）唔提供實時到站 API，所以電車行嘅 ETA 欄顯示「無實時到站」；路線資訊全部係-live 數據。
// 兩個來源點樣撈埋：維基 provides 路線編號＋總站名；OSM relation 有 from/to tag（總站名）——用总站名配對，就攞到該路線嘅行車次序站點清單。
// 數據來源（線上優先＋localStorage 快照備援，7 天过期自動背景更新）：
//   1. Wikipedia API：action=parse&page=香港電車&prop=text（路線清單：編號 ⇄ 總站對）
//   2. Overpass API（OSM）：node["railway"="tram_stop"]（站點座標，畀「附近電車站」350米篩選）＋ relation["route"="tram"]（成員順序＝行車次序、from/to＝總站名）
window.TRAM = (function () {
  // origin=* 參數係 MediaWiki API 嘅匿名 CORS 機制（實測：冇佢瀏覽器 fetch 會被 CORS 擋，有佢就 access-control-allow-origin: *）
  const WIKI_API = 'https://zh.wikipedia.org/w/api.php?action=parse&page=' + encodeURIComponent('香港電車') + '&prop=text&format=json&redirects=1&origin=*';
  const OVERPASS_MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
  // OSM bbox（南,西,北,東）：覆蓋電車全線（堅尼地城～筲箕灣、跑馬地／銅鑼灣一帶）
  const BBOX = '(22.24,114.08,22.33,114.26)';
  const WIKI_CACHE_KEY = 'tram_wiki_v1';
  const OSM_CACHE_KEY = 'tram_osm_v1';
  const TTL_MS = 7 * 24 * 3600 * 1000;

  // 索引結構：
  // routesByNum: { num: [{ relId, from, to }] } —— 維基路線編號＋總站（relId 指向 OSM relation，畀攞行車次序）
  // nodeById:    { nodeId: { name, lat, lng } } —— OSM 電車停 Station（附近篩選用）
  // stopsByRel:  { relId: { from, to, stops:[{nodeId,name,lat,lng}...] } } —— OSM relation 成員順序＝行車次序
  let routesByNum = {};
  let nodeById = {};
  let stopsByRel = {};

  function haversine(lat1, lon1, lat2, lon2) {
    const R = 6371000, rad = Math.PI / 180;
    const p1 = lat1 * rad, p2 = lat2 * rad;
    const dp = (lat2 - lat1) * rad, dl = (lon2 - lon1) * rad;
    const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  // 總站名標準化（去括號／空白／標點），畀維基↔OSM 兩來源配對用
  function normName(s) { return String(s || '').replace(/[\s（）()·、,，﹒]/g, ''); }
  // 總站對配對：兩端都吻合（相等或互相包含，方向可調轉）才算同一條路線
  function pairMatch(a1, a2, b1, b2) {
    const ok = (x, y) => x === y || (!!x && !!y && (x.indexOf(y) >= 0 || y.indexOf(x) >= 0));
    return (ok(a1, b1) && ok(a2, b2)) || (ok(a1, b2) && ok(a2, b1));
  }

  // ===== 維基來源：路線編號＋總站 =====
  function parseWikiRoutes(htmlStr) {
    const doc = new DOMParser().parseFromString(htmlStr, 'text/html');
    const found = {};
    // 路線清單喺「電車路線」section，格式係 <li>1 上環（西港城） ⇄ 筲箕灣</li>；用 ⇄ 符號＋開頭數字辨識，唔倚賴版面結構
    doc.querySelectorAll('li').forEach(li => {
      const t = (li.textContent || '').replace(/\[\s*[^\]]*\]/g, '').trim(); // 移除註腳標記如 [註 1]、[5]
      const m = t.match(/^(\d+)\s+(.*?)\s*⇄\s*(.*)$/);
      if (!m) return;
      const num = String(parseInt(m[1], 10)); // 編號標準化（去前導零）
      let from = m[2].trim(), to = m[3].trim();
      // 若 template 展開後編號重複咗（如「1 1 上環…」），移除多餘嘅開頭編號
      from = from.replace(new RegExp('^' + num + '\\s+'), '');
      if (!found[num]) found[num] = { from: from, to: to };
    });
    return found;
  }

  async function refreshWiki() {
    try {
      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 20000);
      const res = await fetch(WIKI_API, { signal: ctrl.signal });
      clearTimeout(tid);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const json = JSON.parse(await res.text());
      const htmlStr = (json.parse && json.parse.text && json.parse.text['*']) || '';
      const found = parseWikiRoutes(htmlStr);
      const nums = Object.keys(found);
      if (!nums.length) throw new Error('維基路線解析失敗（版面可能已改）');
      // 轉入 routesByNum（保留既有 relId 配對結果）
      nums.forEach(num => {
        const old = (routesByNum[num] || [])[0] || {};
        routesByNum[num] = [{ relId: old.relId || '', from: found[num].from, to: found[num].to }];
      });
      try { localStorage.setItem(WIKI_CACHE_KEY, JSON.stringify({ ts: Date.now(), routes: routesByNum })); } catch (e) {}
      linkRoutesWithOsm();
      if (typeof window.__onExtData === 'function') window.__onExtData('tram');
    } catch (e) { console.warn('電車維基更新失敗，沿用本機快照:', e); }
  }

  // ===== OSM 來源：站點座標＋行車次序 =====
  async function overpass(query) {
    let lastErr;
    for (const mirror of OVERPASS_MIRRORS) {
      try {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 30000);
        const res = await fetch(mirror, { method: 'POST', signal: ctrl.signal, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(query) });
        clearTimeout(tid);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return JSON.parse(await res.text());
      } catch (e) { lastErr = e; console.warn('Overpass 鏡像失敗（' + mirror + '）:', e); }
    }
    throw lastErr || new Error('Overpass 全部鏡像失敗');
  }

  async function refreshOsm() {
    try {
      const qNodes = '[out:json][timeout:25];node["railway"="tram_stop"]' + BBOX + ';out;';
      const qRels = '[out:json][timeout:25];relation["route"="tram"]' + BBOX + ';out;';
      const [nd, rl] = await Promise.all([overpass(qNodes), overpass(qRels)]);
      const nodes = {}, rels = {};
      (nd.elements || []).forEach(e => { if (e.tags && e.lat != null) nodes[e.id] = { name: String(e.tags['name:zh'] || e.tags.name || ''), lat: e.lat, lng: e.lon }; });
      (rl.elements || []).forEach(r => {
        const tags = r.tags || {};
        const stops = (r.members || []).filter(m => m.type === 'node' && m.role === 'stop').map(m => {
          const n = nodes[m.ref] || {};
          return { nodeId: String(m.ref), name: n.name || '', lat: n.lat, lng: n.lng };
        });
        if (!stops.length) return;
        rels[String(r.id)] = { from: String(tags['from:zh'] || tags.from || ''), to: String(tags['to:zh'] || tags.to || ''), stops: stops };
      });
      nodeById = nodes; stopsByRel = rels;
      try { localStorage.setItem(OSM_CACHE_KEY, JSON.stringify({ ts: Date.now(), nodes: nodes, rels: rels })); } catch (e) {}
      linkRoutesWithOsm();
      if (typeof window.__onExtData === 'function') window.__onExtData('tram');
    } catch (e) { console.warn('電車 OSM 更新失敗，沿用本機快照:', e); }
  }

  // 用總站名將維基路線編號配對去 OSM relation → 攞到行車次序站點清單（relId）
  function linkRoutesWithOsm() {
    Object.keys(routesByNum).forEach(num => {
      const entry = routesByNum[num][0]; if (!entry) return;
      const nf = normName(entry.from), nt = normName(entry.to);
      let bestId = '';
      Object.keys(stopsByRel).forEach(relId => {
        const rel = stopsByRel[relId];
        if (pairMatch(nf, nt, normName(rel.from), normName(rel.to))) { bestId = relId; }
      });
      entry.relId = bestId; // 配唔到就留空（stopsForRoute 會回傳空陣列，app.js 顯示說明文字）
    });
  }

  function loadCache(key) {
    try { const c = JSON.parse(localStorage.getItem(key) || 'null'); return (c && c.ts) ? c : null; } catch (e) { return null; }
  }

  // 開機初始化：先同步讀 localStorage 快照（第一渲染已包含電車站），再背景更新（過期先抓）
  function init() {
    const wc = loadCache(WIKI_CACHE_KEY);
    if (wc && wc.routes) routesByNum = wc.routes;
    const oc = loadCache(OSM_CACHE_KEY);
    if (oc && oc.nodes) { nodeById = oc.nodes; stopsByRel = oc.rels || {}; }
    if (!wc || Date.now() - wc.ts > TTL_MS) refreshWiki();
    if (!oc || Date.now() - oc.ts > TTL_MS) refreshOsm();
    return Promise.resolve(true);
  }

  // ===== 對外 API（app.js 使用）=====
  return {
    init,
    // [叮叮] 篩選分頁路線池：每個電車路線編號一條 entry（畀 routePool()／鍵盤搜尋用）
    routeList() {
      return Object.keys(routesByNum).sort((a, b) => parseInt(a, 10) - parseInt(b, 10)).map(num => ({
        op: 'TRAM', route: num, dest_tc: (routesByNum[num][0] || {}).to || ''
      }));
    },
    // 某個電車路線編號嘅方向清單（電車行車方向可調轉，維基總站對直接提供）
    directionsFor(num) {
      return (routesByNum[String(num).trim()] || []).map(r => ({ relId: r.relId, from: r.from, to: r.to }));
    },
    // 某個電車路線（已配對 OSM relation）嘅途經站，按行車次序；配唔到就回傳空陣列
    stopsForRoute(num, relId) {
      const rel = stopsByRel[String(relId)];
      return rel ? rel.stops.map((s, i) => ({ id: s.nodeId, name: (i + 1) + '. ' + s.name })) : [];
    },
    // 第37輪：單一電車停座標查詢（畀搜尋模式揀站時地圖同步用）
    stopPos(nodeId) {
      const n = nodeById[String(nodeId)];
      return (n && n.lat != null && n.lng != null) ? { lat: n.lat, lng: n.lng } : null;
    },
    // radiusM 米內嘅電車停 Station（Haversine，同 app.js 巴士站同一邏輯；半徑由 app.js NEARBY_RADIUS_M 传入，第25輪起＝250米）
    nearbyStops(lat, lng, radiusM) {
      const out = [];
      Object.keys(nodeById).forEach(id => {
        const n = nodeById[id];
        if (n.lat == null || n.lng == null) return;
        const d = haversine(lat, lng, n.lat, n.lng);
        if (d <= radiusM) out.push({ stop: String(id), lat: n.lat, lng: n.lng, name_tc: n.name, op: 'TRAM', dist: Math.round(d) });
      });
      return out.sort((a, b) => a.dist - b.dist);
    }
  };
})();
// ======== [1/1] END ========
