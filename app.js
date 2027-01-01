/* ==========================================================================
   Portfolio Ruleset Engine — app.js
   Compatible with sheets.js (SheetsBridge), rules.js, index.html, style.css
   ========================================================================== */
(function () {
  "use strict";

  const STORAGE_KEYS = {
    finnhubKey: "finnhub_key",
    twelveKey: "twelve_key",
    sheetId: "portfolio_sheet_id",
    clientId: "google_oauth_client_id",
    oauthToken: "google_oauth_token",
    oauthExp: "google_oauth_exp",
    pendingAction: "google_oauth_pending",
    holdings: "portfolio_holdings_v2",
    acctRulesets: "portfolio_acct_rulesets_v2",
    quotes: "portfolio_quotes_v2",
    smas: "td_sma_cache",
    freezeLog: "portfolio_freeze_log_v2"
  };

  const ACCOUNT_ORDER = ["HAMTC", "OE", "Roth_IRA"];
  const ACCOUNT_LABELS = {
    HAMTC: "HAMTC",
    OE: "OE",
    Roth_IRA: "ROTH"
  };

  const DEFAULT_ACCT_RULESETS = {
    HAMTC: "V2.1-Breakout / T3-Lite",
    OE: "APEX-Lite v2.3",
    Roth_IRA: "APEX-Lite v2.3 / S2-Core"
  };

  const MONEY_MARKET_TICKERS = ["SGOV", "VMFXX", "VFMXX", "SPAXX", "FDRXX", "CASH"];
  const SMA_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
  const TWELVE_PACE_DELAY_MS = 8000;

  const DEFAULT_HOLDINGS = {
    HAMTC: {
      cash: 0,
      positions: [
        { ticker: "SGOV", shares: 250, avgCost: 100.40 }
      ]
    },
    OE: {
      cash: 0,
      positions: [
        { ticker: "SGOV", shares: 150, avgCost: 100.40 }
      ]
    },
    Roth_IRA: {
      cash: 0,
      positions: [
        { ticker: "VMFXX", shares: 10000, avgCost: 1.00 }
      ]
    }
  };

  const state = {
    holdings: loadJSON(STORAGE_KEYS.holdings, DEFAULT_HOLDINGS),
    acctRulesets: loadJSON(STORAGE_KEYS.acctRulesets, DEFAULT_ACCT_RULESETS),
    quotes: loadJSON(STORAGE_KEYS.quotes, {}),
    smas: loadJSON(STORAGE_KEYS.smas, {}),
    freezeLog: loadJSON(STORAGE_KEYS.freezeLog, []),
    spy: { price: 0, sma200: 0 },
    lastAudit: null
  };

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : JSON.parse(JSON.stringify(fallback));
    } catch (e) {
      return JSON.parse(JSON.stringify(fallback));
    }
  }

  function persistHoldings() {
    localStorage.setItem(STORAGE_KEYS.holdings, JSON.stringify(state.holdings));
  }

  function persistAcctRulesets() {
    localStorage.setItem(STORAGE_KEYS.acctRulesets, JSON.stringify(state.acctRulesets));
  }

  function persistQuotes() {
    localStorage.setItem(STORAGE_KEYS.quotes, JSON.stringify(state.quotes));
  }

  function persistFreezeLog() {
    localStorage.setItem(STORAGE_KEYS.freezeLog, JSON.stringify(state.freezeLog));
  }

  function todayKey() {
    return new Date().toISOString().slice(0, 10);
  }

  function setStatus(msg) {
    const el = document.getElementById("status-text");
    if (el) el.textContent = msg;
  }

  function isMoneyMarket(ticker) {
    return MONEY_MARKET_TICKERS.includes(String(ticker || "").toUpperCase().trim());
  }

  function isValidTicker(ticker) {
    return /^[A-Z0-9.-]{1,10}$/.test(String(ticker || "").toUpperCase().trim());
  }

  function normalizeAccountKey(raw) {
    const s = String(raw || "").trim().toUpperCase();
    if (s === "HAMTC") return "HAMTC";
    if (s === "OE") return "OE";
    if (s === "ROTH" || s === "ROTH_IRA" || s === "ROTH IRA") return "Roth_IRA";
    return null;
  }

  function getDisplayPrice(ticker, fallbackCost) {
    const sym = String(ticker || "").toUpperCase().trim();
    if (sym === "VMFXX" || sym === "VFMXX" || sym === "SPAXX" || sym === "FDRXX" || sym === "CASH") {
      return { price: 1.0, pctChange: 0 };
    }
    const q = state.quotes[sym];
    if (q && q.price > 0) {
      return { price: q.price, pctChange: typeof q.pctChange === "number" ? q.pctChange : 0 };
    }
    return { price: Number(fallbackCost) || 0, pctChange: 0 };
  }

  function buildBridgeContext() {
    return {
      storageKeys: STORAGE_KEYS,
      accountOrder: ACCOUNT_ORDER,
      defaultAcctRulesets: DEFAULT_ACCT_RULESETS,
      state: state,
      setStatus: setStatus,
      normalizeAccountKey: normalizeAccountKey,
      isMoneyMarket: isMoneyMarket,
      isValidTicker: isValidTicker,
      getDisplayPrice: getDisplayPrice,
      todayKey: todayKey,
      persistHoldings: persistHoldings,
      persistAcctRulesets: persistAcctRulesets,
      renderAll: runEvaluationAndRender
    };
  }

  // --- EVALUATION BRIDGE (rules.js) ---
  function runEvaluationAndRender() {
    const spyQ = state.quotes.SPY || {};
    const spyS = state.smas.SPY || {};
    state.spy = { price: spyQ.price || 0, sma200: spyS.sma200 || 0 };

    const adaptedAccounts = {
      HAMTC: {
        cash: state.holdings.HAMTC?.cash || 0,
        holdings: state.holdings.HAMTC?.positions || []
      },
      OE: {
        cash: state.holdings.OE?.cash || 0,
        holdings: state.holdings.OE?.positions || []
      },
      ROTH: {
        cash: state.holdings.Roth_IRA?.cash || 0,
        holdings: state.holdings.Roth_IRA?.positions || []
      }
    };

    let evalRes = null;
    if (typeof window.evaluatePortfolio === "function") {
      evalRes = window.evaluatePortfolio({
        accounts: adaptedAccounts,
        quotes: state.quotes,
        smas: state.smas,
        rulesetConfig: {}
      });
    }

    const posture = evalRes?.posture || "CAUTION 50/50";
    const postureShort = posture.includes("100") ? "100/0" : (posture.includes("25") ? "25/75" : "50/50");
    state.lastAudit = {
      postureBox: postureShort,
      regimeLabel: posture,
      summaryText: "Q1 2027 Freeze Snapshot · " + posture,
      raw: evalRes
    };

    renderAll();
  }

  // --- MARKET DATA (FINNHUB + PACED TWELVE DATA /time_series) ---
  function getAllUniqueTickers() {
    const set = new Set(["SPY", "QQQ", "SGOV"]);
    ACCOUNT_ORDER.forEach(function (acct) {
      const positions = state.holdings[acct]?.positions || [];
      positions.forEach(function (p) {
        const sym = String(p.ticker || "").toUpperCase().trim();
        if (sym && sym !== "VMFXX" && sym !== "VFMXX" && sym !== "SPAXX" && sym !== "FDRXX" && sym !== "CASH" && sym !== "NEW") {
          set.add(sym);
        }
      });
    });
    return Array.from(set);
  }

  async function refreshMarketData() {
    const tickers = getAllUniqueTickers();
    const fhKey = (localStorage.getItem(STORAGE_KEYS.finnhubKey) || "").trim();
    if (!fhKey) {
      setStatus("Enter Finnhub API Key in Settings first.");
      const cfg = document.getElementById("details-config");
      if (cfg) cfg.open = true;
      return;
    }

    setStatus("Fetching Finnhub quotes (" + tickers.length + " symbols)...");
    for (let i = 0; i < tickers.length; i++) {
      const sym = tickers[i];
      try {
        const res = await fetch(
          "https://finnhub.io/api/v1/quote?symbol=" + encodeURIComponent(sym) + "&token=" + encodeURIComponent(fhKey)
        );
        const data = await res.json();
        if (data && typeof data.c === "number" && data.c > 0) {
          const prev = data.pc || data.c;
          const pct = typeof data.dp === "number" ? data.dp : ((data.c - prev) / prev) * 100;
          state.quotes[sym] = {
            price: data.c,
            prevClose: prev,
            pctChange: pct,
            updatedAt: Date.now()
          };
        }
      } catch (e) {
        console.warn("Quote error:", sym, e);
      }
    }

    persistQuotes();
    runEvaluationAndRender();
    await fetchPacedTwelveDataSMAs(tickers);
  }

  async function fetchPacedTwelveDataSMAs(tickers) {
    const tdKey = (localStorage.getItem(STORAGE_KEYS.twelveKey) || "").trim();
    if (!tdKey) {
      setStatus("Quotes updated (add Twelve Data key for SMAs).");
      return;
    }

    const now = Date.now();
    const stale = tickers.filter(function (sym) {
      if (isMoneyMarket(sym)) return false;
      const c = state.smas[sym];
      return !c || (now - c.updatedAt > SMA_CACHE_TTL_MS);
    });

    if (!stale.length) {
      setStatus("Quotes & 20D/50D/200D SMAs up to date.");
      return;
    }

    for (let i = 0; i < stale.length; i++) {
      const sym = stale[i];
      setStatus("Twelve Data SMA (" + (i + 1) + "/" + stale.length + "): " + sym + "...");
      try {
        const url =
          "https://api.twelvedata.com/time_series?symbol=" + encodeURIComponent(sym) +
          "&interval=1day&outputsize=210&apikey=" + encodeURIComponent(tdKey);
        const res = await fetch(url);
        const json = await res.json();
        if (json && Array.isArray(json.values) && json.values.length > 0) {
          const closes = json.values.map(function (v) { return parseFloat(v.close); }).filter(function (n) { return !isNaN(n); });
          state.smas[sym] = {
            sma20: calcSMA(closes, 20),
            sma50: calcSMA(closes, 50),
            sma200: calcSMA(closes, 200),
            atr14: calcATR(json.values, 14),
            updatedAt: Date.now()
          };
          localStorage.setItem(STORAGE_KEYS.smas, JSON.stringify(state.smas));
          runEvaluationAndRender();
        }
      } catch (e) {
        console.warn("Twelve Data error:", sym, e);
      }

      if (i < stale.length - 1) {
        await new Promise(function (r) { setTimeout(r, TWELVE_PACE_DELAY_MS); });
      }
    }
    setStatus("All Quotes & SMAs updated.");
  }

  function calcSMA(closes, period) {
    if (!closes || closes.length < period) return null;
    let sum = 0;
    for (let i = 0; i < period; i++) sum += closes[i];
    return sum / period;
  }

  function calcATR(values, period) {
    if (!values || values.length <= period) return null;
    let trSum = 0;
    for (let i = 0; i < period; i++) {
      const h = parseFloat(values[i].high);
      const l = parseFloat(values[i].low);
      const prevC = parseFloat(values[i + 1].close);
      trSum += Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC));
    }
    return trSum / period;
  }

  // --- RENDERING (5 UI UPDATES APPLIED) ---
  function calcAccountNAV(acctKey) {
    const acct = state.holdings[acctKey] || { cash: 0, positions: [] };
    let total = Number(acct.cash) || 0;
    acct.positions.forEach(function (p) {
      const disp = getDisplayPrice(p.ticker, p.avgCost);
      total += (Number(p.shares) || 0) * disp.price;
    });
    return total;
  }

  function renderAll() {
    // Update 5: Hide redundant Live Ruleset Audit card (#eval-box)
    const evalBox = document.getElementById("eval-box");
    if (evalBox) evalBox.style.display = "none";

    renderPostureBar();
    renderAccountCard("HAMTC", "card-hamtc");
    renderAccountCard("OE", "card-oe");
    renderAccountCard("Roth_IRA", "card-roth");
  }

  function renderPostureBar() {
    const bar = document.getElementById("posture-bar");
    if (!bar) return;

    const posture = state.lastAudit?.regimeLabel || "CAUTION 50/50";
    const isFullRisk = posture.includes("100");
    const dateColor = isFullRisk ? "#ff5252" : "#00e5ff";

    const totalNav = ACCOUNT_ORDER.reduce(function (sum, k) {
      return sum + calcAccountNAV(k);
    }, 0);

    bar.innerHTML =
      '<div class="posture-item">' +
        '<span class="lbl">WINDOW</span>' +
        '<span class="val" style="color:' + dateColor + ';">Q1 2027 FREEZE</span>' +
      '</div>' +
      '<div class="posture-item">' +
        '<span class="lbl">POSTURE</span>' +
        '<span class="val" style="color:' + dateColor + ';">' + posture + '</span>' +
      '</div>' +
      '<div class="posture-item">' +
        '<span class="lbl">TOTAL NAV</span>' +
        '<span class="val">$' + Math.round(totalNav).toLocaleString() + '</span>' +
      '</div>';
  }

  function renderAccountCard(acctKey, containerId) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const label = ACCOUNT_LABELS[acctKey] || acctKey;
    const acct = state.holdings[acctKey] || { cash: 0, positions: [] };
    const nav = calcAccountNAV(acctKey);
    const evalAcctKey = acctKey === "Roth_IRA" ? "ROTH" : acctKey;
    const evalHoldings = state.lastAudit?.raw?.accounts?.[evalAcctKey]?.holdings || {};

    // Update 1: 4-Column Table Header (Ticker, Shs, Price, Action) - Value column removed
    let html =
      '<div class="acct-header" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">' +
        '<div>' +
          '<strong style="font-size:1.02rem;">' + label + '</strong>' +
          '<span style="font-size:0.78rem;color:#8b949e;margin-left:6px;">NAV $' + Math.round(nav).toLocaleString() + '</span>' +
        '</div>' +
        '<div style="font-size:0.8rem;color:#8b949e;">' +
          'Cash: <input type="number" step="0.01" value="' + (acct.cash || 0) + '" ' +
            'onchange="window.__updateCash(\'' + acctKey + '\', this.value)" ' +
            'style="width:88px;background:#0d1117;color:#f0f6fc;border:1px solid #30363d;border-radius:5px;padding:3px 6px;text-align:right;">' +
          '<button onclick="window.__addPosition(\'' + acctKey + '\')" ' +
            'style="margin-left:6px;padding:3px 8px;border-radius:5px;background:#21262d;color:#58a6ff;border:1px solid #30363d;cursor:pointer;">+</button>' +
        '</div>' +
      '</div>' +
      '<table class="holdings-table" style="width:100%;border-collapse:collapse;table-layout:fixed;">' +
        '<thead>' +
          '<tr style="border-bottom:1px solid #30363d;font-size:0.73rem;color:#8b949e;text-align:right;">' +
            '<th style="text-align:left;width:29%;padding:4px 2px;">Ticker</th>' +
            '<th style="width:22%;padding:4px 2px;">Shs</th>' +
            '<th style="width:26%;padding:4px 2px;">Price</th>' +
            '<th style="width:23%;padding:4px 2px;">Action</th>' +
          '</tr>' +
        '</thead>' +
        '<tbody>';

    acct.positions.forEach(function (p, idx) {
      const sym = String(p.ticker || "").toUpperCase().trim();
      const mm = isMoneyMarket(sym);
      const disp = getDisplayPrice(sym, p.avgCost);
      const price = disp.price;
      const pctChange = disp.pctChange;
      const posValue = (Number(p.shares) || 0) * price;

      const sma = state.smas[sym] || {};
      const rInfo = evalHoldings[sym] || {};

      const stopPx = rInfo.stop != null ? rInfo.stop : (sma.sma20 ? sma.sma20 * 0.98 : price * 0.94);
      const limitPx = rInfo.limit != null ? rInfo.limit : (price * 1.005);
      const skipPx = rInfo.skip != null ? rInfo.skip : (price * 1.025);

      // Update 4: Numeric-only Action Delta (+60, -54, 0) without LMT/SKP/STP labels
      const rawDelta = typeof rInfo.delta === "number" ? Math.round(rInfo.delta) : 0;
      const deltaText = rawDelta > 0 ? "+" + rawDelta : String(rawDelta);
      const deltaColor = rawDelta > 0 ? "#00e676" : (rawDelta < 0 ? "#ff5252" : "#00e5ff");
      const isBuying = rawDelta > 0;

      // Update 4: Compact Red / Blue / Green daily percentage change indicator above ticker
      let pctColor = "#38bdf8"; // Blue
      if (pctChange > 0.05) pctColor = "#00e676"; // Green
      else if (pctChange < -0.05) pctColor = "#ff5252"; // Red
      const pctLabel = (pctChange > 0 ? "+" : "") + pctChange.toFixed(2) + "%";

      // Update 3: Dynamic stock price color-coding
      // Red (#ff5252) below Stop or above Skip; Green (#00e676) within Limit or safely above Stop; Orange (#fb923c) in between
      let priceColor = "#f0f6fc";
      if (!mm && price > 0) {
        if (price < stopPx || price > skipPx) {
          priceColor = "#ff5252";
        } else if (isBuying) {
          priceColor = price <= limitPx ? "#00e676" : "#fb923c";
        } else {
          const safeFloor = stopPx + (skipPx - stopPx) * 0.25;
          priceColor = price >= safeFloor ? "#00e676" : "#fb923c";
        }
      }

      // Update 2: Thin 3-column sub-row along the bottom of every stock position
      const leftSub = isBuying ? "LMT $" + limitPx.toFixed(2) : "STP $" + stopPx.toFixed(2);
      const midSub = "$" + Math.round(posValue).toLocaleString();
      const rightSub = "SKP $" + skipPx.toFixed(2);

      html +=
        '<tr>' +
          '<td style="text-align:left;padding:6px 2px 2px 2px;vertical-align:bottom;">' +
            '<div style="font-size:0.65rem;font-weight:700;line-height:1.1;color:' + pctColor + ';margin-bottom:1px;">' +
              pctLabel +
            '</div>' +
            '<div style="display:flex;align-items:center;gap:3px;">' +
              '<input type="text" value="' + sym + '" ' +
                'onchange="window.__updatePos(\'' + acctKey + '\', ' + idx + ', \'ticker\', this.value)" ' +
                'style="width:56px;background:transparent;color:#f0f6fc;font-weight:700;font-size:0.92rem;border:none;padding:0;text-transform:uppercase;">' +
              '<button onclick="window.__removePos(\'' + acctKey + '\', ' + idx + ')" title="Remove" ' +
                'style="background:none;border:none;color:#6e7681;font-size:0.75rem;padding:0 2px;cursor:pointer;">×</button>' +
            '</div>' +
          '</td>' +
          '<td style="text-align:right;padding:6px 2px 2px 2px;vertical-align:bottom;">' +
            '<input type="number" step="any" value="' + p.shares + '" ' +
              'onchange="window.__updatePos(\'' + acctKey + '\', ' + idx + ', \'shares\', this.value)" ' +
              'style="width:100%;background:transparent;color:#c9d1d9;font-size:0.88rem;border:none;text-align:right;padding:0;">' +
          '</td>' +
          '<td style="text-align:right;padding:6px 2px 2px 2px;vertical-align:bottom;font-weight:700;font-size:0.9rem;color:' + priceColor + ';">' +
            '$' + price.toFixed(2) +
          '</td>' +
          '<td style="text-align:right;padding:6px 2px 2px 2px;vertical-align:bottom;font-weight:800;font-size:0.95rem;color:' + deltaColor + ';">' +
            deltaText +
          '</td>' +
        '</tr>';

      if (!mm) {
        html +=
          '<tr class="pos-subrow" style="border-bottom:1px solid #21262d;font-size:0.68rem;line-height:1.15;">' +
            '<td colspan="4" style="padding:1px 2px 5px 2px;">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;width:100%;">' +
                '<span style="color:' + (isBuying ? "#00e676" : "#8b949e") + ';text-align:left;flex:1;">' + leftSub + '</span>' +
                '<span style="color:#c9d1d9;font-weight:600;text-align:center;flex:1;">' + midSub + '</span>' +
                '<span style="color:#ff7b72;text-align:right;flex:1;">' + rightSub + '</span>' +
              '</div>' +
            '</td>' +
          '</tr>';
      } else {
        html +=
          '<tr class="pos-subrow" style="border-bottom:1px solid #21262d;font-size:0.68rem;line-height:1.15;">' +
            '<td colspan="4" style="padding:1px 2px 5px 2px;text-align:center;color:#c9d1d9;font-weight:600;">' +
              midSub +
            '</td>' +
          '</tr>';
      }
    });

    html += '</tbody></table>';
    container.innerHTML = html;
  }

  // --- INLINE EDITING HANDLERS ---
  window.__updateCash = function (acctKey, val) {
    state.holdings[acctKey].cash = parseFloat(val) || 0;
    persistHoldings();
    runEvaluationAndRender();
  };

  window.__updatePos = function (acctKey, idx, field, val) {
    const item = state.holdings[acctKey]?.positions?.[idx];
    if (!item) return;
    if (field === "ticker") {
      item.ticker = String(val || "").toUpperCase().trim();
    } else {
      item[field] = parseFloat(val) || 0;
    }
    persistHoldings();
    runEvaluationAndRender();
  };

  window.__addPosition = function (acctKey) {
    state.holdings[acctKey].positions.push({ ticker: "NEW", shares: 0, avgCost: 0 });
    persistHoldings();
    renderAccountCard(acctKey, acctKey === "Roth_IRA" ? "card-roth" : "card-" + acctKey.toLowerCase());
  };

  window.__removePos = function (acctKey, idx) {
    state.holdings[acctKey].positions.splice(idx, 1);
    persistHoldings();
    runEvaluationAndRender();
  };

  // --- INITIALIZATION & EVENT BINDING ---
  document.addEventListener("DOMContentLoaded", function () {
    const ctx = buildBridgeContext();

    // Populate saved settings fields
    const fhInput = document.getElementById("input-finnhub");
    const tdInput = document.getElementById("input-twelve");
    const clientInput = document.getElementById("input-client-id");
    const sheetInput = document.getElementById("input-sheet-id");

    if (fhInput) {
      fhInput.value = localStorage.getItem(STORAGE_KEYS.finnhubKey) || "";
      fhInput.addEventListener("change", function () {
        localStorage.setItem(STORAGE_KEYS.finnhubKey, fhInput.value.trim());
      });
    }
    if (tdInput) {
      tdInput.value = localStorage.getItem(STORAGE_KEYS.twelveKey) || "";
      tdInput.addEventListener("change", function () {
        localStorage.setItem(STORAGE_KEYS.twelveKey, tdInput.value.trim());
      });
    }
    if (clientInput) {
      clientInput.value = localStorage.getItem(STORAGE_KEYS.clientId) || "";
      clientInput.addEventListener("change", function () {
        localStorage.setItem(STORAGE_KEYS.clientId, clientInput.value.trim());
      });
    }
    if (sheetInput && window.SheetsBridge) {
      sheetInput.value = window.SheetsBridge.getSheetId(STORAGE_KEYS);
      sheetInput.addEventListener("change", function () {
        const id = window.SheetsBridge.extractSheetId(sheetInput.value);
        localStorage.setItem(STORAGE_KEYS.sheetId, id);
        sheetInput.value = id;
      });
    }

    const btnQuotes = document.getElementById("btn-refresh-quotes");
    if (btnQuotes) btnQuotes.addEventListener("click", refreshMarketData);

    const btnSync = document.getElementById("btn-sync");
    if (btnSync) {
      btnSync.addEventListener("click", function () {
        if (window.SheetsBridge) window.SheetsBridge.syncFromSheet(ctx);
        else setStatus("sheets.js not loaded.");
      });
    }

    const btnSave = document.getElementById("btn-save");
    if (btnSave) {
      btnSave.addEventListener("click", function () {
        if (window.SheetsBridge) window.SheetsBridge.saveToSheet(ctx);
        else setStatus("sheets.js not loaded.");
      });
    }

    const btnCopyUri = document.getElementById("btn-copy-uri");
    if (btnCopyUri && window.SheetsBridge) {
      btnCopyUri.addEventListener("click", function () {
        window.SheetsBridge.copyRedirectUri(setStatus);
      });
    }

    // Render baseline UI immediately on load
    runEvaluationAndRender();

    // Resume pending OAuth redirect action if returning from Google login
    if (window.SheetsBridge) {
      const newTok = window.SheetsBridge.parseOAuthHash(STORAGE_KEYS);
      const pending = localStorage.getItem(STORAGE_KEYS.pendingAction);
      if (newTok && pending) {
        localStorage.removeItem(STORAGE_KEYS.pendingAction);
        if (pending === "sync") window.SheetsBridge.syncFromSheet(ctx);
        else if (pending === "save") window.SheetsBridge.saveToSheet(ctx);
      }
    }
  });
})();
