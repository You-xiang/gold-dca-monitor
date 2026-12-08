# -*- coding: utf-8 -*-
"""
指数基金定投监测 · 数据抓取（多源自动回退）
标的：110020 易方达沪深300ETF联接A
源1（主）：天天基金 pingzhongdata（国内可访问，海外大多也可）
源2（备）：腾讯K线 沪深300指数（海内外均可）
产出 fund_data.js
"""
import json, urllib.request, re, os, sys, datetime, io, time

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, "fund_data.js")

FUND_CODE = "110020"
FUND_NAME = "易方达沪深300ETF联接A"
INDEX_CODE = "sh000300"

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36")


def http_get(url, referer=None, timeout=20, enc=None):
    headers = {
        "User-Agent": UA,
        "Accept": "*/*",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        "Connection": "close",
    }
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


def bj_now():
    now = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=8)
    return now.replace(tzinfo=None)


# ---------- 源1：天天基金（净值，含累计与分红） ----------
def from_eastmoney():
    url = "https://fund.eastmoney.com/pingzhongdata/%s.js" % FUND_CODE
    t = http_get(url, referer="http://fund.eastmoney.com/")
    m = re.search(r'Data_netWorthTrend\s*=\s*(\[.*?\])\s*;', t, re.S)
    if not m:
        raise ValueError("no netWorthTrend")
    arr = json.loads(m.group(1))
    hist = []
    for x in arr:
        v = x.get("y")
        if v is None:
            continue
        d = datetime.datetime.utcfromtimestamp(x["x"] / 1000).strftime("%Y-%m-%d")
        hist.append({"d": d, "p": round(float(v), 4)})
    if len(hist) < 30:
        raise ValueError("too few rows: %d" % len(hist))
    return hist, "天天基金 · 基金净值", "fund"


# ---------- 源2：腾讯K线（沪深300指数点位，回退用） ----------
def from_tencent():
    url = ("https://web.ifzq.gtimg.cn/appstock/app/fqkline/get"
           "?param=%s,day,,,900,qfq" % INDEX_CODE)
    t = http_get(url, referer="https://gu.qq.com/")
    j = json.loads(t)
    node = j["data"][INDEX_CODE]
    rows = node.get("qfqday") or node.get("day")
    if not rows or len(rows) < 30:
        raise ValueError("too few kline rows")
    hist = [{"d": r[0], "p": round(float(r[2]), 2)} for r in rows]
    return hist, "腾讯行情 · 沪深300指数(联动)", "index"


# ---------- 指标计算（与黄金版同口径） ----------
def enrich(hist, src_label, src_type):
    prices = [x["p"] for x in hist]
    n = len(prices)
    price = prices[-1]
    last_date = hist[-1]["d"]

    d = {
        "code": FUND_CODE,
        "name": FUND_NAME,
        "price": price,
        "date": last_date,
        "src": src_label,
        "src_type": src_type,
    }

    def ma(k):
        return round(sum(prices[-k:]) / k, 4) if n >= k else None
    d["ma20"], d["ma60"], d["ma120"], d["ma250"] = ma(20), ma(60), ma(120), ma(250)

    win = prices[-250:] if n >= 250 else prices
    lo, hi = min(win), max(win)
    d["pct250"] = round((price - lo) / (hi - lo) * 100, 1) if hi > lo else 50.0
    d["low250"], d["high250"] = round(lo, 4), round(hi, 4)

    def chg(k):
        if n <= k:
            return None
        b = prices[-k - 1]
        return round((price - b) / b * 100, 2)
    d["chg5"], d["chg20"], d["chg60"] = chg(5), chg(20), chg(60)

    # 昨收与涨跌
    prev = prices[-2] if n >= 2 else price
    d["prev"] = round(prev, 4)
    d["chg_pct"] = round((price - prev) / prev * 100, 2) if prev else 0.0
    # 合理性保护：单日超 8% 视为异常
    if abs(d["chg_pct"]) > 8:
        d["prev"] = price
        d["chg_pct"] = 0.0

    d["week_high"] = round(max(x["p"] for x in hist[-5:]), 4)
    d["week_low"] = round(min(x["p"] for x in hist[-5:]), 4)

    # 历史只保留近 ~420 条（约20个月）用于画图
    d["hist"] = hist[-420:]
    return d


def main():
    d = {"updated": bj_now().strftime("%Y-%m-%d %H:%M:%S")}
    errors = []

    force = os.environ.get("FUND_SRC", "")
    if force == "tencent":
        ordered = [("tencent", from_tencent), ("eastmoney", from_eastmoney)]
    elif force == "eastmoney":
        ordered = [("eastmoney", from_eastmoney), ("tencent", from_tencent)]
    else:
        ordered = [("eastmoney", from_eastmoney), ("tencent", from_tencent)]

    got = None
    for name, fn in ordered:
        for attempt in range(2):
            try:
                hist, label, stype = fn()
                d.update(enrich(hist, label, stype))
                print("数据源:", name, "条数:", len(hist))
                got = True
                break
            except Exception as e:
                errors.append("%s: %s" % (name, e))
                print("源 %s 失败: %s" % (name, e))
                time.sleep(2)
        if got:
            break

    if not got:
        print("全部数据源失败: " + "; ".join(errors))
        raise SystemExit(1)

    out = "window.FUND_DATA = " + json.dumps(d, ensure_ascii=False) + ";\n"
    with io.open(OUT, "w", encoding="utf-8") as f:
        f.write(out)
    print("已生成 %s  最新=%s 分位=%s%%" % (OUT, d["date"], d["pct250"]))


if __name__ == "__main__":
    main()
