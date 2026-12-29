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
  var smaBase = "https://" + "https://twelvedata.com" + tdKey;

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
    var smaBase = "https://twelvedata.com" + tdKey;
    try {
      var r200 = await fetch(smaBase + "&symbol=SPY&time_period=200");
      var d200 = await r200.json();
      if (d200 && d200.values && d200.values[0]) marketData.spySma200 = parseFloat(d200.values[0].sma);

      var trackSyms = tickers.filter(function(t) { return t !== "SGOV" && t !== "VMFXX"; });
      var batch = encodeURIComponent(trackSyms.join(","));
      var r20 = await fetch(smaBase + "&symbol=" + batch + "&time_period=20");
      var d20 = await r20.json();
      var r50 = await fetch(smaBase + "&symbol=" + batch + "&time_period=50");
      var d50 = await r50.json();

      trackSyms.forEach(function(ts) {
        var s20 = (d20 && d20.values && d20.values[0] && trackSyms.length === 1) ? parseFloat(d20.values[0].sma) : ((d20 && d20[ts] && d20[ts].values) ? parseFloat(d20[ts].values[0].sma) : null);
        var s50 = (d50 && d50.values && d50.values[0] && trackSyms.length === 1) ? parseFloat(d50.values[0].sma) : ((d50 && d50[ts] && d50[ts].values) ? parseFloat(d50[ts].values[0].sma) : null);
        trackingStats[ts] = { price: quotes[ts] || 0, sma20: s20, sma50: s50 };
      });

      if (marketData.spySma200) {
        localStorage.setItem(todayKey, JSON.stringify({ spy200: marketData.spySma200, stats: trackingStats }));
      }
    } catch (e) {}
  }

  Object.keys(trackingStats).forEach(function(k) { if (quotes[k]) trackingStats[k].price = quotes[k]; });
  marketData.spyPrice = quotes.SPY || 0;
  portfolio.forEach(function(row) { if (quotes[row.ticker.toUpperCase()]) row.price = quotes[row.ticker.toUpperCase()]; });

  evaluateGates();
  renderTrackingPanel();
  renderAccounts();
  setStatus("Updated quotes + 20D/50D/200D SMAs at " + new Date().toLocaleTimeString());
}

function connectGoogleSheets() {
  var clientId = localStorage.getItem("gs_client");
  if (!clientId) return setStatus("Enter Google OAuth Client ID first.");
  if (googleAccessToken) return loadHoldingsFromSheet();

  var scope = "https://" + "https://googleapis.com";
  var authBase = "https://" + "https://google.com";
  window.location.href = authBase +
    "?client_id=" + encodeURIComponent(clientId) +
    "&redirect_uri=" + encodeURIComponent(getRedirectUri()) +
    "&response_type=token" +
    "&scope=" + encodeURIComponent(scope) +
    "&include_granted_scopes=true" +
    "&prompt=consent";
}

function checkOAuthReturn() {
  if (window.location.hash && window.location.hash.indexOf("access_token=") !== -1) {
    var params = new URLSearchParams(window.location.hash.substring(1));
    var token = params.get("access_token");
    if (token) {
      googleAccessToken = token;
      sessionStorage.setItem("gs_token", token);
      history.replaceState(null, "", getRedirectUri());
      setStatus("Google Authorized! Loading Holdings...");
      loadHoldingsFromSheet();
      return true;
    }
  }
  return false;
}

async function loadHoldingsFromSheet() {
  var sheetId = extractCleanSheetId(localStorage.getItem("gs_id"));
  if (!googleAccessToken || !sheetId) return setStatus("Missing Sheet ID or Token.");
  var headers = { Authorization: "Bearer " + googleAccessToken };
  var baseUrl = "https://" + "https://googleapis.com" + sheetId;

  try {
    var res = await fetch(baseUrl + "/values/Holdings!A2:G50", { headers: headers });
    var data = await res.json();
    if (data.error) {
      if (data.error.code === 401) {
        googleAccessToken = null;
        sessionStorage.removeItem("gs_token");
        return setStatus("Session expired. Tap Sync again.");
      }
      return setStatus("Sheets Error: " + data.error.message);
    }
    if (data.values && data.values.length > 0) {
      portfolio = data.values.map(function(r) {
        var acct = r[0] || "HAMTC";
        var sym = (r[2] || "SGOV").toUpperCase();
        return {
          account: acct,
          ruleset: enforceRulesetMapping(acct),
          ticker: sym,
          shares: parseFloat(r[3]) || 0,
          avgCost: parseFloat(r[4]) || 0,
          cash: parseFloat(r[5]) || 0,
          price: sym === "VMFXX" ? 1.00 : 0,
          targetWt: 0.25
        };
      });
      applyDynamicWeights();
      renderAccounts();
      setStatus("Synced " + portfolio.length + " rows from Holdings.");
    } else {
      setStatus("Connected, but Holdings tab is empty.");
    }
  } catch (e) {
    setStatus("Sync failed: " + e.message);
  }
}

async function saveEverythingToSheet() {
  var sheetId = extractCleanSheetId(localStorage.getItem("gs_id"));
  if (!googleAccessToken || !sheetId) return setStatus("Tap Sync first to authorize Google Sheets.");

  var headers = { Authorization: "Bearer " + googleAccessToken, "Content-Type": "application/json" };
  var baseUrl = "https://" + "https://googleapis.com" + sheetId;
  var today = new Date().toISOString().split("T")[0];
  var now = new Date().toISOString();

  try {
    var hRows = [["Account", "Ruleset", "Ticker", "Shares", "Avg_Cost", "Cash_Balance", "Last_Updated"]];
    portfolio.forEach(function(p) {
      hRows.push([p.account, enforceRulesetMapping(p.account), p.ticker, p.shares, p.avgCost || 0, p.cash || 0, today]);
    });
    await fetch(baseUrl + "/values/Holdings!A1:G50:clear", { method: "POST", headers: headers });
    await fetch(baseUrl + "/values/Holdings!A1:G" + hRows.length + "?valueInputOption=USER_ENTERED", {
      method: "PUT", headers: headers, body: JSON.stringify({ values: hRows })
    });

    var accounts = [];
    portfolio.forEach(function(p) { if (accounts.indexOf(p.account) === -1) accounts.push(p.account); });
    var aRows = accounts.map(function(acct) {
      var items = portfolio.filter(function(p) { return p.account === acct; });
      var nav = items.reduce(function(s, r) { return s + (r.shares * (r.price || 0)) + (r.cash || 0); }, 0);
      return [now, acct, enforceRulesetMapping(acct), marketData.apexState, "SPY:" + marketData.spyPrice + "|200D:" + marketData.spySma200, "Auto", nav.toFixed(2), nav.toFixed(2), "0.00%", "", "", "v7.0", "Mobile Sync"];
    });
    await fetch(baseUrl + "/values/AuditLog!A:M:append?valueInputOption=USER_ENTERED", {
      method: "POST", headers: headers, body: JSON.stringify({ values: aRows })
    });

    setStatus("Saved Holdings & AuditLog at " + new Date().toLocaleTimeString());
  } catch (e) {
    setStatus("Save error: " + e.message);
  }
}

document.addEventListener("DOMContentLoaded", function() {
  document.getElementById("cfg-finnhub").value = localStorage.getItem("fh_key") || "";
  document.getElementById("cfg-twelve").value = localStorage.getItem("td_key") || "";
  document.getElementById("cfg-sheetid").value = localStorage.getItem("gs_id") || "";
  document.getElementById("cfg-clientid").value = localStorage.getItem("gs_client") || "";
  document.getElementById("eval-date").textContent = new Date().toISOString().split("T")[0];

  document.getElementById("btn-save-cfg").addEventListener("click", saveConfig);
  document.getElementById("btn-copy-uri").addEventListener("click", function() {
    navigator.clipboard.writeText(getRedirectUri());
    setStatus("Copied Redirect URI: " + getRedirectUri());
  });
  document.getElementById("btn-quotes").addEventListener("click", refreshAll);
  document.getElementById("btn-edit").addEventListener("click", function() {
    editMode = !editMode;
    this.textContent = editMode ? "✓ Done" : "✎ Edit";
    renderAccounts();
  });
  document.getElementById("btn-eval").addEventListener("click", runRulesetEvaluation);
  document.getElementById("btn-sync").addEventListener("click", connectGoogleSheets);
  document.getElementById("btn-save-all").addEventListener("click", saveEverythingToSheet);

  applyDynamicWeights();
  renderAccounts();
  if (!checkOAuthReturn()) {
    setStatus("Ready (4-File Modular v7).");
  }
});
