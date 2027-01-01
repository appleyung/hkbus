// ======== [1/1] 公共交通服務班次資料模組（window.HEADWAY）——第33輪新增 ========
// 純 JS、零寫死：首班車／尾班車／班次間隔全部由運輸署開放數據動態抓取，本檔不含任何路線對照表。
// 數據來源（線上優先＋localStorage 快照備援，7 天過期自動背景更新）：
//   1. https://static.data.gov.hk/td/pt-headway-tc/routes.txt（route_id → 路線短名稱）
//   2. https://static.data.gov.hk/td/pt-headway-tc/frequencies.txt（trip_id,start_time,end_time,headway_secs）
// 涵蓋 KMB／城巴／綠巴／電車／龍運／嶼巴等所有巴士服務（agency.txt 確認）。
window.HEADWAY = (function () {
  const BASE = 'https://static.data.gov.hk' + '/td/pt-headway-tc/';
  const CACHE_KEY = 'headway_index_v1';
  const TTL_MS = 7 * 24 * 3600 * 1000; // 快照 7 天過期
  let index = {}; // { 路線短名稱: { f:"05:45", l:"23:30", h:12 } }

  // 全檔 CSV parser（處理引號內含逗號／換行的欄位）
  function parseCSV(text) {
    const rows = []; let row = [], field = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
      else if (c !== '\r') field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows;
  }

  function rawSec(t) { const p = String(t).split(':'); return parseInt(p[0], 10) * 3600 + parseInt(p[1] || '0', 10) * 60; } // 比較用（可 >24 小時，如 25:15）
  function fmt(sec) { const h = Math.floor(sec / 3600) % 24, m = Math.round((sec % 3600) / 60); return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0'); }
  function median(a) { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; }

  // 由兩個官方 CSV 建立索引（零寫死：路線名稱、時間、班次全部來自數據檔）
  function build(routesText, freqText) {
    const rid2name = {};
    parseCSV(routesText.replace(/^\uFEFF/, '')).forEach((r, i) => {
      if (i === 0) return; // 跳過標頭列
      const id = String(r[0] || '').trim(), name = String(r[2] || '').trim(); // route_id, route_short_name
      if (id && name) rid2name[id] = name;
    });
    const agg = {}; // 路線短名稱 → { minStart, maxEnd, hw:[] }
    parseCSV(freqText.replace(/^\uFEFF/, '')).forEach((r, i) => {
      if (i === 0) return;
      const trip = String(r[0] || ''); const rid = trip.split('-')[0]; // trip_id 格式：routeId-方向-日型-起始時間
      const name = rid2name[rid]; if (!name) return;
      const st = rawSec(r[1]), en = rawSec(r[2]), hw = parseInt(r[3], 10);
      if (!isFinite(st) || !isFinite(en)) return;
      if (!agg[name]) agg[name] = { minStart: Infinity, maxEnd: -Infinity, hw: [] };
      const a = agg[name];
      if (st < a.minStart) a.minStart = st;
      if (en > a.maxEnd) a.maxEnd = en;
      if (isFinite(hw) && hw > 0) a.hw.push(hw);
    });
    const out = {};
    Object.keys(agg).forEach(name => {
      const a = agg[name];
      out[name] = { f: fmt(a.minStart), l: fmt(a.maxEnd), h: Math.round(median(a.hw) / 60) };
    });
    return out;
  }

  function saveCache() { try { localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), data: index })); } catch (e) { console.warn('HEADWAY 快照寫入失敗（配額）:', e); } }
  function loadCache() { try { const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); return c && c.data ? c : null; } catch (e) { return null; } }

  async function fetchText(url, timeoutMs) {
    const ctrl = new AbortController(); const timer = setTimeout(() => ctrl.abort(), timeoutMs || 20000);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return (await res.text()).replace(/^\uFEFF/, '');
    } finally { clearTimeout(timer); }
  }

  // 開機次序（跟 gmb.js/tram.js 同一模式）：同步讀快取／快照即時可用 → 背景更新官方數據
  async function init() {
    const cached = loadCache();
    if (cached) index = cached.data;
    else if (window.HEADWAY_SNAPSHOT) index = window.HEADWAY_SNAPSHOT; // source/headway_snapshot.js 本機備援
    if (cached && (Date.now() - cached.ts) < TTL_MS) return; // 快取未過期，唔需要背景更新
    try {
      const [routesText, freqText] = await Promise.all([fetchText(BASE + 'routes.txt'), fetchText(BASE + 'frequencies.txt')]);
      const fresh = build(routesText, freqText);
      if (Object.keys(fresh).length) { index = fresh; saveCache(); if (window.__onExtData) window.__onExtData(); }
    } catch (err) { console.warn('HEADWAY 背景更新失敗（沿用快照）:', err); }
  }

  function infoFor(route) { const k = String(route == null ? '' : route).trim(); return index[k] || index[k.toUpperCase()] || null; }

  return { init, infoFor };
})();
// ======== [1/1] END ========