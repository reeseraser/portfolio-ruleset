var portfolio = [
  { account: "HAMTC", ruleset: "V2.1-Breakout", ticker: "RYZ", shares: 0, avgCost: 0, cash: 92484.77, price: 0, targetWt: 0.116 },
  { account: "HAMTC", ruleset: "V2.1-Breakout", ticker: "GNRC", shares: 0, avgCost: 0, cash: 0, price: 0, targetWt: 0.111 },
  { account: "HAMTC", ruleset: "V2.1-Breakout", ticker: "CRWD", shares: 0, avgCost: 0, cash: 0, price: 0, targetWt: 0.110 },
  { account: "HAMTC", ruleset: "V2.1-Breakout", ticker: "MU", shares: 0, avgCost: 0, cash: 0, price: 0, targetWt: 0.087 },
  { account: "HAMTC", ruleset: "V2.1-Breakout", ticker: "TTMI", shares: 0, avgCost: 0, cash: 0, price: 0, targetWt: 0.076 },
  { account: "HAMTC", ruleset: "V2.1-Breakout", ticker: "SGOV", shares: 900, avgCost: 0, cash: 0, price: 0, targetWt: 0.500 },
  { account: "Roth_IRA", ruleset: "APEX-Lite-v2.3", ticker: "VMFXX", shares: 0, avgCost: 1, cash: 29641.83, price: 1.00, targetWt: 0.350 },
  { account: "OE", ruleset: "APEX-Lite-v2.3", ticker: "SGOV", shares: 0, avgCost: 0, cash: 50000.00, price: 0, targetWt: 0.350 }
];

var editMode = false;
var googleAccessToken = sessionStorage.getItem("gs_token") || null;

function setStatus(msg) {
  document.getElementById("status-bar").textContent = msg;
}

function getRedirectUri() {
  return window.location.origin + window.location.pathname;
}

function extractCleanSheetId(raw) {
  if (!raw) return "";
  var s = raw.trim();
  var m = s.match(/\/d\/([a-zA-Z0-9-_]+)/);
  return (m && m[1]) ? m[1] : s.replace(/[^a-zA-Z0-9-_]/g, "");
}

function saveConfig() {
  var cleanId = extractCleanSheetId(document.getElementById("cfg-sheetid").value);
  document.getElementById("cfg-sheetid").value = cleanId;
  localStorage.setItem("fh_key", document.getElementById("cfg-finnhub").value.trim());
  localStorage.setItem("td_key", document.getElementById("cfg-twelve").value.trim());
  localStorage.setItem("gs_id", cleanId);
  localStorage.setItem("gs_client", document.getElementById("cfg-clientid").value.trim());
  setStatus("Keys saved at " + new Date().toLocaleTimeString());
}

function renderTrackingPanel() {
  var list = document.getElementById("ticker-tracking-list");
  list.textContent = "";
  Object.keys(trackingStats).forEach(function(sym) {
    var st = trackingStats[sym];
    var row = document.createElement("div");
    row.className = "gate-row";
    var left = document.createElement("span");
    left.textContent = sym + " | 20D: $" + (st.sma20 ? st.sma20.toFixed(2) : "--") + " | 50D: $" + (st.sma50 ? st.sma50.toFixed(2) : "--");
    var right = document.createElement("span");
    var ok20 = st.price && st.sma20 && st.price >= st.sma20;
    var ok50 = st.price && st.sma50 && st.price >= st.sma50;
    right.className = (ok20 && ok50) ? "badge-ok" : "badge-trip";
    right.textContent = (ok20 && ok50) ? "ABOVE 20/50D" : (ok20 ? "ABOVE 20D" : "BELOW SMA");
    row.appendChild(left);
    row.appendChild(right);
    list.appendChild(row);
  });
}

function renderAccounts() {
  var container = document.getElementById("accounts-container");
  container.textContent = "";
  var accounts = [];
  portfolio.forEach(function(p) { if (accounts.indexOf(p.account) === -1) accounts.push(p.account); });

  accounts.forEach(function(acct) {
    var rows = portfolio.filter(function(p) { return p.account === acct; });
    var nav = rows.reduce(function(s, r) { return s + (r.shares * (r.price || 0)) + (r.cash || 0); }, 0);

    var card = document.createElement("div");
    card.className = "acct-card";

    var hdr = document.createElement("div");
    hdr.className = "acct-header";
    var title = document.createElement("span");
    title.className = "acct-title";
    title.textContent = acct + " (" + enforceRulesetMapping(acct) + ")";
    var navEl = document.createElement("span");
    navEl.className = "acct-nav";
    navEl.textContent = "$" + nav.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    hdr.appendChild(title);
    hdr.appendChild(navEl);
    card.appendChild(hdr);

    var sub = document.createElement("div");
    sub.className = "acct-sub";
    var cashLbl = document.createElement("span");
    if (editMode) {
      cashLbl.textContent = "Cash: $";
      var cInp = document.createElement("input");
      cInp.type = "number";
      cInp.step = "0.01";
      cInp.className = "edit-cash";
      cInp.value = rows[0].cash || 0;
      cInp.addEventListener("change", function() {
        rows[0].cash = parseFloat(cInp.value) || 0;
        renderAccounts();
      });
      cashLbl.appendChild(cInp);
    } else {
      cashLbl.textContent = "Cash / Sweep: $" + (rows[0].cash || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    sub.appendChild(cashLbl);

    if (editMode) {
      var addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.style.padding = "4px 8px";
      addBtn.textContent = "+ Ticker";
      addBtn.addEventListener("click", function() {
        portfolio.push({ account: acct, ruleset: enforceRulesetMapping(acct), ticker: "NEW", shares: 0, avgCost: 0, cash: 0, price: 0, targetWt: 0 });
        renderAccounts();
      });
      sub.appendChild(addBtn);
    }
    card.appendChild(sub);

    var tbl = document.createElement("table");
    var tbody = document.createElement("tbody");

    rows.forEach(function(r) {
      var tr = document.createElement("tr");
      var px = r.price || 0;
      var tgtShs = px > 0 ? Math.round((nav * (r.targetWt || 0)) / px) : r.shares;
      var delta = px > 0 ? (tgtShs - r.shares) : 0;

      var tdSym = document.createElement("td");
      if (editMode) {
        var sInp = document.createElement("input");
        sInp.type = "text";
        sInp.className = "edit-sym";
        sInp.value = r.ticker;
        sInp.addEventListener("change", function() { r.ticker = sInp.value.trim().toUpperCase(); });
        tdSym.appendChild(sInp);
      } else {
        tdSym.className = "ticker";
        tdSym.textContent = r.ticker;
      }
      tr.appendChild(tdSym);

      var tdShs = document.createElement("td");
      tdShs.className = "num";
      if (editMode) {
        var nInp = document.createElement("input");
        nInp.type = "number";
        nInp.className = "edit-num";
        nInp.value = r.shares;
        nInp.addEventListener("change", function() { r.shares = parseFloat(nInp.value) || 0; renderAccounts(); });
        tdShs.appendChild(nInp);
      } else {
        tdShs.textContent = r.shares;
      }
      tr.appendChild(tdShs);

      var tdDelta = document.createElement("td");
      tdDelta.className = "num";
      var spD = document.createElement("span");
      spD.className = delta > 0 ? "delta-pos" : (delta < 0 ? "delta-neg" : "delta-zero");
      spD.textContent = delta > 0 ? "+" + delta : String(delta);
      tdDelta.appendChild(spD);
      tr.appendChild(tdDelta);

      var tdPx = document.createElement("td");
      tdPx.className = "num";
      tdPx.textContent = px > 0 ? "$" + px.toFixed(2) : "--";
      tr.appendChild(tdPx);

      var tdEnd = document.createElement("td");
      tdEnd.className = "num";
      if (editMode) {
        var delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.style.padding = "4px 8px";
        delBtn.style.color = "#f85149";
        delBtn.textContent = "✕";
        delBtn.addEventListener("click", function() {
          var idx = portfolio.indexOf(r);
          if (idx !== -1) portfolio.splice(idx, 1);
          renderAccounts();
        });
        tdEnd.appendChild(delBtn);
      } else if (px > 0 && r.ticker !== "VMFXX") {
        var spL = document.createElement("span");
        spL.className = "limit-green";
        spL.textContent = (px * 1.0025).toFixed(2);
        var spC = document.createElement("span");
        spC.className = "ceil-red";
        spC.textContent = " / " + (px * 1.0150).toFixed(2);
        tdEnd.appendChild(spL);
        tdEnd.appendChild(spC);
      } else {
        tdEnd.textContent = "--";
      }
      tr.appendChild(tdEnd);
      tbody.appendChild(tr);
    });

    tbl.appendChild(tbody);
    card.appendChild(tbl);
    container.appendChild(card);
  });
}

async function refreshAll() {
  var fhKey = localStorage.getItem("fh_key");
  var tdKey = localStorage.getItem("td_key");
  if (!fhKey && !tdKey) return setStatus("Enter Finnhub or Twelve Data key first.");
  setStatus("Fetching live quotes & cached/batched SMAs...");

  var tickers = ["SPY", "QQQ", "SGOV", "GLD", "DBMF"];
  portfolio.forEach(function(p) {
    var sym = (p.ticker || "").toUpperCase();
    if (sym && sym !== "NEW" && sym !== "VMFXX" && sym !== "CASH" && tickers.indexOf(sym) === -1) tickers.push(sym);
  });

  var quotes = { VMFXX: 1.00 };
  var fhUrl = "https://" + "finnhub.io/api/v1/quote?symbol=";
  var tdUrl = "https://" + "https://twelvedata.com";

  for (var i = 0; i < tickers.length; i++) {
    var sym = tickers[i], px = null;
    if (fhKey) {
      try {
        var r = await fetch(fhUrl + encodeURIComponent(sym) + "&token=" + fhKey);
        var d = await r.json();
        if (d && d.c > 0) px = d.c;
      } catch (e) {}
    }
    if (!px && tdKey) {
      try {
        var r2 = await fetch(tdUrl + encodeURIComponent(sym) + "&apikey=" + tdKey);
        var d2 = await r2.json();
        if (d2 && d2.close) px = parseFloat(d2.close);
      } catch (e) {}
    }
    if (px) quotes[sym] = px;
  }

  var todayKey = "sma_cache_" + new Date().toISOString().split("T")[0];
  var cached = null;
  try { cached = JSON.parse(localStorage.getItem(todayKey)); } catch (e) {}

  if (cached && cached.spy200) {
    marketData.spySma200 = cached.spy200;
    trackingStats = cached.stats || {};
  } else if (tdKey) {
    var smaBase = "https://" + "https://twelvedata.com" + tdKey;
    try {
      var r200 = await fetch(smaBase + "&symbol=SPY&time_period=200");
      var d200 = await r200.json();
