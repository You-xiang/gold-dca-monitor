/* =======================================================
   沪深300基金定投 · 策略引擎（110020）
   与黄金版同构：估值分位评分 + 周内择低 + 分批止盈
   基金特殊点：净值T+1更新、止盈档位更高(+30%/+50%)、底仓1/3
   ======================================================= */

var FD = window.FUND_DATA || null;
var FLS_KEY = "fund_dca_records_v1";

var FCFG = {
  weeklyMax: 1,
  amountMax: 1000,
  tiers: [
    { min: 70, amt: 1000, label: "加码买入" },
    { min: 50, amt: 700,  label: "正常定投" },
    { min: 35, amt: 500,  label: "小额试探" },
    { min: 0,  amt: 0,    label: "本周观望" }
  ],
  takeProfit: [
    { pnl: 0.50, pct: 1/3, name: "第二档止盈 +50%" },
    { pnl: 0.30, pct: 1/3, name: "第一档止盈 +30%" }
  ],
  highPct: 80,        // 估值分位高于此值：高估停投
  trailDrawdown: 0.10,// 从高点回撤触发（指数波动大，放宽到10%）
  trailReduce: 0.50,
  floorRatio: 1/3,    // 指数基金底仓保护：1/3 长期持有
  stopPnl: -0.20,     // 指数基金不止损是主流做法，仅极端浮亏提示
  stopReduce: 0.30
};

/* ---------- 工具 ---------- */
function fFmt(n, d) {
  if (n === null || n === undefined || isNaN(n)) return "--";
  return Number(n).toFixed(d === undefined ? 4 : d);
}
function fPctTxt(v) {
  if (v === null || v === undefined) return "--";
  return (v >= 0 ? "+" : "") + v.toFixed(2) + "%";
}
function fCls(v) { return v > 0 ? "up" : v < 0 ? "down" : "flat"; }
function fWeekKeyOf(d) {
  var t = new Date(d + "T00:00:00");
  var one = new Date(t.getFullYear(), 0, 1);
  var days = Math.floor((t - one) / 86400000);
  var wk = Math.ceil((days + one.getDay() + 1) / 7);
  return t.getFullYear() + "-W" + wk;
}
function fTodayStr() {
  if (FD && FD.date) return FD.date;
  var t = new Date();
  return t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0");
}

/* ---------- 头部 ---------- */
function fRenderHeader() {
  if (!FD) return;
  document.getElementById("fName").textContent = (FD.name || "沪深300基金") + "（" + (FD.code || "110020") + "）";
  var tip = document.getElementById("fundStaleTip");
  var dt = FD.date;
  if (dt) {
    // 基金净值 T+1，超过 3 个自然日未更新才提示
    var diff = (new Date(fTodayFallback()) - new Date(dt)) / 86400000;
    if (diff > 3) {
      tip.style.display = "block";
      tip.textContent = "净值数据停留在 " + dt + "（基金净值T+1更新，非交易日顺延），仅供参考。";
    }
  }
  document.getElementById("fSrcNote").textContent = FD.src || "单位净值";
}
function fTodayFallback() {
  var t = new Date();
  return t.getFullYear() + "-" + String(t.getMonth() + 1).padStart(2, "0") + "-" + String(t.getDate()).padStart(2, "0");
}

/* ---------- 买入评分（估值分位为核心） ---------- */
function fCalcBuy() {
  if (!FD) return null;
  var p = FD.price, reasons = [], score = 0;
  var pct = FD.pct250;

  // 1) 估值分位（权重 50，指数基金更重要）
  var s1 = 0;
  if (pct <= 15)      s1 = 50;
  else if (pct <= 25) s1 = 42;
  else if (pct <= 35) s1 = 33;
  else if (pct <= 50) s1 = 22;
  else if (pct <= 65) s1 = 13;
  else if (pct <= 80) s1 = 5;
  else                s1 = 0;
  score += s1;
  var pctDesc = pct <= 15 ? "深度低估，历史罕见低位，可加码" :
                pct <= 25 ? "低估区域，定投黄金期" :
                pct <= 35 ? "偏低区域，适合正常定投" :
                pct <= 50 ? "中位附近，小额参与" :
                pct <= 65 ? "中高位置，仅维持小额" :
                pct <= 80 ? "偏高区域，建议暂停定投" : "高估区域，停止买入等止盈";
  reasons.push({ t: "250日估值分位 " + fFmt(pct, 1) + "%，" + pctDesc, k: pct <= 35 ? "g" : pct >= 65 ? "w" : "" });

  // 2) 均线结构（权重 25）
  var s2 = 0, maDesc = "";
  if (FD.ma20 && FD.ma60 && FD.ma120) {
    if (p < FD.ma20 && p < FD.ma60 && p < FD.ma120) { s2 = 25; maDesc = "净值跌破20/60/120日线，超跌阶段正是 accumulate 时机"; }
    else if (p < FD.ma20 && p < FD.ma60)            { s2 = 18; maDesc = "跌破20日与60日均线，短期回调中"; }
    else if (p < FD.ma20)                           { s2 = 12; maDesc = "略低于20日线，小幅回调"; }
    else if (p > FD.ma20 && FD.ma20 < FD.ma60)      { s2 = 8;  maDesc = "站上20日线但均线仍向下，谨慎小额"; }
    else                                            { s2 = 3;  maDesc = "运行在均线上方，趋势偏强，定投性价比下降"; }
  }
  score += s2;
  reasons.push({ t: maDesc, k: s2 >= 18 ? "g" : s2 <= 4 ? "w" : "" });

  // 3) 短期跌幅（权重 15）——指数越跌越买
  var s3 = 0, c20 = FD.chg20, c60 = FD.chg60;
  if (c20 !== null && c20 !== undefined) {
    if (c20 <= -8) s3 = 15;
    else if (c20 <= -5) s3 = 12;
    else if (c20 <= -2) s3 = 8;
    else if (c20 <= 2)  s3 = 5;
    else if (c20 <= 6)  s3 = 2;
    else                s3 = 0;
    if (c60 !== null && c60 !== undefined && c60 <= -15) s3 = Math.min(15, s3 + 4);
    reasons.push({
      t: "近20日 " + fPctTxt(c20) + "，近60日 " + fPctTxt(c60) +
         (s3 >= 12 ? "，回调充分，逆势加仓区间" : s3 <= 2 ? "，短期走强不宜追" : "，波动正常"),
      k: s3 >= 10 ? "g" : s3 <= 2 ? "w" : ""
    });
  }
  score += s3;

  // 4) 周内择低（权重 10）
  var s4 = 0, wkPos = null;
  var wh = FD.week_high, wl = FD.week_low;
  if (wh && wl && wh > wl) {
    wkPos = (p - wl) / (wh - wl);
    if (wkPos <= 0.35)      { s4 = 10; reasons.push({ t: "当前处于本周净值下沿，是本周较优买点", k: "g" }); }
    else if (wkPos <= 0.6)  { s4 = 6;  reasons.push({ t: "处于本周中下位置，可以出手", k: "" }); }
    else if (wkPos <= 0.8)  { s4 = 2; }  // 理由在等待提示中体现
    else                    { s4 = 0; }
  }
  score += s4;

  // 5) 高估一票否决
  var veto = false;
  if (pct >= FCFG.highPct) { veto = true; score = Math.min(score, 20); }
  if (veto) reasons.unshift({ t: "估值分位已达 " + fFmt(pct, 0) + "%，高估区域：停止定投，只等止盈信号", k: "w" });

  score = Math.max(0, Math.min(100, Math.round(score)));

  var used = fWeekBoughtCount();
  var allowAmt = 0, label = "", triggerP = null;
  if (wh && wl && wh > wl) triggerP = wl + (wh - wl) * 0.6;

  if (used >= FCFG.weeklyMax) {
    label = "本周已完成";
    reasons.unshift({ t: "本周已定投 1 次，按纪律本周不再加仓", k: "w" });
  } else if (wkPos !== null && wkPos > 0.8 && !veto) {
    label = "等待回调";
    reasons.unshift({ t: "今天接近本周高点，等回调到本周中下位再买", k: "w" });
  } else {
    for (var i = 0; i < FCFG.tiers.length; i++) {
      var tr = FCFG.tiers[i];
      if (score >= tr.min && tr.amt > 0) { allowAmt = tr.amt; label = tr.label; break; }
      if (tr.amt === 0) { allowAmt = 0; label = "本周观望"; }
    }
    if (veto) { allowAmt = 0; label = "高估停投"; }
  }

  return { score: score, amt: allowAmt, label: label, reasons: reasons, used: used, triggerPrice: triggerP };
}

/* ---------- 渲染策略 ---------- */
function fRenderStrategy() {
  if (!FD) return;
  var r = fCalcBuy();
  if (!r) return;
  var vbox = document.getElementById("fVbox");
  var used = r.used;
  vbox.className = "vbox " + (r.amt > 0 ? "buy" : used >= FCFG.weeklyMax ? "hold" : "wait");
  document.getElementById("fVact").textContent = r.label;
  document.getElementById("fVact").style.color = r.amt > 0 ? "#f2555a" : used >= FCFG.weeklyMax ? "#8d9cb0" : "#f0a23c";
  document.getElementById("fVamt").textContent = r.amt > 0 ? "¥ " + r.amt : "—";
  document.getElementById("fVamt").style.color = r.amt > 0 ? "#5b9bd5" : "#5f7189";
  document.getElementById("fVnote").textContent = r.amt > 0
    ? "约可买 " + fFmt(r.amt / FD.price, 0) + " 份"
    : used >= FCFG.weeklyMax ? "下周再评估"
    : (r.triggerPrice ? "回落到 " + fFmt(r.triggerPrice) + " 再买" : "等更低净值");

  document.getElementById("fScoreVal").textContent = r.score;
  var fill = document.getElementById("fScoreFill");
  fill.style.width = r.score + "%";
  fill.style.background = r.score >= 70 ? "linear-gradient(90deg,#5b9bd5,#f2555a)" :
                          r.score >= 50 ? "linear-gradient(90deg,#3a7bd5,#5b9bd5)" :
                          r.score >= 35 ? "linear-gradient(90deg,#2a5a9e,#3a7bd5)" : "#3a4860";

  document.getElementById("fReasons").innerHTML = r.reasons.map(function (x) {
    return '<div class="reason"><span class="dot ' + (x.k || "") + '"></span><span>' + x.t + "</span></div>";
  }).join("");
  document.getElementById("fWeekTag").textContent = "本周已投 " + used + " / " + FCFG.weeklyMax + " 次";
}

/* ---------- 价格区 ---------- */
function fRenderPrice() {
  if (!FD) return;
  document.getElementById("fPrice").innerHTML = fFmt(FD.price) + '<small>净值</small>';
  var pc = FD.prev;
  var dv = pc ? FD.price - pc : 0;
  var dp = FD.chg_pct || 0;
  document.getElementById("fDelta").innerHTML =
    '<span class="' + fCls(dv) + '">' + (dv >= 0 ? "▲ " : "▼ ") +
    fFmt(Math.abs(dv)) + " (" + fPctTxt(dp) + ")</span>" +
    '<span style="color:#5f7189;margin-left:12px;font-size:12px">昨日净值 ' + fFmt(pc) + " · " + FD.date + "</span>";

  var pct = FD.pct250;
  var el = document.getElementById("fPct");
  el.textContent = fFmt(pct, 1) + "%";
  el.style.color = pct <= 30 ? "#2fbf71" : pct >= 70 ? "#f2555a" : "#e6ecf5";

  document.getElementById("fRange").textContent = fFmt(FD.week_low) + " ~ " + fFmt(FD.week_high);
  document.getElementById("fMa20").textContent = fFmt(FD.ma20);
  document.getElementById("fHl").textContent = fFmt(FD.high250) + " / " + fFmt(FD.low250);
}

/* ---------- 持仓 ---------- */
function fLoadRecords() {
  try { var s = localStorage.getItem(FLS_KEY); return s ? JSON.parse(s) : []; }
  catch (e) { return []; }
}
function fSaveRecords(arr) {
  try { localStorage.setItem(FLS_KEY, JSON.stringify(arr)); } catch (e) { alert("保存失败：" + e.message); }
}
function fWeekBoughtCount() {
  var wk = fWeekKeyOf(fTodayStr());
  return fLoadRecords().filter(function (r) { return fWeekKeyOf(r.date) === wk; }).length;
}

function fRenderHoldings() {
  var recs = fLoadRecords();
  var p = FD ? FD.price : 0;
  var totalAmt = 0, totalShares = 0, curVal = 0;
  recs.forEach(function (r) {
    totalAmt += r.amount;
    totalShares += r.shares;
    curVal += r.shares * p;
  });
  var pnl = curVal - totalAmt;
  var pnlPct = totalAmt > 0 ? pnl / totalAmt * 100 : 0;
  var avgCost = totalShares > 0 ? totalAmt / totalShares : 0;

  document.getElementById("fHstats").innerHTML = [
    ["累计投入", "¥ " + fFmt(totalAmt, 0)],
    ["持有份额", fFmt(totalShares, 0) + " 份"],
    ["平均成本", avgCost ? fFmt(avgCost) + " 元/份" : "--"],
    ["当前市值", "¥ " + fFmt(curVal, 0)],
    ["浮动盈亏", '<span class="' + fCls(pnl) + '">' + (pnl >= 0 ? "+" : "") + fFmt(pnl, 0) + " (" + fPctTxt(pnlPct) + ")</span>"]
  ].map(function (x) {
    return '<div class="hs"><div class="k">' + x[0] + '</div><div class="v" style="font-size:15px">' + x[1] + "</div></div>";
  }).join("");

  document.getElementById("fHoldTag").textContent = "共 " + recs.length + " 笔";
  var tb = document.querySelector("#fHoldTable tbody");
  var empty = document.getElementById("fHoldEmpty");
  if (!recs.length) {
    tb.innerHTML = "";
    empty.style.display = "block";
    document.getElementById("fHoldTable").style.display = "none";
  } else {
    empty.style.display = "none";
    document.getElementById("fHoldTable").style.display = "table";
    tb.innerHTML = recs.slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; }).map(function (r) {
      var v = r.shares * p;
      var pf = v - r.amount;
      var pr = r.amount > 0 ? pf / r.amount * 100 : 0;
      return "<tr>" +
        "<td>" + r.date + "</td>" +
        '<td class="n">' + fFmt(r.price) + "</td>" +
        '<td class="n">' + fFmt(r.amount, 0) + "</td>" +
        '<td class="n">' + fFmt(r.shares, 0) + "</td>" +
        '<td class="n" style="color:' + (pf >= 0 ? "#f2555a" : "#2fbf71") + '">' +
          (pf >= 0 ? "+" : "") + fFmt(pf, 0) + "<br><span style='font-size:10.5px;opacity:.8'>" + fPctTxt(pr) + "</span></td>" +
        '<td class="n"><button class="btn sm ghost" onclick="fDelRec(\'' + r.id + '\')">删除</button></td>' +
        "</tr>";
    }).join("");
  }
  return { totalAmt: totalAmt, totalShares: totalShares, curVal: curVal, pnl: pnl, pnlPct: pnlPct, avgCost: avgCost, recs: recs };
}

/* ---------- 止盈信号 ---------- */
function fCalcSell(h) {
  if (!FD) return { signals: [], summary: "" };
  var p = FD.price, pct = FD.pct250;
  var signals = [];
  var total = h.totalShares;
  var floor = total * FCFG.floorRatio;

  if (total <= 0) {
    return { signals: [], summary: "还没有持仓。估值分位 ≤35% 时开始定投，记录后系统自动跟踪止盈信号。" };
  }

  var title = "持有 " + fFmt(total, 0) + " 份，平均成本 " + fFmt(h.avgCost) + "，当前浮动 " + fPctTxt(h.pnlPct) + "。";

  // 持仓期内最高净值
  var peak = p;
  if (FD.hist && FD.hist.length) {
    var firstDate = h.recs.map(function (r) { return r.date; }).sort()[0];
    FD.hist.forEach(function (x) {
      if ((!firstDate || x.d >= firstDate) && x.p > peak) peak = x.p;
    });
  }
  var draw = peak > 0 ? (p - peak) / peak : 0;

  // 1) 分批止盈（+30% / +50% 各卖1/3）
  var hitTier = null;
  for (var i = 0; i < FCFG.takeProfit.length; i++) {
    var tp = FCFG.takeProfit[i];
    if (h.pnlPct >= tp.pnl * 100) { hitTier = tp; break; }
  }
  FCFG.takeProfit.forEach(function (tp) {
    var on = hitTier && tp.pnl === hitTier.pnl;
    var passed = h.pnlPct >= tp.pnl * 100;
    var qty = Math.max(0, (total - floor)) >= total * tp.pct ? total * tp.pct : Math.max(0, total - floor);
    var stTxt;
    if (on && qty > 0) stTxt = "卖 " + fFmt(qty, 0) + " 份<br>≈ ¥" + fFmt(qty * p, 0);
    else if (on) stTxt = "底仓保护，暂无可卖份额";
    else if (passed) stTxt = "已过此档";
    else {
      var gap = tp.pnl * 100 - h.pnlPct;
      stTxt = gap < 0.3 ? "即将触发（差 " + fFmt(gap, 1) + "%）" : "还差 " + fFmt(gap, 1) + "% 触发";
    }
    signals.push({
      on: on && qty > 0, icon: on ? "卖" : "·",
      name: tp.name,
      desc: "整体收益达到 +" + (tp.pnl * 100) + "% 时，卖出 1/3（约 " + fFmt(qty, 0) + " 份 ≈ ¥" + fFmt(qty * p, 0) + "）",
      qty: stTxt, w: on ? qty : 0, prio: on ? (10 + tp.pnl * 100) : 0
    });
  });

  // 2) 移动止盈：高位回撤≥10% 且浮盈>8%
  var trailOn = draw <= -FCFG.trailDrawdown && h.pnlPct > 8 && pct >= 50;
  var tq = Math.max(0, Math.min(total * FCFG.trailReduce, total - floor));
  signals.push({
    on: trailOn && tq > 0, icon: trailOn ? "减" : "·",
    name: "移动止盈",
    desc: "持仓期内最高净值 " + fFmt(peak) + "，回撤 ≥10% 且仍有浮盈时，减仓 50% 锁定利润",
    qty: trailOn && tq > 0 ? "减 " + fFmt(tq, 0) + " 份<br>≈ ¥" + fFmt(tq * p, 0)
         : (draw <= -FCFG.trailDrawdown ? "未触发（浮盈不足或非中高位）" : "未触发（回撤 " + fPctTxt(draw * 100) + "）"),
    w: trailOn ? tq : 0, prio: trailOn ? 30 : 0
  });

  // 3) 高估减仓
  var highOn = pct >= FCFG.highPct && h.pnlPct >= 15;
  var hq = Math.max(0, Math.min(total * 0.2, total - floor));
  signals.push({
    on: highOn && hq > 0, icon: highOn ? "减" : "·",
    name: "高估提示",
    desc: "估值分位 ≥80% 且浮盈 ≥15% 时，可主动减仓 20% 落袋（高估减仓优于机械定投）",
    qty: highOn && hq > 0 ? "减 " + fFmt(hq, 0) + " 份<br>≈ ¥" + fFmt(hq * p, 0) : "未触发（分位 " + fFmt(pct, 1) + "%）",
    w: highOn ? hq : 0, prio: highOn ? 25 : 0
  });

  // 4) 提示（指数基金不设止损）
  signals.push({
    on: false, icon: "·",
    name: "不止损原则",
    desc: "指数基金低估买入不设止损，浮亏越大估值越低、越要坚持定投摊薄成本（当前浮亏 " + fPctTxt(h.pnlPct) + "）",
    qty: h.pnlPct < 0 ? "继续定投摊低成本" : "浮盈中",
    w: 0, prio: 0
  });

  var active = signals.filter(function (s) { return s.on && s.w > 0; })
                      .sort(function (a, b) { return b.prio - a.prio; });
  var suggest = active.length ? active[0].w : 0;
  var maxSell = total - floor;
  if (suggest > maxSell) suggest = maxSell;

  var summary = title;
  if (suggest > 0) {
    summary += " 当前触发【" + active[0].name + "】，建议卖出约 <b style='color:#f2555a'>" +
      fFmt(suggest, 0) + " 份 ≈ ¥" + fFmt(suggest * p, 0) + "</b>；长期底仓保留不低于 " + fFmt(floor, 0) + " 份（1/3）。";
    if (active.length > 1) summary += " 另有信号同时满足，择一执行即可。";
  } else {
    summary += " 当前无止盈信号，继续按周定投。指数基金纪律：低估买入、不止损、+30%起分批止盈。";
  }
  return { signals: signals, summary: summary };
}

function fRenderSell(h) {
  var r = fCalcSell(h);
  document.getElementById("fSellSummary").innerHTML = r.summary;
  document.getElementById("fSellList").innerHTML = r.signals.map(function (s) {
    return '<div class="sellrow">' +
      '<div class="sicon ' + (s.on ? "si-on" : "si-off") + '">' + s.icon + "</div>" +
      "<div style='flex:1'><div class='sname'>" + s.name + "</div><div class='sdesc'>" + s.desc + "</div></div>" +
      '<div class="sqty">' + (s.on ? "<b>" + s.qty + "</b>" : s.qty) + "</div>" +
      "</div>";
  }).join("");
}

/* ---------- 操作 ---------- */
function fAddBuy() {
  if (!FD) { alert("数据未加载"); return; }
  var price = parseFloat(document.getElementById("fInPrice").value);
  var amt = parseFloat(document.getElementById("fInAmt").value);
  if (!price || price <= 0) { alert("请填写买入净值（元/份）"); return; }
  if (!amt || amt <= 0) { alert("请填写买入金额"); return; }
  if (amt > FCFG.amountMax) {
    if (!confirm("单次定投上限是 " + FCFG.amountMax + " 元，你填的是 " + amt + " 元。仍要记录吗？")) return;
  }
  var used = fWeekBoughtCount();
  if (used >= FCFG.weeklyMax) {
    if (!confirm("本周已经定投 " + used + " 次（纪律：每周最多 1 次）。仍要记录吗？")) return;
  }
  var recs = fLoadRecords();
  recs.push({
    id: "f" + Date.now() + Math.floor(Math.random() * 1000),
    date: fTodayStr(),
    price: price,
    amount: amt,
    shares: amt / price,
    ts: Date.now()
  });
  fSaveRecords(recs);
  document.getElementById("fInPrice").value = "";
  document.getElementById("fInAmt").value = "";
  fundRefresh();
}
function fQuickBuy() {
  if (!FD) return;
  var r = fCalcBuy();
  document.getElementById("fInPrice").value = FD.price.toFixed(4);
  document.getElementById("fInAmt").value = r && r.amt > 0 ? r.amt : 500;
}
function fDelRec(id) {
  if (!confirm("删除这条买入记录？")) return;
  fSaveRecords(fLoadRecords().filter(function (r) { return r.id !== id; }));
  fundRefresh();
}
function fClearAll() {
  if (!fLoadRecords().length) { alert("没有记录"); return; }
  if (!confirm("将清空全部基金买入记录，此操作不可恢复。确定吗？")) return;
  fSaveRecords([]);
  fundRefresh();
}
function fExportData() {
  var recs = fLoadRecords();
  if (!recs.length) { alert("没有可导出的记录"); return; }
  var lines = ["日期,买入净值,金额,份额"];
  recs.forEach(function (r) {
    lines.push([r.date, r.price, r.amount, r.shares.toFixed(2)].join(","));
  });
  var blob = new Blob(["\ufeff" + lines.join("\n")], { type: "text/csv;charset=utf-8" });
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "基金定投记录_" + fTodayStr() + ".csv";
  a.click();
}

/* ---------- 图表 ---------- */
function fundDrawChart() {
  var cv = document.getElementById("fChart");
  if (!cv || !FD || !FD.hist) return;
  var dpr = window.devicePixelRatio || 1;
  var rect = cv.getBoundingClientRect();
  if (rect.width === 0) return; // 面板隐藏时不画
  cv.width = rect.width * dpr;
  cv.height = rect.height * dpr;
  var ctx = cv.getContext("2d");
  ctx.scale(dpr, dpr);
  var W = rect.width, H = rect.height;
  var padL = W < 560 ? 42 : 52, padR = 14, padT = 12, padB = 24;
  var cw = W - padL - padR, chh = H - padT - padB;

  // 近 250 个净值日
  var hist = FD.hist.slice(-250);
  var prices = hist.map(function (x) { return x.p; });
  var all = FD.hist;
  var startIdx = all.length - hist.length;
  var ma20arr = [], ma60arr = [];
  function avg(a, s, e) {
    var t = 0, c = 0;
    for (var k = s; k <= e; k++) { t += a[k].p; c++; }
    return t / c;
  }
  for (var i = 0; i < hist.length; i++) {
    var gi = startIdx + i;
    ma20arr.push(gi >= 19 ? avg(all, gi - 19, gi) : null);
    ma60arr.push(gi >= 59 ? avg(all, gi - 59, gi) : null);
  }

  var series = prices.concat(ma20arr.filter(function (x) { return x !== null; }));
  var min = Math.min.apply(null, series), max = Math.max.apply(null, series);
  var pad = (max - min) * 0.12; min -= pad; max += pad;

  function X(i) { return padL + (i / (hist.length - 1)) * cw; }
  function Y(v) { return padT + (1 - (v - min) / (max - min)) * chh; }

  ctx.clearRect(0, 0, W, H);

  ctx.strokeStyle = "#1e2836"; ctx.lineWidth = 1;
  ctx.font = "10px 'Microsoft YaHei'"; ctx.fillStyle = "#5f7189";
  ctx.textAlign = "right"; ctx.textBaseline = "middle";
  for (var g = 0; g <= 4; g++) {
    var yv = min + (max - min) * (g / 4);
    var yy = Y(yv);
    ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(padL + cw, yy); ctx.stroke();
    ctx.fillText(yv.toFixed(2), padL - 8, yy);
  }

  ctx.textAlign = "center"; ctx.textBaseline = "top";
  var nLab = W < 560 ? 2 : 4;
  for (var l = 0; l <= nLab; l++) {
    var ii = Math.round(l / nLab * (hist.length - 1));
    var dd = hist[ii].d.slice(2);
    var xx = X(ii);
    xx = Math.max(padL + 16, Math.min(padL + cw - 22, xx));
    ctx.fillText(dd, xx, padT + chh + 8);
  }

  // 低估区带（250日低 30% 以内）
  if (FD.low250 && FD.high250 && FD.pct250 <= 50) {
    var q1 = FD.low250 + (FD.high250 - FD.low250) * 0.3;
    if (q1 > min && FD.low250 < max) {
      ctx.fillStyle = "rgba(47,191,113,.07)";
      var y1 = Y(Math.min(q1, max)), y2 = Y(Math.max(FD.low250, min));
      ctx.fillRect(padL, y1, cw, y2 - y1);
    }
  }

  // 面积（蓝色系，与金价区分）
  var grad = ctx.createLinearGradient(0, padT, 0, padT + chh);
  grad.addColorStop(0, "rgba(91,155,213,.22)");
  grad.addColorStop(1, "rgba(91,155,213,0)");
  ctx.beginPath();
  ctx.moveTo(X(0), padT + chh);
  for (var a = 0; a < hist.length; a++) ctx.lineTo(X(a), Y(prices[a]));
  ctx.lineTo(X(hist.length - 1), padT + chh);
  ctx.closePath(); ctx.fillStyle = grad; ctx.fill();

  ctx.beginPath();
  for (var b = 0; b < hist.length; b++) {
    if (b === 0) ctx.moveTo(X(b), Y(prices[b])); else ctx.lineTo(X(b), Y(prices[b]));
  }
  ctx.strokeStyle = "#5b9bd5"; ctx.lineWidth = 2; ctx.lineJoin = "round"; ctx.stroke();

  function drawMA(arr, color) {
    ctx.beginPath(); var st = false;
    for (var k = 0; k < arr.length; k++) {
      if (arr[k] === null) continue;
      if (!st) { ctx.moveTo(X(k), Y(arr[k])); st = true; }
      else ctx.lineTo(X(k), Y(arr[k]));
    }
    ctx.strokeStyle = color; ctx.lineWidth = 1.4; ctx.stroke();
  }
  drawMA(ma20arr, "#e8b74a");
  drawMA(ma60arr, "#a06cd5");

  var lx = X(hist.length - 1), ly = Y(prices[prices.length - 1]);
  ctx.beginPath(); ctx.arc(lx, ly, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = "#5b9bd5"; ctx.fill();
  ctx.beginPath(); ctx.arc(lx, ly, 9, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(91,155,213,.18)"; ctx.fill();

  ctx.font = "bold 11px 'Microsoft YaHei'";
  ctx.fillStyle = "#5b9bd5"; ctx.textAlign = "right"; ctx.textBaseline = "bottom";
  ctx.fillText(prices[prices.length - 1].toFixed(4), lx - 8, ly - 6);
}

/* ---------- 刷新 ---------- */
function fundRefresh() {
  if (window.FUND_DATA) FD = window.FUND_DATA;
  if (!FD) return;
  fRenderHeader();
  fRenderPrice();
  fRenderStrategy();
  var h = fRenderHoldings();
  fRenderSell(h);
  fundDrawChart();
}

window.addEventListener("resize", function () { clearTimeout(window._frz); window._frz = setTimeout(fundDrawChart, 120); });
document.addEventListener("DOMContentLoaded", function () {
  if (!FD) {
    var tries = 0;
    var timer = setInterval(function () {
      if (window.FUND_DATA) {
        clearInterval(timer);
        FD = window.FUND_DATA;
        fundRefresh();
        return;
      }
      if (++tries > 150) {
        clearInterval(timer);
        var el = document.getElementById("panelFund");
        if (el) el.insertAdjacentHTML("afterbegin",
          '<div class="tip">基金数据未加载成功，请刷新页面重试。</div>');
      }
    }, 100);
    return;
  }
  fundRefresh();
});
