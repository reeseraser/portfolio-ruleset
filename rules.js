var marketData = { spyPrice: 0, spySma200: 0, apexState: "STATE_2_CAUTION" };
var trackingStats = {};

var V21_WEIGHTS = {
  RYZ: 0.232,
  GNRC: 0.222,
  CRWD: 0.219,
  MU: 0.173,
  TTMI: 0.153
};

function enforceRulesetMapping(account) {
  var acct = (account || "").toUpperCase();
  if (acct === "HAMTC") return "V2.1-Breakout";
  return "APEX-Lite-v2.3";
}

function getExposureMultiplier() {
  if (marketData.apexState === "STATE_1_BULL") return 1.0;
  if (marketData.apexState === "STATE_3_BEAR") return 0.0;
  return 0.5;
}

function applyDynamicWeights() {
  var mult = getExposureMultiplier();
  portfolio.forEach(function(row) {
    row.ruleset = enforceRulesetMapping(row.account);
    var sym = (row.ticker || "").toUpperCase();

    if (row.ruleset === "V2.1-Breakout") {
      if (sym === "SGOV" || sym === "VMFXX") {
        row.targetWt = 1.0 - mult;
      } else if (V21_WEIGHTS[sym]) {
        row.targetWt = V21_WEIGHTS[sym] * mult;
      } else {
        row.targetWt = 0.20 * mult;
      }
    } else {
      // APEX-Lite v2.3: State 1 (70/15/15), State 2 (40/25/35), State 3 (0/25/75)
      var eqWt = marketData.apexState === "STATE_1_BULL" ? 0.70 : (marketData.apexState === "STATE_3_BEAR" ? 0.00 : 0.40);
      var altWt = marketData.apexState === "STATE_1_BULL" ? 0.15 : 0.25;
      var cashWt = marketData.apexState === "STATE_1_BULL" ? 0.15 : (marketData.apexState === "STATE_3_BEAR" ? 0.75 : 0.35);

      if (sym === "SGOV" || sym === "VMFXX") {
        row.targetWt = cashWt;
      } else if (sym === "GLD" || sym === "DBMF") {
        row.targetWt = altWt / 2;
      } else {
        var acctEqRows = portfolio.filter(function(p) {
          var s = (p.ticker || "").toUpperCase();
          return p.account === row.account && s !== "SGOV" && s !== "VMFXX" && s !== "GLD" && s !== "DBMF";
        });
        row.targetWt = acctEqRows.length > 0 ? (eqWt / acctEqRows.length) : 0;
      }
    }
  });
}

function setGateBadge(id, text, isTrip) {
  var el = document.getElementById(id);
  if (!el) return;
  el.textContent = text;
  el.className = isTrip ? "badge-trip" : "badge-ok";
}

function evaluateGates() {
  var spy = marketData.spyPrice;
  var sma = marketData.spySma200;
  if (!spy || !sma) return;

  var diff = ((spy - sma) / sma) * 100;
  var sign = diff >= 0 ? "+" : "";
  document.getElementById("spy-badge").textContent = "SPY: $" + spy.toFixed(2) + " | 200D: $" + sma.toFixed(2) + " (" + sign + diff.toFixed(2) + "%)";

  var isBull = diff > 1.5;
  var isBear = diff < -1.5;
  var isCb3 = diff < -3.0;
  var isCb10 = diff < -10.0;

  setGateBadge("g-bull", isBull ? "TRUE" : "FALSE", isBull);
  setGateBadge("g-bear", isBear ? "TRIPPED" : "CLEAR", isBear);
  setGateBadge("g-buf", (!isBull && !isBear) ? "IN BAND" : "OUTSIDE", false);
  setGateBadge("g-cb3", isCb3 ? "TRIPPED" : "CLEAR", isCb3);
  setGateBadge("g-cb10", isCb10 ? "TRIPPED" : "CLEAR", isCb10);

  ["p-100", "p-75", "p-50", "p-25", "p-0"].forEach(function(id) {
    var el = document.getElementById(id);
    if (el) el.className = "p-box";
  });

  var dateEl = document.getElementById("eval-date");
  if (isCb10 || isBear) {
    marketData.apexState = "STATE_3_BEAR";
    document.getElementById("p-25").className = "p-box active-bear";
    dateEl.className = "date-cyan";
  } else if (isBull) {
    marketData.apexState = "STATE_1_BULL";
    document.getElementById("p-100").className = "p-box active-bull";
    dateEl.className = "date-red";
  } else {
    marketData.apexState = "STATE_2_CAUTION";
    document.getElementById("p-50").className = "p-box active-bear";
    dateEl.className = "date-cyan";
  }

  applyDynamicWeights();
}

function runRulesetEvaluation() {
  applyDynamicWeights();
  renderAccounts();
  var box = document.getElementById("eval-box");
  box.style.display = "block";
  box.textContent = "";

  var hdr = document.createElement("div");
  hdr.style.fontWeight = "700";
  hdr.style.color = "#39c5cf";
  hdr.style.marginBottom = "6px";
  hdr.textContent = "⚡ AUDIT VERDICT (" + marketData.apexState + ")";
  box.appendChild(hdr);

  var accounts = [];
  portfolio.forEach(function(p) {
    if (accounts.indexOf(p.account) === -1) accounts.push(p.account);
  });

  accounts.forEach(function(acct) {
    var rows = portfolio.filter(function(p) { return p.account === acct; });
    var rs = enforceRulesetMapping(acct);
    var nav = rows.reduce(function(s, r) { return s + (r.shares * (r.price || 0)) + (r.cash || 0); }, 0);
    var tickets = [];

    rows.forEach(function(r) {
      var sym = (r.ticker || "").toUpperCase();
      var px = r.price || 0;
      var st = trackingStats[sym] || {};
      var trendBreak = (st.sma20 && px > 0 && px < st.sma20 && sym !== "SGOV" && sym !== "VMFXX");
      var tgtShs = px > 0 ? Math.round((nav * (r.targetWt || 0)) / px) : r.shares;
      var delta = px > 0 ? (tgtShs - r.shares) : 0;

      if (trendBreak && r.shares > 0) {
        tickets.push(sym + ": EXIT (-" + r.shares + " shs, <20D SMA)");
      } else if (delta !== 0) {
        tickets.push(sym + ": " + (delta > 0 ? "+" + delta : delta) + " shs @ lim $" + (px * 1.0025).toFixed(2));
      }
    });

    var line = document.createElement("div");
    line.style.marginBottom = "6px";
    line.textContent = "• " + acct + " (" + rs + "): " + (tickets.length ? tickets.join(" | ") : "IN SPEC (0 trades needed)");
    box.appendChild(line);
  });

  setStatus("Evaluation complete at " + new Date().toLocaleTimeString());
}
