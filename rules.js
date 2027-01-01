/* rules.js - Portfolio Ruleset Engine (Q1 2027 Freeze Baseline)
   Evaluates HAMTC, OE, and ROTH accounts against macro regime posture,
   20D/50D/200D SMAs, and computes Stop (STP), Limit (LMT), Skip (SKP),
   and whole-share execution deltas for app.js.
*/

(function (global) {
  'use strict';

  const CASH_PROXIES = ['SGOV', 'VMFXX', 'VFMXX', 'SPAXX', 'FDRXX', 'CASH'];
  const DOLLAR_PEGGED = ['VMFXX', 'VFMXX', 'SPAXX', 'FDRXX', 'CASH'];

  const DEFAULT_ACCOUNT_RULES = {
    HAMTC: {
      ruleset: 'V2.1-Breakout / T3-Lite',
      cashSweep: 'SGOV',
      stopAtrMult: 1.5,
      stopSmaBuffer: 0.98,
      limitBuffer: 0.005,
      skipBuffer: 0.025,
      maxPositionWeight: 0.25
    },
    OE: {
      ruleset: 'APEX-Lite v2.3',
      cashSweep: 'SGOV',
      stopAtrMult: 1.5,
      stopSmaBuffer: 0.98,
      limitBuffer: 0.005,
      skipBuffer: 0.025,
      maxPositionWeight: 0.25
    },
    ROTH: {
      ruleset: 'APEX-Lite v2.3 / S2-Core',
      cashSweep: 'VMFXX',
      stopAtrMult: 1.5,
      stopSmaBuffer: 0.98,
      limitBuffer: 0.005,
      skipBuffer: 0.025,
      maxPositionWeight: 0.25
    }
  };

  function getEffectivePrice(ticker, avgCost, quotes) {
    const sym = String(ticker || '').toUpperCase().trim();
    if (DOLLAR_PEGGED.includes(sym)) return 1.0;
    const qPrice = quotes[sym]?.price;
    if (typeof qPrice === 'number' && qPrice > 0) return qPrice;
    const cost = Number(avgCost) || 0;
    if (cost > 0) return cost;
    if (sym === 'SGOV') return 100.40;
    return 0;
  }

  function determineMacroPosture(quotes, smas, config) {
    if (config && config.OVERRIDE_POSTURE) {
      return String(config.OVERRIDE_POSTURE).toUpperCase();
    }

    const spyPrice = quotes?.SPY?.price || 0;
    const spySma200 = smas?.SPY?.sma200 || 0;
    const spySma50 = smas?.SPY?.sma50 || 0;

    if (spyPrice > 0 && spySma200 > 0) {
      // +1.0% SPY 200-DMA upgrade buffer band
      const upgradeFloor = spySma200 * 1.01;
      if (spyPrice >= upgradeFloor && (!spySma50 || spyPrice >= spySma50)) {
        return 'RISK-ON 100/0';
      }
      if (spyPrice < spySma200 * 0.97) {
        return 'DEFENSIVE 25/75';
      }
    }

    return 'CAUTION 50/50';
  }

  function getEquityAllocationRatio(posture) {
    if (posture.includes('100')) return 1.0;
    if (posture.includes('25')) return 0.25;
    return 0.50;
  }

  function evaluatePortfolio(appState) {
    const quotes = appState?.quotes || {};
    const smas = appState?.smas || {};
    const config = appState?.rulesetConfig || {};
    const accounts = appState?.accounts || {};

    const posture = determineMacroPosture(quotes, smas, config);
    const equityRatio = getEquityAllocationRatio(posture);

    const evaluatedAccounts = {};

    ['HAMTC', 'OE', 'ROTH'].forEach((acct) => {
      const acctData = accounts[acct] || { cash: 0, holdings: [] };
      const ruleSet = DEFAULT_ACCOUNT_RULES[acct];

      let nav = Number(acctData.cash) || 0;
      acctData.holdings.forEach((h) => {
        const px = getEffectivePrice(h.ticker, h.avgCost, quotes);
        nav += (Number(h.shares) || 0) * px;
      });

      const equityHoldings = acctData.holdings.filter(
        (h) => !CASH_PROXIES.includes(String(h.ticker || '').toUpperCase().trim())
      );

      const targetEquityBudget = nav * equityRatio;
      const perSlotTarget =
        equityHoldings.length > 0
          ? Math.min(targetEquityBudget / equityHoldings.length, nav * ruleSet.maxPositionWeight)
          : 0;

      const holdingsEval = {};

      acctData.holdings.forEach((h) => {
        const sym = String(h.ticker || '').toUpperCase().trim();
        const shares = Number(h.shares) || 0;
        const sma = smas[sym] || {};
        const price = getEffectivePrice(sym, h.avgCost, quotes);

        if (CASH_PROXIES.includes(sym) || price <= 0) {
          holdingsEval[sym] = {
            delta: 0,
            stop: price,
            limit: price,
            skip: price,
            breached: false
          };
          return;
        }

        // Compute Stop (STP), Limit (LMT), and Gap-Skip Ceiling (SKP)
        const atrStop = sma.atr14 ? price - sma.atr14 * ruleSet.stopAtrMult : null;
        const smaStop = sma.sma20 ? sma.sma20 * ruleSet.stopSmaBuffer : null;
        const rawStop =
          atrStop && smaStop
            ? Math.max(atrStop, smaStop)
            : atrStop || smaStop || price * 0.94;

        const stop = Number(rawStop.toFixed(2));
        const limit = Number((price * (1 + ruleSet.limitBuffer)).toFixed(2));
        const skip = Number((price * (1 + ruleSet.skipBuffer)).toFixed(2));

        // Trend & Stop breach check (<20D SMA or below Stop)
        const below20Sma = sma.sma20 ? price < sma.sma20 : false;
        const belowStop = price < stop;

        let targetShares = Math.floor(perSlotTarget / price);
        if (belowStop || below20Sma) {
          targetShares = 0;
        }

        const rawDelta = targetShares - shares;
        // Suppress tiny 1-share noise unless exiting completely
        const delta =
          targetShares === 0 && shares > 0
            ? -Math.round(shares)
            : Math.abs(rawDelta) >= 1
            ? Math.round(rawDelta)
            : 0;

        holdingsEval[sym] = {
          delta,
          stop,
          limit,
          skip,
          breached: belowStop || below20Sma
        };
      });

      evaluatedAccounts[acct] = {
        ruleset: ruleSet.ruleset,
        nav,
        equityRatio,
        holdings: holdingsEval
      };
    });

    return {
      timestamp: new Date().toISOString(),
      window: 'Q1 2027 Freeze',
      posture,
      equityRatio,
      accounts: evaluatedAccounts
    };
  }

  global.evaluatePortfolio = evaluatePortfolio;
  global.RulesEngine = {
    evaluate: evaluatePortfolio,
    DEFAULT_ACCOUNT_RULES
  };
})(typeof window !== 'undefined' ? window : this);
