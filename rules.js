/* rules.js - Portfolio Ruleset Engine (Q1 2027 Freeze Baseline)
   Evaluates HAMTC, OE, and ROTH accounts against macro regime posture,
   20D/50D/200D SMAs, and computes Stop (STP), Limit (LMT), Skip (SKP),
   and whole-share execution deltas using each card's selected ruleset.
*/

(function (global) {
  'use strict';

  const CASH_PROXIES = ['SGOV', 'VMFXX', 'VFMXX', 'SPAXX', 'FDRXX', 'CASH'];
  const DOLLAR_PEGGED = ['VMFXX', 'VFMXX', 'SPAXX', 'FDRXX', 'CASH'];

  const RULESET_PROFILES = {
    'APEX v2.1': {
      stopAtrMult: 1.5,
      stopSmaBuffer: 0.98,
      limitBuffer: 0.005,
      skipBuffer: 0.020,
      maxPositionWeight: 0.25,
      maxSlots: 4
    },
    'APEX v2.2': {
      stopAtrMult: 1.5,
      stopSmaBuffer: 0.98,
      limitBuffer: 0.005,
      skipBuffer: 0.025,
      maxPositionWeight: 0.25,
      maxSlots: 4
    },
    'APEX v2.3': {
      stopAtrMult: 1.5,
      stopSmaBuffer: 0.98,
      limitBuffer: 0.005,
      skipBuffer: 0.025,
      maxPositionWeight: 0.30,
      maxSlots: 4
    },
    'APEX v2.4': {
      stopAtrMult: 1.4,
      stopSmaBuffer: 0.985,
      limitBuffer: 0.005,
      skipBuffer: 0.025,
      maxPositionWeight: 0.30,
      maxSlots: 4
    },
    'APEX v4.4': {
      stopAtrMult: 1.5,
      stopSmaBuffer: 0.98,
      limitBuffer: 0.006,
      skipBuffer: 0.030,
      maxPositionWeight: 0.35,
      maxSlots: 3
    },
    'T4 v1.2': {
      stopAtrMult: 1.5,
      stopSmaBuffer: 0.98,
      limitBuffer: 0.005,
      skipBuffer: 0.025,
      maxPositionWeight: 0.50,
      maxSlots: 2
    },
    'APEX Breakout': {
      stopAtrMult: 1.6,
      stopSmaBuffer: 0.98,
      limitBuffer: 0.006,
      skipBuffer: 0.030,
      maxPositionWeight: 0.25,
      maxSlots: 5
    }
  };

  const DEFAULT_ACCOUNT_RULES = {
    HAMTC: {
      ruleset: 'APEX Breakout',
      cashSweep: 'SGOV',
      ...RULESET_PROFILES['APEX Breakout']
    },
    OE: {
      ruleset: 'APEX v2.3',
      cashSweep: 'SGOV',
      ...RULESET_PROFILES['APEX v2.3']
    },
    ROTH: {
      ruleset: 'APEX v2.3',
      cashSweep: 'VMFXX',
      ...RULESET_PROFILES['APEX v2.3']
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
      const baseAcct = DEFAULT_ACCOUNT_RULES[acct];
      const selectedName = acctData.ruleset || baseAcct.ruleset;
      const profile = RULESET_PROFILES[selectedName] || baseAcct;

      let nav = Number(acctData.cash) || 0;
      acctData.holdings.forEach((h) => {
        const px = getEffectivePrice(h.ticker, h.avgCost, quotes);
        nav += (Number(h.shares) || 0) * px;
      });

      const equityHoldings = acctData.holdings.filter(
        (h) => !CASH_PROXIES.includes(String(h.ticker || '').toUpperCase().trim())
      );

      const targetEquityBudget = nav * equityRatio;
      const effectiveSlots = Math.max(equityHoldings.length, 1);
      const perSlotTarget =
        equityHoldings.length > 0
          ? Math.min(targetEquityBudget / effectiveSlots, nav * profile.maxPositionWeight)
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

        const atrStop = sma.atr14 ? price - sma.atr14 * profile.stopAtrMult : null;
        const smaStop = sma.sma20 ? sma.sma20 * profile.stopSmaBuffer : null;
        const rawStop =
          atrStop && smaStop
            ? Math.max(atrStop, smaStop)
            : atrStop || smaStop || price * 0.94;

        const stop = Number(rawStop.toFixed(2));
        const limit = Number((price * (1 + profile.limitBuffer)).toFixed(2));
        const skip = Number((price * (1 + profile.skipBuffer)).toFixed(2));

        const below20Sma = sma.sma20 ? price < sma.sma20 : false;
        const belowStop = price < stop;

        let targetShares = Math.floor(perSlotTarget / price);
        if (belowStop || below20Sma) {
          targetShares = 0;
        }

        const rawDelta = targetShares - shares;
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
        ruleset: selectedName,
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
    RULESET_PROFILES,
    DEFAULT_ACCOUNT_RULES
  };
})(typeof window !== 'undefined' ? window : this);
