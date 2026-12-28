# -*- coding: utf-8 -*-
"""
fetch_pole_map.py — 由 hkbus.fandom.com（Fandom MediaWiki API）動態抓取
九巴/龍運巴士站月台編號對照表，輸出 source/pole_map.json。

規則：
- 純網路動態抓取、零寫死對照表
- 只用 Python 內建標準庫（urllib、json、re）
- 字母分頁清單由「全部字母 A-Z」動態產生，不手動列舉站點
"""
import json
import re
import sys
import urllib.parse
import urllib.request

API = "https://hkbus.fandom.com/api.php"
PAGE_PREFIX = "\u4e5d\u5df4\u9f8d\u904b\u5df4\u58eb\u5df4\u58eb\u7ad9\u7de8\u865f\u5217\u8868/"  # 九巴龍運巴士巴士站編號列表/
LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"

# 月台編號格式：2 個大階字母 + 3 位數字（如 ST924、KW126）
POLE_RE = re.compile(r"\b([A-Z]{2}\d{3})\b")
# 開放數據平台編號：16 位十六進位（如 D9111A160E3787AB）
HEXID_RE = re.compile(r"\b([0-9A-F]{16})\b")


def fetch_wikitext(titles):
    """用 MediaWiki API 一次抓多個分頁嘅 wikitext。"""
    qs = urllib.parse.urlencode({
        "action": "query",
        "prop": "revisions",
        "rvprop": "content",
        "rvslots": "main",
        "format": "json",
        "titles": "|".join(titles),
    })
    req = urllib.request.Request(API + "?" + qs, headers={"User-Agent": "hkbus-pole-map/1.0"})
    with urllib.request.urlopen(req, timeout=60) as r:
        data = json.load(r)
    out = {}
    for _, page in data.get("query", {}).get("pages", {}).items():
        if page.get("missing"):
            continue
        revs = page.get("revisions") or [{}]
        txt = (revs[0].get("slots", {}).get("main") or {}).get("*", "")
        out[page.get("title", "")] = txt
    return out


def parse_pole_map(wikitext):
    """由 wikitext 表格行抽取 {16位hexID: 月台編號}。

    表格行以 |- 分隔；每行入面同時出現嘅 (2字母+3數字) 同 (16位hex)
    即係同一個站柱，直接配對。唔假設欄位次序（rowspan 會令欄位移動）。
    """
    mapping = {}
    for row in wikitext.split("|-"):
        poles = POLE_RE.findall(row)
        hexids = HEXID_RE.findall(row)
        # 一行通常係一個站柱：1 個月台編號 + 1 個 hex ID
        if len(poles) == 1 and len(hexids) == 1:
            mapping[hexids[0]] = poles[0]
    return mapping


def main():
    titles = [PAGE_PREFIX + L for L in LETTERS]
    pages = fetch_wikitext(titles)
    print("取得分頁數:", len(pages), file=sys.stderr)

    combined = {}
    for title, txt in sorted(pages.items()):
        m = parse_pole_map(txt)
        print(f"  {title}: {len(m)} 個對照", file=sys.stderr)
        combined.update(m)

    out_path = "source/pole_map.json"
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(combined, f, ensure_ascii=False)
    print("已輸出", out_path, "共", len(combined), "個對照", file=sys.stderr)


if __name__ == "__main__":
    main()