/* ==========================================================================
   Portfolio Ruleset Engine — sheets.js (Google Sheets & OAuth Sync)
   ========================================================================== */
(function () {
  "use strict";

  const DEFAULT_SHEET_ID = "178UDWEi0eqLrvcsaW5z1b9FK3kndpBl0SCoySv8uc2o";
  const DOLLAR_PEGGED_FUNDS = ["VMFXX", "VFMXX", "SPAXX", "FDRXX", "CASH"];

  const OAUTH_ENDPOINTS = {
    googleOauth: atob("aHR0cHM6Ly9hY2NvdW50cy5nb29nbGUuY29tL28vb2F1dGgyL3YyL2F1dGg="),
    sheetsScope: atob("aHR0cHM6Ly93d3cuZ29vZ2xlYXBpcy5jb20vYXV0aC9zcHJlYWRzaGVldHM="),
    sheetsApi: atob("aHR0cHM6Ly9zaGVldHMuZ29vZ2xlYXBpcy5jb20vdjQvc3ByZWFkc2hlZXRzLw==")
  };

  function isDollarPegged(ticker) {
    return DOLLAR_PEGGED_FUNDS.includes(String(ticker || "").toUpperCase().trim());
  }

  function extractSheetId(raw) {
    const val = (raw || "").trim();
    if (!val) return DEFAULT_SHEET_ID;
    const match = val.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    return match ? match[1] : val;
  }

  function getSheetId(storageKeys) {
    const stored = (localStorage.getItem(storageKeys.sheetId) || "").trim();
    return stored || DEFAULT_SHEET_ID;
  }

  function getRedirectUri() {
    return window.location.origin + window.location.pathname;
  }

  function copyRedirectUri(setStatus) {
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

  function getValidToken(storageKeys) {
    const tok = localStorage.getItem(storageKeys.oauthToken);
    const exp = Number(localStorage.getItem(storageKeys.oauthExp) || 0);
    if (tok && Date.now() < exp - 30000) return tok;
    return null;
  }

  function startOAuthFlow(actionName, storageKeys, setStatus) {
    const clientId = localStorage.getItem(storageKeys.clientId) || "";
    const sheetId = getSheetId(storageKeys);
    if (!clientId || !sheetId) {
      setStatus("Enter Google Sheet ID & OAuth Client ID in Config first.");
      const cfg = document.getElementById("details-config");
      if (cfg) cfg.open = true;
      return;
    }
    localStorage.setItem(storageKeys.pendingAction, actionName);
    const authUrl = OAUTH_ENDPOINTS.googleOauth +
      "?client_id=" + encodeURIComponent(clientId) +
      "&redirect_uri=" + encodeURIComponent(getRedirectUri()) +
      "&response_type=token" +
      "&scope=" + encodeURIComponent(OAUTH_ENDPOINTS.sheetsScope) +
      "&include_granted_scopes=true" +
      "&prompt=consent";
    window.location.assign(authUrl);
  }

  function parseOAuthHash(storageKeys) {
    if (!window.location.hash || window.location.hash.indexOf("access_token=") === -1) return null;
    const params = new URLSearchParams(window.location.hash.substring(1));
    const token = params.get("access_token");
    const expiresIn = Number(params.get("expires_in") || 3600);
    if (token) {
      localStorage.setItem(storageKeys.oauthToken, token);
      localStorage.setItem(storageKeys.oauthExp, String(Date.now() + expiresIn * 1000));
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

  async function syncFromSheet(ctx) {
    const token = getValidToken(ctx.storageKeys);
    if (!token) {
      startOAuthFlow("sync", ctx.storageKeys, ctx.setStatus);
      return;
    }
    const sheetId = getSheetId(ctx.storageKeys);
    ctx.setStatus("Syncing Holdings!A2:G50 from Google Sheets...");
    try {
      const url = OAUTH_ENDPOINTS.sheetsApi + encodeURIComponent(sheetId) + "/values/Holdings!A2:G50";
      const res = await fetch(url, {
        headers: { Authorization: "Bearer " + token }
      });
      if (res.status === 401) {
        localStorage.removeItem(ctx.storageKeys.oauthToken);
        startOAuthFlow("sync", ctx.storageKeys, ctx.setStatus);
        return;
      }
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      const rows = data.values || [];
      if (!rows.length) {
        ctx.setStatus("Sheet Holdings!A2:G50 is empty.");
        return;
      }

      const rebuilt = {
        HAMTC: { cash: 0, positions: [] },
        Roth_IRA: { cash: 0, positions: [] },
        OE: { cash: 0, positions: [] }
      };

      rows.forEach(function (r) {
        const acct = ctx.normalizeAccountKey(r[0]);
        if (!acct || !rebuilt[acct]) return;

        const sheetRule = (r[1] || "").trim();
        if (sheetRule) {
          ctx.state.acctRulesets[acct] = sheetRule;
        }

        const rawSym = (r[2] || "").trim().toUpperCase();
        const ticker = rawSym === "VFMXX" ? "VMFXX" : rawSym;
        const shares = parseNum(r[3]);
        const parsedCost = parseNum(r[4]);
        const avgCost = isDollarPegged(ticker) ? 1.0 : (parsedCost > 0 ? parsedCost : (ticker === "SGOV" ? 100.40 : 0));
        const cashBal = parseNum(r[5]);

        if (cashBal > 0) {
          rebuilt[acct].cash = cashBal;
        }

        if (ticker === "CASH") {
          if (cashBal > 0) rebuilt[acct].cash = cashBal;
          else if (shares > 0) rebuilt[acct].cash = shares;
        } else if (ctx.isValidTicker(ticker)) {
          rebuilt[acct].positions.push({
            ticker: ticker,
            shares: shares,
            avgCost: avgCost
          });
        }
      });

      ctx.state.holdings = rebuilt;
      ctx.persistHoldings();
      ctx.persistAcctRulesets();
      ctx.renderAll();
      ctx.setStatus("Synced " + rows.length + " rows from Portfolio Ruleset Master.");
    } catch (err) {
      ctx.setStatus("Sync failed: " + (err.message || err));
    }
  }

  async function saveToSheet(ctx) {
    const token = getValidToken(ctx.storageKeys);
    if (!token) {
      startOAuthFlow("save", ctx.storageKeys, ctx.setStatus);
      return;
    }
    const sheetId = getSheetId(ctx.storageKeys);
    ctx.setStatus("Saving Holdings, AuditLog & FreezeAuditLog to Google Sheets...");
    try {
      const dateStr = ctx.todayKey();
      const nowIso = new Date().toISOString();
      const holdingRows = [];

      ctx.accountOrder.forEach(function (acct) {
        const h = ctx.state.holdings[acct];
        const rsName = ctx.state.acctRulesets[acct] || ctx.defaultAcctRulesets[acct];
        const positions = h.positions || [];

        if (!positions.length) {
          holdingRows.push([acct, rsName, "CASH", 0, 1, +Number(h.cash || 0).toFixed(2), dateStr]);
          return;
        }

        positions.forEach(function (p, idx) {
          const pegged = isDollarPegged(p.ticker);
          const fallbackDefault = p.ticker === "SGOV" ? 100.40 : 0;
          const cost = pegged
            ? 1.0
            : (p.avgCost > 0 ? Number(p.avgCost) : (ctx.getDisplayPrice(p.ticker, fallbackDefault).price || fallbackDefault));
          const rowCash = idx === 0 ? +Number(h.cash || 0).toFixed(2) : 0;
          holdingRows.push([acct, rsName, p.ticker, Number(p.shares) || 0, +cost.toFixed(2), rowCash, dateStr]);
        });
      });

      const clearUrl = OAUTH_ENDPOINTS.sheetsApi + encodeURIComponent(sheetId) + "/values/Holdings!A2:G50:clear";
      const clearRes = await fetch(clearUrl, {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }
      });
      if (clearRes.status === 401) {
        localStorage.removeItem(ctx.storageKeys.oauthToken);
        startOAuthFlow("save", ctx.storageKeys, ctx.setStatus);
        return;
      }

      const putUrl = OAUTH_ENDPOINTS.sheetsApi + encodeURIComponent(sheetId) + "/values/Holdings!A2:G50?valueInputOption=USER_ENTERED";
      const putRes = await fetch(putUrl, {
        method: "PUT",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ values: holdingRows })
      });
      if (!putRes.ok) throw new Error("Holdings write HTTP " + putRes.status);

      const posture = ctx.state.lastAudit ? ctx.state.lastAudit.postureBox : "50/50";
      const regime = ctx.state.lastAudit ? ctx.state.lastAudit.regimeLabel : "UNRUN";
      const summary = ctx.state.lastAudit ? ctx.state.lastAudit.summaryText : "Manual snapshot save";
      const auditRow = [[nowIso, posture, regime, ctx.state.spy.price || "", ctx.state.spy.sma200 || "", summary]];

      const appendUrl = OAUTH_ENDPOINTS.sheetsApi + encodeURIComponent(sheetId) + "/values/AuditLog!A:F:append?valueInputOption=USER_ENTERED";
      const auditRes = await fetch(appendUrl, {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify({ values: auditRow })
      });
      if (!auditRes.ok) throw new Error("AuditLog append HTTP " + auditRes.status);

      if (ctx.state.freezeLog.length > 0) {
        const freezeRows = ctx.state.freezeLog.map(function (f) {
          return [
            f.date, f.account, f.ruleset, f.posture, f.ticker, f.delta,
            f.signalPrice, f.limitBuy, f.gapSkipCeil, f.actualFill, f.slippageBps, f.note
          ];
        });
        const fClearUrl = OAUTH_ENDPOINTS.sheetsApi + encodeURIComponent(sheetId) + "/values/FreezeAuditLog!A2:L200:clear";
        await fetch(fClearUrl, {
          method: "POST",
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }
        });
        const fPutUrl = OAUTH_ENDPOINTS.sheetsApi + encodeURIComponent(sheetId) + "/values/FreezeAuditLog!A2:L200?valueInputOption=USER_ENTERED";
        const fPutRes = await fetch(fPutUrl, {
          method: "PUT",
          headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
          body: JSON.stringify({ values: freezeRows })
        });
        if (!fPutRes.ok) throw new Error("FreezeAuditLog write HTTP " + fPutRes.status);
      }

      ctx.setStatus("Saved Holdings, AuditLog & FreezeAuditLog to Google Sheets.");
    } catch (err) {
      ctx.setStatus("Save failed: " + (err.message || err));
    }
  }

  window.SheetsBridge = {
    DEFAULT_SHEET_ID: DEFAULT_SHEET_ID,
    extractSheetId: extractSheetId,
    getSheetId: getSheetId,
    getRedirectUri: getRedirectUri,
    copyRedirectUri: copyRedirectUri,
    parseOAuthHash: parseOAuthHash,
    syncFromSheet: syncFromSheet,
    saveToSheet: saveToSheet
  };
})();
