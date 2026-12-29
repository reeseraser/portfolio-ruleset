(function () {
  "use strict";

  const HAMTC_WEIGHTS = {
    RYZ: 0.232,
    GNRC: 0.222,
    CRWD: 0.219,
    MU: 0.173,
    TTMI: 0.153
  };

  const APEX_STATES = {
    BULL: { eq: 0.70, gld: 0.075, dbmf: 0.075, cash: 0.15, eqScale: 1.00, postureBox: "100/0", label: "STATE 1 BULL" },
    CAUTION: { eq: 0.40, gld: 0.125, dbmf: 0.125, cash: 0.35, eqScale: 0.50, postureBox: "50/50", label: "STATE 2 CAUTION" },
    BEAR: { eq: 0.00, gld: 0.125, dbmf: 0.125, cash: 0.75, eqScale: 0.00, postureBox: "0/100", label: "STATE 3 BEAR" }
  };

  const HEDGE_TICKERS = new Set(["GLD", "DBMF"]);
  const SWEEP_TICKERS = new Set(["VMFXX", "SGOV", "CASH"]);

  function getPrice(sym, quotes) {
    const s = (sym || "").toUpperCase();
    if (s === "VMFXX" || s === "CASH") return 1.0;
    if (quotes[s] && quotes[s].c > 0) return quotes[s].c;
    if (s === "SGOV") return 100.4;
    return 0;
  }

  function detectMacroState(spy, quotes) {
    const price = spy && spy.price ? spy.price : (quotes.SPY ? quotes.SPY.c : null);
    const prevClose = spy && spy.prevClose ? spy.prevClose : (quotes.SPY ? quotes.SPY.pc : price);
    const sma200 = spy && spy.sma200 ? spy.sma200 : null;

    const gates = {
      bull: "--",
      bear: "--",
      caution: "--",
      cb3: "CLEAR",
      cb10: "CLEAR"
    };

    if (!price || !sma200) {
      gates.caution = "ACTIVE (TAP QUOTES)";
      return { stateKey: "CAUTION", gates: gates };
    }

    const dist200 = (price - sma200) / sma200;
    const dayDrop = prevClose > 0 ? (price - prevClose) / prevClose : 0;

    if (dayDrop <= -0.03) gates.cb3 = "TRIPPED";
    if (dist200 <= -0.10) gates.cb10 = "TRIPPED";

    if (gates.cb10 === "TRIPPED" || dist200 < -0.015) {
      gates.bull = "CLEAR";
      gates.caution = "CLEAR";
      gates.bear = "TRIPPED";
      return { stateKey: "BEAR", gates: gates };
    }

    if (gates.cb3 === "TRIPPED" || Math.abs(dist200) <= 0.015) {
      gates.bull = "CLEAR";
      gates.bear = "CLEAR";
      gates.caution = "ACTIVE";
      return { stateKey: "CAUTION", gates: gates };
    }

    gates.bull = "ACTIVE";
    gates.bear = "CLEAR";
    gates.caution = "CLEAR";
    return { stateKey: "BULL", gates: gates };
  }

  function computeNav(acctData, quotes) {
    let total = Number(acctData.cash) || 0;
    (acctData.positions || []).forEach(function (p) {
      const px = getPrice(p.ticker, quotes);
      total += (Number(p.shares) || 0) * px;
    });
    return total;
  }

  function computeStopPrice(sym, price, avgCost, smas) {
    if (!price || price <= 0 || sym === "VMFXX" || sym === "SGOV" || sym === "CASH") return null;
    const s20 = smas[sym] ? smas[sym].sma20 : null;
    // Protective stop: 20D SMA if available, otherwise 8% trailing/hard stop from higher of current price or avg cost
    const refHigh = Math.max(price, Number(avgCost) || 0);
    const pctStop = +(refHigh * 0.92).toFixed(2);
    if (s20 && s20 > 0) {
      return +Math.min(s20, price * 0.985).toFixed(2);
    }
    return pctStop;
  }

  function buildOrder(ticker, curShares, targetShares, price, exitFlag, stopPrice, note) {
    const delta = Math.round(targetShares - curShares);
    let limitPrice = null;
    if (price > 0 && delta !== 0 && ticker !== "VMFXX") {
      limitPrice = delta > 0 ? +(price * 1.0025).toFixed(2) : +(price * 0.9975).toFixed(2);
    }
    return {
      ticker: ticker,
      curShares: curShares,
      targetShares: Math.max(0, Math.round(targetShares)),
      delta: delta,
      limitPrice: limitPrice,
      stopPrice: stopPrice,
      exitFlag: Boolean(exitFlag),
      note: note || ""
    };
  }

  function evalHamtc(acctData, macroCfg, quotes, smas) {
    const nav = computeNav(acctData, quotes);
    const curMap = {};
    const avgMap = {};
    (acctData.positions || []).forEach(function (p) {
      const s = (p.ticker || "").toUpperCase();
      curMap[s] = (curMap[s] || 0) + (Number(p.shares) || 0);
      avgMap[s] = Number(p.avgCost) || 0;
    });

    const orders = [];
    let allocatedDollars = 0;

    Object.keys(HAMTC_WEIGHTS).forEach(function (sym) {
      const px = getPrice(sym, quotes);
      const curShs = curMap[sym] || 0;
      const s20 = smas[sym] ? smas[sym].sma20 : null;
      const below20 = px > 0 && s20 !== null && px < s20;

      const targetWeight = below20 ? 0 : HAMTC_WEIGHTS[sym] * macroCfg.eqScale;
      const targetDollars = nav * targetWeight;
      const targetShs = px > 0 ? Math.floor(targetDollars / px) : 0;

      allocatedDollars += targetShs * px;
      const stopPx = (targetShs > 0 || curShs > 0) ? computeStopPrice(sym, px, avgMap[sym], smas) : null;
      const note = px <= 0 ? "TAP QUOTES" : "";
      orders.push(buildOrder(sym, curShs, targetShs, px, below20, stopPx, note));
      delete curMap[sym];
    });

    const sgovPx = getPrice("SGOV", quotes);
    const sgovCur = curMap.SGOV || 0;
    const sweepDollars = Math.max(0, nav - allocatedDollars);
    const sgovTarget = sgovPx > 0 ? Math.floor(sweepDollars / sgovPx) : 0;
    orders.push(buildOrder("SGOV", sgovCur, sgovTarget, sgovPx, false, null, ""));
    delete curMap.SGOV;

    Object.keys(curMap).forEach(function (extraSym) {
      const px = getPrice(extraSym, quotes);
      orders.push(buildOrder(extraSym, curMap[extraSym], 0, px, false, null, "NON-SLEEVE"));
    });

    return {
      ruleset: "V2.1-Breakout",
      nav: nav,
      orders: orders
    };
  }

  function evalApex(acctName, acctData, macroCfg, quotes, smas) {
    const nav = computeNav(acctData, quotes);
    const sweepTicker = acctName === "Roth_IRA" ? "VMFXX" : "SGOV";
    const curMap = {};
    const avgMap = {};
    (acctData.positions || []).forEach(function (p) {
      const s = (p.ticker || "").toUpperCase();
      curMap[s] = (curMap[s] || 0) + (Number(p.shares) || 0);
      avgMap[s] = Number(p.avgCost) || 0;
    });

    const equityTickers = Object.keys(curMap).filter(function (sym) {
      return !HEDGE_TICKERS.has(sym) && !SWEEP_TICKERS.has(sym) && curMap[sym] > 0;
    });

    if (equityTickers.length === 0) {
      equityTickers.push("QQQ");
    }

    const orders = [];
    let allocatedDollars = 0;

    const passingEquities = equityTickers.filter(function (sym) {
      const px = getPrice(sym, quotes);
      const s20 = smas[sym] ? smas[sym].sma20 : null;
      const below20 = px > 0 && s20 !== null && px < s20;
      return !below20;
    });

    const perEqWeight = passingEquities.length > 0 ? (macroCfg.eq / passingEquities.length) : 0;

    equityTickers.forEach(function (sym) {
      const px = getPrice(sym, quotes);
      const curShs = curMap[sym] || 0;
      const s20 = smas[sym] ? smas[sym].sma20 : null;
      const below20 = px > 0 && s20 !== null && px < s20;

      const weight = below20 ? 0 : perEqWeight;
      const targetShs = px > 0 ? Math.floor((nav * weight) / px) : 0;
      allocatedDollars += targetShs * px;
      const stopPx = (targetShs > 0 || curShs > 0) ? computeStopPrice(sym, px, avgMap[sym], smas) : null;
      const note = px <= 0 ? "TAP QUOTES" : "";
      orders.push(buildOrder(sym, curShs, targetShs, px, below20, stopPx, note));
      delete curMap[sym];
    });

    [
      { sym: "GLD", weight: macroCfg.gld },
      { sym: "DBMF", weight: macroCfg.dbmf }
    ].forEach(function (h) {
      const px = getPrice(h.sym, quotes);
      const curShs = curMap[h.sym] || 0;
      const targetShs = px > 0 ? Math.floor((nav * h.weight) / px) : 0;
      allocatedDollars += targetShs * px;
      const stopPx = (targetShs > 0 || curShs > 0) ? computeStopPrice(h.sym, px, avgMap[h.sym], smas) : null;
      const note = px <= 0 ? "TAP QUOTES" : "";
      orders.push(buildOrder(h.sym, curShs, targetShs, px, false, stopPx, note));
      delete curMap[h.sym];
    });

    const sweepPx = getPrice(sweepTicker, quotes);
    const sweepCur = curMap[sweepTicker] || 0;
    const sweepDollars = Math.max(0, nav - allocatedDollars);
    const sweepTarget = sweepPx > 0
      ? (sweepTicker === "VMFXX" ? +sweepDollars.toFixed(2) : Math.floor(sweepDollars / sweepPx))
      : 0;
    orders.push(buildOrder(sweepTicker, sweepCur, sweepTarget, sweepPx, false, null, ""));
    delete curMap[sweepTicker];

    return {
      ruleset: "APEX-Lite v2.3",
      nav: nav,
      orders: orders
    };
  }

  function evaluateAll(ctx) {
    const macro = detectMacroState(ctx.spy, ctx.quotes || {});
    const macroCfg = APEX_STATES[macro.stateKey];

    const hamtcRes = evalHamtc(ctx.holdings.HAMTC, macroCfg, ctx.quotes || {}, ctx.smas || {});
    const rothRes = evalApex("Roth_IRA", ctx.holdings.Roth_IRA, macroCfg, ctx.quotes || {}, ctx.smas || {});
    const oeRes = evalApex("OE", ctx.holdings.OE, macroCfg, ctx.quotes || {}, ctx.smas || {});

    const actionTickets = [];
    [
      { name: "HAMTC", res: hamtcRes },
      { name: "Roth_IRA", res: rothRes },
      { name: "OE", res: oeRes }
    ].forEach(function (item) {
      item.res.orders.forEach(function (o) {
        if (o.delta !== 0) {
          const sign = o.delta > 0 ? "+" : "";
          actionTickets.push(item.name + ":" + o.ticker + " " + sign + o.delta);
        }
      });
    });

    return {
      asOf: ctx.asOf,
      stateKey: macro.stateKey,
      postureBox: macroCfg.postureBox,
      regimeLabel: macroCfg.label,
      gates: macro.gates,
      accounts: {
        HAMTC: hamtcRes,
        Roth_IRA: rothRes,
        OE: oeRes
      },
      summaryText: actionTickets.length ? actionTickets.join(" | ") : "No trades required"
    };
  }

  window.PortfolioRules = {
    evaluateAll: evaluateAll
  };
})();
