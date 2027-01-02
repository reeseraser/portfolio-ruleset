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
    freezeLog: "portfolio_freeze_log_v2",
    fontSizes: "portfolio_font_sizes_v1"
  };

  const FONT_TARGETS = [
    { id: "all", label: "All Position Text (Scaled)", cssVar: null, defaultRem: 0.86, minRem: 0.65, maxRem: 1.40 },
    { id: "headers", label: "Table Headers (Ticker, Shs, Price, Action)", cssVar: "--fs-th", defaultRem: 0.86, minRem: 0.65, maxRem: 1.35 },
    { id: "pct", label: "Daily % Badge", cssVar: "--fs-pct", defaultRem: 0.82, minRem: 0.65, maxRem: 1.30 },
    { id: "ticker", label: "Ticker Symbol", cssVar: "--fs-ticker", defaultRem: 1.02, minRem: 0.80, maxRem: 1.50 },
    { id: "shares", label: "Share Count", cssVar: "--fs-shares", defaultRem: 0.98, minRem: 0.75, maxRem: 1.45 },
    { id: "price", label: "Current Price", cssVar: "--fs-price", defaultRem: 1.00, minRem: 0.80, maxRem: 1.50 },
    { id: "delta", label: "Action Delta (+ / -)", cssVar: "--fs-delta", defaultRem: 1.05, minRem: 0.80, maxRem: 1.55 },
    { id: "subrow", label: "STP / Value / SKP Sub-Row", cssVar: "--fs-subrow", defaultRem: 0.86, minRem: 0.65, maxRem: 1.35 },
    { id: "editrow", label: "Edit Sub-Row (Avg Cost, Val, Delete)", cssVar: "--fs-editrow", defaultRem: 0.88, minRem: 0.68, maxRem: 1.35 }
  ];

  const ACCOUNT_ORDER = ["HAMTC", "OE", "Roth_IRA"];
  const ACCOUNT_LABELS = {
    HAMTC: "HAMTC",
    OE: "OE",
    Roth_IRA: "ROTH"
  };

  const DEFAULT_ACCT_RULESETS = {
    HAMTC: "APEX Breakout",
    OE: "APEX v2.3",
    Roth_IRA: "APEX v2.3"
  };

  const RULESET_OPTIONS = [
    "APEX v2.1",
    "APEX v2.2",
    "APEX v2.3",
    "APEX v2.4",
    "APEX v4.4",
    "T4 v1.2",
    "APEX Breakout"
  ];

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

  const DEFAULT_FONT_SIZES = {};
  FONT_TARGETS.forEach(function (t) {
    if (t.cssVar) DEFAULT_FONT_SIZES[t.id] = t.defaultRem;
  });

  const state = {
    holdings: loadJSON(STORAGE_KEYS.holdings, DEFAULT_HOLDINGS),
    acctRulesets: loadJSON(STORAGE_KEYS.acctRulesets, DEFAULT_ACCT_RULESETS),
    quotes: loadJSON(STORAGE_KEYS.quotes, {}),
    smas: loadJSON(STORAGE_KEYS.smas, {}),
    freezeLog: loadJSON(STORAGE_KEYS.freezeLog, []),
    fontSizes: Object.assign({}, DEFAULT_FONT_SIZES, loadJSON(STORAGE_KEYS.fontSizes, DEFAULT_FONT_SIZES)),
    selectedFontTarget: "all",
    editMode: { HAMTC: false, OE: false, Roth_IRA: false },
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

  function persistFontSizes() {
    localStorage.setItem(STORAGE_KEYS.fontSizes, JSON.stringify(state.fontSizes));
  }

  function applyFontSizes() {
    const root = document.documentElement;
    FONT_TARGETS.forEach(function (t) {
      if (!t.cssVar) return;
      const val = Number(state.fontSizes[t.id]) || t.defaultRem;
      root.style.setProperty(t.cssVar, val.toFixed(2) + "rem");
    });
    updateFontDisplay();
  }

  function updateFontDisplay() {
    const valEl = document.getElementById("font-size-readout");
    if (!valEl) return;
    if (state.selectedFontTarget === "all") {
      const baseRef = Number(state.fontSizes.subrow) || 0.86;
      const pct = Math.round((baseRef / 0.86) * 100);
      valEl.textContent = pct + "%";
    } else {
      const target = FONT_TARGETS.find(function (t) { return t.id === state.selectedFontTarget; });
      const cur = target ? (Number(state.fontSizes[target.id]) || target.defaultRem) : 0.86;
      valEl.textContent = Math.round(cur * 16) + "px (" + cur.toFixed(2) + "rem)";
    }
  }

  function adjustSelectedFont(stepDir) {
    const step = 0.05 * stepDir;
    if (state.selectedFontTarget === "all") {
      FONT_TARGETS.forEach(function (t) {
        if (!t.cssVar) return;
        const cur = Number(state.fontSizes[t.id]) || t.defaultRem;
        const next = Math.min(t.maxRem, Math.max(t.minRem, +(cur + step).toFixed(2)));
        state.fontSizes[t.id] = next;
      });
    } else {
      const t = FONT_TARGETS.find(function (item) { return item.id === state.selectedFontTarget; });
      if (t && t.cssVar) {
        const cur = Number(state.fontSizes[t.id]) || t.defaultRem;
        const next = Math.min(t.maxRem, Math.max(t.minRem, +(cur + step).toFixed(2)));
        state.fontSizes[t.id] = next;
      }
    }
    persistFontSizes();
    applyFontSizes();
  }

  function resetFontSizes() {
    FONT_TARGETS.forEach(function (t) {
      if (t.cssVar) state.fontSizes[t.id] = t.defaultRem;
    });
    persistFontSizes();
    applyFontSizes();
    setStatus("Position font sizes reset to default.");
  }

  function injectFontControlUI() {
    const drawerGrid = document.querySelector("#details-config .config-grid");
    if (!drawerGrid || document.getElementById("font-tuner-section")) return;

    const optionsHtml = FONT_TARGETS.map(function (t) {
      return '<option value="' + t.id + '">' + t.label + '</option>';
    }).join("");

    const block = document.createElement("div");
    block.id = "font-tuner-section";
    block.className = "font-tuner-box";
    block.innerHTML =
      '<div class="font-tuner-title">Typography &amp; Text Size</div>' +
      '<div class="config-row">' +
        '<select id="select-font-target" class="font-target-select" aria-label="Select text element to resize">' +
          optionsHtml +
        '</select>' +
      '</div>' +
      '<div class="config-row font-stepper-row">' +
        '<span id="font-size-readout" class="font-readout">100%</span>' +
        '<div class="font-btn-group">' +
          '<button id="btn-font-dec" class="btn font-step-btn" type="button" aria-label="Decrease font size">−</button>' +
          '<button id="btn-font-inc" class="btn font-step-btn" type="button" aria-label="Increase font size">+</button>' +
          '<button id="btn-font-reset" class="btn font-reset-btn" type="button">Reset</button>' +
        '</div>' +
      '</div>';

    drawerGrid.insertBefore(block, drawerGrid.firstChild);

    const sel = document.getElementById("select-font-target");
    const btnDec = document.getElementById("btn-font-dec");
    const btnInc = document.getElementById("btn-font-inc");
    const btnReset = document.getElementById("btn-font-reset");

    if (sel) {
      sel.value = state.selectedFontTarget;
      sel.addEventListener("change", function () {
        state.selectedFontTarget = sel.value;
        updateFontDisplay();
      });
    }
    if (btnDec) {
      btnDec.addEventListener("click", function () { adjustSelectedFont(-1); });
    }
    if (btnInc) {
      btnInc.addEventListener("click", function () { adjustSelectedFont(1); });
    }
    if (btnReset) {
      btnReset.addEventListener("click", resetFontSizes);
    }

    updateFontDisplay();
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
        holdings: state.holdings.HAMTC?.positions || [],
        ruleset: state.acctRulesets.HAMTC || DEFAULT_ACCT_RULESETS.HAMTC
      },
      OE: {
        cash: state.holdings.OE?.cash || 0,
        holdings: state.holdings.OE?.positions || [],
        ruleset: state.acctRulesets.OE || DEFAULT_ACCT_RULESETS.OE
      },
      ROTH: {
        cash: state.holdings.Roth_IRA?.cash || 0,
        holdings: state.holdings.Roth_IRA?.positions || [],
        ruleset: state.acctRulesets.Roth_IRA || DEFAULT_ACCT_RULESETS.Roth_IRA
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

  // --- RENDERING ---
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

  function buildRulesetOptionsHtml(selectedRule) {
    const list = RULESET_OPTIONS.slice();
    if (selectedRule && !list.includes(selectedRule)) {
      list.unshift(selectedRule);
    }
    return list.map(function (opt) {
      const sel = opt === selectedRule ? " selected" : "";
      return '<option value="' + opt + '"' + sel + '>' + opt + '</option>';
    }).join("");
  }

  function renderAccountCard(acctKey, containerId) {
    const container = document.getElementById(containerId);
    if (!container) return;

    const label = ACCOUNT_LABELS[acctKey] || acctKey;
    const acct = state.holdings[acctKey] || { cash: 0, positions: [] };
    const nav = calcAccountNAV(acctKey);
    const evalAcctKey = acctKey === "Roth_IRA" ? "ROTH" : acctKey;
    const evalHoldings = state.lastAudit?.raw?.accounts?.[evalAcctKey]?.holdings || {};
    const isEditing = !!state.editMode[acctKey];
    const currentRuleset = state.acctRulesets[acctKey] || DEFAULT_ACCT_RULESETS[acctKey];

    let html =
      '<div class="acct-header">' +
        '<div class="acct-title-group">' +
          '<strong class="acct-name">' + label + '</strong>' +
          '<span class="acct-nav">NAV $' + Math.round(nav).toLocaleString() + '</span>' +
        '</div>' +
        '<div class="acct-controls">' +
          '<button type="button" class="btn btn-edit ' + (isEditing ? 'active' : '') + '" ' +
            'onclick="window.__toggleEdit(\'' + acctKey + '\')">' +
            (isEditing ? 'Done' : 'Edit') +
          '</button>' +
          '<button type="button" class="btn btn-add" ' +
            'onclick="window.__addPosition(\'' + acctKey + '\')" title="Add Position">+</button>' +
        '</div>' +
      '</div>' +
      '<div class="ruleset-bar">' +
        '<select class="ruleset-select" aria-label="' + label + ' Ruleset" ' +
          'onchange="window.__updateRuleset(\'' + acctKey + '\', this.value)">' +
          buildRulesetOptionsHtml(currentRuleset) +
        '</select>' +
        '<div class="cash-box">' +
          '<span>Cash: $</span>' +
          (isEditing
            ? '<input type="number" step="0.01" class="cash-input editing" value="' + (acct.cash || 0) + '" ' +
                'onchange="window.__updateCash(\'' + acctKey + '\', this.value)">'
            : '<span class="cash-readonly" onclick="window.__toggleEdit(\'' + acctKey + '\')">' +
                Number(acct.cash || 0).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 }) +
              '</span>') +
        '</div>' +
      '</div>' +
      '<table class="holdings-table">' +
        '<thead>' +
          '<tr>' +
            '<th style="text-align:left;width:29%;">Ticker</th>' +
            '<th style="width:22%;">Shs</th>' +
            '<th style="width:26%;">Price</th>' +
            '<th style="width:23%;">Action</th>' +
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

      const rawDelta = typeof rInfo.delta === "number" ? Math.round(rInfo.delta) : 0;
      const deltaText = rawDelta > 0 ? "+" + rawDelta : String(rawDelta);
      const deltaColor = rawDelta > 0 ? "#00e676" : (rawDelta < 0 ? "#ff5252" : "#00e5ff");
      const isBuying = rawDelta > 0;

      let pctColor = "#38bdf8";
      if (pctChange > 0.05) pctColor = "#00e676";
      else if (pctChange < -0.05) pctColor = "#ff5252";
      const pctLabel = (pctChange > 0 ? "+" : "") + pctChange.toFixed(2) + "%";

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

      const leftSub = isBuying ? "LMT $" + limitPx.toFixed(2) : "STP $" + stopPx.toFixed(2);
      const midSub = "$" + Math.round(posValue).toLocaleString();
      const rightSub = "SKP $" + skipPx.toFixed(2);

      html +=
        '<tr>' +
          '<td style="text-align:left;padding:8px 2px 3px 2px;vertical-align:bottom;">' +
            '<div class="pct-tag" style="color:' + pctColor + ';">' +
              pctLabel +
            '</div>' +
            '<div class="ticker-cell">' +
              (isEditing
                ? '<input type="text" class="ticker-input editing" value="' + sym + '" ' +
                    'onchange="window.__updatePos(\'' + acctKey + '\', ' + idx + ', \'ticker\', this.value)">'
                : '<span class="ticker-text">' + sym + '</span>') +
            '</div>' +
          '</td>' +
          '<td style="text-align:right;padding:8px 2px 3px 2px;vertical-align:bottom;">' +
            (isEditing
              ? '<input type="number" step="any" class="shares-input editing" value="' + p.shares + '" ' +
                  'onchange="window.__updatePos(\'' + acctKey + '\', ' + idx + ', \'shares\', this.value)">'
              : '<span class="shares-text">' + p.shares + '</span>') +
          '</td>' +
          '<td class="price-cell" style="color:' + priceColor + ';">' +
            '$' + price.toFixed(2) +
          '</td>' +
          '<td class="delta-cell" style="color:' + deltaColor + ';">' +
            deltaText +
          '</td>' +
        '</tr>';

      if (isEditing) {
        html +=
          '<tr class="pos-edit-subrow">' +
            '<td colspan="4">' +
              '<div class="edit-sub-flex">' +
                '<label>Avg Cost: $<input type="number" step="0.01" class="cost-input editing" value="' + (Number(p.avgCost) || 0) + '" ' +
                  'onchange="window.__updatePos(\'' + acctKey + '\', ' + idx + ', \'avgCost\', this.value)"></label>' +
                '<div class="edit-right-actions">' +
                  '<span class="edit-val-tag">Val: ' + midSub + '</span>' +
                  '<button type="button" class="btn-remove" onclick="window.__removePos(\'' + acctKey + '\', ' + idx + ')" title="Delete Position">Delete</button>' +
                '</div>' +
              '</div>' +
            '</td>' +
          '</tr>';
      } else if (!mm) {
        html +=
          '<tr class="pos-subrow">' +
            '<td colspan="4">' +
              '<div class="subrow-flex">' +
                '<span style="color:' + (isBuying ? "#00e676" : "#8b949e") + ';text-align:left;flex:1;">' + leftSub + '</span>' +
                '<span style="color:#c9d1d9;font-weight:600;text-align:center;flex:1;">' + midSub + '</span>' +
                '<span style="color:#ff7b72;text-align:right;flex:1;">' + rightSub + '</span>' +
              '</div>' +
            '</td>' +
          '</tr>';
      } else {
        html +=
          '<tr class="pos-subrow">' +
            '<td colspan="4" style="text-align:center;color:#c9d1d9;font-weight:600;">' +
              midSub +
            '</td>' +
          '</tr>';
      }
    });

    html += '</tbody></table>';
    container.innerHTML = html;
  }

  // --- INLINE EDITING & DROPDOWN HANDLERS ---
  window.__toggleEdit = function (acctKey) {
    state.editMode[acctKey] = !state.editMode[acctKey];
    renderAccountCard(acctKey, acctKey === "Roth_IRA" ? "card-roth" : "card-" + acctKey.toLowerCase());
  };

  window.__updateRuleset = function (acctKey, val) {
    state.acctRulesets[acctKey] = String(val || "").trim();
    persistAcctRulesets();
    runEvaluationAndRender();
    setStatus((ACCOUNT_LABELS[acctKey] || acctKey) + " ruleset set to " + state.acctRulesets[acctKey]);
  };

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
    state.editMode[acctKey] = true;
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

    applyFontSizes();
    injectFontControlUI();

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

    runEvaluationAndRender();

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
