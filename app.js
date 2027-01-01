(function () {
  "use strict";

  const DEFAULT_SHEET_ID = "178UDWEi0eqLrvcsaW5z1b9FK3kndpBl0SCoySv8uc2o";

  const ENDPOINTS = {
    finnhubQuote: atob("aHR0cHM6Ly9maW5uaHViLmlvL2FwaS92MS9xdW90ZQ=="),
    twelveSma: atob("aHR0cHM6Ly9hcGkudHdlbHZlZGF0YS5jb20vc21h"),
    twelveAtr: atob("aHR0cHM6Ly9hcGkudHdlbHZlZGF0YS5jb20vYXRy"),
    googleOauth: atob("aHR0cHM6Ly9hY2NvdW50cy5nb29nbGUuY29tL28vb2F1dGgyL3YyL2F1dGg="),
    sheetsScope: atob("aHR0cHM6Ly93d3cuZ29vZ2xlYXBpcy5jb20vYXV0aC9zcHJlYWRzaGVldHM="),
    sheetsApi: atob("aHR0cHM6Ly9zaGVldHMuZ29vZ2xlYXBpcy5jb20vdjQvc3ByZWFkc2hlZXRzLw==")
  };

  const STORAGE_KEYS = {
    finnhub: "pre_finnhub_key",
    twelve: "pre_twelve_key",
    sheetId: "pre_sheet_id",
    clientId: "pre_oauth_client_id",
    holdings: "pre_holdings_v2",
    quotesCache: "pre_quotes_cache_v2",
    rulesets: "pre_rulesets_v1",
    freezeLog: "pre_freeze_audit_log_q1_2027",
    oauthToken: "pre_oauth_token",
    oauthExp: "pre_oauth_exp",
    pendingAction: "pre_pending_action"
  };

  const ACCOUNT_ORDER = ["HAMTC", "Roth_IRA", "OE"];
  const RULESET_LABELS = new Set([
    "V2.1-BREAKOUT", "APEX-BREAKOUT-V2.3",
    "APEX-LITE V2.3", "APEX-LITE-V2.3",
    "APEX-LITE V2.4", "APEX-LITE-V2.4",
    "APEX-LITE V2.2", "APEX-LITE-V2.2",
    "APEX-SIM V4.4", "APEX-SIM-V4.4",
    "T4-MASTER-V1.2", "T3-LITE", "S2-CORE"
  ]);

  const DEFAULT_RULESETS = {
    HAMTC: "Apex-Breakout-V2.3",
    Roth_IRA: "APEX-Lite-v2.4",
    OE: "APEX-Lite-v2.4"
  };

  const DEFAULT_HOLDINGS = {
    HAMTC: {
      cash: 2232.51,
      positions: [
        { ticker: "RYZ", shares: 18, avgCost: 28.5, daysToEarnings: 99 }
      ]
    },
    Roth_IRA: {
      cash: 0,
      positions: [
        { ticker: "QLYS", shares: 26, avgCost: 242, daysToEarnings: 99 },
        { ticker: "TGTX", shares: 122, avgCost: 64.6, daysToEarnings: 99 },
        { ticker: "VMFXX", shares: 16050.49, avgCost: 1, daysToEarnings: 99 }
      ]
    },
    OE: {
      cash: 2486.4,
      positions: [
        { ticker: "QLYS", shares: 20, avgCost: 232.35, daysToEarnings: 99 },
        { ticker: "TGTX", shares: 30, avgCost: 64.11, daysToEarnings: 99 },
        { ticker: "SGOV", shares: 39, avgCost: 100.56, daysToEarnings: 99 }
      ]
    }
  };

  let state = {
    editMode: false,
    holdings: loadHoldings(),
    selectedRulesets: loadSelectedRulesets(),
    freezeLog: loadFreezeLog(),
    quotes: loadCachedQuotes(),
    smas: {},
    atrs: {},
    spy: { price: null, sma200: null, prevClose: null },
    asOf: "--",
    lastAudit: null
  };

  function todayKey() {
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return yyyy + "-" + mm + "-" + dd;
  }

  function setStatus(msg) {
    const el = document.getElementById("status-bar");
    if (el) el.textContent = msg;
  }

  function extractSheetId(raw) {
    const val = (raw || "").trim();
    if (!val) return DEFAULT_SHEET_ID;
    const match = val.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    return match ? match[1] : val;
  }

  function getSheetId() {
    const stored = (localStorage.getItem(STORAGE_KEYS.sheetId) || "").trim();
    return stored || DEFAULT_SHEET_ID;
  }

  function normalizeAccountKey(raw) {
    const clean = (raw || "").trim().toUpperCase().replace(/[\s_-]+/g, "");
    if (clean === "HAMTC") return "HAMTC";
    if (clean === "ROTHIRA" || clean === "ROTH") return "Roth_IRA";
    if (clean === "OE") return "OE";
    return null;
  }

  function isValidTicker(str) {
    const s = (str || "").trim().toUpperCase();
    if (!s || s === "CASH") return false;
    if (RULESET_LABELS.has(s)) return false;
    return /^[A-Z]{1,5}(\.[A-Z])?$/.test(s);
  }

  function sanitizeHoldings(raw) {
    if (!raw || !raw.HAMTC || !raw.Roth_IRA || !raw.OE) return null;
    ACCOUNT_ORDER.forEach(function (acct) {
      raw[acct].positions = (raw[acct].positions || []).filter(function (p) {
        return p && isValidTicker(p.ticker);
      }).map(function (p) {
        return {
          ticker: p.ticker.trim().toUpperCase(),
          shares: Number(p.shares) || 0,
          avgCost: Number(p.avgCost) || 0,
          daysToEarnings: p.daysToEarnings !== undefined ? Number(p.daysToEarnings) : 99
        };
      });
    });
    return raw;
  }

  function loadHoldings() {
    try {
      localStorage.removeItem("pre_holdings_v1");
      const saved = sanitizeHoldings(JSON.parse(localStorage.getItem(STORAGE_KEYS.holdings)));
      if (saved) return saved;
    } catch (e) {}
    return JSON.parse(JSON.stringify(DEFAULT_HOLDINGS));
  }

  function loadSelectedRulesets() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.rulesets));
      if (saved && typeof saved === "object") {
        return Object.assign({}, DEFAULT_RULESETS, saved);
      }
    } catch (e) {}
    return Object.assign({}, DEFAULT_RULESETS);
  }

  function loadFreezeLog() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.freezeLog));
      if (Array.isArray(saved)) return saved;
    } catch (e) {}
    return [];
  }

  function loadCachedQuotes() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.quotesCache));
      if (saved && typeof saved === "object") return saved;
    } catch (e) {}
    return {};
  }

  function persistHoldings() {
    localStorage.setItem(STORAGE_KEYS.holdings, JSON.stringify(state.holdings));
  }

  function persistSelectedRulesets() {
    localStorage.setItem(STORAGE_KEYS.rulesets, JSON.stringify(state.selectedRulesets));
  }

  function persistFreezeLog() {
    localStorage.setItem(STORAGE_KEYS.freezeLog, JSON.stringify(state.freezeLog));
  }

  function persistQuotes() {
    localStorage.setItem(STORAGE_KEYS.quotesCache, JSON.stringify(state.quotes));
  }

  function getActiveRuleset(acct) {
    const chosen = state.selectedRulesets[acct] || DEFAULT_RULESETS[acct];
    if (typeof resolveAccountRuleset === "function") {
      return resolveAccountRuleset(acct, chosen);
    }
    return chosen;
  }

  function loadConfigUI() {
    document.getElementById("cfg-finnhub").value = localStorage.getItem(STORAGE_KEYS.finnhub) || "";
    document.getElementById("cfg-twelve").value = localStorage.getItem(STORAGE_KEYS.twelve) || "";
    document.getElementById("cfg-sheetid").value = getSheetId();
    document.getElementById("cfg-clientid").value = localStorage.getItem(STORAGE_KEYS.clientId) || "";
  }

  function saveConfig() {
    const fh = document.getElementById("cfg-finnhub").value.trim();
    const td = document.getElementById("cfg-twelve").value.trim();
    const sid = extractSheetId(document.getElementById("cfg-sheetid").value);
    const cid = document.getElementById("cfg-clientid").value.trim();

    localStorage.setItem(STORAGE_KEYS.finnhub, fh);
    localStorage.setItem(STORAGE_KEYS.twelve, td);
    localStorage.setItem(STORAGE_KEYS.sheetId, sid);
    localStorage.setItem(STORAGE_KEYS.clientId, cid);
    document.getElementById("cfg-sheetid").value = sid;
    setStatus("API keys & Spreadsheet ID saved locally.");
  }

  function getRedirectUri() {
    return window.location.origin + window.location.pathname;
  }

  function copyRedirectUri() {
    const uri = getRedirectUri();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(uri).then(function () {
        setStatus("Copied Redirect URI: " + uri);
      }).catch(function () {
        setStatus("Redirect URI: " + uri);
      });
    } else {
      setStatus("Redirect URI: " + uri);
    }
  }

  function getAllTickers() {
    const set = new Set(["SPY", "QQQ", "GLD", "DBMF", "BTAL", "SGOV", "VMFXX", "RYZ", "GNRC", "CRWD", "MU", "TTMI"]);
    ACCOUNT_ORDER.forEach(function (acct) {
      (state.holdings[acct].positions || []).forEach(function (p) {
        const sym = (p.ticker || "").trim().toUpperCase();
        if (isValidTicker(sym)) set.add(sym);
      });
    });
    return Array.from(set);
  }

  function getLivePrice(sym) {
    const s = (sym || "").toUpperCase();
    if (s === "VMFXX" || s === "CASH") return 1.0;
    if (state.quotes[s] && state.quotes[s].c > 0) return state.quotes[s].c;
    return 0;
  }

  function getDisplayPrice(sym, avgCost) {
    const live = getLivePrice(sym);
    if (live > 0) return { price: live, isLive: true };
    const s = (sym || "").toUpperCase();
    if (s === "SGOV") return { price: 100.4, isLive: false };
    if (avgCost > 0) return { price: Number(avgCost), isLive: false };
    return { price: 0, isLive: false };
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  async function fetchFinnhubQuotes(tickers, apiKey) {
    const symbols = tickers.filter(function (t) { return t !== "VMFXX"; });
    let okCount = 0;
    let firstError = "";

    for (let i = 0; i < symbols.length; i += 4) {
      const batch = symbols.slice(i, i + 4);
      const tasks = batch.map(async function (sym) {
        const url = ENDPOINTS.finnhubQuote +
          "?symbol=" + encodeURIComponent(sym) +
          "&token=" + encodeURIComponent(apiKey) +
          "&_=" + Date.now();
        try {
          const res = await fetch(url, { cache: "no-store" });
          if (!res.ok) {
            if (!firstError) firstError = sym + " HTTP " + res.status;
            return;
          }
          const data = await res.json();
          if (data && data.error) {
            if (!firstError) firstError = data.error;
            return;
          }
          if (data && typeof data.c === "number" && data.c > 0) {
            state.quotes[sym] = { c: data.c, pc: data.pc || data.c };
            okCount++;
          } else if (!firstError) {
            firstError = sym + " returned 0";
          }
        } catch (e) {
          if (!firstError) firstError = sym + " network error";
        }
      });
      await Promise.all(tasks);
      if (i + 4 < symbols.length) {
        await sleep(350);
      }
    }

    state.quotes.VMFXX = { c: 1.0, pc: 1.0 };
    if (state.quotes.SPY && state.quotes.SPY.c > 0) {
      state.spy.price = state.quotes.SPY.c;
      state.spy.prevClose = state.quotes.SPY.pc;
    }
    persistQuotes();
    return { okCount: okCount, total: symbols.length, firstError: firstError };
  }

  async function fetchTwelveDataIndicators(tickers, apiKey) {
    const cacheKey = "ind_cache_" + todayKey();
    try {
      const cached = JSON.parse(localStorage.getItem(cacheKey));
      if (cached && cached.smas && Object.keys(cached.smas).length > 0 && cached.spy200) {
        state.smas = cached.smas;
        state.atrs = cached.atrs || {};
        state.spy.sma200 = cached.spy200;
        return "cached";
      }
    } catch (e) {}

    const querySyms = tickers.filter(function (t) { return t !== "VMFXX" && t !== "SGOV"; });
    const batchStr = querySyms.join(",");

    async function pullEndpoint(endpointUrl, symbols, period, fieldName) {
      const url = endpointUrl +
        "?symbol=" + encodeURIComponent(symbols) +
        "&interval=1day&time_period=" + period +
        "&outputsize=1&apikey=" + encodeURIComponent(apiKey);
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) return {};
      const data = await res.json();
      const out = {};
      if (data && data.values && data.values[0]) {
        out[symbols] = parseFloat(data.values[0][fieldName]);
      } else if (data && typeof data === "object") {
        Object.keys(data).forEach(function (k) {
          if (data[k] && data[k].values && data[k].values[0]) {
            out[k] = parseFloat(data[k].values[0][fieldName]);
          }
        });
      }
      return out;
    }

    const [sma20Map, sma50Map, atr14Map, spy200Map] = await Promise.all([
      pullEndpoint(ENDPOINTS.twelveSma, batchStr, 20, "sma"),
      pullEndpoint(ENDPOINTS.twelveSma, batchStr, 50, "sma"),
      pullEndpoint(ENDPOINTS.twelveAtr, batchStr, 14, "atr"),
      pullEndpoint(ENDPOINTS.twelveSma, "SPY", 200, "sma")
    ]);

    querySyms.forEach(function (sym) {
      state.smas[sym] = {
        sma20: sma20Map[sym] || null,
        sma50: sma50Map[sym] || null
      };
      state.atrs[sym] = atr14Map[sym] || null;
    });
    if (spy200Map.SPY) state.spy.sma200 = spy200Map.SPY;

    if (Object.keys(state.smas).length > 0 || state.spy.sma200) {
      localStorage.setItem(cacheKey, JSON.stringify({
        smas: state.smas,
        atrs: state.atrs,
        spy200: state.spy.sma200
      }));
    }
    return "fresh";
  }

  async function refreshQuotes() {
    const fhInput = document.getElementById("cfg-finnhub").value.trim();
    const tdInput = document.getElementById("cfg-twelve").value.trim();
    if (fhInput) localStorage.setItem(STORAGE_KEYS.finnhub, fhInput);
    if (tdInput) localStorage.setItem(STORAGE_KEYS.twelve, tdInput);

    const fhKey = fhInput || localStorage.getItem(STORAGE_KEYS.finnhub) || "";
    const tdKey = tdInput || localStorage.getItem(STORAGE_KEYS.twelve) || "";
    if (!fhKey) {
      setStatus("Missing Finnhub API key in Config.");
      document.getElementById("details-config").open = true;
      return;
    }
    setStatus("Fetching live Finnhub quotes & Twelve Data SMAs/ATRs...");
    const tickers = getAllTickers();
    try {
      const qRes = await fetchFinnhubQuotes(tickers, fhKey);
      let smaMode = "skipped (no Twelve Data key)";
      if (tdKey) {
        smaMode = await fetchTwelveDataIndicators(tickers, tdKey);
      }
      const nowTime = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      state.asOf = todayKey() + " " + nowTime;

      if (qRes.okCount === 0) {
        renderAll();
        setStatus("Quotes failed (" + (qRes.firstError || "check Finnhub key") + ").");
      } else {
        if (state.lastAudit) {
          evaluatePortfolio();
        } else {
          renderAll();
        }
        setStatus("Updated " + qRes.okCount + "/" + qRes.total + " live quotes (" + nowTime + "), SMAs/ATRs: " + smaMode + ".");
      }
    } catch (err) {
      setStatus("Quote error: " + (err.message || err));
    }
  }

  function deriveMarketRegime() {
    const spyPx = state.spy.price || 0;
    const spy200 = state.spy.sma200 || 0;
    let diffPct = 0;
    if (spyPx > 0 && spy200 > 0) {
      diffPct = ((spyPx - spy200) / spy200) * 100;
    }

    const isCb10 = diffPct < -10.0;
    const isCb3 = diffPct < -3.0;
    const isBear = diffPct < -1.5;
    const isBull = diffPct > 1.5;

    let regime = "CAUTION_50";
    let postureBox = "50/50";
    let regimeLabel = "STATE 2 CAUTION";

    if (isCb10 || isBear) {
      regime = "BEAR_0";
      postureBox = "0/100";
      regimeLabel = isCb10 ? "STATE 3 DEEP BEAR" : "STATE 3 BEAR";
    } else if (isBull) {
      regime = "BULL_100";
      postureBox = "100/0";
      regimeLabel = "STATE 1 BULL";
    }

    return {
      regime: regime,
      postureBox: postureBox,
      regimeLabel: regimeLabel,
      vix: 18.0,
      gates: {
        bull: isBull ? "ACTIVE" : "CLEAR",
        bear: isBear ? "TRIPPED" : "CLEAR",
        caution: (!isBull && !isBear) ? "ACTIVE" : "CLEAR",
        cb3: isCb3 ? "TRIPPED" : "CLEAR",
        cb10: isCb10 ? "TRIPPED" : "CLEAR"
      }
    };
  }

  function buildShadowAntiBiasNote(rs, sym, delta) {
    if (rs === "APEX-Lite-v2.4") {
      if (sym === "DBMF" || sym === "SGOV" || sym === "VMFXX" || sym === "GLD") {
        return "Shadow Apr-1: Compare 25% DBMF / 25% GLD / 50% SGOV vs 50/50";
      }
      return "3.0x ATR / 2.0 VIX hyst locked thru 2027-03-31";
    }
    if (rs === "Apex-Breakout-V2.3") {
      return "Shadow Apr-1: Log T-5 vs T-3 earnings blackout & 3.0x ATR";
    }
    if (rs === "Apex-Sim-V4.4") {
      return "Shadow Apr-1: Compare 2.5x ATR stop vs -6.5% GTC";
    }
    if (rs === "T4-Master-V1.2") {
      return "Shadow Apr-1: Track DBMF/SGOV/BTAL split spread friction";
    }
    return "Frozen baseline benchmark";
  }

  function evaluatePortfolio() {
    if (typeof evaluateAccountTickets !== "function") {
      setStatus("rules.js not loaded yet.");
      return;
    }

    const missingQuotes = [];
    ACCOUNT_ORDER.forEach(function (acct) {
      (state.holdings[acct].positions || []).forEach(function (p) {
        const sym = (p.ticker || "").toUpperCase();
        if (sym === "VMFXX" || sym === "CASH") return;
        const px = getLivePrice(sym);
        if (!(px > 0) && missingQuotes.indexOf(sym) === -1) {
          missingQuotes.push(sym);
        }
      });
    });

    if (missingQuotes.length > 0) {
      setStatus("Eval blocked: missing live quotes for " + missingQuotes.join(", ") + ". Tap Quotes first.");
      return;
    }

    const mkt = deriveMarketRegime();
    const trackingStats = {};
    Object.keys(state.smas).forEach(function (sym) {
      trackingStats[sym] = {
        sma20: state.smas[sym].sma20 || 0,
        sma50: state.smas[sym].sma50 || 0,
        atr14: state.atrs[sym] || 0
      };
    });

    const accountsResult = {};
    const summaryParts = [];
    const dateStr = todayKey();
    const newFreezeEntries = [];

    ACCOUNT_ORDER.forEach(function (acct) {
      const h = state.holdings[acct];
      const rs = getActiveRuleset(acct);
      const rows = (h.positions || []).map(function (p, idx) {
        const sym = p.ticker.toUpperCase();
        return {
          ticker: sym,
          shares: Number(p.shares) || 0,
          avgCost: Number(p.avgCost) || 0,
          highWater: Math.max(Number(p.avgCost) || 0, getLivePrice(sym)),
          price: getLivePrice(sym),
          cash: idx === 0 ? (Number(h.cash) || 0) : 0,
          daysToEarnings: p.daysToEarnings !== undefined ? p.daysToEarnings : 99
        };
      });

      const evalOut = evaluateAccountTickets(rows, acct, rs, { regime: mkt.regime, vix: mkt.vix }, trackingStats);
      const orders = evalOut.tickets.map(function (t) {
        const hasExitFlag = t.flags && t.flags.length > 0;
        const note = t.flags && t.flags.length > 0 ? t.flags.join(" | ") : "";

        if (t.delta !== 0 || hasExitFlag) {
          const actionLabel = t.delta > 0 ? "BUY +" + t.delta : (t.delta < 0 ? "SELL " + t.delta : "EXIT FLAG");
          newFreezeEntries.push({
            id: dateStr + "_" + acct + "_" + t.ticker,
            date: dateStr,
            account: acct,
            ruleset: rs,
            posture: mkt.postureBox,
            ticker: t.ticker,
            action: actionLabel,
            signalPrice: t.price,
            limitBuy: t.delta > 0 ? t.limitBuy : 0,
            gapSkipCeil: t.delta > 0 ? t.gapSkipCeil : 0,
            actualFill: "",
            slippageBps: "",
            shadowNote: buildShadowAntiBiasNote(rs, t.ticker, t.delta)
          });
        }

        return {
          ticker: t.ticker,
          delta: t.delta,
          limitPrice: t.delta > 0 ? t.limitBuy : null,
          gapSkipCeil: t.delta > 0 ? t.gapSkipCeil : null,
          stopPrice: t.stopPrice > 0 && t.ticker !== "VMFXX" && t.ticker !== "SGOV" ? t.stopPrice : null,
          exitFlag: hasExitFlag,
          note: note
        };
      });

      accountsResult[acct] = {
        ruleset: rs,
        nav: evalOut.nav,
        orders: orders
      };

      const activeMoves = orders.filter(function (o) { return o.delta !== 0 || o.exitFlag; })
        .map(function (o) { return o.ticker + ":" + (o.delta > 0 ? "+" + o.delta : o.delta); });
      summaryParts.push(acct + "[" + rs + "]=" + (activeMoves.length ? activeMoves.join(",") : "HOLD"));
    });

    // Upsert today's signals into Q1 2027 Freeze Audit Log without overwriting existing fill prices
    newFreezeEntries.forEach(function (entry) {
      const existingIdx = state.freezeLog.findIndex(function (x) { return x.id === entry.id; });
      if (existingIdx !== -1) {
        entry.actualFill = state.freezeLog[existingIdx].actualFill;
        entry.slippageBps = state.freezeLog[existingIdx].slippageBps;
        state.freezeLog[existingIdx] = entry;
      } else {
        state.freezeLog.unshift(entry);
      }
    });
    persistFreezeLog();

    state.lastAudit = {
      postureBox: mkt.postureBox,
      regimeLabel: mkt.regimeLabel,
      gates: mkt.gates,
      accounts: accountsResult,
      summaryText: summaryParts.join(" | ")
    };

    renderAll();
    renderEvalPanel(state.lastAudit);
    setStatus("Action columns & Q1 Freeze Log updated (" + mkt.regimeLabel + " " + mkt.postureBox + ").");
  }

  function renderEvalPanel(audit) {
    const box = document.getElementById("eval-box");
    const badge = document.getElementById("audit-summary-badge");
    if (!audit) return;
    if (badge) {
      badge.textContent = audit.postureBox + " | " + audit.regimeLabel;
      badge.className = audit.postureBox === "100/0" ? "badge-trip" : "badge-ok";
    }
    const lines = [];
    ACCOUNT_ORDER.forEach(function (acct) {
      const res = audit.accounts[acct];
      if (!res) return;
      lines.push('<div class="eval-acct-block">');
      lines.push('<div class="eval-line"><strong>' + acct + ' (' + res.ruleset + ')</strong><span>NAV: $' + res.nav.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '</span></div>');
      res.orders.forEach(function (o) {
        const dClass = o.delta > 0 ? "delta-pos" : (o.delta < 0 ? "delta-neg" : "delta-zero");
        const dText = o.delta > 0 ? "+" + o.delta : String(o.delta);
        const limTxt = o.limitPrice ? ' <span class="limit-green">LMT $' + o.limitPrice.toFixed(2) + '</span>' : "";
        const skipTxt = o.gapSkipCeil ? ' <span class="ceil-red">SKP $' + o.gapSkipCeil.toFixed(2) + '</span>' : "";
        const stopTxt = o.stopPrice ? ' <span class="flag-warn">STP $' + o.stopPrice.toFixed(2) + '</span>' : "";
        const flagTxt = o.exitFlag ? ' <span class="flag-warn">' + o.note + '</span>' : "";
        lines.push(
          '<div class="eval-line">' +
            '<span>' + o.ticker + flagTxt + '</span>' +
            '<span><span class="' + dClass + '">' + dText + '</span>' + limTxt + skipTxt + stopTxt + '</span>' +
          '</div>'
        );
      });
      lines.push('</div>');
    });
    box.innerHTML = lines.join("");
  }

  function updatePostureUI(audit) {
    const boxes = ["p-100", "p-75", "p-50", "p-25", "p-0"];
    const map = { "100/0": "p-100", "75/25": "p-75", "50/50": "p-50", "25/75": "p-25", "0/100": "p-0" };
    boxes.forEach(function (id) {
      const el = document.getElementById(id);
      if (el) el.classList.remove("active-bull", "active-bear");
    });
    const activeBox = audit ? audit.postureBox : "50/50";
    const activeId = map[activeBox] || "p-50";
    const isBull = activeBox === "100/0";
    const targetBox = document.getElementById(activeId);
    if (targetBox) targetBox.classList.add(isBull ? "active-bull" : "active-bear");

    const dateEl = document.getElementById("eval-date");
    if (dateEl) {
      dateEl.textContent = state.asOf;
      dateEl.className = isBull ? "date-red" : "date-cyan";
    }

    const regPill = document.getElementById("regime-pill");
    if (regPill) {
      regPill.textContent = audit ? audit.regimeLabel : "STATE 2 CAUTION";
      regPill.className = isBull ? "badge-trip" : "badge-ok";
    }

    const spyBadge = document.getElementById("spy-badge");
    if (spyBadge) {
      const sp = state.spy.price ? "$" + state.spy.price.toFixed(2) : "--";
      const s2 = state.spy.sma200 ? "$" + state.spy.sma200.toFixed(2) : "--";
      spyBadge.textContent = "SPY: " + sp + " | 200D: " + s2;
    }

    if (audit && audit.gates) {
      setGateBadge("g-bull", audit.gates.bull);
      setGateBadge("g-bear", audit.gates.bear);
      setGateBadge("g-buf", audit.gates.caution);
      setGateBadge("g-cb3", audit.gates.cb3);
      setGateBadge("g-cb10", audit.gates.cb10);
    }
  }

  function setGateBadge(id, status) {
    const el = document.getElementById(id);
    if (!el) return;
    if (status === "TRIPPED" || status === "ACTIVE") {
      el.textContent = status;
      el.className = "badge-trip";
    } else if (status === "CLEAR" || status === "PASS") {
      el.textContent = status;
      el.className = "badge-ok";
    } else {
      el.textContent = status || "--";
      el.className = "badge-muted";
    }
  }

  function renderSmaTracking() {
    const list = document.getElementById("ticker-tracking-list");
    if (!list) return;
    const keys = Object.keys(state.smas);
    if (!keys.length) return;
    list.innerHTML = keys.sort().map(function (sym) {
      const livePx = getLivePrice(sym);
      const s20 = state.smas[sym].sma20;
      const s50 = state.smas[sym].sma50;
      const atr = state.atrs[sym];
      const below20 = livePx > 0 && s20 && livePx < s20;
      const cls = below20 ? "badge-trip" : "badge-ok";
      const s20Str = s20 ? s20.toFixed(2) : "--";
      const s50Str = s50 ? s50.toFixed(2) : "--";
      const atrStr = atr ? atr.toFixed(2) : "--";
      const pxStr = livePx > 0 ? "$" + livePx.toFixed(2) : "--";
      return '<div class="gate-row"><span><strong>' + sym + '</strong> (' + pxStr + ')</span><span class="' + cls + '">20D: ' + s20Str + ' | 50D: ' + s50Str + ' | ATR: ' + atrStr + '</span></div>';
    }).join("");
  }

  function renderRulesetOptions(selectedId) {
    const catalog = (typeof RULESET_CATALOG !== "undefined") ? RULESET_CATALOG : {
      "APEX-Lite-v2.4": { label: "APEX-Lite v2.4 (Core Production)" },
      "APEX-Lite-v2.2": { label: "APEX-Lite v2.2 (Cash Sweep Benchmark)" },
      "Apex-Breakout-V2.3": { label: "Apex-Breakout V2.3 (Stage-2 Satellite)" },
      "Apex-Sim-V4.4": { label: "Apex-Sim V4.4 (2P Sector ETP)" },
      "T4-Master-V1.2": { label: "T4 Master V1.2 (Crisis-Alpha 2P)" }
    };
    return Object.keys(catalog).map(function (id) {
      const sel = id === selectedId ? " selected" : "";
      return '<option value="' + id + '"' + sel + '>' + catalog[id].label + '</option>';
    }).join("");
  }

  function renderAccounts() {
    const container = document.getElementById("accounts-container");
    if (!container) return;

    const html = ACCOUNT_ORDER.map(function (acct) {
      const data = state.holdings[acct];
      const rulesetName = getActiveRuleset(acct);
      const auditAcct = state.lastAudit && state.lastAudit.accounts ? state.lastAudit.accounts[acct] : null;
      const orderMap = {};
      if (auditAcct && auditAcct.orders) {
        auditAcct.orders.forEach(function (o) { orderMap[o.ticker] = o; });
      }

      let posTotal = 0;
      const rows = (data.positions || []).map(function (pos, idx) {
        const isMoneyMkt = sym === "VMFXX" || sym === "CASH";
        const valText = isMoneyMkt
        ? "$" + val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : "$" + val.toLocaleString("en-US", { maximumFractionDigits: 0 });
        const sym = (pos.ticker || "").toUpperCase();
        const shs = Number(pos.shares) || 0;
        const avg = Number(pos.avgCost) || 0;
        const pxObj = getDisplayPrice(sym, avg);
        const px = pxObj.price;
        const val = shs * px;
        posTotal += val;

        if (state.editMode) {
          return (
            "<tr>" +
              '<td><input class="edit-sym" data-acct="' + acct + '" data-idx="' + idx + '" data-field="ticker" value="' + sym + '"></td>' +
              '<td class="num"><input class="edit-num" type="number" step="any" data-acct="' + acct + '" data-idx="' + idx + '" data-field="shares" value="' + shs + '"></td>' +
              '<td class="num"><input class="edit-num" type="number" step="0.01" data-acct="' + acct + '" data-idx="' + idx + '" data-field="avgCost" value="' + avg + '"></td>' +
              '<td class="num"><button type="button" class="btn-del" data-acct="' + acct + '" data-idx="' + idx + '">✕</button></td>' +
            "</tr>"
          );
        }

        const ord = orderMap[sym];
        const delta = ord ? ord.delta : 0;
        const dClass = delta > 0 ? "delta-pos" : (delta < 0 ? "delta-neg" : "delta-zero");
        const dText = ord ? (delta > 0 ? "+" + delta : String(delta)) : "--";
        const s20 = state.smas[sym] ? state.smas[sym].sma20 : null;
        const warnTag = (px > 0 && s20 && px < s20 && sym !== "SGOV" && sym !== "VMFXX") ? '<span class="flag-warn">&lt;20D</span>' : "";
        const avgHtml = avg > 0 && sym !== "VMFXX" ? '<div style="font-size:0.76rem;color:var(--muted);">Avg $' + avg.toFixed(2) + '</div>' : "";
        const pxSubHtml = !pxObj.isLive && sym !== "VMFXX" && sym !== "SGOV"
          ? '<div style="font-size:0.72rem;color:var(--warn);">Cost Basis</div>'
          : "";
        const lmtHtml = ord && ord.limitPrice ? '<div class="limit-green">LMT $' + ord.limitPrice.toFixed(2) + '</div>' : "";
        const skipHtml = ord && ord.gapSkipCeil ? '<div class="ceil-red" style="font-size:0.72rem;">SKP $' + ord.gapSkipCeil.toFixed(2) + '</div>' : "";
        const stopHtml = ord && ord.stopPrice ? '<div style="font-size:0.74rem;color:var(--warn);">STP $' + ord.stopPrice.toFixed(2) + '</div>' : "";

        return (
          "<tr>" +
            '<td class="ticker">' + sym + warnTag + avgHtml + '</td>' +
            '<td class="num">' + shs + '</td>' +
            '<td class="num">$' + px.toFixed(2) + pxSubHtml + '</td>' +
            '<td class="num">$' + val.toLocaleString("en-US", { maximumFractionDigits: 0 }) + '</td>' +
            '<td class="num"><span class="' + dClass + '">' + dText + '</span>' + lmtHtml + skipHtml + stopHtml + '</td>' +
          "</tr>"
        );
      }).join("");

      const cashVal = Number(data.cash) || 0;
      const nav = posTotal + cashVal;

      const headCols = state.editMode
        ? '<tr><th>Ticker</th><th class="num">Shares</th><th class="num">Avg Cost</th><th class="num">Del</th></tr>'
        : '<tr><th>Ticker</th><th class="num">Shs</th><th class="num">Price</th><th class="num">Value</th><th class="num">Action</th></tr>';

      const cashHtml = state.editMode
        ? '<div class="cash-bar"><span>Cash Balance ($)</span><input class="edit-cash" type="number" step="0.01" data-acct="' + acct + '" value="' + cashVal.toFixed(2) + '"></div>' +
          '<button type="button" class="btn-add-row" data-acct="' + acct + '">+ Add Ticker Row</button>'
        : '<div class="cash-bar"><span>Uninvested Cash</span><span>$' + cashVal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '</span></div>';

      const rsSelectHtml = '<select class="rs-select" data-acct="' + acct + '" style="background:var(--bg);color:var(--accent);border:1px solid var(--border);border-radius:4px;padding:2px 6px;font-size:0.78rem;font-weight:700;">' +
        renderRulesetOptions(rulesetName) + '</select>';

      return (
        '<div class="acct-card">' +
          '<div class="acct-header">' +
            '<span class="acct-title">' + acct + '</span>' +
            '<span class="acct-nav">$' + nav.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '</span>' +
          '</div>' +
          '<div class="acct-sub"><span>' + rsSelectHtml + '</span><span>Positions: ' + data.positions.length + '</span></div>' +
          '<table><thead>' + headCols + '</thead><tbody>' + rows + '</tbody></table>' +
          cashHtml +
        '</div>'
      );
    }).join("");

    container.innerHTML = html;
    bindTableEvents();
  }

  function renderFreezeAuditLog() {
    let section = document.getElementById("freeze-log-section");
    if (!section) {
      const parent = document.getElementById("accounts-container");
      if (!parent || !parent.parentNode) return;
      section = document.createElement("details");
      section.id = "freeze-log-section";
      section.style.cssText = "background:var(--card);border:1px solid var(--border);border-radius:10px;padding:10px;margin-top:12px;";
      parent.parentNode.insertBefore(section, parent.nextSibling);
    }

    const totalEntries = state.freezeLog.length;
    const rowsHtml = state.freezeLog.map(function (entry, idx) {
      const fillVal = entry.actualFill !== "" && entry.actualFill !== undefined ? entry.actualFill : "";
      const slipStr = entry.slippageBps !== "" && entry.slippageBps !== undefined
        ? (Number(entry.slippageBps) > 0 ? "+" : "") + Number(entry.slippageBps).toFixed(1) + " bps"
        : "--";
      const slipColor = Number(entry.slippageBps) > 10 ? "var(--neg)" : "var(--pos)";

      return (
        "<tr>" +
          "<td>" + entry.date + "<div style='font-size:0.72rem;color:var(--muted);'>" + entry.account + "</div></td>" +
          "<td><strong>" + entry.ticker + "</strong><div style='font-size:0.72rem;color:var(--accent);'>" + entry.action + "</div></td>" +
          "<td class='num'>$" + Number(entry.signalPrice).toFixed(2) + "</td>" +
          "<td class='num'><input class='freeze-fill-inp' type='text' placeholder='Fill / SKIP' data-idx='" + idx + "' value='" + fillVal + "' style='width:68px;background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:4px;padding:2px 4px;text-align:right;font-size:0.78rem;'></td>" +
          "<td class='num' style='color:" + slipColor + ";font-weight:700;'>" + slipStr + "</td>" +
        "</tr>" +
        "<tr><td colspan='5' style='font-size:0.72rem;color:var(--muted);padding-top:0;padding-bottom:6px;border-bottom:1px solid var(--border);'>" + entry.shadowNote + "</td></tr>"
      );
    }).join("");

    const bodyHtml = totalEntries > 0
      ? '<div style="overflow-x:auto;margin-top:8px;"><table><thead><tr><th>Date/Acct</th><th>Signal</th><th class="num">Sig Px</th><th class="num">Fill Px</th><th class="num">Slip</th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div>'
      : '<div style="font-size:0.8rem;color:var(--muted);margin-top:8px;">No freeze signals logged yet. Tap ⚡ Eval to record timestamped signals prior to execution.</div>';

    section.innerHTML =
      '<summary style="cursor:pointer;font-weight:700;font-size:0.9rem;display:flex;justify-content:space-between;align-items:center;">' +
        '<span>🧊 Q1 2027 Freeze Audit Log (thru 2027-03-31)</span>' +
        '<span class="badge-ok">' + totalEntries + ' Logged</span>' +
      '</summary>' +
      '<div style="display:flex;gap:6px;margin-top:8px;">' +
        '<button type="button" id="btn-export-freeze-csv" style="flex:1;padding:6px;font-size:0.78rem;">⬇ Export CSV</button>' +
        '<button type="button" id="btn-clear-freeze-log" style="padding:6px 10px;font-size:0.78rem;">Clear</button>' +
      '</div>' +
      bodyHtml;

    bindFreezeLogEvents();
  }

  function bindFreezeLogEvents() {
    document.querySelectorAll(".freeze-fill-inp").forEach(function (inp) {
      inp.addEventListener("change", function (e) {
        const idx = Number(e.target.getAttribute("data-idx"));
        const entry = state.freezeLog[idx];
        if (!entry) return;
        const raw = e.target.value.trim().toUpperCase();
        entry.actualFill = raw;

        const fillNum = parseFloat(raw);
        if (!isNaN(fillNum) && fillNum > 0 && entry.signalPrice > 0) {
          const isBuy = entry.action.indexOf("BUY") !== -1;
          const diff = isBuy ? (fillNum - entry.signalPrice) : (entry.signalPrice - fillNum);
          entry.slippageBps = (diff / entry.signalPrice) * 10000;
        } else {
          entry.slippageBps = "";
        }
        persistFreezeLog();
        renderFreezeAuditLog();
      });
    });

    const btnCsv = document.getElementById("btn-export-freeze-csv");
    if (btnCsv) {
      btnCsv.addEventListener("click", exportFreezeLogCsv);
    }

    const btnClr = document.getElementById("btn-clear-freeze-log");
    if (btnClr) {
      btnClr.addEventListener("click", function () {
        state.freezeLog = [];
        persistFreezeLog();
        renderFreezeAuditLog();
        setStatus("Q1 2027 Freeze Audit Log cleared.");
      });
    }
  }

  function exportFreezeLogCsv() {
    if (!state.freezeLog.length) {
      setStatus("Freeze Audit Log is empty.");
      return;
    }
    const headers = ["Date", "Account", "Ruleset", "Posture", "Ticker", "Action", "SignalPrice", "LimitBuy", "GapSkipCeil", "ActualFill", "SlippageBps", "ShadowAntiBiasNote"];
    const lines = [headers.join(",")];
    state.freezeLog.forEach(function (r) {
      const row = [
        r.date,
        r.account,
        r.ruleset,
        r.posture,
        r.ticker,
        '"' + (r.action || "") + '"',
        r.signalPrice || "",
        r.limitBuy ? Number(r.limitBuy).toFixed(2) : "",
        r.gapSkipCeil ? Number(r.gapSkipCeil).toFixed(2) : "",
        r.actualFill || "",
        r.slippageBps !== "" ? Number(r.slippageBps).toFixed(2) : "",
        '"' + (r.shadowNote || "").replace(/"/g, '""') + '"'
      ];
      lines.push(row.join(","));
    });

    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Q1_2027_Freeze_Audit_Log_" + todayKey() + ".csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    setStatus("Exported Q1 2027 Freeze Audit Log CSV.");
  }

  function bindTableEvents() {
    document.querySelectorAll(".rs-select").forEach(function (sel) {
      sel.addEventListener("change", function (e) {
        const acct = e.target.getAttribute("data-acct");
        state.selectedRulesets[acct] = e.target.value;
        persistSelectedRulesets();
        if (state.lastAudit) {
          evaluatePortfolio();
        } else {
          renderAccounts();
        }
        setStatus(acct + " ruleset set to " + e.target.value + ".");
      });
    });

    document.querySelectorAll(".edit-sym, .edit-num").forEach(function (inp) {
      inp.addEventListener("change", function (e) {
        const acct = e.target.getAttribute("data-acct");
        const idx = Number(e.target.getAttribute("data-idx"));
        const field = e.target.getAttribute("data-field");
        if (field === "ticker") {
          state.holdings[acct].positions[idx].ticker = e.target.value.trim().toUpperCase();
        } else if (field === "avgCost") {
          state.holdings[acct].positions[idx].avgCost = parseFloat(e.target.value) || 0;
        } else {
          state.holdings[acct].positions[idx].shares = parseFloat(e.target.value) || 0;
        }
        persistHoldings();
      });
    });

    document.querySelectorAll(".edit-cash").forEach(function (inp) {
      inp.addEventListener("change", function (e) {
        const acct = e.target.getAttribute("data-acct");
        state.holdings[acct].cash = parseFloat(e.target.value) || 0;
        persistHoldings();
      });
    });

    document.querySelectorAll(".btn-del").forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        const acct = e.target.getAttribute("data-acct");
        const idx = Number(e.target.getAttribute("data-idx"));
        state.holdings[acct].positions.splice(idx, 1);
        persistHoldings();
        renderAccounts();
      });
    });

    document.querySelectorAll(".btn-add-row").forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        const acct = e.target.getAttribute("data-acct");
        state.holdings[acct].positions.push({ ticker: "NEW", shares: 0, avgCost: 0, daysToEarnings: 99 });
        persistHoldings();
        renderAccounts();
      });
    });
  }

  function toggleEditMode() {
    state.editMode = !state.editMode;
    const btn = document.getElementById("btn-edit");
    if (btn) {
      btn.textContent = state.editMode ? "✓ Done" : "✎ Edit";
      btn.classList.toggle("primary", state.editMode);
    }
    renderAccounts();
    setStatus(state.editMode ? "Edit mode active (Ticker, Shares, Avg Cost). Tap Done when finished." : "Edits saved locally.");
  }

  function renderAll() {
    updatePostureUI(state.lastAudit);
    renderAccounts();
    renderSmaTracking();
    renderFreezeAuditLog();
  }

  function getValidToken() {
    const tok = localStorage.getItem(STORAGE_KEYS.oauthToken);
    const exp = Number(localStorage.getItem(STORAGE_KEYS.oauthExp) || 0);
    if (tok && Date.now() < exp - 30000) return tok;
    return null;
  }

  function startOAuthFlow(actionName) {
    const clientId = localStorage.getItem(STORAGE_KEYS.clientId) || "";
    const sheetId = getSheetId();
    if (!clientId || !sheetId) {
      setStatus("Enter Google Sheet ID & OAuth Client ID in Config first.");
      document.getElementById("details-config").open = true;
      return;
    }
    localStorage.setItem(STORAGE_KEYS.pendingAction, actionName);
    const authUrl = ENDPOINTS.googleOauth +
      "?client_id=" + encodeURIComponent(clientId) +
      "&redirect_uri=" + encodeURIComponent(getRedirectUri()) +
      "&response_type=token" +
      "&scope=" + encodeURIComponent(ENDPOINTS.sheetsScope) +
      "&include_granted_scopes=true" +
      "&prompt=consent";
    window.location.assign(authUrl);
  }

  function parseOAuthHash() {
    if (!window.location.hash || window.location.hash.indexOf("access_token=") === -1) return null;
    const params = new URLSearchParams(window.location.hash.substring(1));
    const token = params.get("access_token");
    const expiresIn = Number(params.get("expires_in") || 3600);
    if (token) {
      localStorage.setItem(STORAGE_KEYS.oauthToken, token);
      localStorage.setItem(STORAGE_KEYS.oauthExp, String(Date.now() + expiresIn * 1000));
      window.history.replaceState(null, "", getRedirectUri());
      return token;
    }
    return null;
  }

  function parseNum(val) {
    if (typeof val === "number") return val;
    const cleaned = String(val || "").replace(/[$,\s]/g, "");
    const n = parseFloat(cleaned);
    return isNaN(n) ? 0 : n;
  }

  async function syncFromSheet() {
    const token = getValidToken();
    if (!token) {
      startOAuthFlow("sync");
      return;
    }
    const sheetId = getSheetId();
    setStatus("Syncing Holdings!A2:G50 from Google Sheets...");
    try {
      const url = ENDPOINTS.sheetsApi + encodeURIComponent(sheetId) + "/values/Holdings!A2:G50";
      const res = await fetch(url, {
        headers: { Authorization: "Bearer " + token }
      });
      if (res.status === 401) {
        localStorage.removeItem(STORAGE_KEYS.oauthToken);
        startOAuthFlow("sync");
        return;
      }
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      const rows = data.values || [];
      if (!rows.length) {
        setStatus("Sheet Holdings!A2:G50 is empty.");
        return;
      }

      const rebuilt = {
        HAMTC: { cash: 0, positions: [] },
        Roth_IRA: { cash: 0, positions: [] },
        OE: { cash: 0, positions: [] }
      };

      rows.forEach(function (r) {
        const acct = normalizeAccountKey(r[0]);
        if (!acct || !rebuilt[acct]) return;

        const sheetRs = (r[1] || "").trim();
        if (sheetRs && typeof RULESET_CATALOG !== "undefined" && RULESET_CATALOG[sheetRs]) {
          state.selectedRulesets[acct] = sheetRs;
        }

        const ticker = (r[2] || "").trim().toUpperCase();
        const shares = parseNum(r[3]);
        const avgCost = parseNum(r[4]);
        const cashBal = parseNum(r[5]);

        if (cashBal > 0) {
          rebuilt[acct].cash = cashBal;
        }

        if (ticker === "CASH") {
          if (cashBal > 0) rebuilt[acct].cash = cashBal;
          else if (shares > 0) rebuilt[acct].cash = shares;
        } else if (isValidTicker(ticker)) {
          rebuilt[acct].positions.push({
            ticker: ticker,
            shares: shares,
            avgCost: avgCost,
            daysToEarnings: 99
          });
        }
      });

      state.holdings = rebuilt;
      persistHoldings();
      persistSelectedRulesets();
      renderAll();
      setStatus("Synced " + rows.length + " rows from Portfolio Ruleset Master.");
    } catch (err) {
      setStatus("Sync failed: " + (err.message || err));
    }
  }

  async function saveToSheet() {
    const token = getValidToken();
    if (!token) {
      startOAuthFlow("save");
      return;
    }
    const sheetId = getSheetId();
    setStatus("Saving Holdings, AuditLog & FreezeAuditLog to Google Sheets...");
    try {
      const dateStr = todayKey();
      const nowIso = new Date().toISOString();
      const holdingRows = [];

      ACCOUNT_ORDER.forEach(function (acct) {
        const h = state.holdings[acct];
        const rsName = getActiveRuleset(acct);
        const positions = h.positions || [];

        if (!positions.length) {
          holdingRows.push([acct, rsName, "CASH", 0, 1, +Number(h.cash || 0).toFixed(2), dateStr]);
          return;
        }

        positions.forEach(function (p, idx) {
          const cost = p.avgCost > 0 ? Number(p.avgCost) : getLivePrice(p.ticker);
          const rowCash = idx === 0 ? +Number(h.cash || 0).toFixed(2) : 0;
          holdingRows.push([acct, rsName, p.ticker, Number(p.shares) || 0, +cost.toFixed(2), rowCash, dateStr]);
        });
      });

      const clearUrl = ENDPOINTS.sheetsApi + encodeURIComponent(sheetId) + "/values/Holdings!A2:G50:clear";
      const clearRes = await fetch(clearUrl, {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }
      });
      if (clearRes.status === 401) {
        localStorage.removeItem(STORAGE_KEYS.oauthToken);
        startOAuthFlow("save");
        return;
      }

      const putUrl = ENDPOINTS.sheetsApi + encodeURIComponent(sheetId) + "/values/Holdings!A2:G50?valueInputOption=USER_ENTERED";
      const putRes = await fetch(putUrl, {
        method: "PUT",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ values: holdingRows })
      });
      if (!putRes.ok) throw new Error("Holdings write HTTP " + putRes.status);

      const posture = state.lastAudit ? state.lastAudit.postureBox : "50/50";
      const regime = state.lastAudit ? state.lastAudit.regimeLabel : "UNRUN";
      const summary = state.lastAudit ? state.lastAudit.summaryText : "Manual snapshot save";
      const auditRow = [[nowIso, posture, regime, state.spy.price || "", state.spy.sma200 || "", summary]];

      const appendUrl = ENDPOINTS.sheetsApi + encodeURIComponent(sheetId) + "/values/AuditLog!A:F:append?valueInputOption=USER_ENTERED";
      await fetch(appendUrl, {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ values: auditRow })
      });

      // Also sync Q1 2027 Freeze Audit Log rows to FreezeAuditLog tab if entries exist
      if (state.freezeLog.length > 0) {
        const freezeRows = [
          ["Date", "Account", "Ruleset", "Posture", "Ticker", "Action", "SignalPrice", "LimitBuy", "GapSkipCeil", "ActualFill", "SlippageBps", "ShadowAntiBiasNote"]
        ];
        state.freezeLog.forEach(function (f) {
          freezeRows.push([
            f.date, f.account, f.ruleset, f.posture, f.ticker, f.action,
            f.signalPrice || "",
            f.limitBuy ? +Number(f.limitBuy).toFixed(2) : "",
            f.gapSkipCeil ? +Number(f.gapSkipCeil).toFixed(2) : "",
            f.actualFill || "",
            f.slippageBps !== "" ? +Number(f.slippageBps).toFixed(2) : "",
            f.shadowNote || ""
          ]);
        });
        const freezeUrl = ENDPOINTS.sheetsApi + encodeURIComponent(sheetId) + "/values/FreezeAuditLog!A1:L" + freezeRows.length + "?valueInputOption=USER_ENTERED";
        await fetch(freezeUrl, {
          method: "PUT",
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
          body: JSON.stringify({ values: freezeRows })
        });
      }

      setStatus("Saved Holdings, AuditLog & FreezeAuditLog to Google Sheets.");
    } catch (err) {
      setStatus("Save failed: " + (err.message || err));
    }
  }

  function init() {
    loadConfigUI();
    if (state.quotes.SPY && state.quotes.SPY.c > 0) {
      state.spy.price = state.quotes.SPY.c;
      state.spy.prevClose = state.quotes.SPY.pc;
    }
    renderAll();

    document.getElementById("btn-quotes")?.addEventListener("click", refreshQuotes);
    document.getElementById("btn-edit")?.addEventListener("click", toggleEditMode);
    document.getElementById("btn-eval")?.addEventListener("click", evaluatePortfolio);
    document.getElementById("btn-sync")?.addEventListener("click", syncFromSheet);
    document.getElementById("btn-save-all")?.addEventListener("click", saveToSheet);
    document.getElementById("btn-save-cfg")?.addEventListener("click", saveConfig);
    document.getElementById("btn-copy-uri")?.addEventListener("click", copyRedirectUri);

    const token = parseOAuthHash();
    const pending = localStorage.getItem(STORAGE_KEYS.pendingAction);
    if (token && pending) {
      localStorage.removeItem(STORAGE_KEYS.pendingAction);
      if (pending === "sync") syncFromSheet();
      if (pending === "save") saveToSheet();
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
