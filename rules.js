/* ==========================================================================
   Portfolio Ruleset Engine — rules.js (Updated: 2027-01-01)
   Includes: APEX-Lite v2.4, APEX-Lite v2.2, Apex-Breakout V2.3,
             Apex-Sim V4.4, and T4 Master V1.2
   Fixes:
   1. Auto-injects missing target rows (SGOV, VMFXX, DBMF, GLD, BTAL)
   2. Preserves 2-decimal cent precision on VMFXX / CASH money market sweeps
   3. Fixes BULL_T1 activation when VIX is omitted (defaults to 17.5 < 18.0)
   4. Restricts limitBuy and gapSkipCeil to buy orders (delta > 0) only
   ========================================================================== */

const RULESET_CATALOG = {
  "APEX-Lite-v2.4": {
    id: "APEX-Lite-v2.4",
    label: "APEX-Lite v2.4 (Core Production)",
    freezeThru: "2027-03-31",
    atrMultiplier: 3.0,
    limitOffsetPct: 0.0025,
    gapSkipPct: 0.0150,
    driftFloorPct: 0.0,
    driftFloorUsd: 0
  },
  "APEX-Lite-v2.2": {
    id: "APEX-Lite-v2.2",
    label: "APEX-Lite v2.2 (Cash Sweep Benchmark)",
    freezeThru: "2027-03-31",
    atrMultiplier: 2.5,
    limitOffsetPct: 0.0025,
    gapSkipPct: 0.0150,
    driftFloorPct: 0.0,
    driftFloorUsd: 0
  },
  "Apex-Breakout-V2.3": {
    id: "Apex-Breakout-V2.3",
    label: "Apex-Breakout V2.3 (Stage-2 Satellite)",
    freezeThru: "2027-03-31",
    atrMultiplier: 2.5,
    stopClampMinPct: 0.065,
    stopClampMaxPct: 0.085,
    earningsBlackoutDays: 5,
    limitOffsetPct: 0.0025,
    gapSkipPct: 0.0150,
    driftFloorPct: 0.0,
    driftFloorUsd: 0
  },
  "Apex-Sim-V4.4": {
    id: "Apex-Sim-V4.4",
    label: "Apex-Sim V4.4 (2P Sector ETP)",
    freezeThru: "2027-03-31",
    fixedTrailingStopPct: 0.065,
    limitOffsetPct: 0.0025,
    gapSkipPct: 0.0150,
    driftFloorPct: 0.025,
    driftFloorUsd: 500
  },
  "T4-Master-V1.2": {
    id: "T4-Master-V1.2",
    label: "T4 Master V1.2 (Crisis-Alpha 2P)",
    freezeThru: "2027-03-31",
    btalTrailingStopPct: 0.050,
    qqqSkimPct: 0.050,
    limitOffsetPct: 0.0025,
    gapSkipPct: 0.0150,
    driftFloorPct: 0.0,
    driftFloorUsd: 0
  }
};

const BASELINE_FALLBACK_PRICES = {
  VMFXX: 1.00,
  CASH: 1.00,
  SGOV: 100.40,
  DBMF: 30.73,
  BTAL: 12.67,
  GLD: 242.00
};

function getSweepTicker(acctName) {
  return (acctName || "").toUpperCase().indexOf("ROTH") !== -1 ? "VMFXX" : "SGOV";
}

function resolveAccountRuleset(acctName, explicitRuleset) {
  if (explicitRuleset && RULESET_CATALOG[explicitRuleset]) {
    return explicitRuleset;
  }
  const upper = (acctName || "").toUpperCase();
  if (upper.indexOf("HAMTC") !== -1) return "Apex-Breakout-V2.3";
  return "APEX-Lite-v2.4";
}

function getMacroTier(marketData) {
  const regime = (marketData && marketData.regime) || "CAUTION_50";
  const hasVix = marketData && typeof marketData.vix === "number" && !isNaN(marketData.vix);
  const vix = hasVix ? marketData.vix : 17.5;

  if (regime === "DEEP_BEAR_25" || vix >= 33.0) return "CRISIS_T4";
  if (regime === "BEAR_0" || vix >= 25.0) return "BEAR_T3";
  if (regime === "BULL_100" && vix < 18.0) return "BULL_T1";
  return "CAUTION_T2";
}

function resolveTickerPrice(sym, currentPrice, marketData) {
  const s = (sym || "").toUpperCase();
  if (s === "VMFXX" || s === "CASH") return 1.0;
  if (currentPrice && currentPrice > 0) return currentPrice;
  if (marketData && marketData.quotes && marketData.quotes[s] && marketData.quotes[s].c > 0) {
    return marketData.quotes[s].c;
  }
  return BASELINE_FALLBACK_PRICES[s] || 0;
}

function ensureTargetRow(portfolioRows, ticker, marketData) {
  const sym = (ticker || "").toUpperCase();
  if (!sym) return;
  const existing = portfolioRows.find((r) => (r.ticker || "").toUpperCase() === sym);
  if (existing) {
    if (!existing.price || existing.price <= 0) {
      existing.price = resolveTickerPrice(sym, 0, marketData);
    }
    return;
  }
  portfolioRows.push({
    ticker: sym,
    shares: 0,
    avgCost: 0,
    price: resolveTickerPrice(sym, 0, marketData),
    cash: 0,
    injected: true
  });
}

function calculateStopPrice(rulesetId, row, stats) {
  const sym = (row.ticker || "").toUpperCase();
  if (sym === "VMFXX" || sym === "SGOV" || sym === "CASH") return 0;

  const px = row.price || 0;
  const highWater = Math.max(row.highWater || 0, px, row.avgCost || 0);
  if (!highWater) return 0;

  const atr = (stats && stats.atr14) || 0;
  const spec = RULESET_CATALOG[rulesetId] || RULESET_CATALOG["APEX-Lite-v2.4"];

  if (rulesetId === "Apex-Sim-V4.4") {
    return highWater * (1 - spec.fixedTrailingStopPct);
  }

  if (rulesetId === "T4-Master-V1.2") {
    if (sym === "BTAL") {
      return highWater * (1 - spec.btalTrailingStopPct);
    }
    return atr > 0 ? Math.max(0, highWater - (2.5 * atr)) : highWater * 0.92;
  }

  if (rulesetId === "Apex-Breakout-V2.3") {
    const rawAtrStop = atr > 0 ? (highWater - (spec.atrMultiplier * atr)) : (highWater * 0.925);
    const minFloor = highWater * (1 - spec.stopClampMaxPct);
    const maxCeil = highWater * (1 - spec.stopClampMinPct);
    return Math.min(maxCeil, Math.max(minFloor, rawAtrStop));
  }

  if (atr > 0) {
    return Math.max(0, highWater - (spec.atrMultiplier * atr));
  }
  return highWater * (rulesetId === "APEX-Lite-v2.4" ? 0.91 : 0.925);
}

function computeRulesetTargets(portfolioRows, acctName, rulesetId, marketData, trackingStats) {
  const rs = resolveAccountRuleset(acctName, rulesetId);
  const tier = getMacroTier(marketData);
  const sweepSym = getSweepTicker(acctName);
  const spec = RULESET_CATALOG[rs];

  const isSweep = (sym) => sym === "SGOV" || sym === "VMFXX" || sym === "CASH";
  const isCrisisAlt = (sym) => sym === "GLD" || sym === "DBMF" || sym === "BTAL";

  portfolioRows.forEach((r) => {
    r.price = resolveTickerPrice(r.ticker, r.price, marketData);
  });

  if (rs === "APEX-Lite-v2.4") {
    let eqPool = 0.40, dbmfWt = 0.25, gldWt = 0.0, btalWt = 0.0, sweepWt = 0.35;

    if (tier === "BULL_T1") {
      eqPool = 0.70; gldWt = 0.075; dbmfWt = 0.075; btalWt = 0.0; sweepWt = 0.15;
    } else if (tier === "CAUTION_T2") {
      eqPool = 0.40; gldWt = 0.0; dbmfWt = 0.25; btalWt = 0.0; sweepWt = 0.35;
    } else if (tier === "BEAR_T3") {
      eqPool = 0.0; gldWt = 0.0; dbmfWt = 0.50; btalWt = 0.0; sweepWt = 0.50;
    } else if (tier === "CRISIS_T4") {
      eqPool = 0.0; gldWt = 0.0; dbmfWt = 0.50; btalWt = 0.20; sweepWt = 0.30;
    }

    if (gldWt > 0) ensureTargetRow(portfolioRows, "GLD", marketData);
    if (dbmfWt > 0) ensureTargetRow(portfolioRows, "DBMF", marketData);
    if (btalWt > 0) ensureTargetRow(portfolioRows, "BTAL", marketData);
    if (sweepWt > 0) ensureTargetRow(portfolioRows, sweepSym, marketData);

    const eqRows = portfolioRows.filter((r) => {
      const s = r.ticker.toUpperCase();
      return !isSweep(s) && !isCrisisAlt(s);
    });
    const perEqWt = eqRows.length > 0 ? (eqPool / eqRows.length) : 0;

    portfolioRows.forEach((r) => {
      const s = r.ticker.toUpperCase();
      if (s === "GLD") r.targetWt = gldWt;
      else if (s === "DBMF") r.targetWt = dbmfWt;
      else if (s === "BTAL") r.targetWt = btalWt;
      else if (s === sweepSym) r.targetWt = sweepWt;
      else if (isSweep(s)) r.targetWt = 0;
      else r.targetWt = perEqWt;
    });
  }

  else if (rs === "APEX-Lite-v2.2") {
    let eqPool = 0.50, sweepWt = 0.50;
    if (tier === "BULL_T1") { eqPool = 0.85; sweepWt = 0.15; }
    else if (tier === "CAUTION_T2") { eqPool = 0.50; sweepWt = 0.50; }
    else { eqPool = 0.0; sweepWt = 1.00; }

    if (sweepWt > 0) ensureTargetRow(portfolioRows, sweepSym, marketData);

    const eqRows = portfolioRows.filter((r) => !isSweep(r.ticker.toUpperCase()));
    const perEqWt = eqRows.length > 0 ? (eqPool / eqRows.length) : 0;

    portfolioRows.forEach((r) => {
      const s = r.ticker.toUpperCase();
      if (s === sweepSym) r.targetWt = sweepWt;
      else if (isSweep(s)) r.targetWt = 0;
      else r.targetWt = perEqWt;
    });
  }

  else if (rs === "Apex-Breakout-V2.3") {
    const baseWeights = { RYZ: 0.232, GNRC: 0.222, CRWD: 0.219, MU: 0.173, TTMI: 0.153 };
    let eqScale = 0.50;
    if (tier === "BULL_T1") eqScale = 1.00;
    else if (tier === "CAUTION_T2") eqScale = 0.50;
    else eqScale = 0.00;

    const activeStocks = portfolioRows.filter((r) => {
      const s = r.ticker.toUpperCase();
      if (isSweep(s)) return false;
      const daysToEarn = r.daysToEarnings !== undefined ? r.daysToEarnings : 99;
      const gainPct = r.avgCost > 0 ? ((r.price - r.avgCost) / r.avgCost) : 0;
      if (daysToEarn <= spec.earningsBlackoutDays && gainPct < 0.15) return false;
      return true;
    });

    const usesDefaultBasket = activeStocks.every((r) => baseWeights[r.ticker.toUpperCase()] !== undefined);
    const defaultSum = activeStocks.reduce((acc, r) => acc + (baseWeights[r.ticker.toUpperCase()] || 0), 0);
    const equalWt = activeStocks.length > 0 ? (1.0 / activeStocks.length) : 0;

    let allocatedEq = 0;
    portfolioRows.forEach((r) => {
      const s = r.ticker.toUpperCase();
      if (isSweep(s)) return;
      const isEligible = activeStocks.indexOf(r) !== -1;
      if (!isEligible || eqScale === 0) {
        r.targetWt = 0;
      } else if (usesDefaultBasket && defaultSum > 0) {
        r.targetWt = (baseWeights[s] / defaultSum) * eqScale;
      } else {
        r.targetWt = equalWt * eqScale;
      }
      allocatedEq += r.targetWt;
    });

    const sweepTargetWt = Math.max(0, 1.0 - allocatedEq);
    if (sweepTargetWt > 0) {
      ensureTargetRow(portfolioRows, sweepSym, marketData);
    }

    portfolioRows.forEach((r) => {
      const s = r.ticker.toUpperCase();
      if (s === sweepSym) r.targetWt = sweepTargetWt;
      else if (isSweep(s)) r.targetWt = 0;
    });
  }

  else if (rs === "Apex-Sim-V4.4") {
    let etpPool = 0.50, sweepWt = 0.50;
    if (tier === "BULL_T1") { etpPool = 1.00; sweepWt = 0.00; }
    else if (tier === "CAUTION_T2") { etpPool = 0.50; sweepWt = 0.50; }
    else if (tier === "BEAR_T3") { etpPool = 0.25; sweepWt = 0.75; }
    else { etpPool = 0.00; sweepWt = 1.00; }

    if (sweepWt > 0) ensureTargetRow(portfolioRows, sweepSym, marketData);

    const etpRows = portfolioRows.filter((r) => !isSweep(r.ticker.toUpperCase())).slice(0, 2);
    const perSlotWt = etpRows.length > 0 ? (etpPool / etpRows.length) : 0;

    portfolioRows.forEach((r) => {
      const s = r.ticker.toUpperCase();
      if (s === sweepSym) r.targetWt = sweepWt;
      else if (isSweep(s)) r.targetWt = 0;
      else if (etpRows.indexOf(r) !== -1) r.targetWt = perSlotWt;
      else r.targetWt = 0;
    });
  }

  else if (rs === "T4-Master-V1.2") {
    let etpPool = 0.50, dbmfWt = 0.25, btalWt = 0.10, sweepWt = 0.15;
    if (tier === "BULL_T1") { etpPool = 1.00; dbmfWt = 0.0; btalWt = 0.0; sweepWt = 0.0; }
    else if (tier === "CAUTION_T2") { etpPool = 0.50; dbmfWt = 0.25; btalWt = 0.10; sweepWt = 0.15; }
    else if (tier === "BEAR_T3") { etpPool = 0.00; dbmfWt = 0.50; btalWt = 0.20; sweepWt = 0.30; }
    else { etpPool = 0.00; dbmfWt = 0.50; btalWt = 0.20; sweepWt = 0.30; }

    if (dbmfWt > 0) ensureTargetRow(portfolioRows, "DBMF", marketData);
    if (btalWt > 0) ensureTargetRow(portfolioRows, "BTAL", marketData);
    if (sweepWt > 0) ensureTargetRow(portfolioRows, sweepSym, marketData);

    const coreEtps = portfolioRows.filter((r) => {
      const s = r.ticker.toUpperCase();
      return !isSweep(s) && !isCrisisAlt(s);
    }).slice(0, 2);
    const perEtpWt = coreEtps.length > 0 ? (etpPool / coreEtps.length) : 0;

    portfolioRows.forEach((r) => {
      const s = r.ticker.toUpperCase();
      if (s === "DBMF") r.targetWt = dbmfWt;
      else if (s === "BTAL") r.targetWt = btalWt;
      else if (s === "GLD") r.targetWt = 0;
      else if (s === sweepSym) r.targetWt = sweepWt;
      else if (isSweep(s)) r.targetWt = 0;
      else if (coreEtps.indexOf(r) !== -1) r.targetWt = perEtpWt;
      else r.targetWt = 0;
    });
  }

  return portfolioRows;
}

function evaluateAccountTickets(portfolioRows, acctName, rulesetId, marketData, trackingStats) {
  const rs = resolveAccountRuleset(acctName, rulesetId);
  const spec = RULESET_CATALOG[rs];
  computeRulesetTargets(portfolioRows, acctName, rs, marketData, trackingStats);

  const nav = portfolioRows.reduce((sum, r) => sum + (r.shares * (r.price || 0)) + (r.cash || 0), 0);
  const tickets = [];

  portfolioRows.forEach((r) => {
    if (r.injected && r.shares === 0 && (!r.targetWt || r.targetWt <= 0)) {
      return;
    }

    const px = r.price || 0;
    const sym = (r.ticker || "").toUpperCase();
    const isMoneyMkt = sym === "VMFXX" || sym === "CASH";
    const stats = (trackingStats && trackingStats[sym]) || {};
    const targetDollars = nav * (r.targetWt || 0);
    const currDollars = r.shares * px;
    const dollarDrift = Math.abs(targetDollars - currDollars);
    const pctDrift = nav > 0 ? (dollarDrift / nav) : 0;

    let targetShs = px > 0
      ? (isMoneyMkt ? Math.round(targetDollars * 100) / 100 : Math.round(targetDollars / px))
      : r.shares;
    let delta = px > 0
      ? (isMoneyMkt ? Math.round((targetShs - r.shares) * 100) / 100 : (targetShs - r.shares))
      : 0;

    if (spec.driftFloorPct > 0 && delta !== 0 && r.targetWt > 0) {
      if (pctDrift < spec.driftFloorPct && dollarDrift < spec.driftFloorUsd) {
        delta = 0;
        targetShs = r.shares;
      }
    }

    const isBuy = delta > 0;
    const limitBuy = (!isMoneyMkt && isBuy && px > 0) ? px * (1 + spec.limitOffsetPct) : 0;
    const gapSkipCeil = (!isMoneyMkt && isBuy && px > 0) ? px * (1 + spec.gapSkipPct) : 0;
    const stopPrice = calculateStopPrice(rs, r, stats);

    const flags = [];
    if (stats.sma20 && px > 0 && px < stats.sma20 && !isMoneyMkt && sym !== "SGOV") {
      flags.push("<20D SMA");
    }
    if (rs === "Apex-Breakout-V2.3" && r.daysToEarnings !== undefined && r.daysToEarnings <= 5) {
      const gainPct = r.avgCost > 0 ? ((px - r.avgCost) / r.avgCost) : 0;
      if (gainPct < 0.15) flags.push("EARNINGS EXIT (T-" + r.daysToEarnings + "d)");
    }

    tickets.push({
      account: acctName,
      ruleset: rs,
      ticker: sym,
      shares: r.shares,
      price: px,
      targetWt: r.targetWt,
      targetShs: targetShs,
      delta: delta,
      limitBuy: limitBuy,
      gapSkipCeil: gapSkipCeil,
      stopPrice: stopPrice,
      flags: flags
    });
  });

  return { account: acctName, ruleset: rs, nav: nav, tickets: tickets };
}
