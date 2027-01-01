/* app.js - Portfolio Ruleset Engine (Mobile-First Galaxy S23)
   Integrates: SheetsBridge OAuth Sync, rules.js Evaluation, Q1 2027 Freeze Audit Log,
   and Paced Twelve Data /time_series SMA Caching.
*/

const APP_CONFIG = {
  FINNHUB_KEY: localStorage.getItem('finnhub_key') || '',
  TWELVE_KEY: localStorage.getItem('twelve_key') || '',
  SHEET_ID: '178UDWEi0eqLrvcsaW5z1b9FK3kndpBl0SCoySv8uc2o',
  SMA_CACHE_TTL_MS: 12 * 60 * 60 * 1000,
  TWELVE_PACE_DELAY_MS: 8000, // Free tier 8 req/min pacing
  ACCOUNTS: ['HAMTC', 'OE', 'ROTH'],
  CASH_TICKERS: ['SGOV', 'VMFXX', 'SPAXX', 'FDRXX', 'CASH']
};

let appState = {
  accounts: {
    HAMTC: { cash: 0, holdings: [] },
    OE: { cash: 0, holdings: [] },
    ROTH: { cash: 0, holdings: [] }
  },
  quotes: {},
  smas: JSON.parse(localStorage.getItem('td_sma_cache') || '{}'),
  rulesetConfig: {},
  auditLog: [],
  lastEval: null,
  isSyncing: false
};

// --- INITIALIZATION ---
document.addEventListener('DOMContentLoaded', () => {
  loadLocalState();
  bindUIEvents();
  hideRedundantAuditCard();
  renderAll();
  if (typeof window.SheetsBridge !== 'undefined' && window.SheetsBridge.isAuthenticated()) {
    syncFromSheets();
  }
});

function hideRedundantAuditCard() {
  const evalBox = document.getElementById('eval-box');
  if (evalBox) {
    evalBox.style.display = 'none';
  }
}

function loadLocalState() {
  const saved = localStorage.getItem('portfolio_ruleset_state');
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      appState.accounts = parsed.accounts || appState.accounts;
      appState.quotes = parsed.quotes || appState.quotes;
      appState.rulesetConfig = parsed.rulesetConfig || appState.rulesetConfig;
      appState.auditLog = parsed.auditLog || appState.auditLog;
    } catch (e) {
      console.warn('State parse fallback:', e);
    }
  }
}

function saveLocalState() {
  localStorage.setItem('portfolio_ruleset_state', JSON.stringify({
    accounts: appState.accounts,
    quotes: appState.quotes,
    rulesetConfig: appState.rulesetConfig,
    auditLog: appState.auditLog
  }));
}

function bindUIEvents() {
  const syncBtn = document.getElementById('btn-sync');
  if (syncBtn) syncBtn.addEventListener('click', () => syncFromSheets());

  const saveBtn = document.getElementById('btn-save');
  if (saveBtn) saveBtn.addEventListener('click', () => pushToSheets());

  const refreshBtn = document.getElementById('btn-refresh-quotes');
  if (refreshBtn) refreshBtn.addEventListener('click', () => refreshMarketData());
}

// --- SHEETSBRIDGE OAUTH SYNC ---
async function syncFromSheets() {
  if (appState.isSyncing || typeof window.SheetsBridge === 'undefined') return;
  appState.isSyncing = true;
  setStatus('Syncing Google Sheets...');

  try {
    const data = await window.SheetsBridge.loadAllTabs(APP_CONFIG.SHEET_ID);
    if (data.Holdings) parseHoldingsRows(data.Holdings);
    if (data.RulesetConfig) appState.rulesetConfig = parseConfigRows(data.RulesetConfig);
    if (data.AuditLog) appState.auditLog = data.AuditLog;

    saveLocalState();
    runEvaluationAndRender();
    setStatus('Synced ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
  } catch (err) {
    console.error('Sheets sync error:', err);
    setStatus('Sync failed: ' + err.message);
  } finally {
    appState.isSyncing = false;
  }
}

async function pushToSheets() {
  if (typeof window.SheetsBridge === 'undefined') {
    setStatus('SheetsBridge unavailable');
    return;
  }
  setStatus('Saving to Sheets...');
  try {
    const rows = serializeHoldingsRows();
    await window.SheetsBridge.saveHoldings(APP_CONFIG.SHEET_ID, rows);
    await appendFreezeAuditLog();
    saveLocalState();
    setStatus('Saved & Logged (Q1 2027 Freeze)');
  } catch (err) {
    console.error('Sheets save error:', err);
    setStatus('Save failed: ' + err.message);
  }
}

function parseHoldingsRows(rows) {
  const nextAccounts = {
    HAMTC: { cash: 0, holdings: [] },
    OE: { cash: 0, holdings: [] },
    ROTH: { cash: 0, holdings: [] }
  };
  rows.forEach(r => {
    const acct = (r.Account || '').toUpperCase();
    if (!nextAccounts[acct]) return;
    const ticker = (r.Ticker || '').toUpperCase().trim();
    const shares = parseFloat(r.Shares) || 0;
    const avgCost = parseFloat(r.AvgCost) || 0;
    if (ticker === 'CASH') {
      nextAccounts[acct].cash = shares;
    } else if (ticker) {
      nextAccounts[acct].holdings.push({ ticker, shares, avgCost });
    }
  });
  appState.accounts = nextAccounts;
}

function serializeHoldingsRows() {
  const rows = [];
  APP_CONFIG.ACCOUNTS.forEach(acct => {
    const data = appState.accounts[acct];
    rows.push({ Account: acct, Ticker: 'CASH', Shares: data.cash, AvgCost: 1 });
    data.holdings.forEach(h => {
      rows.push({ Account: acct, Ticker: h.ticker, Shares: h.shares, AvgCost: h.avgCost });
    });
  });
  return rows;
}

function parseConfigRows(rows) {
  const cfg = {};
  rows.forEach(r => {
    if (r.Key) cfg[r.Key] = r.Value;
  });
  return cfg;
}

// --- Q1 2027 FREEZE AUDIT LOG ---
async function appendFreezeAuditLog() {
  const timestamp = new Date().toISOString();
  const posture = appState.lastEval?.posture || 'CAUTION 50/50';
  const entry = {
    Timestamp: timestamp,
    Window: 'Q1 2027 Freeze',
    Posture: posture,
    HAMTC_NAV: calcAccountNAV('HAMTC').toFixed(2),
    OE_NAV: calcAccountNAV('OE').toFixed(2),
    ROTH_NAV: calcAccountNAV('ROTH').toFixed(2),
    Notes: 'Automated UI Snapshot'
  };
  appState.auditLog.unshift(entry);
  if (typeof window.SheetsBridge?.appendAuditRow === 'function') {
    await window.SheetsBridge.appendAuditRow(APP_CONFIG.SHEET_ID, entry);
  }
}

// --- MARKET DATA & PACED TWELVE DATA /time_series ---
function getAllUniqueTickers() {
  const set = new Set(['SPY', 'QQQ', 'SGOV']);
  APP_CONFIG.ACCOUNTS.forEach(acct => {
    appState.accounts[acct].holdings.forEach(h => set.add(h.ticker));
  });
  return Array.from(set);
}

async function refreshMarketData() {
  const tickers = getAllUniqueTickers();
  setStatus('Fetching Finnhub quotes...');
  for (const sym of tickers) {
    await fetchFinnhubQuote(sym);
  }
  saveLocalState();
  runEvaluationAndRender();
  await fetchPacedTwelveDataSMAs(tickers);
}

async function fetchFinnhubQuote(symbol) {
  const key = APP_CONFIG.FINNHUB_KEY || localStorage.getItem('finnhub_key');
  if (!key) return;
  try {
    const res = await fetch(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(symbol)}&token=${encodeURIComponent(key)}`);
    const data = await res.json();
    if (data && typeof data.c === 'number' && data.c > 0) {
      appState.quotes[symbol] = {
        price: data.c,
        prevClose: data.pc || data.c,
        pctChange: typeof data.dp === 'number' ? data.dp : ((data.c - (data.pc || data.c)) / (data.pc || data.c)) * 100,
        high: data.h || data.c,
        low: data.l || data.c,
        updatedAt: Date.now()
      };
    }
  } catch (e) {
    console.warn(`Finnhub quote failed for ${symbol}:`, e);
  }
}

async function fetchPacedTwelveDataSMAs(tickers) {
  const key = APP_CONFIG.TWELVE_KEY || localStorage.getItem('twelve_key');
  if (!key) {
    setStatus('Quotes updated (No Twelve Data key)');
    return;
  }

  const now = Date.now();
  const staleTickers = tickers.filter(sym => {
    if (APP_CONFIG.CASH_TICKERS.includes(sym)) return false;
    const cached = appState.smas[sym];
    return !cached || (now - cached.updatedAt > APP_CONFIG.SMA_CACHE_TTL_MS);
  });

  if (staleTickers.length === 0) {
    setStatus('Quotes & SMAs up to date');
    return;
  }

  for (let i = 0; i < staleTickers.length; i++) {
    const sym = staleTickers[i];
    setStatus(`Twelve Data SMA (${i + 1}/${staleTickers.length}): ${sym}...`);
    try {
      const url = `https://api.twelvedata.com/time_series?symbol=${encodeURIComponent(sym)}&interval=1day&outputsize=210&apikey=${encodeURIComponent(key)}`;
      const res = await fetch(url);
      const json = await res.json();
      if (json && Array.isArray(json.values) && json.values.length > 0) {
        const closes = json.values.map(v => parseFloat(v.close)).filter(n => !isNaN(n));
        const sma20 = calcSMA(closes, 20);
        const sma50 = calcSMA(closes, 50);
        const sma200 = calcSMA(closes, 200);
        const atr14 = calcATR(json.values, 14);
        appState.smas[sym] = { sma20, sma50, sma200, atr14, updatedAt: Date.now() };
        localStorage.setItem('td_sma_cache', JSON.stringify(appState.smas));
        runEvaluationAndRender();
      }
    } catch (e) {
      console.warn(`Twelve Data error for ${sym}:`, e);
    }

    if (i < staleTickers.length - 1) {
      await sleep(APP_CONFIG.TWELVE_PACE_DELAY_MS);
    }
  }
  setStatus('All Quotes & SMAs updated');
}

function calcSMA(closes, period) {
  if (!closes || closes.length < period) return null;
  const slice = closes.slice(0, period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

function calcATR(values, period) {
  if (!values || values.length <= period) return null;
  let trSum = 0;
  for (let i = 0; i < period; i++) {
    const h = parseFloat(values[i].high);
    const l = parseFloat(values[i].low);
    const prevC = parseFloat(values[i + 1].close);
    const tr = Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC));
    trSum += tr;
  }
  return trSum / period;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// --- EVALUATION BRIDGE (rules.js) ---
function runEvaluationAndRender() {
  if (typeof window.evaluatePortfolio === 'function') {
    appState.lastEval = window.evaluatePortfolio(appState);
  } else if (typeof window.RulesEngine?.evaluate === 'function') {
    appState.lastEval = window.RulesEngine.evaluate(appState);
  }
  renderAll();
}

function calcAccountNAV(acct) {
  const data = appState.accounts[acct];
  if (!data) return 0;
  let total = Number(data.cash) || 0;
  data.holdings.forEach(h => {
    const px = appState.quotes[h.ticker]?.price || h.avgCost || 0;
    total += h.shares * px;
  });
  return total;
}

// --- RENDERING (5 UI UPDATES APPLIED) ---
function renderAll() {
  hideRedundantAuditCard();
  renderPostureBar();
  APP_CONFIG.ACCOUNTS.forEach(acct => renderAccountCard(acct));
}

function renderPostureBar() {
  const bar = document.getElementById('posture-bar');
  if (!bar) return;
  const evalData = appState.lastEval || {};
  const posture = evalData.posture || 'CAUTION 50/50';
  const isFullRisk = posture.includes('100');
  const dateColor = isFullRisk ? '#ff5252' : '#00e5ff';

  bar.innerHTML = `
    <div class="posture-item">
      <span class="lbl">WINDOW</span>
      <span class="val" style="color:${dateColor};font-weight:700;">Q1 2027 FREEZE</span>
    </div>
    <div class="posture-item">
      <span class="lbl">POSTURE</span>
      <span class="val" style="color:${dateColor};font-weight:700;">${posture}</span>
    </div>
    <div class="posture-item">
      <span class="lbl">TOTAL NAV</span>
      <span class="val">$${Math.round(APP_CONFIG.ACCOUNTS.reduce((s, a) => s + calcAccountNAV(a), 0)).toLocaleString()}</span>
    </div>
  `;
}

function renderAccountCard(acct) {
  const container = document.getElementById(`card-${acct.toLowerCase()}`) || document.getElementById(`acct-${acct}`);
  if (!container) return;

  const acctData = appState.accounts[acct];
  const nav = calcAccountNAV(acct);
  const evalHoldings = appState.lastEval?.accounts?.[acct]?.holdings || {};

  // Update 1: 4-Column Table Header (Ticker, Shs, Price, Action) - Value column removed
  let html = `
    <div class="acct-header" style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
      <div>
        <strong style="font-size:1.05rem;">${acct}</strong>
        <span style="font-size:0.8rem;opacity:0.75;margin-left:6px;">NAV $${Math.round(nav).toLocaleString()}</span>
      </div>
      <div style="font-size:0.82rem;">
        Cash: <input type="number" step="0.01" value="${acctData.cash}"
          onchange="updateCash('${acct}', this.value)"
          style="width:92px;background:#161b22;color:#e6edf3;border:1px solid #30363d;border-radius:4px;padding:2px 4px;text-align:right;">
        <button onclick="addHoldingRow('${acct}')" style="margin-left:6px;padding:2px 7px;border-radius:4px;background:#21262d;color:#58a6ff;border:1px solid #30363d;">+</button>
      </div>
    </div>
    <table class="holdings-table" style="width:100%;border-collapse:collapse;table-layout:fixed;">
      <thead>
        <tr style="border-bottom:1px solid #30363d;font-size:0.74rem;color:#8b949e;text-align:right;">
          <th style="text-align:left;width:28%;padding:4px 2px;">Ticker</th>
          <th style="width:22%;padding:4px 2px;">Shs</th>
          <th style="width:26%;padding:4px 2px;">Price</th>
          <th style="width:24%;padding:4px 2px;">Action</th>
        </tr>
      </thead>
      <tbody>
  `;

  acctData.holdings.forEach((h, idx) => {
    const sym = h.ticker.toUpperCase();
    const isCashProxy = APP_CONFIG.CASH_TICKERS.includes(sym);
    const q = appState.quotes[sym] || {};
    const sma = appState.smas[sym] || {};
    const ruleInfo = evalHoldings[sym] || {};

    const price = q.price || h.avgCost || 0;
    const pctChange = typeof q.pctChange === 'number' ? q.pctChange : 0;
    const posValue = h.shares * price;

    // Derive Stop, Limit, Skip levels
    const stopPx = ruleInfo.stop ?? (sma.sma20 ? sma.sma20 * 0.98 : price * 0.94);
    const limitPx = ruleInfo.limit ?? (price * 1.005);
    const skipPx = ruleInfo.skip ?? (price * 1.025);

    // Update 4: Numeric-only Action Delta (+60, -54, 0) without LMT / SKP / STP text
    const rawDelta = typeof ruleInfo.delta === 'number' ? Math.round(ruleInfo.delta) : 0;
    const deltaText = rawDelta > 0 ? `+${rawDelta}` : `${rawDelta}`;
    const deltaColor = rawDelta > 0 ? '#00e676' : (rawDelta < 0 ? '#ff5252' : '#00e5ff');
    const isBuying = rawDelta > 0;

    // Update 4: Compact Red / Blue / Green daily % change indicator above ticker
    let pctColor = '#38bdf8'; // Blue for flat/neutral
    if (pctChange > 0.05) pctColor = '#00e676'; // Green
    else if (pctChange < -0.05) pctColor = '#ff5252'; // Red
    const pctSign = pctChange > 0 ? '+' : '';
    const pctLabel = `${pctSign}${pctChange.toFixed(2)}%`;

    // Update 3: Dynamic Stock Price Color-Coding
    // Red (#ff5252) if below Stop or above Skip ceiling
    // Green (#00e676) if within Limit (when buying) or safely above Stop (with buffer)
    // Orange (#fb923c) if outside Limit, between Stop and Skip
    let priceColor = '#e6edf3';
    if (!isCashProxy && price > 0) {
      if (price < stopPx || price > skipPx) {
        priceColor = '#ff5252';
      } else if (isBuying) {
        priceColor = price <= limitPx ? '#00e676' : '#fb923c';
      } else {
        const safeBuffer = stopPx + (skipPx - stopPx) * 0.25;
        priceColor = price >= safeBuffer ? '#00e676' : '#fb923c';
      }
    }

    // Update 2: Thin 3-column sub-row along the bottom of every stock position
    const leftSubLabel = isBuying
      ? `LMT $${limitPx.toFixed(2)}`
      : `STP $${stopPx.toFixed(2)}`;
    const midSubLabel = `$${Math.round(posValue).toLocaleString()}`;
    const rightSubLabel = `SKP $${skipPx.toFixed(2)}`;

    const borderBottomStyle = isCashProxy ? 'border-bottom:1px solid #21262d;' : 'border-bottom:none;';

    html += `
      <tr style="${borderBottomStyle}">
        <td style="text-align:left;padding:6px 2px 2px 2px;vertical-align:bottom;">
          <div style="font-size:0.66rem;font-weight:700;line-height:1.1;color:${pctColor};margin-bottom:1px;">
            ${pctLabel}
          </div>
          <div style="display:flex;align-items:center;gap:3px;">
            <input type="text" value="${sym}"
              onchange="updateHoldingField('${acct}', ${idx}, 'ticker', this.value)"
              style="width:54px;background:transparent;color:#f0f6fc;font-weight:700;font-size:0.92rem;border:none;padding:0;text-transform:uppercase;">
            <button onclick="removeHoldingRow('${acct}', ${idx})" title="Delete"
              style="background:none;border:none;color:#6e7681;font-size:0.72rem;padding:0 2px;cursor:pointer;">×</button>
          </div>
        </td>
        <td style="text-align:right;padding:6px 2px 2px 2px;vertical-align:bottom;">
          <input type="number" step="any" value="${h.shares}"
            onchange="updateHoldingField('${acct}', ${idx}, 'shares', this.value)"
            style="width:100%;background:transparent;color:#c9d1d9;font-size:0.88rem;border:none;text-align:right;padding:0;">
        </td>
        <td style="text-align:right;padding:6px 2px 2px 2px;vertical-align:bottom;font-weight:700;font-size:0.9rem;color:${priceColor};">
          $${price.toFixed(2)}
        </td>
        <td style="text-align:right;padding:6px 2px 2px 2px;vertical-align:bottom;font-weight:800;font-size:0.95rem;color:${deltaColor};">
          ${deltaText}
        </td>
      </tr>
    `;

    if (!isCashProxy) {
      html += `
        <tr class="pos-subrow" style="border-bottom:1px solid #21262d;font-size:0.68rem;line-height:1.15;color:#8b949e;">
          <td colspan="4" style="padding:1px 2px 5px 2px;">
            <div style="display:flex;justify-content:space-between;align-items:center;width:100%;">
              <span style="color:${isBuying ? '#00e676' : '#8b949e'};text-align:left;flex:1;">${leftSubLabel}</span>
              <span style="color:#c9d1d9;font-weight:600;text-align:center;flex:1;">${midSubLabel}</span>
              <span style="color:#ff7b72;text-align:right;flex:1;">${rightSubLabel}</span>
            </div>
          </td>
        </tr>
      `;
    } else {
      html += `
        <tr class="pos-subrow" style="border-bottom:1px solid #21262d;font-size:0.68rem;line-height:1.15;color:#8b949e;">
          <td colspan="4" style="padding:1px 2px 5px 2px;text-align:center;color:#c9d1d9;font-weight:600;">
            ${midSubLabel}
          </td>
        </tr>
      `;
    }
  });

  html += `</tbody></table>`;
  container.innerHTML = html;
}

// --- INLINE EDITING HANDLERS ---
window.updateCash = function(acct, val) {
  appState.accounts[acct].cash = parseFloat(val) || 0;
  saveLocalState();
  runEvaluationAndRender();
};

window.updateHoldingField = function(acct, idx, field, val) {
  const item = appState.accounts[acct].holdings[idx];
  if (!item) return;
  if (field === 'ticker') {
    item.ticker = val.toUpperCase().trim();
  } else {
    item[field] = parseFloat(val) || 0;
  }
  saveLocalState();
  runEvaluationAndRender();
};

window.addHoldingRow = function(acct) {
  appState.accounts[acct].holdings.push({ ticker: 'NEW', shares: 0, avgCost: 0 });
  saveLocalState();
  renderAccountCard(acct);
};

window.removeHoldingRow = function(acct, idx) {
  appState.accounts[acct].holdings.splice(idx, 1);
  saveLocalState();
  runEvaluationAndRender();
};

function setStatus(msg) {
  const el = document.getElementById('status-text');
  if (el) el.textContent = msg;
}
