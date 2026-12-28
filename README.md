# HKBus - 香港實時巴士查詢

## 快速開始

### 方法 1: 直接使用 file:// 協議（推薦用於本地測試）
```bash
# Windows: 直接雙擊 index.html
# 或在瀏覽器地址欄輸入：
file:///C:/Users/395max/Desktop/Bionic輸出檔/Github/hkbus/index.html
```

### 方法 2: 使用本地伺服器（避免 CORS 問題）
```bash
# Python 3
python -m http.server 8000

# Node.js (http-server)
npx http-server -p 8000

# PHP
php -S localhost:8000
```
然後訪問 `http://localhost:8000`

## 專案結構
```
hkbus/
├── index.html          # 主頁面
├── app.js              # 主要邏輯（317行）
├── vendor/             # Leaflet 本地副本（file:// 支援）
│   ├── leaflet.css     (15KB)
│   └── leaflet.js      (145KB)
└── .log/               # 修改記錄
    └── 2026-12-28_fix_stop_numbers_and_map_drag.md
```

## 功能特色
- ✅ 三大巴士系統查詢（九巴 KMB、城巴 CTB、港鐵巴士 MTR）
- ✅ 實時 ETA 顯示
- ✅ 附近站自動定位
- ✅ Leaflet 地圖拖曳與縮放
- ✅ file:// 協議完整支援
- ✅ 觸控裝置優化

## 已知限制
1. **站柱編號**：KMB API 不提供真正的站柱編號（如 KW985），當前顯示的是從 stop ID 提取的識別碼 `[XXXXXX]`
2. **file:// CORS**：某些瀏覽器可能仍阻止跨域 fetch，建議使用本地伺服器測試完整功能

## 技術棧
- 前端：Vanilla JavaScript (ES6+)
- 地圖：Leaflet 1.9.4 + OpenStreetMap tiles
- API：KMB/CTB/MTR 公開 RESTful API（全部支援 CORS）

## 更新日誌
詳細修改記錄請查看 [.log/](.log/) 目錄