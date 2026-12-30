(function () {
  "use strict";

  const DEFAULT_SHEET_ID = "178UDWEi0eqLrvcsaW5z1b9FK3kndpBl0SCoySv8uc2o";

  const ENDPOINTS = {
    finnhubQuote: atob("aHR0cHM6Ly9maW5uaHViLmlvL2FwaS92MS9xdW90ZQ=="),
    twelveSma: atob("aHR0cHM6Ly9hcGkudHdlbHZlZGF0YS5jb20vc21h"),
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
    oauthToken: "pre_oauth_token",
    oauthExp: "pre_oauth_exp",
    pendingAction: "pre_pending_action"
  };

  const ACCOUNT_ORDER = ["HAMTC", "Roth_IRA", "OE"];
  const RULESET_LABELS = new Set(["V2.1-BREAKOUT", "APEX-LITE V2.3", "APEX-LITE-V2.3", "T3-LITE", "S2-CORE"]);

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

  let state = {
    editMode: false,
    holdings: loadHoldings(),
    quotes: loadCachedQuotes(),
    smas: {},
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
          avgCost: Number(p.avgCost) || 0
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

  function persistQuotes() {
    localStorage.setItem(STORAGE_KEYS.quotesCache, JSON.stringify(state.quotes));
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
    const set = new Set(["SPY", "QQQ", "GLD", "DBMF", "SGOV", "VMFXX", "RYZ", "GNRC", "CRWD", "MU", "TTMI"]);
    ACCOUNT_ORDER.forEach(function (acct) {
      (state.holdings[acct].positions || []).forEach(function (p) {
        const sym = (p.ticker || "").trim().toUpperCase();
        if (isValidTicker(sym)) set.add(sym);
      });
    });
    return Array.from(set);
  }

  // Live market quote check (returns 0 if live quote has not been fetched yet)
  function getLivePrice(sym) {
    const s = (sym || "").toUpperCase();
    if (s === "VMFXX" || s === "CASH") return 1.0;
    if (state.quotes[s] && state.quotes[s].c > 0) return state.quotes[s].c;
    return 0;
  }

  // Display price: strictly prefers live quote; falls back to avgCost ONLY for visual display when live quote is missing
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

  async function fetchTwelveDataSmas(tickers, apiKey) {
    const cacheKey = "sma_cache_" + todayKey();
    try {
      const cached = JSON.parse(localStorage.getItem(cacheKey));
      if (cached && cached.smas && Object.keys(cached.smas).length > 0 && cached.spy200) {
        state.smas = cached.smas;
        state.spy.sma200 = cached.spy200;
        return "cached";
      }
    } catch (e) {}

    const querySyms = tickers.filter(function (t) { return t !== "VMFXX" && t !== "SGOV"; });
    const batchStr = querySyms.join(",");

    async function pullPeriod(symbols, period) {
      const url = ENDPOINTS.twelveSma +
        "?symbol=" + encodeURIComponent(symbols) +
        "&interval=1day&time_period=" + period +
        "&outputsize=1&apikey=" + encodeURIComponent(apiKey);
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) return {};
      const data = await res.json();
      const out = {};
      if (data && data.values && data.values[0]) {
        out[symbols] = parseFloat(data.values[0].sma);
      } else if (data && typeof data === "object") {
        Object.keys(data).forEach(function (k) {
          if (data[k] && data[k].values && data[k].values[0]) {
            out[k] = parseFloat(data[k].values[0].sma);
          }
        });
      }
      return out;
    }

    const [sma20Map, sma50Map, spy200Map] = await Promise.all([
      pullPeriod(batchStr, 20),
      pullPeriod(batchStr, 50),
      pullPeriod("SPY", 200)
    ]);

    querySyms.forEach(function (sym) {
      state.smas[sym] = {
        sma20: sma20Map[sym] || null,
        sma50: sma50Map[sym] || null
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
      document.getElementById("details-config").open = true;
      return;
    }
    setStatus("Fetching live Finnhub quotes & Twelve Data SMAs...");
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
          evaluatePortfolio();
        } else {
          renderAll();
        }
        setStatus("Updated " + qRes.okCount + "/" + qRes.total + " live quotes (" + nowTime + "), SMAs: " + smaMode + ".");
      }
    } catch (err) {
      setStatus("Quote error: " + (err.message || err));
    }
  }

  // Eval button strictly requires live/cached market quotes—never substitutes cost basis
  function evaluatePortfolio() {
    if (!window.PortfolioRules || typeof window.PortfolioRules.evaluateAll !== "function") {
      setStatus("rules.js not loaded yet.");
      return;
    }

    const missingQuotes = [];
    const effectiveQuotes = Object.assign({}, state.quotes);
    effectiveQuotes.VMFXX = { c: 1.0, pc: 1.0 };

    ACCOUNT_ORDER.forEach(function (acct) {
      (state.holdings[acct].positions || []).forEach(function (p) {
        const sym = (p.ticker || "").toUpperCase();
        if (sym === "VMFXX" || sym === "CASH") return;
        if (!effectiveQuotes[sym] || !(effectiveQuotes[sym].c > 0)) {
          if (missingQuotes.indexOf(sym) === -1) missingQuotes.push(sym);
        }
      });
    });

    if (missingQuotes.length > 0) {
      setStatus("Eval blocked: missing live quotes for " + missingQuotes.join(", ") + ". Tap Quotes first.");
      return;
    }

    const result = window.PortfolioRules.evaluateAll({
      holdings: state.holdings,
      quotes: effectiveQuotes,
      smas: state.smas,
      spy: state.spy,
      asOf: state.asOf === "--" ? todayKey() : state.asOf
    });
    state.lastAudit = result;
    renderAll();
    renderEvalPanel(result);
    setStatus("Action columns updated (" + result.regimeLabel + " " + result.postureBox + ").");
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
        const stopTxt = o.stopPrice ? ' <span class="flag-warn">STP $' + o.stopPrice.toFixed(2) + '</span>' : "";
        const flagTxt = o.exitFlag ? ' <span class="flag-warn">&lt;20D EXIT</span>' : "";
        const noteTxt = o.note ? ' <span class="badge-muted">' + o.note + '</span>' : "";
        lines.push(
          '<div class="eval-line">' +
            '<span>' + o.ticker + flagTxt + noteTxt + '</span>' +
            '<span><span class="' + dClass + '">' + dText + '</span>' + limTxt + stopTxt + '</span>' +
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
      el.classList.remove("active-bull", "active-bear");
    });
    const activeBox = audit ? audit.postureBox : "50/50";
    const activeId = map[activeBox] || "p-50";
    const isBull = activeBox === "100/0";
    document.getElementById(activeId).classList.add(isBull ? "active-bull" : "active-bear");

    const dateEl = document.getElementById("eval-date");
    dateEl.textContent = state.asOf;
    dateEl.className = isBull ? "date-red" : "date-cyan";

    const regPill = document.getElementById("regime-pill");
    if (regPill) {
      regPill.textContent = audit ? audit.regimeLabel : "STATE 2 CAUTION";
      regPill.className = isBull ? "badge-trip" : "badge-ok";
    }

    const spyBadge = document.getElementById("spy-badge");
    const sp = state.spy.price ? "$" + state.spy.price.toFixed(2) : "--";
    const s2 = state.spy.sma200 ? "$" + state.spy.sma200.toFixed(2) : "--";
    spyBadge.textContent = "SPY: " + sp + " | 200D: " + s2;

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
    const keys = Object.keys(state.smas);
    if (!keys.length) return;
    list.innerHTML = keys.sort().map(function (sym) {
      const livePx = getLivePrice(sym);
      const s20 = state.smas[sym].sma20;
      const s50 = state.smas[sym].sma50;
      const below20 = livePx > 0 && s20 && livePx < s20;
      const cls = below20 ? "badge-trip" : "badge-ok";
      const s20Str = s20 ? s20.toFixed(2) : "--";
      const s50Str = s50 ? s50.toFixed(2) : "--";
      const pxStr = livePx > 0 ? "$" + livePx.toFixed(2) : "--";
      return '<div class="gate-row"><span><strong>' + sym + '</strong> (' + pxStr + ')</span><span class="' + cls + '">20D: ' + s20Str + ' | 50D: ' + s50Str + '</span></div>';
    }).join("");
  }

    function renderAccounts() {
    const container = document.getElementById("accounts-container");
    const html = ACCOUNT_ORDER.map(function (acct) {
      const data = state.holdings[acct];
      const rulesetName = acct === "HAMTC" ? "V2.1-Breakout" : "APEX-Lite v2.3";
      const auditAcct = state.lastAudit && state.lastAudit.accounts ? state.lastAudit.accounts[acct] : null;
      const orderMap = {};
      if (auditAcct && auditAcct.orders) {
        auditAcct.orders.forEach(function (o) { orderMap[o.ticker] = o; });
      }

      let posTotal = 0;
      const rows = (data.positions || []).map(function (pos, idx) {
        const sym = (pos.ticker || "").toUpperCase();
        const shs = Number(pos.shares) || 0;
        const avg = Number(pos.avgCost) || 0;

        const livePx = getLivePrice(sym);
        const isUpToDate = livePx > 0 || sym === "VMFXX" || sym === "CASH";
        const px = livePx > 0 ? livePx : (sym === "SGOV" ? 100.4 : avg);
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
        const warnTag = (acct === "HAMTC" && px > 0 && s20 && px < s20) ? '<span class="flag-warn">&lt;20D</span>' : "";
        const avgHtml = avg > 0 && sym !== "VMFXX" ? '<div style="font-size:0.76rem;color:var(--muted);">Avg $' + avg.toFixed(2) + '</div>' : "";
        const lmtHtml = ord && ord.limitPrice ? '<div class="limit-green">LMT $' + ord.limitPrice.toFixed(2) + '</div>' : "";
        const stopHtml = ord && ord.stopPrice ? '<div style="font-size:0.76rem;color:var(--warn);">STP $' + ord.stopPrice.toFixed(2) + '</div>' : "";

        const staleStyle = isUpToDate ? "" : ' style="color:var(--warn);opacity:0.85;"';

        return (
          "<tr>" +
            '<td class="ticker">' + sym + warnTag + avgHtml + '</td>' +
            '<td class="num">' + shs + '</td>' +
            '<td class="num"' + staleStyle + '>$' + px.toFixed(2) + '</td>' +
            '<td class="num"' + staleStyle + '>$' + val.toLocaleString("en-US", { maximumFractionDigits: 0 }) + '</td>' +
            '<td class="num"><span class="' + dClass + '">' + dText + '</span>' + lmtHtml + stopHtml + '</td>' +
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

      return (
        '<div class="acct-card">' +
          '<div class="acct-header">' +
            '<span class="acct-title">' + acct + '</span>' +
            '<span class="acct-nav">$' + nav.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '</span>' +
          '</div>' +
          '<div class="acct-sub"><span>Ruleset: ' + rulesetName + '</span><span>Positions: ' + data.positions.length + '</span></div>' +
          '<table><thead>' + headCols + '</thead><tbody>' + rows + '</tbody></table>' +
          cashHtml +
        '</div>'
      );
    }).join("");

    container.innerHTML = html;
    bindTableEvents();
  }


  function bindTableEvents() {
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
        state.holdings[acct].positions.push({ ticker: "NEW", shares: 0, avgCost: 0 });
        persistHoldings();
        renderAccounts();
      });
    });
  }

  function toggleEditMode() {
    state.editMode = !state.editMode;
    const btn = document.getElementById("btn-edit");
    btn.textContent = state.editMode ? "✓ Done" : "✎ Edit";
    btn.classList.toggle("primary", state.editMode);
    renderAccounts();
    setStatus(state.editMode ? "Edit mode active (Ticker, Shares, Avg Cost). Tap Done when finished." : "Edits saved locally.");
  }

  function renderAll() {
    updatePostureUI(state.lastAudit);
    renderAccounts();
    renderSmaTracking();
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
            avgCost: avgCost
          });
        }
      });

      state.holdings = rebuilt;
      persistHoldings();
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
    setStatus("Saving Holdings & appending AuditLog to Google Sheets...");
    try {
      const dateStr = todayKey();
      const nowIso = new Date().toISOString();
      const holdingRows = [];

      ACCOUNT_ORDER.forEach(function (acct) {
        const h = state.holdings[acct];
        const rsName = acct === "HAMTC" ? "V2.1-Breakout" : "APEX-Lite-v2.3";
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

      setStatus("Saved Holdings & appended AuditLog row to Google Sheets.");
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

    document.getElementById("btn-quotes").addEventListener("click", refreshQuotes);
    document.getElementById("btn-edit").addEventListener("click", toggleEditMode);
    document.getElementById("btn-eval").addEventListener("click", evaluatePortfolio);
    document.getElementById("btn-sync").addEventListener("click", syncFromSheet);
    document.getElementById("btn-save-all").addEventListener("click", saveToSheet);
    document.getElementById("btn-save-cfg").addEventListener("click", saveConfig);
    document.getElementById("btn-copy-uri").addEventListener("click", copyRedirectUri);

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
