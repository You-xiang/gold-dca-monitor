/* =======================================================
   黄金定投监测台 · 策略引擎
   买入：周内择低 + 价格分位评分（每周≤1次，单次≤1000元）
   卖出：分批止盈 + 高估减仓 + 移动止盈 + 风控止损 + 底仓保护
   ======================================================= */

var D = window.GOLD_DATA || null;
var LS_KEY = "gold_dca_records_v1";

var CFG = {
  weeklyMax: 1,
  amountMax: 1000,
  // 买入评分区间 -> 金额
  tiers: [
    { min: 70, amt: 1000, label: "加码买入" },
    { min: 50, amt: 700,  label: "正常定投" },
    { min: 35, amt: 500,  label: "小额试探" },
    { min: 0,  amt: 0,    label: "本周观望" }
  ],
  // 卖出：分批止盈档位
  takeProfit: [
    { pnl: 0.35, pct: 1/3, name: "第三档止盈 +35%" },
    { pnl: 0.25, pct: 1/3, name: "第二档止盈 +25%" },
    { pnl: 0.15, pct: 1/3, name: "第一档止盈 +15%" }
  ],
  highPct: 85,        // 分位高于此值视为高估
  highReduce: 0.20,   // 高估减仓比例
  trailDrawdown: 0.08,// 从高点回撤触发
  trailReduce: 0.50,  // 移动止盈减仓比例
  stopPnl: -0.15,     // 风控止损线
  stopReduce: 0.30,   // 止损减仓比例
  floorRatio: 0.50    // 底仓保护：永不低于 50%
};

/* ---------- 工具 ---------- */
function fmt(n, d) {
  if (n === null || n === undefined || isNaN(n)) return "--";
  return Number(n).toFixed(d === undefined ? 2 : d);
}
function pctTxt(v) {
  if (v === null || v === undefined) return "--";
  return (v >= 0 ? "+" : "") + v.toFixed(2) + "%";
}
function clsOf(v) { return v > 0 ? "up" : v < 0 ? "down" : "flat"; }
function weekKey(d) {
  var t = new Date(d);
  var y = t.getFullYear();
  var one = new Date(y, 0, 1);
  var days = Math.floor((t - one) / 86400000);
  var wk = Math.ceil((days + one.getDay() + 1) / 7);
  return y + "-W" + wk;
}
function todayStr() {
  if (D && D.quote_date) return D.quote_date;
  var t = new Date();
  return t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0");
}
function weekKeyOf(d) {
  var t = new Date(d + "T00:00:00");
  var one = new Date(t.getFullYear(), 0, 1);
  var days = Math.floor((t - one) / 86400000);
  var wk = Math.ceil((days + one.getDay() + 1) / 7);
  return t.getFullYear() + "-W" + wk;
}

/* ---------- 顶部信息 ---------- */
function renderHeader() {
  if (!D) return;
  document.getElementById("updTime").textContent = D.updated || "--";
  if (D.errors && D.errors.length) {
    document.getElementById("srcNote").innerHTML =
      '<span style="color:#f0a23c">部分数据异常：' + D.errors.join("；") + "</span>";
  }
  // 数据过期提醒（超过 1 天）
  var tip = document.getElementById("staleTip");
  var qd = D.quote_date;
  if (qd) {
    var diff = (new Date(todayStr()) - new Date(qd)) / 86400000;
    if (diff > 1) {
      tip.style.display = "block";
      tip.textContent = "数据可能不是最新的（行情日期 " + qd + "），请先运行一次「更新数据」再参考。";
    }
  }
}

/* ---------- 买入评分 ---------- */
function calcBuy() {
  var p = D.price, reasons = [], score = 0;
  var pct = D.pct250;

  // 1) 价格分位（权重 45）
  var s1 = 0;
  if (pct <= 20)      s1 = 45;
  else if (pct <= 35) s1 = 37;
  else if (pct <= 50) s1 = 28;
  else if (pct <= 65) s1 = 18;
  else if (pct <= 80) s1 = 9;
  else                s1 = 2;
  score += s1;
  var pctDesc = pct <= 20 ? "处于近一年低位，性价比高" :
                pct <= 35 ? "偏低区域，适合正常加仓" :
                pct <= 50 ? "中位附近，可小额参与" :
                pct <= 65 ? "偏上方，谨慎追高" : "高位区域，不建议加仓";
  reasons.push({ t: "250日价格分位 " + fmt(pct, 1) + "%，" + pctDesc, k: pct <= 50 ? "g" : "w" });

  // 2) 均线结构（权重 30）
  var s2 = 0, maDesc = "";
  if (D.ma20 && D.ma60 && D.ma120) {
    if (p < D.ma20 && p < D.ma60 && p < D.ma120) { s2 = 30; maDesc = "价格在20/60/120日均线之下，超跌特征明显"; }
    else if (p < D.ma20 && p < D.ma60)          { s2 = 22; maDesc = "跌破20日与60日均线，短期回调中"; }
    else if (p < D.ma20)                        { s2 = 14; maDesc = "略低于20日线，小幅回调"; }
    else if (p > D.ma20 && D.ma20 < D.ma60)     { s2 = 10; maDesc = "站上20日线但均线仍向下，谨慎"; }
    else                                        { s2 = 4;  maDesc = "运行在均线上方，趋势偏强不宜追"; }
  }
  score += s2;
  reasons.push({ t: maDesc, k: s2 >= 22 ? "g" : "w" });

  // 3) 短期跌幅（权重 15）——越跌越买
  var s3 = 0, c20 = D.chg20, c60 = D.chg60;
  if (c20 !== null && c20 <= -8) s3 = 15;
  else if (c20 !== null && c20 <= -5) s3 = 12;
  else if (c20 !== null && c20 <= -2) s3 = 8;
  else if (c20 !== null && c20 <= 2)  s3 = 5;
  else if (c20 !== null && c20 <= 6)  s3 = 2;
  else                                s3 = 0;
  // 长期跌幅补充
  if (c60 !== null && c60 <= -15) s3 = Math.min(15, s3 + 4);
  score += s3;
  if (c20 !== null) {
    reasons.push({
      t: "近20日 " + pctTxt(c20) + "，近60日 " + pctTxt(c60) +
         (s3 >= 12 ? "，回调充分" : s3 <= 2 ? "，涨势中不宜追" : "，波动正常"),
      k: s3 >= 10 ? "g" : s3 <= 2 ? "w" : ""
    });
  }

  // 4) 周内择低（权重 10）
  var s4 = 0, wkDesc = "", wkPos = null;
  var wh = D.week_high, wl = D.week_low;
  if (wh && wl && wh > wl) {
    wkPos = (p - wl) / (wh - wl); // 0=本周最低 1=本周最高
    if (wkPos <= 0.25)      { s4 = 10; wkDesc = "处在本周价格下沿，是本周较低买点"; }
    else if (wkPos <= 0.5)  { s4 = 7;  wkDesc = "处于本周中下位置，可以出手"; }
    else if (wkPos <= 0.78) { s4 = 3;  wkDesc = "本周偏高位，可等到周中下位再买"; }
    else                    { s4 = 0;  wkDesc = ""; }  // 高位理由由下方「等待回调」统一说明，避免重复
  }
  score += s4;
  if (wkDesc) reasons.push({ t: wkDesc, k: s4 >= 7 ? "g" : "w" });

  // 5) 分位极高直接一票否决
  var veto = false;
  if (pct >= 90) { veto = true; score = Math.min(score, 20); }
  if (veto) reasons.push({ t: "价格处于近一年 90% 以上分位，触发高位禁买", k: "w" });

  score = Math.max(0, Math.min(100, Math.round(score)));

  // 周内已买过？
  var used = weekBoughtCount();
  var allowAmt = 0, label = "", actionable = true, waitReason = "", triggerPrice = null;
  // 本周中下位置对应的价格（周低的 25%~50% 分界）
  if (wh && wl && wh > wl) triggerPrice = wl + (wh - wl) * 0.5;

  if (used >= CFG.weeklyMax) {
    label = "本周已完成";
    allowAmt = 0;
    actionable = false;
    waitReason = "本周已买入 1 次，按纪律本周不再加仓，下周再评估";
    reasons.unshift({ t: waitReason, k: "w" });
  } else if (wkPos !== null && wkPos > 0.78 && !veto) {
    label = "等待回调";
    allowAmt = 0;
    actionable = true;
    waitReason = "今天接近本周最高价，先不出手；本周还有交易日，等价格回落到本周中下位再买";
    reasons.unshift({ t: waitReason, k: "w" });
  } else {
    for (var i = 0; i < CFG.tiers.length; i++) {
      var tr = CFG.tiers[i];
      if (score >= tr.min && tr.amt > 0) { allowAmt = tr.amt; label = tr.label; break; }
      if (tr.amt === 0) { allowAmt = 0; label = "本周观望"; }
    }
    if (veto) { allowAmt = 0; label = "高位不买"; }
  }

  return { score: score, amt: allowAmt, label: label, reasons: reasons, veto: veto,
           actionable: actionable, used: used, triggerPrice: triggerPrice,
           waiting: allowAmt === 0 && used < CFG.weeklyMax };
}

/* ---------- 渲染今日策略 ---------- */
function renderStrategy() {
  var r = calcBuy();
  var vbox = document.getElementById("vbox");
  var vact = document.getElementById("vact");
  var vamt = document.getElementById("vamt");
  var vnote = document.getElementById("vnote");

  vbox.className = "vbox " + (r.amt > 0 ? "buy" : r.used >= CFG.weeklyMax ? "hold" : "wait");
  vact.textContent = r.label;
  vact.style.color = r.amt > 0 ? "#f2555a" : r.used >= CFG.weeklyMax ? "#8d9cb0" : "#f0a23c";
  vamt.textContent = r.amt > 0 ? "¥ " + r.amt : "—";
  vamt.style.color = r.amt > 0 ? "#e8b74a" : "#5f7189";
  vnote.textContent = r.amt > 0
    ? "约可买 " + fmt(r.amt / D.price, 2) + " 克"
    : r.used >= CFG.weeklyMax ? "下周再评估"
    : (r.triggerPrice ? "跌破 " + fmt(r.triggerPrice) + " 再出手" : "等周内更低价格");

  // 评分条
  document.getElementById("scoreVal").textContent = r.score;
  var fill = document.getElementById("scoreFill");
  fill.style.width = r.score + "%";
  fill.style.background = r.score >= 70 ? "linear-gradient(90deg,#e8b74a,#f2555a)" :
                          r.score >= 50 ? "linear-gradient(90deg,#c8962f,#e8b74a)" :
                          r.score >= 35 ? "linear-gradient(90deg,#8a6f28,#c8962f)" : "#3a4860";

  // 理由
  document.getElementById("reasons").innerHTML = r.reasons.map(function (x) {
    return '<div class="reason"><span class="dot ' + (x.k || "") + '"></span><span>' + x.t + "</span></div>";
  }).join("");

  // 本周标签
  document.getElementById("weekTag").textContent =
    "本周已买 " + r.used + " / " + CFG.weeklyMax + " 次";
}

/* ---------- 顶部价格区 ---------- */
function renderPrice() {
  if (!D) return;
  document.getElementById("price").innerHTML = fmt(D.price) + '<small>元/克</small>';
  var pc = D.prev_close;
  var dv = pc ? D.price - pc : 0;
  var dp = pc ? dv / pc * 100 : 0;
  document.getElementById("delta").innerHTML =
    '<span class="' + clsOf(dv) + '">' + (dv >= 0 ? "▲ " : "▼ ") +
    fmt(Math.abs(dv)) + " (" + pctTxt(dp) + ")</span>" +
    '<span style="color:#5f7189;margin-left:12px;font-size:12px">昨收 ' + fmt(pc) + "</span>";

  var pct = D.pct250;
  var pctEl = document.getElementById("pct");
  pctEl.textContent = fmt(pct, 1) + "%";
  pctEl.style.color = pct <= 30 ? "#2fbf71" : pct >= 75 ? "#f2555a" : "#e6ecf5";

  document.getElementById("range").textContent = fmt(D.low_today) + " ~ " + fmt(D.high_today);
  document.getElementById("ma20").textContent = fmt(D.ma20);
  document.getElementById("hl").textContent = fmt(D.high250) + " / " + fmt(D.low250);
}

/* ---------- 持仓存储 ---------- */
function loadRecords() {
  try {
    var s = localStorage.getItem(LS_KEY);
    return s ? JSON.parse(s) : [];
  } catch (e) { return []; }
}
function saveRecords(arr) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(arr)); } catch (e) { alert("保存失败：" + e.message); }
}
function weekBoughtCount() {
  var wk = weekKeyOf(todayStr());
  return loadRecords().filter(function (r) { return weekKeyOf(r.date) === wk; }).length;
}

/* ---------- 持仓渲染 ---------- */
function renderHoldings() {
  var recs = loadRecords();
  var p = D ? D.price : 0;
  var totalAmt = 0, totalGram = 0, curVal = 0;

  recs.forEach(function (r) {
    totalAmt += r.amount;
    totalGram += r.gram;
    curVal += r.gram * p;
  });

  var pnl = curVal - totalAmt;
  var pnlPct = totalAmt > 0 ? pnl / totalAmt * 100 : 0;
  var avgCost = totalGram > 0 ? totalAmt / totalGram : 0;

  // 最高成本价（用于止盈参考）
  var maxCost = 0;
  recs.forEach(function (r) { if (r.price > maxCost) maxCost = r.price; });

  document.getElementById("hstats").innerHTML = [
    ["累计投入", "¥ " + fmt(totalAmt, 0)],
    ["持有克数", fmt(totalGram, 2) + " g"],
    ["平均成本", avgCost ? fmt(avgCost) + " 元/克" : "--"],
    ["当前市值", "¥ " + fmt(curVal, 0)],
    ["浮动盈亏", '<span class="' + clsOf(pnl) + '">' + (pnl >= 0 ? "+" : "") + fmt(pnl, 0) + " (" + pctTxt(pnlPct) + ")</span>"]
  ].map(function (x) {
    return '<div class="hs"><div class="k">' + x[0] + '</div><div class="v" style="font-size:15px">' + x[1] + "</div></div>";
  }).join("");

  document.getElementById("holdTag").textContent = "共 " + recs.length + " 笔";

  var tb = document.querySelector("#holdTable tbody");
  var empty = document.getElementById("holdEmpty");
  if (!recs.length) {
    tb.innerHTML = "";
    empty.style.display = "block";
    document.getElementById("holdTable").style.display = "none";
  } else {
    empty.style.display = "none";
    document.getElementById("holdTable").style.display = "table";
    tb.innerHTML = recs.slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; }).map(function (r, i) {
      var v = r.gram * p;
      var pf = v - r.amount;
      var pr = r.amount > 0 ? pf / r.amount * 100 : 0;
      return "<tr>" +
        "<td>" + r.date + "</td>" +
        '<td class="n">' + fmt(r.price) + "</td>" +
        '<td class="n">' + fmt(r.amount, 0) + "</td>" +
        '<td class="n">' + fmt(r.gram, 2) + "</td>" +
        '<td class="n" style="color:' + (pf >= 0 ? "#f2555a" : "#2fbf71") + '">' +
          (pf >= 0 ? "+" : "") + fmt(pf, 0) + "<br><span style='font-size:10.5px;opacity:.8'>" + pctTxt(pr) + "</span></td>" +
        '<td class="n"><button class="btn sm ghost" onclick="delRec(\'' + r.id + '\')">删除</button></td>' +
        "</tr>";
    }).join("");
  }
  return { totalAmt: totalAmt, totalGram: totalGram, curVal: curVal, pnl: pnl, pnlPct: pnlPct, avgCost: avgCost, maxCost: maxCost, recs: recs };
}

/* ---------- 卖出信号 ---------- */
function calcSell(h) {
  var p = D.price, pct = D.pct250;
  var signals = [];
  var totalGram = h.totalGram;

  if (totalGram <= 0) {
    return { signals: signals, summary: "还没有持仓。先按建议买入并记录，系统才会给出止盈/减仓信号。", suggestGram: 0, priority: null };
  }

  var title = "持有 " + fmt(totalGram, 2) + " 克，平均成本 " + fmt(h.avgCost) + " 元/克，当前浮动 " + pctTxt(h.pnlPct) + "。";

  // 持仓期内最高价（用于移动止盈）
  var peak = p;
  if (D.hist && D.hist.length) {
    var firstDate = h.recs.map(function (r) { return r.date; }).sort()[0];
    D.hist.forEach(function (x) {
      if ((!firstDate || x.d >= firstDate) && x.p > peak) peak = x.p;
    });
  }
  var draw = peak > 0 ? (p - peak) / peak : 0;

  // --- 1) 分批止盈：只取"当前已达成的最高一档" ---
  // 说明：达到 +15% 先卖 1/3，涨到 +25% 再卖 1/3，涨到 +35% 再卖 1/3
  var hitTier = null;
  for (var i = 0; i < CFG.takeProfit.length; i++) {
    var tp = CFG.takeProfit[i];
    if (h.pnlPct >= tp.pnl * 100) { hitTier = tp; break; } // takeProfit 已按高->低排序
  }
  CFG.takeProfit.forEach(function (tp) {
    var on = hitTier && tp.pnl === hitTier.pnl;
    var passed = h.pnlPct >= tp.pnl * 100;
    var qty = totalGram * tp.pct;
    var stTxt;
    if (on) stTxt = "卖 " + fmt(qty, 2) + " 克<br>≈ ¥" + fmt(qty * p, 0);
    else if (passed) stTxt = "已过此档";
    else {
      var gap = tp.pnl * 100 - h.pnlPct;
      stTxt = gap < 0.3 ? "即将触发（差 " + fmt(gap, 1) + "%）" : "还差 " + fmt(gap, 1) + "% 触发";
    }
    signals.push({
      on: on,
      icon: on ? "卖" : "·",
      name: tp.name,
      desc: "整体收益达到 +" + (tp.pnl * 100) + "% 时，卖出当时持仓的 1/3（约 " + fmt(qty, 2) + " 克 ≈ ¥" + fmt(qty * p, 0) + "）",
      qty: stTxt,
      w: on ? qty : 0,
      prio: on ? (10 + tp.pnl * 100) : 0
    });
  });

  // --- 2) 移动止盈：仅在高位回撤时启用，避免低位误触发 ---
  var trailOn = draw <= -CFG.trailDrawdown && h.pnlPct > 5 && pct >= 60;
  var tq = totalGram * CFG.trailReduce;
  signals.push({
    on: trailOn, icon: trailOn ? "减" : "·",
    name: "移动止盈",
    desc: "持仓期内最高 " + fmt(peak) + " 元/克，从高点回撤 ≥8% 且仍在高位、浮盈 >5% 时，减仓 50% 锁定利润",
    qty: trailOn ? "减 " + fmt(tq, 2) + " 克<br>≈ ¥" + fmt(tq * p, 0)
                 : (draw <= -CFG.trailDrawdown && pct < 60 ? "未触发（当前非高位）" : "未触发（回撤 " + pctTxt(draw * 100) + "）"),
    w: trailOn ? tq : 0,
    prio: trailOn ? 30 : 0
  });

  // --- 3) 高估减仓 ---
  var highOn = pct >= CFG.highPct && h.pnlPct >= 10;
  var hq = totalGram * CFG.highReduce;
  signals.push({
    on: highOn, icon: highOn ? "减" : "·",
    name: "高估减仓",
    desc: "价格分位 ≥ " + CFG.highPct + "% 且仍浮盈 ≥10% 时，减仓 20%（约 " + fmt(hq, 2) + " 克）",
    qty: highOn ? "减 " + fmt(hq, 2) + " 克<br>≈ ¥" + fmt(hq * p, 0) : "未触发（分位 " + fmt(pct, 1) + "%）",
    w: highOn ? hq : 0,
    prio: highOn ? 25 : 0
  });

  // --- 4) 风控止损 ---
  var stopOn = h.pnlPct <= CFG.stopPnl * 100 && D.ma120 && p < D.ma120;
  var sq = totalGram * CFG.stopReduce;
  var stopTxt;
  if (stopOn) stopTxt = "减 " + fmt(sq, 2) + " 克<br>≈ ¥" + fmt(sq * p, 0);
  else if (h.pnlPct > CFG.stopPnl * 100) stopTxt = "浮盈中，无需止损";
  else stopTxt = "浮亏中，未跌破120日线暂不卖";
  signals.push({
    on: stopOn, icon: stopOn ? "险" : "·",
    name: "风控止损",
    desc: "浮亏超过 15% 且跌破 120 日线时，减仓 30% 防止深套（保留底仓）",
    qty: stopTxt,
    w: stopOn ? sq : 0,
    prio: stopOn ? 40 : 0
  });

  // --- 汇总：取优先级最高的单一信号，不重复累加 ---
  var active = signals.filter(function (s) { return s.on && s.w > 0; })
                      .sort(function (a, b) { return b.prio - a.prio; });
  var suggestGram = active.length ? active[0].w : 0;
  var floorGram = totalGram * CFG.floorRatio;
  var maxSell = totalGram - floorGram;
  if (suggestGram > maxSell) suggestGram = maxSell;

  var summary = title;
  if (suggestGram > 0) {
    summary += " 当前触发【" + active[0].name + "】，建议卖出约 <b style='color:#f2555a'>" +
      fmt(suggestGram, 2) + " 克 ≈ ¥" + fmt(suggestGram * p, 0) + "</b>；留底仓不低于 " +
      fmt(floorGram, 2) + " 克。";
    if (active.length > 1) {
      summary += " 另有 " + (active.length - 1) + " 项信号同时满足，择一执行即可，不必叠加卖出。";
    }
  } else {
    summary += " 当前无卖出信号，继续持有，按每周节奏慢慢加。";
  }

  return { signals: signals, summary: summary, suggestGram: suggestGram, priority: active.length ? active[0].name : null };
}

function renderSell(h) {
  var r = calcSell(h);
  document.getElementById("sellSummary").innerHTML = r.summary;
  document.getElementById("sellList").innerHTML = r.signals.map(function (s) {
    return '<div class="sellrow">' +
      '<div class="sicon ' + (s.on ? "si-on" : "si-off") + '">' + s.icon + "</div>" +
      "<div style='flex:1'><div class='sname'>" + s.name + "</div><div class='sdesc'>" + s.desc + "</div></div>" +
      '<div class="sqty">' + (s.on ? "<b>" + s.qty + "</b>" : s.qty) + "</div>" +
      "</div>";
  }).join("");
}

/* ---------- 记录操作 ---------- */
function addBuy() {
  if (!D) { alert("数据未加载"); return; }
  var price = parseFloat(document.getElementById("inPrice").value);
  var amt = parseFloat(document.getElementById("inAmt").value);
  if (!price || price <= 0) { alert("请填写买入金价（元/克）"); return; }
  if (!amt || amt <= 0) { alert("请填写买入金额"); return; }
  if (amt > CFG.amountMax) {
    if (!confirm("单次买入上限是 " + CFG.amountMax + " 元，你填的是 " + amt + " 元。仍要记录吗？")) return;
  }
  var wk = weekKeyOf(todayStr());
  var used = loadRecords().filter(function (r) { return weekKeyOf(r.date) === wk; }).length;
  if (used >= CFG.weeklyMax) {
    if (!confirm("本周已经买过 " + used + " 次（纪律：每周最多 1 次）。仍要记录吗？")) return;
  }
  var recs = loadRecords();
  recs.push({
    id: "r" + Date.now() + Math.floor(Math.random() * 1000),
    date: todayStr(),
    price: price,
    amount: amt,
    gram: amt / price,
    ts: Date.now()
  });
  saveRecords(recs);
  document.getElementById("inPrice").value = "";
  document.getElementById("inAmt").value = "";
  refresh();
}

function quickBuy() {
  var r = calcBuy();
  if (!D) return;
  document.getElementById("inPrice").value = D.price.toFixed(2);
  document.getElementById("inAmt").value = r.amt > 0 ? r.amt : 500;
}

function delRec(id) {
  if (!confirm("删除这条买入记录？")) return;
  saveRecords(loadRecords().filter(function (r) { return r.id !== id; }));
  refresh();
}

function clearAll() {
  if (!loadRecords().length) { alert("没有记录"); return; }
  if (!confirm("将清空全部买入记录，此操作不可恢复。确定吗？")) return;
  saveRecords([]);
  refresh();
}

function exportData() {
  var recs = loadRecords();
  if (!recs.length) { alert("没有可导出的记录"); return; }
  var lines = ["日期,买入价,金额,克数"];
  recs.forEach(function (r) {
    lines.push([r.date, r.price, r.amount, r.gram.toFixed(4)].join(","));
  });
  var blob = new Blob(["\ufeff" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "黄金定投记录_" + todayStr() + ".csv";
  a.click();
}

/* ---------- 折线图（原生 Canvas） ---------- */
function drawChart() {
  var cv = document.getElementById("chart");
  if (!cv || !D || !D.hist) return;
  var dpr = window.devicePixelRatio || 1;
  var rect = cv.getBoundingClientRect();
  cv.width = rect.width * dpr;
  cv.height = rect.height * dpr;
  var ctx = cv.getContext("2d");
  ctx.scale(dpr, dpr);
  var W = rect.width, H = rect.height;
  var padL = W < 560 ? 42 : 52, padR = 14, padT = 12, padB = 24;
  var cw = W - padL - padR, chh = H - padT - padB;

  var hist = D.hist.slice(-250);
  var prices = hist.map(function (x) { return x.p; });
  var ma20arr = [], ma60arr = [];
  var all = D.hist;
  var startIdx = all.length - hist.length;
  for (var i = 0; i < hist.length; i++) {
    var gi = startIdx + i;
    ma20arr.push(gi >= 19 ? avg(all, gi - 19, gi) : null);
    ma60arr.push(gi >= 59 ? avg(all, gi - 59, gi) : null);
  }
  function avg(a, s, e) {
    var t = 0, c = 0;
    for (var k = s; k <= e; k++) { t += a[k].p; c++; }
    return t / c;
  }

  var series = prices.concat(ma20arr.filter(function (x) { return x !== null; }));
  var min = Math.min.apply(null, series), max = Math.max.apply(null, series);
  var pad = (max - min) * 0.12; min -= pad; max += pad;

  function X(i) { return padL + (i / (hist.length - 1)) * cw; }
  function Y(v) { return padT + (1 - (v - min) / (max - min)) * chh; }

  ctx.clearRect(0, 0, W, H);

  // 网格 + Y轴
  ctx.strokeStyle = "#1e2836"; ctx.lineWidth = 1;
  ctx.font = "10px 'Microsoft YaHei'"; ctx.fillStyle = "#5f7189";
  ctx.textAlign = "right"; ctx.textBaseline = "middle";
  for (var g = 0; g <= 4; g++) {
    var yv = min + (max - min) * (g / 4);
    var yy = Y(yv);
    ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(padL + cw, yy); ctx.stroke();
    ctx.fillText(yv.toFixed(0), padL - 8, yy);
  }

  // X轴日期（窄屏减少标签数）
  ctx.textAlign = "center"; ctx.textBaseline = "top";
  var nLab = W < 560 ? 2 : 4;
  for (var l = 0; l <= nLab; l++) {
    var ii = Math.round(l / nLab * (hist.length - 1));
    var dd = hist[ii].d.slice(2);
    var xx = X(ii);
    xx = Math.max(padL + 16, Math.min(padL + cw - 22, xx)); // 防止首尾标签被裁切
    ctx.fillText(dd, xx, padT + chh + 8);
  }

  // 250日分位区（低区绿色带）
  if (D.low250 && D.high250 && D.pct250 <= 50) {
    var q1 = D.low250 + (D.high250 - D.low250) * 0.3;
    if (q1 > min && D.low250 < max) {
      ctx.fillStyle = "rgba(47,191,113,.06)";
      var y1 = Y(Math.min(q1, max)), y2 = Y(Math.max(D.low250, min));
      ctx.fillRect(padL, y1, cw, y2 - y1);
    }
  }

  // 面积填充
  var grad = ctx.createLinearGradient(0, padT, 0, padT + chh);
  grad.addColorStop(0, "rgba(232,183,74,.22)");
  grad.addColorStop(1, "rgba(232,183,74,0)");
  ctx.beginPath();
  ctx.moveTo(X(0), padT + chh);
  for (var a = 0; a < hist.length; a++) ctx.lineTo(X(a), Y(prices[a]));
  ctx.lineTo(X(hist.length - 1), padT + chh);
  ctx.closePath(); ctx.fillStyle = grad; ctx.fill();

  // 金价线
  ctx.beginPath();
  for (var b = 0; b < hist.length; b++) {
    if (b === 0) ctx.moveTo(X(b), Y(prices[b])); else ctx.lineTo(X(b), Y(prices[b]));
  }
  ctx.strokeStyle = "#e8b74a"; ctx.lineWidth = 2; ctx.lineJoin = "round"; ctx.stroke();

  // 均线
  function drawMA(arr, color) {
    ctx.beginPath(); var st = false;
    for (var k = 0; k < arr.length; k++) {
      if (arr[k] === null) continue;
      if (!st) { ctx.moveTo(X(k), Y(arr[k])); st = true; }
      else ctx.lineTo(X(k), Y(arr[k]));
    }
    ctx.strokeStyle = color; ctx.lineWidth = 1.4; ctx.stroke();
  }
  drawMA(ma20arr, "#5b9bd5");
  drawMA(ma60arr, "#a06cd5");

  // 末端点
  var lx = X(hist.length - 1), ly = Y(prices[prices.length - 1]);
  ctx.beginPath(); ctx.arc(lx, ly, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = "#e8b74a"; ctx.fill();
  ctx.beginPath(); ctx.arc(lx, ly, 9, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(232,183,74,.18)"; ctx.fill();

  // 末端价格标签
  ctx.font = "bold 11px 'Microsoft YaHei'";
  ctx.fillStyle = "#e8b74a"; ctx.textAlign = "right"; ctx.textBaseline = "bottom";
  ctx.fillText(prices[prices.length - 1].toFixed(2), lx - 8, ly - 6);
}

/* ---------- 刷新 ---------- */
function refresh() {
  if (window.GOLD_DATA) D = window.GOLD_DATA;  // 支持数据文件后加载
  renderHeader();
  renderPrice();
  renderStrategy();
  var h = renderHoldings();
  renderSell(h);
  drawChart();
}

window.addEventListener("resize", function () { clearTimeout(window._rz); window._rz = setTimeout(drawChart, 120); });
document.addEventListener("DOMContentLoaded", function () {
  if (!D) {
    // 数据文件可能是动态加载的（防缓存），最多等 3 秒
    var tries = 0;
    var timer = setInterval(function () {
      if (window.GOLD_DATA) {
        clearInterval(timer);
        D = window.GOLD_DATA;
        refresh();
        return;
      }
      if (++tries > 150) {
        clearInterval(timer);
        document.body.insertAdjacentHTML("afterbegin",
          '<div class="tip">未找到数据文件 gold_data.js，请稍后刷新页面重试。</div>');
      }
    }, 100);
    return;
  }
  refresh();
});
