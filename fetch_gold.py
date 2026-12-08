# -*- coding: utf-8 -*-
"""
黄金定投监测 · 数据抓取（多源自动回退）
- 国内环境优先：新浪财经 / 东财
- 海外环境(GitHub Actions)优先：Yahoo Finance
任一源可用即产出 gold_data.js
"""
import json, urllib.request, re, os, sys, datetime, io

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, "gold_data.js")

OZ = 31.1035  # 金衡盎司 -> 克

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


def sina_quote(code):
    s = http_get("https://hq.sinajs.cn/list=" + code,
                 referer="https://finance.sina.com.cn", enc="gb18030")
    m = re.search(r'="([^"]*)"', s)
    if not m or not m.group(1):
        raise ValueError("empty " + code)
    return [x for x in m.group(1).split(",")]


def from_sina():
    autd = sina_quote("gds_AUTD")
    price = float(autd[0])
    d = {
        "price": round(price, 2),
        "high_today": round(float(autd[4]), 2),
        "low_today": round(float(autd[5]), 2),
        "prev_close": round(float(autd[7]), 2),
        "open_today": round(float(autd[8]), 2),
        "quote_time": autd[6],
        "quote_date": autd[12],
        "src": "上海黄金交易所 Au(T+D) · 新浪财经",
        "price_src": "cn",
    }
    try:
        d["usdcny"] = round(float(sina_quote("fx_susdcny")[1]), 4)
    except Exception:
        d["usdcny"] = None

    try:
        gc = sina_quote("hf_GC")
        d["intl_usd"] = round(float(gc[0]), 2)
    except Exception:
        d["intl_usd"] = None

    u = ("https://stock.finance.sina.com.cn/futures/api/jsonp.php/var%20_G=/"
         "GlobalFuturesService.getGlobalFuturesDailyKLine?symbol=GC")
    t = http_get(u)
    m = re.search(r"\((\[.*\])\)", t, re.S)
    arr = json.loads(m.group(1))
    d["raw_hist"] = [{"d": x["date"], "usd": float(x["close"])}
                     for x in arr if x.get("close")][-800:]
    return d


def yahoo_chart(symbol, rng="2y", interval="1d"):
    u = ("https://query1.finance.yahoo.com/v8/finance/chart/%s?range=%s&interval=%s"
         % (symbol, rng, interval))
    body = http_get(u)
    j = json.loads(body)
    res = j["chart"]["result"][0]
    ts = res["timestamp"]
    closes = res["indicators"]["quote"][0]["close"]
    out = []
    for i, t in enumerate(ts):
        c = closes[i]
        if c is None:
            continue
        dt = datetime.datetime.utcfromtimestamp(t).strftime("%Y-%m-%d")
        out.append({"d": dt, "usd": float(c)})
    return out, res["meta"]


def from_yahoo():
    hist, meta = yahoo_chart("GC=F", "2y", "1d")
    if not hist:
        raise ValueError("yahoo GC empty")

    usdcny = None
    try:
        fx, _ = yahoo_chart("CNY=X", "5d", "1d")
        if fx:
            usdcny = float(fx[-1]["usd"])
    except Exception:
        pass
    if not usdcny:
        usdcny = 7.1

    # 优先用 meta 里的实时价，其次用最后收盘
    last_usd = float(meta.get("regularMarketPrice") or hist[-1]["usd"])

    # 判断 hist 最后一条是否为「今天盘中」：
    # 若是盘中，其收盘价 ≈ 实时价，则昨收取倒数第二根；
    # 若是上一交易日，则昨收取最后一根。
    # （meta.chartPreviousClose 是区间起点价，绝不能用）
    last_bar_is_today = False
    if len(hist) >= 2:
        diff_ratio = abs(hist[-1]["usd"] - last_usd) / max(last_usd, 1e-9)
        if diff_ratio < 0.005:  # 相差 <0.5% 视为同一根
            last_bar_is_today = True

    if last_bar_is_today and len(hist) >= 2:
        prev_usd = hist[-2]["usd"]
    else:
        prev_usd = hist[-1]["usd"] if len(hist) >= 1 else last_usd

    day_hi = meta.get("regularMarketDayHigh")
    day_lo = meta.get("regularMarketDayLow")

    price = last_usd / OZ * usdcny

    d = {
        "usdcny": round(usdcny, 4),
        "intl_usd": round(last_usd, 2),
        "src": "COMEX 黄金 · Yahoo Finance",
        "price_src": "intl",
        "quote_date": hist[-1]["d"],
        "quote_time": "--",
        "raw_hist": hist,
        "price": round(price, 2),
        "prev_close": round(prev_usd / OZ * usdcny, 2),
        "high_today": round(float(day_hi) / OZ * usdcny, 2) if day_hi else round(price, 2),
        "low_today": round(float(day_lo) / OZ * usdcny, 2) if day_lo else round(price, 2),
    }
    # 合理性校验：单日涨跌幅不应超过 8%（黄金极少有此幅度）
    pc = d["prev_close"]
    if pc and pc > 0:
        ch = abs(d["price"] - pc) / pc
        if ch > 0.08:
            # 说明昨收取得不对，退化为用实时价作昨收（涨跌幅显示 0）
            d["prev_close"] = d["price"]
            d["warn"] = "昨收价异常，已按实时价兜底"
    return d


def enrich(d):
    hist = d.get("raw_hist") or []
    price = d["price"]
    usdcny = d.get("usdcny")
    if not usdcny:
        raise ValueError("no usdcny")
    if not hist:
        raise ValueError("no history")

    conv = [{"d": x["d"], "p": round(x["usd"] / OZ * usdcny, 2)} for x in hist]

    last_conv = conv[-1]["p"]
    calib = price / last_conv if last_conv > 0 else 1.0
    calib = max(0.95, min(1.05, calib))
    for x in conv:
        x["p"] = round(x["p"] * calib, 2)
    d["calib"] = round(calib, 4)

    today = d["quote_date"]
    if conv[-1]["d"] == today:
        conv[-1]["p"] = round(price, 2)
    elif conv[-1]["d"] < today:
        conv.append({"d": today, "p": round(price, 2)})

    d["hist"] = conv
    prices = [x["p"] for x in conv]
    n = len(prices)

    def ma(k):
        return round(sum(prices[-k:]) / k, 2) if n >= k else None

    d["ma20"], d["ma60"] = ma(20), ma(60)
    d["ma120"], d["ma250"] = ma(120), ma(250)

    win = prices[-250:] if n >= 250 else prices
    lo, hi = min(win), max(win)
    d["pct250"] = round((price - lo) / (hi - lo) * 100, 1) if hi > lo else 50.0
    d["low250"], d["high250"] = round(lo, 2), round(hi, 2)

    def chg(k):
        if n <= k:
            return None
        b = prices[-k - 1]
        return round((price - b) / b * 100, 2)

    d["chg5"], d["chg20"], d["chg60"] = chg(5), chg(20), chg(60)

    d["week_high"] = round(max(x["p"] for x in conv[-5:]), 2)
    d["week_low"] = round(min(x["p"] for x in conv[-5:]), 2)
    d["month_high"] = round(max(x["p"] for x in conv[-22:]), 2)
    d["month_low"] = round(min(x["p"] for x in conv[-22:]), 2)

    d.pop("raw_hist", None)
    return d


def is_cn():
    try:
        http_get("https://www.baidu.com", timeout=3)
        return True
    except Exception:
        return False


def bj_now():
    """北京时间（GitHub Actions 运行为 UTC，需 +8）"""
    now = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=8)
    return now.replace(tzinfo=None)


def main():
    d = {"updated": bj_now().strftime("%Y-%m-%d %H:%M:%S")}
    errors = []

    force = os.environ.get("GOLD_SRC", "")
    if force == "yahoo":
        ordered = [("yahoo", from_yahoo), ("sina", from_sina)]
    elif force == "sina":
        ordered = [("sina", from_sina), ("yahoo", from_yahoo)]
    elif is_cn():
        ordered = [("sina", from_sina), ("yahoo", from_yahoo)]
    else:
        ordered = [("yahoo", from_yahoo), ("sina", from_sina)]

    got = None
    for name, fn in ordered:
        try:
            got = fn()
            d.update(got)
            print("数据源:", name)
            break
        except Exception as e:
            errors.append("%s: %s" % (name, e))
            print("源 %s 失败: %s" % (name, e))

    if not got:
        print("全部数据源失败: " + "; ".join(errors))
        raise SystemExit(1)

    d = enrich(d)

    if errors:
        d["errors"] = errors

    with open(OUT, "w", encoding="utf-8") as f:
        f.write("window.GOLD_DATA = " + json.dumps(d, ensure_ascii=False) + ";")

    print("OK  %s  金价 %.2f 元/克  分位 %.1f%%  20MA %s  60MA %s  源=%s"
          % (d["updated"], d["price"], d["pct250"], d["ma20"], d["ma60"], d["src"]))
    print("OUT:", OUT)


if __name__ == "__main__":
    main()
