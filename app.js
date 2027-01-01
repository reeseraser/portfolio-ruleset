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
    acctRulesets: "pre_acct_rulesets_v1",
    freezeLog: "pre_q1_2027_freeze_log_v1",
    oauthToken: "pre_oauth_token",
    oauthExp: "pre_oauth_exp",
    pendingAction: "pre_pending_action"
  };

  const ACCOUNT_ORDER = ["HAMTC", "Roth_IRA", "OE"];
  const RULESET_LABELS = new Set([
    "V2.1-BREAKOUT", "APEX-LITE V2.3", "APEX-LITE-V2.3",
    "APEX-LITE-V2.4", "APEX-LITE-V2.2", "APEX-BREAKOUT-V2.3",
    "APEX-SIM-V4.4", "T4-MASTER-V1.2", "T3-LITE", "S2-CORE"
  ]);

  const DEFAULT_HOLDINGS = {
    HAMTC: {
      cash: 2232.51,
      positions: [
        { ticker: "RYZ", shares: 18, avgCost: 28.5 }
      ]
    },
    Roth_IRA: {
      cash: 0,
      positions: [
        { ticker: "QLYS", shares: 26, avgCost: 242 },
        { ticker: "TGTX", shares: 122, avgCost: 64.6 },
        { ticker: "VMFXX", shares: 16050.49, avgCost: 1 }
      ]
    },
    OE: {
      cash: 2486.4,
      positions: [
        { ticker: "QLYS", shares: 20, avgCost: 232.35 },
        { ticker: "TGTX", shares: 30, avgCost: 64.11 },
        { ticker: "SGOV", shares: 39, avgCost: 100.56 }
      ]
    }
  };

  const DEFAULT_ACCT_RULESETS = {
    HAMTC: "Apex-Breakout-V2.3",
    Roth_IRA: "APEX-Lite-v2.4",
    OE: "APEX-Lite-v2.4"
  };

  let state = {
    editMode: false,
    holdings: loadHoldings(),
    acctRulesets: loadAcctRulesets(),
    quotes: loadCachedQuotes(),
    smas: {},
    spy: { price: null, sma200: null, prevClose: null },
    asOf: "--",
    lastAudit: null,
    freezeLog: loadFreezeLog()
  };

  function escapeHtml(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function todayKey() {
    const d = new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    return yyyy + "-" + mm + "-" + dd;
  }

  function isMoneyMarket(sym) {
    const s = (sym || "").trim().toUpperCase();
    return s === "VMFXX" || s === "VFMXX" || s === "CASH";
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
        const sym = p.ticker.trim().toUpperCase() === "VFMXX" ? "VMFXX" : p.ticker.trim().toUpperCase();
        return {
          ticker: sym,
          shares: Number(p.shares) || 0,
          avgCost: isMoneyMarket(sym) ? 1.0 : (Number(p.avgCost) || 0)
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

  function loadAcctRulesets() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.acctRulesets));
      if (saved && typeof saved === "object") {
        return Object.assign({}, DEFAULT_ACCT_RULESETS, saved);
      }
    } catch (e) {}
    return Object.assign({}, DEFAULT_ACCT_RULESETS);
  }

  function loadCachedQuotes() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.quotesCache));
      if (saved && typeof saved === "object") return saved;
    } catch (e) {}
    return {};
  }

  function loadFreezeLog() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEYS.freezeLog));
      if (Array.isArray(saved)) return saved;
    } catch (e) {}
    return [];
  }

  function persistHoldings() {
    localStorage.setItem(STORAGE_KEYS.holdings, JSON.stringify(state.holdings));
  }

  function persistAcctRulesets() {
    localStorage.setItem(STORAGE_KEYS.acctRulesets, JSON.stringify(state.acctRulesets));
  }

  function persistQuotes() {
    localStorage.setItem(STORAGE_KEYS.quotesCache, JSON.stringify(state.quotes));
  }

  function persistFreezeLog() {
    localStorage.setItem(STORAGE_KEYS.freezeLog, JSON.stringify(state.freezeLog));
  }

  function loadConfigUI() {
    const fh = document.getElementById("cfg-finnhub");
    const td = document.getElementById("cfg-twelve");
    const sid = document.getElementById("cfg-sheetid");
    const cid = document.getElementById("cfg-clientid");
    if (fh) fh.value = localStorage.getItem(STORAGE_KEYS.finnhub) || "";
    if (td) td.value = localStorage.getItem(STORAGE_KEYS.twelve) || "";
    if (sid) sid.value = getSheetId();
    if (cid) cid.value = localStorage.getItem(STORAGE_KEYS.clientId) || "";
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
        if (isValidTicker(sym) && !isMoneyMarket(sym)) set.add(sym);
      });
    });
    return Array.from(set);
  }

  function getLivePrice(sym) {
    const s = (sym || "").trim().toUpperCase();
    if (isMoneyMarket(s)) return 1.0;
    if (state.quotes[s] && state.quotes[s].c > 0) return state.quotes[s].c;
    return 0;
  }

  function getDisplayPrice(sym, avgCost) {
    const s = (sym || "").trim().toUpperCase();
    if (isMoneyMarket(s)) return { price: 1.0, isLive: true };
    const live = getLivePrice(s);
    if (live > 0) return { price: live, isLive: true };
    if (s === "SGOV") return { price: 100.40, isLive: false };
    if (s === "DBMF") return { price: 30.73, isLive: false };
    if (s === "BTAL") return { price: 12.67, isLive: false };
    if (s === "GLD") return { price: 242.00, isLive: false };
    if (avgCost > 0) return { price: Number(avgCost), isLive: false };
    return { price: 0, isLive: false };
  }

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  async function fetchFinnhubQuotes(tickers, apiKey) {
    const symbols = tickers.filter(function (t) { return !isMoneyMarket(t); });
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

  async function fetchTwelveDataSmas(tickers, apiKey) {
    const cacheKey = "sma_atr_cache_" + todayKey();
    try {
      const cached = JSON.parse(localStorage.getItem(cacheKey));
      if (cached && cached.smas && Object.keys(cached.smas).length > 0 && cached.spy200) {
        state.smas = cached.smas;
        state.spy.sma200 = cached.spy200;
        return "cached";
      }
    } catch (e) {}

    const querySyms = tickers.filter(function (t) { return !isMoneyMarket(t) && t !== "SGOV"; });
    const batchStr = querySyms.join(",");

    async function pullIndicator(endpoint, symbols, period, fieldName) {
      const url = endpoint +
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
      pullIndicator(ENDPOINTS.twelveSma, batchStr, 20, "sma"),
      pullIndicator(ENDPOINTS.twelveSma, batchStr, 50, "sma"),
      pullIndicator(ENDPOINTS.twelveAtr, batchStr, 14, "atr"),
      pullIndicator(ENDPOINTS.twelveSma, "SPY", 200, "sma")
    ]);

    querySyms.forEach(function (sym) {
      state.smas[sym] = {
        sma20: sma20Map[sym] || null,
        sma50: sma50Map[sym] || null,
        atr14: atr14Map[sym] || null
      };
    });
    if (spy200Map.SPY) state.spy.sma200 = spy200Map.SPY;

    if (Object.keys(state.smas).length > 0 || state.spy.sma200) {
      localStorage.setItem(cacheKey, JSON.stringify({
        smas: state.smas,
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
      const cfg = document.getElementById("details-config");
      if (cfg) cfg.open = true;
      return;
    }
    setStatus("Fetching live Finnhub quotes & Twelve Data SMAs/ATR...");
    const tickers = getAllTickers();
    try {
      const qRes = await fetchFinnhubQuotes(tickers, fhKey);
      let smaMode = "skipped (no Twelve Data key)";
      if (tdKey) {
        smaMode = await fetchTwelveDataSmas(tickers, tdKey);
      }
      const nowTime = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      state.asOf = todayKey() + " " + nowTime;

      if (qRes.okCount === 0) {
        renderAll();
        setStatus("Quotes failed (" + (qRes.firstError || "check Finnhub key") + ").");
      } else {
        if (state.lastAudit) {
          evaluatePortfolio(false);
        } else {
          renderAll();
        }
        setStatus("Updated " + qRes.okCount + "/" + qRes.total + " live quotes (" + nowTime + "), Indicators: " + smaMode + ".");
      }
    } catch (err) {
      setStatus("Quote error: " + (err.message || err));
    }
  }

  function detectMacroRegime() {
    const spyPx = state.spy.price || 0;
    const sma200 = state.spy.sma200 || 0;
    const prevClose = state.spy.prevClose || spyPx;
    const dayDropPct = prevClose > 0 ? ((spyPx - prevClose) / prevClose) : 0;

    if (dayDropPct <= -0.03) {
      return { regime: "DEEP_BEAR_25", postureBox: "25/75", regimeLabel: "STATE 4 CB-3% TRIPPED", cb3: "TRIPPED", bull: "CLEAR", bear: "ACTIVE", caution: "ACTIVE" };
    }
    if (spyPx > 0 && sma200 > 0) {
      const diffPct = (spyPx - sma200) / sma200;
      if (diffPct >= 0.015) {
        return { regime: "BULL_100", postureBox: "100/0", regimeLabel: "STATE 1 BULL", cb3: "CLEAR", bull: "ACTIVE", bear: "CLEAR", caution: "CLEAR" };
      }
      if (diffPct <= -0.03) {
        return { regime: "BEAR_0", postureBox: "0/100", regimeLabel: "STATE 3 BEAR", cb3: "CLEAR", bull: "CLEAR", bear: "ACTIVE", caution: "CLEAR" };
      }
    }
    return { regime: "CAUTION_50", postureBox: "50/50", regimeLabel: "STATE 2 CAUTION", cb3: "CLEAR", bull: "CLEAR", bear: "CLEAR", caution: "ACTIVE" };
  }

  function evaluatePortfolio(appendFreezeLog) {
    if (typeof evaluateAccountTickets !== "function") {
      setStatus("Error: rules.js not loaded yet.");
      return;
    }

    try {
      const macro = detectMacroRegime();
      const auditAccounts = {};
      const summaryParts = [];
      const fallbackTickers = [];

      ACCOUNT_ORDER.forEach(function (acct) {
        const rsId = state.acctRulesets[acct] || DEFAULT_ACCT_RULESETS[acct];
        const h = state.holdings[acct];
        const positions = h.positions || [];

        const rows = positions.length > 0
          ? positions.map(function (p, idx) {
              const sym = p.ticker.toUpperCase();
              const pxObj = getDisplayPrice(sym, p.avgCost);
              if (!pxObj.isLive && !isMoneyMarket(sym) && fallbackTickers.indexOf(sym) === -1) {
                fallbackTickers.push(sym);
              }
              return {
                ticker: sym,
                shares: Number(p.shares) || 0,
                avgCost: isMoneyMarket(sym) ? 1.0 : (Number(p.avgCost) || 0),
                price: pxObj.price,
                cash: idx === 0 ? (Number(h.cash) || 0) : 0
              };
            })
          : [{
              ticker: "CASH",
              shares: Number(h.cash) || 0,
              avgCost: 1.0,
              price: 1.0,
              cash: 0
            }];

        const res = evaluateAccountTickets(
          rows,
          acct,
          rsId,
          { regime: macro.regime, quotes: state.quotes },
          state.smas
        );

        if (!res || !Array.isArray(res.tickets)) {
          throw new Error("Invalid return from rules.js for " + acct + " (" + rsId + ")");
        }

        auditAccounts[acct] = res;
        const activeMoves = res.tickets.filter(function (t) { return t.delta !== 0; }).map(function (t) {
          const isMM = isMoneyMarket(t.ticker);
          const dVal = isMM ? t.delta.toFixed(2) : String(t.delta);
          return t.ticker + " " + (t.delta > 0 ? "+" + dVal : dVal);
        });
        summaryParts.push(acct + "[" + rsId + "]: " + (activeMoves.length ? activeMoves.join(", ") : "HOLD"));
      });

      const result = {
        postureBox: macro.postureBox,
        regimeLabel: macro.regimeLabel,
        gates: {
          bull: macro.bull,
          bear: macro.bear,
          caution: macro.caution,
          cb3: macro.cb3,
          cb10: "CLEAR"
        },
        accounts: auditAccounts,
        summaryText: summaryParts.join(" | ")
      };

      state.lastAudit = result;
      if (appendFreezeLog !== false) {
        recordFreezeAuditEntries(result);
      }
      renderAll();
      renderEvalPanel(result);

      const fbNote = fallbackTickers.length > 0
        ? " (Fallback px: " + fallbackTickers.join(", ") + ")"
        : "";
      setStatus("Evaluated (" + result.regimeLabel + " " + result.postureBox + ")" + fbNote + ".");
    } catch (err) {
      setStatus("Eval Error: " + (err.message || err));
    }
  }

  function recordFreezeAuditEntries(audit) {
    const dateStamp = todayKey();
    ACCOUNT_ORDER.forEach(function (acct) {
      const res = audit.accounts[acct];
      if (!res) return;
      const note = res.ruleset.indexOf("Breakout") !== -1
        ? "Shadow: Check T-3 vs T-5 earnings exit"
        : "Shadow: Compare 25% GLD / 25% DBMF / 50% SGOV";

      res.tickets.forEach(function (t) {
        if (t.delta === 0 && (!t.flags || t.flags.length === 0)) return;
        const exists = state.freezeLog.some(function (entry) {
          return entry.date === dateStamp && entry.account === acct && entry.ticker === t.ticker && entry.ruleset === res.ruleset;
        });
        if (!exists) {
          state.freezeLog.unshift({
            date: dateStamp,
            account: acct,
            ruleset: res.ruleset,
            posture: audit.postureBox,
            ticker: t.ticker,
            delta: t.delta,
            signalPrice: Number(t.price.toFixed(2)),
            limitBuy: t.limitBuy ? Number(t.limitBuy.toFixed(2)) : "",
            gapSkipCeil: t.gapSkipCeil ? Number(t.gapSkipCeil.toFixed(2)) : "",
            actualFill: "",
            slippageBps: "",
            note: note
          });
        }
      });
    });
    persistFreezeLog();
  }

  function computeSlippageBps(entry) {
    const raw = String(entry.actualFill || "").trim().toUpperCase();
    if (!raw || raw === "SKIP" || raw === "SKIPPED") return raw ? "SKIPPED" : "";
    const fill = parseFloat(raw);
    const sig = parseFloat(entry.signalPrice);
    if (isNaN(fill) || isNaN(sig) || sig <= 0) return "";
    const dir = Number(entry.delta) < 0 ? -1 : 1;
    const bps = (((fill - sig) / sig) * 10000) * dir;
    return bps.toFixed(1) + " bps";
  }

  function renderFreezeLogPanel() {
    let panel = document.getElementById("freeze-log-panel");
    const container = document.getElementById("accounts-container");
    if (!container) return;

    if (!panel) {
      panel = document.createElement("details");
      panel.id = "freeze-log-panel";
      panel.className = "acct-card";
      panel.style.marginTop = "12px";
      container.parentNode.insertBefore(panel, container.nextSibling);
    }

    const rowsHtml = state.freezeLog.length === 0
      ? '<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:10px;">Tap ⚡ Eval to log Q1 2027 freeze signals before market open.</td></tr>'
      : state.freezeLog.slice(0, 25).map(function (item, idx) {
          const isMM = isMoneyMarket(item.ticker);
          const dClass = item.delta > 0 ? "delta-pos" : (item.delta < 0 ? "delta-neg" : "delta-zero");
          const dVal = isMM ? Number(item.delta).toFixed(2) : String(item.delta);
          const dText = item.delta > 0 ? "+" + dVal : dVal;
          const limTxt = item.limitBuy ? "LMT $" + Number(item.limitBuy).toFixed(2) : "--";
          const skpTxt = item.gapSkipCeil ? "<br><span style='color:#ff5252;font-size:0.72rem;'>SKP $" + Number(item.gapSkipCeil).toFixed(2) + "</span>" : "";
          return (
            "<tr>" +
              "<td>" + escapeHtml(item.date) + "<br><span style='font-size:0.72rem;color:var(--muted);'>" + escapeHtml(item.account) + "</span></td>" +
              "<td><strong>" + escapeHtml(item.ticker) + "</strong><br><span style='font-size:0.70rem;color:var(--muted);'>" + escapeHtml(item.ruleset) + "</span></td>" +
              '<td class="num"><span class="' + dClass + '">' + escapeHtml(dText) + "</span></td>" +
              '<td class="num">$' + Number(item.signalPrice).toFixed(2) + "</td>" +
              '<td class="num">' + limTxt + skpTxt + "</td>" +
              '<td class="num"><input class="freeze-fill-inp" data-idx="' + idx + '" placeholder="Fill/SKIP" value="' + escapeHtml(item.actualFill || "") + '" style="width:68px;padding:3px;font-size:0.78rem;text-align:right;background:#111827;color:#fff;border:1px solid #374151;border-radius:4px;"></td>' +
              '<td class="num">' + escapeHtml(item.slippageBps || "--") + "</td>" +
            "</tr>"
          );
        }).join("");

    panel.innerHTML =
      '<summary style="cursor:pointer;font-weight:700;padding:6px 2px;display:flex;justify-content:space-between;align-items:center;">' +
        '<span>🧊 Q1 2027 Freeze Audit Log (' + state.freezeLog.length + ')</span>' +
        '<span style="font-size:0.76rem;color:#38bdf8;">Freeze Thru 2027-03-31</span>' +
      "</summary>" +
      '<div style="margin-top:8px;">' +
        '<div style="display:flex;gap:8px;margin-bottom:8px;">' +
          '<button type="button" id="btn-export-freeze" style="padding:5px 10px;font-size:0.78rem;border-radius:6px;border:1px solid #374151;background:#1f2937;color:#e5e7eb;cursor:pointer;">⬇ Export CSV</button>' +
          '<button type="button" id="btn-clear-freeze" style="padding:5px 10px;font-size:0.78rem;border-radius:6px;border:1px solid #374151;background:#1f2937;color:#f87171;cursor:pointer;">✕ Clear Log</button>' +
        "</div>" +
        '<div style="overflow-x:auto;">' +
          '<table><thead><tr><th>Date/Acct</th><th>Ticker/Rule</th><th class="num">Delta</th><th class="num">Sig</th><th class="num">LMT/SKP</th><th class="num">Fill</th><th class="num">Slip</th></tr></thead>' +
          "<tbody>" + rowsHtml + "</tbody></table>" +
        "</div>" +
      "</div>";

    panel.querySelectorAll(".freeze-fill-inp").forEach(function (inp) {
      inp.addEventListener("change", function (e) {
        const idx = Number(e.target.getAttribute("data-idx"));
        state.freezeLog[idx].actualFill = e.target.value.trim();
        state.freezeLog[idx].slippageBps = computeSlippageBps(state.freezeLog[idx]);
        persistFreezeLog();
        renderFreezeLogPanel();
      });
    });

    const expBtn = document.getElementById("btn-export-freeze");
    if (expBtn) expBtn.addEventListener("click", exportFreezeLogCsv);

    const clrBtn = document.getElementById("btn-clear-freeze");
    if (clrBtn) {
      clrBtn.addEventListener("click", function () {
        state.freezeLog = [];
        persistFreezeLog();
        renderFreezeLogPanel();
        setStatus("Q1 2027 Freeze Audit Log cleared.");
      });
    }
  }

  function exportFreezeLogCsv() {
    const header = ["Date", "Account", "Ruleset", "Posture", "Ticker", "Delta", "SignalPrice", "LimitBuy", "GapSkipCeil", "ActualFill", "SlippageBps", "ShadowAntiBiasNote"];
    const lines = [header.join(",")];
    state.freezeLog.forEach(function (r) {
      lines.push([
        r.date, r.account, r.ruleset, r.posture, r.ticker, r.delta,
        r.signalPrice, r.limitBuy, r.gapSkipCeil, r.actualFill, r.slippageBps,
        '"' + String(r.note || "").replace(/"/g, '""') + '"'
      ].join(","));
    });
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "Q1_2027_Freeze_Audit_Log_" + todayKey() + ".csv";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setStatus("Exported Q1 2027 Freeze Audit Log CSV.");
  }

  function renderEvalPanel(audit) {
    const box = document.getElementById("eval-box");
    const badge = document.getElementById("audit-summary-badge");
    if (!audit || !box) return;
    if (badge) {
      badge.textContent = audit.postureBox + " | " + audit.regimeLabel;
      badge.className = audit.postureBox === "100/0" ? "badge-trip" : "badge-ok";
    }
    const lines = [];
    ACCOUNT_ORDER.forEach(function (acct) {
      const res = audit.accounts[acct];
      if (!res) return;
      lines.push('<div class="eval-acct-block">');
      lines.push('<div class="eval-line"><strong>' + escapeHtml(acct) + ' (' + escapeHtml(res.ruleset) + ')</strong><span>NAV: $' + res.nav.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '</span></div>');
      res.tickets.forEach(function (o) {
        const isMM = isMoneyMarket(o.ticker);
        const dClass = o.delta > 0 ? "delta-pos" : (o.delta < 0 ? "delta-neg" : "delta-zero");
        const dVal = isMM ? Number(o.delta).toFixed(2) : String(o.delta);
        const dText = o.delta > 0 ? "+" + dVal : dVal;
        const limTxt = o.limitBuy ? ' <span class="limit-green">LMT $' + o.limitBuy.toFixed(2) + '</span>' : "";
        const skipTxt = o.gapSkipCeil ? ' <span class="badge-trip">SKP $' + o.gapSkipCeil.toFixed(2) + '</span>' : "";
        const stopTxt = o.stopPrice ? ' <span class="flag-warn">STP $' + o.stopPrice.toFixed(2) + '</span>' : "";
        const flagTxt = (o.flags && o.flags.length) ? ' <span class="flag-warn">' + escapeHtml(o.flags.join(" ")) + '</span>' : "";
        lines.push(
          '<div class="eval-line">' +
            '<span>' + escapeHtml(o.ticker) + flagTxt + '</span>' +
            '<span><span class="' + dClass + '">' + escapeHtml(dText) + '</span>' + limTxt + skipTxt + stopTxt + '</span>' +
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
    const activeEl = document.getElementById(activeId);
    if (activeEl) activeEl.classList.add(isBull ? "active-bull" : "active-bear");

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
      const atr14 = state.smas[sym].atr14;
      const below20 = livePx > 0 && s20 && livePx < s20;
      const cls = below20 ? "badge-trip" : "badge-ok";
      const s20Str = s20 ? s20.toFixed(2) : "--";
      const s50Str = s50 ? s50.toFixed(2) : "--";
      const atrStr = atr14 ? atr14.toFixed(2) : "--";
      const pxStr = livePx > 0 ? "$" + livePx.toFixed(2) : "--";
      return '<div class="gate-row"><span><strong>' + escapeHtml(sym) + '</strong> (' + pxStr + ')</span><span class="' + cls + '">20D: ' + s20Str + ' | 50D: ' + s50Str + ' | ATR: ' + atrStr + '</span></div>';
    }).join("");
  }

  function renderAccounts() {
    const container = document.getElementById("accounts-container");
    if (!container) return;

    const catalogKeys = (typeof RULESET_CATALOG !== "undefined")
      ? Object.keys(RULESET_CATALOG)
      : ["APEX-Lite-v2.4", "APEX-Lite-v2.2", "Apex-Breakout-V2.3", "Apex-Sim-V4.4", "T4-Master-V1.2"];

    const html = ACCOUNT_ORDER.map(function (acct) {
      const data = state.holdings[acct];
      const rulesetName = state.acctRulesets[acct] || DEFAULT_ACCT_RULESETS[acct];
      const auditAcct = state.lastAudit && state.lastAudit.accounts ? state.lastAudit.accounts[acct] : null;
      const ticketMap = {};
      if (auditAcct && auditAcct.tickets) {
        auditAcct.tickets.forEach(function (t) { ticketMap[t.ticker] = t; });
      }

      let posTotal = 0;
      const rows = (data.positions || []).map(function (pos, idx) {
        const sym = (pos.ticker || "").toUpperCase();
        const isMM = isMoneyMarket(sym);
        const shs = Number(pos.shares) || 0;
        const avg = isMM ? 1.0 : (Number(pos.avgCost) || 0);
        const pxObj = getDisplayPrice(sym, avg);
        const px = pxObj.price;
        const val = shs * px;
        posTotal += val;

        if (state.editMode) {
          return (
            "<tr>" +
              '<td><input class="edit-sym" data-acct="' + acct + '" data-idx="' + idx + '" data-field="ticker" value="' + escapeHtml(sym) + '"></td>' +
              '<td class="num"><input class="edit-num" type="number" step="any" data-acct="' + acct + '" data-idx="' + idx + '" data-field="shares" value="' + shs + '"></td>' +
              '<td class="num"><input class="edit-num" type="number" step="0.01" data-acct="' + acct + '" data-idx="' + idx + '" data-field="avgCost" value="' + avg + '"></td>' +
              '<td class="num"><button type="button" class="btn-del" data-acct="' + acct + '" data-idx="' + idx + '">✕</button></td>' +
            "</tr>"
          );
        }

        const tkt = ticketMap[sym];
        const delta = tkt ? tkt.delta : 0;
        const dClass = delta > 0 ? "delta-pos" : (delta < 0 ? "delta-neg" : "delta-zero");
        const dVal = isMM ? Number(delta).toFixed(2) : String(delta);
        const dText = tkt ? (delta > 0 ? "+" + dVal : dVal) : "--";
        const warnTag = (tkt && tkt.flags && tkt.flags.length)
          ? '<span class="flag-warn">' + escapeHtml(tkt.flags.join(" ")) + "</span>"
          : "";
        const avgHtml = (!isMM && avg > 0)
          ? '<div style="font-size:0.76rem;color:var(--muted);">Avg $' + avg.toFixed(2) + "</div>"
          : "";
        const pxSubHtml = (!pxObj.isLive && !isMM && sym !== "SGOV")
          ? '<div style="font-size:0.72rem;color:var(--warn);">Cost Basis</div>'
          : "";
        const lmtHtml = (!isMM && tkt && tkt.limitBuy)
          ? '<div class="limit-green">LMT $' + tkt.limitBuy.toFixed(2) + "</div>"
          : "";
        const skpHtml = (!isMM && tkt && tkt.gapSkipCeil)
          ? '<div style="font-size:0.72rem;color:#ff5252;">SKP $' + tkt.gapSkipCeil.toFixed(2) + "</div>"
          : "";
        const stopHtml = (!isMM && tkt && tkt.stopPrice)
          ? '<div style="font-size:0.74rem;color:var(--warn);">STP $' + tkt.stopPrice.toFixed(2) + "</div>"
          : "";

        const shsStr = isMM
          ? shs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
          : String(shs);
        const valStr = isMM
          ? "$" + val.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
          : "$" + val.toLocaleString("en-US", { maximumFractionDigits: 0 });

        return (
          "<tr>" +
            '<td class="ticker">' + escapeHtml(sym) + warnTag + avgHtml + "</td>" +
            '<td class="num">' + shsStr + "</td>" +
            '<td class="num">$' + px.toFixed(2) + pxSubHtml + "</td>" +
            '<td class="num">' + valStr + "</td>" +
            '<td class="num"><span class="' + dClass + '">' + escapeHtml(dText) + "</span>" + lmtHtml + skpHtml + stopHtml + "</td>" +
          "</tr>"
        );
      }).join("");

      const cashVal = Number(data.cash) || 0;
      const nav = posTotal + cashVal;

      const optionsHtml = catalogKeys.map(function (k) {
        const sel = k === rulesetName ? " selected" : "";
        return '<option value="' + escapeHtml(k) + '"' + sel + ">" + escapeHtml(k) + "</option>";
      }).join("");

      const headCols = state.editMode
        ? '<tr><th>Ticker</th><th class="num">Shares</th><th class="num">Avg Cost</th><th class="num">Del</th></tr>'
        : '<tr><th>Ticker</th><th class="num">Shs</th><th class="num">Price</th><th class="num">Value</th><th class="num">Action</th></tr>';

      const cashHtml = state.editMode
        ? '<div class="cash-bar"><span>Cash Balance ($)</span><input class="edit-cash" type="number" step="0.01" data-acct="' + acct + '" value="' + cashVal.toFixed(2) + '"></div>' +
          '<button type="button" class="btn-add-row" data-acct="' + acct + '">+ Add Ticker Row</button>'
        : '<div class="cash-bar"><span>Uninvested Cash</span><span>$' + cashVal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "</span></div>";

      return (
        '<div class="acct-card">' +
          '<div class="acct-header">' +
            '<span class="acct-title">' + escapeHtml(acct) + "</span>" +
            '<span class="acct-nav">$' + nav.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "</span>" +
          "</div>" +
          '<div class="acct-sub" style="display:flex;justify-content:space-between;align-items:center;gap:6px;">' +
            '<select class="ruleset-select" data-acct="' + acct + '" style="background:#111827;color:#38bdf8;border:1px solid #374151;border-radius:4px;padding:2px 6px;font-size:0.78rem;font-weight:600;">' + optionsHtml + "</select>" +
            "<span>Positions: " + data.positions.length + "</span>" +
          "</div>" +
          "<table><thead>" + headCols + "</thead><tbody>" + rows + "</tbody></table>" +
          cashHtml +
        "</div>"
      );
    }).join("");

    container.innerHTML = html;
    bindTableEvents();
  }

  function bindTableEvents() {
    document.querySelectorAll(".ruleset-select").forEach(function (sel) {
      sel.addEventListener("change", function (e) {
        const acct = e.target.getAttribute("data-acct");
        state.acctRulesets[acct] = e.target.value;
        persistAcctRulesets();
        if (state.lastAudit) {
          evaluatePortfolio(false);
        } else {
          renderAccounts();
        }
        setStatus(acct + " ruleset switched to " + e.target.value + ".");
      });
    });

    document.querySelectorAll(".edit-sym, .edit-num").forEach(function (inp) {
      inp.addEventListener("change", function (e) {
        const acct = e.target.getAttribute("data-acct");
        const idx = Number(e.target.getAttribute("data-idx"));
        const field = e.target.getAttribute("data-field");
        if (field === "ticker") {
          const cleanSym = e.target.value.trim().toUpperCase() === "VFMXX" ? "VMFXX" : e.target.value.trim().toUpperCase();
          state.holdings[acct].positions[idx].ticker = cleanSym;
          if (isMoneyMarket(cleanSym)) state.holdings[acct].positions[idx].avgCost = 1.0;
        } else if (field === "avgCost") {
          const sym = state.holdings[acct].positions[idx].ticker;
          state.holdings[acct].positions[idx].avgCost = isMoneyMarket(sym) ? 1.0 : (parseFloat(e.target.value) || 0);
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
        state.holdings[acct].positions.push({ ticker: "NEW", shares: 0, avgCost: 0 });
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
    renderFreezeLogPanel();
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
      const cfg = document.getElementById("details-config");
      if (cfg) cfg.open = true;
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

        const sheetRule = (r[1] || "").trim();
        if (typeof RULESET_CATALOG !== "undefined" && RULESET_CATALOG[sheetRule]) {
          state.acctRulesets[acct] = sheetRule;
        }

        const rawSym = (r[2] || "").trim().toUpperCase();
        const ticker = rawSym === "VFMXX" ? "VMFXX" : rawSym;
        const shares = parseNum(r[3]);
        const avgCost = isMoneyMarket(ticker) ? 1.0 : parseNum(r[4]);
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
            avgCost: avgCost
          });
        }
      });

      state.holdings = rebuilt;
      persistHoldings();
      persistAcctRulesets();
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
        const rsName = state.acctRulesets[acct] || DEFAULT_ACCT_RULESETS[acct];
        const positions = h.positions || [];

        if (!positions.length) {
          holdingRows.push([acct, rsName, "CASH", 0, 1, +Number(h.cash || 0).toFixed(2), dateStr]);
          return;
        }

        positions.forEach(function (p, idx) {
          const isMM = isMoneyMarket(p.ticker);
          const cost = isMM ? 1.0 : (p.avgCost > 0 ? Number(p.avgCost) : getDisplayPrice(p.ticker, 0).price);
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
      const auditRes = await fetch(appendUrl, {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ values: auditRow })
      });
      if (!auditRes.ok) throw new Error("AuditLog append HTTP " + auditRes.status);

      if (state.freezeLog.length > 0) {
        const freezeRows = state.freezeLog.map(function (f) {
          return [
            f.date, f.account, f.ruleset, f.posture, f.ticker, f.delta,
            f.signalPrice, f.limitBuy, f.gapSkipCeil, f.actualFill, f.slippageBps, f.note
          ];
        });
        const fClearUrl = ENDPOINTS.sheetsApi + encodeURIComponent(sheetId) + "/values/FreezeAuditLog!A2:L200:clear";
        await fetch(fClearUrl, {
          method: "POST",
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }
        });
        const fPutUrl = ENDPOINTS.sheetsApi + encodeURIComponent(sheetId) + "/values/FreezeAuditLog!A2:L200?valueInputOption=USER_ENTERED";
        const fPutRes = await fetch(fPutUrl, {
          method: "PUT",
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
          body: JSON.stringify({ values: freezeRows })
        });
        if (!fPutRes.ok) throw new Error("FreezeAuditLog write HTTP " + fPutRes.status);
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

    const btnQuotes = document.getElementById("btn-quotes");
    const btnEdit = document.getElementById("btn-edit");
    const btnEval = document.getElementById("btn-eval");
    const btnSync = document.getElementById("btn-sync");
    const btnSaveAll = document.getElementById("btn-save-all");
    const btnSaveCfg = document.getElementById("btn-save-cfg");
    const btnCopyUri = document.getElementById("btn-copy-uri");

    if (btnQuotes) btnQuotes.addEventListener("click", refreshQuotes);
    if (btnEdit) btnEdit.addEventListener("click", toggleEditMode);
    if (btnEval) btnEval.addEventListener("click", function () { evaluatePortfolio(true); });
    if (btnSync) btnSync.addEventListener("click", syncFromSheet);
    if (btnSaveAll) btnSaveAll.addEventListener("click", saveToSheet);
    if (btnSaveCfg) btnSaveCfg.addEventListener("click", saveConfig);
    if (btnCopyUri) btnCopyUri.addEventListener("click", copyRedirectUri);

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
