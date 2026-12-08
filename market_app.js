/* 市场板块概览 · 纯行情展示，无投资建议 */
(function () {
  'use strict';

  function mFmtPct(v, signed) {
    if (v === null || v === undefined || isNaN(v)) return '--';
    var s = (v > 0 ? '+' : '') + v.toFixed(2) + '%';
    return s;
  }

  function mCls(v) {
    if (v === null || v === undefined || isNaN(v) || v === 0) return 'flat';
    return v > 0 ? 'up' : 'down';
  }

  function mEsc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  /* ---------- 指数卡片 ---------- */
  function mRenderIndexes() {
    var wrap = document.getElementById('mIdxRow');
    if (!wrap || !window.MARKET_DATA) return;
    var list = window.MARKET_DATA.indexes || [];
    if (!list.length) {
      wrap.innerHTML = '<div class="empty" style="grid-column:1/-1">暂无指数数据</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < list.length; i++) {
      var x = list[i];
      var c = mCls(x.chg_pct);
      html += '<div class="midx">'
        + '<div class="midx-name">' + mEsc(x.name) + '</div>'
        + '<div class="midx-price ' + c + '">' + (+x.price).toFixed(2) + '</div>'
        + '<div class="midx-chg ' + c + '">' + mFmtPct(x.chg_pct, true)
        + (x.chg ? ' <small>(' + (x.chg > 0 ? '+' : '') + (+x.chg).toFixed(2) + ')</small>' : '')
        + '</div>'
        + '</div>';
    }
    wrap.innerHTML = html;
  }

  /* ---------- 行业板块表格（按当日涨跌排序） ---------- */
  function mRenderIndustries() {
    var tbody = document.getElementById('mHyBody');
    var emptyEl = document.getElementById('mHyEmpty');
    if (!tbody || !window.MARKET_DATA) return;
    var list = (window.MARKET_DATA.industries || []).slice();
    list.sort(function (a, b) { return (b.chg_pct || 0) - (a.chg_pct || 0); });
    if (!list.length) {
      if (emptyEl) emptyEl.style.display = '';
      return;
    }
    if (emptyEl) emptyEl.style.display = 'none';
    var WATCH = ['银行', '证券', '保险', '医药', '白酒', '食品饮料', '电子', '半导体',
      '计算机', '通信', '电力设备', '新能源', '汽车', '军工', '房地产', '基建', '有色', '煤炭', '石油', '化工'];
    var html = '';
    for (var i = 0; i < list.length; i++) {
      var x = list[i];
      var c = mCls(x.chg_pct);
      var c5 = mCls(x.chg5), c20 = mCls(x.chg20);
      var watched = WATCH.some(function (k) { return x.name.indexOf(k) >= 0; });
      html += '<tr' + (watched ? ' class="mwatch"' : '') + '>'
        + '<td>' + mEsc(x.name) + (watched ? ' <span class="mtag">关注</span>' : '') + '</td>'
        + '<td class="n ' + c + '">' + mFmtPct(x.chg_pct, true) + '</td>'
        + '<td class="n ' + c5 + '">' + mFmtPct(x.chg5, true) + '</td>'
        + '<td class="n ' + c20 + '">' + mFmtPct(x.chg20, true) + '</td>'
        + '<td>' + mEsc(x.leader || '--')
        + (x.leader_pct !== null && x.leader_pct !== undefined && !isNaN(x.leader_pct)
          ? ' <span class="' + mCls(x.leader_pct) + '">' + mFmtPct(x.leader_pct, true) + '</span>' : '')
        + '</td>'
        + '</tr>';
    }
    tbody.innerHTML = html;
  }

  /* ---------- 概念热点（横向条形图风格，Top 20） ---------- */
  function mRenderConcepts() {
    var wrap = document.getElementById('mGnList');
    var emptyEl = document.getElementById('mGnEmpty');
    if (!wrap || !window.MARKET_DATA) return;
    var list = (window.MARKET_DATA.concepts || []).slice()
      .sort(function (a, b) { return (b.chg_pct || 0) - (a.chg_pct || 0); })
      .slice(0, 20);
    if (!list.length) {
      if (emptyEl) emptyEl.style.display = '';
      return;
    }
    if (emptyEl) emptyEl.style.display = 'none';
    var maxAbs = 0;
    for (var i = 0; i < list.length; i++) {
      var a = Math.abs(list[i].chg_pct || 0);
      if (a > maxAbs) maxAbs = a;
    }
    if (!maxAbs) maxAbs = 1;
    var html = '';
    for (var j = 0; j < list.length; j++) {
      var x = list[j];
      var pct = x.chg_pct || 0;
      var w = Math.round(Math.abs(pct) / maxAbs * 100);
      var c = mCls(pct);
      html += '<div class="mgn-row">'
        + '<span class="mgn-name">' + mEsc(x.name) + '</span>'
        + '<span class="mgn-barwrap"><span class="mgn-bar ' + (pct > 0 ? 'mgn-up' : pct < 0 ? 'mgn-down' : '') + '" style="width:' + w + '%"></span></span>'
        + '<span class="mgn-val ' + c + '">' + mFmtPct(pct, true) + '</span>'
        + '</div>';
    }
    wrap.innerHTML = html;
  }

  /* ---------- 三列迷你统计（沪深300 · 当日/5日/20日视角，纯展示） ---------- */
  function mRenderStat() {
    var el = document.getElementById('mStat');
    if (!el || !window.MARKET_DATA) return;
    var hs = (window.MARKET_DATA.indexes || []).filter(function (x) { return x.code === 'sh000300'; })[0];
    var hy = window.MARKET_DATA.industries || [];
    var upCnt = 0;
    for (var i = 0; i < hy.length; i++) if ((hy[i].chg_pct || 0) > 0) upCnt++;
    var html = '<div class="hs"><div class="k">沪深300 当日</div>'
      + '<div class="v ' + mCls(hs ? hs.chg_pct : null) + '">' + (hs ? mFmtPct(hs.chg_pct, true) : '--') + '</div></div>'
      + '<div class="hs"><div class="k">行业上涨家数</div>'
      + '<div class="v ' + (upCnt * 2 > hy.length ? 'up' : 'down') + '">' + upCnt + ' / ' + hy.length + '</div></div>'
      + '<div class="hs"><div class="k">数据时间</div>'
      + '<div class="v" style="font-size:13px">' + mEsc(window.MARKET_DATA.updated || '--') + '</div></div>';
    el.innerHTML = html;
  }

  function marketRefresh() {
    if (!window.MARKET_DATA) return;
    mRenderIndexes();
    mRenderIndustries();
    mRenderConcepts();
    mRenderStat();
    var t = document.getElementById('mUpd');
    if (t) t.textContent = window.MARKET_DATA.updated || '--';
  }

  window.marketRefresh = marketRefresh;
})();
