# -*- coding: utf-8 -*-
"""
市场板块概览 · 数据抓取（无投资建议，纯行情展示）
- 指数：腾讯 qt.gtimg.cn（上证/深成/创业板/沪深300/科创50/上证50）
- 行业板块：腾讯行业排行（申万一级31个，含当日/5日/20日/60日涨跌）
- 概念板块：腾讯概念排行（取前40热门）
产出 market_data.js
"""
import json, urllib.request, re, os, sys, datetime, io, time

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, "market_data.js")

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36")

INDEXES = [
    ("sh000001", "上证指数"),
    ("sz399001", "深证成指"),
    ("sz399006", "创业板指"),
    ("sh000300", "沪深300"),
    ("sh000688", "科创50"),
    ("sh000016", "上证50"),
]

# 想重点关注的行业关键词（页面高亮，纯展示用）
WATCH_HY = ["银行", "证券", "保险", "医药", "白酒", "食品饮料", "电子", "半导体",
            "计算机", "通信", "电力设备", "新能源", "汽车", "军工", "房地产",
            "基建", "有色", "煤炭", "石油", "化工"]


def http_get(url, referer=None, timeout=15, retry=3, enc=None):
    last = None
    for i in range(retry):
        try:
            headers = {"User-Agent": UA, "Accept": "*/*",
                       "Accept-Language": "zh-CN,zh;q=0.9", "Connection": "close"}
            if referer:
                headers["Referer"] = referer
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                raw = r.read()
            if enc:
                return raw.decode(enc, "ignore")
            for e in ("utf-8", "gb18030", "gbk"):
                try:
                    return raw.decode(e)
                except Exception:
                    continue
            return raw.decode("utf-8", "ignore")
        except Exception as ex:
            last = ex
            time.sleep(2)
    raise RuntimeError("GET失败 %s: %s" % (url[:60], last))


def bj_now():
    now = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=8)
    return now.replace(tzinfo=None)


def fetch_indexes():
    codes = ",".join(c for c, _ in INDEXES)
    t = http_get("https://qt.gtimg.cn/q=" + codes, referer="https://gu.qq.com/", enc="gb18030")
    out = []
    for (code, name) in INDEXES:
        # 腾讯返回格式: v_sh000001="1~上证指数~000001~现价~昨收~今开~..."
        # 直接按变量名 v_<code> 匹配整段，再用 split("~") 按位置取字段，稳定可靠
        m = re.search(r'v_' + code + r'="([^"]*)"', t)
        if not m:
            continue
        f = m.group(1).split("~")
        # 腾讯字段: [3]=当前 [4]=昨收 [5]=今开 [31]涨跌 [32]涨跌% [33]最高 [34]最低
        try:
            cur = float(f[3]); prev = float(f[4])
            out.append({
                "name": name, "code": code,
                "price": round(cur, 2),
                "prev": round(prev, 2),
                "chg": round(cur - prev, 2),
                "chg_pct": round((cur - prev) / prev * 100, 2) if prev else 0,
                "high": float(f[33]), "low": float(f[34]),
            })
        except (ValueError, IndexError):
            continue
    return out


def _f(x, default=None):
    try:
        return float(x)
    except (TypeError, ValueError):
        return default


def fetch_rank(board_type, count):
    url = ("https://proxy.finance.qq.com/cgi/cgi-bin/rank/pt/getRank"
           "?board_type=%s&sort_type=price&direct=down&offset=0&count=%d" % (board_type, count))
    t = http_get(url, referer="https://gu.qq.com/")
    j = json.loads(t)
    lst = j.get("data", {}).get("rank_list") or []
    out = []
    for x in lst:
        try:
            out.append({
                "name": x.get("name", ""),
                "chg_pct": _f(x.get("zdf"), 0.0),
                "chg5": _f(x.get("zdf_d5")),
                "chg20": _f(x.get("zdf_d20")),
                "chg60": _f(x.get("zdf_d60")),
                "leader": (x.get("lzg") or {}).get("name", ""),
                "leader_pct": _f((x.get("lzg") or {}).get("zdf")),
            })
        except Exception:
            continue
    return out


def main():
    d = {"updated": bj_now().strftime("%Y-%m-%d %H:%M:%S"), "src": "腾讯行情"}

    try:
        d["indexes"] = fetch_indexes()
    except Exception as e:
        d["indexes"] = []
        print("指数失败:", e)

    try:
        d["industries"] = fetch_rank("hy", 100)
    except Exception as e:
        d["industries"] = []
        print("行业失败:", e)

    try:
        d["concepts"] = fetch_rank("gn", 40)
    except Exception as e:
        d["concepts"] = []
        print("概念失败:", e)

    if not d["indexes"] and not d["industries"]:
        print("指数与行业全部失败")
        raise SystemExit(1)

    out = "window.MARKET_DATA = " + json.dumps(d, ensure_ascii=False) + ";\n"
    with io.open(OUT, "w", encoding="utf-8") as f:
        f.write(out)
    print("已生成 %s 指数=%d 行业=%d 概念=%d" % (OUT, len(d["indexes"]), len(d["industries"]), len(d["concepts"])))


if __name__ == "__main__":
    main()
