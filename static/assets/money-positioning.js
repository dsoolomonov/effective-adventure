/**
 * Money Positioning Analysis (OIES Insight 177) + Contract Roll Analysis + Trading Decision
 * Full-screen overlay dashboard injected into the platform
 */
(function () {
  "use strict";

  const C = {
    bg: "#05070e", card: "#0b101c", border: "#1a2338",
    text: "#e8edf8", muted: "#7e8ba8",
    green: "#10b981", red: "#ef4444", blue: "#3b82f6",
    amber: "#38bdf8", purple: "#8b5cf6", cyan: "#22d3ee",
    accent: "#38bdf8", gold: "#f5b90f",
  };

  let plotlyReady = false;
  let injected = false;

  function loadPlotly(cb) {
    if (plotlyReady) return cb();
    const s = document.createElement("script");
    s.src = "https://cdn.plot.ly/plotly-2.27.0.min.js";
    s.onload = () => { plotlyReady = true; cb(); };
    document.head.appendChild(s);
  }

  function el(tag, a, ch) {
    const e = document.createElement(tag);
    if (a) Object.entries(a).forEach(([k, v]) => {
      if (k === "style" && typeof v === "object") Object.assign(e.style, v);
      else if (k.startsWith("on")) e.addEventListener(k.slice(2).toLowerCase(), v);
      else e.setAttribute(k, v);
    });
    if (ch) { if (typeof ch === "string") e.textContent = ch; else if (Array.isArray(ch)) ch.forEach(c => c && e.appendChild(c)); else e.appendChild(ch); }
    return e;
  }

  function fmt(n) { return n == null ? "N/A" : typeof n === "number" ? n.toLocaleString() : String(n); }

  function card(title, content, extra) {
    const d = el("div", { style: { background: "linear-gradient(180deg, #0d1322 0%, #0a0f1b 100%)", border: `1px solid ${C.border}`, borderRadius: "12px", padding: "18px", marginBottom: "14px", boxShadow: "0 4px 24px rgba(0,0,0,0.35)", ...(extra || {}) } });
    if (title) d.appendChild(el("div", { style: { fontSize: "11.5px", fontWeight: "700", color: C.amber, marginBottom: "12px", textTransform: "uppercase", letterSpacing: "1.2px" } }, title));
    if (typeof content === "string") d.appendChild(el("div", { style: { color: C.text, fontSize: "13px", lineHeight: "1.6" } }, content)); else if (content) d.appendChild(content);
    return d;
  }

  function statBox(label, value, color) {
    const b = el("div", { style: { textAlign: "center", padding: "8px 12px" } });
    b.appendChild(el("div", { style: { fontSize: "10px", color: C.muted, marginBottom: "3px" } }, label));
    b.appendChild(el("div", { style: { fontSize: "17px", fontWeight: "700", color: color || C.text } }, String(value)));
    return b;
  }

  function statRow(stats) {
    const r = el("div", { style: { display: "grid", gridTemplateColumns: `repeat(${Math.min(stats.length, 6)}, 1fr)`, gap: "6px" } });
    stats.forEach(s => r.appendChild(statBox(s[0], s[1], s[2])));
    return r;
  }

  const plotLayout = {
    paper_bgcolor: C.card, plot_bgcolor: C.card,
    font: { color: C.muted, size: 12 },
    margin: { t: 30, b: 50, l: 65, r: 30 },
    xaxis: { gridcolor: "#1e293b", tickfont: { size: 11 } }, yaxis: { gridcolor: "#1e293b", tickfont: { size: 11 } },
    legend: { orientation: "h", y: -0.15, font: { size: 11, color: C.text }, bgcolor: "rgba(0,0,0,0)", itemclick: "toggle", itemdoubleclick: "toggleothers" }, showlegend: true,
    hovermode: "x unified",
  };

  // Live-feed status badge (green when the Bloomberg bridge is pushing fresh
  // ticks; grey "SNAPSHOT" when no live feed). Self-refreshes every 5s while
  // attached to the DOM.
  function liveBadge() {
    const b = el("span", {
      style: {
        fontSize: "10px", fontWeight: "800", letterSpacing: ".05em",
        borderRadius: "999px", padding: "3px 10px", whiteSpace: "nowrap",
        border: "1px solid #334155", color: C.muted, background: "#0b1220",
      },
    }, "○ SNAPSHOT");
    async function tick() {
      if (!document.body.contains(b)) return;
      try {
        const r = await fetch("/api/pricing/live");
        const d = await r.json();
        const s = d.stale_seconds;
        if (d.count && s != null && s < 120) {
          b.textContent = `● LIVE · ${d.count} tickers · ${Math.round(s)}s ago`;
          b.style.color = "#000"; b.style.background = C.green;
          b.style.borderColor = C.green;
        } else if (d.count) {
          const ago = s == null ? "?" : (s > 3600 ? Math.round(s / 3600) + "h" : Math.round(s / 60) + "m");
          b.textContent = `○ STALE · last ${ago} ago`;
          b.style.color = C.gold; b.style.background = "#0b1220";
          b.style.borderColor = C.gold;
        } else {
          b.textContent = "○ SNAPSHOT (no live feed)";
          b.style.color = C.muted; b.style.background = "#0b1220";
          b.style.borderColor = "#334155";
        }
      } catch (e) { /* keep last state */ }
      setTimeout(tick, 5000);
    }
    tick();
    return b;
  }

  // ========== LIVE POSITIONING (order-level model grid, streamed by bridge) ==========
  function _posShortName(title) {
    if (!title) return "";
    return String(title).split(" (")[0];
  }

  function _posSummaryCard(insts) {
    const heads = ["Instrument", "Trend Bias", "Trend %Pos", "Net Lots", "Buy Lvls", "Sell Lvls", "Alerts"];
    const t = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px" } });
    const hr = el("tr");
    heads.forEach((h, i) => hr.appendChild(el("th", { style: { color: C.muted, fontSize: "9.5px", fontWeight: "700", padding: "5px 8px", textAlign: i === 0 ? "left" : "right", borderBottom: `1px solid ${C.border}`, textTransform: "uppercase", letterSpacing: ".5px" } }, h)));
    t.appendChild(hr);
    insts.forEach(ins => {
      const f = (ins.families && ins.families.trend) || {};
      const tp = f.pct;
      const bias = tp == null ? "—" : tp > 0.33 ? "LONG" : tp < -0.33 ? "SHORT" : "NEUTRAL";
      const bcol = bias === "LONG" ? C.green : bias === "SHORT" ? C.red : C.muted;
      let buys = 0, sells = 0, alerts = 0;
      (ins.rows || []).forEach(r => {
        const i = (r.inst || "").toUpperCase();
        if (i.indexOf("BUY") === 0) buys++; else if (i.indexOf("SELL") === 0) sells++;
        if ((r.alert || "").toUpperCase() === "ALERT") alerts++;
      });
      const tr = el("tr");
      const td = (v, opt) => el("td", { style: { padding: "5px 8px", textAlign: (opt && opt.left) ? "left" : "right", color: (opt && opt.color) || C.text, borderBottom: `1px solid #121a2c`, whiteSpace: "nowrap", ...(opt && opt.style || {}) } }, v);
      tr.appendChild(td(_posShortName(ins.title), { left: true, style: { fontWeight: "600" } }));
      tr.appendChild(td(bias, { color: bcol, style: { fontWeight: "700" } }));
      tr.appendChild(td(tp == null ? "—" : (tp * 100).toFixed(0) + "%", { color: bcol }));
      tr.appendChild(td(fmt(f.net_lots), { color: f.net_lots > 0 ? C.green : f.net_lots < 0 ? C.red : C.text }));
      tr.appendChild(td(buys ? String(buys) : "—", { color: buys ? C.green : C.muted }));
      tr.appendChild(td(sells ? String(sells) : "—", { color: sells ? C.red : C.muted }));
      tr.appendChild(td(alerts ? "⚠ " + alerts : "—", { color: alerts ? C.gold : C.muted }));
      t.appendChild(tr);
    });
    return card("Positioning Signal Summary", t);
  }

  function _posTable(rows) {
    const wrap = el("div", { style: { maxHeight: "260px", overflow: "auto", border: `1px solid ${C.border}`, borderRadius: "8px" } });
    const t = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "10.5px" } });
    const heads = [["Strat", true], ["Inst", true], ["Level", false], ["Dist $", false], ["Dist %", false], ["Est", false], ["%LS", false], ["New", false]];
    const thead = el("thead"), hr = el("tr");
    heads.forEach(([h, left]) => hr.appendChild(el("th", { style: { position: "sticky", top: "0", background: "#0b1220", color: C.muted, fontSize: "9px", fontWeight: "700", padding: "5px 6px", textAlign: left ? "left" : "right", borderBottom: `1px solid ${C.border}` } }, h)));
    thead.appendChild(hr); t.appendChild(thead);
    const tb = el("tbody");
    rows.forEach(rw => {
      const inst = (rw.inst || "").toUpperCase();
      const isBuy = inst.indexOf("BUY") === 0, isSell = inst.indexOf("SELL") === 0;
      const isAlert = (rw.alert || "").toUpperCase() === "ALERT";
      const bg = isAlert ? "rgba(245,185,15,0.12)" : isBuy ? "rgba(16,185,129,0.08)" : isSell ? "rgba(239,68,68,0.08)" : "transparent";
      const tr = el("tr", { style: { background: bg, borderLeft: isAlert ? `3px solid ${C.gold}` : "3px solid transparent" } });
      const famCol = rw.mset === "TREND" ? C.blue : rw.mset === "REVERSION" ? C.purple : rw.mset === "VALUE" ? C.cyan : C.muted;
      const instCol = isBuy ? C.green : isSell ? C.red : C.muted;
      const td = (v, opt) => el("td", { style: { padding: "4px 6px", textAlign: (opt && opt.left) ? "left" : "right", color: (opt && opt.color) || C.text, whiteSpace: "nowrap", ...(opt && opt.style || {}) } }, v);
      tr.appendChild(td(rw.strategy || "", { left: true, color: famCol, style: { fontWeight: "600" } }));
      tr.appendChild(td((isAlert ? "⚠ " : "") + (rw.inst || ""), { left: true, color: instCol, style: { fontWeight: "700" } }));
      tr.appendChild(td(rw.level == null ? "—" : fmt(rw.level)));
      tr.appendChild(td(rw.dist_usd == null ? "—" : fmt(rw.dist_usd)));
      tr.appendChild(td(rw.dist_pct == null ? "—" : (rw.dist_pct * 100).toFixed(1) + "%"));
      tr.appendChild(td(rw.est_lots == null ? "—" : fmt(rw.est_lots)));
      tr.appendChild(td(rw.new_pct_ls == null ? "—" : (rw.new_pct_ls * 100).toFixed(0) + "%"));
      tr.appendChild(td(rw.new_lots == null ? "—" : fmt(rw.new_lots), { color: rw.new_lots > 0 ? C.green : rw.new_lots < 0 ? C.red : C.text }));
      tb.appendChild(tr);
    });
    t.appendChild(tb); wrap.appendChild(t); return wrap;
  }

  function _posCard(ins) {
    const c = el("div", { style: { background: "linear-gradient(180deg,#0d1322 0%,#0a0f1b 100%)", border: `1px solid ${C.border}`, borderRadius: "12px", padding: "14px" } });
    c.appendChild(el("div", { style: { fontSize: "12.5px", fontWeight: "700", color: C.text, marginBottom: "8px" } }, _posShortName(ins.title)));
    const fam = ins.families || {};
    const famRow = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: "6px", marginBottom: "8px" } });
    [["TREND", fam.trend], ["REVERSION", fam.reversion], ["VALUE", fam.value]].forEach(([lab, f]) => {
      f = f || {}; const pct = f.pct;
      const col = pct > 0.02 ? C.green : pct < -0.02 ? C.red : C.muted;
      const b = el("div", { style: { textAlign: "center", padding: "6px", background: "#0b1220", borderRadius: "8px", border: `1px solid ${C.border}` } });
      b.appendChild(el("div", { style: { fontSize: "8.5px", color: C.muted, letterSpacing: ".5px" } }, lab));
      b.appendChild(el("div", { style: { fontSize: "15px", fontWeight: "700", color: col } }, pct == null ? "—" : (pct * 100).toFixed(0) + "%"));
      b.appendChild(el("div", { style: { fontSize: "9.5px", color: C.muted } }, "net " + fmt(f.net_lots)));
      famRow.appendChild(b);
    });
    c.appendChild(famRow);
    const pr = el("div", { style: { display: "flex", gap: "14px", fontSize: "11px", marginBottom: "8px", flexWrap: "wrap" } });
    [["Last", ins.last], ["High", ins.high], ["Low", ins.low], ["Settle", ins.settle]].forEach(([l, v]) => {
      pr.appendChild(el("span", {}, [el("span", { style: { color: C.muted } }, l + " "), el("b", { style: { color: C.text } }, v == null ? "—" : fmt(v))]));
    });
    c.appendChild(pr);
    c.appendChild(_posTable(ins.rows || []));
    return c;
  }

  async function renderLivePositioning(box) {
    const section = el("div", { id: "live-pos-section", style: { marginBottom: "20px", display: "none" } });
    box.appendChild(section);
    const badge = el("span", { style: { fontSize: "10px", fontWeight: "800", letterSpacing: ".05em", borderRadius: "999px", padding: "3px 10px", whiteSpace: "nowrap", border: "1px solid #334155", color: C.muted, background: "#0b1220" } }, "○ NO LIVE FEED");
    const updatedLbl = el("span", { style: { fontSize: "11px", color: C.muted } }, "");
    section.appendChild(el("div", { style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "6px", flexWrap: "wrap" } }, [
      el("div", { style: { fontSize: "15px", fontWeight: "700", color: C.gold } }, "⚡ LIVE POSITIONING — Order Levels & Model Signals"),
      badge, updatedLbl,
    ]));
    section.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "12px" } }, "Streamed live from your order-level workbook via the bridge (updates automatically). BUY levels shaded green, SELL red, triggered ALERT levels highlighted. Not investment advice."));
    const summaryBox = el("div", {});
    section.appendChild(summaryBox);
    const grid = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(460px,1fr))", gap: "12px" } });
    section.appendChild(grid);

    async function update() {
      if (!document.body.contains(section)) return;
      let d;
      try { const r = await fetch("/api/positioning/live"); d = await r.json(); }
      catch (e) { setTimeout(update, 10000); return; }
      const insts = (d.data && d.data.instruments) || [];
      if (!insts.length) { section.style.display = "none"; setTimeout(update, 10000); return; }
      section.style.display = "block";
      const s = d.stale_seconds;
      if (s != null && s < 120) {
        badge.textContent = `● LIVE · ${insts.length} instruments · ${Math.round(s)}s ago`;
        badge.style.color = "#000"; badge.style.background = C.green; badge.style.borderColor = C.green;
      } else {
        const ago = s == null ? "?" : (s > 3600 ? Math.round(s / 3600) + "h" : s > 60 ? Math.round(s / 60) + "m" : Math.round(s) + "s");
        badge.textContent = `○ STALE · last ${ago} ago`;
        badge.style.color = C.gold; badge.style.background = "#0b1220"; badge.style.borderColor = C.gold;
      }
      updatedLbl.textContent = d.generated ? "updated " + new Date(d.generated).toLocaleTimeString() : "";
      summaryBox.innerHTML = ""; summaryBox.appendChild(_posSummaryCard(insts));
      grid.innerHTML = ""; insts.forEach(ins => grid.appendChild(_posCard(ins)));
      setTimeout(update, 10000);
    }
    await update();
  }

  // ========== MONEY POSITIONING ==========
  async function renderMP(box) {
    box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading Money Positioning analysis...</div>';
    let data;
    try { const r = await fetch("/api/money_positioning"); if (!r.ok) throw new Error(await r.text()); data = await r.json(); }
    catch (e) {
      box.innerHTML = "";
      await renderLivePositioning(box);
      box.appendChild(el("div", { style: { color: C.muted, padding: "12px", fontSize: "12px", background: C.card, borderRadius: "8px", marginBottom: "16px" } }, "Note: OIES Money Positioning requires COTnew.xlsx upload. Showing multi-commodity COT below."));
      await renderCOTMultiInline(box);
      return;
    }

    box.innerHTML = "";
    await renderLivePositioning(box);
    const s = data.summary || {}, decomp = data.decomposition || [], overlay = data.momentum_overlay || [], meth = data.methodology || {};

    // Title
    box.appendChild(el("div", { style: { fontSize: "15px", fontWeight: "700", color: C.amber, marginBottom: "4px" } }, "MONEY POSITIONING — OIES Energy Insight 177"));
    box.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "14px" } }, `${meth.authors || ""}`));

    // Stats
    const fast = s.fast_component;
    const fc = fast > 0.3 ? C.green : fast < -0.3 ? C.red : C.amber;
    box.appendChild(card("Current Positioning", statRow([
      ["Net Position", fmt(s.net_position)],
      ["Slow (52w MA)", fmt(s.slow_component), C.blue],
      ["Fast Z-Score", fast != null ? fast.toFixed(2) + "σ" : "N/A", fc],
      ["Percentile", s.net_percentile != null ? s.net_percentile.toFixed(0) + "%" : "N/A", s.net_percentile > 80 ? C.red : s.net_percentile < 20 ? C.green : C.amber],
      ["1w Δ", fmt(s.weekly_change), s.weekly_change > 0 ? C.green : C.red],
      ["4w Δ", fmt(s.monthly_change), s.monthly_change > 0 ? C.green : C.red],
    ])));

    // Methodology
    box.appendChild(card("Methodology", el("div", { style: { color: C.muted, fontSize: "11px", lineHeight: "1.5" } }, meth.approach || "")));

    // Charts in 2-col grid
    const grid = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" } });

    const ch1 = el("div", { id: "mp-ch1", style: { width: "100%", height: "280px" } });
    grid.appendChild(card("Slow-Fast Decomposition", ch1));

    const ch2 = el("div", { id: "mp-ch2", style: { width: "100%", height: "280px" } });
    grid.appendChild(card("CTA Z-Score (Fast Component)", ch2));

    if (overlay.length > 0) {
      const ch3 = el("div", { id: "mp-ch3", style: { width: "100%", height: "280px" } });
      grid.appendChild(card("Trend Score vs CTA Positioning", ch3));
    }

    // L/S Ratio chart
    const ch4 = el("div", { id: "mp-ch4", style: { width: "100%", height: "280px" } });
    grid.appendChild(card("Long/Short Ratio & Net Percentile", ch4));

    box.appendChild(grid);

    // Interpretation
    let interp = "";
    if (fast != null) {
      if (fast > 1.5) interp = "CTAs heavily long — approaching saturation per reaction function R(u). Limited dry powder. Risk of reversal if trend breaks.";
      else if (fast > 0.5) interp = "CTAs moderately long — active trend-following. Room to extend if price trend continues. Acceleration watch above 1σ.";
      else if (fast > -0.5) interp = "CTAs near neutral — low conviction. Watch for directional breakout to trigger positioning cascade.";
      else if (fast > -1.5) interp = "CTAs moderately short — bearish trend active. Short-squeeze risk if fundamentals shift. Room for more selling.";
      else interp = "CTAs heavily short — saturation zone. High squeeze risk. Counter-trend rally probable.";
    }
    box.appendChild(card("Interpretation", interp));

    // Draw
    loadPlotly(() => {
      const dates = decomp.map(d => d.date);
      Plotly.newPlot("mp-ch1", [
        { x: dates, y: decomp.map(d => d.net_position), name: "Net Position", line: { color: C.cyan, width: 1.5 } },
        { x: dates, y: decomp.map(d => d.slow_component), name: "Slow (52w MA)", line: { color: C.amber, width: 2, dash: "dash" } },
      ], { ...plotLayout, yaxis: { ...plotLayout.yaxis, title: "Contracts" } }, { responsive: true });

      const zC = decomp.map(d => d.fast_component > 0.3 ? C.green : d.fast_component < -0.3 ? C.red : C.amber);
      Plotly.newPlot("mp-ch2", [
        { x: dates, y: decomp.map(d => d.fast_component), type: "bar", marker: { color: zC }, name: "Z-Score" },
        { x: [dates[0], dates[dates.length - 1]], y: [1.5, 1.5], mode: "lines", line: { color: C.red, width: 1, dash: "dot" }, name: "+1.5σ" },
        { x: [dates[0], dates[dates.length - 1]], y: [-1.5, -1.5], mode: "lines", line: { color: C.green, width: 1, dash: "dot" }, name: "-1.5σ" },
      ], { ...plotLayout, yaxis: { ...plotLayout.yaxis, title: "Z-Score" } }, { responsive: true });

      if (overlay.length > 0) {
        Plotly.newPlot("mp-ch3", [
          { x: overlay.map(d => d.date), y: overlay.map(d => d.fast_component), name: "CTA Z-Score", line: { color: C.cyan, width: 1.5 } },
          { x: overlay.map(d => d.date), y: overlay.map(d => d.trend_score), name: "Trend R(x)", yaxis: "y2", line: { color: C.purple, width: 1.5 } },
        ], {
          ...plotLayout,
          yaxis: { ...plotLayout.yaxis, title: "Z-Score" },
          yaxis2: { overlaying: "y", side: "right", title: "Trend Score", gridcolor: "transparent" },
        }, { responsive: true });
      }

      Plotly.newPlot("mp-ch4", [
        { x: dates, y: decomp.map(d => d.ls_ratio), name: "L/S Ratio", line: { color: C.cyan, width: 1.5 } },
        { x: dates, y: decomp.map(d => d.net_percentile), name: "Net %ile", yaxis: "y2", line: { color: C.purple, width: 1 } },
      ], {
        ...plotLayout,
        yaxis: { ...plotLayout.yaxis, title: "Long/Short Ratio" },
        yaxis2: { overlaying: "y", side: "right", title: "Percentile (%)", range: [0, 100], gridcolor: "transparent" },
      }, { responsive: true });
    });

    // --- MULTI-COMMODITY COT SECTION ---
    await renderCOTMultiInline(box);
  }

  async function renderCOTMultiInline(box) {
    let allData = {}, summaryData = {};
    try {
      const [brent, wti, gasoil, rbob] = await Promise.all([
        fetch("/api/cot_multi/data?commodity=brent").then(r => r.ok ? r.json() : null),
        fetch("/api/cot_multi/data?commodity=wti").then(r => r.ok ? r.json() : null),
        fetch("/api/cot_multi/data?commodity=gasoil").then(r => r.ok ? r.json() : null),
        fetch("/api/cot_multi/data?commodity=rbob").then(r => r.ok ? r.json() : null),
      ]);
      if (brent) allData.brent = brent.data;
      if (wti) allData.wti = wti.data;
      if (gasoil) allData.gasoil = gasoil.data;
      if (rbob) allData.rbob = rbob.data;
      const [sBrent, sWti, sGasoil, sRbob] = await Promise.all([
        fetch("/api/cot_multi/summary?commodity=brent").then(r => r.ok ? r.json() : null),
        fetch("/api/cot_multi/summary?commodity=wti").then(r => r.ok ? r.json() : null),
        fetch("/api/cot_multi/summary?commodity=gasoil").then(r => r.ok ? r.json() : null),
        fetch("/api/cot_multi/summary?commodity=rbob").then(r => r.ok ? r.json() : null),
      ]);
      if (sBrent) summaryData.brent = sBrent;
      if (sWti) summaryData.wti = sWti;
      if (sGasoil) summaryData.gasoil = sGasoil;
      if (sRbob) summaryData.rbob = sRbob;
    } catch(e) { return; }

    if (!Object.keys(allData).length) return;

    let currentCommodity = "brent";
    const container = el("div", { style: { marginTop: "30px" } });
    box.appendChild(container);

    function renderMulti() {
      container.innerHTML = "";
      const data = allData[currentCommodity] || [];
      const summary = summaryData[currentCommodity] || {};
      const labels = { brent: "ICE Brent Crude", wti: "NYMEX WTI Crude", gasoil: "ICE Gasoil", rbob: "NYMEX RBOB Gasoline" };

      // Section header
      container.appendChild(el("div", { style: { borderTop: `1px solid #334155`, paddingTop: "20px", marginTop: "10px" } }));
      const hdr = el("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px", flexWrap: "wrap", gap: "10px" } });
      hdr.appendChild(el("div", { style: { fontSize: "16px", fontWeight: "800", color: C.amber } }, `📉 MULTI-COMMODITY COT — ${labels[currentCommodity]}`));
      const selRow = el("div", { style: { display: "flex", gap: "6px" } });
      Object.keys(labels).filter(k => allData[k]).forEach(k => {
        const btn = el("button", {
          style: { padding: "6px 14px", border: k === currentCommodity ? `2px solid ${C.amber}` : "1px solid #334155", background: k === currentCommodity ? C.amber + "22" : C.card, color: k === currentCommodity ? C.amber : C.text, borderRadius: "6px", cursor: "pointer", fontSize: "11px", fontWeight: "600" },
          onClick: () => { currentCommodity = k; renderMulti(); }
        });
        btn.textContent = labels[k];
        selRow.appendChild(btn);
      });
      hdr.appendChild(selRow);
      container.appendChild(hdr);

      if (!data.length) return;

      // Summary cards
      const cats = summary.categories || {};
      const cardRow = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: "10px", marginBottom: "20px" } });
      const catLabels = { mm_net: "Managed Money", pm_net: "Producers", sd_net: "Swap Dealers", or_net: "Other Reportables", oi: "Open Interest" };
      ["mm_net", "pm_net", "sd_net", "or_net", "oi"].forEach(k => {
        const c = cats[k]; if (!c) return;
        const cd = el("div", { style: { background: C.card, border: "1px solid #1e293b", borderRadius: "8px", padding: "12px" } });
        cd.innerHTML = `<div style="font-size:10px;color:${C.muted};text-transform:uppercase;font-weight:600;margin-bottom:4px">${catLabels[k]}</div><div style="font-size:20px;font-weight:800;color:${C.text}">${(c.value/1000).toFixed(0)}K</div><div style="font-size:11px;color:${c.w_change >= 0 ? '#10b981' : '#ef4444'};margin-top:3px">W/W: ${c.w_change >= 0 ? '+' : ''}${(c.w_change/1000).toFixed(1)}K</div><div style="font-size:10px;color:${C.muted};margin-top:2px">Pctl: ${c.percentile.toFixed(0)}% | Z: ${c.z_score >= 0 ? '+' : ''}${c.z_score.toFixed(2)}</div><div style="margin-top:4px;height:3px;background:#1e293b;border-radius:2px;overflow:hidden"><div style="height:100%;width:${c.percentile}%;background:${c.percentile > 75 ? '#10b981' : c.percentile < 25 ? '#ef4444' : C.amber}"></div></div>`;
        cardRow.appendChild(cd);
      });
      container.appendChild(cardRow);

      // Chart containers
      const uid = "cmi-" + currentCommodity + "-";
      const ch1 = el("div", { id: uid+"1", style: { width: "100%", height: "480px", marginBottom: "20px" } });
      container.appendChild(el("div", { style: { fontSize: "13px", fontWeight: "700", color: C.amber, marginBottom: "6px" } }, "Net Positioning vs Price"));
      container.appendChild(ch1);

      const ch2 = el("div", { id: uid+"2", style: { width: "100%", height: "460px", marginBottom: "20px" } });
      container.appendChild(el("div", { style: { fontSize: "13px", fontWeight: "700", color: C.amber, marginBottom: "6px" } }, "Managed Money Net — Seasonal Overlay (by Year)"));
      container.appendChild(ch2);

      const ch3 = el("div", { id: uid+"3", style: { width: "100%", height: "460px", marginBottom: "20px" } });
      container.appendChild(el("div", { style: { fontSize: "13px", fontWeight: "700", color: C.amber, marginBottom: "6px" } }, "Net as % of Open Interest"));
      container.appendChild(ch3);

      const ch4 = el("div", { id: uid+"4", style: { width: "100%", height: "460px", marginBottom: "20px" } });
      container.appendChild(el("div", { style: { fontSize: "13px", fontWeight: "700", color: C.amber, marginBottom: "6px" } }, "Managed Money — Longs vs Shorts"));
      container.appendChild(ch4);

      const ch5 = el("div", { id: uid+"5", style: { width: "100%", height: "460px", marginBottom: "20px" } });
      container.appendChild(el("div", { style: { fontSize: "13px", fontWeight: "700", color: C.amber, marginBottom: "6px" } }, "All Categories — Net Positioning"));
      container.appendChild(ch5);

      const ch6 = el("div", { id: uid+"6", style: { width: "100%", height: "420px", marginBottom: "20px" } });
      container.appendChild(el("div", { style: { fontSize: "13px", fontWeight: "700", color: C.amber, marginBottom: "6px" } }, "Managed Money — Weekly Change"));
      container.appendChild(ch6);

      const ch7 = el("div", { id: uid+"7", style: { width: "100%", height: "460px", marginBottom: "20px" } });
      container.appendChild(el("div", { style: { fontSize: "13px", fontWeight: "700", color: C.amber, marginBottom: "6px" } }, "Open Interest vs Price"));
      container.appendChild(ch7);

      const ch8 = el("div", { id: uid+"8", style: { width: "100%", height: "460px", marginBottom: "20px" } });
      container.appendChild(el("div", { style: { fontSize: "13px", fontWeight: "700", color: C.amber, marginBottom: "6px" } }, "Cross-Commodity Comparison — MM Net % OI"));
      container.appendChild(ch8);

      // Weekly table
      container.appendChild(el("div", { style: { fontSize: "13px", fontWeight: "700", color: C.amber, marginBottom: "8px", marginTop: "10px" } }, "Recent Weekly Data (Last 12 Weeks)"));
      const tbl = el("div", { style: { overflowX: "auto" } });
      const recent = data.slice(-12).reverse();
      let thtml = `<table style="width:100%;border-collapse:collapse;font-size:11px;color:${C.text}"><thead><tr style="background:${C.card};border-bottom:1px solid #334155"><th style="padding:8px;text-align:left">Date</th><th style="padding:8px;text-align:right">Price</th><th style="padding:8px;text-align:right">MM Net</th><th style="padding:8px;text-align:right">MM Chg</th><th style="padding:8px;text-align:right">Prod Net</th><th style="padding:8px;text-align:right">Swap Net</th><th style="padding:8px;text-align:right">OI</th><th style="padding:8px;text-align:right">MM %OI</th></tr></thead><tbody>`;
      recent.forEach((r, i) => {
        const prev = i < recent.length - 1 ? recent[i + 1] : r;
        const mmChg = (r.mm_net || 0) - (prev.mm_net || 0);
        const chgC = mmChg >= 0 ? "#10b981" : "#ef4444";
        thtml += `<tr style="border-bottom:1px solid #1e293b"><td style="padding:6px 8px">${r.date}</td><td style="padding:6px 8px;text-align:right">${r.price ? r.price.toFixed(2) : '-'}</td><td style="padding:6px 8px;text-align:right;font-weight:600">${r.mm_net ? (r.mm_net/1000).toFixed(1)+'K' : '-'}</td><td style="padding:6px 8px;text-align:right;color:${chgC}">${mmChg ? (mmChg>=0?'+':'')+(mmChg/1000).toFixed(1)+'K' : '-'}</td><td style="padding:6px 8px;text-align:right">${r.pm_net ? (r.pm_net/1000).toFixed(1)+'K' : '-'}</td><td style="padding:6px 8px;text-align:right">${r.sd_net ? (r.sd_net/1000).toFixed(1)+'K' : '-'}</td><td style="padding:6px 8px;text-align:right">${r.oi ? (r.oi/1000).toFixed(0)+'K' : '-'}</td><td style="padding:6px 8px;text-align:right">${r.mm_pct_oi != null ? r.mm_pct_oi.toFixed(1)+'%' : '-'}</td></tr>`;
      });
      thtml += `</tbody></table>`;
      tbl.innerHTML = thtml;
      container.appendChild(tbl);

      // Draw charts
      loadPlotly(() => requestAnimationFrame(() => {
        const dates = data.map(r => r.date);
        const mmNet = data.map(r => r.mm_net);
        const pmNet = data.map(r => r.pm_net);
        const sdNet = data.map(r => r.sd_net);
        const orNet = data.map(r => r.or_net);
        const prices = data.map(r => r.price);
        const oi = data.map(r => r.oi);
        const mmLong = data.map(r => r.mm_long);
        const mmShort = data.map(r => r.mm_short);

        const ly = (yTitle, opts = {}) => ({
          paper_bgcolor: "transparent", plot_bgcolor: "transparent",
          font: { color: C.text, size: 11 }, margin: { l: 65, r: opts.r || 20, t: 25, b: 45 },
          xaxis: { gridcolor: "#1e293b", linecolor: "#334155", tickfont: { size: 10 } },
          yaxis: { title: yTitle, gridcolor: "#1e293b", linecolor: "#334155", tickfont: { size: 10 }, zeroline: true, zerolinecolor: "#334155" },
          ...(opts.yaxis2 ? { yaxis2: opts.yaxis2 } : {}),
          legend: { orientation: "h", x: 0, y: -0.13, font: { size: 10 } }, hovermode: "x unified",
        });
        const cfg = { responsive: true, displayModeBar: false };

        try { Plotly.newPlot(uid+"1", [
          { x: dates, y: mmNet, name: "MM Net", line: { color: C.amber, width: 2.5 } },
          { x: dates, y: pmNet, name: "Producers", line: { color: "#6366f1", width: 1.5 } },
          { x: dates, y: prices, name: "Price", line: { color: "#10b981", width: 2, dash: "dot" }, yaxis: "y2" },
        ], ly("Net Position", { r: 65, yaxis2: { title: "Price", overlaying: "y", side: "right", gridcolor: "transparent", tickfont: { size: 10, color: "#10b981" } } }), cfg); } catch(e) {}

        try {
          const byYear = {};
          data.forEach(r => { if (!r.mm_net) return; const d = new Date(r.date); const y = d.getFullYear(); const doy = Math.floor((d - new Date(y,0,1))/86400000); if (!byYear[y]) byYear[y]={x:[],y:[]}; byYear[y].x.push(doy); byYear[y].y.push(r.mm_net); });
          const yrs = Object.keys(byYear).sort();
          const colors = ["#64748b","#64748b","#64748b","#6366f1","#8b5cf6","#06b6d4","#10b981","#f59e0b","#ef4444","#ec4899","#f97316","#14b8a6","#a855f7","#eab308","#84cc16","#0ea5e9"];
          const traces = yrs.map((y,i) => ({ x: byYear[y].x, y: byYear[y].y, name: y, mode: "lines", line: { color: colors[i%colors.length], width: y===String(new Date().getFullYear())?3:(parseInt(y)>=2022?2:1), dash: parseInt(y)<2020?"dot":"solid" }, opacity: parseInt(y)<2020?0.5:1 }));
          const sLy = ly("MM Net (contracts)");
          sLy.xaxis.title = "Day of Year";
          sLy.xaxis.tickvals = [0,31,59,90,120,151,181,212,243,273,304,334];
          sLy.xaxis.ticktext = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
          Plotly.newPlot(uid+"2", traces, sLy, cfg);
        } catch(e) {}

        try { Plotly.newPlot(uid+"3", [
          { x: dates, y: data.map(r => r.mm_pct_oi), name: "Managed Money", line: { color: C.amber, width: 2.5 } },
          { x: dates, y: data.map(r => r.pm_pct_oi), name: "Producers", line: { color: "#6366f1", width: 2 } },
          { x: dates, y: data.map(r => r.sd_pct_oi), name: "Swap Dealers", line: { color: "#06b6d4", width: 2 } },
        ], ly("Net % of Open Interest"), cfg); } catch(e) {}

        try { Plotly.newPlot(uid+"4", [
          { x: dates, y: mmLong, name: "MM Longs", fill: "tozeroy", line: { color: "#10b981", width: 1.5 }, fillcolor: "rgba(16,185,129,0.15)" },
          { x: dates, y: mmShort.map(v => v ? -v : null), name: "MM Shorts (inv)", fill: "tozeroy", line: { color: "#ef4444", width: 1.5 }, fillcolor: "rgba(239,68,68,0.15)" },
        ], ly("Contracts"), cfg); } catch(e) {}

        try { Plotly.newPlot(uid+"5", [
          { x: dates, y: mmNet, name: "Managed Money", line: { color: C.amber, width: 2.5 } },
          { x: dates, y: pmNet, name: "Producers", line: { color: "#6366f1", width: 2 } },
          { x: dates, y: sdNet, name: "Swap Dealers", line: { color: "#06b6d4", width: 2 } },
          { x: dates, y: orNet, name: "Other Reportables", line: { color: "#a855f7", width: 1.5 } },
        ], ly("Net Position"), cfg); } catch(e) {}

        try {
          const wkChg = mmNet.map((v,i) => i===0 ? 0 : (v||0)-(mmNet[i-1]||0));
          Plotly.newPlot(uid+"6", [{ x: dates, y: wkChg, type: "bar", marker: { color: wkChg.map(v => v>=0?"#10b981":"#ef4444") } }], ly("Weekly Δ (contracts)"), cfg);
        } catch(e) {}

        try { Plotly.newPlot(uid+"7", [
          { x: dates, y: oi, name: "Open Interest", line: { color: "#8b5cf6", width: 2 } },
          { x: dates, y: prices, name: "Price", line: { color: "#10b981", width: 2, dash: "dot" }, yaxis: "y2" },
        ], ly("Open Interest", { r: 65, yaxis2: { title: "Price", overlaying: "y", side: "right", gridcolor: "transparent", tickfont: { size: 10, color: "#10b981" } } }), cfg); } catch(e) {}

        try {
          const bD = allData.brent || [], wD = allData.wti || [], gD = allData.gasoil || [];
          Plotly.newPlot(uid+"8", [
            { x: bD.map(r=>r.date), y: bD.map(r=>r.mm_pct_oi), name: "Brent", line: { color: C.amber, width: 2.5 } },
            { x: wD.map(r=>r.date), y: wD.map(r=>r.mm_pct_oi), name: "WTI", line: { color: "#6366f1", width: 2.5 } },
            { x: gD.map(r=>r.date), y: gD.map(r=>r.mm_pct_oi), name: "Gasoil", line: { color: "#06b6d4", width: 2.5 } },
          ], ly("MM Net as % of OI"), cfg);
        } catch(e) {}
      }));
    }
    renderMulti();
  }

  // ========== CONTRACT ANALYSIS ==========
  async function renderCA(box) {
    box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading Contract Analysis...</div>';
    let data;
    try { const r = await fetch("/api/contract_analysis"); if (!r.ok) throw new Error(await r.text()); data = await r.json(); }
    catch (e) { box.innerHTML = `<div style="color:${C.red};padding:20px;">Error: ${e.message}</div>`; return; }

    box.innerHTML = "";
    const s = data.summary || {}, ts = data.timeseries || [];

    box.appendChild(el("div", { style: { fontSize: "15px", fontWeight: "700", color: C.amber, marginBottom: "4px" } }, "CO1/CO2 CONTRACT ROLL ANALYSIS"));
    box.appendChild(el("div", { style: { fontSize: "12px", color: C.red, marginBottom: "14px", fontWeight: "600" } }, "⚠ CO1 EXPIRING — CO2 IS THE NEW PROMPT MONTH. Brent prompts expire end of each month."));

    const sc = s.spread > 0 ? C.green : C.red;
    box.appendChild(card("Contract Summary", statRow([
      ["CO1 (Expiring)", "$" + fmt(s.co1_price), C.muted],
      ["CO2 (New Prompt)", "$" + fmt(s.co2_price), C.green],
      ["Spread", s.spread != null ? "$" + s.spread.toFixed(2) : "N/A", sc],
      ["CO1 Volume", fmt(s.co1_volume), C.muted],
      ["CO2 Volume", fmt(s.co2_volume), C.cyan],
      ["Roll Status", s.oi_shift || "N/A", s.oi_shift === "Roll Active" ? C.green : C.amber],
    ])));

    box.appendChild(card("Open Interest Overview", statRow([
      ["CO1 OI", fmt(s.co1_oi), C.muted],
      ["CO2 OI", fmt(s.co2_oi), C.cyan],
      ["Volume Shift", s.vol_shift || "N/A", s.vol_shift === "CO2 Dominant" ? C.green : C.amber],
    ])));

    const grid = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" } });
    const ch1 = el("div", { id: "ca-ch1", style: { width: "100%", height: "280px" } });
    grid.appendChild(card("Prices & Spread (Last 90 Days)", ch1));
    const ch2 = el("div", { id: "ca-ch2", style: { width: "100%", height: "280px" } });
    grid.appendChild(card("Volume (Last 60 Days)", ch2));
    const ch3 = el("div", { id: "ca-ch3", style: { width: "100%", height: "280px" } });
    grid.appendChild(card("Open Interest (Last 60 Days)", ch3));
    const ch4 = el("div", { id: "ca-ch4", style: { width: "100%", height: "280px" } });
    grid.appendChild(card("CO1/CO2 Ratios — Below 1.0 = CO2 Dominant", ch4));
    box.appendChild(grid);

    // Roll dynamics interpretation
    let rollInterp = "ROLL DYNAMICS: ";
    if (s.oi_shift === "Roll Active") rollInterp += "Open interest is actively shifting from CO1 to CO2, confirming the roll is underway. ";
    else rollInterp += "Roll may not be complete — some positions still held in CO1. ";
    if (s.vol_shift === "CO2 Dominant") rollInterp += "Volume has migrated to CO2 — it is the actionable contract. ";
    else rollInterp += "CO1 still has significant volume — late rollers active. Watch for final-day squeeze. ";
    if (s.spread != null) {
      if (s.spread > 0) rollInterp += `Backwardation ($${s.spread.toFixed(2)}) indicates near-term tightness.`;
      else rollInterp += `Contango ($${s.spread.toFixed(2)}) suggests near-term oversupply.`;
    }
    box.appendChild(card("Roll Dynamics", rollInterp));

    loadPlotly(() => {
      const last90 = ts.slice(-90), d90 = last90.map(d => d.date);
      const last60 = ts.slice(-60), d60 = last60.map(d => d.date);

      Plotly.newPlot("ca-ch1", [
        { x: d90, y: last90.map(d => d.co1_price), name: "CO1", line: { color: C.red, width: 1.5, dash: "dash" } },
        { x: d90, y: last90.map(d => d.co2_price), name: "CO2", line: { color: C.green, width: 2 } },
        { x: d90, y: last90.map(d => d.spread), name: "Spread", yaxis: "y2", type: "bar", marker: { color: last90.map(d => d.spread > 0 ? C.green + "50" : C.red + "50") } },
      ], { ...plotLayout, yaxis: { ...plotLayout.yaxis, title: "$/bbl" }, yaxis2: { overlaying: "y", side: "right", title: "Spread", gridcolor: "transparent" } }, { responsive: true });

      Plotly.newPlot("ca-ch2", [
        { x: d60, y: last60.map(d => d.co1_volume), name: "CO1 Vol", type: "bar", marker: { color: C.red + "80" } },
        { x: d60, y: last60.map(d => d.co2_volume), name: "CO2 Vol", type: "bar", marker: { color: C.green + "80" } },
      ], { ...plotLayout, barmode: "group", yaxis: { ...plotLayout.yaxis, title: "Volume" } }, { responsive: true });

      Plotly.newPlot("ca-ch3", [
        { x: d60, y: last60.map(d => d.co1_oi), name: "CO1 OI", line: { color: C.red, width: 2 }, fill: "tozeroy", fillcolor: C.red + "15" },
        { x: d60, y: last60.map(d => d.co2_oi), name: "CO2 OI", line: { color: C.green, width: 2 }, fill: "tozeroy", fillcolor: C.green + "15" },
      ], { ...plotLayout, yaxis: { ...plotLayout.yaxis, title: "Open Interest" } }, { responsive: true });

      Plotly.newPlot("ca-ch4", [
        { x: d60, y: last60.map(d => d.volume_ratio), name: "Vol Ratio", line: { color: C.amber, width: 1.5 } },
        { x: d60, y: last60.map(d => d.oi_ratio), name: "OI Ratio", line: { color: C.purple, width: 1.5 } },
        { x: [d60[0], d60[d60.length - 1]], y: [1, 1], mode: "lines", line: { color: C.muted, dash: "dot", width: 1 }, name: "Parity" },
      ], { ...plotLayout, yaxis: { ...plotLayout.yaxis, title: "Ratio (CO1/CO2)" } }, { responsive: true });
    });
  }

  // ========== TRADING DECISION ==========
  async function renderTD(box) {
    box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Generating trading analysis...</div>';
    let data;
    try { const r = await fetch("/api/trading_analysis"); data = await r.json(); }
    catch (e) { box.innerHTML = `<div style="color:${C.red};padding:20px;">Error: ${e.message}</div>`; return; }

    box.innerHTML = "";
    const v = data.verdict, conf = data.confidence, pts = data.analysis_points || [];
    const vc = v === "BULLISH" ? C.green : v === "BEARISH" ? C.red : C.amber;

    // Verdict
    const vBox = el("div", { style: { background: `linear-gradient(135deg, ${C.card}, ${vc}10)`, border: `2px solid ${vc}`, borderRadius: "12px", padding: "24px", textAlign: "center", marginBottom: "16px" } });
    vBox.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "4px", letterSpacing: "1px" } }, "COMBINED COT + CONTRACT ANALYSIS"));
    vBox.appendChild(el("div", { style: { fontSize: "32px", fontWeight: "800", color: vc, marginBottom: "4px" } }, v));
    vBox.appendChild(el("div", { style: { fontSize: "14px", color: C.muted } }, `Confidence: ${conf}%`));
    const bar = el("div", { style: { height: "6px", background: "#1e293b", borderRadius: "3px", maxWidth: "200px", margin: "8px auto 0" } });
    bar.appendChild(el("div", { style: { height: "100%", width: conf + "%", background: vc, borderRadius: "3px" } }));
    vBox.appendChild(bar);
    box.appendChild(vBox);

    // Analysis points in 2-col layout
    const grid = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" } });
    const leftPts = [], rightPts = [], recPts = [];
    let inRec = false;
    pts.forEach(p => {
      if (p.startsWith("\n**")) { inRec = true; recPts.push(p); }
      else if (inRec) { recPts.push(p); }
      else if (p.includes("CONTRACT ROLL") || p.includes("CO1") || p.includes("CO2") || p.includes("Volume") || p.includes("Open Interest") || p.includes("Spread") || p.includes("roll")) { rightPts.push(p); }
      else { leftPts.push(p); }
    });

    function makePointsList(items) {
      const d = el("div", { style: { lineHeight: "1.7" } });
      items.forEach(p => {
        const isH = p.includes("CONTRACT ROLL");
        d.appendChild(el("div", { style: { fontSize: "12px", color: isH ? C.amber : C.text, fontWeight: isH ? "600" : "400", paddingLeft: "8px", borderLeft: `2px solid ${C.border}`, marginBottom: "6px" } }, (isH ? "⚡ " : "• ") + p));
      });
      return d;
    }

    grid.appendChild(card("COT & Money Positioning", makePointsList(leftPts)));
    grid.appendChild(card("Contract Roll & Volume/OI", makePointsList(rightPts)));
    box.appendChild(grid);

    // Recommendation
    if (recPts.length > 0) {
      const recDiv = el("div", { style: { lineHeight: "1.7" } });
      recPts.forEach(p => {
        if (p.startsWith("\n**")) recDiv.appendChild(el("div", { style: { fontSize: "15px", fontWeight: "700", color: vc, marginBottom: "6px" } }, p.replace(/\*\*/g, "").replace(/\n/g, "")));
        else recDiv.appendChild(el("div", { style: { fontSize: "13px", color: C.text } }, p));
      });
      box.appendChild(card(null, recDiv, { border: `2px solid ${vc}`, background: `linear-gradient(135deg, ${C.card}, ${vc}08)` }));
    }

    box.appendChild(el("div", { style: { fontSize: "10px", color: C.muted, textAlign: "right", marginTop: "8px" } }, `Generated: ${data.generated_at || ""}`));
  }

  // ========== PRICING (flat prices, cracks, OTC swaps) ==========
  async function renderPricing(box) {
    box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading pricing…</div>';
    let meta;
    try { const r = await fetch("/api/pricing/groups"); if (!r.ok) throw new Error(await r.text()); meta = await r.json(); }
    catch (e) { box.innerHTML = `<div style="color:${C.red};padding:20px;">Failed to load pricing: ${e.message}</div>`; return; }
    await new Promise(res => loadPlotly(res));
    box.innerHTML = "";

    const groups = meta.groups || [];
    if (!groups.length) { box.innerHTML = `<div style="color:${C.muted};padding:20px;">No pricing data.</div>`; return; }

    // Header
    const prHdr = el("div", { style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "3px", flexWrap: "wrap" } });
    prHdr.appendChild(el("div", { style: { fontSize: "16px", fontWeight: "800", color: C.amber } }, "🏷️ PRICING — Futures, Cracks & OTC Swaps"));
    prHdr.appendChild(liveBadge());
    box.appendChild(prHdr);
    box.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "12px" } },
      `Bloomberg settlements + live intraday when the bridge is running · ${groups.reduce((a, g) => a + g.n_series, 0)} series across ${groups.length} books`));

    // Sub-tab selector (portfolio-style)
    const selRow = el("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "14px" } });
    box.appendChild(selRow);
    const body = el("div", {});
    box.appendChild(body);

    let current = groups[0].sheet;
    const cache = {};

    // Range control
    let rangeYears = 3;

    async function drawGroup() {
      body.innerHTML = '<div style="color:#94a3b8;padding:30px;text-align:center;">Loading…</div>';
      let gd = cache[current];
      if (!gd) {
        try { const r = await fetch(`/api/pricing/data?group=${encodeURIComponent(current)}`); gd = await r.json(); cache[current] = gd; }
        catch (e) { body.innerHTML = `<div style="color:${C.red};padding:20px;">Error: ${e.message}</div>`; return; }
      }
      body.innerHTML = "";
      body.appendChild(el("div", { style: { fontSize: "13px", fontWeight: "700", color: C.text, marginBottom: "2px" } }, gd.title));

      // Range toggle
      const rc = el("div", { style: { display: "flex", gap: "6px", margin: "8px 0 14px" } });
      [["1Y", 1], ["3Y", 3], ["5Y", 5], ["All", 99]].forEach(([lbl, yr]) => {
        const b = el("button", {
          style: { padding: "4px 12px", border: yr === rangeYears ? `2px solid ${C.amber}` : "1px solid #334155", background: yr === rangeYears ? C.amber + "22" : C.card, color: yr === rangeYears ? C.amber : C.text, borderRadius: "6px", cursor: "pointer", fontSize: "11px", fontWeight: "600" },
          onClick: () => { rangeYears = yr; drawGroup(); }
        });
        b.textContent = lbl; rc.appendChild(b);
      });
      body.appendChild(rc);

      const cutoff = new Date(); cutoff.setFullYear(cutoff.getFullYear() - rangeYears);
      const cutStr = rangeYears >= 99 ? "0000-00-00" : cutoff.toISOString().slice(0, 10);

      const grid = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))", gap: "12px" } });
      body.appendChild(grid);

      const plots = [];
      const liveMap = {};
      gd.series.forEach((s, i) => {
        // slice by range
        let xs = s.dates, ys = s.values;
        if (rangeYears < 99) {
          const st = xs.findIndex(d => d >= cutStr);
          if (st > 0) { xs = xs.slice(st); ys = ys.slice(st); }
        }
        if (!xs.length) return;
        const last = ys[ys.length - 1];
        const prev = ys.length > 1 ? ys[ys.length - 2] : last;
        const chg = last - prev;
        const chgC = chg >= 0 ? C.green : C.red;
        const isDiff = /-|crk|spd|arb|hogo|net/i.test(s.label);
        const cardEl = el("div", { style: { background: C.card, border: "1px solid #1e293b", borderRadius: "8px", padding: "10px" } });
        const th = el("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: "4px" } });
        th.appendChild(el("div", { style: { fontSize: "12px", fontWeight: "700", color: C.text } }, s.label));
        const valEl = el("div", { style: { fontSize: "11px", fontWeight: "700", color: chgC, borderRadius: "3px", padding: "0 2px", transition: "background .4s" } }, `${last.toFixed(2)} (${chg >= 0 ? "+" : ""}${chg.toFixed(2)})`);
        th.appendChild(valEl);
        cardEl.appendChild(th);
        liveMap[s.label] = { valEl, prev: prev, ref: last };
        cardEl.appendChild(el("div", { style: { fontSize: "9px", color: C.muted, marginBottom: "4px" } }, s.ticker));
        const pd = el("div", { id: `pr-${current.replace(/\s/g, "")}-${i}`, style: { width: "100%", height: "180px" } });
        cardEl.appendChild(pd);
        grid.appendChild(cardEl);
        plots.push({ id: pd.id, xs, ys, isDiff });
      });

      requestAnimationFrame(() => {
        const lay = {
          paper_bgcolor: "transparent", plot_bgcolor: "transparent",
          font: { color: C.text, size: 9 }, margin: { l: 44, r: 8, t: 6, b: 26 },
          xaxis: { gridcolor: "#1e293b", linecolor: "#334155", tickfont: { size: 8 } },
          yaxis: { gridcolor: "#1e293b", linecolor: "#334155", tickfont: { size: 8 }, zeroline: true, zerolinecolor: "#334155" },
          showlegend: false, hovermode: "x unified",
        };
        const cfg = { responsive: true, displayModeBar: false };
        plots.forEach(p => {
          Plotly.newPlot(p.id, [{
            x: p.xs, y: p.ys, type: "scatter", mode: "lines",
            line: { color: p.isDiff ? C.purple : C.cyan, width: 1.3 },
            fill: p.isDiff ? "tozeroy" : "none", fillcolor: C.purple + "14",
          }], lay, cfg);
        });
      });

      // Live intraday updates: patch each series' front value as the bridge
      // pushes fresh Bloomberg ticks (green/red flash on change).
      if (window.__prTimer) clearTimeout(window.__prTimer);
      const drawToken = {};
      window.__prDrawToken = drawToken;
      async function pollLive() {
        if (window.__prDrawToken !== drawToken || !document.body.contains(body)) return;
        try {
          const r = await fetch("/api/pricing/live");
          const ld = await r.json();
          const ticks = ld.ticks || {};
          Object.entries(liveMap).forEach(([label, m]) => {
            const tk = ticks[label];
            if (!tk || tk.value == null) return;
            const v = Number(tk.value);
            const chg = v - m.prev;
            m.valEl.textContent = `${v.toFixed(2)} (${chg >= 0 ? "+" : ""}${chg.toFixed(2)})`;
            m.valEl.style.color = chg >= 0 ? C.green : C.red;
            if (v !== m.ref) {
              m.valEl.style.background = (v > m.ref ? C.green : C.red) + "44";
              setTimeout(() => { m.valEl.style.background = "transparent"; }, 500);
            }
            m.ref = v;
          });
        } catch (e) { /* ignore */ }
        window.__prTimer = setTimeout(pollLive, 5000);
      }
      pollLive();
    }

    groups.forEach(g => {
      const b = el("button", {
        style: { padding: "7px 14px", border: "1px solid #334155", background: C.card, color: C.text, borderRadius: "6px", cursor: "pointer", fontSize: "11px", fontWeight: "600" },
        onClick: () => { current = g.sheet; [...selRow.children].forEach((c, idx) => { const on = groups[idx].sheet === current; c.style.border = on ? `2px solid ${C.amber}` : "1px solid #334155"; c.style.background = on ? C.amber + "22" : C.card; c.style.color = on ? C.amber : C.text; }); drawGroup(); }
      });
      b.textContent = `${g.sheet} (${g.n_series})`;
      selRow.appendChild(b);
    });
    // activate first
    selRow.children[0].style.border = `2px solid ${C.amber}`;
    selRow.children[0].style.background = C.amber + "22";
    selRow.children[0].style.color = C.amber;
    drawGroup();
  }

  // ========== GASOLINE STOCKS EIA ==========
  async function renderGS(box) {
    box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading EIA Gasoline Stocks data...</div>';
    let data;
    try { const r = await fetch("/api/eia_gasoline_stocks?start=2020-01-01&end=2026-12-31&length=5000"); if (!r.ok) { const e = await r.json(); throw new Error(e.detail || r.statusText); } data = await r.json(); }
    catch (e) { box.innerHTML = `<div style="color:${C.red};padding:20px;">Error: ${e.message}</div>`; return; }

    box.innerHTML = "";
    const products = data.products || {};
    const summary = data.summary || {};
    const seasonal = data.seasonal || {};
    const prodNames = data.product_names || {};

    // Title
    box.appendChild(el("div", { style: { fontSize: "15px", fontWeight: "700", color: C.amber, marginBottom: "4px" } }, "EIA GASOLINE STOCKS — Weekly Petroleum Stocks"));
    box.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "14px" } }, `Latest: ${data.latest_date || "N/A"} | Records: ${data.total_records || 0} | Source: EIA API v2`));

    // Key Summary Stats
    const keyProducts = ["EPM0", "EPM0F", "EPOBG", "EPM0R", "EPM0C", "EPOOXE"];
    const availableKey = keyProducts.filter(k => summary[k]);
    if (availableKey.length > 0) {
      const statsGrid = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "8px", marginBottom: "16px" } });
      availableKey.forEach(pid => {
        const s = summary[pid];
        const chgColor = s.change > 0 ? C.green : s.change < 0 ? C.red : C.muted;
        const diffColor = s.diff_from_avg > 0 ? C.green : s.diff_from_avg < 0 ? C.red : C.muted;
        const miniCard = el("div", { style: { background: C.card, border: `1px solid ${C.border}`, borderRadius: "8px", padding: "12px" } });
        miniCard.appendChild(el("div", { style: { fontSize: "10px", color: C.amber, fontWeight: "600", marginBottom: "6px", textTransform: "uppercase" } }, s.product_name));
        miniCard.appendChild(el("div", { style: { fontSize: "18px", fontWeight: "700", color: C.text } }, (s.latest / 1000).toFixed(1) + " M bbl"));
        const detailRow = el("div", { style: { display: "flex", justifyContent: "space-between", marginTop: "6px" } });
        detailRow.appendChild(el("span", { style: { fontSize: "10px", color: chgColor } }, `WoW: ${s.change > 0 ? "+" : ""}${(s.change / 1000).toFixed(1)}M`));
        detailRow.appendChild(el("span", { style: { fontSize: "10px", color: diffColor } }, `vs 5Y Avg: ${s.diff_from_avg > 0 ? "+" : ""}${(s.diff_from_avg / 1000).toFixed(1)}M`));
        miniCard.appendChild(detailRow);
        const rangeRow = el("div", { style: { fontSize: "9px", color: C.muted, marginTop: "4px" } });
        rangeRow.textContent = `52w Range: ${(s.min_52w / 1000).toFixed(1)}M — ${(s.max_52w / 1000).toFixed(1)}M`;
        miniCard.appendChild(rangeRow);
        statsGrid.appendChild(miniCard);
      });
      box.appendChild(card("Key Metrics", statsGrid));
    }

    // Charts section
    const chartGrid = el("div", { style: { display: "grid", gridTemplateColumns: "1fr", gap: "12px" } });

    // Total Motor Gasoline chart
    const ch1 = el("div", { id: "gs-ch1", style: { width: "100%", height: "500px" } });
    chartGrid.appendChild(card("Total Motor Gasoline Stocks (EPM0)", ch1));

    // Finished vs Blending Components
    const ch2 = el("div", { id: "gs-ch2", style: { width: "100%", height: "500px" } });
    chartGrid.appendChild(card("Finished vs Blending Components", ch2));

    // Conventional vs Reformulated
    const ch3 = el("div", { id: "gs-ch3", style: { width: "100%", height: "500px" } });
    chartGrid.appendChild(card("Conventional vs Reformulated", ch3));

    // Week-over-Week changes
    const ch4 = el("div", { id: "gs-ch4", style: { width: "100%", height: "500px" } });
    chartGrid.appendChild(card("Weekly Stock Changes (Total Gasoline)", ch4));

    box.appendChild(chartGrid);

    // Seasonal pattern chart
    if (Object.keys(seasonal).length > 0) {
      const ch5 = el("div", { id: "gs-ch5", style: { width: "100%", height: "500px" } });
      box.appendChild(card("Seasonal Pattern — Total Motor Gasoline (Weekly Average)", ch5));
    }

    // PADD breakdown
    const paddData = data.padd_data || {};
    if (Object.keys(paddData).length > 0) {
      const ch6 = el("div", { id: "gs-ch6", style: { width: "100%", height: "500px" } });
      box.appendChild(card("PADD Regional Breakdown — Total Gasoline Stocks", ch6));

      // PADD summary cards
      const paddGrid = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: "6px", marginBottom: "12px" } });
      const paddColors = { "PADD 1": C.blue, "PADD 2": C.green, "PADD 3": C.amber, "PADD 4": C.purple, "PADD 5": C.cyan, "PADD 1A": "#60a5fa", "PADD 1B": "#34d399", "PADD 1C": "#a78bfa" };
      Object.entries(paddData).sort((a, b) => (b[1].latest || 0) - (a[1].latest || 0)).forEach(([area, pd]) => {
        const mc = el("div", { style: { background: C.card, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "8px", textAlign: "center" } });
        mc.appendChild(el("div", { style: { fontSize: "9px", color: paddColors[area] || C.muted, fontWeight: "600" } }, area));
        mc.appendChild(el("div", { style: { fontSize: "14px", fontWeight: "700", color: C.text } }, (pd.latest / 1000).toFixed(1) + "M"));
        if (pd.change != null) {
          const cc = pd.change > 0 ? C.green : pd.change < 0 ? C.red : C.muted;
          mc.appendChild(el("div", { style: { fontSize: "9px", color: cc } }, `${pd.change > 0 ? "+" : ""}${(pd.change / 1000).toFixed(1)}M`));
        }
        paddGrid.appendChild(mc);
      });
      box.appendChild(card("PADD Latest Values", paddGrid));
    }

    // Detailed table
    const tableData = Object.entries(summary).sort((a, b) => (b[1].latest || 0) - (a[1].latest || 0));
    if (tableData.length > 0) {
      const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px" } });
      const thead = el("thead");
      const hRow = el("tr");
      ["Product", "Latest (M bbl)", "WoW Change", "% Change", "5Y Avg", "vs Avg", "52w Low", "52w High"].forEach(h => {
        hRow.appendChild(el("th", { style: { padding: "8px 6px", textAlign: "right", color: C.amber, borderBottom: `1px solid ${C.border}`, fontSize: "10px", fontWeight: "600" } }, h));
      });
      hRow.children[0].style.textAlign = "left";
      thead.appendChild(hRow);
      tbl.appendChild(thead);
      const tbody = el("tbody");
      tableData.forEach(([pid, s]) => {
        const row = el("tr", { style: { borderBottom: `1px solid ${C.border}20` } });
        const chgColor = s.change > 0 ? C.green : s.change < 0 ? C.red : C.muted;
        const cells = [
          { v: s.product_name, align: "left", color: C.text },
          { v: (s.latest / 1000).toFixed(1), align: "right", color: C.text },
          { v: `${s.change > 0 ? "+" : ""}${(s.change / 1000).toFixed(1)}`, align: "right", color: chgColor },
          { v: `${s.pct_change > 0 ? "+" : ""}${s.pct_change.toFixed(2)}%`, align: "right", color: chgColor },
          { v: (s.avg_5y / 1000).toFixed(1), align: "right", color: C.muted },
          { v: `${s.diff_from_avg > 0 ? "+" : ""}${(s.diff_from_avg / 1000).toFixed(1)}`, align: "right", color: s.diff_from_avg > 0 ? C.green : C.red },
          { v: (s.min_52w / 1000).toFixed(1), align: "right", color: C.muted },
          { v: (s.max_52w / 1000).toFixed(1), align: "right", color: C.muted },
        ];
        cells.forEach(c => {
          row.appendChild(el("td", { style: { padding: "6px", textAlign: c.align, color: c.color } }, c.v));
        });
        tbody.appendChild(row);
      });
      tbl.appendChild(tbody);
      box.appendChild(card("Detailed Stock Levels", tbl));
    }

    // Draw charts
    loadPlotly(() => {
      // Chart 1: Total Motor Gasoline
      if (products["EPM0"]) {
        const p = products["EPM0"];
        Plotly.newPlot("gs-ch1", [
          { x: p.dates, y: p.values.map(v => v ? v / 1000 : null), name: "Total Motor Gasoline", line: { color: C.cyan, width: 2.5 } },
        ], { ...plotLayout, height: 500, yaxis: { ...plotLayout.yaxis, title: { text: "Million Barrels", font: { size: 13 } } }, title: { text: "Total Motor Gasoline Stocks", font: { color: C.amber, size: 15 }, x: 0.02, xanchor: 'left' } }, { responsive: true });
      }

      // Chart 2: Finished vs Blending
      const traces2 = [];
      if (products["EPM0F"]) traces2.push({ x: products["EPM0F"].dates, y: products["EPM0F"].values.map(v => v ? v / 1000 : null), name: "Finished Gasoline", line: { color: C.green, width: 2.5 } });
      if (products["EPOBG"]) traces2.push({ x: products["EPOBG"].dates, y: products["EPOBG"].values.map(v => v ? v / 1000 : null), name: "Blending Components", line: { color: C.purple, width: 2.5 } });
      if (traces2.length > 0) Plotly.newPlot("gs-ch2", traces2, { ...plotLayout, height: 500, yaxis: { ...plotLayout.yaxis, title: { text: "Million Barrels", font: { size: 13 } } }, title: { text: "Finished vs Blending Components", font: { color: C.amber, size: 15 }, x: 0.02, xanchor: 'left' } }, { responsive: true });

      // Chart 3: Conventional vs Reformulated
      const traces3 = [];
      if (products["EPM0C"]) traces3.push({ x: products["EPM0C"].dates, y: products["EPM0C"].values.map(v => v ? v / 1000 : null), name: "Conventional", line: { color: C.blue, width: 2.5 } });
      if (products["EPM0R"]) traces3.push({ x: products["EPM0R"].dates, y: products["EPM0R"].values.map(v => v ? v / 1000 : null), name: "Reformulated", line: { color: C.amber, width: 2.5 } });
      if (traces3.length > 0) Plotly.newPlot("gs-ch3", traces3, { ...plotLayout, height: 500, yaxis: { ...plotLayout.yaxis, title: { text: "Million Barrels", font: { size: 13 } } }, title: { text: "Conventional vs Reformulated", font: { color: C.amber, size: 15 }, x: 0.02, xanchor: 'left' } }, { responsive: true });

      // Chart 4: WoW changes
      if (products["EPM0"]) {
        const p = products["EPM0"];
        const changes = [];
        const chDates = [];
        for (let i = 1; i < p.values.length; i++) {
          if (p.values[i] != null && p.values[i - 1] != null) {
            changes.push((p.values[i] - p.values[i - 1]) / 1000);
            chDates.push(p.dates[i]);
          }
        }
        const barColors = changes.map(c => c > 0 ? C.green : C.red);
        Plotly.newPlot("gs-ch4", [
          { x: chDates, y: changes, type: "bar", marker: { color: barColors }, name: "Weekly Change" },
        ], { ...plotLayout, height: 500, yaxis: { ...plotLayout.yaxis, title: { text: "Change (M bbl)", font: { size: 13 } } }, title: { text: "Weekly Stock Changes (Total Gasoline)", font: { color: C.amber, size: 15 }, x: 0.02, xanchor: 'left' } }, { responsive: true });
      }

      // Chart 5: Seasonal
      if (Object.keys(seasonal).length > 0) {
        const weeks = Object.keys(seasonal).map(Number).sort((a, b) => a - b);
        Plotly.newPlot("gs-ch5", [
          { x: weeks, y: weeks.map(w => seasonal[w] / 1000), name: "Avg Stocks by Week", fill: "tozeroy", line: { color: C.cyan, width: 2.5 }, fillcolor: `${C.cyan}20` },
        ], { ...plotLayout, height: 500, xaxis: { ...plotLayout.xaxis, title: { text: "Week of Year", font: { size: 13 } } }, yaxis: { ...plotLayout.yaxis, title: { text: "Avg M bbl", font: { size: 13 } } }, title: { text: "Seasonal Pattern — Total Motor Gasoline", font: { color: C.amber, size: 15 }, x: 0.02, xanchor: 'left' } }, { responsive: true });
      }

      // Chart 6: PADD breakdown stacked area
      const paddData2 = data.padd_data || {};
      if (Object.keys(paddData2).length > 0) {
        const paddColors2 = { "PADD 1": C.blue, "PADD 2": C.green, "PADD 3": C.amber, "PADD 4": C.purple, "PADD 5": C.cyan };
        const paddTraces = [];
        ["PADD 1", "PADD 2", "PADD 3", "PADD 4", "PADD 5"].forEach(area => {
          if (paddData2[area]) {
            paddTraces.push({
              x: paddData2[area].dates,
              y: paddData2[area].values.map(v => v ? v / 1000 : null),
              name: area,
              stackgroup: "one",
              line: { color: paddColors2[area], width: 0.5 },
            });
          }
        });
        if (paddTraces.length > 0) {
          Plotly.newPlot("gs-ch6", paddTraces, { ...plotLayout, height: 500, yaxis: { ...plotLayout.yaxis, title: { text: "Million Barrels", font: { size: 13 } } }, title: { text: "PADD Regional Breakdown — Total Gasoline Stocks", font: { color: C.amber, size: 15 }, x: 0.02, xanchor: 'left' } }, { responsive: true });
        }
      }
    });

    // Weekly balance & forecast table + trend predictions (EA forecast data)
    box.appendChild(el("div", { style: { fontSize: "14px", fontWeight: "700", color: C.amber, margin: "18px 0 10px" } }, "📅 WEEKLY BALANCE & FORECAST — actual + predicted stock path"));
    usWeeklyForecastBlock(box);
  }

  // ========== GASOLINE BALANCES (Monthly S&D + Multi-Year Overlay) ==========
  let gbCurrentArea = "US";
  let gbProduct = "gasoline";
  const GB_PRODUCTS = { gasoline: "Gasoline", distillate: "Diesel / Distillate" };
  let gbStartYear = 2015;
  let gbEndYear = 2026;
  let gbData = null;

  async function fetchGB(area, sy, ey) {
    const r = await fetch(`/api/eia_gasoline_balances?area=${area}&start_year=${sy}&end_year=${ey}`);
    if (!r.ok) { const e = await r.json(); throw new Error(e.detail || r.statusText); }
    return await r.json();
  }

  const yearColors = ["#3b82f6","#10b981","#f59e0b","#ef4444","#8b5cf6","#06b6d4","#f472b6","#a3e635","#fb923c","#67e8f9","#e879f9","#fbbf24","#34d399","#f87171","#818cf8","#2dd4bf"];

  function renderGBContent(box, data) {
    box.innerHTML = "";
    const sndTable = data.snd_table || [];
    const overlay = data.seasonal_overlay || {};
    const chartSeries = data.chart_series || {};
    const products = data.products || [];

    // Header
    box.appendChild(el("div", { style: { fontSize: "15px", fontWeight: "700", color: C.amber, marginBottom: "4px" } }, `GASOLINE S&D BALANCE — ${data.area_name || data.area} (${data.start_year}–${data.end_year})`));
    box.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "14px" } }, "Source: EIA Monthly Supply & Disposition (API v2 /petroleum/sum/snd/) | 8 Products × 7 Processes"));

    // ---- S&D BALANCE TABLE ----
    const procOrder = ["YPR","YIR","YNP","VPP","VUA","SCG","SAE"];
    const procHeaders = { YPR: "Production", YIR: "Net Input", YNP: "Renew. Prod", VPP: "Demand", VUA: "Adj.", SCG: "Stk Change", SAE: "End Stocks" };
    const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px", marginBottom: "8px" } });
    const hd = el("thead");
    const hr = el("tr");
    ["Product", ...procOrder.map(p => procHeaders[p]), "Units"].forEach((h, i) => {
      hr.appendChild(el("th", { style: { padding: "6px 4px", textAlign: i === 0 ? "left" : "right", color: C.amber, borderBottom: `2px solid ${C.border}`, fontSize: "10px", fontWeight: "600", whiteSpace: "nowrap" } }, h));
    });
    hd.appendChild(hr);
    tbl.appendChild(hd);
    const tb = el("tbody");

    sndTable.forEach(row => {
      const procs = row.processes || {};
      const tr = el("tr", { style: { borderBottom: `1px solid ${C.border}20` } });
      tr.appendChild(el("td", { style: { padding: "4px 4px", color: C.cyan, fontWeight: "600", fontSize: "11px", whiteSpace: "nowrap" } }, row.product_name));
      let unitStr = "";
      procOrder.forEach(pc => {
        const p = procs[pc];
        if (p) {
          const v = p.latest;
          const isStk = pc === "SAE";
          const isSC = pc === "SCG";
          let color = C.text;
          let val = "";
          if (isSC) {
            color = v > 0 ? C.green : v < 0 ? C.red : C.muted;
            val = (v > 0 ? "+" : "") + v.toLocaleString();
          } else if (isStk) {
            val = v > 10000 ? (v / 1000).toFixed(1) + "M" : v.toLocaleString();
          } else {
            val = v.toLocaleString();
          }
          if (!unitStr) unitStr = p.units === "MBBL/D" ? "MBBL/D" : p.units === "MBBL" ? "MBBL" : p.units;
          tr.appendChild(el("td", { style: { padding: "4px", textAlign: "right", color, fontSize: "10px", fontWeight: isSC ? "600" : "400" } }, val));
        } else {
          tr.appendChild(el("td", { style: { padding: "4px", textAlign: "right", color: C.muted, fontSize: "10px" } }, "—"));
        }
      });
      tr.appendChild(el("td", { style: { padding: "4px", textAlign: "right", color: C.muted, fontSize: "9px" } }, unitStr));
      tb.appendChild(tr);
    });
    tbl.appendChild(tb);
    box.appendChild(card("Monthly Supply & Demand Balance", tbl));

    // ---- DETAILS EXPANSION: per-product MoM, 5Y avg ----
    const detTbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "10px" } });
    const dh = el("thead");
    const dhr = el("tr");
    ["Product", "Process", "Latest", "MoM", "% Chg", "5Y Avg", "vs Avg", "12m Low", "12m High"].forEach((h, i) => {
      dhr.appendChild(el("th", { style: { padding: "4px 3px", textAlign: i < 2 ? "left" : "right", color: C.amber, borderBottom: `2px solid ${C.border}`, fontSize: "9px", fontWeight: "600" } }, h));
    });
    dh.appendChild(dhr);
    detTbl.appendChild(dh);
    const dtb = el("tbody");
    sndTable.forEach(row => {
      Object.entries(row.processes || {}).forEach(([pc, p]) => {
        const tr = el("tr", { style: { borderBottom: `1px solid ${C.border}10` } });
        tr.appendChild(el("td", { style: { padding: "3px", color: C.text, fontSize: "9px" } }, row.product_name.substring(0, 25)));
        tr.appendChild(el("td", { style: { padding: "3px", color: C.muted, fontSize: "9px" } }, p.name.substring(0, 20)));
        const cc = p.mom_change > 0 ? C.green : p.mom_change < 0 ? C.red : C.muted;
        const ac = p.vs_avg > 0 ? C.green : p.vs_avg < 0 ? C.red : C.muted;
        [
          { v: p.latest.toLocaleString(), c: C.text },
          { v: (p.mom_change > 0 ? "+" : "") + p.mom_change.toLocaleString(), c: cc },
          { v: (p.pct_change > 0 ? "+" : "") + p.pct_change.toFixed(1) + "%", c: cc },
          { v: p.avg_5y.toLocaleString(), c: C.muted },
          { v: (p.vs_avg > 0 ? "+" : "") + p.vs_avg.toLocaleString(), c: ac },
          { v: p.min_12m.toLocaleString(), c: C.muted },
          { v: p.max_12m.toLocaleString(), c: C.muted },
        ].forEach(cell => {
          tr.appendChild(el("td", { style: { padding: "3px", textAlign: "right", color: cell.c, fontSize: "9px" } }, cell.v));
        });
        dtb.appendChild(tr);
      });
    });
    detTbl.appendChild(dtb);
    box.appendChild(card("Detailed Process Statistics (MoM, 5Y Avg, 12m Range)", detTbl));

    // ---- TIME SERIES CHARTS (full history) ----
    let chIdx = 0;
    const nextId = () => `gb-c-${chIdx++}`;
    const traceColors = [C.cyan, C.green, C.amber, C.purple, C.blue, C.red, "#f472b6", "#a3e635", "#67e8f9", "#fbbf24"];

    const tsGrid = el("div", { style: { display: "grid", gridTemplateColumns: "1fr", gap: "12px", marginBottom: "12px" } });
    const tsCharts = [];

    // Key time-series charts: Production, Demand, Stock Change, Ending Stocks for key products
    const keyProducts = ["EPM0F", "EPM0C", "EPOBG", "EPP2"];
    const keyProcs = [["YPR", "Production"], ["VPP", "Demand"], ["SCG", "Stock Change"], ["SAE", "Ending Stocks"]];
    keyProcs.forEach(([proc, procLabel]) => {
      const cid = nextId();
      const traces = [];
      let ci = 0;
      keyProducts.forEach(prod => {
        const k = `${prod}_${proc}`;
        const s = chartSeries[k];
        if (s) {
          traces.push({ dates: s.dates, values: s.values, name: s.product_name, color: traceColors[ci % 10] });
          ci++;
        }
      });
      if (traces.length > 0) {
        tsCharts.push({ id: cid, traces, yTitle: proc === "SAE" ? "MBBL" : "MBBL/D", proc });
        tsGrid.appendChild(card(`${procLabel} — Key Products`, el("div", { id: cid, style: { width: "100%", height: "500px" } })));
      }
    });
    box.appendChild(tsGrid);

    // ---- SEASONAL MULTI-YEAR OVERLAY CHARTS ----
    box.appendChild(el("div", { style: { fontSize: "14px", fontWeight: "700", color: C.amber, marginTop: "18px", marginBottom: "10px", borderBottom: `1px solid ${C.border}`, paddingBottom: "6px" } }, "SEASONAL PATTERNS — Multi-Year Overlay (each line = one year)"));

    const seasonalGrid = el("div", { style: { display: "grid", gridTemplateColumns: "1fr", gap: "12px" } });
    const seasonalCharts = [];

    // Create overlay charts for important product+process combinations
    const overlayKeys = Object.keys(overlay).sort();
    overlayKeys.forEach(ok => {
      const ov = overlay[ok];
      const years = Object.keys(ov.years).sort();
      if (years.length < 2) return;
      const cid = nextId();
      seasonalCharts.push({ id: cid, data: ov, key: ok });
      const title = `${ov.product_name} — ${ov.process_name}`;
      seasonalGrid.appendChild(card(title, el("div", { id: cid, style: { width: "100%", height: "500px" } })));
    });
    box.appendChild(seasonalGrid);

    // ---- DRAW ALL CHARTS ----
    loadPlotly(() => {
      // Time-series charts
      tsCharts.forEach(({ id, traces, yTitle, proc }) => {
        const pTraces = traces.map(t => ({
          x: t.dates, y: t.values, name: t.name, type: "scatter",
          line: { color: t.color, width: 2.5 },
        }));
        const layout = { ...plotLayout, height: 500, yaxis: { ...plotLayout.yaxis, title: { text: yTitle, font: { size: 13 } } }, title: { text: `${proc === 'YPR' ? 'Production' : proc === 'VPP' ? 'Demand' : proc === 'SCG' ? 'Stock Change' : 'Ending Stocks'} — Key Products`, font: { color: C.amber, size: 15 }, x: 0.02, xanchor: 'left' } };
        if (proc === "SCG") layout.shapes = [{ type: "line", x0: 0, x1: 1, xref: "paper", y0: 0, y1: 0, line: { color: C.muted, width: 1, dash: "dot" } }];
        Plotly.newPlot(id, pTraces, layout, { responsive: true });
      });

      // Multi-year overlay seasonal charts
      seasonalCharts.forEach(({ id, data: ov }) => {
        const years = Object.keys(ov.years).sort();
        const months = ov.months;
        const traces = years.map((yr, i) => ({
          x: months,
          y: ov.years[yr],
          name: yr,
          type: "scatter",
          mode: "lines+markers",
          line: { color: yearColors[i % yearColors.length], width: yr === years[years.length - 1] ? 3.5 : 2 },
          marker: { size: yr === years[years.length - 1] ? 7 : 4 },
          opacity: yr === years[years.length - 1] ? 1 : 0.7,
        }));
        Plotly.newPlot(id, traces, {
          ...plotLayout,
          height: 500,
          xaxis: { ...plotLayout.xaxis, type: "category", categoryorder: "array", categoryarray: months, title: "Month" },
          yaxis: { ...plotLayout.yaxis, title: ov.units },
          legend: { font: { size: 11, color: C.text }, orientation: "h", y: -0.12 },
          showlegend: true,
        }, { responsive: true });
      });
    });
  }

  // ========== GASOLINE SEASONAL BALANCE (EIA PSM monthly, month × year) ==========
  const GBS_MONTH_LABEL = (p) => { const [y, m] = p.split("-"); return ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][+m - 1] + "-" + y.slice(2); };
  const gbsFmt = (v, u, sign) => v == null ? "—" : (sign && v > 0 ? "+" : "") + (u === "days" ? v.toFixed(1) : u === "mb" ? v.toFixed(1) : Math.round(v).toLocaleString());

  async function renderGBSeasonal(box, area, product) {
    product = product || "gasoline";
    box.innerHTML = `<div style="color:#94a3b8;padding:30px;text-align:center;">Loading EIA PSM seasonal ${GB_PRODUCTS[product] || product} balance…${product !== "gasoline" || area !== "US" ? "<br><small>First load pulls ~10 years of PSM data from EIA — up to 60–90s, then cached 6h</small>" : ""}</div>`;
    let d;
    try {
      const r = await fetch(`/api/eia_gasoline_seasonal?area=${area}&product=${product}`);
      if (!r.ok) { const e = await r.json(); throw new Error(e.detail || r.statusText); }
      d = await r.json();
    } catch (e) { box.innerHTML = `<div style="color:${C.red};padding:20px;">Seasonal balance: ${e.message}</div>`; return; }
    box.innerHTML = "";
    const M = {}; d.metrics.forEach(m => { M[m.key] = m; });
    const lp = d.latest_period;
    const curYear = lp.slice(0, 4);

    // Header
    const hdr = el("div", { style: { display: "flex", alignItems: "baseline", gap: "12px", flexWrap: "wrap", marginBottom: "4px" } });
    hdr.appendChild(el("div", { style: { fontSize: "15px", fontWeight: "700", color: C.amber } }, `${d.icon || "⛽"} SEASONAL ${(d.product_label || "Gasoline").toUpperCase()} BALANCE — ${d.area_name}`));
    hdr.appendChild(el("span", { style: { fontSize: "11px", fontWeight: "700", color: "#000", background: C.green, borderRadius: "999px", padding: "2px 10px" } }, `Latest PSM: ${GBS_MONTH_LABEL(lp)}`));
    box.appendChild(hdr);
    box.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "12px" } },
      `${d.source}. Lines = one year each (${curYear} bold), grey band = ${M.demand.band.years[0]}–${M.demand.band.years.slice(-1)[0]} min/max, dashed = 5y avg. kb/d unless stated.`));

    // KPI strip — latest month vs y/y and vs 5y avg
    const kpis = [
      ["demand", "Demand"], ["production", "Production"], ["imports", "Imports"], ["exports", "Exports"],
      ["stock_change", "Stock chg"], ["stocks_total", "Stocks (mb)"], ["days_supply", "Days supply"],
    ];
    const kr = el("div", { style: { display: "grid", gridTemplateColumns: `repeat(${kpis.length}, 1fr)`, gap: "8px", marginBottom: "14px" } });
    kpis.forEach(([k, lbl]) => {
      const m = M[k], L = m && m.latest; if (!L) return;
      const good = (k === "demand" || k === "exports") ? 1 : (k === "production" || k === "imports" || k === "stocks_total" || k === "days_supply" || k === "stock_change") ? -1 : 0;
      const col = (v) => v == null ? C.muted : (v * good > 0 ? C.green : v * good < 0 ? C.red : C.muted);
      const b = el("div", { style: { background: C.card, border: `1px solid ${C.border}`, borderRadius: "10px", padding: "10px 12px" } });
      b.appendChild(el("div", { style: { fontSize: "10px", color: C.muted, textTransform: "uppercase", letterSpacing: ".06em" } }, lbl));
      b.appendChild(el("div", { style: { fontSize: "20px", fontWeight: "800", color: C.text, margin: "2px 0" } }, gbsFmt(L.value, m.units)));
      b.appendChild(el("div", { style: { fontSize: "10.5px", color: col(L.yoy) } }, `y/y ${gbsFmt(L.yoy, m.units, true)}`));
      b.appendChild(el("div", { style: { fontSize: "10.5px", color: col(L.vs_5y) } }, `vs 5y ${gbsFmt(L.vs_5y, m.units, true)}${L.rank_5y ? ` · #${L.rank_5y}/${L.n_5y + 1}` : ""}`));
      kr.appendChild(b);
    });
    box.appendChild(kr);

    // Seasonal charts grid
    const chartOrder = ["demand", "production", "imports", "exports", "net_exports", "stock_change", "stocks_total", "days_supply"];
    const chartKeys = [...chartOrder, ...d.metrics.map(m => m.key).filter(k => !chartOrder.includes(k))];
    const grid = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(480px, 1fr))", gap: "12px" } });
    const charts = [];
    chartKeys.forEach((k, i) => {
      const m = M[k]; if (!m || !Object.keys(m.years).length) return;
      // Skip series EIA no longer reports (e.g. distillate supply adjustment, blank since 2021)
      const hasRecent = [curYear, String(+curYear - 1)].some(y => (m.years[y] || []).some(v => v != null));
      if (!hasRecent) return;
      const id = `gbs-${product}-${area}-${k}`;
      grid.appendChild(card(m.label + (m.units !== "kb/d" ? ` (${m.units})` : ""), el("div", { id, style: { width: "100%", height: "360px" } })));
      charts.push({ id, m });
    });
    box.appendChild(grid);

    // Current year vs 5y avg by month — balance components
    const devId = `gbs-${product}-${area}-dev`;
    box.appendChild(card(`${curYear} vs 5y average by month — balance components (kb/d; + = looser: more supply / less demand)`, el("div", { id: devId, style: { width: "100%", height: "380px" } })));

    // Compact table
    const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px" } });
    const thr = el("tr");
    ["Metric", `${GBS_MONTH_LABEL(lp)}`, "m/m", "y/y", "vs 5y avg", "5y rank", `YTD ${curYear}`, `YTD ${curYear - 1}`, "YTD 5y avg", "Units"].forEach((h, i) =>
      thr.appendChild(el("th", { style: { padding: "6px 6px", textAlign: i === 0 ? "left" : "right", color: C.amber, borderBottom: `2px solid ${C.border}`, fontSize: "10px", whiteSpace: "nowrap" } }, h)));
    tbl.appendChild(el("thead", null, thr));
    const tb = el("tbody");
    d.metrics.forEach(m => {
      const L = m.latest; if (!L) return;
      const tr = el("tr", { style: { borderBottom: `1px solid ${C.border}30` } });
      tr.appendChild(el("td", { style: { padding: "5px 6px", color: C.cyan, whiteSpace: "nowrap" } }, m.label));
      const sc = v => v == null ? C.muted : v > 0 ? C.green : v < 0 ? C.red : C.text;
      [[L.value, false, C.text], [L.mom, true], [L.yoy, true], [L.vs_5y, true], [L.rank_5y ? `#${L.rank_5y}/${L.n_5y + 1}` : "—", false, C.muted], [L.ytd, false, C.text], [L.ytd_prev, false, C.muted], [L.ytd_5y, false, C.muted]].forEach(([v, sign, c]) => {
        const txt = typeof v === "string" ? v : gbsFmt(v, m.units, sign);
        tr.appendChild(el("td", { style: { padding: "5px 6px", textAlign: "right", color: c || sc(v), fontVariantNumeric: "tabular-nums" } }, txt));
      });
      tr.appendChild(el("td", { style: { padding: "5px 6px", textAlign: "right", color: C.muted, fontSize: "10px" } }, m.units));
      tb.appendChild(tr);
    });
    tbl.appendChild(tb);
    box.appendChild(card(`Latest month & YTD summary — ${d.area_name}`, tbl));
    box.appendChild(el("div", { style: { fontSize: "10.5px", color: C.muted, margin: "2px 0 18px" } },
      `YTD = average of Jan→latest month. ${d.notes || ""} 5y rank: #1 = highest of the window for that calendar month.`));

    loadPlotly(() => {
      const yrs = Object.keys(M.demand.years).sort();
      const showYears = new Set(yrs.slice(-4));
      charts.forEach(({ id, m }) => {
        const tr = [];
        if (m.band) {
          tr.push({ x: m.months, y: m.band.hi, name: "5y max", line: { width: 0 }, showlegend: false, hoverinfo: "skip", mode: "lines" });
          tr.push({ x: m.months, y: m.band.lo, name: "5y range", fill: "tonexty", fillcolor: "rgba(148,163,184,0.16)", line: { width: 0 }, mode: "lines", hoverinfo: "skip" });
          tr.push({ x: m.months, y: m.band.avg, name: "5y avg", line: { color: "#94a3b8", width: 1.5, dash: "dash" }, mode: "lines" });
        }
        const years = Object.keys(m.years).sort();
        years.forEach((y, i) => {
          const isCur = y === curYear, isPrev = String(+curYear - 1) === y;
          tr.push({
            x: m.months, y: m.years[y], name: y, mode: isCur ? "lines+markers" : "lines",
            line: { color: isCur ? C.amber : isPrev ? C.cyan : yearColors[i % yearColors.length], width: isCur ? 3.5 : isPrev ? 2.2 : 1.3 },
            marker: { size: 7 }, opacity: isCur ? 1 : isPrev ? 0.95 : 0.55,
            visible: showYears.has(y) ? true : "legendonly", connectgaps: false,
          });
        });
        const layout = { ...plotLayout, height: 360, margin: { t: 10, b: 60, l: 60, r: 20 },
          xaxis: { ...plotLayout.xaxis, type: "category", categoryarray: m.months, categoryorder: "array" },
          yaxis: { ...plotLayout.yaxis, title: { text: m.units, font: { size: 11 } } },
          legend: { ...plotLayout.legend, y: -0.18 } };
        if (m.key === "stock_change" || m.key === "net_exports" || m.key === "adjustment") layout.shapes = [{ type: "line", x0: 0, x1: 1, xref: "paper", y0: 0, y1: 0, line: { color: C.muted, width: 1, dash: "dot" } }];
        Plotly.newPlot(id, tr, layout, { responsive: true });
      });

      // Deviation bars: current year minus 5y avg, signed so + = looser balance
      const comp = [["production", "Production", C.green, 1], ["imports", "Imports", C.cyan, 1], ["demand", "Demand", C.red, -1], ["exports", "Exports", C.purple, -1]];
      const devTraces = comp.map(([k, lbl, col, sgn]) => {
        const m = M[k]; const cur = m.years[curYear] || [];
        return { x: m.months, y: m.months.map((_, i) => (cur[i] != null && m.band.avg[i] != null) ? +(sgn * (cur[i] - m.band.avg[i])).toFixed(0) : null), name: lbl + (sgn < 0 ? " (inverted)" : ""), type: "bar", marker: { color: col } };
      });
      const sc = M.stock_change; const cur = sc.years[curYear] || [];
      devTraces.push({ x: sc.months, y: sc.months.map((_, i) => (cur[i] != null && sc.band.avg[i] != null) ? +(cur[i] - sc.band.avg[i]).toFixed(0) : null), name: "Stock change vs 5y (net)", type: "scatter", mode: "lines+markers", line: { color: C.amber, width: 3 }, marker: { size: 8 } });
      Plotly.newPlot(devId, devTraces, { ...plotLayout, height: 380, barmode: "relative", margin: { t: 10, b: 60, l: 60, r: 20 },
        xaxis: { ...plotLayout.xaxis, type: "category", categoryarray: sc.months, categoryorder: "array" },
        yaxis: { ...plotLayout.yaxis, title: { text: "kb/d vs 5y avg", font: { size: 11 } } }, legend: { ...plotLayout.legend, y: -0.18 },
        shapes: [{ type: "line", x0: 0, x1: 1, xref: "paper", y0: 0, y1: 0, line: { color: C.muted, width: 1 } }] }, { responsive: true });
    });
  }

  async function renderGBal(box) {
    box.innerHTML = "";

    // Controls: PADD Dropdown + Year Range
    const controls = el("div", { style: { display: "flex", alignItems: "center", gap: "12px", marginBottom: "16px", flexWrap: "wrap" } });
    controls.appendChild(el("span", { style: { fontSize: "12px", color: C.muted, fontWeight: "600" } }, "PRODUCT:"));
    const prodSel = el("select", { style: { background: C.card, color: C.amber, fontWeight: "700", border: `1px solid ${C.amber}`, borderRadius: "6px", padding: "8px 12px", fontSize: "12px", cursor: "pointer", minWidth: "170px" } });
    Object.entries(GB_PRODUCTS).forEach(([k, v]) => {
      const opt = el("option", { value: k }, (k === "gasoline" ? "⛽ " : "🛢️ ") + v);
      if (k === gbProduct) opt.selected = true;
      prodSel.appendChild(opt);
    });
    controls.appendChild(prodSel);
    controls.appendChild(el("span", { style: { fontSize: "12px", color: C.muted, fontWeight: "600", marginLeft: "12px" } }, "REGION:"));
    const select = el("select", { style: { background: C.card, color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "8px 12px", fontSize: "12px", cursor: "pointer", minWidth: "200px" } });
    const areas = { US: "U.S. Total", PADD1: "East Coast (PADD 1)", PADD2: "Midwest (PADD 2)", PADD3: "Gulf Coast (PADD 3)", PADD4: "Rocky Mountain (PADD 4)", PADD5: "West Coast (PADD 5)" };
    Object.entries(areas).forEach(([k, v]) => {
      const opt = el("option", { value: k }, v);
      if (k === gbCurrentArea) opt.selected = true;
      select.appendChild(opt);
    });
    controls.appendChild(select);

    // Year range selectors
    controls.appendChild(el("span", { style: { fontSize: "12px", color: C.muted, fontWeight: "600", marginLeft: "12px" } }, "FROM:"));
    const startYrSel = el("select", { style: { background: C.card, color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "8px 10px", fontSize: "12px", cursor: "pointer" } });
    for (let y = 2000; y <= 2026; y++) {
      const opt = el("option", { value: String(y) }, String(y));
      if (y === gbStartYear) opt.selected = true;
      startYrSel.appendChild(opt);
    }
    controls.appendChild(startYrSel);

    controls.appendChild(el("span", { style: { fontSize: "12px", color: C.muted, fontWeight: "600" } }, "TO:"));
    const endYrSel = el("select", { style: { background: C.card, color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "8px 10px", fontSize: "12px", cursor: "pointer" } });
    for (let y = 2000; y <= 2026; y++) {
      const opt = el("option", { value: String(y) }, String(y));
      if (y === gbEndYear) opt.selected = true;
      endYrSel.appendChild(opt);
    }
    controls.appendChild(endYrSel);

    const loadAll = async () => {
      const prodLabel = GB_PRODUCTS[gbProduct] || gbProduct;
      renderGBSeasonal(seasonalBox, gbCurrentArea, gbProduct);
      if (gbProduct === "gasoline") {
        contentBox.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading gasoline balances for ' + areas[gbCurrentArea] + ' (' + gbStartYear + '–' + gbEndYear + ')...</div>';
        try {
          gbData = await fetchGB(gbCurrentArea, gbStartYear, gbEndYear);
          renderGBContent(contentBox, gbData);
        } catch (e) { contentBox.innerHTML = `<div style="color:${C.red};padding:20px;">Error: ${e.message}</div>`; }
      } else {
        // The product-mix overlays (conventional/RBOB/blendstocks) are gasoline-only; distillate shows seasonal + PSM table.
        contentBox.innerHTML = "";
      }
      monthlyBox.innerHTML = `<div style="color:#94a3b8;padding:20px;text-align:center;font-size:12px;">Loading monthly ${prodLabel} PSM balance table (US + 5 PADDs)…${gbProduct !== "gasoline" ? "<br><small>First load can take 2–3 min (6 regions × EIA API), then cached 6h</small>" : ""}</div>`;
      try {
        const md = await fetchGBMonthly(gbStartYear, gbEndYear, gbProduct);
        renderGBMonthlyTable(monthlyBox, md);
      } catch (e) { monthlyBox.innerHTML = `<div style="color:${C.red};padding:20px;font-size:12px;">Monthly table: ${e.message}</div>`; }
    };
    const loadBtn = el("button", { style: { background: C.amber, color: "#000", border: "none", borderRadius: "6px", padding: "8px 20px", fontWeight: "700", fontSize: "12px", cursor: "pointer" }, onClick: async () => {
      gbProduct = prodSel.value;
      gbCurrentArea = select.value;
      gbStartYear = parseInt(startYrSel.value);
      gbEndYear = parseInt(endYrSel.value);
      await loadAll();
    } }, "Load Data");
    controls.appendChild(loadBtn);
    prodSel.onchange = () => { gbProduct = prodSel.value; loadAll(); };
    box.appendChild(controls);

    const seasonalBox = el("div");
    box.appendChild(seasonalBox);
    const contentBox = el("div");
    box.appendChild(contentBox);

    // Monthly balance table container
    const monthlyBox = el("div");
    box.appendChild(monthlyBox);

    await loadAll();
  }

  // ========== GASOLINE MONTHLY BALANCE TABLE (Spreadsheet-style) ==========
  async function fetchGBMonthly(sy, ey, product) {
    const r = await fetch(`/api/eia_gasoline_monthly?start_year=${sy}&end_year=${ey}&product=${product || "gasoline"}`);
    if (!r.ok) { const e = await r.json(); throw new Error(e.detail || r.statusText); }
    return await r.json();
  }

  function _buildBalanceTable(periods, pLabels, rows, isSupp, projPeriods) {
    projPeriods = projPeriods || new Set();
    const tableWrap = el("div", { style: { overflowX: "auto", marginBottom: "12px" } });
    const tbl = el("table", { style: { borderCollapse: "collapse", fontSize: "10px", whiteSpace: "nowrap", width: "100%" } });
    const thead = el("thead");
    const hdr = el("tr");
    hdr.appendChild(el("th", { style: { position: "sticky", left: 0, background: C.bg, padding: "6px 8px", textAlign: "left", color: C.amber, borderBottom: `2px solid ${C.border}`, minWidth: "220px", zIndex: 2, fontSize: "10px" } }, ""));
    pLabels.forEach(lbl => {
      hdr.appendChild(el("th", { style: { padding: "5px 6px", textAlign: "right", color: C.amber, borderBottom: `2px solid ${C.border}`, fontSize: "9px", minWidth: "58px" } }, lbl));
    });
    thead.appendChild(hdr);
    tbl.appendChild(thead);
    const tbody = el("tbody");
    rows.forEach(row => {
      const tr = el("tr", { style: { borderBottom: `1px solid ${C.border}20` } });
      const isTotal = row.is_total || false;
      const isBalance = row.is_balance || false;
      const isS = row.is_supplementary || false;
      const labelColor = isTotal ? C.amber : isBalance ? C.green : isS ? C.muted : C.cyan;
      const labelStyle = {
        position: "sticky", left: 0, background: C.bg, padding: "4px 8px",
        color: labelColor, fontWeight: isTotal || isBalance ? "700" : "600",
        fontSize: isS ? "9px" : "10px", zIndex: 1,
        borderTop: isTotal || isBalance ? `1px solid ${C.border}` : "none",
      };
      tr.appendChild(el("td", { style: labelStyle }, row.label));
      periods.forEach(p => {
        const v = row.values[p];
        let vStr = "\u2014";
        let color = C.muted;
        const isProj = projPeriods.has(p);
        if (v !== null && v !== undefined) {
          vStr = Math.abs(v) >= 10000 ? (v / 1000).toFixed(1) + "K" : v.toLocaleString(undefined, { maximumFractionDigits: 0 });
          color = isProj ? C.purple : isBalance ? (v > 0 ? C.green : v < 0 ? C.red : C.muted) : isS ? C.muted : C.text;
        }
        tr.appendChild(el("td", { style: { padding: "3px 6px", textAlign: "right", color, fontSize: isS ? "9px" : "10px",
          borderTop: isTotal || isBalance ? `1px solid ${C.border}` : "none",
          fontWeight: isTotal || isBalance ? "700" : "400",
          fontStyle: isProj ? "italic" : "normal" } }, vStr));
      });
      tbody.appendChild(tr);
    });
    tbl.appendChild(tbody);
    tableWrap.appendChild(tbl);
    return tableWrap;
  }

  function renderGBMonthlyTable(box, data) {
    box.innerHTML = "";
    const sections = data.sections || [];
    if (sections.length === 0) {
      box.appendChild(el("div", { style: { color: C.muted, padding: "30px", textAlign: "center" } }, "No data available."));
      return;
    }

    const monthAbbr = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    const PL = data.product_label || "Gasoline";
    box.appendChild(el("div", { style: { fontSize: "15px", fontWeight: "700", color: C.amber, margin: "18px 0 10px" } }, `EIA PSM MONTHLY ${PL.toUpperCase()} BALANCE — US + PADDs (kb/d, stocks mmb)`));
    let gbmChIdx = 0;
    const gbmNextId = () => `gbm-c-${gbmChIdx++}`;
    const chartsToPlot = [];

    sections.forEach(sec => {
      if (sec.error) {
        box.appendChild(el("div", { style: { color: C.red, padding: "8px", fontSize: "11px" } }, `${sec.area_name}: ${sec.error}`));
        return;
      }
      const periods = sec.periods || [];
      const projPeriods = new Set(sec.projected_periods || []);
      if (periods.length === 0) return;
      const pLabels = periods.map(p => {
        const [y, m] = p.split("-");
        const lbl = monthAbbr[parseInt(m) - 1] + "-" + y.slice(2);
        return projPeriods.has(p) ? lbl + "*" : lbl;
      });

      // Balance table (projected values shown in italic/different color)
      const allRows = [...(sec.balance_rows || []), ...(sec.supplementary_rows || [])];
      const balTbl = _buildBalanceTable(periods, pLabels, allRows, false, projPeriods);
      box.appendChild(card(`${sec.area_name} — ${PL} Balance (kb/d)`, balTbl));

      // Stock levels table
      const sRows = sec.stock_rows || [];
      if (sRows.length > 0) {
        const stWrap = el("div", { style: { overflowX: "auto", marginBottom: "12px" } });
        const stTbl = el("table", { style: { borderCollapse: "collapse", fontSize: "10px", whiteSpace: "nowrap", width: "100%" } });
        const stHead = el("thead");
        const stHr = el("tr");
        stHr.appendChild(el("th", { style: { position: "sticky", left: 0, background: C.bg, padding: "6px 8px", textAlign: "left", color: C.amber, borderBottom: `2px solid ${C.border}`, minWidth: "220px", zIndex: 2, fontSize: "10px" } }, ""));
        pLabels.forEach(lbl => {
          stHr.appendChild(el("th", { style: { padding: "5px 6px", textAlign: "right", color: C.amber, borderBottom: `2px solid ${C.border}`, fontSize: "9px", minWidth: "58px" } }, lbl));
        });
        stHead.appendChild(stHr);
        stTbl.appendChild(stHead);
        const stBody = el("tbody");
        sRows.forEach(row => {
          const tr = el("tr", { style: { borderBottom: `1px solid ${C.border}20` } });
          tr.appendChild(el("td", { style: { position: "sticky", left: 0, background: C.bg, padding: "4px 8px", color: C.cyan, fontWeight: "600", fontSize: "10px", zIndex: 1 } }, row.label));
          periods.forEach(p => {
            const v = row.values[p];
            let vStr = "\u2014";
            const isProj = projPeriods.has(p);
            if (v !== null && v !== undefined) vStr = (v / 1000).toFixed(1);
            tr.appendChild(el("td", { style: { padding: "3px 6px", textAlign: "right", color: isProj ? C.purple : C.text, fontSize: "10px", fontStyle: isProj ? "italic" : "normal" } }, vStr));
          });
          stBody.appendChild(tr);
        });
        stTbl.appendChild(stBody);
        stWrap.appendChild(stTbl);
        box.appendChild(card(`${sec.area_name} — ${PL} Stocks (mmb)`, stWrap));
      }

      // Stock Change bar chart for EVERY area
      const rows = sec.balance_rows || [];
      const scgRow = rows.find(r => r.key === "stock_change");
      if (scgRow) {
        const actX = [], actY = [], actCol = [];
        const projX = [], projY = [], projCol = [];
        periods.forEach(p => {
          const v = scgRow.values[p];
          if (v === null || v === undefined) return;
          if (projPeriods.has(p)) {
            projX.push(p); projY.push(v); projCol.push(v >= 0 ? "#a78bfa" : "#c084fc");
          } else {
            actX.push(p); actY.push(v); actCol.push(v >= 0 ? C.green : C.red);
          }
        });
        const cid = gbmNextId();
        chartsToPlot.push({ id: cid, type: "bar", traces: [
          { x: actX, y: actY, name: "Actual", marker: { color: actCol }, type: "bar" },
          ...(projX.length > 0 ? [{ x: projX, y: projY, name: "Projected (avg)", marker: { color: projCol }, type: "bar", opacity: 0.6 }] : [])
        ], yTitle: "kb/d" });
        box.appendChild(card(`${sec.area_name} — Stock Change (kb/d)`, el("div", { id: cid, style: { width: "100%", height: "300px" } })));
      }

      // Additional charts for US: Production/Demand, Imports/Exports, Stocks
      if (sec.area === "US") {
        const chartConfigs = [
          { title: "US Production vs Demand (kb/d)", keys: ["production", "demand"], colors: [C.cyan, C.red] },
          { title: "US Imports vs Exports (kb/d)", keys: ["imports_finished", "exports_finished"], colors: [C.green, C.red] },
        ];
        const chartsGrid = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginBottom: "12px" } });
        chartConfigs.forEach(cfg => {
          const traces = [];
          cfg.keys.forEach((k, i) => {
            const row = rows.find(r => r.key === k);
            if (!row) return;
            // Split actual vs projected
            const actPeriods = periods.filter(p => !projPeriods.has(p));
            const projPeriodsArr = periods.filter(p => projPeriods.has(p));
            const actVals = actPeriods.map(p => row.values[p]);
            const projVals = projPeriodsArr.map(p => row.values[p]);
            if (!actVals.every(v => v === null || v === undefined))
              traces.push({ x: actPeriods, y: actVals, name: row.label, color: cfg.colors[i] || C.text });
            if (projPeriodsArr.length > 0 && !projVals.every(v => v === null || v === undefined))
              traces.push({ x: projPeriodsArr, y: projVals, name: row.label + " (proj)", color: cfg.colors[i] || C.text, dash: "dash" });
          });
          if (traces.length > 0) {
            const cid = gbmNextId();
            chartsToPlot.push({ id: cid, traces });
            chartsGrid.appendChild(card(cfg.title, el("div", { id: cid, style: { width: "100%", height: "350px" } })));
          }
        });
        if (sRows.length > 0) {
          const stockTraces = [];
          const stockColors = [C.cyan, C.green, C.amber, C.purple];
          const actPeriods = periods.filter(p => !projPeriods.has(p));
          const projPeriodsArr = periods.filter(p => projPeriods.has(p));
          sRows.forEach((row, i) => {
            const actVals = actPeriods.map(p => row.values[p] != null ? row.values[p] / 1000 : null);
            const projVals = projPeriodsArr.map(p => row.values[p] != null ? row.values[p] / 1000 : null);
            if (!actVals.every(v => v === null)) stockTraces.push({ x: actPeriods, y: actVals, name: row.label, color: stockColors[i] || C.text });
            if (projPeriodsArr.length > 0 && !projVals.every(v => v === null))
              stockTraces.push({ x: projPeriodsArr, y: projVals, name: row.label + " (proj)", color: stockColors[i] || C.text, dash: "dash" });
          });
          if (stockTraces.length > 0) {
            const cid = gbmNextId();
            chartsToPlot.push({ id: cid, traces: stockTraces, yTitle: "million barrels" });
            chartsGrid.appendChild(card(`US ${PL} Stocks (mmb)`, el("div", { id: cid, style: { width: "100%", height: "350px" } })));
          }
        }
        box.appendChild(chartsGrid);
      }
    });

    // Add projection legend
    box.appendChild(el("div", { style: { fontSize: "10px", color: C.muted, padding: "8px 0", textAlign: "center" } },
      "* Projected months — based on seasonal average of same calendar month across available historical years. Purple/italic = projected values."));

    loadPlotly(() => {
      chartsToPlot.forEach(({ id, traces, yTitle, type }) => {
        if (type === "bar") {
          const layout = { ...plotLayout, height: 300, barmode: "group",
            yaxis: { ...plotLayout.yaxis, title: yTitle || "kb/d", zeroline: true, zerolinecolor: C.border },
            showlegend: true, legend: { font: { size: 10, color: C.text }, orientation: "h", y: -0.2 } };
          Plotly.newPlot(id, traces, layout, { responsive: true });
        } else {
          const pTraces = traces.map(t => ({
            x: t.x, y: t.y, name: t.name, type: "scatter",
            line: { color: t.color, width: 2.5, dash: t.dash || "solid" },
          }));
          const layout = { ...plotLayout, height: 350, yaxis: { ...plotLayout.yaxis, title: yTitle || "kb/d" }, showlegend: true, legend: { font: { size: 10, color: C.text }, orientation: "h", y: -0.15 } };
          Plotly.newPlot(id, pTraces, layout, { responsive: true });
        }
      });
    });
  }

  // ========== JODI GASOLINE (Global S&D + Multi-Year Overlay) ==========
  let jodiCountry = "US";
  let jodiProduct = "GASOLINE";
  const JODI_PRODUCT_LABELS = { GASOLINE: "⛽ Gasoline", GASDIES: "🛢️ Gas/Diesel Oil" };
  let jodiStartYear = 2015;
  let jodiEndYear = 2026;
  let jodiData = null;
  let jodiCountries = null;

  async function fetchJODI(country, sy, ey) {
    const r = await fetch(`/api/jodi_gasoline?country=${country}&start_year=${sy}&end_year=${ey}&product=${jodiProduct}`);
    if (!r.ok) { const e = await r.json(); throw new Error(e.detail || r.statusText); }
    return await r.json();
  }

  function renderJODIContent(box, data) {
    box.innerHTML = "";
    const sndTable = data.snd_table || [];
    const overlay = data.seasonal_overlay || {};
    const chartSeries = data.chart_series || {};

    // Header
    box.appendChild(el("div", { style: { fontSize: "15px", fontWeight: "700", color: C.amber, marginBottom: "4px" } }, `JODI ${(data.product_name || "Gasoline").toUpperCase()} BALANCE — ${data.country_name || data.country} (${data.start_year}–${data.end_year})`));
    box.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "14px" } }, "Source: JODI World Database (Joint Organizations Data Initiative) | Monthly | 118 Countries"));

    if (sndTable.length === 0) {
      box.appendChild(el("div", { style: { color: C.muted, padding: "30px", textAlign: "center", fontSize: "13px" } }, `No ${(data.product_name || "gasoline").toLowerCase()} data available for this country. Try another country.`));
      return;
    }

    // ---- S&D BALANCE TABLE ----
    const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px", marginBottom: "8px" } });
    const hd = el("thead");
    const hr = el("tr");
    ["Flow", "Latest", "Period", "Previous", "MoM Chg", "% Chg", "5Y Avg", "vs Avg", "12m Low", "12m High", "Units"].forEach((h, i) => {
      hr.appendChild(el("th", { style: { padding: "6px 4px", textAlign: i === 0 ? "left" : "right", color: C.amber, borderBottom: `2px solid ${C.border}`, fontSize: "10px", fontWeight: "600", whiteSpace: "nowrap" } }, h));
    });
    hd.appendChild(hr);
    tbl.appendChild(hd);
    const tb = el("tbody");

    sndTable.forEach(row => {
      const tr = el("tr", { style: { borderBottom: `1px solid ${C.border}20` } });
      tr.appendChild(el("td", { style: { padding: "5px 4px", color: C.cyan, fontWeight: "600", fontSize: "11px", whiteSpace: "nowrap" } }, row.flow_name));

      const chgColor = row.mom_change > 0 ? C.green : row.mom_change < 0 ? C.red : C.muted;
      const avgColor = row.vs_avg > 0 ? C.green : row.vs_avg < 0 ? C.red : C.muted;
      const latestStr = Math.abs(row.latest) >= 100000 ? (row.latest / 1000).toFixed(1) + "K" : row.latest.toLocaleString();
      const prevStr = Math.abs(row.previous) >= 100000 ? (row.previous / 1000).toFixed(1) + "K" : row.previous.toLocaleString();

      [
        { v: latestStr, c: C.text },
        { v: row.latest_period, c: C.muted },
        { v: prevStr, c: C.muted },
        { v: (row.mom_change > 0 ? "+" : "") + row.mom_change.toLocaleString(), c: chgColor },
        { v: (row.pct_change > 0 ? "+" : "") + row.pct_change.toFixed(1) + "%", c: chgColor },
        { v: row.avg_5y.toLocaleString(), c: C.muted },
        { v: (row.vs_avg > 0 ? "+" : "") + row.vs_avg.toLocaleString(), c: avgColor },
        { v: row.min_12m.toLocaleString(), c: C.muted },
        { v: row.max_12m.toLocaleString(), c: C.muted },
        { v: row.units, c: C.muted },
      ].forEach(cell => {
        tr.appendChild(el("td", { style: { padding: "4px", textAlign: "right", color: cell.c, fontSize: "10px" } }, cell.v));
      });
      tb.appendChild(tr);
    });
    tbl.appendChild(tb);
    box.appendChild(card(`${data.product_name || "Gasoline"} Supply & Demand Balance`, tbl));

    // ---- REGIONAL COUNTRY BREAKDOWN TABLE (when viewing a region) ----
    if (data.is_region && data.region_countries && data.region_countries.length > 0) {
      const rcTbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px", marginBottom: "8px" } });
      const rcHd = el("thead");
      const rcHr = el("tr");
      const flowCols = sndTable.map(r => r.flow);
      const flowNames = sndTable.map(r => r.flow_name);
      ["Country", ...flowNames, "Period"].forEach((h, i) => {
        rcHr.appendChild(el("th", { style: { padding: "6px 4px", textAlign: i === 0 ? "left" : "right", color: C.amber, borderBottom: `2px solid ${C.border}`, fontSize: "10px", fontWeight: "600", whiteSpace: "nowrap" } }, h));
      });
      rcHd.appendChild(rcHr);
      rcTbl.appendChild(rcHd);
      const rcTb = el("tbody");
      data.region_countries.forEach(c => {
        const tr = el("tr", { style: { borderBottom: `1px solid ${C.border}20` } });
        tr.appendChild(el("td", { style: { padding: "5px 4px", color: C.cyan, fontWeight: "600", fontSize: "11px", whiteSpace: "nowrap" } }, `${c.name} (${c.code})`));
        let lastPeriod = "";
        flowCols.forEach(f => {
          const fd = c.flows[f];
          if (fd) {
            const v = fd.latest;
            const vStr = Math.abs(v) >= 100000 ? (v / 1000).toFixed(1) + "K" : v.toLocaleString();
            tr.appendChild(el("td", { style: { padding: "4px", textAlign: "right", color: C.text, fontSize: "10px" } }, vStr));
            if (fd.latest_period) lastPeriod = fd.latest_period;
          } else {
            tr.appendChild(el("td", { style: { padding: "4px", textAlign: "right", color: C.muted, fontSize: "10px" } }, "—"));
          }
        });
        tr.appendChild(el("td", { style: { padding: "4px", textAlign: "right", color: C.muted, fontSize: "10px" } }, lastPeriod));
        rcTb.appendChild(tr);
      });
      rcTbl.appendChild(rcTb);
      box.appendChild(card("Country Breakdown — " + (data.country_name || "Region"), rcTbl));
    }

    // ---- TIME SERIES CHARTS ----
    let jChIdx = 0;
    const jNextId = () => `jodi-c-${jChIdx++}`;
    const flowColors = { REFGROUT: C.cyan, TOTIMPSB: C.blue, TOTEXPSB: C.red, TOTDEMO: C.amber, STOCKCH: C.green, CLOSTLV: C.purple, RECEIPTS: "#f472b6", PTRANSF: "#a3e635", IPTRANSF: "#67e8f9", STATDIFF: C.muted };

    const tsGrid = el("div", { style: { display: "grid", gridTemplateColumns: "1fr", gap: "12px", marginBottom: "12px" } });
    const tsCharts = [];

    // Chart groups: Supply side, Trade, Demand/Stocks
    const chartGroups = [
      { title: "Refinery Output", flows: ["REFGROUT"] },
      { title: "Imports vs Exports", flows: ["TOTIMPSB", "TOTEXPSB"] },
      { title: "Demand vs Stock Change", flows: ["TOTDEMO", "STOCKCH"] },
      { title: "Closing Stocks", flows: ["CLOSTLV"] },
    ];
    chartGroups.forEach(g => {
      const traces = [];
      g.flows.forEach(f => {
        const s = chartSeries[f];
        if (s) traces.push({ x: s.dates, y: s.values, name: s.flow_name, color: flowColors[f] || C.text });
      });
      if (traces.length > 0) {
        const cid = jNextId();
        tsCharts.push({ id: cid, traces, isSC: g.flows.includes("STOCKCH") });
        tsGrid.appendChild(card(g.title, el("div", { id: cid, style: { width: "100%", height: "500px" } })));
      }
    });
    box.appendChild(tsGrid);

    // ---- SEASONAL MULTI-YEAR OVERLAY CHARTS ----
    box.appendChild(el("div", { style: { fontSize: "14px", fontWeight: "700", color: C.amber, marginTop: "18px", marginBottom: "10px", borderBottom: `1px solid ${C.border}`, paddingBottom: "6px" } }, "SEASONAL PATTERNS — Multi-Year Overlay (each line = one year)"));

    const seasonalGrid = el("div", { style: { display: "grid", gridTemplateColumns: "1fr", gap: "12px" } });
    const seasonalCharts = [];

    // Priority order for overlay charts
    const overlayOrder = ["REFGROUT", "TOTIMPSB", "TOTEXPSB", "TOTDEMO", "STOCKCH", "CLOSTLV", "RECEIPTS", "IPTRANSF", "PTRANSF", "STATDIFF"];
    overlayOrder.forEach(flow => {
      const ov = overlay[flow];
      if (!ov) return;
      const years = Object.keys(ov.years).sort();
      if (years.length < 2) return;
      const cid = jNextId();
      seasonalCharts.push({ id: cid, data: ov });
      seasonalGrid.appendChild(card(`${ov.flow_name} (${ov.units})`, el("div", { id: cid, style: { width: "100%", height: "500px" } })));
    });
    box.appendChild(seasonalGrid);

    // ---- DRAW ALL CHARTS ----
    loadPlotly(() => {
      tsCharts.forEach(({ id, traces, isSC }) => {
        const pTraces = traces.map(t => ({
          x: t.x, y: t.y, name: t.name, type: "scatter",
          line: { color: t.color, width: 2.5 },
        }));
        const layout = { ...plotLayout, height: 500, yaxis: { ...plotLayout.yaxis } };
        if (isSC) layout.shapes = [{ type: "line", x0: 0, x1: 1, xref: "paper", y0: 0, y1: 0, line: { color: C.muted, width: 1, dash: "dot" } }];
        Plotly.newPlot(id, pTraces, layout, { responsive: true });
      });

      seasonalCharts.forEach(({ id, data: ov }) => {
        const years = Object.keys(ov.years).sort();
        const months = ov.months;
        const traces = years.map((yr, i) => ({
          x: months,
          y: ov.years[yr],
          name: yr,
          type: "scatter",
          mode: "lines+markers",
          line: { color: yearColors[i % yearColors.length], width: yr === years[years.length - 1] ? 3.5 : 2 },
          marker: { size: yr === years[years.length - 1] ? 7 : 4 },
          opacity: yr === years[years.length - 1] ? 1 : 0.7,
        }));
        Plotly.newPlot(id, traces, {
          ...plotLayout,
          height: 500,
          xaxis: { ...plotLayout.xaxis, type: "category", categoryorder: "array", categoryarray: months, title: "Month" },
          yaxis: { ...plotLayout.yaxis, title: ov.units },
          legend: { font: { size: 11, color: C.text }, orientation: "h", y: -0.12 },
          showlegend: true,
        }, { responsive: true });
      });
    });
  }

  async function renderJODI(box) {
    box.innerHTML = "";

    // Controls: Product + Country Dropdown + Year Range
    const controls = el("div", { style: { display: "flex", alignItems: "center", gap: "12px", marginBottom: "16px", flexWrap: "wrap" } });
    controls.appendChild(el("span", { style: { fontSize: "12px", color: C.muted, fontWeight: "600" } }, "PRODUCT:"));
    const jProdSel = el("select", { style: { background: C.card, color: C.amber, fontWeight: "700", border: `1px solid ${C.amber}`, borderRadius: "6px", padding: "8px 12px", fontSize: "12px", cursor: "pointer", minWidth: "170px" } });
    Object.entries(JODI_PRODUCT_LABELS).forEach(([k, v]) => {
      const opt = el("option", { value: k }, v);
      if (k === jodiProduct) opt.selected = true;
      jProdSel.appendChild(opt);
    });
    controls.appendChild(jProdSel);
    controls.appendChild(el("span", { style: { fontSize: "12px", color: C.muted, fontWeight: "600", marginLeft: "12px" } }, "COUNTRY:"));
    const select = el("select", { style: { background: C.card, color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "8px 12px", fontSize: "12px", cursor: "pointer", minWidth: "220px" } });

    // Add a loading message while we fetch country list
    select.appendChild(el("option", { value: "US" }, "United States"));

    controls.appendChild(select);

    // Year range selectors
    controls.appendChild(el("span", { style: { fontSize: "12px", color: C.muted, fontWeight: "600", marginLeft: "12px" } }, "FROM:"));
    const startYrSel = el("select", { style: { background: C.card, color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "8px 10px", fontSize: "12px", cursor: "pointer" } });
    for (let y = 2002; y <= 2026; y++) {
      const opt = el("option", { value: String(y) }, String(y));
      if (y === jodiStartYear) opt.selected = true;
      startYrSel.appendChild(opt);
    }
    controls.appendChild(startYrSel);

    controls.appendChild(el("span", { style: { fontSize: "12px", color: C.muted, fontWeight: "600" } }, "TO:"));
    const endYrSel = el("select", { style: { background: C.card, color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "8px 10px", fontSize: "12px", cursor: "pointer" } });
    for (let y = 2002; y <= 2026; y++) {
      const opt = el("option", { value: String(y) }, String(y));
      if (y === jodiEndYear) opt.selected = true;
      endYrSel.appendChild(opt);
    }
    controls.appendChild(endYrSel);

    const loadBtn = el("button", { style: { background: C.amber, color: "#000", border: "none", borderRadius: "6px", padding: "8px 20px", fontWeight: "700", fontSize: "12px", cursor: "pointer" }, onClick: async () => {
      jodiProduct = jProdSel.value;
      jodiCountry = select.value;
      jodiStartYear = parseInt(startYrSel.value);
      jodiEndYear = parseInt(endYrSel.value);
      const cName = select.options[select.selectedIndex].text;
      contentBox.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading JODI ' + (JODI_PRODUCT_LABELS[jodiProduct] || jodiProduct).replace(/^\S+\s/, "") + ' data for ' + cName + ' (' + jodiStartYear + '–' + jodiEndYear + ')...<br><small>First load downloads ~55 MB from JODI — may take 15-30 seconds</small></div>';
      try {
        jodiData = await fetchJODI(jodiCountry, jodiStartYear, jodiEndYear);
        if (jodiData.available_countries && !jodiCountries) {
          jodiCountries = jodiData.available_countries;
          populateCountrySelect(select, jodiCountries, jodiCountry);
        }
        renderJODIContent(contentBox, jodiData);
      } catch (e) { contentBox.innerHTML = `<div style="color:${C.red};padding:20px;">Error: ${e.message}</div>`; }
    } }, "Load Data");
    controls.appendChild(loadBtn);
    jProdSel.onchange = () => loadBtn.click();

    // Refresh button (re-downloads from JODI website)
    const refreshBtn = el("button", { style: { background: "transparent", color: C.muted, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "8px 14px", fontSize: "11px", cursor: "pointer", marginLeft: "8px" }, onClick: async () => {
      refreshBtn.textContent = "⏳ Downloading (~60s)...";
      refreshBtn.disabled = true;
      try {
        const r = await fetch("/api/jodi_refresh", { method: "POST" });
        if (!r.ok) throw new Error(await r.text());
        refreshBtn.textContent = "✓ Refreshed!";
        refreshBtn.style.color = C.green;
        // Invalidate cache and reload
        jodiCountries = null;
        loadBtn.click();
      } catch (e) { refreshBtn.textContent = "⚠ " + e.message; refreshBtn.style.color = C.red; }
      setTimeout(() => { refreshBtn.textContent = "🔄 Refresh from JODI"; refreshBtn.style.color = C.muted; refreshBtn.disabled = false; }, 5000);
    } }, "🔄 Refresh from JODI");
    controls.appendChild(refreshBtn);

    // Source info
    controls.appendChild(el("span", { style: { fontSize: "10px", color: C.muted, marginLeft: "auto" } }, "Source: JODI World Database · Updated ~20th monthly"));
    box.appendChild(controls);

    const contentBox = el("div");
    box.appendChild(contentBox);

    // Auto-load US data
    contentBox.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading JODI gasoline data for United States (' + jodiStartYear + '–' + jodiEndYear + ')...<br><small>First load downloads ~55 MB from JODI — may take 15-30 seconds</small></div>';
    try {
      jodiData = await fetchJODI(jodiCountry, jodiStartYear, jodiEndYear);
      if (jodiData.available_countries) {
        jodiCountries = jodiData.available_countries;
        populateCountrySelect(select, jodiCountries, jodiCountry);
      }
      renderJODIContent(contentBox, jodiData);
    } catch (e) { contentBox.innerHTML = `<div style="color:${C.red};padding:20px;">Error: ${e.message}</div>`; }
  }

  function populateCountrySelect(sel, countries, current) {
    sel.innerHTML = "";
    const regionEntries = [];
    const countryEntries = [];
    Object.entries(countries).forEach(([code, name]) => {
      if (code.startsWith("R_")) regionEntries.push([code, name]);
      else countryEntries.push([code, name]);
    });
    if (regionEntries.length > 0) {
      const grp = document.createElement("optgroup");
      grp.label = "── Regions (Aggregated) ──";
      regionEntries.forEach(([code, name]) => {
        const opt = el("option", { value: code }, name);
        if (code === current) opt.selected = true;
        grp.appendChild(opt);
      });
      sel.appendChild(grp);
    }
    if (countryEntries.length > 0) {
      const grp = document.createElement("optgroup");
      grp.label = "── Individual Countries ──";
      countryEntries.forEach(([code, name]) => {
        const opt = el("option", { value: code }, `${name} (${code})`);
        if (code === current) opt.selected = true;
        grp.appendChild(opt);
      });
      sel.appendChild(grp);
    }
  }

  // ========== FGE GLOBAL GASOLINE BALANCES ==========
  let fgeRegion = "Global";
  let fgeData = null;

  async function fetchFGE(region) {
    const r = await fetch(`/api/fge_gasoline?region=${encodeURIComponent(region)}`);
    if (!r.ok) { const e = await r.json(); throw new Error(e.detail || r.statusText); }
    return await r.json();
  }

  function renderFGEContent(box, data) {
    box.innerHTML = "";
    const reg = data.region;

    // Header
    box.appendChild(el("div", { style: { fontSize: "15px", fontWeight: "700", color: C.amber, marginBottom: "4px" } },
      `GASOLINE SUPPLY/DEMAND OUTLOOK — ${reg.toUpperCase()}`));
    box.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "14px" } },
      "Source: FGE Nexant ECA — World Oil Market Report | Monthly | kb/d"));

    // Region color map matching FGE style
    const regColors = { NA: "#1a5276", EU: "#c0392b", LA: "#85c1e9", ME: "#b7950b", FSU: "#e8a838", AP: "#196f3d", AF: "#e59866" };

    // Collect chart divs, render after Plotly loads
    const chartDivs = [];

    // --- 1) S/D Balance seasonal multi-year overlay chart ---
    const seasonal = data.seasonal || {};
    const years = Object.keys(seasonal).sort();
    const monthNames = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
    const yColors = ["#196f3d","#85c1e9","#1a3a5c","#c0392b","#e8a838","#7d3c98","#e59866","#2e86c1"];

    if (years.length >= 2) {
      const cDiv = el("div", { style: { width: "100%", height: "380px", marginBottom: "20px" } });
      box.appendChild(cDiv);
      chartDivs.push(() => {
        const traces = years.map((yr, i) => ({
          x: monthNames, y: seasonal[yr],
          type: "scatter", mode: "lines", name: yr,
          line: { color: yColors[i % yColors.length], width: yr === years[years.length - 1] ? 3 : 2, dash: yr === years[years.length - 1] ? "dash" : "solid" },
          connectgaps: false,
        }));
        Plotly.newPlot(cDiv, traces, {
          title: { text: `${reg} Gasoline S/D Balance, kb/d`, font: { size: 13, color: "#5dade2" } },
          xaxis: { color: C.muted, gridcolor: C.border },
          yaxis: { title: "kb/d", color: C.muted, gridcolor: C.border, zeroline: true, zerolinecolor: C.muted },
          paper_bgcolor: "transparent", plot_bgcolor: "transparent",
          legend: { font: { color: C.text, size: 10 }, orientation: "h", y: -0.15 },
          margin: { t: 40, b: 60, l: 60, r: 20 }, showlegend: true,
        }, { responsive: true });
      });
    }

    // --- 2) YoY Quarterly Change by Region (stacked bar) ---
    const qyoy = data.quarterly_yoy || {};
    if (qyoy.labels && qyoy.regions) {
      const cDiv = el("div", { style: { width: "100%", height: "380px", marginBottom: "20px" } });
      box.appendChild(cDiv);
      chartDivs.push(() => {
        const barTraces = Object.keys(qyoy.regions).map(rShort => ({
          x: qyoy.labels, y: qyoy.regions[rShort],
          type: "bar", name: rShort,
          marker: { color: regColors[rShort] || "#999" },
        }));
        barTraces.push({
          x: qyoy.labels, y: qyoy.total,
          type: "scatter", mode: "lines+markers", name: "Total",
          line: { color: "#e5e7eb", width: 2 }, marker: { color: "#fff", size: 6, line: { color: "#e5e7eb", width: 1.5 } },
        });
        Plotly.newPlot(cDiv, barTraces, {
          title: { text: "Y-o-Y Quarterly Change in S/D Balances by Region, kb/d", font: { size: 13, color: "#5dade2" } },
          barmode: "relative",
          xaxis: { color: C.muted, gridcolor: C.border },
          yaxis: { title: "kb/d", color: C.muted, gridcolor: C.border, zeroline: true, zerolinecolor: C.muted },
          paper_bgcolor: "transparent", plot_bgcolor: "transparent",
          legend: { font: { color: C.text, size: 10 }, orientation: "h", y: -0.2 },
          margin: { t: 40, b: 70, l: 60, r: 20 },
        }, { responsive: true });
      });
    }

    // --- 3) Supply vs Demand chart ---
    if (data.supply && data.demand && data.dates_snd) {
      const cDiv = el("div", { style: { width: "100%", height: "340px", marginBottom: "20px" } });
      box.appendChild(cDiv);
      chartDivs.push(() => {
        Plotly.newPlot(cDiv, [
          { x: data.dates_snd, y: data.supply, type: "scatter", mode: "lines", name: "Supply", line: { color: "#27ae60", width: 2 } },
          { x: data.dates_snd, y: data.demand, type: "scatter", mode: "lines", name: "Demand", line: { color: "#e74c3c", width: 2 } },
        ], {
          title: { text: `${reg} Gasoline Supply vs Demand, kb/d`, font: { size: 13, color: "#5dade2" } },
          xaxis: { color: C.muted, gridcolor: C.border },
          yaxis: { title: "kb/d", color: C.muted, gridcolor: C.border },
          paper_bgcolor: "transparent", plot_bgcolor: "transparent",
          legend: { font: { color: C.text, size: 10 }, orientation: "h", y: -0.15 },
          margin: { t: 40, b: 50, l: 60, r: 20 },
        }, { responsive: true });
      });
    }

    // --- 4) Balance timeseries chart ---
    if (data.snd_balance && data.dates_snd) {
      const cDiv = el("div", { style: { width: "100%", height: "340px", marginBottom: "20px" } });
      box.appendChild(cDiv);
      chartDivs.push(() => {
        const colors = data.snd_balance.map(v => v >= 0 ? "#27ae60" : "#e74c3c");
        Plotly.newPlot(cDiv, [
          { x: data.dates_snd, y: data.snd_balance, type: "bar", name: "S/D Balance", marker: { color: colors } },
        ], {
          title: { text: `${reg} Gasoline S/D Balance (Supply − Demand), kb/d`, font: { size: 13, color: "#5dade2" } },
          xaxis: { color: C.muted, gridcolor: C.border },
          yaxis: { title: "kb/d", color: C.muted, gridcolor: C.border, zeroline: true, zerolinecolor: C.muted },
          paper_bgcolor: "transparent", plot_bgcolor: "transparent",
          margin: { t: 40, b: 50, l: 60, r: 20 }, showlegend: false,
        }, { responsive: true });
      });
    }

    // --- 5) YoY Change bar chart (monthly) ---
    if (data.yoy_change && data.dates_outlook) {
      const cDiv = el("div", { style: { width: "100%", height: "300px", marginBottom: "20px" } });
      box.appendChild(cDiv);
      chartDivs.push(() => {
        const yoyColors = data.yoy_change.map(v => v >= 0 ? "#27ae60" : "#e74c3c");
        Plotly.newPlot(cDiv, [
          { x: data.dates_outlook, y: data.yoy_change, type: "bar", name: "YoY Change", marker: { color: yoyColors } },
        ], {
          title: { text: `${reg} Gasoline S/D Balance — Year-on-Year Change, kb/d`, font: { size: 13, color: "#5dade2" } },
          xaxis: { color: C.muted, gridcolor: C.border },
          yaxis: { title: "kb/d", color: C.muted, gridcolor: C.border, zeroline: true, zerolinecolor: C.muted },
          paper_bgcolor: "transparent", plot_bgcolor: "transparent",
          margin: { t: 40, b: 50, l: 60, r: 20 }, showlegend: false,
        }, { responsive: true });
      });
    }

    // --- 6) Regional Comparison Table ---
    const comp = data.region_comparison || [];
    if (comp.length > 0) {
      box.appendChild(el("div", { style: { fontSize: "13px", fontWeight: "700", color: C.amber, margin: "18px 0 8px" } }, "REGIONAL COMPARISON — LATEST MONTH (kb/d)"));
      const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px", marginBottom: "16px" } });
      const hdr = el("tr");
      ["Region", "Balance", "Supply", "Demand", "YoY Chg"].forEach(h => {
        const th = el("th", { style: { textAlign: h === "Region" ? "left" : "right", padding: "6px 10px", borderBottom: `1px solid ${C.border}`, color: C.muted, fontWeight: "600" } }, h);
        hdr.appendChild(th);
      });
      tbl.appendChild(hdr);
      comp.forEach(r => {
        const tr = el("tr");
        const vals = [r.short, r.latest_balance, r.latest_supply, r.latest_demand, r.latest_yoy];
        vals.forEach((v, i) => {
          let txt = v;
          let clr = C.text;
          if (i > 0 && v !== null) {
            txt = v.toFixed(1);
            if (i === 1 || i === 4) clr = v >= 0 ? C.green : C.red;
          }
          const td = el("td", { style: { textAlign: i === 0 ? "left" : "right", padding: "5px 10px", borderBottom: `1px solid ${C.border}`, color: clr } }, txt ?? "—");
          tr.appendChild(td);
        });
        tbl.appendChild(tr);
      });
      // Global total row
      const totBal = comp.reduce((s, r) => s + (r.latest_balance || 0), 0);
      const totSup = comp.reduce((s, r) => s + (r.latest_supply || 0), 0);
      const totDem = comp.reduce((s, r) => s + (r.latest_demand || 0), 0);
      const totYoy = comp.reduce((s, r) => s + (r.latest_yoy || 0), 0);
      const totR = el("tr", { style: { fontWeight: "700" } });
      [{ v: "GLOBAL", a: "left" }, { v: totBal, a: "right" }, { v: totSup, a: "right" }, { v: totDem, a: "right" }, { v: totYoy, a: "right" }].forEach((x, i) => {
        let clr = C.amber;
        if (i > 0) clr = (i === 1 || i === 4) ? (x.v >= 0 ? C.green : C.red) : C.amber;
        const td = el("td", { style: { textAlign: x.a, padding: "5px 10px", borderTop: `2px solid ${C.border}`, color: clr } }, typeof x.v === "number" ? x.v.toFixed(1) : x.v);
        totR.appendChild(td);
      });
      tbl.appendChild(totR);
      box.appendChild(tbl);
    }

    // --- 7) Regional Balance Comparison Bar Chart ---
    if (comp.length > 0) {
      const cDiv = el("div", { style: { width: "100%", height: "300px", marginBottom: "20px" } });
      box.appendChild(cDiv);
      chartDivs.push(() => {
        const shorts = comp.map(r => r.short);
        const bals = comp.map(r => r.latest_balance || 0);
        const barCols = bals.map(v => v >= 0 ? "#27ae60" : "#e74c3c");
        Plotly.newPlot(cDiv, [
          { x: shorts, y: bals, type: "bar", marker: { color: barCols } },
        ], {
          title: { text: "Regional Gasoline S/D Balance — Latest Month, kb/d", font: { size: 13, color: "#5dade2" } },
          xaxis: { color: C.muted }, yaxis: { title: "kb/d", color: C.muted, gridcolor: C.border, zeroline: true, zerolinecolor: C.muted },
          paper_bgcolor: "transparent", plot_bgcolor: "transparent",
          margin: { t: 40, b: 40, l: 60, r: 20 }, showlegend: false,
        }, { responsive: true });
      });
    }

    // Render all charts once Plotly is loaded
    loadPlotly(() => { chartDivs.forEach(fn => fn()); });
  }

  // ========== KPLER GASOLINE FLOWS (Ship-tracking based) ==========
  let kplerProduct = "Gasoline";
  let kplerDirection = "export";
  let kplerSplit = "OriginCountries";
  let kplerGranularity = "monthly";
  let kplerStartYear = 2020;
  let kplerEndYear = 2026;
  let kplerZone = "";
  let kplerData = null;

  async function fetchKpler() {
    const sd = `${kplerStartYear}-01-01`;
    const ed = `${kplerEndYear}-12-31`;
    let url = `/api/kpler/flows?product=${encodeURIComponent(kplerProduct)}&direction=${kplerDirection}&split=${kplerSplit}&granularity=${kplerGranularity}&start_date=${sd}&end_date=${ed}&unit=kbd&with_forecast=true`;
    if (kplerZone && kplerDirection === "export") url += `&from_zone=${encodeURIComponent(kplerZone)}`;
    else if (kplerZone && kplerDirection === "import") url += `&to_zone=${encodeURIComponent(kplerZone)}`;
    const r = await fetch(url);
    if (!r.ok) { const e = await r.json(); throw new Error(e.detail || r.statusText); }
    return await r.json();
  }

  function renderKplerContent(box, data) {
    box.innerHTML = "";
    const locs = data.locations || [];
    const series = data.series || {};
    const summary = data.summary || [];
    const seasonal = data.seasonal || {};

    // Header
    const dirLabel = data.direction === "export" ? "Exports" : "Imports";
    const splitLabel = data.split.replace("Countries", " Countries").replace("Padds", " PADDs").replace("Continents", " Continents").replace("TradingRegions", " Regions");
    box.appendChild(el("div", { style: { fontSize: "15px", fontWeight: "700", color: C.amber, marginBottom: "4px" } }, `KPLER ${data.product.toUpperCase()} ${dirLabel.toUpperCase()} — by ${splitLabel}`));
    box.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "14px" } }, `Source: Kpler Ship-Tracking (Satellite AIS) | ${data.granularity} | ${data.total_locations} ${splitLabel} | ${data.date_range.start} to ${data.date_range.end} | KBD`));

    if (locs.length === 0) {
      box.appendChild(el("div", { style: { color: C.muted, padding: "30px", textAlign: "center", fontSize: "13px" } }, "No data returned. Try different parameters."));
      return;
    }

    // ---- SUMMARY TABLE ----
    const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px", marginBottom: "12px" } });
    const hd = el("thead");
    const hr = el("tr");
    ["Location", "Latest (KBD)", "Average", "Max", "Min", "Total"].forEach(h => hr.appendChild(el("th", { style: { padding: "6px 4px", textAlign: h === "Location" ? "left" : "right", color: C.muted, borderBottom: `1px solid ${C.border}`, fontSize: "10px", fontWeight: "600" } }, h)));
    hd.appendChild(hr);
    tbl.appendChild(hd);
    const tb = el("tbody");
    summary.slice(0, 25).forEach(row => {
      const tr = el("tr", { style: { borderBottom: `1px solid ${C.border}20` } });
      tr.appendChild(el("td", { style: { padding: "5px 4px", color: C.cyan, fontWeight: "600", fontSize: "11px" } }, row.location));
      tr.appendChild(el("td", { style: { padding: "5px 4px", textAlign: "right", color: C.text } }, fmt(row.latest)));
      tr.appendChild(el("td", { style: { padding: "5px 4px", textAlign: "right", color: C.muted } }, fmt(row.avg)));
      tr.appendChild(el("td", { style: { padding: "5px 4px", textAlign: "right", color: C.green } }, fmt(row.max)));
      tr.appendChild(el("td", { style: { padding: "5px 4px", textAlign: "right", color: C.red } }, fmt(row.min)));
      tr.appendChild(el("td", { style: { padding: "5px 4px", textAlign: "right", color: C.blue } }, fmt(row.total)));
      tb.appendChild(tr);
    });
    tbl.appendChild(tb);
    box.appendChild(card("Flows Summary (Top 25)", tbl));

    // ---- TIME SERIES CHART: Top 10 ----
    let kChIdx = 0;
    const kNextId = () => `kpler-c-${kChIdx++}`;
    const chartDivs = [];
    const lineColors = [C.blue, C.amber, C.green, C.red, C.cyan, C.purple, "#f472b6", "#a3e635", "#67e8f9", "#fb923c", "#c084fc", "#22d3ee"];

    {
      const cId = kNextId();
      const cDiv = el("div", { id: cId, style: { width: "100%", height: "550px" } });
      box.appendChild(card(`${dirLabel} by ${splitLabel} (Top 10)`, cDiv));
      chartDivs.push(() => {
        const top10 = locs.slice(0, 10);
        const traces = top10.map((loc, i) => {
          const s = series[loc] || {};
          return { x: s.dates || [], y: s.values || [], type: "scatter", mode: "lines", name: loc, line: { color: lineColors[i % lineColors.length], width: 2.5 } };
        });
        Plotly.newPlot(cId, traces, { ...plotLayout, title: { text: `${data.product} ${dirLabel} (KBD)`, font: { color: C.amber, size: 16 }, x: 0.02, xanchor: 'left' }, xaxis: { color: C.muted, gridcolor: C.border + "40", tickfont: { size: 12 } }, yaxis: { color: C.muted, gridcolor: C.border + "40", title: { text: "KBD", font: { size: 13 } }, tickfont: { size: 12 } }, legend: { font: { color: C.text, size: 11 }, itemclick: 'toggle', itemdoubleclick: 'toggleothers' }, height: 550, hovermode: 'x unified' }, { responsive: true });
      });
    }

    // ---- STACKED AREA CHART: All top locations ----
    {
      const cId = kNextId();
      const cDiv = el("div", { id: cId, style: { width: "100%", height: "550px" } });
      box.appendChild(card(`${dirLabel} Stacked Area (Top 10)`, cDiv));
      chartDivs.push(() => {
        const top10 = locs.slice(0, 10);
        const traces = top10.map((loc, i) => {
          const s = series[loc] || {};
          return { x: s.dates || [], y: s.values || [], type: "scatter", mode: "lines", name: loc, stackgroup: "one", line: { color: lineColors[i % lineColors.length], width: 0.5 } };
        });
        Plotly.newPlot(cId, traces, { ...plotLayout, title: { text: `${data.product} ${dirLabel} Stacked (KBD)`, font: { color: C.amber, size: 16 }, x: 0.02, xanchor: 'left' }, xaxis: { color: C.muted, gridcolor: C.border + "40", tickfont: { size: 12 } }, yaxis: { color: C.muted, gridcolor: C.border + "40", title: { text: "KBD", font: { size: 13 } }, tickfont: { size: 12 } }, legend: { font: { color: C.text, size: 11 }, itemclick: 'toggle', itemdoubleclick: 'toggleothers' }, height: 550, hovermode: 'x unified' }, { responsive: true });
      });
    }

    // ---- MULTI-YEAR OVERLAY SEASONAL CHARTS ----
    if (Object.keys(seasonal).length > 0) {
      box.appendChild(el("div", { style: { fontSize: "13px", fontWeight: "700", color: C.amber, marginTop: "16px", marginBottom: "8px" } }, "MULTI-YEAR SEASONAL OVERLAY (Total Flows)"));
      const monthLabels = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const cId = kNextId();
      const cDiv = el("div", { id: cId, style: { width: "100%", height: "550px" } });
      box.appendChild(card("Seasonal Overlay (each year as a line)", cDiv));
      chartDivs.push(() => {
        const years = Object.keys(seasonal).sort();
        const traces = years.map((yr, i) => {
          const s = seasonal[yr];
          return { x: s.months.map(m => monthLabels[m - 1]), y: s.values, type: "scatter", mode: "lines+markers", name: yr, line: { color: lineColors[i % lineColors.length], width: yr === years[years.length - 1] ? 3.5 : 2 }, marker: { size: yr === years[years.length - 1] ? 7 : 4 } };
        });
        Plotly.newPlot(cId, traces, { ...plotLayout, title: { text: `${data.product} ${dirLabel} Seasonal (KBD)`, font: { color: C.amber, size: 16 }, x: 0.02, xanchor: 'left' }, xaxis: { color: C.muted, gridcolor: C.border + "40", tickfont: { size: 12 } }, yaxis: { color: C.muted, gridcolor: C.border + "40", title: { text: "KBD", font: { size: 13 } }, tickfont: { size: 12 } }, legend: { font: { color: C.text, size: 11 }, itemclick: 'toggle', itemdoubleclick: 'toggleothers' }, height: 550, hovermode: 'x unified' }, { responsive: true });
      });
    }

    // ---- PER-LOCATION SEASONAL (top 5) ----
    const top5 = locs.slice(0, 5);
    if (top5.length > 0 && Object.keys(series).length > 0) {
      box.appendChild(el("div", { style: { fontSize: "13px", fontWeight: "700", color: C.amber, marginTop: "16px", marginBottom: "8px" } }, "PER-COUNTRY SEASONAL OVERLAY (Top 5)"));
      top5.forEach(loc => {
        const s = series[loc];
        if (!s || !s.dates || s.dates.length === 0) return;
        // Group by year
        const byYear = {};
        s.dates.forEach((d, i) => {
          const dt = new Date(d);
          const yr = dt.getFullYear();
          const mo = dt.getMonth() + 1;
          if (!byYear[yr]) byYear[yr] = {};
          byYear[yr][mo] = s.values[i];
        });
        const monthLabels = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        const cId = kNextId();
        const cDiv = el("div", { id: cId, style: { width: "100%", height: "450px" } });
        box.appendChild(card(`${loc} — Seasonal`, cDiv));
        chartDivs.push(() => {
          const yrs = Object.keys(byYear).sort();
          const traces = yrs.map((yr, i) => {
            const ms = [], vs = [];
            for (let m = 1; m <= 12; m++) {
              if (byYear[yr][m] !== undefined) { ms.push(monthLabels[m - 1]); vs.push(byYear[yr][m]); }
            }
            return { x: ms, y: vs, type: "scatter", mode: "lines+markers", name: yr, line: { color: lineColors[i % lineColors.length], width: yr === yrs[yrs.length - 1] ? 3.5 : 2 }, marker: { size: yr === yrs[yrs.length - 1] ? 7 : 4 } };
          });
          Plotly.newPlot(cId, traces, { ...plotLayout, title: { text: `${loc} ${dirLabel} (KBD)`, font: { color: C.amber, size: 15 }, x: 0.02, xanchor: 'left' }, xaxis: { color: C.muted, gridcolor: C.border + "40", tickfont: { size: 12 } }, yaxis: { color: C.muted, gridcolor: C.border + "40", title: { text: "KBD", font: { size: 13 } }, tickfont: { size: 12 } }, legend: { font: { color: C.text, size: 11 }, itemclick: 'toggle', itemdoubleclick: 'toggleothers' }, height: 450, hovermode: 'x unified' }, { responsive: true });
        });
      });
    }

    loadPlotly(() => { chartDivs.forEach(fn => fn()); });
  }

  async function renderKpler(box) {
    box.innerHTML = "";

    // Controls row
    const controls = el("div", { style: { display: "flex", alignItems: "center", gap: "12px", marginBottom: "16px", flexWrap: "wrap" } });
    const lblStyle = { fontSize: "11px", color: C.muted, marginRight: "4px" };

    // Product selector
    controls.appendChild(el("span", { style: lblStyle }, "Product:"));
    const prodSel = el("select", { style: { background: C.card, color: C.text, border: `1px solid ${C.border}`, borderRadius: "4px", padding: "4px 8px", fontSize: "12px" } });
    ["Gasoline", "Gasoline/Naphtha", "Naphtha", "RBOB", "CBOB", "Crude/Co"].forEach(p => {
      const opt = el("option", { value: p }, p);
      if (p === kplerProduct) opt.selected = true;
      prodSel.appendChild(opt);
    });
    controls.appendChild(prodSel);

    // Direction
    controls.appendChild(el("span", { style: { ...lblStyle, marginLeft: "8px" } }, "Direction:"));
    const dirSel = el("select", { style: { background: C.card, color: C.text, border: `1px solid ${C.border}`, borderRadius: "4px", padding: "4px 8px", fontSize: "12px" } });
    [["export", "Exports"], ["import", "Imports"]].forEach(([v, l]) => {
      const opt = el("option", { value: v }, l);
      if (v === kplerDirection) opt.selected = true;
      dirSel.appendChild(opt);
    });
    controls.appendChild(dirSel);

    // Split
    controls.appendChild(el("span", { style: { ...lblStyle, marginLeft: "8px" } }, "Split:"));
    const splitSel = el("select", { style: { background: C.card, color: C.text, border: `1px solid ${C.border}`, borderRadius: "4px", padding: "4px 8px", fontSize: "12px" } });
    [
      ["OriginCountries", "Origin Countries"],
      ["DestinationCountries", "Dest. Countries"],
      ["OriginPadds", "Origin PADDs"],
      ["DestinationPadds", "Dest. PADDs"],
      ["OriginContinents", "Origin Continents"],
      ["DestinationContinents", "Dest. Continents"],
      ["OriginTradingRegions", "Origin Trading Regions"],
      ["DestinationTradingRegions", "Dest. Trading Regions"],
      ["VesselTypeOil", "Vessel Type"],
    ].forEach(([v, l]) => {
      const opt = el("option", { value: v }, l);
      if (v === kplerSplit) opt.selected = true;
      splitSel.appendChild(opt);
    });
    controls.appendChild(splitSel);

    // Granularity
    controls.appendChild(el("span", { style: { ...lblStyle, marginLeft: "8px" } }, "Period:"));
    const granSel = el("select", { style: { background: C.card, color: C.text, border: `1px solid ${C.border}`, borderRadius: "4px", padding: "4px 8px", fontSize: "12px" } });
    [["monthly", "Monthly"], ["weekly", "Weekly (EIA)"], ["daily", "Daily"]].forEach(([v, l]) => {
      const opt = el("option", { value: v }, l);
      if (v === kplerGranularity) opt.selected = true;
      granSel.appendChild(opt);
    });
    controls.appendChild(granSel);

    // Zone filter
    controls.appendChild(el("span", { style: { ...lblStyle, marginLeft: "8px" } }, "Zone:"));
    const zoneInput = el("input", { type: "text", placeholder: "e.g. United States, PADD 3", value: kplerZone, style: { background: C.card, color: C.text, border: `1px solid ${C.border}`, borderRadius: "4px", padding: "4px 8px", fontSize: "12px", width: "160px" } });
    controls.appendChild(zoneInput);

    // Year range
    controls.appendChild(el("span", { style: { ...lblStyle, marginLeft: "8px" } }, "From:"));
    const fromSel = el("select", { style: { background: C.card, color: C.text, border: `1px solid ${C.border}`, borderRadius: "4px", padding: "4px 8px", fontSize: "12px" } });
    for (let y = 2015; y <= 2026; y++) {
      const opt = el("option", { value: String(y) }, String(y));
      if (y === kplerStartYear) opt.selected = true;
      fromSel.appendChild(opt);
    }
    controls.appendChild(fromSel);
    controls.appendChild(el("span", { style: lblStyle }, "To:"));
    const toSel = el("select", { style: { background: C.card, color: C.text, border: `1px solid ${C.border}`, borderRadius: "4px", padding: "4px 8px", fontSize: "12px" } });
    for (let y = 2015; y <= 2026; y++) {
      const opt = el("option", { value: String(y) }, String(y));
      if (y === kplerEndYear) opt.selected = true;
      toSel.appendChild(opt);
    }
    controls.appendChild(toSel);

    // Load button
    const loadBtn = el("button", { style: { background: C.amber, color: "#000", border: "none", borderRadius: "4px", padding: "6px 16px", cursor: "pointer", fontWeight: "700", fontSize: "12px", marginLeft: "8px" } }, "Load Data");
    controls.appendChild(loadBtn);

    box.appendChild(controls);

    // Content area
    const contentBox = el("div");
    box.appendChild(contentBox);

    async function load() {
      kplerProduct = prodSel.value;
      kplerDirection = dirSel.value;
      kplerSplit = splitSel.value;
      kplerGranularity = granSel.value;
      kplerZone = zoneInput.value.trim();
      kplerStartYear = parseInt(fromSel.value);
      kplerEndYear = parseInt(toSel.value);
      contentBox.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading Kpler data... (may take 10-15s on first load)</div>';
      try {
        kplerData = await fetchKpler();
        renderKplerContent(contentBox, kplerData);
      } catch (e) {
        contentBox.innerHTML = `<div style="color:${C.red};padding:20px;">Error: ${e.message}</div>`;
      }
    }

    loadBtn.addEventListener("click", load);
    load();
  }

  // ========== MARKET COMMENTARY (AI-style briefings) ==========
  async function renderMarketCommentary(box) {
    box.innerHTML = "";
    const PRODUCTS = [["crude", "Crude"], ["distillate", "Distillate"], ["gasoline", "Gasoline"], ["freight", "Freight"]];
    const REGIONS = [["US", "US"], ["UK", "UK / Europe"], ["DUBAI", "Dubai"], ["SING", "Singapore"]];
    let product = "crude", region = "US", useLLM = true;

    box.appendChild(el("div", { style: { fontSize: "16px", fontWeight: "800", color: C.amber, marginBottom: "3px" } }, "🧭 MARKET COMMENTARY — Daily Product Briefings"));
    box.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "14px" } },
      "AI-style cross-barrel briefings generated from live positioning, pricing, cracks, swaps & refinery margins. Not investment advice."));

    // Selectors
    const bar = el("div", { style: { display: "flex", gap: "18px", flexWrap: "wrap", alignItems: "flex-end", marginBottom: "14px" } });
    box.appendChild(bar);

    function pillGroup(labelTxt, opts, getVal, setVal) {
      const wrap = el("div", {});
      wrap.appendChild(el("div", { style: { fontSize: "10px", color: C.muted, marginBottom: "4px", textTransform: "uppercase", letterSpacing: "0.5px" } }, labelTxt));
      const row = el("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } });
      const bs = [];
      opts.forEach(([v, lbl]) => {
        const b = el("button", { style: pillStyle(getVal() === v), onClick: () => { setVal(v); bs.forEach((bb, i) => Object.assign(bb.style, pillStyle(getVal() === opts[i][0]))); draw(); } });
        b.textContent = lbl; bs.push(b); row.appendChild(b);
      });
      wrap.appendChild(row); return wrap;
    }
    function pillStyle(on) {
      return { padding: "6px 13px", border: on ? `2px solid ${C.amber}` : "1px solid #334155", background: on ? C.amber + "22" : C.card, color: on ? C.amber : C.text, borderRadius: "6px", cursor: "pointer", fontSize: "11px", fontWeight: "600" };
    }
    bar.appendChild(pillGroup("Product", PRODUCTS, () => product, v => product = v));
    bar.appendChild(pillGroup("Region", REGIONS, () => region, v => region = v));

    const out = el("div", {});
    box.appendChild(out);

    async function draw() {
      out.innerHTML = '<div style="color:#94a3b8;padding:30px;text-align:center;">Generating briefing…</div>';
      let d;
      try { const r = await fetch(`/api/market/briefing?product=${product}&region=${region}&use_llm=${useLLM}`); d = await r.json(); }
      catch (e) { out.innerHTML = `<div style="color:${C.red};padding:20px;">Error: ${e.message}</div>`; return; }
      out.innerHTML = "";
      if (!d.available) { out.innerHTML = `<div style="color:${C.muted};padding:20px;">${d.message || "No data for this combination."}</div>`; return; }

      const card = el("div", { style: { background: C.card, border: "1px solid #1e293b", borderRadius: "10px", padding: "18px 20px" } });
      card.appendChild(el("div", { style: { fontSize: "15px", fontWeight: "800", color: C.text } }, d.title));
      const badge = el("span", { style: { fontSize: "9px", fontWeight: "700", color: d.llm ? "#000" : C.muted, background: d.llm ? C.green : "transparent", border: d.llm ? "none" : `1px solid ${C.border}`, borderRadius: "4px", padding: "2px 7px", marginLeft: "8px" } }, d.llm ? "AI-WRITTEN" : "RULE-BASED");
      card.lastChild.appendChild(badge);
      card.appendChild(el("div", { style: { fontSize: "10px", color: C.muted, margin: "3px 0 14px", fontStyle: "italic" } }, d.disclaimer));

      // Headline metric chips
      if (d.headline_metrics && d.headline_metrics.length) {
        const chips = el("div", { style: { display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "16px" } });
        d.headline_metrics.forEach(m => {
          const c = el("div", { style: { background: C.bg, border: "1px solid #1e293b", borderRadius: "8px", padding: "8px 12px", minWidth: "110px" } });
          c.appendChild(el("div", { style: { fontSize: "9px", color: C.muted, textTransform: "uppercase" } }, m.label));
          c.appendChild(el("div", { style: { fontSize: "16px", fontWeight: "800", color: C.text } }, m.value));
          c.appendChild(el("div", { style: { fontSize: "10px", color: C.cyan } }, m.chg));
          chips.appendChild(c);
        });
        card.appendChild(chips);
      }

      // LLM prose (if present) shown first — render minimal markdown (**bold**)
      if (d.prose) {
        const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        const html = esc(d.prose)
          .replace(/^#{1,4}\s*(.+)$/gm, '<span style="display:block;color:#38bdf8;font-weight:800;font-size:11.5px;letter-spacing:1.4px;text-transform:uppercase;margin:14px 0 4px;border-bottom:1px solid #1a2338;padding-bottom:4px;">$1</span>')
          .replace(/\*\*(.+?)\*\*/g, '<strong style="color:#7dd3fc">$1</strong>')
          .replace(/\n/g, "<br>");
        const pb = el("div", { style: { fontSize: "12.5px", lineHeight: "1.65", color: C.text, background: C.bg, border: `1px solid ${C.border}`, borderRadius: "8px", padding: "14px 16px", marginBottom: "16px" } });
        pb.innerHTML = html; card.appendChild(pb);
      }

      function section(title, color) {
        card.appendChild(el("div", { style: { fontSize: "12px", fontWeight: "800", color: color, textTransform: "uppercase", letterSpacing: "0.5px", margin: "16px 0 8px", borderBottom: `1px solid ${C.border}`, paddingBottom: "4px" } }, title));
      }

      // When AI prose is present it already contains TL;DR / Market State / Physical / Watch,
      // so only render the structured rule-based sections in the fallback case.
      if (!d.prose) {
        section("TL;DR", C.amber);
        (d.tldr || []).forEach(t => {
          card.appendChild(el("div", { style: { fontSize: "12.5px", lineHeight: "1.55", color: C.text, marginBottom: "7px" } }, "• " + t));
        });

        section("Market State", C.cyan);
        card.appendChild(el("div", { style: { fontSize: "12.5px", lineHeight: "1.6", color: C.text, marginBottom: "6px" } }, d.market_state || ""));

        section("Physical Update", C.purple);
        (d.physical || []).forEach((t, i) => {
          card.appendChild(el("div", { style: { fontSize: "12.5px", lineHeight: "1.55", color: C.text, marginBottom: "7px" } },
            [el("span", { style: { color: C.purple, fontWeight: "700" } }, `Theme ${i + 1}: `), document.createTextNode(t)]));
        });

        section("What to Watch", C.green);
        (d.watch || []).forEach((t, i) => {
          card.appendChild(el("div", { style: { fontSize: "12.5px", lineHeight: "1.55", color: C.text, marginBottom: "7px" } },
            [el("span", { style: { color: C.green, fontWeight: "700" } }, `(${i + 1}) `), document.createTextNode(t)]));
        });
      }

      out.appendChild(card);
    }
    draw();
  }

  // ========== CROSS-MARKET INTELLIGENCE ==========
  async function renderCrossMarket(box) {
    box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading cross-market intelligence…</div>';
    let d;
    try { const r = await fetch("/api/market/crossmarket"); d = await r.json(); }
    catch (e) { box.innerHTML = `<div style="color:${C.red};padding:20px;">Error: ${e.message}</div>`; return; }
    box.innerHTML = "";

    const cmHdr = el("div", { style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "3px", flexWrap: "wrap" } });
    cmHdr.appendChild(el("div", { style: { fontSize: "16px", fontWeight: "800", color: C.amber } }, "🧠 CROSS-MARKET INTELLIGENCE"));
    cmHdr.appendChild(liveBadge());
    box.appendChild(cmHdr);
    box.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "16px" } },
      `Fuses positioning · pricing · term structure · cracks · margins into a directional read per product. Generated ${(d.generated || "").slice(0, 16).replace("T", " ")} UTC.${d.live && d.live.count ? " · Prices live from Bloomberg bridge." : ""}`));

    // Auto-refresh the whole read while the tab stays open (live feed cadence).
    if (window.__cmTimer) clearTimeout(window.__cmTimer);
    window.__cmTimer = setTimeout(() => { if (document.body.contains(box)) renderCrossMarket(box); }, 45000);

    // Trajectory cards
    const traj = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "12px", marginBottom: "20px" } });
    const biasColor = b => b === "BULLISH" ? C.green : b === "BEARISH" ? C.red : C.muted;
    (d.trajectory || []).forEach(t => {
      const c = el("div", { style: { background: C.card, border: `1px solid #1e293b`, borderLeft: `4px solid ${biasColor(t.bias)}`, borderRadius: "8px", padding: "14px 16px" } });
      const hr = el("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" } });
      hr.appendChild(el("div", { style: { fontSize: "14px", fontWeight: "800", color: C.text, textTransform: "capitalize" } }, t.product));
      hr.appendChild(el("div", { style: { fontSize: "12px", fontWeight: "800", color: biasColor(t.bias) } }, t.bias));
      c.appendChild(hr);
      // score bar centred at 0
      const track = el("div", { style: { position: "relative", height: "8px", background: "#1e293b", borderRadius: "4px", margin: "6px 0 10px" } });
      const pct = Math.max(-100, Math.min(100, t.score));
      const half = Math.abs(pct) / 2;
      const fill = el("div", { style: { position: "absolute", top: "0", height: "8px", borderRadius: "4px", background: biasColor(t.bias), left: pct >= 0 ? "50%" : (50 - half) + "%", width: half + "%" } });
      track.appendChild(fill);
      track.appendChild(el("div", { style: { position: "absolute", left: "50%", top: "-2px", width: "1px", height: "12px", background: C.muted } }));
      c.appendChild(track);
      c.appendChild(el("div", { style: { fontSize: "10px", color: C.muted, marginBottom: "6px" } }, `Score ${t.score >= 0 ? "+" : ""}${t.score}`));
      (t.drivers || []).forEach(dr => c.appendChild(el("div", { style: { fontSize: "11px", color: C.text, marginBottom: "3px" } }, "› " + dr)));
      traj.appendChild(c);
    });
    box.appendChild(traj);

    const sgn = (x, dp = 2) => (x >= 0 ? "+" : "") + Number(x).toFixed(dp);
    const chgC = x => x > 0 ? C.green : x < 0 ? C.red : C.muted;
    const biasCol = b => b === "BULLISH" ? C.green : b === "BEARISH" ? C.red : C.muted;
    const mdBold = s => (s || "").replace(/\*\*(.+?)\*\*/g, "<b style='color:#e2e8f0'>$1</b>");

    // ===== DESK TRADE RECOMMENDATIONS =====
    box.appendChild(el("div", { style: { fontSize: "14px", fontWeight: "800", color: C.amber, margin: "8px 0 4px" } }, "🎯 DESK TRADE RECOMMENDATIONS"));
    box.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "12px" } },
      "Per-market actionable ideas fusing term structure (M1/M2), crack curves, positioning, margins & market intel. Conviction ★1–5. Not investment advice."));

    const deskGrid = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(420px, 1fr))", gap: "14px", marginBottom: "22px" } });
    (d.desk || []).forEach(r => {
      const card = el("div", { style: { background: C.card, border: "1px solid #1e293b", borderLeft: `4px solid ${biasCol(r.bias)}`, borderRadius: "10px", padding: "14px 16px" } });
      // header
      const hd = el("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "8px", marginBottom: "6px" } });
      hd.appendChild(el("div", { style: { fontSize: "13.5px", fontWeight: "800", color: C.text } }, r.market));
      hd.appendChild(el("div", { style: { fontSize: "13px", color: "#fbbf24", letterSpacing: "1px", whiteSpace: "nowrap" } }, r.stars));
      card.appendChild(hd);
      // bias + direction pills
      const pills = el("div", { style: { display: "flex", gap: "8px", marginBottom: "8px", flexWrap: "wrap" } });
      pills.appendChild(el("span", { style: { fontSize: "10.5px", fontWeight: "800", color: "#000", background: biasCol(r.bias), borderRadius: "4px", padding: "2px 8px" } }, r.bias));
      pills.appendChild(el("span", { style: { fontSize: "10.5px", fontWeight: "700", color: C.cyan, border: `1px solid ${C.cyan}`, borderRadius: "4px", padding: "2px 8px" } }, r.direction));
      card.appendChild(pills);
      // the trade
      const trade = el("div", { style: { fontSize: "12.5px", fontWeight: "700", color: "#e2e8f0", background: "#0b1220", border: "1px solid #1e293b", borderRadius: "6px", padding: "8px 10px", marginBottom: "8px" } });
      trade.innerHTML = "▶ " + (r.trade || "");
      card.appendChild(trade);
      // metrics chips
      if (r.metrics) {
        const chips = el("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "8px" } });
        Object.entries(r.metrics).forEach(([k, v]) => {
          chips.appendChild(el("span", { style: { fontSize: "10px", color: C.muted, background: "#0f1826", borderRadius: "4px", padding: "2px 7px" } },
            [document.createTextNode(`${k.replace(/_/g, " ")}: `), el("b", { style: { color: C.text } }, String(v))]));
        });
        card.appendChild(chips);
      }
      // rationale
      (r.rationale || []).forEach(rz => {
        const li = el("div", { style: { fontSize: "11.5px", color: C.text, lineHeight: "1.5", marginBottom: "4px" } });
        li.innerHTML = "• " + mdBold(rz);
        card.appendChild(li);
      });
      // risk + invalidation
      if (r.risk) { const rk = el("div", { style: { fontSize: "11px", color: "#fca5a5", marginTop: "6px", lineHeight: "1.45" } }); rk.innerHTML = "<b>Risk:</b> " + r.risk; card.appendChild(rk); }
      if (r.invalidation) { const iv = el("div", { style: { fontSize: "11px", color: C.muted, marginTop: "3px", lineHeight: "1.45" } }); iv.innerHTML = "<b>Invalidation:</b> " + r.invalidation; card.appendChild(iv); }
      deskGrid.appendChild(card);
    });
    if ((d.desk || []).length) box.appendChild(deskGrid);

    // ===== TERM STRUCTURE & CRACK CURVES (charts) =====
    const curves = d.curves || {};
    function curveSection(title, group, colorMap) {
      const keys = Object.keys(group || {});
      if (!keys.length) return;
      box.appendChild(el("div", { style: { fontSize: "13px", fontWeight: "800", color: C.cyan, margin: "6px 0 10px", textTransform: "uppercase", letterSpacing: "0.5px" } }, title));
      const grid = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: "14px", marginBottom: "20px" } });
      keys.forEach((k, gi) => {
        const cv = group[k];
        const cell = el("div", { style: { background: C.card, border: "1px solid #1e293b", borderRadius: "8px", padding: "10px 12px" } });
        const shp = cv.shape;
        const shpC = shp === "backwardation" ? C.green : shp === "contango" ? C.red : C.muted;
        const hh = el("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: "2px" } });
        hh.appendChild(el("div", { style: { fontSize: "12px", fontWeight: "700", color: C.text } }, cv.display || k));
        hh.appendChild(el("div", { style: { fontSize: "11px", fontWeight: "800", color: shpC } }, shp));
        cell.appendChild(hh);
        cell.appendChild(el("div", { style: { fontSize: "10.5px", color: C.muted, marginBottom: "6px" } },
          [document.createTextNode(`M1 ${cv.m1} · M1–M2 `),
           el("b", { style: { color: shpC } }, sgn(cv.m1_m2)),
           document.createTextNode(` · front→back ${sgn(cv.front_back)} · ${cv.units || ""}`)]));
        const chartDiv = el("div", { style: { height: "180px" } });
        cell.appendChild(chartDiv);
        grid.appendChild(cell);
        loadPlotly(() => {
          const xs = cv.tenors.map(t => t.tenor);
          const ys = cv.tenors.map(t => t.last);
          Plotly.newPlot(chartDiv, [{
            x: xs, y: ys, type: "scatter", mode: "lines+markers",
            line: { color: colorMap[gi % colorMap.length], width: 2.5 }, marker: { size: 6 },
            hovertemplate: "%{x}: %{y}<extra></extra>",
          }], {
            ...plotLayout, height: 180, margin: { l: 44, r: 10, t: 8, b: 24 },
            xaxis: { ...plotLayout.xaxis, type: "category" },
            yaxis: { ...plotLayout.yaxis },
            showlegend: false,
          }, { responsive: true, displayModeBar: false });
        });
      });
      box.appendChild(grid);
    }
    const curveColors = ["#06b6d4", "#f59e0b", "#8b5cf6", "#10b981", "#ef4444", "#f472b6"];
    curveSection("Crude Term Structure (flat, M1–M6)", curves.flat, curveColors);
    curveSection("Crack Curves (M1–M5)", curves.cracks, ["#f59e0b", "#10b981", "#ef4444", "#8b5cf6", "#06b6d4", "#f472b6"]);
    curveSection("OTC Swap Crack Curves (M0–M4)", curves.swaps, ["#8b5cf6", "#06b6d4", "#10b981", "#f59e0b", "#ef4444", "#f472b6", "#a3e635"]);

    // Snapshot tables: flat + curve + positioning
    function tableCard(title, headers, rows) {
      const c = el("div", { style: { background: C.card, border: "1px solid #1e293b", borderRadius: "8px", padding: "12px 14px", marginBottom: "14px" } });
      c.appendChild(el("div", { style: { fontSize: "12px", fontWeight: "800", color: C.cyan, marginBottom: "8px", textTransform: "uppercase", letterSpacing: "0.5px" } }, title));
      const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11.5px" } });
      const thr = el("tr", {});
      headers.forEach((h, i) => thr.appendChild(el("th", { style: { textAlign: i === 0 ? "left" : "right", color: C.muted, padding: "4px 8px", borderBottom: `1px solid ${C.border}`, fontWeight: "600" } }, h)));
      tbl.appendChild(thr);
      rows.forEach(r => {
        const tr = el("tr", {});
        r.forEach((cell, i) => {
          const isNum = i > 0;
          const val = typeof cell === "object" ? cell.v : cell;
          const col = typeof cell === "object" ? cell.c : C.text;
          tr.appendChild(el("td", { style: { textAlign: isNum ? "right" : "left", color: col, padding: "4px 8px", borderBottom: "1px solid #131c2b", fontWeight: i === 0 ? "600" : "500" } }, val));
        });
        tbl.appendChild(tr);
      });
      c.appendChild(tbl); return c;
    }

    // Flat + curve merged
    const flatRows = Object.entries(d.flat || {}).map(([k, v]) => {
      const cv = (d.curve || {})[k];
      return [k, `$${v.last.toFixed(2)}`, { v: sgn(v.wow), c: chgC(v.wow) }, `${v.pctile}th`,
        cv ? { v: cv.shape, c: cv.shape === "backwardation" ? C.green : cv.shape === "contango" ? C.red : C.muted } : "—",
        cv ? { v: sgn(cv.m1_m2), c: chgC(cv.m1_m2) } : "—"];
    });
    box.appendChild(tableCard("Flat Price & Term Structure", ["Benchmark", "Last", "Δ w/w", "Hist %ile", "Curve", "M1-M2"], flatRows));

    // Positioning
    const cotRows = Object.entries(d.cot || {}).map(([k, v]) => [k.toUpperCase(), v.mm_net.toLocaleString(), { v: sgn(v.wow, 0), c: chgC(v.wow) }, `${v.pctile}th`, { v: sgn(v.z), c: chgC(v.z) }, v.stance]);
    if (cotRows.length) box.appendChild(tableCard("Managed-Money Positioning (COT)", ["Contract", "Net", "Δ w/w", "%ile", "z", "Stance"], cotRows));

    // Cracks + swaps
    const crackRows = Object.entries(d.cracks || {}).map(([k, v]) => [k, v.last.toFixed(2), { v: sgn(v.wow), c: chgC(v.wow) }, `${v.pctile}th`, v.trend]);
    if (crackRows.length) box.appendChild(tableCard("Crack Spreads", ["Crack", "Last", "Δ w/w", "%ile", "Trend"], crackRows));
    const swapRows = Object.entries(d.swaps || {}).map(([k, v]) => [k, v.last.toFixed(2), { v: sgn(v.wow), c: chgC(v.wow) }, `${v.pos_in_range}%`, v.trend]);
    if (swapRows.length) box.appendChild(tableCard("OTC Swaps (balmo / M0)", ["Swap", "Last", "Δ w/w", "Range pos", "Trend"], swapRows));

    // Margins
    const mgRows = (d.margins || []).map(m => [`${m.name} (${m.region})`, `$${m.last.toFixed(2)}`, { v: sgn(m.wow), c: chgC(m.wow) }, `${m.seasonal_pctile}th`, m.season]);
    if (mgRows.length) box.appendChild(tableCard("Refinery Margins", ["Margin", "Last", "Δ w/w", "Seasonal %ile", "Season"], mgRows));

    // Linkage
    const lc = el("div", { style: { background: C.card, border: "1px solid #1e293b", borderRadius: "8px", padding: "12px 14px" } });
    lc.appendChild(el("div", { style: { fontSize: "12px", fontWeight: "800", color: C.purple, marginBottom: "8px", textTransform: "uppercase", letterSpacing: "0.5px" } }, "Flows / Outages → Product Impact"));
    (d.linkage || []).forEach(l => {
      const row = el("div", { style: { marginBottom: "8px" } });
      row.appendChild(el("div", { style: { fontSize: "12px", fontWeight: "700", color: C.amber } }, l.signal));
      row.appendChild(el("div", { style: { fontSize: "11.5px", color: C.text, lineHeight: "1.5" } }, l.impact));
      lc.appendChild(row);
    });
    box.appendChild(lc);
  }

  async function renderFGE(box) {
    box.innerHTML = "";

    // Controls row
    const controls = el("div", { style: { display: "flex", alignItems: "center", gap: "12px", marginBottom: "16px", flexWrap: "wrap" } });

    // Region selector
    controls.appendChild(el("span", { style: { fontSize: "12px", color: C.muted } }, "Region:"));
    const regSel = el("select", { style: { background: C.card, color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "8px 12px", fontSize: "12px" } });
    const allRegs = ["Global", "North America", "Europe", "Latin America", "Middle East", "FSU", "Asia Pacific", "Africa"];
    allRegs.forEach(r => {
      const o = el("option", { value: r }, r);
      if (r === fgeRegion) o.selected = true;
      regSel.appendChild(o);
    });
    regSel.onchange = () => { fgeRegion = regSel.value; };
    controls.appendChild(regSel);

    // Load button
    const contentBox = el("div");
    const loadBtn = el("button", { style: { background: `linear-gradient(135deg, ${C.amber}, #d97706)`, color: "#000", border: "none", borderRadius: "6px", padding: "8px 18px", fontSize: "12px", fontWeight: "700", cursor: "pointer" }, onClick: async () => {
      loadBtn.textContent = "Loading..."; loadBtn.disabled = true;
      try {
        fgeData = await fetchFGE(fgeRegion);
        renderFGEContent(contentBox, fgeData);
      } catch (e) { contentBox.innerHTML = `<div style="color:${C.red};padding:20px;">Error: ${e.message}</div>`; }
      loadBtn.textContent = "Load Data"; loadBtn.disabled = false;
    } }, "Load Data");
    controls.appendChild(loadBtn);

    controls.appendChild(el("span", { style: { fontSize: "10px", color: C.muted, marginLeft: "auto" } }, "Source: FGE Nexant ECA · World Oil Market Report"));
    box.appendChild(controls);
    box.appendChild(contentBox);

    // Auto-load Global
    loadBtn.click();
  }

  // ========== GENSCAPE REFINERY RUNS (OFFLINE CAPACITY) ==========
  let gspeRegion = "US Total";
  let gspeCategory = "All";
  let gspeStartYear = 2020;
  let gspeEndYear = 2026;

  async function fetchGspeData(region, category, startYear, endYear) {
    const params = new URLSearchParams();
    if (region) params.append("region", region);
    if (category) params.append("category", category);
    params.append("start_year", startYear);
    params.append("end_year", endYear);
    const r = await fetch(`/api/genscape/offline_capacity?${params}`);
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  }

  async function fetchGspeFacilities(region, category) {
    const params = new URLSearchParams();
    if (region) params.append("region", region);
    if (category) params.append("category", category);
    const r = await fetch(`/api/genscape/facilities?${params}`);
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  }

  async function fetchGspePipeline() {
    const r = await fetch("/api/genscape/pipeline_flows?frequency=daily&limit=5000");
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  }

  async function fetchGspeOfflineTable(days = 14, region = "US") {
    const r = await fetch(`/api/genscape/offline_table?days=${days}&region=${encodeURIComponent(region)}`);
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  }

  async function fetchGspeRefAnalytics() {
    const r = await fetch("/api/genscape/refinery_analytics");
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  }

  async function fetchGspeCushingAnalytics() {
    const r = await fetch("/api/genscape/cushing_analytics");
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  }

  async function fetchGspeLastPulled() {
    try { const r = await fetch("/api/genscape/last_pulled"); if (r.ok) { const d = await r.json(); return d.last_pulled; } } catch(e) {}
    return null;
  }

  async function refreshGspeData(lookbackDays = 3) {
    const r = await fetch(`/api/genscape/refresh?lookback_days=${lookbackDays}`, { method: "POST" });
    if (!r.ok) throw new Error(await r.text());
    return r.json();
  }

  function renderOfflineTable(container, tblData) {
    container.innerHTML = "";
    if (!tblData || !tblData.dates || tblData.dates.length === 0) {
      container.innerHTML = `<div style="color:${C.muted};padding:10px;">No offline data available for this region/period</div>`;
      return;
    }
    const dates = tblData.dates;
    const paddTotals = tblData.padd_totals || {};
    const weeklyAvgs = tblData.weekly_avgs || {};
    const mtdStats = tblData.mtd_stats || {};
    const majorCats = tblData.major_cats || ["CDU","FCC","HCU","COK","RFM","VDU"];
    const padds = tblData.padds || [];
    const isUS = tblData.is_us !== false;
    const totalLabel = tblData.total_label || "US";

    const cellS = "padding:4px 5px;text-align:right;font-size:10px;border-bottom:1px solid " + C.border + "20;white-space:nowrap;";
    const hdrS = "padding:5px 5px;text-align:right;font-size:9px;font-weight:600;color:" + C.muted + ";border-bottom:1px solid " + C.border + ";white-space:nowrap;";
    const catS = "padding:5px 5px;font-size:11px;font-weight:700;color:" + C.amber + ";border-bottom:1px solid " + C.border + ";background:#1e293b;";
    const regionS = "padding:4px 5px;font-size:10px;color:" + C.cyan + ";font-weight:600;border-bottom:1px solid " + C.border + "20;";

    // Build main totals table
    const tbl = document.createElement("table");
    tbl.style.cssText = "width:100%;border-collapse:collapse;font-family:monospace;margin-bottom:16px;";

    // Header row
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    hr.innerHTML = `<th style="${hdrS}text-align:left;">Unit</th><th style="${hdrS}text-align:left;">Region</th>`;
    dates.forEach(d => { hr.innerHTML += `<th style="${hdrS}">${d}</th>`; });
    hr.innerHTML += `<th style="${hdrS}background:#1a2332;">Wk 1</th><th style="${hdrS}background:#1a2332;">Wk 2</th><th style="${hdrS}background:#1a2332;">Δ</th><th style="${hdrS}background:#1a2332;">MTD</th><th style="${hdrS}background:#1a2332;">M/M</th>`;
    thead.appendChild(hr);
    tbl.appendChild(thead);

    const tbody = document.createElement("tbody");
    majorCats.forEach(cat => {
      const catData = paddTotals[cat] || {};
      const catWk = weeklyAvgs[cat] || {};
      const catMtd = mtdStats[cat] || {};
      // Category header row (total for selected region)
      const totVals = catData[totalLabel] || [];
      const totWk = catWk[totalLabel] || {};
      const cr = document.createElement("tr");
      cr.style.background = "#111827";
      let crHtml = `<td style="${catS}">${cat}</td><td style="${catS}color:${C.text};">${totalLabel}</td>`;
      totVals.forEach(v => {
        const color = v > 0 ? C.text : C.muted + "40";
        crHtml += `<td style="${cellS}color:${color};font-weight:600;background:#111827;">${v > 0 ? Math.round(v).toLocaleString() : ""}</td>`;
      });
      const deltaColor = totWk.delta > 0 ? C.red : totWk.delta < 0 ? C.green : C.muted;
      crHtml += `<td style="${cellS}background:#1a2332;font-weight:700;">${Math.round(totWk.wk1 || 0).toLocaleString()}</td>`;
      crHtml += `<td style="${cellS}background:#1a2332;font-weight:700;">${Math.round(totWk.wk2 || 0).toLocaleString()}</td>`;
      crHtml += `<td style="${cellS}background:#1a2332;color:${deltaColor};font-weight:700;">${totWk.delta > 0 ? "+" : ""}${Math.round(totWk.delta || 0)}</td>`;
      crHtml += `<td style="${cellS}background:#1a2332;font-weight:600;">${Math.round(catMtd.mtd || 0).toLocaleString()}</td>`;
      const momColor = catMtd.mom > 0 ? C.red : catMtd.mom < 0 ? C.green : C.muted;
      crHtml += `<td style="${cellS}background:#1a2332;color:${momColor};font-weight:600;">${catMtd.mom > 0 ? "+" : ""}${Math.round(catMtd.mom || 0)}</td>`;
      cr.innerHTML = crHtml;
      tbody.appendChild(cr);

      // Sub-region rows (PADDs for US, empty for non-US)
      padds.forEach(p => {
        const pVals = catData[p] || [];
        const pWk = catWk[p] || {};
        const allZero = pVals.every(v => v === 0) && (pWk.wk1 || 0) === 0 && (pWk.wk2 || 0) === 0;
        if (allZero) return;
        const pr = document.createElement("tr");
        let prHtml = `<td style="${cellS}"></td><td style="${regionS}">${p.replace("PADD","P")}</td>`;
        pVals.forEach(v => {
          const color = v > 0 ? C.text : C.muted + "20";
          prHtml += `<td style="${cellS}color:${color};">${v > 0 ? Math.round(v).toLocaleString() : ""}</td>`;
        });
        const pdColor = pWk.delta > 0 ? "#fca5a5" : pWk.delta < 0 ? "#86efac" : C.muted;
        prHtml += `<td style="${cellS}background:#1a2332;">${pWk.wk1 > 0 ? Math.round(pWk.wk1).toLocaleString() : ""}</td>`;
        prHtml += `<td style="${cellS}background:#1a2332;">${pWk.wk2 > 0 ? Math.round(pWk.wk2).toLocaleString() : ""}</td>`;
        prHtml += `<td style="${cellS}background:#1a2332;color:${pdColor};">${pWk.delta !== 0 ? (pWk.delta > 0 ? "+" : "") + Math.round(pWk.delta) : ""}</td>`;
        prHtml += `<td style="${cellS}background:#1a2332;"></td><td style="${cellS}background:#1a2332;"></td>`;
        pr.innerHTML = prHtml;
        tbody.appendChild(pr);
      });
    });
    tbl.appendChild(tbody);
    container.appendChild(tbl);

    // Facility-level detail tables for ALL categories
    const facDetails = tblData.facility_details || {};
    const catColors = { CDU: "#f59e0b", FCC: "#3b82f6", HCU: "#10b981", COK: "#ef4444", RFM: "#a855f7", VDU: "#06b6d4", HT: "#84cc16", ALK: "#a855f7", ISO: "#67e8f9" };
    majorCats.forEach(cat => {
      const catInfo = facDetails[cat];
      if (!catInfo || !catInfo.facilities || catInfo.facilities.length === 0) return;

      container.appendChild(el("div", { style: { fontSize: "12px", fontWeight: "700", color: catColors[cat] || C.cyan, marginTop: "20px", marginBottom: "8px", borderTop: "1px solid " + C.border, paddingTop: "12px" } },
        `${cat}  (${catInfo.label})`));

      const ftbl = document.createElement("table");
      ftbl.style.cssText = "width:100%;border-collapse:collapse;font-family:monospace;";
      const fhd = document.createElement("thead");
      const fhr = document.createElement("tr");
      fhr.innerHTML = `<th style="${hdrS}text-align:left;">${isUS ? "PADD" : "Region"}</th><th style="${hdrS}text-align:left;">Refinery</th><th style="${hdrS}text-align:left;">Unit</th>`;
      dates.forEach(d => { fhr.innerHTML += `<th style="${hdrS}">${d}</th>`; });
      fhr.innerHTML += `<th style="${hdrS}background:#1a2332;">Wk 1</th><th style="${hdrS}background:#1a2332;">Δ</th><th style="${hdrS}background:#1a2332;">MTD</th><th style="${hdrS}background:#1a2332;">M/M</th>`;
      fhd.appendChild(fhr);
      ftbl.appendChild(fhd);

      const ftb = document.createElement("tbody");
      catInfo.facilities.forEach(f => {
        const fr = document.createElement("tr");
        let fHtml = `<td style="${regionS}">${isUS ? f.region.replace("PADD","P") : f.region}</td>`;
        fHtml += `<td style="${cellS}text-align:left;color:${C.text};font-weight:600;">${f.facility}</td>`;
        fHtml += `<td style="${cellS}text-align:left;color:${C.muted};">${f.unit}</td>`;
        f.daily.forEach(v => {
          const color = v > 0 ? C.text : C.muted + "20";
          fHtml += `<td style="${cellS}color:${color};">${v > 0 ? Math.round(v) : ""}</td>`;
        });
        fHtml += `<td style="${cellS}background:#1a2332;font-weight:600;">${f.wk1 > 0 ? Math.round(f.wk1) : ""}</td>`;
        const dColor = f.delta > 0 ? "#fca5a5" : f.delta < 0 ? "#86efac" : C.muted;
        fHtml += `<td style="${cellS}background:#1a2332;color:${dColor};">${f.delta !== 0 ? (f.delta > 0 ? "+" : "") + Math.round(f.delta) : ""}</td>`;
        fHtml += `<td style="${cellS}background:#1a2332;">${f.mtd > 0 ? Math.round(f.mtd) : ""}</td>`;
        const mColor = f.mom > 0 ? "#fca5a5" : f.mom < 0 ? "#86efac" : C.muted;
        fHtml += `<td style="${cellS}background:#1a2332;color:${mColor};">${f.mom !== 0 ? (f.mom > 0 ? "+" : "") + Math.round(f.mom) : ""}</td>`;
        fr.innerHTML = fHtml;
        ftb.appendChild(fr);
      });
      ftbl.appendChild(ftb);
      container.appendChild(ftbl);
    });

    const exclNote = isUS ? "Excl: Lyondell-Houston, Valero-Benicia, Phillips66-Carson/Wilmington, Shell-Sarnia" : "";
    container.appendChild(el("div", { style: { fontSize: "9px", color: C.muted, marginTop: "12px" } },
      `Latest: ${tblData.latest_date || "N/A"} | ${dates.length} days shown | Region: ${totalLabel}${exclNote ? " | " + exclNote : ""}`));
  }

  // --- Professional Plotly layout for Genscape ---
  const gsPlotLayout = {
    paper_bgcolor: "transparent", plot_bgcolor: "transparent",
    font: { color: C.text, family: "'Inter', 'Segoe UI', system-ui, sans-serif", size: 11 },
    margin: { l: 60, r: 30, t: 50, b: 50 },
    legend: { orientation: "h", yanchor: "bottom", y: 1.02, xanchor: "right", x: 1, font: { size: 10 } },
    xaxis: { gridcolor: "#1e293b", linecolor: "#334155", zerolinecolor: "#334155" },
    yaxis: { gridcolor: "#1e293b", linecolor: "#334155", zerolinecolor: "#334155" },
    hoverlabel: { bgcolor: "#1e293b", bordercolor: "#475569", font: { color: "#f1f5f9", size: 11 } },
  };
  const gsTitle = (text, sub) => ({ text: `<b>${text}</b>${sub ? "<br><span style='font-size:10px;color:#94a3b8'>" + sub + "</span>" : ""}`, font: { color: "#f8fafc", size: 14 }, x: 0, xanchor: "left", xref: "paper" });
  const gsCatColors = { CDU: "#ef4444", FCC: "#f59e0b", HCU: "#10b981", COK: "#8b5cf6", RFM: "#ec4899", VDU: "#06b6d4", HT: "#84cc16", ALK: "#a855f7", ISO: "#67e8f9", GAS: "#78716c", SUL: "#fbbf24", HGP: "#6366f1" };
  const gsPaddColors = { PADD1: "#3b82f6", PADD2: "#10b981", PADD3: "#ef4444", PADD4: "#8b5cf6", PADD5: "#f59e0b" };
  const gsYearColors = { 2020: "#6b7280", 2021: "#9ca3af", 2022: "#a78bfa", 2023: "#c084fc", 2024: "#22c55e", 2025: "#3b82f6", 2026: "#f59e0b" };

  function gsSection(title, subtitle) {
    const wrap = el("div", { style: { marginTop: "28px", marginBottom: "10px" } });
    wrap.appendChild(el("div", { style: { fontSize: "16px", fontWeight: "800", color: "#f8fafc", letterSpacing: "-0.02em" } }, title));
    if (subtitle) wrap.appendChild(el("div", { style: { fontSize: "11px", color: "#94a3b8", marginTop: "2px" } }, subtitle));
    wrap.appendChild(el("div", { style: { height: "2px", background: "linear-gradient(90deg, #f59e0b, transparent)", marginTop: "6px" } }));
    return wrap;
  }

  function gsCard(title, content, opts) {
    const c = el("div", { style: { background: "#0f172a", borderRadius: "10px", border: "1px solid #1e293b", padding: "16px", marginBottom: "14px", ...(opts?.style || {}) } });
    if (title) {
      c.appendChild(el("div", { style: { fontSize: "12px", fontWeight: "700", color: "#e2e8f0", marginBottom: "10px", textTransform: "uppercase", letterSpacing: "0.05em" } }, title));
    }
    if (typeof content === "string") { c.innerHTML += content; }
    else if (content) { c.appendChild(content); }
    return c;
  }

  function gsStatCard(label, value, color, sub) {
    const c = el("div", { style: { background: "#0f172a", borderRadius: "10px", border: "1px solid #1e293b", padding: "14px 16px", flex: "1", minWidth: "140px" } });
    c.appendChild(el("div", { style: { fontSize: "10px", color: "#94a3b8", fontWeight: "600", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: "4px" } }, label));
    c.appendChild(el("div", { style: { fontSize: "22px", fontWeight: "800", color: color || "#f8fafc", letterSpacing: "-0.02em" } }, String(value)));
    if (sub) c.appendChild(el("div", { style: { fontSize: "10px", color: "#64748b", marginTop: "2px" } }, sub));
    return c;
  }

  function renderGspeContent(box, data, facData, pipeData) {
    box.innerHTML = "";
    const lineColors = [C.blue, C.amber, C.green, C.red, C.cyan, C.purple, "#f472b6", "#a3e635", "#67e8f9", "#fb923c", "#c084fc", "#22d3ee"];
    let gIdx = 0;
    const gId = () => `gspe-c-${gIdx++}`;
    const deferred = [];
    const regLabel = data.selected_region || "All";
    const catLabel = data.selected_category || "All";

    // Header
    box.appendChild(el("div", { style: { fontSize: "18px", fontWeight: "800", color: "#f8fafc", letterSpacing: "-0.03em", marginBottom: "2px" } },
      `Genscape Refinery Intelligence — ${regLabel}${catLabel !== "All" ? " / " + catLabel : ""}`));
    box.appendChild(el("div", { style: { fontSize: "11px", color: "#64748b", marginBottom: "16px" } },
      `Wood Mackenzie | 163 Refineries, 1,121 Units | Latest: ${data.latest_month || "N/A"} | All values in KBD`));

    // Summary Stats Row
    const sumCat = data.summary_by_category || [];
    const sumReg = data.summary_by_region || [];
    const totalOff = sumCat.reduce((a, c) => a + (c.offline || 0), 0);
    const totalCap = sumCat.reduce((a, c) => a + (c.capacity || 0), 0);
    const pctOff = totalCap > 0 ? (totalOff / totalCap * 100).toFixed(1) : "0";
    const statsRow = el("div", { style: { display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "16px" } });
    statsRow.appendChild(gsStatCard("Total Offline", Math.round(totalOff).toLocaleString() + " KBD", "#ef4444"));
    statsRow.appendChild(gsStatCard("Total Capacity", Math.round(totalCap).toLocaleString() + " KBD", "#3b82f6"));
    statsRow.appendChild(gsStatCard("% Offline", pctOff + "%", "#f59e0b", totalOff > 0 ? Math.round(totalOff / (totalCap / sumReg.length || 1)).toLocaleString() + " avg per region" : ""));
    statsRow.appendChild(gsStatCard("Regions", sumReg.length, "#06b6d4"));
    statsRow.appendChild(gsStatCard("Categories", sumCat.length, "#10b981"));
    box.appendChild(statsRow);

    // ===================== SECTION 1: 2-WEEK OFFLINE TABLE =====================
    const tblRegion = gspeRegion === "All" || gspeRegion === "US Total" ? "US" : gspeRegion;
    const tblTitle = tblRegion === "US" ? "PADD Offline Capacity — 2-Week Daily View" : `${tblRegion} Offline Capacity — 2-Week Daily View`;
    const tblSubtitle = tblRegion === "US" ? "Excludes permanently shut refineries (Lyondell-Houston, Valero-Benicia, Phillips 66-Carson/Wilmington) and Shell-Sarnia (Canada)" : `Showing all offline units for ${tblRegion} — facility-level detail below`;
    box.appendChild(gsSection(tblTitle, tblSubtitle));
    {
      const tblBox = el("div", { id: "gspe-offline-tbl-container" });
      const tblLoadBtn = el("button", { style: { background: "linear-gradient(135deg, #dc2626, #991b1b)", color: "#fff", border: "none", borderRadius: "8px", padding: "10px 20px", fontSize: "11px", fontWeight: "700", cursor: "pointer", marginBottom: "10px", letterSpacing: "0.03em" }, onClick: async () => {
        tblLoadBtn.textContent = "Loading..."; tblLoadBtn.disabled = true;
        try {
          const curRegion = gspeRegion === "All" || gspeRegion === "US Total" ? "US" : gspeRegion;
          const tblData = await fetchGspeOfflineTable(14, curRegion);
          renderOfflineTable(tblBox, tblData);
        } catch(e) { tblBox.innerHTML = `<div style="color:${C.red}">Error: ${e.message}</div>`; }
        tblLoadBtn.textContent = "REFRESH TABLE"; tblLoadBtn.disabled = false;
      } }, "LOAD 2-WEEK TABLE");
      const tblCard = gsCard(null, null);
      tblCard.appendChild(el("div", { style: { fontSize: "10px", color: "#94a3b8", marginBottom: "10px" } }, "Wk = 7-day average | \u0394 = week-over-week change | MTD = month-to-date | M/M = month-over-month | Blank = fully online"));
      tblCard.appendChild(tblLoadBtn);
      tblCard.appendChild(tblBox);
      box.appendChild(tblCard);
      setTimeout(() => tblLoadBtn.click(), 100);
    }

    // ===================== SECTION 2: CHARTS =====================
    box.appendChild(gsSection("Offline Capacity Analytics", "Historical trends, seasonal patterns, and unit category breakdown"));

    // 2a. Total Offline Time Series
    {
      const cid = gId();
      const cDiv = el("div", { id: cid, style: { width: "100%", height: "400px" } });
      box.appendChild(gsCard(null, cDiv));
      deferred.push(() => {
        const ts = data.total_series || {};
        const cap = data.capacity_series || {};
        const traces = [
          { x: ts.dates || [], y: ts.values || [], type: "scatter", mode: "lines", name: "Offline Capacity (KBD)", line: { color: "#ef4444", width: 2.5 }, fill: "tozeroy", fillcolor: "rgba(239,68,68,0.1)" },
        ];
        if (cap.dates && cap.dates.length > 0) {
          traces.push({ x: cap.dates, y: cap.values, type: "scatter", mode: "lines", name: "Total Nameplate Capacity", line: { color: "#3b82f6", width: 1.5, dash: "dot" }, yaxis: "y2" });
        }
        Plotly.newPlot(cid, traces, { ...gsPlotLayout, title: gsTitle("US Refinery Offline Capacity", "Daily offline vs total nameplate capacity"), height: 400, yaxis: { ...gsPlotLayout.yaxis, title: { text: "Offline (KBD)", font: { size: 11, color: "#94a3b8" } } }, yaxis2: { overlaying: "y", side: "right", gridcolor: "transparent", title: { text: "Total Capacity (KBD)", font: { size: 11, color: "#94a3b8" } } } }, { responsive: true });
      });
    }

    // 2b. Seasonal Overlay
    {
      const cid = gId();
      const cDiv = el("div", { id: cid, style: { width: "100%", height: "420px" } });
      box.appendChild(gsCard(null, cDiv));
      deferred.push(() => {
        const seas = data.seasonal || {};
        const avg5y = data.avg_5y;
        const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
        const traces = [];
        const yrs = Object.keys(seas).map(Number).sort();
        const recentYrs = yrs.filter(y => y >= 2020);
        recentYrs.forEach(yr => {
          const d = seas[yr];
          traces.push({ x: d.months.map(m => months[m-1]), y: d.values, type: "scatter", mode: "lines+markers", name: String(yr), line: { color: gsYearColors[yr] || lineColors[yr % lineColors.length], width: yr === 2026 ? 3 : yr === 2025 ? 2.5 : 1.5, dash: yr === 2026 ? "dash" : "solid" }, marker: { size: yr >= 2025 ? 6 : 3 } });
        });
        if (avg5y) {
          traces.push({ x: avg5y.months.map(m => months[m-1]).concat(avg5y.months.map(m => months[m-1]).reverse()), y: avg5y.max.concat(avg5y.min.slice().reverse()), type: "scatter", fill: "toself", fillcolor: "rgba(120,113,108,0.12)", line: { color: "transparent" }, name: "2015-19 Range", showlegend: true, hoverinfo: "skip" });
          traces.push({ x: avg5y.months.map(m => months[m-1]), y: avg5y.avg, type: "scatter", mode: "lines", name: "2015-19 Average", line: { color: "#a8a29e", width: 2, dash: "dot" } });
        }
        Plotly.newPlot(cid, traces, { ...gsPlotLayout, title: gsTitle("Seasonal Turnaround Pattern", "Monthly offline capacity by year — spring turnaround season typically peaks Mar-Apr"), height: 420, yaxis: { ...gsPlotLayout.yaxis, title: { text: "Offline Capacity (KBD)", font: { size: 11, color: "#94a3b8" } } } }, { responsive: true });
      });
    }

    // 2c. Offline by Category (Stacked Area)
    {
      const cid = gId();
      const cDiv = el("div", { id: cid, style: { width: "100%", height: "400px" } });
      box.appendChild(gsCard(null, cDiv));
      deferred.push(() => {
        const byCat = data.by_category || {};
        const cats = Object.keys(byCat).sort((a,b) => {
          const aSum = (byCat[a].values || []).reduce((s,v)=>s+v,0);
          const bSum = (byCat[b].values || []).reduce((s,v)=>s+v,0);
          return bSum - aSum;
        });
        const traces = cats.slice(0, 10).map((cat, i) => ({
          x: byCat[cat].dates, y: byCat[cat].values, type: "scatter", mode: "lines", name: cat,
          stackgroup: "one", line: { color: gsCatColors[cat] || lineColors[i], width: 0.5 },
          fillcolor: (gsCatColors[cat] || lineColors[i]) + "40",
        }));
        Plotly.newPlot(cid, traces, { ...gsPlotLayout, title: gsTitle("Offline Capacity by Unit Type", "Stacked area — CDU dominates during heavy turnaround periods"), height: 400, yaxis: { ...gsPlotLayout.yaxis, title: { text: "KBD", font: { size: 11, color: "#94a3b8" } } } }, { responsive: true });
      });
    }

    // 2d. Offline by Region (Stacked Area)
    {
      const cid = gId();
      const cDiv = el("div", { id: cid, style: { width: "100%", height: "400px" } });
      box.appendChild(gsCard(null, cDiv));
      deferred.push(() => {
        const byReg = data.by_region || {};
        const regs = Object.keys(byReg).sort();
        const regColors = { PADD1: "#3b82f6", PADD2: "#10b981", PADD3: "#ef4444", PADD4: "#8b5cf6", PADD5: "#f59e0b", Canada: "#06b6d4", Europe: "#f472b6", "United Kingdom": "#a3e635" };
        const traces = regs.map((r, i) => ({
          x: byReg[r].dates, y: byReg[r].values, type: "scatter", mode: "lines", name: r,
          stackgroup: "one", line: { color: regColors[r] || lineColors[i], width: 0.5 },
          fillcolor: (regColors[r] || lineColors[i]) + "40",
        }));
        Plotly.newPlot(cid, traces, { ...gsPlotLayout, title: gsTitle("Offline Capacity by Region", "PADD breakdown — Gulf Coast (PADD 3) has highest refining concentration"), height: 400, yaxis: { ...gsPlotLayout.yaxis, title: { text: "KBD", font: { size: 11, color: "#94a3b8" } } } }, { responsive: true });
      });
    }

    // ===================== SECTION 3: SUMMARY TABLES =====================
    box.appendChild(gsSection("Summary Tables", "Latest month offline capacity breakdown by category, region, and facility"));

    // Category Table
    {
      const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px" } });
      const hd = el("thead");
      const hr = el("tr");
      ["Unit Type", "Offline (KBD)", "Total Capacity (KBD)", "% Offline", "Units Offline"].forEach(h =>
        hr.appendChild(el("th", { style: { padding: "8px 6px", textAlign: h === "Unit Type" ? "left" : "right", color: "#94a3b8", borderBottom: "2px solid #334155", fontSize: "10px", fontWeight: "700", textTransform: "uppercase", letterSpacing: "0.05em" } }, h)));
      hd.appendChild(hr); tbl.appendChild(hd);
      const tb = el("tbody");
      sumCat.forEach((row, i) => {
        const tr = el("tr", { style: { borderBottom: "1px solid #1e293b", background: i % 2 === 0 ? "transparent" : "#0f172a30" } });
        const catColor = gsCatColors[row.alternativeCategory] || "#94a3b8";
        tr.appendChild(el("td", { style: { padding: "7px 6px", fontWeight: "700", fontSize: "11px" } }, el("span", { style: { color: catColor, borderLeft: `3px solid ${catColor}`, paddingLeft: "8px" } }, row.alternativeCategory)));
        tr.appendChild(el("td", { style: { padding: "7px 6px", textAlign: "right", color: "#ef4444", fontWeight: "600" } }, fmt(Math.round(row.offline))));
        tr.appendChild(el("td", { style: { padding: "7px 6px", textAlign: "right", color: "#94a3b8" } }, fmt(Math.round(row.capacity))));
        tr.appendChild(el("td", { style: { padding: "7px 6px", textAlign: "right", color: "#f59e0b", fontWeight: "600" } }, (row.pct_offline || 0).toFixed(1) + "%"));
        tr.appendChild(el("td", { style: { padding: "7px 6px", textAlign: "right", color: "#64748b" } }, fmt(row.units)));
        tb.appendChild(tr);
      });
      tbl.appendChild(tb);
      box.appendChild(gsCard("OFFLINE BY UNIT TYPE", tbl));
    }

    // Region Table
    {
      const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px" } });
      const hd = el("thead");
      const hr = el("tr");
      ["Region", "Offline (KBD)", "Total Capacity (KBD)", "% Offline", "Units Offline"].forEach(h =>
        hr.appendChild(el("th", { style: { padding: "8px 6px", textAlign: h === "Region" ? "left" : "right", color: "#94a3b8", borderBottom: "2px solid #334155", fontSize: "10px", fontWeight: "700", textTransform: "uppercase", letterSpacing: "0.05em" } }, h)));
      hd.appendChild(hr); tbl.appendChild(hd);
      const tb = el("tbody");
      sumReg.forEach((row, i) => {
        const tr = el("tr", { style: { borderBottom: "1px solid #1e293b", background: i % 2 === 0 ? "transparent" : "#0f172a30" } });
        const regColor = gsPaddColors[row.region] || "#94a3b8";
        tr.appendChild(el("td", { style: { padding: "7px 6px", fontWeight: "700", fontSize: "11px" } }, el("span", { style: { color: regColor, borderLeft: `3px solid ${regColor}`, paddingLeft: "8px" } }, row.region)));
        tr.appendChild(el("td", { style: { padding: "7px 6px", textAlign: "right", color: "#ef4444", fontWeight: "600" } }, fmt(Math.round(row.offline))));
        tr.appendChild(el("td", { style: { padding: "7px 6px", textAlign: "right", color: "#94a3b8" } }, fmt(Math.round(row.capacity))));
        tr.appendChild(el("td", { style: { padding: "7px 6px", textAlign: "right", color: "#f59e0b", fontWeight: "600" } }, (row.pct_offline || 0).toFixed(1) + "%"));
        tr.appendChild(el("td", { style: { padding: "7px 6px", textAlign: "right", color: "#64748b" } }, fmt(row.units)));
        tb.appendChild(tr);
      });
      tbl.appendChild(tb);
      box.appendChild(gsCard("OFFLINE BY REGION", tbl));
    }

    // Facility Table
    if (facData && facData.facilities && facData.facilities.length > 0) {
      const facs = facData.facilities;
      const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px" } });
      const hd = el("thead");
      const hr = el("tr");
      ["Refinery", "Region", "Offline (KBD)", "Capacity (KBD)", "% Offline", "Units Down", "Total Units"].forEach(h =>
        hr.appendChild(el("th", { style: { padding: "8px 6px", textAlign: h === "Refinery" || h === "Region" ? "left" : "right", color: "#94a3b8", borderBottom: "2px solid #334155", fontSize: "10px", fontWeight: "700", textTransform: "uppercase", letterSpacing: "0.05em" } }, h)));
      hd.appendChild(hr); tbl.appendChild(hd);
      const tb = el("tbody");
      facs.forEach((row, i) => {
        const tr = el("tr", { style: { borderBottom: "1px solid #1e293b", background: i % 2 === 0 ? "transparent" : "#0f172a30" } });
        tr.appendChild(el("td", { style: { padding: "6px 6px", color: "#e2e8f0", fontWeight: "600", fontSize: "11px" } }, row.facilityName));
        tr.appendChild(el("td", { style: { padding: "6px 6px", color: gsPaddColors[row.region] || "#94a3b8", fontSize: "10px", fontWeight: "600" } }, row.region));
        tr.appendChild(el("td", { style: { padding: "6px 6px", textAlign: "right", color: "#ef4444", fontWeight: "600" } }, fmt(Math.round(row.offline))));
        tr.appendChild(el("td", { style: { padding: "6px 6px", textAlign: "right", color: "#94a3b8" } }, fmt(Math.round(row.capacity))));
        const pct = row.pct_offline || 0;
        const pctColor = pct >= 50 ? "#ef4444" : pct >= 20 ? "#f59e0b" : "#10b981";
        tr.appendChild(el("td", { style: { padding: "6px 6px", textAlign: "right", color: pctColor, fontWeight: "600" } }, pct.toFixed(1) + "%"));
        tr.appendChild(el("td", { style: { padding: "6px 6px", textAlign: "right", color: "#ef4444" } }, fmt(row.units_offline)));
        tr.appendChild(el("td", { style: { padding: "6px 6px", textAlign: "right", color: "#64748b" } }, fmt(row.total_units)));
        tb.appendChild(tr);
      });
      tbl.appendChild(tb);
      box.appendChild(gsCard("TOP REFINERIES — OFFLINE CAPACITY (LATEST MONTH)", tbl));
    }

    // ===================== SECTION 4: PIPELINE FLOWS =====================
    if (pipeData && pipeData.daily_flows) {
      box.appendChild(gsSection("Cushing & Patoka Pipeline Flows", "Satellite/sensor-measured daily crude oil flows — Mid-Continent hub | Latest: " + (pipeData.latest_date || "N/A")));

      // Pipeline Stats
      const pipeStats = el("div", { style: { display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "14px" } });
      pipeStats.appendChild(gsStatCard("Cushing Incoming", Math.round(pipeData.cushing_incoming || 0).toLocaleString() + " BPD", "#10b981"));
      pipeStats.appendChild(gsStatCard("Cushing Outgoing", Math.round(pipeData.cushing_outgoing || 0).toLocaleString() + " BPD", "#ef4444"));
      const netVal = pipeData.cushing_net || 0;
      pipeStats.appendChild(gsStatCard("Net Flow", (netVal > 0 ? "+" : "") + Math.round(netVal).toLocaleString() + " BPD", netVal >= 0 ? "#10b981" : "#ef4444", netVal >= 0 ? "Implied Build" : "Implied Draw"));
      box.appendChild(pipeStats);

      // Pipeline Flows Chart
      {
        const cid = gId();
        const cDiv = el("div", { id: cid, style: { width: "100%", height: "380px" } });
        box.appendChild(gsCard(null, cDiv));
        deferred.push(() => {
          const df = pipeData.daily_flows;
          Plotly.newPlot(cid, [
            { x: df.dates, y: df.incoming, type: "scatter", mode: "lines", name: "Cushing Incoming", line: { color: "#10b981", width: 2 } },
            { x: df.dates, y: df.outgoing, type: "scatter", mode: "lines", name: "Cushing Outgoing", line: { color: "#ef4444", width: 2 } },
            { x: df.dates, y: df.net, type: "bar", name: "Net Flow", marker: { color: df.net.map(v => v >= 0 ? "rgba(16,185,129,0.3)" : "rgba(239,68,68,0.3)") }, yaxis: "y2" },
          ], { ...gsPlotLayout, title: gsTitle("Cushing Hub — Daily Pipeline Flows", "Green bars = implied build, Red bars = implied draw"), height: 380, yaxis: { ...gsPlotLayout.yaxis, title: { text: "Flow (BPD)", font: { size: 11, color: "#94a3b8" } } }, yaxis2: { overlaying: "y", side: "right", gridcolor: "transparent", title: { text: "Net (BPD)", font: { size: 11, color: "#94a3b8" } } }, barmode: "overlay" }, { responsive: true });
        });
      }

      // Pipeline Utilization Table
      if (pipeData.top_pipelines && pipeData.top_pipelines.length > 0) {
        const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px" } });
        const hd = el("thead");
        const hr = el("tr");
        ["Pipeline", "Direction", "Flow (BPD)", "Capacity (BPD)", "Utilization", "Route"].forEach(h =>
          hr.appendChild(el("th", { style: { padding: "8px 6px", textAlign: h === "Pipeline" || h === "Direction" || h === "Route" ? "left" : "right", color: "#94a3b8", borderBottom: "2px solid #334155", fontSize: "10px", fontWeight: "700", textTransform: "uppercase", letterSpacing: "0.05em" } }, h)));
        hd.appendChild(hr); tbl.appendChild(hd);
        const tb = el("tbody");
        pipeData.top_pipelines.forEach((row, i) => {
          const util = row.pipelineCapacity > 0 ? (row.flowBpd / row.pipelineCapacity * 100) : 0;
          const utilStr = util > 0 ? util.toFixed(0) + "%" : "N/A";
          const utilColor = util > 100 ? "#ef4444" : util > 80 ? "#f59e0b" : util > 50 ? "#10b981" : "#64748b";
          const tr = el("tr", { style: { borderBottom: "1px solid #1e293b", background: i % 2 === 0 ? "transparent" : "#0f172a30" } });
          tr.appendChild(el("td", { style: { padding: "6px 6px", color: "#e2e8f0", fontWeight: "600", fontSize: "11px" } }, row.pipelineName));
          tr.appendChild(el("td", { style: { padding: "6px 6px", color: "#94a3b8", fontSize: "10px" } }, row.direction));
          tr.appendChild(el("td", { style: { padding: "6px 6px", textAlign: "right", color: "#f8fafc", fontWeight: "600" } }, Math.round(row.flowBpd).toLocaleString()));
          tr.appendChild(el("td", { style: { padding: "6px 6px", textAlign: "right", color: "#94a3b8" } }, row.pipelineCapacity ? Math.round(row.pipelineCapacity).toLocaleString() : "N/A"));
          // Utilization bar
          const utilCell = el("td", { style: { padding: "6px 6px", textAlign: "right" } });
          const barWrap = el("div", { style: { display: "flex", alignItems: "center", justifyContent: "flex-end", gap: "6px" } });
          const barBg = el("div", { style: { width: "50px", height: "6px", background: "#1e293b", borderRadius: "3px", overflow: "hidden" } });
          barBg.appendChild(el("div", { style: { width: Math.min(util, 120) / 120 * 100 + "%", height: "100%", background: utilColor, borderRadius: "3px" } }));
          barWrap.appendChild(barBg);
          barWrap.appendChild(el("span", { style: { color: utilColor, fontWeight: "700", fontSize: "11px", minWidth: "36px" } }, utilStr));
          utilCell.appendChild(barWrap);
          tr.appendChild(utilCell);
          tr.appendChild(el("td", { style: { padding: "6px 6px", color: "#64748b", fontSize: "10px" } }, `${row.startPumpStation || ""} \u2192 ${row.finishPumpStation || ""}`));
          tb.appendChild(tr);
        });
        tbl.appendChild(tb);
        box.appendChild(gsCard("PIPELINE UTILIZATION — LATEST DAY", tbl));
      }
    }

    loadPlotly(() => requestAnimationFrame(() => deferred.forEach(fn => fn())));
  }

  function renderGspeAnalytics(box, refData, cushData) {
    let gIdx = 100;
    const gId = () => `gspe-an-${gIdx++}`;
    const deferred = [];

    // ===================== SECTION: REFINERY ANALYTICS =====================
    box.appendChild(gsSection("Refinery Turnaround & Outage Analytics", "Real-time tracking of US refinery offline capacity — CDU focus | Data through " + (refData.latest_date || "N/A")));

    // WoW Change Summary
    const wow = refData.wow_changes || {};
    const wowRow = el("div", { style: { display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "14px" } });
    Object.keys(wow).forEach(cat => {
      const w = wow[cat];
      const chg = w.change;
      const color = chg > 0 ? "#ef4444" : chg < 0 ? "#10b981" : "#94a3b8";
      const arrow = chg > 0 ? "\u25B2" : chg < 0 ? "\u25BC" : "\u2014";
      wowRow.appendChild(gsStatCard(cat + " (This Wk)", Math.round(w.this_week).toLocaleString() + " KBD", color,
        `${arrow} ${Math.abs(chg)} vs prev (${Math.round(w.prev_week)})`));
    });
    box.appendChild(gsCard("WEEK-OVER-WEEK OFFLINE CAPACITY CHANGE", wowRow));

    // WoW Bar Chart
    {
      const cid = gId();
      const cDiv = el("div", { id: cid, style: { width: "100%", height: "340px" } });
      box.appendChild(gsCard(null, cDiv));
      deferred.push(() => {
        const cats = Object.keys(wow);
        const changes = cats.map(c => wow[c].change);
        const colors = changes.map(v => v > 0 ? "#ef4444" : v < 0 ? "#10b981" : "#64748b");
        Plotly.newPlot(cid, [{
          x: cats, y: changes, type: "bar", marker: { color: colors, line: { color: colors.map(c => c + "80"), width: 1 } },
          text: changes.map(v => (v > 0 ? "+" : "") + v + " KBD"), textposition: "outside", textfont: { size: 11, color: "#e2e8f0" },
        }], { ...gsPlotLayout, title: gsTitle("Week-over-Week Change in Offline Capacity", "Red = more offline (bearish for supply) | Green = returning online (bullish)"), height: 340, yaxis: { ...gsPlotLayout.yaxis, title: { text: "Change (KBD)", font: { size: 11, color: "#94a3b8" } } }, xaxis: { ...gsPlotLayout.xaxis, tickfont: { size: 12, color: "#e2e8f0" } } }, { responsive: true });
      });
    }

    // Outage Type Breakdown
    {
      const outages = refData.outage_breakdown || [];
      const cid = gId();
      const cDiv = el("div", { id: cid, style: { width: "100%", height: "300px" } });
      const outCard = gsCard(null, cDiv);
      box.appendChild(outCard);
      deferred.push(() => {
        const typeColors = { "Planned Maintenance": "#3b82f6", "Unknown": "#f59e0b", "Unplanned": "#ef4444", "Idled": "#64748b" };
        Plotly.newPlot(cid, [{
          labels: outages.map(o => o.type), values: outages.map(o => o.kbd),
          type: "pie", hole: 0.45, textinfo: "label+value+percent", textposition: "outside",
          textfont: { size: 10, color: "#e2e8f0" },
          marker: { colors: outages.map(o => typeColors[o.type] || "#94a3b8"), line: { color: "#0f172a", width: 2 } },
        }], { ...gsPlotLayout, title: gsTitle("Outage Type Breakdown — Latest Day", "Offline capacity by cause: planned maintenance, unplanned events, idled units"), height: 300, showlegend: false }, { responsive: true });
      });
    }

    // CDU Turnaround Tracker (90-day)
    {
      const tt = refData.turnaround_tracker || {};
      const cid = gId();
      const cDiv = el("div", { id: cid, style: { width: "100%", height: "380px" } });
      box.appendChild(gsCard(null, cDiv));
      deferred.push(() => {
        const last90idx = Math.max(0, tt.dates.length - 90);
        Plotly.newPlot(cid, [
          { x: tt.dates.slice(last90idx), y: tt.offline_kbd.slice(last90idx), type: "scatter", mode: "lines", name: "CDU Offline (KBD)", line: { color: "#ef4444", width: 2.5 }, fill: "tozeroy", fillcolor: "rgba(239,68,68,0.1)" },
          { x: tt.dates.slice(last90idx), y: tt.pct_offline.slice(last90idx), type: "scatter", mode: "lines", name: "% of US CDU Capacity", line: { color: "#f59e0b", width: 2, dash: "dot" }, yaxis: "y2" },
        ], { ...gsPlotLayout, title: gsTitle("CDU Turnaround Tracker — Last 90 Days", `US CDU nameplate capacity: ${Math.round(tt.total_cdu_capacity || 0).toLocaleString()} KBD`), height: 380, yaxis: { ...gsPlotLayout.yaxis, title: { text: "Offline (KBD)", font: { size: 11, color: "#94a3b8" } } }, yaxis2: { overlaying: "y", side: "right", gridcolor: "transparent", title: { text: "% Offline", font: { size: 11, color: "#94a3b8" } }, ticksuffix: "%" } }, { responsive: true });
      });
    }

    // PADD CDU Trends (90-day)
    {
      const pt = refData.padd_trends || {};
      const cid = gId();
      const cDiv = el("div", { id: cid, style: { width: "100%", height: "400px" } });
      box.appendChild(gsCard(null, cDiv));
      deferred.push(() => {
        const traces = Object.keys(pt).sort().map(p => ({
          x: pt[p].dates, y: pt[p].values, type: "scatter", mode: "lines",
          name: p.replace("PADD", "PADD "), line: { color: gsPaddColors[p] || "#94a3b8", width: 2 },
        }));
        Plotly.newPlot(cid, traces, { ...gsPlotLayout, title: gsTitle("CDU Offline by PADD — Last 90 Days", "Regional breakdown showing where turnaround activity is concentrated"), height: 400, yaxis: { ...gsPlotLayout.yaxis, title: { text: "Offline (KBD)", font: { size: 11, color: "#94a3b8" } } } }, { responsive: true });
      });
    }

    // Category 90-day Trends
    {
      const cts = refData.category_timeseries || {};
      const cid = gId();
      const cDiv = el("div", { id: cid, style: { width: "100%", height: "400px" } });
      box.appendChild(gsCard(null, cDiv));
      deferred.push(() => {
        const traces = Object.keys(cts).map(cat => ({
          x: cts[cat].dates, y: cts[cat].values, type: "scatter", mode: "lines",
          name: cat, line: { color: gsCatColors[cat] || "#94a3b8", width: 2 },
        }));
        Plotly.newPlot(cid, traces, { ...gsPlotLayout, title: gsTitle("All Unit Categories — 90-Day Offline Trend", "Compare CDU, FCC, HCU, COK, RFM, VDU offline capacity trends"), height: 400, yaxis: { ...gsPlotLayout.yaxis, title: { text: "Offline (KBD)", font: { size: 11, color: "#94a3b8" } } } }, { responsive: true });
      });
    }

    // Seasonal CDU Overlay (from monthly data)
    {
      const sc = refData.seasonal_cdu || {};
      if (Object.keys(sc).length > 0) {
        const cid = gId();
        const cDiv = el("div", { id: cid, style: { width: "100%", height: "420px" } });
        box.appendChild(gsCard(null, cDiv));
        deferred.push(() => {
          const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
          const traces = [];
          const avg5y = sc["avg_5y"];
          if (avg5y) {
            traces.push({ x: avg5y.months.map(m => months[m-1]).concat(avg5y.months.map(m => months[m-1]).reverse()), y: avg5y.max.concat(avg5y.min.slice().reverse()), type: "scatter", fill: "toself", fillcolor: "rgba(168,162,158,0.1)", line: { color: "transparent" }, name: "2016-20 Range", showlegend: true, hoverinfo: "skip" });
            traces.push({ x: avg5y.months.map(m => months[m-1]), y: avg5y.avg, type: "scatter", mode: "lines", name: "2016-20 Average", line: { color: "#a8a29e", width: 2, dash: "dot" } });
          }
          Object.keys(sc).filter(k => k !== "avg_5y").sort().forEach(yr => {
            const d = sc[yr];
            traces.push({ x: d.months.map(m => months[m-1]), y: d.values, type: "scatter", mode: "lines+markers",
              name: String(yr), line: { color: gsYearColors[yr] || "#94a3b8", width: yr >= 2025 ? 2.5 : 1.5, dash: yr >= 2026 ? "dash" : "solid" },
              marker: { size: yr >= 2025 ? 6 : 3 } });
          });
          Plotly.newPlot(cid, traces, { ...gsPlotLayout, title: gsTitle("CDU Offline — Seasonal Comparison (Monthly)", "Spring turnaround season: Feb-May | Fall: Sep-Nov | Current year vs historical range"), height: 420, yaxis: { ...gsPlotLayout.yaxis, title: { text: "CDU Offline (KBD)", font: { size: 11, color: "#94a3b8" } } } }, { responsive: true });
        });
      }
    }

    // Top Offline Facilities Table
    {
      const facs = refData.top_facilities || [];
      if (facs.length > 0) {
        const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px" } });
        const hd = el("thead");
        const hr = el("tr");
        ["#", "Refinery", "Region", "Offline (KBD)", "Units Down"].forEach(h =>
          hr.appendChild(el("th", { style: { padding: "8px 6px", textAlign: h === "#" || h === "Refinery" || h === "Region" ? "left" : "right", color: "#94a3b8", borderBottom: "2px solid #334155", fontSize: "10px", fontWeight: "700", textTransform: "uppercase" } }, h)));
        hd.appendChild(hr); tbl.appendChild(hd);
        const tb = el("tbody");
        facs.forEach((row, i) => {
          const tr = el("tr", { style: { borderBottom: "1px solid #1e293b", background: i % 2 === 0 ? "transparent" : "#0f172a30" } });
          tr.appendChild(el("td", { style: { padding: "6px 6px", color: "#64748b", fontWeight: "700", fontSize: "10px" } }, String(i + 1)));
          tr.appendChild(el("td", { style: { padding: "6px 6px", color: "#e2e8f0", fontWeight: "600" } }, row.facility));
          tr.appendChild(el("td", { style: { padding: "6px 6px", color: gsPaddColors[row.region] || "#94a3b8", fontWeight: "600", fontSize: "10px" } }, row.region));
          tr.appendChild(el("td", { style: { padding: "6px 6px", textAlign: "right", color: "#ef4444", fontWeight: "700" } }, Math.round(row.offline_kbd).toLocaleString()));
          tr.appendChild(el("td", { style: { padding: "6px 6px", textAlign: "right", color: "#64748b" } }, String(row.units)));
          tb.appendChild(tr);
        });
        tbl.appendChild(tb);
        box.appendChild(gsCard("TOP 20 OFFLINE REFINERIES — LATEST DAY", tbl));
      }
    }

    // ===================== SECTION: CUSHING ANALYTICS =====================
    if (cushData) {
      box.appendChild(gsSection("Cushing Hub — Implied Storage Analytics", "Pipeline flow data used to estimate weekly Cushing stock builds/draws before EIA report | Latest: " + (cushData.latest_date || "N/A")));

      // Summary stats
      const cs = cushData.cushing_summary || {};
      const cushStats = el("div", { style: { display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "14px" } });
      cushStats.appendChild(gsStatCard("Cushing In", Math.round(cs.incoming_bpd || 0).toLocaleString() + " BPD", "#10b981"));
      cushStats.appendChild(gsStatCard("Cushing Out", Math.round(cs.outgoing_bpd || 0).toLocaleString() + " BPD", "#ef4444"));
      const cushNet = cs.net_bpd || 0;
      cushStats.appendChild(gsStatCard("Cushing Net", (cushNet > 0 ? "+" : "") + Math.round(cushNet).toLocaleString() + " BPD", cushNet >= 0 ? "#10b981" : "#ef4444", cushNet >= 0 ? "Implied Build" : "Implied Draw"));
      cushStats.appendChild(gsStatCard("Patoka In", Math.round(cs.patoka_incoming || 0).toLocaleString() + " BPD", "#06b6d4"));
      cushStats.appendChild(gsStatCard("Patoka Out", Math.round(cs.patoka_outgoing || 0).toLocaleString() + " BPD", "#8b5cf6"));
      box.appendChild(cushStats);

      // Cushing Implied Stock Change
      {
        const df = cushData.daily_flows || {};
        if (df.cumulative && df.cumulative.length > 0) {
          const cid = gId();
          const cDiv = el("div", { id: cid, style: { width: "100%", height: "380px" } });
          box.appendChild(gsCard(null, cDiv));
          deferred.push(() => {
            Plotly.newPlot(cid, [
              { x: df.dates, y: df.cumulative.map(v => v / 1e6), type: "scatter", mode: "lines", name: "Cumulative Net Flow", line: { color: "#f59e0b", width: 2.5 }, fill: "tozeroy", fillcolor: "rgba(245,158,11,0.1)" },
            ], { ...gsPlotLayout, title: gsTitle("Cushing Implied Stock Change — Cumulative", "Running total of daily net pipeline flows (incoming minus outgoing) — approximates EIA Cushing stock changes"), height: 380, yaxis: { ...gsPlotLayout.yaxis, title: { text: "Cumulative Net (MMbbl)", font: { size: 11, color: "#94a3b8" } } } }, { responsive: true });
          });
        }
      }

      // Cushing Daily Net Flow Bar Chart
      {
        const df = cushData.daily_flows || {};
        if (df.net && df.net.length > 0) {
          const cid = gId();
          const cDiv = el("div", { id: cid, style: { width: "100%", height: "350px" } });
          box.appendChild(gsCard(null, cDiv));
          deferred.push(() => {
            Plotly.newPlot(cid, [{
              x: df.dates, y: df.net, type: "bar", name: "Net Flow",
              marker: { color: df.net.map(v => v >= 0 ? "rgba(16,185,129,0.6)" : "rgba(239,68,68,0.6)"), line: { color: df.net.map(v => v >= 0 ? "#10b981" : "#ef4444"), width: 0.5 } },
            }], { ...gsPlotLayout, title: gsTitle("Cushing Daily Net Flow", "Green = build (inflow > outflow) | Red = draw (outflow > inflow) — useful for predicting Wednesday EIA reports"), height: 350, yaxis: { ...gsPlotLayout.yaxis, title: { text: "Net Flow (BPD)", font: { size: 11, color: "#94a3b8" } } } }, { responsive: true });
          });
        }
      }

      // Patoka Flows
      {
        const pf = cushData.patoka_flows || {};
        if (pf.dates && pf.dates.length > 0) {
          const cid = gId();
          const cDiv = el("div", { id: cid, style: { width: "100%", height: "350px" } });
          box.appendChild(gsCard(null, cDiv));
          deferred.push(() => {
            Plotly.newPlot(cid, [
              { x: pf.dates, y: pf.incoming, type: "scatter", mode: "lines", name: "Patoka Incoming", line: { color: "#06b6d4", width: 2 } },
              { x: pf.dates, y: pf.outgoing, type: "scatter", mode: "lines", name: "Patoka Outgoing", line: { color: "#8b5cf6", width: 2 } },
              { x: pf.dates, y: pf.net, type: "bar", name: "Patoka Net", marker: { color: pf.net.map(v => v >= 0 ? "rgba(6,182,212,0.3)" : "rgba(139,92,246,0.3)") } },
            ], { ...gsPlotLayout, title: gsTitle("Patoka Hub — Daily Pipeline Flows", "Secondary Mid-Continent hub — receives Canadian crude via Dakota Access & Keystone"), height: 350, yaxis: { ...gsPlotLayout.yaxis, title: { text: "BPD", font: { size: 11, color: "#94a3b8" } } }, barmode: "overlay" }, { responsive: true });
          });
        }
      }

      // Weekly Implied Stock Change Table
      {
        const ws = cushData.weekly_implied_stock || [];
        if (ws.length > 0) {
          const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px" } });
          const hd = el("thead");
          const hr = el("tr");
          ["Week", "Avg Net Flow (BPD)", "Implied \u0394 Stock (MMbbl)", "Days"].forEach(h =>
            hr.appendChild(el("th", { style: { padding: "8px 6px", textAlign: h === "Week" ? "left" : "right", color: "#94a3b8", borderBottom: "2px solid #334155", fontSize: "10px", fontWeight: "700", textTransform: "uppercase" } }, h)));
          hd.appendChild(hr); tbl.appendChild(hd);
          const tb = el("tbody");
          ws.slice(-12).forEach((row, i) => {
            const tr = el("tr", { style: { borderBottom: "1px solid #1e293b", background: i % 2 === 0 ? "transparent" : "#0f172a30" } });
            tr.appendChild(el("td", { style: { padding: "6px 6px", color: "#e2e8f0", fontWeight: "600", fontSize: "10px" } }, `${row.week_start} to ${row.week_end}`));
            const netColor = row.avg_net_bpd >= 0 ? "#10b981" : "#ef4444";
            tr.appendChild(el("td", { style: { padding: "6px 6px", textAlign: "right", color: netColor, fontWeight: "700" } }, (row.avg_net_bpd >= 0 ? "+" : "") + Math.round(row.avg_net_bpd).toLocaleString()));
            const chgColor = row.implied_change_mmbbl >= 0 ? "#10b981" : "#ef4444";
            tr.appendChild(el("td", { style: { padding: "6px 6px", textAlign: "right", color: chgColor, fontWeight: "700" } }, (row.implied_change_mmbbl >= 0 ? "+" : "") + row.implied_change_mmbbl.toFixed(2)));
            tr.appendChild(el("td", { style: { padding: "6px 6px", textAlign: "right", color: "#64748b" } }, String(row.days)));
            tb.appendChild(tr);
          });
          tbl.appendChild(tb);
          box.appendChild(gsCard("WEEKLY IMPLIED CUSHING STOCK CHANGE", tbl));
        }
      }

      // Pipeline Utilization Table
      {
        const pipes = cushData.pipeline_utilization || [];
        if (pipes.length > 0) {
          const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px" } });
          const hd = el("thead");
          const hr = el("tr");
          ["Pipeline", "Direction", "Flow (BPD)", "Capacity (BPD)", "Utilization", "Route"].forEach(h =>
            hr.appendChild(el("th", { style: { padding: "8px 6px", textAlign: h === "Pipeline" || h === "Direction" || h === "Route" ? "left" : "right", color: "#94a3b8", borderBottom: "2px solid #334155", fontSize: "10px", fontWeight: "700", textTransform: "uppercase" } }, h)));
          hd.appendChild(hr); tbl.appendChild(hd);
          const tb = el("tbody");
          pipes.forEach((row, i) => {
            const util = row.utilization || 0;
            const utilColor = util > 100 ? "#ef4444" : util > 80 ? "#f59e0b" : util > 50 ? "#10b981" : "#64748b";
            const tr = el("tr", { style: { borderBottom: "1px solid #1e293b", background: i % 2 === 0 ? "transparent" : "#0f172a30" } });
            tr.appendChild(el("td", { style: { padding: "6px 6px", color: "#e2e8f0", fontWeight: "600", fontSize: "11px" } }, row.pipelineName));
            tr.appendChild(el("td", { style: { padding: "6px 6px", color: "#94a3b8", fontSize: "10px" } }, row.direction));
            tr.appendChild(el("td", { style: { padding: "6px 6px", textAlign: "right", color: "#f8fafc", fontWeight: "600" } }, Math.round(row.flowBpd).toLocaleString()));
            tr.appendChild(el("td", { style: { padding: "6px 6px", textAlign: "right", color: "#94a3b8" } }, row.pipelineCapacity ? Math.round(row.pipelineCapacity).toLocaleString() : "N/A"));
            const utilCell = el("td", { style: { padding: "6px 6px", textAlign: "right" } });
            const barWrap = el("div", { style: { display: "flex", alignItems: "center", justifyContent: "flex-end", gap: "6px" } });
            const barBg = el("div", { style: { width: "50px", height: "6px", background: "#1e293b", borderRadius: "3px", overflow: "hidden" } });
            barBg.appendChild(el("div", { style: { width: Math.min(util, 120) / 120 * 100 + "%", height: "100%", background: utilColor, borderRadius: "3px" } }));
            barWrap.appendChild(barBg);
            barWrap.appendChild(el("span", { style: { color: utilColor, fontWeight: "700", fontSize: "11px", minWidth: "36px" } }, util > 0 ? util.toFixed(0) + "%" : "N/A"));
            utilCell.appendChild(barWrap);
            tr.appendChild(utilCell);
            tr.appendChild(el("td", { style: { padding: "6px 6px", color: "#64748b", fontSize: "10px" } }, `${row.startPumpStation || ""} \u2192 ${row.finishPumpStation || ""}`));
            tb.appendChild(tr);
          });
          tbl.appendChild(tb);
          box.appendChild(gsCard("ALL PIPELINES — FLOW & UTILIZATION (LATEST DAY)", tbl));
        }
      }
    }

    loadPlotly(() => requestAnimationFrame(() => deferred.forEach(fn => fn())));
  }

  async function renderGenscape(box) {
    box.innerHTML = "";

    // Controls bar
    const controls = el("div", { style: { display: "flex", alignItems: "center", gap: "12px", marginBottom: "16px", flexWrap: "wrap", background: "#0f172a", borderRadius: "10px", border: "1px solid #1e293b", padding: "12px 16px" } });
    const ctrlLabel = (t) => el("span", { style: { fontSize: "11px", color: "#94a3b8", fontWeight: "600", textTransform: "uppercase", letterSpacing: "0.05em" } }, t);
    const ctrlSelect = (opts, current, onChange) => {
      const s = el("select", { style: { background: "#1e293b", color: "#f1f5f9", border: "1px solid #334155", borderRadius: "6px", padding: "8px 12px", fontSize: "12px", fontWeight: "500" } });
      opts.forEach(o => { const opt = el("option", { value: o }, o); if (o === current) opt.selected = true; s.appendChild(opt); });
      s.onchange = () => onChange(s.value);
      return s;
    };

    controls.appendChild(ctrlLabel("Region"));
    controls.appendChild(ctrlSelect(["All", "US Total", "PADD1", "PADD2", "PADD3", "PADD4", "PADD5", "Canada", "Europe", "United Kingdom"], gspeRegion, v => { gspeRegion = v; }));
    controls.appendChild(ctrlLabel("Unit Type"));
    controls.appendChild(ctrlSelect(["All", "CDU", "FCC", "VDU", "HCU", "COK", "HT", "RFM", "ALK", "ISO", "CBU", "VBU", "ARO", "ASP", "GAS", "HGP", "POW", "SUL"], gspeCategory, v => { gspeCategory = v; }));
    controls.appendChild(ctrlLabel("From"));
    controls.appendChild(ctrlSelect(Array.from({length: 12}, (_, i) => String(2015 + i)), String(gspeStartYear), v => { gspeStartYear = parseInt(v); }));
    controls.appendChild(ctrlLabel("To"));
    controls.appendChild(ctrlSelect(Array.from({length: 12}, (_, i) => String(2015 + i)), String(gspeEndYear), v => { gspeEndYear = parseInt(v); }));

    const contentBox = el("div");
    const analyticsBox = el("div");

    const loadBtn = el("button", { style: { background: "linear-gradient(135deg, #f59e0b, #d97706)", color: "#000", border: "none", borderRadius: "8px", padding: "10px 24px", fontSize: "12px", fontWeight: "800", cursor: "pointer", letterSpacing: "0.03em", textTransform: "uppercase" }, onClick: async () => {
      loadBtn.textContent = "LOADING..."; loadBtn.disabled = true;
      try {
        const [mainData, facData, refData] = await Promise.all([
          fetchGspeData(gspeRegion, gspeCategory, gspeStartYear, gspeEndYear),
          fetchGspeFacilities(gspeRegion, gspeCategory),
          fetchGspeRefAnalytics(),
        ]);
        let pipeData = null;
        try { pipeData = await fetchGspePipeline(); } catch(e) {}
        let cushData = null;
        try { cushData = await fetchGspeCushingAnalytics(); } catch(e) {}
        try { renderGspeContent(contentBox, mainData, facData, pipeData); } catch(e1) { contentBox.innerHTML = `<div style="color:#ef4444;padding:20px;font-size:12px;">Content error: ${e1.message}</div>`; }
        analyticsBox.innerHTML = "";
        try { renderGspeAnalytics(analyticsBox, refData, cushData); } catch(e2) { analyticsBox.innerHTML += `<div style="color:#ef4444;padding:20px;font-size:12px;">Analytics error: ${e2.message}</div>`; }
      } catch (e) { contentBox.innerHTML = `<div style="color:#ef4444;padding:20px;font-size:12px;">Error: ${e.message}</div>`; }
      loadBtn.textContent = "LOAD DATA"; loadBtn.disabled = false;
      // Update last pulled timestamp
      try { const lp = await fetchGspeLastPulled(); if (lp) lastPulledLabel.textContent = "Last pulled: " + new Date(lp).toLocaleString(); } catch(e) {}
    } }, "LOAD DATA");
    controls.appendChild(loadBtn);

    // Refresh button — pulls 3 days from max date, dedup keep=first
    const refreshBtn = el("button", { style: { background: "linear-gradient(135deg, #22c55e, #16a34a)", color: "#fff", border: "none", borderRadius: "8px", padding: "10px 18px", fontSize: "11px", fontWeight: "700", cursor: "pointer", letterSpacing: "0.03em", textTransform: "uppercase" }, onClick: async () => {
      refreshBtn.textContent = "REFRESHING..."; refreshBtn.disabled = true;
      try {
        const res = await refreshGspeData(3);
        lastPulledLabel.textContent = "Last pulled: " + new Date(res.last_pulled).toLocaleString() + ` (${res.new_records} new records, dedup: keep=first)`;
        // Reload the tab data automatically
        loadBtn.click();
      } catch(e) { alert("Refresh error: " + e.message); }
      refreshBtn.textContent = "↻ REFRESH (3d)"; refreshBtn.disabled = false;
    } }, "↻ REFRESH (3d)");
    controls.appendChild(refreshBtn);

    // Last Pulled timestamp label
    const lastPulledLabel = el("span", { style: { fontSize: "10px", color: "#64748b", marginLeft: "auto", textAlign: "right" } }, "Last pulled: loading...");
    controls.appendChild(lastPulledLabel);

    // Trader Briefing section
    const briefingBox = el("div", { style: { marginBottom: "20px" } });

    box.appendChild(controls);
    box.appendChild(briefingBox);
    box.appendChild(contentBox);
    box.appendChild(analyticsBox);

    // Fetch and render trader briefing
    async function loadGspeBriefing() {
      try {
        const res = await fetch("/api/genscape/briefing");
        if (!res.ok) return;
        const data = await res.json();
        briefingBox.innerHTML = "";
        const panel = el("div", { style: { background: "linear-gradient(135deg, #0f172a 0%, #1a1f3a 100%)", border: "1px solid #f59e0b33", borderRadius: "12px", padding: "20px 24px", marginBottom: "8px" } });
        const hdr = el("div", { style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "14px" } });
        hdr.appendChild(el("span", { style: { fontSize: "15px", fontWeight: "800", color: "#f59e0b", letterSpacing: "0.02em" } }, "📋 TRADER BRIEFING"));
        if (data.date) hdr.appendChild(el("span", { style: { fontSize: "11px", color: "#64748b", marginLeft: "auto" } }, "Data as of " + data.date));
        panel.appendChild(hdr);

        // Summary badges
        if (data.total_offline_kbd !== undefined) {
          const badges = el("div", { style: { display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "14px" } });
          const badge = (label, val, color) => {
            const b = el("div", { style: { background: color + "18", border: "1px solid " + color + "44", borderRadius: "8px", padding: "8px 14px", display: "flex", flexDirection: "column", alignItems: "center" } });
            b.appendChild(el("span", { style: { fontSize: "16px", fontWeight: "800", color: color } }, val));
            b.appendChild(el("span", { style: { fontSize: "9px", color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em", marginTop: "2px" } }, label));
            return b;
          };
          badges.appendChild(badge("Total Offline", data.total_offline_kbd.toLocaleString() + " kb/d", "#ef4444"));
          const wowColor = data.wow_change_kbd > 0 ? "#ef4444" : "#22c55e";
          const wowSign = data.wow_change_kbd > 0 ? "+" : "";
          badges.appendChild(badge("W/W Change", wowSign + data.wow_change_kbd.toLocaleString() + " kb/d", wowColor));
          panel.appendChild(badges);
        }

        // Bullet points
        const list = el("div", { style: { display: "flex", flexDirection: "column", gap: "6px" } });
        (data.bullets || []).forEach(b => {
          const isIndent = b.startsWith("  •");
          const item = el("div", { style: { fontSize: "12px", color: isIndent ? "#cbd5e1" : "#e2e8f0", paddingLeft: isIndent ? "16px" : "0", lineHeight: "1.5", fontWeight: isIndent ? "400" : "500" } });
          if (!isIndent) {
            item.innerHTML = "• " + b.replace(/▲/g, '<span style="color:#ef4444">▲</span>').replace(/▼/g, '<span style="color:#22c55e">▼</span>');
          } else {
            item.textContent = b;
          }
          list.appendChild(item);
        });
        panel.appendChild(list);

        // EU/UK bullets
        if (data.eu_bullets && data.eu_bullets.length > 0) {
          const euHdr = el("div", { style: { fontSize: "13px", fontWeight: "700", color: "#60a5fa", marginTop: "14px", marginBottom: "8px", borderTop: "1px solid #1e293b", paddingTop: "10px" } }, "🇪🇺 Europe / UK Update");
          panel.appendChild(euHdr);
          const euList = el("div", { style: { display: "flex", flexDirection: "column", gap: "5px" } });
          data.eu_bullets.forEach(b => {
            euList.appendChild(el("div", { style: { fontSize: "12px", color: "#e2e8f0", lineHeight: "1.5" } }, "• " + b));
          });
          panel.appendChild(euList);
        }

        briefingBox.appendChild(panel);
      } catch(e) { /* briefing is optional */ }
    }

    // Fetch and show last pulled timestamp, then auto-load
    fetchGspeLastPulled().then(lp => {
      if (lp) lastPulledLabel.textContent = "Last pulled: " + new Date(lp).toLocaleString();
      else lastPulledLabel.textContent = "Source: Genscape / Wood Mackenzie";
    });
    loadGspeBriefing();
    loadBtn.click();
  }

  // ========== OVERLAY DASHBOARD ==========
  // =====================================================================
  // IRR (Industrial Info Resources) Tab
  // =====================================================================
  async function renderIIR(box) {
    box.innerHTML = "";
    const C2 = C;
    const sectionTitle = (t) => el("div", { style: { fontSize: "16px", fontWeight: "700", color: C2.amber, margin: "24px 0 12px 0", borderBottom: "1px solid " + C2.border, paddingBottom: "8px" } }, t);
    const kbdFmt = (v) => v >= 1000 ? (v / 1000).toFixed(1) + " kbd" : v.toFixed(0) + " bpd";

    // Controls bar
    const controls = el("div", { style: { display: "flex", alignItems: "center", gap: "12px", marginBottom: "16px", flexWrap: "wrap", background: "#0f172a", borderRadius: "10px", border: "1px solid #1e293b", padding: "12px 16px" } });
    const ctrlLabel = (t) => el("span", { style: { fontSize: "11px", color: "#94a3b8", fontWeight: "600", textTransform: "uppercase", letterSpacing: "0.05em" } }, t);

    controls.appendChild(ctrlLabel("Country"));
    const countrySelect = el("select", { style: { background: "#1e293b", color: "#e2e8f0", border: "1px solid #334155", borderRadius: "6px", padding: "6px 10px", fontSize: "12px" } });
    ["U.S.A.", "Canada", "India", "China", "Japan", "Republic of Korea - South Korea", ""].forEach(c => {
      const opt = el("option", { value: c }, c || "All Countries");
      countrySelect.appendChild(opt);
    });
    controls.appendChild(countrySelect);

    const loadBtn = el("button", { style: { background: "linear-gradient(135deg, #f59e0b, #d97706)", color: "#000", border: "none", borderRadius: "8px", padding: "8px 20px", fontWeight: "700", fontSize: "12px", cursor: "pointer" } }, "LOAD DATA");
    controls.appendChild(loadBtn);

    const refreshBtn = el("button", { style: { background: "linear-gradient(135deg, #22c55e, #16a34a)", color: "#fff", border: "none", borderRadius: "8px", padding: "8px 20px", fontWeight: "700", fontSize: "12px", cursor: "pointer" } }, "↻ REFRESH");
    controls.appendChild(refreshBtn);

    const statusLabel = el("span", { style: { fontSize: "10px", color: "#64748b", marginLeft: "auto" } }, "");
    controls.appendChild(statusLabel);
    box.appendChild(controls);

    // IIR Trader Briefing
    const iirBriefingBox = el("div", { style: { marginBottom: "20px" } });
    box.appendChild(iirBriefingBox);

    const contentArea = el("div", {});
    box.appendChild(contentArea);

    async function loadIIRBriefing(country) {
      try {
        const res = await fetch(`/api/iir/briefing?country=${encodeURIComponent(country)}`);
        if (!res.ok) return;
        const data = await res.json();
        iirBriefingBox.innerHTML = "";
        const panel = el("div", { style: { background: "linear-gradient(135deg, #0f172a 0%, #1a1f3a 100%)", border: "1px solid #f59e0b33", borderRadius: "12px", padding: "20px 24px", marginBottom: "8px" } });
        const hdr = el("div", { style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "14px" } });
        hdr.appendChild(el("span", { style: { fontSize: "15px", fontWeight: "800", color: "#f59e0b", letterSpacing: "0.02em" } }, "📋 TRADER BRIEFING — IIR Turnarounds"));
        hdr.appendChild(el("span", { style: { fontSize: "11px", color: "#64748b", marginLeft: "auto" } }, data.country || ""));
        panel.appendChild(hdr);

        // Summary badges
        const badges = el("div", { style: { display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "14px" } });
        const badge = (label, val, color) => {
          const b = el("div", { style: { background: color + "18", border: "1px solid " + color + "44", borderRadius: "8px", padding: "8px 14px", display: "flex", flexDirection: "column", alignItems: "center" } });
          b.appendChild(el("span", { style: { fontSize: "16px", fontWeight: "800", color: color } }, val));
          b.appendChild(el("span", { style: { fontSize: "9px", color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em", marginTop: "2px" } }, label));
          return b;
        };
        badges.appendChild(badge("Ongoing Events", String(data.total_ongoing || 0), "#ef4444"));
        badges.appendChild(badge("Total Offline", (data.total_offline_capacity || 0).toLocaleString() + " b/d", "#f59e0b"));
        panel.appendChild(badges);

        // Bullet points
        const list = el("div", { style: { display: "flex", flexDirection: "column", gap: "5px" } });
        (data.bullets || []).forEach(b => {
          const isIndent = b.startsWith("  •");
          const isSub = b.startsWith("  •");
          const item = el("div", { style: { fontSize: "12px", color: isSub ? "#cbd5e1" : "#e2e8f0", paddingLeft: isSub ? "16px" : "0", lineHeight: "1.5", fontWeight: isSub ? "400" : "500" } });
          if (!isSub && !b.startsWith("Largest ongoing")) {
            item.innerHTML = "• " + b.replace(/NEW:/g, '<span style="color:#ef4444;font-weight:700">NEW:</span>').replace(/RETURNING:/g, '<span style="color:#22c55e;font-weight:700">RETURNING:</span>');
          } else if (b.startsWith("Largest ongoing")) {
            item.innerHTML = "<strong style='color:#f59e0b'>• " + b + "</strong>";
          } else {
            item.textContent = b;
          }
          list.appendChild(item);
        });
        panel.appendChild(list);
        iirBriefingBox.appendChild(panel);
      } catch(e) { /* briefing is optional */ }
    }

    async function loadData() {
      const country = countrySelect.value;
      contentArea.innerHTML = '<div style="text-align:center;padding:40px;color:#94a3b8;">Loading IIR data...</div>';
      statusLabel.textContent = "Fetching...";

      try {
        const [resp] = await Promise.all([
          fetch(`/api/iir/dashboard?country=${encodeURIComponent(country)}`),
          loadIIRBriefing(country),
        ]);
        if (!resp.ok) throw new Error(await resp.text());
        const data = await resp.json();
        statusLabel.textContent = `Loaded: ${data.ongoing.count} ongoing, ${data.future.count} future, ${data.past.count} recent past`;
        renderIIRContent(contentArea, data, country);
      } catch(e) {
        contentArea.innerHTML = '<div style="color:#ef4444;padding:20px;">Error: ' + e.message + '</div>';
        statusLabel.textContent = "Error";
      }
    }

    loadBtn.onclick = loadData;
    refreshBtn.onclick = loadData;

    function renderIIRContent(container, data, country) {
      container.innerHTML = "";
      const countryLabel = country || "Global";

      // Summary cards
      const cardRow = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "12px", marginBottom: "20px" } });

      const ongoingCap = data.ongoing.events.reduce((s, e) => s + (e.offlineCapacity?.capacityOffline || 0), 0);
      const futureCap = data.future.events.reduce((s, e) => s + (e.offlineCapacity?.capacityOffline || 0), 0);
      const pastCap = data.past.events.reduce((s, e) => s + (e.offlineCapacity?.capacityOffline || 0), 0);

      function makeCard(title, count, cap, color) {
        const c = el("div", { style: { background: "#0f172a", borderRadius: "10px", border: "1px solid #1e293b", padding: "16px", textAlign: "center" } });
        c.appendChild(el("div", { style: { fontSize: "11px", color: "#94a3b8", textTransform: "uppercase", fontWeight: "600", marginBottom: "8px" } }, title));
        c.appendChild(el("div", { style: { fontSize: "28px", fontWeight: "800", color: color } }, String(count)));
        c.appendChild(el("div", { style: { fontSize: "12px", color: "#64748b", marginTop: "4px" } }, kbdFmt(cap) + " offline"));
        return c;
      }

      cardRow.appendChild(makeCard("Ongoing Turnarounds", data.ongoing.count, ongoingCap, "#ef4444"));
      cardRow.appendChild(makeCard("Future Planned", data.future.count, futureCap, "#f59e0b"));
      cardRow.appendChild(makeCard("Completed (6mo)", data.past.count, pastCap, "#22c55e"));
      cardRow.appendChild(makeCard("Total Events", data.ongoing.count + data.future.count + data.past.count, ongoingCap + futureCap, "#60a5fa"));
      container.appendChild(cardRow);

      // ===== SEASONAL OFFLINE CAPACITY CHART =====
      container.appendChild(sectionTitle("📊 Seasonal Total Offline Capacity — Year-over-Year Comparison"));
      const seasonalDiv = el("div", { id: "iir-seasonal-chart", style: { width: "100%", height: "500px", marginBottom: "24px", background: "#0f172a", borderRadius: "10px", border: "1px solid #1e293b", display: "flex", alignItems: "center", justifyContent: "center", color: "#94a3b8", fontSize: "12px" } }, "Loading seasonal data...");
      container.appendChild(seasonalDiv);

      // Fetch seasonal data async
      (async () => {
        try {
          const sRes = await fetch(`/api/iir/seasonal?country=${encodeURIComponent(country)}`);
          if (!sRes.ok) throw new Error("Failed to load seasonal data");
          const sData = await sRes.json();
          const seasonal = sData.seasonal || {};
          const years = Object.keys(seasonal).map(Number).sort();
          if (years.length === 0) { seasonalDiv.textContent = "No seasonal data available"; return; }
          const weekLabels = Array.from({length: 52}, (_, i) => {
            const d = new Date(2026, 0, 1 + i * 7);
            return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
          });
          const yearColors = { 2023: "#64748b", 2024: "#a78bfa", 2025: "#60a5fa", 2026: "#f59e0b" };
          const traces = years.map(yr => {
            const s = seasonal[yr];
            const xVals = (s.weeks || []).map(w => weekLabels[w - 1] || `W${w}`);
            return {
              x: xVals,
              y: s.values || [],
              name: String(yr),
              type: "scatter",
              mode: "lines",
              line: { width: yr === years[years.length - 1] ? 3 : 1.5, color: yearColors[yr] || "#94a3b8", dash: yr === years[years.length - 1] ? "solid" : "dot" },
              hovertemplate: `%{x}<br>${yr}: %{y:,.0f} b/d<extra></extra>`,
            };
          });
          seasonalDiv.innerHTML = "";
          seasonalDiv.style.display = "block";
          Plotly.newPlot(seasonalDiv, traces, {
            title: { text: `Total Offline Capacity — ${country || "Global"} (Weekly)`, font: { color: "#f59e0b", size: 14 } },
            xaxis: { title: "", tickfont: { color: "#94a3b8", size: 10 }, gridcolor: "#1e293b", showgrid: false },
            yaxis: { title: "Offline Capacity (b/d)", tickfont: { color: "#94a3b8", size: 10 }, gridcolor: "#1e293b", tickformat: ",.0f" },
            paper_bgcolor: "#0f172a", plot_bgcolor: "#0f172a",
            legend: { orientation: "h", y: -0.15, font: { color: "#e2e8f0", size: 11 } },
            margin: { l: 70, r: 30, t: 50, b: 60 },
            hovermode: "x unified",
          }, { responsive: true });
        } catch(e) { seasonalDiv.textContent = "Could not load seasonal chart: " + e.message; }
      })();

      // ===== ONGOING TURNAROUNDS TABLE =====
      if (data.ongoing.events.length > 0) {
        container.appendChild(sectionTitle(`🔴 Ongoing Turnarounds — ${countryLabel} (${data.ongoing.count} events)`));

        // Aggregate by plant
        const plantMap = {};
        data.ongoing.events.forEach(e => {
          const pn = e.plantName || "Unknown";
          if (!plantMap[pn]) plantMap[pn] = { state: e.plantPhysicalAddress?.stateName || "", region: e.tradingRegionName || "", units: [], totalOffline: 0 };
          const cap = e.offlineCapacity?.capacityOffline || 0;
          plantMap[pn].units.push({
            name: e.unitName || "", type: e.unitTypeDesc || "", cap: cap,
            start: (e.associatedEntityStartDate || "").slice(0, 10),
            end: (e.associatedEntityEndDate || "").slice(0, 10),
            eventType: e.eventType || "", confirmation: e.eventConfirmationStatus || "",
            duration: e.eventDuration || 0, comments: e.eventComments || ""
          });
          plantMap[pn].totalOffline += cap;
        });
        const plantList = Object.entries(plantMap).sort((a, b) => b[1].totalOffline - a[1].totalOffline);

        const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px", marginBottom: "16px" } });
        const hdr = el("tr", {});
        ["Refinery", "State", "Unit", "Unit Type", "Capacity", "Offline", "Start", "End", "Days", "Type", "Status", "Notes"].forEach(h => {
          const th = el("th", { style: { padding: "8px 6px", background: "#1e293b", color: "#94a3b8", textAlign: "left", borderBottom: "2px solid #334155", fontWeight: "700", whiteSpace: "nowrap" } }, h);
          hdr.appendChild(th);
        });
        tbl.appendChild(hdr);

        plantList.forEach(([pn, info]) => {
          info.units.sort((a, b) => b.cap - a.cap);
          info.units.forEach((u, idx) => {
            const tr = el("tr", { style: { borderBottom: "1px solid #1e293b" } });
            const cell = (v, opts) => { const td = el("td", { style: { padding: "6px 6px", color: "#e2e8f0", ...opts } }, v); tr.appendChild(td); };
            cell(idx === 0 ? pn : "", { fontWeight: idx === 0 ? "700" : "400", color: idx === 0 ? "#f59e0b" : "transparent" });
            cell(idx === 0 ? info.state : "");
            cell(u.name, { color: "#e2e8f0" });
            cell(u.type, { color: "#94a3b8", fontSize: "10px" });
            cell(u.cap > 0 ? (u.cap / 1000).toFixed(1) + " kbd" : "-", { textAlign: "right", color: "#60a5fa" });
            cell(u.cap > 0 ? (u.cap / 1000).toFixed(1) + " kbd" : "-", { textAlign: "right", color: "#ef4444", fontWeight: "700" });
            cell(u.start);
            cell(u.end);
            cell(String(u.duration));
            cell(u.eventType, { color: u.eventType === "Unplanned" ? "#ef4444" : "#22c55e" });
            cell(u.confirmation, { color: u.confirmation === "Confirmed" ? "#22c55e" : "#f59e0b", fontSize: "10px" });
            cell(u.comments ? u.comments.slice(0, 60) + (u.comments.length > 60 ? "..." : "") : "", { color: "#64748b", fontSize: "10px", maxWidth: "200px" });
            tbl.appendChild(tr);
          });
        });
        container.appendChild(tbl);
      }

      // ===== OFFLINE BY UNIT TYPE (ONGOING) =====
      if (Object.keys(data.byUnitType).length > 0) {
        container.appendChild(sectionTitle(`⚙️ Ongoing Offline by Unit Type — ${countryLabel}`));
        const chartDiv1 = el("div", { id: "iir-unittype-chart", style: { width: "100%", height: "450px", marginBottom: "20px" } });
        container.appendChild(chartDiv1);

        const utEntries = Object.entries(data.byUnitType).filter(([k, v]) => v.ongoing > 0).sort((a, b) => b[1].ongoing - a[1].ongoing);
        if (utEntries.length > 0) {
          loadPlotly(() => {
            Plotly.newPlot("iir-unittype-chart", [{
              x: utEntries.map(([k]) => k),
              y: utEntries.map(([, v]) => v.ongoing / 1000),
              type: "bar",
              marker: { color: utEntries.map((_, i) => ["#ef4444", "#f59e0b", "#22c55e", "#60a5fa", "#a78bfa", "#ec4899", "#14b8a6", "#f97316"][i % 8]) },
              text: utEntries.map(([, v]) => (v.ongoing / 1000).toFixed(1) + " kbd"),
              textposition: "outside",
              hovertemplate: "%{x}<br>%{y:.1f} kbd offline<extra></extra>"
            }], {
              title: { text: "Current Offline Capacity by Unit Type (kbd)", font: { color: "#f59e0b", size: 14 } },
              paper_bgcolor: "#0f172a", plot_bgcolor: "#0f172a",
              xaxis: { color: "#94a3b8", tickangle: -35, tickfont: { size: 10 } },
              yaxis: { color: "#94a3b8", title: { text: "Offline Capacity (kbd)", font: { size: 11 } }, gridcolor: "#1e293b" },
              margin: { t: 50, b: 120, l: 60, r: 20 }
            }, { responsive: true });
          });
        }
      }

      // ===== OFFLINE BY STATE (ONGOING) =====
      if (Object.keys(data.byState).length > 0) {
        container.appendChild(sectionTitle(`📍 Ongoing Offline by State — ${countryLabel}`));
        const chartDiv2 = el("div", { id: "iir-state-chart", style: { width: "100%", height: "450px", marginBottom: "20px" } });
        container.appendChild(chartDiv2);

        const stEntries = Object.entries(data.byState).filter(([k, v]) => v.ongoing > 0 && k).sort((a, b) => b[1].ongoing - a[1].ongoing);
        if (stEntries.length > 0) {
          loadPlotly(() => {
            Plotly.newPlot("iir-state-chart", [{
              x: stEntries.map(([k]) => k),
              y: stEntries.map(([, v]) => v.ongoing / 1000),
              type: "bar",
              marker: { color: "#60a5fa" },
              text: stEntries.map(([, v]) => (v.ongoing / 1000).toFixed(1) + " kbd"),
              textposition: "outside",
              hovertemplate: "%{x}<br>%{y:.1f} kbd offline<extra></extra>"
            }], {
              title: { text: "Current Offline Capacity by State/Province (kbd)", font: { color: "#f59e0b", size: 14 } },
              paper_bgcolor: "#0f172a", plot_bgcolor: "#0f172a",
              xaxis: { color: "#94a3b8", tickangle: -35, tickfont: { size: 10 } },
              yaxis: { color: "#94a3b8", title: { text: "Offline Capacity (kbd)", font: { size: 11 } }, gridcolor: "#1e293b" },
              margin: { t: 50, b: 100, l: 60, r: 20 }
            }, { responsive: true });
          });
        }
      }

      // ===== FUTURE TURNAROUNDS =====
      if (data.future.events.length > 0) {
        container.appendChild(sectionTitle(`📅 Upcoming Planned Turnarounds — ${countryLabel} (${data.future.count} events)`));

        // Group by month
        const byMonth = {};
        data.future.events.forEach(e => {
          const sd = (e.associatedEntityStartDate || "").slice(0, 7);
          if (!sd) return;
          if (!byMonth[sd]) byMonth[sd] = { events: [], totalCap: 0, plants: new Set() };
          const cap = e.offlineCapacity?.capacityOffline || 0;
          byMonth[sd].events.push(e);
          byMonth[sd].totalCap += cap;
          byMonth[sd].plants.add(e.plantName || "");
        });
        const sortedMonths = Object.entries(byMonth).sort((a, b) => a[0].localeCompare(b[0]));

        // Monthly bar chart
        const chartDiv3 = el("div", { id: "iir-future-chart", style: { width: "100%", height: "450px", marginBottom: "20px" } });
        container.appendChild(chartDiv3);

        if (sortedMonths.length > 0) {
          loadPlotly(() => {
            Plotly.newPlot("iir-future-chart", [{
              x: sortedMonths.map(([m]) => m),
              y: sortedMonths.map(([, d]) => d.totalCap / 1000),
              type: "bar",
              marker: { color: sortedMonths.map(([m]) => m.slice(0, 7) <= new Date().toISOString().slice(0, 7) ? "#ef4444" : "#f59e0b") },
              text: sortedMonths.map(([, d]) => (d.totalCap / 1000).toFixed(0) + " kbd"),
              textposition: "outside",
              hovertemplate: "%{x}<br>%{y:.0f} kbd planned offline<br>%{customdata} events<extra></extra>",
              customdata: sortedMonths.map(([, d]) => d.events.length)
            }], {
              title: { text: "Planned Turnaround Offline Capacity by Month (kbd)", font: { color: "#f59e0b", size: 14 } },
              paper_bgcolor: "#0f172a", plot_bgcolor: "#0f172a",
              xaxis: { color: "#94a3b8", tickangle: -45, tickfont: { size: 10 } },
              yaxis: { color: "#94a3b8", title: { text: "Planned Offline (kbd)", font: { size: 11 } }, gridcolor: "#1e293b" },
              margin: { t: 50, b: 80, l: 60, r: 20 }
            }, { responsive: true });
          });
        }

        // Future turnarounds table (top 50 by capacity)
        const futureEvents = [...data.future.events].sort((a, b) => (b.offlineCapacity?.capacityOffline || 0) - (a.offlineCapacity?.capacityOffline || 0)).slice(0, 50);
        const ftbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px", marginBottom: "16px" } });
        const fhdr = el("tr", {});
        ["Refinery", "State", "Unit", "Unit Type", "Offline (kbd)", "Start", "End", "Days", "Type", "Status"].forEach(h => {
          const th = el("th", { style: { padding: "8px 6px", background: "#1e293b", color: "#94a3b8", textAlign: "left", borderBottom: "2px solid #334155", fontWeight: "700", whiteSpace: "nowrap" } }, h);
          fhdr.appendChild(th);
        });
        ftbl.appendChild(fhdr);

        futureEvents.forEach(e => {
          const cap = e.offlineCapacity?.capacityOffline || 0;
          const tr = el("tr", { style: { borderBottom: "1px solid #1e293b" } });
          const cell = (v, opts) => { const td = el("td", { style: { padding: "6px 6px", color: "#e2e8f0", ...opts } }, v); tr.appendChild(td); };
          cell(e.plantName || "", { fontWeight: "700", color: "#f59e0b" });
          cell(e.plantPhysicalAddress?.stateName || "");
          cell(e.unitName || "");
          cell(e.unitTypeDesc || "", { color: "#94a3b8", fontSize: "10px" });
          cell(cap > 0 ? (cap / 1000).toFixed(1) : "-", { textAlign: "right", color: "#ef4444", fontWeight: "700" });
          cell((e.associatedEntityStartDate || "").slice(0, 10));
          cell((e.associatedEntityEndDate || "").slice(0, 10));
          cell(String(e.eventDuration || 0));
          cell(e.eventType || "", { color: e.eventType === "Unplanned" ? "#ef4444" : "#22c55e" });
          cell(e.eventConfirmationStatus || "", { color: e.eventConfirmationStatus === "Confirmed" ? "#22c55e" : "#f59e0b", fontSize: "10px" });
          ftbl.appendChild(tr);
        });
        container.appendChild(ftbl);
      }

      // ===== RECENT PAST =====
      if (data.past.events.length > 0) {
        container.appendChild(sectionTitle(`✅ Recently Completed Turnarounds — ${countryLabel} (last 6 months, ${data.past.count} events)`));

        // Top 30 by capacity
        const pastEvents = [...data.past.events].sort((a, b) => (b.offlineCapacity?.capacityOffline || 0) - (a.offlineCapacity?.capacityOffline || 0)).slice(0, 30);
        const ptbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px", marginBottom: "16px" } });
        const phdr = el("tr", {});
        ["Refinery", "State", "Unit", "Unit Type", "Offline (kbd)", "Start", "End", "Days", "Type"].forEach(h => {
          const th = el("th", { style: { padding: "8px 6px", background: "#1e293b", color: "#94a3b8", textAlign: "left", borderBottom: "2px solid #334155", fontWeight: "700", whiteSpace: "nowrap" } }, h);
          phdr.appendChild(th);
        });
        ptbl.appendChild(phdr);

        pastEvents.forEach(e => {
          const cap = e.offlineCapacity?.capacityOffline || 0;
          const tr = el("tr", { style: { borderBottom: "1px solid #1e293b" } });
          const cell = (v, opts) => { const td = el("td", { style: { padding: "6px 6px", color: "#e2e8f0", ...opts } }, v); tr.appendChild(td); };
          cell(e.plantName || "", { fontWeight: "700", color: "#22c55e" });
          cell(e.plantPhysicalAddress?.stateName || "");
          cell(e.unitName || "");
          cell(e.unitTypeDesc || "", { color: "#94a3b8", fontSize: "10px" });
          cell(cap > 0 ? (cap / 1000).toFixed(1) : "-", { textAlign: "right", color: "#60a5fa", fontWeight: "700" });
          cell((e.associatedEntityStartDate || "").slice(0, 10));
          cell((e.associatedEntityEndDate || "").slice(0, 10));
          cell(String(e.eventDuration || 0));
          cell(e.eventType || "", { color: e.eventType === "Unplanned" ? "#ef4444" : "#22c55e" });
          ptbl.appendChild(tr);
        });
        container.appendChild(ptbl);
      }

      // ===== TURNAROUND TIMELINE (GANTT) =====
      container.appendChild(sectionTitle(`📊 Turnaround Timeline — ${countryLabel}`));
      const chartDiv4 = el("div", { id: "iir-gantt-chart", style: { width: "100%", height: "600px", marginBottom: "20px" } });
      container.appendChild(chartDiv4);

      // Build Gantt-like view using ongoing + future events with capacity > 0
      const ganttEvents = [...data.ongoing.events, ...data.future.events]
        .filter(e => (e.offlineCapacity?.capacityOffline || 0) > 10000)
        .sort((a, b) => (a.associatedEntityStartDate || "").localeCompare(b.associatedEntityStartDate || ""));

      if (ganttEvents.length > 0) {
        const ganttData = [];
        const colors = { "Planned": "#f59e0b", "Unplanned": "#ef4444", "Maintenance": "#60a5fa" };
        const statuses = [...new Set(ganttEvents.map(e => e.eventType || "Planned"))];

        statuses.forEach(status => {
          const evts = ganttEvents.filter(e => (e.eventType || "Planned") === status);
          ganttData.push({
            x: evts.map(e => {
              const s = (e.associatedEntityStartDate || "").slice(0, 10);
              const en = (e.associatedEntityEndDate || "").slice(0, 10);
              if (!s || !en) return 0;
              return (new Date(en) - new Date(s)) / 86400000;
            }),
            y: evts.map(e => (e.plantName || "") + " — " + (e.unitName || "").slice(0, 20)),
            base: evts.map(e => (e.associatedEntityStartDate || "").slice(0, 10)),
            type: "bar",
            orientation: "h",
            name: status,
            marker: { color: colors[status] || "#94a3b8" },
            text: evts.map(e => {
              const cap = e.offlineCapacity?.capacityOffline || 0;
              return (cap / 1000).toFixed(0) + " kbd, " + (e.eventDuration || 0) + "d";
            }),
            hovertemplate: "%{y}<br>Start: %{base}<br>Duration: %{x} days<br>%{text}<extra></extra>"
          });
        });

        loadPlotly(() => {
          Plotly.newPlot("iir-gantt-chart", ganttData, {
            title: { text: "Turnaround Schedule (>10 kbd units)", font: { color: "#f59e0b", size: 14 } },
            barmode: "stack",
            paper_bgcolor: "#0f172a", plot_bgcolor: "#0f172a",
            xaxis: { color: "#94a3b8", type: "date", gridcolor: "#1e293b", title: { text: "Date", font: { size: 11 } } },
            yaxis: { color: "#94a3b8", autorange: "reversed", tickfont: { size: 9 } },
            margin: { t: 50, b: 60, l: 280, r: 20 },
            legend: { font: { color: "#94a3b8" } },
            showlegend: true,
          }, { responsive: true });
        });
      }

      // ===== FUTURE OFFLINE BY UNIT TYPE =====
      if (Object.keys(data.byUnitType).length > 0) {
        container.appendChild(sectionTitle(`🔧 Total Planned Offline by Unit Type (Future) — ${countryLabel}`));
        const chartDiv5 = el("div", { id: "iir-future-unittype-chart", style: { width: "100%", height: "450px", marginBottom: "20px" } });
        container.appendChild(chartDiv5);

        const futEntries = Object.entries(data.byUnitType).filter(([k, v]) => v.future > 0).sort((a, b) => b[1].future - a[1].future);
        if (futEntries.length > 0) {
          loadPlotly(() => {
            Plotly.newPlot("iir-future-unittype-chart", [{
              x: futEntries.map(([k]) => k),
              y: futEntries.map(([, v]) => v.future / 1000),
              type: "bar",
              marker: { color: "#a78bfa" },
              text: futEntries.map(([, v]) => (v.future / 1000).toFixed(0) + " kbd"),
              textposition: "outside",
              hovertemplate: "%{x}<br>%{y:.0f} kbd planned<extra></extra>"
            }], {
              title: { text: "Planned Future Offline Capacity by Unit Type (kbd)", font: { color: "#f59e0b", size: 14 } },
              paper_bgcolor: "#0f172a", plot_bgcolor: "#0f172a",
              xaxis: { color: "#94a3b8", tickangle: -35, tickfont: { size: 10 } },
              yaxis: { color: "#94a3b8", title: { text: "Planned Offline (kbd)", font: { size: 11 } }, gridcolor: "#1e293b" },
              margin: { t: 50, b: 120, l: 60, r: 20 }
            }, { responsive: true });
          });
        }
      }

      // ===== REFINERY EXPLORER =====
      container.appendChild(sectionTitle(`🏭 Refinery Explorer — ${countryLabel}`));
      const refExplorer = el("div", { style: { marginBottom: "24px" } });
      container.appendChild(refExplorer);

      const refLoadBtn = el("button", { style: { background: "linear-gradient(135deg, #60a5fa, #3b82f6)", color: "#fff", border: "none", borderRadius: "8px", padding: "10px 24px", fontWeight: "700", fontSize: "12px", cursor: "pointer", marginBottom: "16px" } }, "LOAD REFINERY LIST");
      refExplorer.appendChild(refLoadBtn);

      const refSearch = el("input", { type: "text", placeholder: "Search refineries...", style: { background: "#1e293b", color: "#e2e8f0", border: "1px solid #334155", borderRadius: "6px", padding: "8px 12px", fontSize: "12px", width: "250px", marginLeft: "12px", display: "none" } });
      refExplorer.appendChild(refSearch);

      const refListArea = el("div", {});
      refExplorer.appendChild(refListArea);

      const refDetailArea = el("div", { style: { marginTop: "16px" } });
      container.appendChild(refDetailArea);

      refLoadBtn.onclick = async () => {
        refLoadBtn.textContent = "Loading...";
        refLoadBtn.disabled = true;
        try {
          const resp = await fetch(`/api/iir/refineries?country=${encodeURIComponent(country)}`);
          if (!resp.ok) throw new Error(await resp.text());
          const rData = await resp.json();
          refLoadBtn.style.display = "none";
          refSearch.style.display = "inline-block";
          _renderRefineryList(refListArea, refDetailArea, rData, country);
        } catch(e) {
          refListArea.innerHTML = '<div style="color:#ef4444;padding:12px;">Error: ' + e.message + '</div>';
        }
        refLoadBtn.textContent = "LOAD REFINERY LIST";
        refLoadBtn.disabled = false;
      };

      refSearch.oninput = () => {
        const q = refSearch.value.toLowerCase();
        const rows = refListArea.querySelectorAll("tr[data-refinery]");
        rows.forEach(row => {
          const name = (row.getAttribute("data-refinery") || "").toLowerCase();
          const state = (row.getAttribute("data-state") || "").toLowerCase();
          row.style.display = (name.includes(q) || state.includes(q)) ? "" : "none";
        });
      };
    }

    function _renderRefineryList(listArea, detailArea, rData, country) {
      listArea.innerHTML = "";
      const refs = rData.refineries || [];

      const summary = el("div", { style: { fontSize: "12px", color: "#94a3b8", marginBottom: "12px" } }, `${refs.length} refineries found in ${rData.country || country}. Click a refinery to view its full history.`);
      listArea.appendChild(summary);

      const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px" } });
      const hdr = el("tr", {});
      ["", "Refinery", "State", "Status", "Currently Offline", "Ongoing", "Future", "Past (2yr)", "Total", "Unit Types"].forEach(h => {
        hdr.appendChild(el("th", { style: { padding: "8px 6px", background: "#1e293b", color: "#94a3b8", textAlign: h === "Currently Offline" ? "right" : "left", borderBottom: "2px solid #334155", fontWeight: "700", whiteSpace: "nowrap", position: "sticky", top: "0", zIndex: "1" } }, h));
      });
      tbl.appendChild(hdr);

      refs.forEach(r => {
        const tr = el("tr", { "data-refinery": r.plantName, "data-state": r.state, style: { borderBottom: "1px solid #1e293b", cursor: "pointer", transition: "background 0.15s" } });
        tr.onmouseenter = () => { tr.style.background = "#1e293b"; };
        tr.onmouseleave = () => { tr.style.background = ""; };

        const isOffline = r.ongoingEvents > 0;
        const statusDot = el("td", { style: { padding: "6px 4px", textAlign: "center" } });
        statusDot.innerHTML = isOffline ? '<span style="color:#ef4444;font-size:14px;">●</span>' : '<span style="color:#22c55e;font-size:14px;">●</span>';
        tr.appendChild(statusDot);

        const cell = (v, opts) => { tr.appendChild(el("td", { style: { padding: "6px 6px", color: "#e2e8f0", ...opts } }, String(v))); };
        cell(r.plantName, { fontWeight: "700", color: "#f59e0b" });
        cell(r.state);
        cell(isOffline ? "OFFLINE" : "ONLINE", { color: isOffline ? "#ef4444" : "#22c55e", fontWeight: "700", fontSize: "10px" });
        cell(isOffline ? (r.ongoingOffline / 1000).toFixed(1) + " kbd" : "-", { textAlign: "right", color: isOffline ? "#ef4444" : "#64748b", fontWeight: isOffline ? "700" : "400" });
        cell(r.ongoingEvents, { textAlign: "center", color: r.ongoingEvents > 0 ? "#ef4444" : "#64748b" });
        cell(r.futureEvents, { textAlign: "center", color: r.futureEvents > 0 ? "#f59e0b" : "#64748b" });
        cell(r.pastEvents, { textAlign: "center", color: r.pastEvents > 0 ? "#22c55e" : "#64748b" });
        cell(r.totalEvents, { textAlign: "center", fontWeight: "600" });
        cell((r.unitTypes || []).join(", "), { color: "#94a3b8", fontSize: "10px", maxWidth: "200px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });

        tr.onclick = () => {
          _loadRefineryDetail(detailArea, r.plantName, country);
          detailArea.scrollIntoView({ behavior: "smooth", block: "start" });
        };
        tbl.appendChild(tr);
      });

      const wrapper = el("div", { style: { maxHeight: "500px", overflowY: "auto", border: "1px solid #1e293b", borderRadius: "8px" } });
      wrapper.appendChild(tbl);
      listArea.appendChild(wrapper);
    }

    async function _loadRefineryDetail(detailArea, plantName, country) {
      detailArea.innerHTML = '<div style="text-align:center;padding:30px;color:#94a3b8;">Loading ' + plantName + ' history...</div>';
      try {
        const resp = await fetch(`/api/iir/refinery_detail?plant_name=${encodeURIComponent(plantName)}&country=${encodeURIComponent(country)}`);
        if (!resp.ok) throw new Error(await resp.text());
        const d = await resp.json();
        _renderRefineryDetail(detailArea, d);
      } catch(e) {
        detailArea.innerHTML = '<div style="color:#ef4444;padding:20px;">Error loading refinery: ' + e.message + '</div>';
      }
    }

    function _renderRefineryDetail(detailArea, d) {
      detailArea.innerHTML = "";
      const C2 = C;

      // Header
      const hdr = el("div", { style: { display: "flex", alignItems: "center", gap: "16px", marginBottom: "16px", flexWrap: "wrap" } });
      hdr.appendChild(el("div", { style: { fontSize: "20px", fontWeight: "800", color: "#f59e0b" } }, d.plantName));
      const statusColor = d.currentStatus === "Offline" ? "#ef4444" : d.currentStatus === "Upcoming" ? "#f59e0b" : "#22c55e";
      hdr.appendChild(el("span", { style: { background: statusColor + "22", color: statusColor, border: "1px solid " + statusColor + "66", borderRadius: "6px", padding: "4px 12px", fontSize: "11px", fontWeight: "700" } }, d.currentStatus.toUpperCase()));
      if (d.state) hdr.appendChild(el("span", { style: { fontSize: "12px", color: "#94a3b8" } }, d.state + (d.region ? " / " + d.region : "")));
      const closeBtn = el("button", { style: { marginLeft: "auto", background: "#334155", color: "#e2e8f0", border: "none", borderRadius: "6px", padding: "6px 14px", fontSize: "11px", cursor: "pointer" } }, "CLOSE");
      closeBtn.onclick = () => { detailArea.innerHTML = ""; };
      hdr.appendChild(closeBtn);
      detailArea.appendChild(hdr);

      // Summary cards
      const cardRow = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: "10px", marginBottom: "20px" } });
      function miniCard(label, val, color) {
        const c = el("div", { style: { background: "#0f172a", borderRadius: "8px", border: "1px solid #1e293b", padding: "12px", textAlign: "center" } });
        c.appendChild(el("div", { style: { fontSize: "10px", color: "#94a3b8", textTransform: "uppercase", fontWeight: "600", marginBottom: "6px" } }, label));
        c.appendChild(el("div", { style: { fontSize: "22px", fontWeight: "800", color: color } }, String(val)));
        return c;
      }
      cardRow.appendChild(miniCard("Currently Offline", d.currentOfflineBpd > 0 ? (d.currentOfflineBpd / 1000).toFixed(1) + " kbd" : "-", "#ef4444"));
      cardRow.appendChild(miniCard("Ongoing Events", d.ongoingEvents.length, "#ef4444"));
      cardRow.appendChild(miniCard("Future Planned", d.futureEvents.length, "#f59e0b"));
      cardRow.appendChild(miniCard("Past Events", d.pastEvents.length, "#22c55e"));
      cardRow.appendChild(miniCard("Total Events", d.totalEvents, "#60a5fa"));
      detailArea.appendChild(cardRow);

      // Ongoing events detail
      if (d.ongoingEvents.length > 0) {
        detailArea.appendChild(el("div", { style: { fontSize: "14px", fontWeight: "700", color: "#ef4444", margin: "16px 0 8px 0" } }, "Currently Offline Units"));
        const otbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px", marginBottom: "16px" } });
        const ohdr = el("tr", {});
        ["Unit", "Unit Type", "Offline (kbd)", "Start", "End", "Days", "Type", "Confirmation", "Notes"].forEach(h => {
          ohdr.appendChild(el("th", { style: { padding: "6px 6px", background: "#1e293b", color: "#94a3b8", textAlign: "left", borderBottom: "2px solid #ef444444", fontWeight: "700" } }, h));
        });
        otbl.appendChild(ohdr);
        d.ongoingEvents.forEach(ev => {
          const tr = el("tr", { style: { borderBottom: "1px solid #1e293b" } });
          const cell = (v, opts) => { tr.appendChild(el("td", { style: { padding: "5px 6px", color: "#e2e8f0", ...opts } }, String(v))); };
          cell(ev.unitName);
          cell(ev.unitTypeDesc, { color: "#94a3b8" });
          cell(ev.capacityOffline > 0 ? (ev.capacityOffline / 1000).toFixed(1) : "-", { textAlign: "right", color: "#ef4444", fontWeight: "700" });
          cell(ev.startDate);
          cell(ev.endDate);
          cell(ev.duration || "-");
          cell(ev.eventType, { color: ev.eventType === "Unplanned" ? "#ef4444" : "#22c55e" });
          cell(ev.confirmation, { color: ev.confirmation === "Confirmed" ? "#22c55e" : "#f59e0b", fontSize: "10px" });
          cell(ev.comments ? ev.comments.slice(0, 80) + (ev.comments.length > 80 ? "..." : "") : "-", { color: "#64748b", fontSize: "10px" });
          otbl.appendChild(tr);
        });
        detailArea.appendChild(otbl);
      }

      // Historical offline capacity chart
      if (d.timeline && d.timeline.length > 0) {
        detailArea.appendChild(el("div", { style: { fontSize: "14px", fontWeight: "700", color: "#60a5fa", margin: "16px 0 8px 0" } }, "Historical Offline Capacity"));
        const chartId = "iir-ref-timeline-" + Date.now();
        const chartDiv = el("div", { id: chartId, style: { width: "100%", height: "400px", marginBottom: "20px" } });
        detailArea.appendChild(chartDiv);

        loadPlotly(() => {
          const months = d.timeline.map(t => t.month);
          const vals = d.timeline.map(t => t.offlineBpd / 1000);
          const evCounts = d.timeline.map(t => t.events);
          const colors = vals.map(v => v > 0 ? "#ef4444" : "#22c55e");
          Plotly.newPlot(chartId, [{
            x: months,
            y: vals,
            type: "bar",
            marker: { color: colors },
            text: vals.map((v, i) => v.toFixed(1) + " kbd (" + evCounts[i] + " events)"),
            hovertemplate: "%{x}<br>%{y:.1f} kbd offline<br>%{text}<extra></extra>"
          }], {
            title: { text: d.plantName + " — Monthly Avg Offline Capacity (kbd)", font: { color: "#f59e0b", size: 14 } },
            paper_bgcolor: "#0f172a", plot_bgcolor: "#0f172a",
            xaxis: { color: "#94a3b8", tickangle: -45, tickfont: { size: 10 }, gridcolor: "#1e293b" },
            yaxis: { color: "#94a3b8", title: { text: "Avg Offline (kbd)", font: { size: 11 } }, gridcolor: "#1e293b" },
            margin: { t: 50, b: 80, l: 60, r: 20 }
          }, { responsive: true });
        });
      }

      // Unit type breakdown chart
      if (d.unitSummary && d.unitSummary.length > 0) {
        detailArea.appendChild(el("div", { style: { fontSize: "14px", fontWeight: "700", color: "#a78bfa", margin: "16px 0 8px 0" } }, "Events by Unit Type"));
        const ucId = "iir-ref-units-" + Date.now();
        const ucDiv = el("div", { id: ucId, style: { width: "100%", height: "350px", marginBottom: "20px" } });
        detailArea.appendChild(ucDiv);

        loadPlotly(() => {
          const unitColors = ["#ef4444", "#f59e0b", "#22c55e", "#60a5fa", "#a78bfa", "#ec4899", "#14b8a6", "#f97316"];
          Plotly.newPlot(ucId, [{
            labels: d.unitSummary.map(u => u.unitType),
            values: d.unitSummary.map(u => u.events),
            type: "pie",
            marker: { colors: unitColors },
            textinfo: "label+value",
            textfont: { size: 11, color: "#e2e8f0" },
            hovertemplate: "%{label}<br>%{value} events<br>Max capacity: %{customdata} b/d<extra></extra>",
            customdata: d.unitSummary.map(u => (u.maxCapacity || 0).toLocaleString()),
          }], {
            title: { text: d.plantName + " — Events by Unit Type", font: { color: "#a78bfa", size: 14 } },
            paper_bgcolor: "#0f172a", plot_bgcolor: "#0f172a",
            legend: { font: { color: "#94a3b8", size: 10 } },
            margin: { t: 50, b: 20, l: 20, r: 20 }
          }, { responsive: true });
        });
      }

      // Full event history table
      detailArea.appendChild(el("div", { style: { fontSize: "14px", fontWeight: "700", color: "#f59e0b", margin: "16px 0 8px 0" } }, "Full Event History (" + d.totalEvents + " events)"));
      const htbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px", marginBottom: "20px" } });
      const hhdr = el("tr", {});
      ["Status", "Unit", "Unit Type", "Offline (kbd)", "Start", "End", "Days", "Type", "Confirmation", "Notes"].forEach(h => {
        hhdr.appendChild(el("th", { style: { padding: "7px 6px", background: "#1e293b", color: "#94a3b8", textAlign: "left", borderBottom: "2px solid #334155", fontWeight: "700", whiteSpace: "nowrap", position: "sticky", top: "0", zIndex: "1" } }, h));
      });
      htbl.appendChild(hhdr);

      (d.allEvents || []).forEach(ev => {
        const tr = el("tr", { style: { borderBottom: "1px solid #1e293b" } });
        const statusColors = { "Ongoing": "#ef4444", "Future": "#f59e0b", "Past": "#22c55e" };
        const sc = statusColors[ev.eventStatus] || "#64748b";
        const cell = (v, opts) => { tr.appendChild(el("td", { style: { padding: "5px 6px", color: "#e2e8f0", ...opts } }, String(v))); };
        cell(ev.eventStatus, { color: sc, fontWeight: "700", fontSize: "10px" });
        cell(ev.unitName);
        cell(ev.unitTypeDesc, { color: "#94a3b8", fontSize: "10px" });
        cell(ev.capacityOffline > 0 ? (ev.capacityOffline / 1000).toFixed(1) : "-", { textAlign: "right", color: "#60a5fa", fontWeight: "600" });
        cell(ev.startDate);
        cell(ev.endDate);
        cell(ev.duration || "-");
        cell(ev.eventType, { color: ev.eventType === "Unplanned" ? "#ef4444" : "#22c55e" });
        cell(ev.confirmation || "-", { color: ev.confirmation === "Confirmed" ? "#22c55e" : "#f59e0b", fontSize: "10px" });
        cell(ev.comments ? ev.comments.slice(0, 100) + (ev.comments.length > 100 ? "..." : "") : "-", { color: "#64748b", fontSize: "10px" });
        htbl.appendChild(tr);
      });

      const hwrap = el("div", { style: { maxHeight: "400px", overflowY: "auto", border: "1px solid #1e293b", borderRadius: "8px" } });
      hwrap.appendChild(htbl);
      detailArea.appendChild(hwrap);
    }

    // Auto-load on tab open
    loadData();
  }


  // ═══════════════════════════════════════════════════════════════════════════
  // ═══  CRUDE BALANCES & MARGINS (NWE/MED)
  // ═══════════════════════════════════════════════════════════════════════════

  // ── Global crude balances dashboard (monthly supply/demand/balance, runs,
  // quality, OPEC+, stocks, price outlook). Rendered at the top of the
  // Crude Bal & Margins tab. Source branding intentionally omitted.
  async function renderCrudeBalances(container) {
    let d;
    try {
      const r = await fetch("/api/crude-balances");
      if (!r.ok) return;
      d = await r.json();
    } catch (e) { return; }
    if (!d || !d.months) return;
    await new Promise(res => loadPlotly(res));

    const M = d.months;
    const ci = M.indexOf(d.current_month);
    const cur = ci >= 0 ? ci : M.length - 1;
    const fcIdx = M.indexOf(d.forecast_from);
    const mb = v => (v == null ? null : v / 1000);
    const REG_COL = {
      "North America": C.cyan, "Latin America": "#f59e0b", "Europe": C.blue,
      "FSU": C.purple, "North Africa": "#eab308", "Africa": "#f97316",
      "Middle East": C.green, "Asia": C.red,
    };
    // Forecast shading for month-indexed charts
    const fcShapes = () => (fcIdx > 0 ? [{
      type: "rect", xref: "x", yref: "paper",
      x0: M[fcIdx], x1: M[M.length - 1], y0: 0, y1: 1,
      fillcolor: "rgba(148,163,184,0.07)", line: { width: 0 }, layer: "below",
    }] : []);
    const fcAnno = () => (fcIdx > 0 ? [{
      x: M[fcIdx], y: 1, yref: "paper", xref: "x", yanchor: "bottom",
      text: "forecast →", showarrow: false, font: { size: 10, color: C.muted },
    }] : []);
    const monthLabel = m => { const [y, mm] = m.split("-"); return ["", "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][+mm] + " " + y.slice(2); };

    // ── Header ──
    container.appendChild(el("div", { style: { fontSize: "16px", fontWeight: "800", color: C.gold, marginBottom: "3px" } },
      "🛢️ GLOBAL CRUDE BALANCES"));
    container.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "14px" } },
      `Monthly crude & condensate supply / demand / balance, refinery runs, OPEC+ output and price outlook · ${monthLabel(M[0])} → ${monthLabel(M[M.length - 1])} · latest actual ${monthLabel(d.current_month)}, thereafter forecast (kb/d unless noted)`));

    // ── KPI row ──
    const g = d.global;
    const bal = g.balance[cur];
    const brent = d.prices["Dated Brent"] ? d.prices["Dated Brent"][d.sd_months.indexOf(d.current_month)] : null;
    const days = d.stocks_mmb["OECD stocks Days Cover"] ? d.stocks_mmb["OECD stocks Days Cover"][d.sd_months.indexOf(d.current_month)] : null;
    container.appendChild(card("Snapshot — " + monthLabel(d.current_month), statRow([
      ["Crude Supply", mb(g.supply[cur]).toFixed(2) + " mb/d", C.text],
      ["Crude Demand", mb(g.demand[cur]).toFixed(2) + " mb/d", C.text],
      [bal >= 0 ? "Surplus" : "Deficit", (bal >= 0 ? "+" : "") + mb(bal).toFixed(2) + " mb/d", bal >= 0 ? C.green : C.red],
      ["Refinery Runs", mb(g.refinery_intake[cur]).toFixed(2) + " mb/d", C.cyan],
      ["OECD Days Cover", days != null ? days.toFixed(1) + "d" : "—", C.text],
      ["Dated Brent", brent != null ? "$" + brent.toFixed(1) : "—", C.gold],
    ])));

    // ── Chart 1: Global balance ──
    const c1 = el("div", { id: "cb-global", style: { width: "100%", height: "440px" } });
    container.appendChild(card("Global Crude Balance — supply vs demand (lines) & balance (bars), mb/d", c1));
    const balColors = M.map((_, i) => (g.balance[i] >= 0 ? C.green : C.red));
    Plotly.newPlot("cb-global", [
      { x: M, y: g.balance.map(mb), type: "bar", name: "Balance", marker: { color: balColors, opacity: 0.55 } },
      { x: M, y: g.supply.map(mb), name: "Supply", line: { color: C.cyan, width: 2 } },
      { x: M, y: g.demand.map(mb), name: "Demand", line: { color: C.gold, width: 2 } },
    ], {
      ...plotLayout, height: 440, barmode: "relative",
      yaxis: { ...plotLayout.yaxis, title: { text: "mb/d", font: { size: 12 } } },
      xaxis: { ...plotLayout.xaxis, type: "category", nticks: 20 },
      shapes: fcShapes(), annotations: fcAnno(),
    }, { responsive: true, displaylogo: false });

    // ── Chart 2: Regional balance (with region filter) ──
    const head2 = el("div", { style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "6px", flexWrap: "wrap" } });
    head2.appendChild(el("span", { style: { fontSize: "11.5px", fontWeight: "700", color: C.amber, textTransform: "uppercase", letterSpacing: "1.2px" } }, "Regional Crude Balance"));
    const regSel = el("select", { style: { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "4px", padding: "4px 10px", fontSize: "12px" } });
    ["ALL (current month)", ...d.regions].forEach(r => { const o = document.createElement("option"); o.value = r; o.textContent = r; regSel.appendChild(o); });
    head2.appendChild(regSel);
    const c2 = el("div", { id: "cb-region", style: { width: "100%", height: "420px" } });
    const cardR = card(null, el("div", {}, [head2, c2]));
    container.appendChild(cardR);
    function drawRegion(sel) {
      if (sel.startsWith("ALL")) {
        const vals = d.regions.map(r => mb(d.balance[r][cur]));
        Plotly.newPlot("cb-region", [{
          x: d.regions, y: vals, type: "bar",
          marker: { color: vals.map(v => (v >= 0 ? C.green : C.red)) },
          text: vals.map(v => (v >= 0 ? "+" : "") + v.toFixed(1)), textposition: "outside",
        }], {
          ...plotLayout, height: 420, showlegend: false,
          title: { text: "Net crude balance by region — " + monthLabel(d.current_month) + " (mb/d, surplus vs deficit)", font: { size: 12, color: C.muted } },
          yaxis: { ...plotLayout.yaxis, title: { text: "mb/d", font: { size: 12 } } },
          xaxis: { ...plotLayout.xaxis },
        }, { responsive: true, displaylogo: false });
      } else {
        const col = REG_COL[sel] || C.cyan;
        Plotly.newPlot("cb-region", [
          { x: M, y: d.balance[sel].map(mb), type: "bar", name: "Balance", marker: { color: M.map((_, i) => (d.balance[sel][i] >= 0 ? C.green : C.red)), opacity: 0.5 } },
          { x: M, y: d.supply[sel].map(mb), name: "Supply", line: { color: C.cyan, width: 2 } },
          { x: M, y: d.demand[sel].map(mb), name: "Demand", line: { color: C.gold, width: 2 } },
        ], {
          ...plotLayout, height: 420, barmode: "relative",
          title: { text: sel + " — crude supply / demand / balance (mb/d)", font: { size: 12, color: C.muted } },
          yaxis: { ...plotLayout.yaxis, title: { text: "mb/d", font: { size: 12 } } },
          xaxis: { ...plotLayout.xaxis, type: "category", nticks: 20 },
          shapes: fcShapes(), annotations: fcAnno(),
        }, { responsive: true, displaylogo: false });
      }
    }
    regSel.addEventListener("change", () => drawRegion(regSel.value));
    drawRegion("ALL (current month)");

    // ── Chart 3: Refinery runs ──
    const c3 = el("div", { id: "cb-runs", style: { width: "100%", height: "420px" } });
    container.appendChild(card("Global Refinery Runs (crude intake, mb/d)", c3));
    Plotly.newPlot("cb-runs", [
      { x: M, y: g.refinery_intake.map(mb), name: "Global Runs", line: { color: C.cyan, width: 2.5 }, fill: "tozeroy", fillcolor: "rgba(34,211,238,0.10)" },
    ], {
      ...plotLayout, height: 420, showlegend: false,
      yaxis: { ...plotLayout.yaxis, title: { text: "mb/d", font: { size: 12 } } },
      xaxis: { ...plotLayout.xaxis, type: "category", nticks: 20 },
      shapes: fcShapes(), annotations: fcAnno(),
    }, { responsive: true, displaylogo: false });

    // Regional runs (separate monthly window)
    if (d.runs && d.runs_months && d.runs_months.length) {
      const RM = d.runs_months;
      const runRegs = Object.keys(d.runs).filter(k => k !== "Total" && k !== "China" && k !== "Rest of Asia");
      const c3b = el("div", { id: "cb-runs-reg", style: { width: "100%", height: "440px" } });
      container.appendChild(card("Refinery Runs by Region (mb/d) — " + monthLabel(RM[0]) + " → " + monthLabel(RM[RM.length - 1]), c3b));
      const traces = runRegs.map(r => ({
        x: RM.map(monthLabel), y: d.runs[r].map(mb), type: "bar", name: r,
        marker: { color: REG_COL[r === "Asia Pacific" ? "Asia" : r] || C.muted },
      }));
      Plotly.newPlot("cb-runs-reg", traces, {
        ...plotLayout, height: 440, barmode: "stack",
        yaxis: { ...plotLayout.yaxis, title: { text: "mb/d", font: { size: 12 } } },
        xaxis: { ...plotLayout.xaxis },
      }, { responsive: true, displaylogo: false });
    }

    // ── Chart 4: Supply by quality ──
    if (d.quality) {
      const q = d.quality;
      const c4 = el("div", { id: "cb-quality", style: { width: "100%", height: "420px" } });
      container.appendChild(card("Global Supply by Quality (mb/d, stacked)", c4));
      const qDefs = [
        ["Heavy", "Heavy Crude", C.red], ["Medium", "Medium Crude", "#f59e0b"],
        ["Light", "Light Crude", C.gold], ["Condensate", "Condensate", C.cyan],
        ["NGLs", "NGLs", C.blue], ["Biofuels", "Biofuels", C.green],
      ];
      Plotly.newPlot("cb-quality", qDefs.filter(x => q[x[0]]).map(x => ({
        x: M, y: q[x[0]].map(mb), name: x[1], stackgroup: "q", line: { width: 0.5, color: x[2] }, fillcolor: x[2],
      })), {
        ...plotLayout, height: 420,
        yaxis: { ...plotLayout.yaxis, title: { text: "mb/d", font: { size: 12 } } },
        xaxis: { ...plotLayout.xaxis, type: "category", nticks: 20 },
        shapes: fcShapes(), annotations: fcAnno(),
      }, { responsive: true, displaylogo: false });
    }

    // ── Chart 5: OPEC+ output & spare capacity ──
    if (d.opec && d.opec_months && d.opec["Total OPEC+"]) {
      const OM = d.opec_months;
      const c5 = el("div", { id: "cb-opec", style: { width: "100%", height: "420px" } });
      container.appendChild(card("OPEC+ Crude Output & Spare Capacity (mb/d)", c5));
      const tr = [
        { key: "Total OPEC+", col: C.gold, w: 2.5 },
        { key: "Total OPEC OPEC+", col: C.cyan, w: 2, name: "OPEC (of OPEC+)" },
        { key: "Total Non-OPEC OPEC+", col: C.blue, w: 2, name: "Non-OPEC (of OPEC+)" },
        { key: "Spare Capacity", col: C.purple, w: 2, dash: "dot" },
      ].filter(t => d.opec[t.key]);
      Plotly.newPlot("cb-opec", tr.map(t => ({
        x: OM, y: d.opec[t.key].map(mb), name: t.name || t.key, line: { color: t.col, width: t.w, dash: t.dash },
      })), {
        ...plotLayout, height: 420,
        yaxis: { ...plotLayout.yaxis, title: { text: "mb/d", font: { size: 12 } } },
        xaxis: { ...plotLayout.xaxis, type: "category", nticks: 20 },
      }, { responsive: true, displaylogo: false });
    }

    // ── Chart 6: OECD stocks & days cover ──
    if (d.stocks_mmb && d.stocks_mmb["Onland OECD Company Stocks"]) {
      const SM = d.sd_months;
      const s = d.stocks_mmb;
      const c6 = el("div", { id: "cb-stocks", style: { width: "100%", height: "420px" } });
      container.appendChild(card("OECD Onland Company Stocks (mmb) & Days Cover", c6));
      const tr6 = [
        { x: SM, y: s["Onland OECD Company Stocks"], name: "OECD Stocks (mmb)", line: { color: C.cyan, width: 2.5 } },
      ];
      if (s["5 Year Average"]) tr6.push({ x: SM, y: s["5 Year Average"], name: "5-Yr Avg (mmb)", line: { color: C.muted, width: 1.5, dash: "dot" } });
      if (s["OECD stocks Days Cover"]) tr6.push({ x: SM, y: s["OECD stocks Days Cover"], name: "Days Cover (RHS)", yaxis: "y2", line: { color: C.gold, width: 2 } });
      Plotly.newPlot("cb-stocks", tr6, {
        ...plotLayout, height: 420,
        yaxis: { ...plotLayout.yaxis, title: { text: "mmb", font: { size: 12 } } },
        yaxis2: { overlaying: "y", side: "right", gridcolor: "rgba(0,0,0,0)", tickfont: { size: 11, color: C.gold }, title: { text: "days", font: { size: 11, color: C.gold } } },
        xaxis: { ...plotLayout.xaxis, type: "category", nticks: 16 },
      }, { responsive: true, displaylogo: false });
    }

    // ── Chart 7: Price outlook ──
    if (d.prices && d.prices["Dated Brent"]) {
      const SM = d.sd_months;
      const c7 = el("div", { id: "cb-prices", style: { width: "100%", height: "400px" } });
      container.appendChild(card("Crude Price Outlook ($/bbl)", c7));
      const pDefs = [["Dated Brent", C.gold], ["WTI Cushing", C.cyan], ["Dubai M1", C.green], ["Urals CIF NWE", C.red]];
      Plotly.newPlot("cb-prices", pDefs.filter(p => d.prices[p[0]]).map(p => ({
        x: SM, y: d.prices[p[0]], name: p[0], line: { color: p[1], width: 2 },
      })), {
        ...plotLayout, height: 400,
        yaxis: { ...plotLayout.yaxis, title: { text: "$/bbl", font: { size: 12 } } },
        xaxis: { ...plotLayout.xaxis, type: "category", nticks: 16 },
      }, { responsive: true, displaylogo: false });
    }

    // ── Regional balance table ──
    const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12px" } });
    const thead = el("thead");
    const hr = el("tr", { style: { borderBottom: `2px solid ${C.border}` } });
    ["Region", "Supply (mb/d)", "Demand (mb/d)", "Balance (mb/d)", "Status"].forEach((h, i) => {
      hr.appendChild(el("th", { style: { textAlign: i === 0 ? "left" : "right", padding: "8px 10px", color: C.amber, fontSize: "10px", textTransform: "uppercase" } }, h));
    });
    thead.appendChild(hr); tbl.appendChild(thead);
    const tb = el("tbody");
    d.regions.forEach(r => {
      const b = mb(d.balance[r][cur]);
      const tr = el("tr", { style: { borderBottom: `1px solid ${C.border}` } });
      tr.appendChild(el("td", { style: { padding: "7px 10px", color: C.text, fontWeight: "600" } }, r));
      tr.appendChild(el("td", { style: { padding: "7px 10px", textAlign: "right", color: C.text } }, mb(d.supply[r][cur]).toFixed(2)));
      tr.appendChild(el("td", { style: { padding: "7px 10px", textAlign: "right", color: C.text } }, mb(d.demand[r][cur]).toFixed(2)));
      tr.appendChild(el("td", { style: { padding: "7px 10px", textAlign: "right", color: b >= 0 ? C.green : C.red, fontWeight: "700" } }, (b >= 0 ? "+" : "") + b.toFixed(2)));
      tr.appendChild(el("td", { style: { padding: "7px 10px", textAlign: "right", color: b >= 0 ? C.green : C.red } }, b >= 0 ? "Surplus" : "Deficit"));
      tb.appendChild(tr);
    });
    tbl.appendChild(tb);
    container.appendChild(card("Regional Crude Balance — " + monthLabel(d.current_month), tbl));

    container.appendChild(el("div", { style: { height: "1px", background: C.border, margin: "10px 0 22px" } }));
  }

  // ─── CRUDE BALANCES TAB (multi-sheet workbook: /api/crude_bal_v2) ───
  // Dropdown selects a sheet; each view renders analysis → overall table →
  // total-balance graph (first) → detail/statistical/seasonal charts.
  async function renderCBM(box) {
    box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading Crude Balances…</div>';
    let blob;
    try {
      const r = await fetch("/api/crude_bal_v2");
      if (!r.ok) throw new Error(await r.text());
      blob = await r.json();
    } catch (e) {
      box.innerHTML = `<div style="color:#ef4444;padding:40px;">Failed to load Crude Balances: ${e.message}</div>`;
      return;
    }
    box.innerHTML = "";
    const sheets = (blob.sheets || []);
    const anchor = blob.anchor || "2026-07";
    if (!sheets.length) { box.innerHTML = '<div style="color:#94a3b8;padding:40px;">No data.</div>'; return; }

    const PAL = ["#38bdf8", "#f59e0b", "#22c55e", "#ef4444", "#8b5cf6", "#ec4899", "#22d3ee", "#84cc16", "#f97316", "#6366f1", "#14b8a6", "#e11d48"];
    const YRCOL = { 2015: "#3f4a63", 2016: "#475569", 2017: "#5b6577", 2018: "#64748b", 2019: "#0ea5e9", 2020: "#ef4444", 2021: "#f59e0b", 2022: "#22c55e", 2023: "#3b82f6", 2024: "#8b5cf6", 2025: "#ec4899", 2026: "#ffffff", 2027: "#f5b90f" };
    const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    function seriesOf(sheet, grp, lbl) {
      const g = sheet.groups.find(x => x.code === grp);
      if (!g) return null;
      return g.series.find(s => s.label === lbl) || null;
    }
    function fmtVal(v, unit) {
      if (v == null) return "—";
      if (unit === "ratio") return (v * 100).toFixed(1) + "%";
      return v.toLocaleString(undefined, { maximumFractionDigits: unit === "mb" ? 1 : 0 });
    }
    function unitLabel(u) { return u === "ratio" ? "%" : u; }

    function baseLayout(title, yTitle, extra, months) {
      const ly = JSON.parse(JSON.stringify(plotLayout));
      ly.title = { text: title, font: { color: C.amber, size: 14 } };
      ly.paper_bgcolor = "transparent"; ly.plot_bgcolor = "transparent";
      ly.margin = { l: 70, r: 60, t: 44, b: 60 };
      ly.yaxis = { title: { text: yTitle, font: { color: C.muted, size: 11 } }, gridcolor: "#1e293b", color: C.muted, separatethousands: true, zeroline: true, zerolinecolor: "#334155" };
      ly.xaxis = { gridcolor: "#1e293b", color: C.muted, tickfont: { size: 10 } };
      // forecast boundary marker
      if (months && months.indexOf(anchor) >= 0 && months.indexOf(anchor) < months.length - 1) {
        const ax = anchor + "-01";
        ly.shapes = [{ type: "line", x0: ax, x1: ax, yref: "paper", y0: 0, y1: 1, line: { color: C.gold, width: 1, dash: "dot" } }];
        ly.annotations = [{ x: ax, xanchor: "left", yref: "paper", y: 1.02, text: " forecast ▶", showarrow: false, font: { size: 10, color: C.muted } }];
      }
      return Object.assign(ly, extra || {});
    }
    function rolling(vals, w) {
      return vals.map((_, i) => {
        const s = vals.slice(Math.max(0, i - w + 1), i + 1).filter(v => v != null);
        return s.length ? s.reduce((a, b) => a + b, 0) / s.length : null;
      });
    }
    function yoy(vals) { return vals.map((v, i) => (i >= 12 && v != null && vals[i - 12] != null) ? v - vals[i - 12] : null); }

    // ── header + dropdown ──
    const hdr = el("div", { style: { display: "flex", alignItems: "center", gap: "14px", marginBottom: "16px", flexWrap: "wrap" } });
    hdr.appendChild(el("div", { style: { fontSize: "20px", fontWeight: "800", color: C.amber } }, "🛢️ Crude Balances"));
    hdr.appendChild(el("span", { style: { color: C.muted, fontSize: "12px" } }, "Balance set:"));
    const sel = el("select", { style: { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "6px", padding: "7px 14px", fontSize: "13px", fontWeight: "600" } });
    sheets.forEach(s => { const o = document.createElement("option"); o.value = s.id; o.textContent = s.name; sel.appendChild(o); });
    const defId = sheets.some(s => s.id === "global") ? "global" : sheets[0].id;
    sel.value = defId;
    hdr.appendChild(sel);
    hdr.appendChild(el("span", { style: { color: C.muted, fontSize: "11px", marginLeft: "auto" } }, "As of July 2026 · model output, not investment advice"));
    box.appendChild(hdr);

    const view = el("div");
    box.appendChild(view);

    function plot(div, traces, layout) { try { Plotly.newPlot(div, traces, layout, { responsive: true, displayModeBar: false }); } catch (e) { div.innerHTML = `<div style="color:#ef4444;padding:12px">${e.message}</div>`; } }
    function chartDiv(h) { return el("div", { style: { width: "100%", height: (h || 420) + "px" } }); }

    // total-balance bar trace (sign-coloured)
    function balBar(x, vals, name, unit) {
      return { x, y: vals, name: name, type: "bar", marker: { color: vals.map(v => v == null ? "#334155" : v >= 0 ? C.green : C.red) }, hovertemplate: "%{x|%Y-%m}<br>" + name + ": %{y:,.0f} " + unitLabel(unit) + "<extra></extra>" };
    }
    function lineTrace(x, vals, name, color, unit, width) {
      return { x, y: vals, name, type: "scatter", mode: "lines", line: { width: width || 2, color }, connectgaps: false, hovertemplate: "%{x|%Y-%m}<br>" + name + ": %{y:,.1f} " + unitLabel(unit || "") + "<extra></extra>" };
    }
    // seasonal overlay of one series (month-of-year x, one trace per year)
    function seasonalTraces(months, vals) {
      const byYr = {};
      months.forEach((m, i) => {
        if (vals[i] == null) return;
        const [y, mo] = m.split("-").map(Number);
        (byYr[y] = byYr[y] || {})[mo - 1] = vals[i];
      });
      return Object.keys(byYr).sort().map(y => {
        const idx = Object.keys(byYr[y]).map(Number).sort((a, b) => a - b);
        return { x: idx.map(i => MON[i]), y: idx.map(i => byYr[y][i]), name: y, type: "scatter", mode: "lines+markers", line: { width: (+y >= 2025 ? 3 : 1.5), color: YRCOL[y] || "#64748b" }, marker: { size: (+y >= 2025 ? 6 : 3) }, opacity: (+y >= 2022 ? 1 : 0.45) };
      });
    }

    function overallTable(sheet, grp, order, maxCols) {
      const months = sheet.months;
      const start = Math.max(0, (months.indexOf(anchor) >= 0 ? months.indexOf(anchor) - 11 : months.length - 18));
      const rows = [];
      for (let i = months.length - 1; i >= start; i--) rows.push(i);
      const cols = order.slice(0, maxCols || 8).map(o => ({ o, s: seriesOf(sheet, o.group, o.label) })).filter(x => x.s);
      let h = '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:11px;color:' + C.text + '">';
      h += '<thead><tr style="background:#111a2e;color:' + C.amber + '"><th style="padding:7px 9px;text-align:left;border:1px solid ' + C.border + ';position:sticky;left:0;background:#111a2e">Month</th>';
      cols.forEach(c => { h += `<th style="padding:7px 9px;text-align:right;border:1px solid ${C.border}">${c.s.label}<br><span style="color:${C.muted};font-weight:400">${unitLabel(c.s.unit)}</span></th>`; });
      h += "</tr></thead><tbody>";
      rows.forEach((i, ri) => {
        const bg = ri % 2 ? "#0f172a" : C.card;
        const fcst = months.indexOf(anchor) >= 0 && i >= months.indexOf(anchor);
        h += `<tr style="background:${bg}"><td style="padding:5px 9px;border:1px solid ${C.border};position:sticky;left:0;background:${bg}">${months[i]}${fcst ? ' <span style="color:' + C.gold + ';font-size:9px">FCST</span>' : ""}</td>`;
        cols.forEach(c => {
          const v = c.s.values[i];
          let col = C.text;
          if (c.s.unit !== "ratio" && /balance/i.test(c.s.label) && v != null) col = v >= 0 ? C.green : C.red;
          h += `<td style="padding:5px 9px;text-align:right;border:1px solid ${C.border};color:${col}">${fmtVal(v, c.s.unit)}</td>`;
        });
        h += "</tr>";
      });
      h += "</tbody></table></div>";
      const w = el("div"); w.innerHTML = h; return w;
    }

    function renderRegionalOrGlobal(sheet) {
      const months = sheet.months, x = months.map(m => m + "-01");
      const grp = sheet.groups[0];
      const primary = sheet.primary[0];
      const ps = seriesOf(sheet, primary.group, primary.label);
      // analysis
      view.appendChild(card("Analysis — " + sheet.name + " crude balance", sheet.analysis));
      // overall table
      view.appendChild(card("Overall table — recent months & forecast", overallTable(sheet, grp.code, sheet.order, 8)));
      // 1) total balance (first graph)
      const d1 = chartDiv(430); view.appendChild(card("Total balance (first) — " + primary.label + " (" + unitLabel(ps.unit) + ")", d1));
      // detail line charts
      const others = sheet.order.filter(o => o.label !== primary.label);
      const ratioS = others.filter(o => (seriesOf(sheet, o.group, o.label) || {}).unit === "ratio");
      const balS = others.filter(o => /balance/i.test(o.label) && (seriesOf(sheet, o.group, o.label) || {}).unit !== "ratio");
      const flowS = others.filter(o => !ratioS.includes(o) && !balS.includes(o));
      const d2 = balS.length ? chartDiv(400) : null; if (d2) view.appendChild(card("Balance breakdown — sweet / sour / total", d2));
      const flowTitle = sheet.kind === "global" ? "Regional & sweet / sour balances" : "Supply, trade & runs";
      const d3 = flowS.length ? chartDiv(420) : null; if (d3) view.appendChild(card(flowTitle, d3));
      const d4 = ratioS.length ? chartDiv(340) : null; if (d4) view.appendChild(card("Refinery utilisation", d4));
      // statistical
      const d5 = chartDiv(400); view.appendChild(card("Statistical — 12-month rolling mean vs actual", d5));
      const d6 = chartDiv(360); view.appendChild(card("Statistical — year-on-year change", d6));
      // seasonal
      const d7 = chartDiv(430); view.appendChild(card("Seasonal — " + primary.label + " by month, year overlay", d7));

      plot(d1, [balBar(x, ps.values, primary.label, ps.unit)], baseLayout(sheet.name + " — " + primary.label, unitLabel(ps.unit), { barmode: "relative" }, months));
      if (d2) plot(d2, balS.map((o, i) => { const s = seriesOf(sheet, o.group, o.label); return lineTrace(x, s.values, s.label, PAL[i % PAL.length], s.unit, 2); }).concat([lineTrace(x, ps.values, ps.label, "#ffffff", ps.unit, 2.5)]), baseLayout("Balance breakdown", unitLabel(ps.unit), {}, months));
      if (d3) plot(d3, flowS.map((o, i) => { const s = seriesOf(sheet, o.group, o.label); return lineTrace(x, s.values, s.label, PAL[i % PAL.length], s.unit, 2); }), baseLayout(flowTitle, "kb/d", {}, months));
      if (d4) plot(d4, ratioS.map((o, i) => { const s = seriesOf(sheet, o.group, o.label); return { x, y: s.values.map(v => v == null ? null : v * 100), name: s.label, type: "scatter", mode: "lines", line: { width: 2, color: PAL[i % PAL.length] }, connectgaps: false }; }), baseLayout("Refinery utilisation", "%", {}, months));
      plot(d5, [lineTrace(x, ps.values, "Actual", "#334155", ps.unit, 1.2), lineTrace(x, rolling(ps.values, 12), "12m rolling mean", C.amber, ps.unit, 3)], baseLayout("Rolling mean", unitLabel(ps.unit), {}, months));
      plot(d6, [balBar(x, yoy(ps.values), "YoY change", ps.unit)], baseLayout("Year-on-year change", unitLabel(ps.unit), {}, months));
      plot(d7, seasonalTraces(months, ps.values), baseLayout("Seasonal overlay", unitLabel(ps.unit), { hovermode: "closest" }, null));
    }

    function renderUS(sheet) {
      const months = sheet.months, x = months.map(m => m + "-01");
      const stk = seriesOf(sheet, "US", "Stocks (mb)");
      const bal = seriesOf(sheet, "US", "Balance");
      view.appendChild(card("Analysis — United States crude stocks & balances", sheet.analysis));
      view.appendChild(card("Overall table — US stocks, balance, supply & demand (recent & forecast)", overallTable(sheet, "US", sheet.order.filter(o => o.group === "US"), 9)));
      // 1) stocks & balance first
      const d1 = chartDiv(440); view.appendChild(card("Stocks & balance (first) — US crude stocks (mb) vs balance (kb/d)", d1));
      const d2 = chartDiv(420); view.appendChild(card("Supply, demand, runs & production", d2));
      const d3 = chartDiv(380); view.appendChild(card("Monthly stock change", d3));
      const d4 = chartDiv(430); view.appendChild(card("Seasonal — US crude stocks by month, year overlay", d4));
      const d5 = chartDiv(400); view.appendChild(card("Statistical — stocks 12-month rolling mean vs actual", d5));
      // PADD / Cushing detail
      const detHdr = el("div", { style: { display: "flex", gap: "10px", alignItems: "center", margin: "6px 0 4px" } });
      detHdr.appendChild(el("span", { style: { color: C.muted, fontSize: "12px" } }, "Regional detail:"));
      const gsel = el("select", { style: { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "6px", padding: "6px 12px", fontSize: "12px" } });
      sheet.groups.filter(g => g.code !== "US").forEach(g => { const o = document.createElement("option"); o.value = g.code; o.textContent = g.name; gsel.appendChild(o); });
      detHdr.appendChild(gsel);
      view.appendChild(detHdr);
      const dDetail = chartDiv(420); view.appendChild(card("Regional detail — stocks & balance", dDetail));

      plot(d1, [
        { x, y: stk.values, name: "Stocks (mb)", type: "scatter", mode: "lines", line: { width: 3, color: C.amber }, connectgaps: false, hovertemplate: "%{x|%Y-%m}<br>Stocks: %{y:,.1f} mb<extra></extra>" },
        Object.assign(balBar(x, bal.values, "Balance (kb/d)", "kb/d"), { yaxis: "y2", opacity: 0.55 }),
      ], baseLayout("US crude stocks & balance", "Stocks (mb)", { yaxis2: { title: { text: "Balance kb/d", font: { color: C.muted, size: 11 } }, overlaying: "y", side: "right", color: C.muted, gridcolor: "transparent", zeroline: true, zerolinecolor: "#334155" } }, months));
      const flow = ["Supply", "Demand", "Runs", "Production", "Imports"].map((l, i) => { const s = seriesOf(sheet, "US", l); return s ? lineTrace(x, s.values, l, PAL[i % PAL.length], "kb/d", 2) : null; }).filter(Boolean);
      plot(d2, flow, baseLayout("US supply / demand / runs", "kb/d", {}, months));
      const sc = seriesOf(sheet, "US", "Stock Change (mb)");
      if (sc) plot(d3, [balBar(x, sc.values, "Stock change", "mb")], baseLayout("US monthly stock change", "mb", {}, months));
      plot(d4, seasonalTraces(months, stk.values), baseLayout("US stocks seasonal", "mb", { hovermode: "closest" }, null));
      plot(d5, [lineTrace(x, stk.values, "Actual", "#334155", "mb", 1.2), lineTrace(x, rolling(stk.values, 12), "12m rolling mean", C.amber, "mb", 3)], baseLayout("US stocks rolling mean", "mb", {}, months));

      function drawDetail() {
        const g = gsel.value;
        const gs = seriesOf(sheet, g, "Stocks (mb)");
        const gb = seriesOf(sheet, g, "Balance");
        const gname = (sheet.groups.find(x => x.code === g) || {}).name || g;
        const tr = [];
        if (gs) tr.push({ x, y: gs.values, name: "Stocks (mb)", type: "scatter", mode: "lines", line: { width: 3, color: C.amber }, connectgaps: false });
        if (gb) tr.push(Object.assign(balBar(x, gb.values, "Balance (kb/d)", "kb/d"), { yaxis: "y2", opacity: 0.55 }));
        plot(dDetail, tr, baseLayout(gname + " — stocks & balance", "Stocks (mb)", { yaxis2: { title: { text: "Balance kb/d", font: { color: C.muted, size: 11 } }, overlaying: "y", side: "right", color: C.muted, gridcolor: "transparent" } }, months));
      }
      gsel.addEventListener("change", drawDetail);
      drawDetail();
    }

    function render(sheet) {
      view.innerHTML = "";
      if (sheet.kind === "us") renderUS(sheet); else renderRegionalOrGlobal(sheet);
    }

    sel.addEventListener("change", () => { const s = sheets.find(z => z.id === sel.value); if (s) loadPlotly(() => render(s)); });
    loadPlotly(() => render(sheets.find(s => s.id === defId) || sheets[0]));
  }


  // ─── CRUDE DIFFERENTIALS TAB (live from Platts: /api/crude_diffs) ───
  async function renderXMove(box, refresh) {
    box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading cross-asset moves…</div>';
    let blob, cdb = null;
    try {
      const [r, rc] = await Promise.all([fetch("/api/cross_moves" + (refresh ? "?refresh=1" : "")), fetch("/api/crude_diffs").catch(() => null)]);
      if (!r.ok) throw new Error(await r.text());
      blob = await r.json();
      if (rc && rc.ok) cdb = await rc.json();
    } catch (e) {
      box.innerHTML = `<div style="color:#ef4444;padding:40px;">Failed to load cross-asset moves: ${e.message}</div>`;
      return;
    }
    await new Promise(res => loadPlotly(res));
    box.innerHTML = "";
    const I = blob.intraday, D = blob.daily;
    const f2 = v => v == null ? "—" : v.toFixed(2);
    const s2 = v => v == null ? "—" : (v >= 0 ? "+" : "") + v.toFixed(2);
    const colr = v => v == null ? C.muted : v > 0 ? "#4ade80" : v < 0 ? "#f87171" : C.text;
    const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const PAL = ["#38bdf8", "#f97316", "#22c55e", "#facc15", "#c084fc", "#f472b6", "#14b8a6", "#ef4444", "#a3a35a", "#94a3b8", "#818cf8", "#fb7185"];
    function plot(div, traces, layout) { try { Plotly.newPlot(div, traces, layout, { responsive: true, displayModeBar: false }); } catch (e) { div.innerHTML = `<div style="color:#ef4444;padding:12px">${e.message}</div>`; } }
    function chartDiv(h) { return el("div", { style: { width: "100%", height: (h || 380) + "px" } }); }
    function lay(extra) {
      const b = {
        paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", font: { color: C.muted, size: 11 },
        showlegend: true, hovermode: "x unified", legend: { orientation: "h", y: -0.16, font: { size: 11 } },
        margin: { l: 55, r: 20, t: 20, b: 55 },
        yaxis: { gridcolor: "#1e293b", color: C.muted, zeroline: true, zerolinecolor: "#64748b" },
        xaxis: { gridcolor: "#1e293b", color: C.muted, tickfont: { size: 10 } },
      };
      return Object.assign(b, extra || {});
    }
    const grid2 = () => el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(520px, 1fr))", gap: "14px" } });
    const note = t => el("div", { style: { color: C.muted, fontSize: "11px", marginTop: "6px", lineHeight: "1.5" } }, t);
    const INF = I ? I.info : {}, MV = I ? I.moves : {};
    const lab = k => (INF[k] && INF[k].label) || k;

    // ── header ──
    const hdr = el("div", { style: { display: "flex", alignItems: "center", gap: "14px", marginBottom: "16px", flexWrap: "wrap" } });
    hdr.appendChild(el("div", { style: { fontSize: "20px", fontWeight: "800", color: C.amber } }, "🔀 Cross-Asset Moves"));
    const live = D && !blob.daily_error;
    hdr.appendChild(el("span", { style: { fontSize: "11px", fontWeight: "700", padding: "3px 9px", borderRadius: "10px", background: live ? "rgba(16,185,129,0.15)" : "rgba(239,68,68,0.15)", color: live ? C.green : C.red } }, live ? "● Platts daily live" : "○ Platts daily unavailable"));
    const rbtn = el("button", { style: { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "6px", padding: "6px 12px", fontSize: "12px", cursor: "pointer" } }, "↻ Refresh from Platts");
    rbtn.addEventListener("click", () => renderXMove(box, true));
    hdr.appendChild(rbtn);
    hdr.appendChild(el("span", { style: { color: C.muted, fontSize: "11px", marginLeft: "auto" } },
      (I ? `Intraday (Bloomberg ${I.source_file}) to ${I.asof} Dubai` : "No intraday file") + (D ? ` · Platts daily to ${D.as_of}` : "")));
    box.appendChild(hdr);
    if (blob.daily_error) box.appendChild(el("div", { style: { color: "#f59e0b", fontSize: "12px", marginBottom: "10px" } }, blob.daily_error));

    // ── read ──
    if (I) {
      const m = k => MV[k] || {};
      const fo = (k, f) => s2((m(k) || {})[f]);
      const ratio = (a, b) => (m(a).yday != null && m(b).yday) ? (m(a).yday / m(b).yday) : null;
      const sess = k => m(k).sess ? `Asia ${s2(m(k).sess.Asia)} / Europe ${s2(m(k).sess.Europe)} / US ${s2(m(k).sess.US)}` : "";
      const P = [];
      P.push(`<b>Yesterday (${esc(I.yday_start.slice(0, 10))}, 02:00–02:00 Dubai):</b> Brent Dec ${fo("co1", "yday")} to ${f2(m("co1").y1)} (${sess("co1")}). Gasoil Nov ${fo("qs1", "yday")} $/t = ${fo("qs1b", "yday")} $/bbl, i.e. ${f2(ratio("qs1b", "co1"))}× Brent, so the Nov crack widened ${fo("gcn", "yday")}. Brent Dec/Jan ${fo("b12", "yday")}, Dubai Nov/Dec ${fo("d12", "yday")}, WTI Dec/Jan ${fo("w12", "yday")}, DFL Nov ${fo("dfl1", "yday")}.`);
      P.push(`<b>Week (since Mon 02:00):</b> Brent ${fo("co1", "wk")}, gasoil ${fo("qs1b", "wk")} $/bbl, Nov crack ${fo("gcn", "wk")}, Dec crack ${fo("gcd", "wk")}. Structure: Brent Dec/Feb ${fo("b13", "wk")}, Dubai Nov/Jan ${fo("d13", "wk")}, WTI Dec/Feb ${fo("w13", "wk")}. DFL Nov ${fo("dfl1", "wk")}; Brent-Dubai Dec EFS ${fo("bd2", "wk")} to ${f2(m("bd2").last)}.`);
      const ll = I.leadlag || {};
      const best = k => ll[k] ? `${ll[k].best >= 0 ? "+" : ""}${ll[k].best}h (r ${f2(ll[k].lags[String(ll[k].best)].r)}, β ${(ll[k].lags[String(ll[k].best)].beta).toFixed(2)})` : "—";
      P.push(`<b>Lags vs Brent (4h bars):</b> gasoil flat price ${best("qs1b")}, Brent spreads ${best("b12")}, Dubai spreads ${best("d12")}, WTI spreads ${best("w12")} (WTI bars are offset 2h), DFL ${best("dfl1")}. Products move in the same 4h bar as crude; nothing systematically lags by a full bar intraday.`);
      if (D) {
        const L = D.lags, w = "250";
        const g = k => L[k] ? L[k][w] : null;
        const lagTxt = k => { const x = g(k); if (!x) return "—"; return `lag0 ${f2(x["0"].r)} / lag+1 ${f2(x["1"].r)}`; };
        P.push(`<b>Daily Platts (1y):</b> NWE gasoil ${lagTxt("go_bbl")}, Eurobob ${lagTxt("ebob_bbl")}, Singapore gasoil ${lagTxt("sgo_bbl")}, Singapore 92 ${lagTxt("s92_bbl")}, Dubai ${lagTxt("dubai")}. Asian assessments close at 16:30 Singapore, before London, so part of each Brent move only shows up in Asia the next day.`);
      }
      const d = el("div", { style: { color: C.text, fontSize: "13px", lineHeight: "1.7" } });
      d.innerHTML = P.map(p => `<div style="margin-bottom:5px">${p}</div>`).join("");
      box.appendChild(card("Read — crude move and product follow-through", d));
    }

    // ── moves table ──
    if (I) {
      const ROWS = [["Crude flat", ["co1", "co2"]], ["Products", ["qs1", "qs1b", "qs2", "g12", "gcn", "gcd"]],
        ["Crude structure", ["b12", "b23", "b13", "w12", "w23", "w13", "d12", "d23", "d13", "dmb"]], ["Physical / East-West", ["dfl1", "dfl2", "bd1", "bd2"]]];
      const t = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12px" } });
      const th = ["Instrument", "Unit", "Last", "Yesterday", "Asia", "Europe", "US", "Today", "Week", "Week hi", "Week lo", "Last bar"];
      t.innerHTML = "<thead><tr>" + th.map((h, i) => `<th style="text-align:${i < 2 ? "left" : "right"};padding:6px 8px;color:${C.muted};border-bottom:1px solid ${C.border};font-weight:600">${h}</th>`).join("") + "</tr></thead>";
      const tb = el("tbody");
      ROWS.forEach(([g, ks]) => {
        tb.insertAdjacentHTML("beforeend", `<tr><td colspan="12" style="padding:8px 8px 4px;color:${C.amber};font-size:11px;font-weight:700;text-transform:uppercase">${g}</td></tr>`);
        ks.filter(k => MV[k]).forEach(k => {
          const m = MV[k], ss = m.sess || {};
          const c = v => `<td style="text-align:right;padding:5px 8px;color:${colr(v)}">${s2(v)}</td>`;
          tb.insertAdjacentHTML("beforeend", `<tr style="border-bottom:1px solid #111a2c"><td style="padding:5px 8px;color:${C.text}">${esc(lab(k))}</td><td style="padding:5px 8px;color:${C.muted}">${esc(INF[k].unit)}</td>` +
            `<td style="text-align:right;padding:5px 8px;color:${C.text};font-weight:700">${f2(m.last)}</td>${c(m.yday)}${c(ss.Asia)}${c(ss.Europe)}${c(ss.US)}${c(m.today)}${c(m.wk)}` +
            `<td style="text-align:right;padding:5px 8px;color:${C.muted}">${f2(m.hi_wk)}</td><td style="text-align:right;padding:5px 8px;color:${C.muted}">${f2(m.lo_wk)}</td><td style="text-align:right;padding:5px 8px;color:${C.muted}">${esc(m.last_ts)}</td></tr>`);
        });
      });
      t.appendChild(tb);
      const w = el("div", { style: { overflowX: "auto" } }); w.appendChild(t);
      const c = card(`Moves — yesterday by session, today, this week (Dubai time)`, w);
      c.appendChild(note(`Yesterday = ${I.yday_start} → ${I.yday_end}. Sessions: Asia 02–10, Europe 10–18, US 18–02 Dubai; a 4h bar spanning a session boundary is split by linear interpolation. Week = since ${I.week_start}. Brent-Dubai EFS sheets are daily, so they have no session split.`));
      box.appendChild(c);
    }

    // ── intraday paths ──
    if (I) {
      const S = I.series;
      function rebased(k, t0) {
        const s = S[k] || []; let base = null;
        for (const [t, v] of s) { if (t <= t0) base = v; else break; }
        if (base == null) return { x: [], y: [] };
        const pts = s.filter(p => p[0] > t0);
        return { x: [t0, ...pts.map(p => p[0])], y: [0, ...pts.map(p => p[1] - base)] };
      }
      function sessShapes(t0, t1) {
        const sh = [], cols = { Asia: "rgba(250,204,21,0.06)", Europe: "rgba(56,189,248,0.07)", US: "rgba(244,114,182,0.06)" };
        let d = new Date(t0.slice(0, 10) + "T00:00:00Z");
        const end = new Date(t1.slice(0, 10) + "T00:00:00Z"); end.setUTCDate(end.getUTCDate() + 1);
        const iso = (x, h) => { const y = new Date(x); y.setUTCHours(h); return y.toISOString().slice(0, 16).replace("T", " "); };
        while (d <= end) {
          if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) {
            [["Asia", 2, 10], ["Europe", 10, 18], ["US", 18, 26]].forEach(([n, a, b]) => sh.push({ type: "rect", xref: "x", yref: "paper", x0: iso(d, a), x1: iso(d, b), y0: 0, y1: 1, fillcolor: cols[n], line: { width: 0 }, layer: "below" }));
          }
          d.setUTCDate(d.getUTCDate() + 1);
        }
        return sh;
      }
      const SETS = [
        ["Brent vs gasoil — change since start of yesterday, $/bbl", I.yday_start, ["co1", "qs1b", "gcn", "gcd"]],
        ["Crude structure & DFL — change since start of yesterday, $/bbl", I.yday_start, ["b12", "b13", "d12", "d13", "w12", "dfl1", "dfl2", "dmb"]],
        ["This week: Brent vs gasoil — change since Mon 02:00, $/bbl", I.week_start, ["co1", "qs1b", "gcn", "gcd"]],
        ["This week: structure & DFL — change since Mon 02:00, $/bbl", I.week_start, ["b12", "b13", "d12", "d13", "w12", "dfl1", "dfl2", "dmb"]],
      ];
      const g = grid2();
      SETS.forEach(([title, t0, ks]) => {
        const d = chartDiv(380); g.appendChild(card(title, d));
        setTimeout(() => plot(d, ks.filter(k => S[k]).map((k, i) => {
          const r = rebased(k, t0);
          return { x: r.x, y: r.y, name: lab(k), type: "scatter", mode: "lines+markers", marker: { size: (INF[k].bar || 4) < 1 ? 0 : 4 }, line: { width: k === "co1" ? 3 : 1.8, color: k === "co1" ? "#ffffff" : PAL[i % PAL.length], shape: "linear" }, hovertemplate: "%{y:+.2f}<extra>" + lab(k) + "</extra>" };
        }), lay({ shapes: sessShapes(t0, I.asof), xaxis: { gridcolor: "#1e293b", color: C.muted, tickformat: "%a %H:%M", range: [t0, I.asof] }, yaxis: { title: { text: "Δ $/bbl" }, gridcolor: "#1e293b", zeroline: true, zerolinecolor: "#64748b" } })), 0);
      });
      box.appendChild(g);
      box.appendChild(note("Shading: yellow Asia, blue Europe, pink US session (Dubai time). Points are bar close times. Gasoil is converted with 7.45 bbl/t; the Nov crack is QS1/7.45 − CO1 on the same bars, the Dec crack is Bloomberg's own series on bars offset 2h."));
    }

    // ── lead-lag ──
    const lg = grid2();
    if (I && I.leadlag) {
      const d = chartDiv(380);
      lg.appendChild(card("Intraday lead-lag vs Brent Dec — correlation of 4h changes", d));
      const ks = ["qs1b", "gcn", "g12", "b12", "d12", "w12", "dfl1", "dfl2", "dmb"];
      setTimeout(() => plot(d, ks.filter(k => I.leadlag[k]).map((k, i) => {
        const L = I.leadlag[k].lags, xs = Object.keys(L).map(Number).sort((a, b) => a - b);
        return { x: xs, y: xs.map(x => L[String(x)].r), name: lab(k), type: "scatter", mode: "lines+markers", line: { color: PAL[i % PAL.length], width: 2 },
          customdata: xs.map(x => [L[String(x)].beta, L[String(x)].n]), hovertemplate: "%{x:+d}h r=%{y:.2f} β=%{customdata[0]:.3f} n=%{customdata[1]}<extra>" + lab(k) + "</extra>" };
      }), lay({ hovermode: "closest", legend: { orientation: "v", x: 1.02, y: 1, font: { size: 10 } }, margin: { l: 55, r: 10, t: 20, b: 50 }, xaxis: { title: { text: "hours: + = instrument moves after Brent, − = before" }, gridcolor: "#1e293b", dtick: 2, zeroline: true, zerolinecolor: "#64748b" }, yaxis: { title: { text: "correlation" }, gridcolor: "#1e293b", range: [-0.5, 1], zeroline: true, zerolinecolor: "#64748b" } })), 0);
    }
    if (D) {
      const d = chartDiv(380);
      const wsel = el("select", { style: { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "6px", padding: "3px 6px", fontSize: "11px", marginBottom: "6px" } });
      D.lag_windows.forEach(w => wsel.appendChild(el("option", { value: String(w) }, w + " trading days")));
      wsel.value = String(D.lag_windows[D.lag_windows.length - 1]);
      const wrap = el("div"); wrap.appendChild(wsel); wrap.appendChild(d);
      lg.appendChild(card("Daily lead-lag vs Dated Brent (Platts) — correlation of daily changes", wrap));
      const rows = ["brent1", "wti", "dubai", "murban", "dfl", "go_bbl", "ulsd_bbl", "jet_bbl", "ebob_bbl", "nap_bbl", "fo35_bbl", "sgo_bbl", "s92_bbl", "s380_bbl"].filter(k => D.lags[k]);
      const draw = () => {
        const w = wsel.value;
        const z = rows.map(k => D.lag_list.map(L => D.lags[k][w][String(L)].r));
        const tx = rows.map(k => D.lag_list.map(L => { const c = D.lags[k][w][String(L)]; return c.r == null ? "" : `${c.r.toFixed(2)}`; }));
        plot(d, [{ type: "heatmap", z, x: D.lag_list.map(L => (L > 0 ? "+" : "") + L + "d"), y: rows.map(k => D.names[k].replace(" ($/bbl)", "")), text: tx, texttemplate: "%{text}", colorscale: [[0, "#ef4444"], [0.5, "#0b101c"], [1, "#22c55e"]], zmin: -1, zmax: 1, hovertemplate: "%{y} lag %{x}: r=%{z:.2f}<extra></extra>" }],
          lay({ showlegend: false, hovermode: "closest", margin: { l: 200, r: 20, t: 10, b: 50 }, yaxis: { autorange: "reversed", color: C.muted }, xaxis: { title: { text: "+1d = moves the day after Dated" }, color: C.muted } }));
      };
      wsel.addEventListener("change", draw); setTimeout(draw, 0);
    }
    box.appendChild(lg);

    // ── pass-through ──
    if (D) {
      const g = grid2();
      const prods = ["go", "ulsd", "jet", "ebob", "nap", "fo35", "sgo", "s92", "s380"];
      const d1 = chartDiv(360);
      g.appendChild(card("Pass-through: $/bbl product move per $1 Dated move (same day + next day)", d1));
      setTimeout(() => plot(d1, D.lag_windows.map((w, i) => ({
        type: "bar", name: `${w}d β same day`, x: prods.map(p => D.names[p + "_bbl"].replace(" ($/bbl)", "")), y: prods.map(p => D.lags[p + "_bbl"][String(w)]["0"].beta), marker: { color: i ? "#38bdf8" : "#f97316" } }))
        .concat([{ type: "bar", name: "250d β next day", x: prods.map(p => D.names[p + "_bbl"].replace(" ($/bbl)", "")), y: prods.map(p => D.lags[p + "_bbl"]["250"]["1"].beta), marker: { color: "#64748b" } }]),
        lay({ barmode: "group", hovermode: "closest", legend: { orientation: "h", y: 1.12 }, margin: { l: 55, r: 20, t: 30, b: 110 }, xaxis: { tickangle: -30, tickfont: { size: 10 } }, yaxis: { title: { text: "β" }, gridcolor: "#1e293b", zeroline: true, zerolinecolor: "#64748b" } })), 0);
      const d2 = chartDiv(360);
      g.appendChild(card(`Yesterday & week: crude benchmarks and products, $/bbl (Platts ${D.as_of})`, d2));
      const ks = ["dated", "brent1", "wti", "dubai", "murban"].concat(prods.map(p => p + "_bbl"));
      setTimeout(() => plot(d2, [["dod", "d/d", "#38bdf8"], ["wow", "w/w", "#f97316"]].map(([f, n, c]) => ({
        type: "bar", name: n, x: ks.map(k => D.names[k].replace(" ($/bbl)", "")), y: ks.map(k => D.stats[k][f]), marker: { color: c } })),
        lay({ barmode: "group", hovermode: "closest", xaxis: { tickangle: -35, tickfont: { size: 10 } }, margin: { l: 55, r: 20, t: 10, b: 120 }, yaxis: { title: { text: "$/bbl" }, gridcolor: "#1e293b", zeroline: true, zerolinecolor: "#64748b" } })), 0);
      box.appendChild(g);
    }

    // ── crude types ──
    if (cdb && cdb.groups) {
      const g = grid2();
      cdb.groups.forEach(gr => {
        const xs = gr.grades.filter(x => x.default && x.stats && x.stats.status !== "missing");
        const d = chartDiv(340);
        g.appendChild(card(`Crude types — ${gr.short || gr.name} diffs vs Dated strip: d/d and w/w ($/bbl, Platts ${cdb.as_of})`, d));
        setTimeout(() => plot(d, [["dod", "d/d", "#38bdf8"], ["wow", "w/w", "#f97316"], ["value", "level", "#64748b"]].map(([f, n, c]) => ({
          type: "bar", name: n, x: xs.map(x => x.name), y: xs.map(x => x.stats[f]), marker: { color: c }, visible: f === "value" ? "legendonly" : true })),
          lay({ barmode: "group", hovermode: "closest", yaxis: { title: { text: "$/bbl" }, gridcolor: "#1e293b", zeroline: true, zerolinecolor: "#64748b" } })), 0);
      });
      box.appendChild(g);
    }

    // ── spreads: Brent-Dubai vs DFL, WTI ──
    if (D) {
      const g = grid2();
      const sr = k => D.series[k] || { dates: [], values: [] };
      const cut = (() => { const d = new Date(D.as_of + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() - 6); return d.toISOString().slice(0, 10); })();
      const tr = (k, name, c, ax, dash) => { const s = sr(k); const i = s.dates.findIndex(x => x >= cut); return { x: s.dates.slice(i), y: s.values.slice(i), name, type: "scatter", mode: "lines", yaxis: ax || "y", line: { color: c, width: 2, dash: dash || "solid" }, hovertemplate: "%{y:.2f}<extra>" + name + "</extra>" }; };
      const d1 = chartDiv(380);
      g.appendChild(card("Brent-Dubai vs DFL — 6 months daily, $/bbl", d1));
      const t1 = [tr("bd", "Brent Mo01 − Dubai Mo01 (Platts)", "#38bdf8"), tr("dfl", "Dated − Brent Mo01 (Platts DFL proxy)", "#f97316", "y2")];
      if (I) {
        const ef = I.series.bd2 || []; t1.push({ x: ef.map(p => p[0].slice(0, 10)), y: ef.map(p => p[1]), name: "Brent-Dubai Dec EFS (file)", type: "scatter", mode: "lines", line: { color: "#93c5fd", dash: "dot" } });
        const dl = (I.dfl_daily || {}).dfl1 || []; t1.push({ x: dl.map(p => p[0]), y: dl.map(p => p[1]), name: "DFL Nov swap (file, 19:30 Dubai)", type: "scatter", mode: "lines", yaxis: "y2", line: { color: "#fdba74", dash: "dot" } });
      }
      setTimeout(() => plot(d1, t1, lay({ yaxis: { title: { text: "Brent-Dubai" }, gridcolor: "#1e293b", zeroline: true, zerolinecolor: "#64748b" }, yaxis2: { title: { text: "DFL" }, overlaying: "y", side: "right", color: "#f97316", showgrid: false, zeroline: false } })), 0);
      const d2 = chartDiv(380);
      g.appendChild(card("Rolling 60-day correlation of daily changes: Brent-Dubai vs DFL", d2));
      const rr = D.bd_dfl_roll60.filter(p => p[1] != null);
      setTimeout(() => plot(d2, [{ x: rr.map(p => p[0]), y: rr.map(p => p[1]), type: "scatter", mode: "lines", fill: "tozeroy", line: { color: "#c084fc" }, name: "r(ΔBD, ΔDFL) 60d" }],
        lay({ showlegend: false, yaxis: { range: [-1, 1], gridcolor: "#1e293b", zeroline: true, zerolinecolor: "#64748b" } })), 0);
      const d3 = chartDiv(380);
      g.appendChild(card("Brent vs WTI vs Dubai — 6 months daily, $/bbl", d3));
      setTimeout(() => plot(d3, [tr("bd", "Brent − Dubai", "#38bdf8"), tr("bwti", "Brent − WTI", "#22c55e"), tr("wtidub", "WTI − Dubai", "#facc15"), tr("murdub", "Murban − Dubai", "#f472b6", "y", "dot")], lay({ yaxis: { gridcolor: "#1e293b", zeroline: true, zerolinecolor: "#64748b" } })), 0);
      const d4 = chartDiv(380);
      g.appendChild(card("Product cracks vs Dated Brent — 6 months daily, $/bbl", d4));
      setTimeout(() => plot(d4, ["go", "ulsd", "jet", "ebob", "nap", "fo35", "sgo", "s92", "s380"].map((p, i) => tr(p + "_crk", D.names[p + "_crk"].replace(" crack vs Dated", ""), PAL[i % PAL.length])), lay({ yaxis: { gridcolor: "#1e293b", zeroline: true, zerolinecolor: "#64748b" } })), 0);
      box.appendChild(g);
    }

    // ── correlation matrices ──
    const cg = grid2();
    function heat(title, keys, names, m, sub, noText) {
      const d = chartDiv(460); const c = card(title, d); c.appendChild(note(sub)); cg.appendChild(c);
      setTimeout(() => plot(d, [{ type: "heatmap", z: m, x: names, y: names, text: m.map(r => r.map(v => v == null || noText ? "" : v.toFixed(2))), texttemplate: "%{text}", textfont: { size: 9 }, colorscale: [[0, "#ef4444"], [0.5, "#0b101c"], [1, "#22c55e"]], zmin: -1, zmax: 1, hovertemplate: "%{y} vs %{x}: %{z:.2f}<extra></extra>" }],
        lay({ showlegend: false, hovermode: "closest", margin: { l: 150, r: 10, t: 10, b: 120 }, xaxis: { tickangle: -45, tickfont: { size: 9 } }, yaxis: { autorange: "reversed", tickfont: { size: 9 } } })), 0);
    }
    if (I && I.corr) heat("Intraday correlation of 4h changes", I.corr.keys, I.corr.keys.map(lab), I.corr.m, `${I.corr.nbars} 4h bars since 25 Sep, same-grid instruments only (WTI and the Dec crack are on bars offset 2h, so they are left out).`);
    if (D && D.corr) heat("Daily correlation of changes (Platts, last ~60 days)", D.corr.keys, D.corr.keys.map(k => D.names[k].replace(" ($/bbl)", "")), D.corr.m, "Daily close-to-close changes. Asian assessments (Dubai, Murban, Singapore) close before London, which lowers their same-day correlation with London-close series. Hover a cell for the value.", true);
    box.appendChild(cg);

    box.appendChild(card("Sources & method", note(`Intraday: Bloomberg export (${I ? I.source_file : "—"}), Dubai time, bar-start stamps converted to bar close; 4h bars, DFL 30-min, Brent-Dubai EFS daily. Daily: Platts close assessments (bate c) — ${D ? Object.entries(D.meta).map(([k, v]) => `${v.label} ${v.symbol}`).join(", ") : "unavailable"}. Products in $/t converted to $/bbl with 7.45 (gasoil/ULSD), 7.88 (jet), 8.33 (Eurobob), 8.9 (naphtha), 6.35 (fuel oil). Cracks are product $/bbl − Dated Brent. The Platts DFL proxy is Dated vs Brent Mo01 cash, not the DFL swap, so its level differs from the file's DFL Nov/Dec.`)));
  }

  function renderSI(box) {
    box.style.maxWidth = "none";
    const bar = el("div", { style: { display: "flex", gap: "12px", alignItems: "center", marginBottom: "8px", fontSize: "12px", color: C.muted } });
    bar.innerHTML = `<b style="color:${C.text};font-size:15px">Superior Intelligence</b><span>desk analyst over the session notes, ledger, library and live marks · OpenAI</span><a href="/window/" target="_blank" style="color:${C.accent}">open full page</a><a href="/window/diag" target="_blank" style="color:${C.accent}">diag</a>`;
    box.appendChild(bar);
    box.appendChild(el("iframe", { src: "/window/", allow: "clipboard-write", style: { width: "100%", height: "calc(100vh - 150px)", border: "1px solid " + C.border, borderRadius: "8px", background: "#fff" } }));
  }

  // ─── PLATTS DATA TAB (grade model + World Refinery Database: /api/platts_data/*) ───
  async function renderPlattsData(box) {
    box.style.maxWidth = "1600px";
    box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading Platts data…</div>';
    let P;
    try {
      const r = await fetch("/api/platts_data/summary");
      if (!r.ok) throw new Error(await r.text());
      P = await r.json();
    } catch (e) {
      box.innerHTML = `<div style="color:#ef4444;padding:40px;">Failed to load Platts data: ${String(e.message).replace(/[&<>"]/g, "")} — retrying in 30s</div>`;
      setTimeout(() => { if (document.body.contains(box)) renderPlattsData(box); }, 30000);
      return;
    }
    await new Promise(res => loadPlotly(res));
    box.innerHTML = "";
    const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const PAL = ["#38bdf8", "#f97316", "#22c55e", "#facc15", "#c084fc", "#f472b6", "#14b8a6", "#ef4444", "#a3a35a", "#94a3b8", "#818cf8", "#fb7185"];
    const n = (v, d) => v == null || isNaN(v) ? "—" : Number(v).toLocaleString("en-US", { minimumFractionDigits: d == null ? 2 : d, maximumFractionDigits: d == null ? 2 : d });
    const sg = (v, d) => v == null || isNaN(v) ? "—" : (v > 0 ? "+" : "") + n(v, d);
    const col = v => v == null || Math.abs(v) < 1e-9 ? C.muted : v > 0 ? "#4ade80" : "#f87171";
    const ts = s => s ? s.replace("T", " ").replace("Z", " UTC").slice(0, 20) : "—";
    const S = P.status || {}, M = S.meta || {}, ST = S.state || {};
    const btn = (label, on, accent) => { const b = el("button", { style: { background: accent ? "rgba(56,189,248,0.15)" : C.card, color: accent ? C.accent : C.text, border: "1px solid " + (accent ? C.accent : C.border), borderRadius: "6px", padding: "6px 11px", fontSize: "12px", cursor: "pointer", whiteSpace: "nowrap" } }, label); b.addEventListener("click", on); return b; };
    const dl = (ds, fmt, sheet) => { window.location.href = `/api/platts_data/download?ds=${ds}&fmt=${fmt}` + (sheet ? `&sheet=${encodeURIComponent(sheet)}` : ""); };
    const badge = (txt, ok) => el("span", { style: { fontSize: "11px", fontWeight: "700", padding: "3px 9px", borderRadius: "10px", background: ok === true ? "rgba(16,185,129,0.15)" : ok === false ? "rgba(239,68,68,0.15)" : "rgba(245,158,11,0.15)", color: ok === true ? C.green : ok === false ? C.red : "#f59e0b" } }, txt);
    const note = t => el("div", { style: { color: C.muted, fontSize: "11px", marginTop: "6px", lineHeight: "1.5" } }, t);
    const chartDiv = h => el("div", { style: { width: "100%", height: (h || 340) + "px" } });
    const lay = (extra) => Object.assign({ paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", font: { color: C.muted, size: 11 }, hovermode: "x unified", showlegend: true,
      legend: { orientation: "h", y: -0.18, font: { size: 10 } }, margin: { l: 55, r: 15, t: 10, b: 50 }, xaxis: { gridcolor: "#1e293b" }, yaxis: { gridcolor: "#1e293b", zeroline: true, zerolinecolor: "#64748b" } }, extra || {});
    const plot = (d, tr, l) => { try { Plotly.newPlot(d, tr, l, { responsive: true, displayModeBar: false }); } catch (e) { d.textContent = e.message; } };
    const th = (h, right) => `<th style="text-align:${right ? "right" : "left"};padding:5px 7px;color:${C.muted};border-bottom:1px solid ${C.border};font-weight:600;position:sticky;top:0;background:#0b101c;cursor:pointer;white-space:nowrap">${h}</th>`;
    const td = (v, right, color, extra) => `<td style="text-align:${right ? "right" : "left"};padding:4px 7px;color:${color || C.text};white-space:nowrap;${extra || ""}">${v}</td>`;
    const pctBar = p => p == null ? "—" : `<span style="display:inline-block;width:46px;height:7px;background:#1e293b;border-radius:4px;vertical-align:middle;margin-right:5px"><span style="display:block;width:${p * 0.46}px;height:7px;border-radius:4px;background:${p >= 80 ? "#f97316" : p <= 20 ? "#38bdf8" : "#64748b"}"></span></span>${p}`;
    const scroll = (h) => el("div", { style: { overflow: "auto", maxHeight: (h || 520) + "px", border: "1px solid " + C.border, borderRadius: "8px" } });
    const section = t => box.appendChild(el("div", { style: { fontSize: "13px", fontWeight: "800", color: C.gold, margin: "20px 0 8px", textTransform: "uppercase", letterSpacing: "1px" } }, t));
    const inp = (ph, w) => el("input", { placeholder: ph, style: { background: "#0b101c", color: C.text, border: "1px solid " + C.border, borderRadius: "6px", padding: "6px 9px", fontSize: "12px", width: (w || 200) + "px" } });
    const sel = (opts, val) => { const s = el("select", { style: { background: "#0b101c", color: C.text, border: "1px solid " + C.border, borderRadius: "6px", padding: "5px 8px", fontSize: "12px" } }); opts.forEach(o => { const op = el("option", { value: Array.isArray(o) ? o[0] : o }, Array.isArray(o) ? o[1] : o); if ((Array.isArray(o) ? o[0] : o) === val) op.selected = true; s.appendChild(op); }); return s; };
    function sortable(table, rows, render) {
      table.querySelectorAll("th").forEach((h, i) => h.addEventListener("click", () => { const k = h.dataset.k; if (!k) return; const dir = h.dataset.dir === "asc" ? "desc" : "asc"; table.querySelectorAll("th").forEach(x => delete x.dataset.dir); h.dataset.dir = dir;
        rows.sort((a, b) => { const x = a[k], y = b[k]; if (x == null) return 1; if (y == null) return -1; return (typeof x === "number" ? x - y : String(x).localeCompare(String(y))) * (dir === "asc" ? 1 : -1); }); render(); }));
    }

    // ── header ──
    const hdr = el("div", { style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "10px", flexWrap: "wrap" } });
    hdr.appendChild(el("div", { style: { fontSize: "20px", fontWeight: "800", color: C.amber } }, "🅿️ Platts Data"));
    const gOk = P.grade && !(ST.grade || {}).error, wOk = P.wrd && !(ST.wrd || {}).error;
    hdr.appendChild(badge((ST.grade || {}).running ? "⟳ grade model: " + ((ST.grade || {}).step || "refreshing") : P.grade ? `● grade model as of ${P.grade.as_of}` : "○ grade model not pulled yet", (ST.grade || {}).running ? null : gOk));
    hdr.appendChild(badge((ST.wrd || {}).running ? "⟳ refinery DB: " + ((ST.wrd || {}).step || "refreshing") : P.wrd ? `● refinery DB ${M.wrd_asof_yq || ""}` : "○ refinery DB not pulled yet", (ST.wrd || {}).running ? null : wOk));
    hdr.appendChild(el("span", { style: { color: C.muted, fontSize: "11px", marginLeft: "auto" } }, `Grade model: closes every ${S.schedule ? S.schedule.grade_incremental_h : 2}h, last ${ts(M.grade_inc)} · Refinery DB: margins every ${S.schedule ? S.schedule.wrd_margins_h : 6}h (last ${ts(M.wrd_margin)}), full reload weekly (last ${ts(M.wrd_full)})`));
    box.appendChild(hdr);
    const errs = ["grade", "wrd"].map(k => (ST[k] || {}).error ? `${k}: ${ST[k].error}` : null).filter(Boolean);
    if (errs.length) box.appendChild(el("div", { style: { color: "#f59e0b", fontSize: "12px", marginBottom: "8px" } }, "Last refresh failed, showing the last good pull · " + errs.join(" · ")));

    const bar = el("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginBottom: "12px", padding: "10px 12px", background: C.card, border: "1px solid " + C.border, borderRadius: "10px" } });
    bar.appendChild(el("span", { style: { color: C.muted, fontSize: "11px", fontWeight: "700", textTransform: "uppercase", letterSpacing: "1px" } }, "Download"));
    bar.appendChild(btn("⬇ Grade model .xlsx", () => dl("grade", "xlsx"), true));
    bar.appendChild(btn("⬇ Grade model .csv", () => dl("grade", "csv"), true));
    bar.appendChild(btn("⬇ Refinery database .xlsx", () => dl("wrd", "xlsx"), true));
    const shs = sel([["grade|COVERAGE", "Grade · COVERAGE"], ["grade|QUALITY", "Grade · QUALITY"], ...["REFINERIES", "CAPACITY_BY_UNIT", "CRUDE_SLATE", "PRODUCT_YIELDS", "MARGINS", "OWNERSHIP", "CAPACITY_EVENTS", "CRUDE_QUALITY", "REF_UNITS"].map(s => ["wrd|" + s, "Refinery · " + s])], "wrd|REFINERIES");
    bar.appendChild(shs);
    bar.appendChild(btn("⬇ sheet .csv", () => { const [d, s] = shs.value.split("|"); dl(d, "csv", s); }, true));
    bar.appendChild(el("span", { style: { flex: "1" } }));
    const refresh = (ds, full) => async () => { await fetch(`/api/platts_data/refresh?ds=${ds}${full ? "&full=1" : ""}`, { method: "POST" }); renderPlattsData(box); };
    bar.appendChild(btn("↻ Latest closes", refresh("grade", false)));
    bar.appendChild(btn("↻ Margins", refresh("wrd", false)));
    bar.appendChild(btn("⟲ Full reload (both)", async () => { await fetch("/api/platts_data/refresh?ds=grade&full=1", { method: "POST" }); await fetch("/api/platts_data/refresh?ds=wrd&full=1", { method: "POST" }); renderPlattsData(box); }));
    box.appendChild(bar);
    if ((ST.grade || {}).running || (ST.wrd || {}).running) {
      const was = [!!(ST.grade || {}).running, !!(ST.wrd || {}).running];
      const tmr = setInterval(async () => {
        if (!document.body.contains(box)) return clearInterval(tmr);
        try { const s = await (await fetch("/api/platts_data/status")).json(); if (!!s.state.grade.running !== was[0] || !!s.state.wrd.running !== was[1]) { clearInterval(tmr); renderPlattsData(box); } } catch (e) { }
      }, 15000);
    } else {
      const tmr = setInterval(async () => {
        if (!document.body.contains(box)) return clearInterval(tmr);
        try { const s = await (await fetch("/api/platts_data/status")).json(); if (s.meta.grade_inc !== M.grade_inc || s.meta.wrd_margin !== M.wrd_margin || s.state.grade.running || s.state.wrd.running) { clearInterval(tmr); renderPlattsData(box); } } catch (e) { }
      }, 120000);
    }

    // ── 1 · grade model ──
    section("1 · Grade model — crude, yields & netbacks, freight, products, benchmarks");
    if (!P.grade) box.appendChild(card("", note("Not pulled yet. The first pull (about 650 symbols, 13 months) runs automatically in the background and takes a few minutes; this page reloads when it is done.")));
    else {
      const G = P.grade, cov = G.coverage;
      const blocks = [...new Set(cov.map(r => r.block))].sort();
      box.appendChild(el("div", { style: { color: C.muted, fontSize: "12px", marginBottom: "8px" } }, `${G.with_data} of ${G.symbols} symbols with data · ${G.rows.toLocaleString()} daily closes · latest ${G.as_of}. 1y pct = where today sits in its own 12-month range (0 = low, 100 = high).`));

      // yields & netbacks matrix
      const yn = cov.filter(r => r.block.startsWith("1"));
      if (yn.length) {
        const kinds = [["netback margin", "Netback margin $/bbl"], ["netback", "Netback $/bbl"], ["yield (gross product worth)", "Gross product worth $/bbl"], ["freight to refinery", "Freight to refinery $/bbl"]];
        const ks = sel(kinds, "netback margin"), wrap = el("div");
        const c = card("Yields & netbacks matrix — grade × refining centre (latest close; hover for d/d and 1y pct)", el("div", {}, [el("div", { style: { display: "flex", gap: "8px", marginBottom: "8px" } }, [ks]), wrap]));
        const draw = () => {
          const rows = yn.filter(r => r.type === ks.value && r.last_value != null);
          const cols = [...new Set(rows.map(r => (r.centre + " " + (r.process || "")).trim()))].sort();
          const grades = [...new Set(rows.map(r => r.grade))].sort();
          const idx = {}; rows.forEach(r => idx[r.grade + "|" + (r.centre + " " + (r.process || "")).trim()] = r);
          const vals = rows.map(r => r.last_value), mx = Math.max(...vals.map(Math.abs), 1);
          const isM = ks.value === "netback margin";
          let h = `<table style="border-collapse:collapse;font-size:11.5px;width:100%"><thead><tr>${th("Grade")}${cols.map(c => th(esc(c), true)).join("")}</tr></thead><tbody>`;
          grades.forEach(g => {
            h += `<tr style="border-bottom:1px solid #111a2c">${td(esc(g))}` + cols.map(cn => { const r = idx[g + "|" + cn]; if (!r) return td("", true);
              const a = isM ? Math.min(Math.abs(r.last_value) / mx, 1) * 0.55 : 0; const bg = isM ? (r.last_value >= 0 ? `rgba(34,197,94,${a})` : `rgba(239,68,68,${a})`) : "transparent";
              return `<td title="${esc(r.symbol + " · " + r.description + " · " + r.last_date + " · d/d " + sg(r.dod) + " · 1y pct " + (r.pct_1y == null ? "—" : r.pct_1y))}" style="text-align:right;padding:4px 7px;background:${bg};color:${C.text}">${n(r.last_value)}<span style="font-size:9.5px;color:${col(r.dod)};margin-left:4px">${r.dod == null ? "" : sg(r.dod)}</span></td>`; }).join("") + "</tr>";
          });
          wrap.innerHTML = ""; const sc = scroll(560); sc.innerHTML = h + "</tbody></table>"; wrap.appendChild(sc);
        };
        ks.addEventListener("change", draw); draw();
        c.appendChild(note("Platts 'yield' is the $/bbl gross product worth of the barrel at each refining centre (NWE = Rotterdam, Med = Augusta), not a % split. Netback = yield minus freight; netback margin = netback minus the crude price."));
        box.appendChild(c);
      }

      // full symbol table + chart
      const q = inp("filter: grade, symbol, route…", 240), bs = sel([["", "All blocks"], ...blocks.map(b => [b, b])], "");
      const tw = el("div"), chart = chartDiv(330), picked = new Set();
      const chosen = el("div", { style: { color: C.muted, fontSize: "11px", margin: "6px 0" } }, "Click rows to chart them (up to 8).");
      const tc = card("All symbols — latest close, changes and 12-month score", el("div", {}, [el("div", { style: { display: "flex", gap: "8px", marginBottom: "8px", flexWrap: "wrap" } }, [bs, q]), tw, chosen, chart]));
      box.appendChild(tc);
      const K = [["block", "Block"], ["requested", "Requested"], ["type", "Type"], ["symbol", "Symbol"], ["description", "Platts description"], ["unit", "Unit"], ["last_date", "Date"], ["last_value", "Last", 1], ["dod", "d/d", 1], ["wow", "w/w", 1], ["mom", "m/m", 1], ["lo_1y", "1y low", 1], ["hi_1y", "1y high", 1], ["z_1y", "z 1y", 1], ["pct_1y", "1y pct", 1], ["status", "Status"]];
      let rows = cov.slice();
      const table = el("table", { style: { borderCollapse: "collapse", fontSize: "11.5px", width: "100%" } });
      table.innerHTML = "<thead><tr>" + K.map(k => th(k[1], k[2]).replace("<th ", `<th data-k="${k[0]}" `)).join("") + "</tr></thead>";
      const tb = el("tbody"); table.appendChild(tb); const sc = scroll(480); sc.appendChild(table); tw.appendChild(sc);
      const render = () => {
        const f = q.value.trim().toLowerCase(), b = bs.value;
        const rs = rows.filter(r => (!b || r.block === b) && (!f || [r.requested, r.symbol, r.description, r.type, r.benchmark].join(" ").toLowerCase().includes(f)));
        tb.innerHTML = rs.map(r => `<tr data-s="${esc(r.symbol)}" style="border-bottom:1px solid #111a2c;cursor:pointer;${picked.has(r.symbol) ? "background:rgba(56,189,248,0.10)" : ""}">` +
          td(esc(r.block), 0, C.muted) + td(esc(r.requested)) + td(esc(r.type), 0, C.muted) + td(esc(r.symbol), 0, C.accent) + td(esc(r.description), 0, C.muted, "max-width:300px;overflow:hidden;text-overflow:ellipsis") + td(esc(r.unit), 0, C.muted) +
          td(esc(r.last_date || "—"), 0, C.muted) + td(n(r.last_value), 1) + td(sg(r.dod), 1, col(r.dod)) + td(sg(r.wow), 1, col(r.wow)) + td(sg(r.mom), 1, col(r.mom)) + td(n(r.lo_1y), 1, C.muted) + td(n(r.hi_1y), 1, C.muted) +
          td(r.z_1y == null ? "—" : sg(r.z_1y, 1), 1, Math.abs(r.z_1y || 0) >= 2 ? "#f97316" : C.text) + td(pctBar(r.pct_1y), 1) + td(esc(r.status), 0, r.status === "ok" ? C.green : "#f59e0b") + "</tr>").join("");
        tb.querySelectorAll("tr").forEach(tr => tr.addEventListener("click", () => { const s = tr.dataset.s; if (picked.has(s)) picked.delete(s); else if (picked.size < 8) picked.add(s); render(); drawChart(); }));
      };
      sortable(table, rows, render);
      q.addEventListener("input", render); bs.addEventListener("change", render);
      async function drawChart() {
        if (!picked.size) { chart.innerHTML = ""; chosen.textContent = "Click rows to chart them (up to 8)."; return; }
        const d = await (await fetch("/api/platts_data/series?symbols=" + [...picked].join(","))).json();
        const units = [...new Set(Object.values(d).map(x => x.unit))];
        chosen.textContent = `Charting ${picked.size}: ` + [...picked].join(", ") + (units.length > 1 ? ` · mixed units (${units.join(", ")}): second unit on the right axis` : "");
        plot(chart, Object.entries(d).map(([s, x], i) => ({ x: x.dates, y: x.values, name: `${s} ${x.description}`.slice(0, 60), type: "scatter", mode: "lines", line: { color: PAL[i % PAL.length], width: 1.8 }, yaxis: units.length > 1 && x.unit === units[1] ? "y2" : "y" })),
          lay({ yaxis: { title: { text: units[0] || "" }, gridcolor: "#1e293b" }, yaxis2: units.length > 1 ? { title: { text: units[1] }, overlaying: "y", side: "right", showgrid: false } : undefined }));
      }
      const first = cov.find(r => r.symbol === "PCAAS00"); if (first) picked.add("PCAAS00");
      render(); drawChart();
      tc.appendChild(note((G.notes || []).map(x => x[0] + ": " + x[1]).join(" · ")));
    }

    // ── 2 · World Refinery Database ──
    section("2 · Refinery configurations — Platts World Refinery Database");
    if (!P.wrd) { box.appendChild(card("", note("Not pulled yet. The first pull (2,000+ refineries, unit capacity, crude slate, yields, margins) runs automatically in the background and takes about 5–10 minutes."))); return; }
    const W = P.wrd;
    box.appendChild(el("div", { style: { color: C.muted, fontSize: "12px", marginBottom: "8px" } }, `${W.refineries.toLocaleString()} refineries · operating crude distillation ${n(W.world_cdu / 1000, 1)} mb/d as of ${M.wrd_asof_yq || "—"} · crude slate and yields to ${M.wrd_last_year || "—"}`));
    {
      const g = el("div", { style: { display: "grid", gridTemplateColumns: "minmax(520px,1.1fr) minmax(480px,1fr)", gap: "14px" } });
      const ml = W.margins_latest.slice().sort((a, b) => b.value - a.value);
      const t = el("table", { style: { borderCollapse: "collapse", fontSize: "11.5px", width: "100%" } });
      t.innerHTML = "<thead><tr>" + ["Margin", "Date", "$/bbl", "d/d", "1y avg", "1y low", "1y high", "1y pct"].map((h, i) => th(h, i > 1)).join("") + "</tr></thead><tbody>" +
        ml.map(r => `<tr style="border-bottom:1px solid #111a2c">${td(esc(r.margin))}${td(r.date, 0, C.muted)}${td(n(r.value), 1, col(r.value), "font-weight:700")}${td(sg(r.dod), 1, col(r.dod))}${td(n(r.avg_1y), 1, C.muted)}${td(n(r.lo_1y), 1, C.muted)}${td(n(r.hi_1y), 1, C.muted)}${td(pctBar(r.pct_1y), 1)}</tr>`).join("") + "</tbody>";
      const mc = card("Platts refining margins — latest", t); g.appendChild(mc);
      const opts = Object.keys(W.margins_hist.series);
      const pick = new Set(["Dated Brent NWE Cracking", "Urals CIF Med Cracking", "Dubai Singapore Cracking", "LLS USGC Cracking", "Maya USGC Coking"].filter(x => opts.includes(x)));
      const chips = el("div", { style: { display: "flex", flexWrap: "wrap", gap: "4px", marginBottom: "6px" } }), d = chartDiv(330);
      const drawM = () => { chips.innerHTML = ""; opts.forEach((o, i) => { const on = pick.has(o); const b = el("button", { style: { fontSize: "10.5px", padding: "2px 7px", borderRadius: "10px", cursor: "pointer", border: "1px solid " + (on ? PAL[i % PAL.length] : C.border), background: on ? "rgba(56,189,248,0.08)" : "transparent", color: on ? C.text : C.muted } }, o); b.addEventListener("click", () => { on ? pick.delete(o) : pick.add(o); drawM(); }); chips.appendChild(b); });
        plot(d, opts.map((o, i) => pick.has(o) ? { x: W.margins_hist.dates, y: W.margins_hist.series[o], name: o, type: "scatter", mode: "lines", connectgaps: true, line: { color: PAL[i % PAL.length], width: 1.6 } } : null).filter(Boolean), lay({ yaxis: { title: { text: "$/bbl" }, gridcolor: "#1e293b", zeroline: true, zerolinecolor: "#64748b" } })); };
      g.appendChild(card("Refining margins — last 3 years, $/bbl", el("div", {}, [chips, d]))); setTimeout(drawM, 0);
      box.appendChild(g);
    }
    {
      const g = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" } });
      const kb = v => n(v, 0);
      const rt = el("table", { style: { borderCollapse: "collapse", fontSize: "11.5px", width: "100%" } });
      rt.innerHTML = "<thead><tr>" + ["Region", "Refineries", "CDU kb/cd", "FCC", "Hydrocracking", "Coking", "Reforming"].map((h, i) => th(h, i > 0)).join("") + "</tr></thead><tbody>" +
        W.regions.map(r => `<tr style="border-bottom:1px solid #111a2c">${td(esc(r.region))}${td(kb(r.refineries), 1, C.muted)}${td(kb(r.CDU), 1, C.text, "font-weight:700")}${td(kb(r.FCC), 1)}${td(kb(r.Hydrocracking), 1)}${td(kb(r.Coking), 1)}${td(kb(r.Reforming), 1)}</tr>`).join("") + "</tbody>";
      g.appendChild(card("Operating capacity by region (kb/cd)", rt));
      const ct = el("table", { style: { borderCollapse: "collapse", fontSize: "11.5px", width: "100%" } });
      ct.innerHTML = "<thead><tr>" + ["Platts configuration", "Refineries with CDU", "CDU kb/cd", "Share"].map((h, i) => th(h, i > 0)).join("") + "</tr></thead><tbody>" +
        W.configs.map(r => `<tr style="border-bottom:1px solid #111a2c">${td(esc(r.configuration))}${td(kb(r.refineries), 1, C.muted)}${td(kb(r.CDU), 1, C.text, "font-weight:700")}${td(n(100 * r.CDU / W.world_cdu, 1) + "%", 1, C.muted)}</tr>`).join("") + "</tbody>";
      g.appendChild(card("Capacity by refinery configuration", ct));
      box.appendChild(g);
    }
    // refinery table + detail
    const RC = card("Refineries — configuration, unit capacity, crude slate and yields", el("div", { style: { color: C.muted, fontSize: "12px" } }, "Loading refineries…"));
    box.appendChild(RC);
    const QC = card("Crude quality — API gravity, sulphur and density per grade (Platts reference data)", el("div", { style: { color: C.muted, fontSize: "12px" } }, "Loading…"));
    box.appendChild(QC);
    let R;
    try { R = await (await fetch("/api/platts_data/refineries")).json(); } catch (e) { RC.lastChild.textContent = "Failed: " + e.message; return; }
    {
      const refs = R.refineries;
      const regions = [...new Set(refs.map(r => r.region).filter(Boolean))].sort(), cfgs = [...new Set(refs.map(r => r.configuration).filter(Boolean))].sort();
      const q = inp("filter: refinery, country, operator…", 240), rs = sel([["", "All regions"], ...regions.map(x => [x, x])], ""), cs = sel([["", "All configurations"], ...cfgs.map(x => [x, x])], ""), op = sel([["1", "Operating (CDU > 0)"], ["0", "All incl. closed / projects"]], "1");
      const ly = M.wrd_last_year;
      const K = [["refinery", "Refinery"], ["country", "Country"], ["region", "Region"], ["configuration", "Config"], ["CDU", "CDU", 1], ["VDU", "VDU", 1], ["FCC", "FCC", 1], ["Hydrocracking", "HCK", 1], ["Coking", "Coker", 1], ["Visbreaking/Thermal", "Visb.", 1], ["Reforming", "Reformer", 1], ["Alkylation", "Alky", 1], ["Resid desulph", "RDS", 1],
        ["Coker/CDU %", "Coker/CDU%", 1], ["FCC/CDU %", "FCC/CDU%", 1], [`crude run ${ly} kb/d`, `Run ${ly}`, 1], ["slate Light Sweet %", "LSw%", 1], ["slate Medium Sour %", "MSo%", 1], ["slate Heavy Sour %", "HSo%", 1], ["yield Gasoline %", "Gaso%", 1], ["yield Gasoil/Diesel %", "Diesel%", 1], ["yield Heavy Fuel Oil %", "HFO%", 1]];
      const table = el("table", { style: { borderCollapse: "collapse", fontSize: "11px", width: "100%" } });
      table.innerHTML = "<thead><tr>" + K.map(k => th(k[1], k[2]).replace("<th ", `<th data-k="${k[0]}" `)).join("") + "</tr></thead>";
      const tb = el("tbody"); table.appendChild(tb); const sc = scroll(520); sc.appendChild(table);
      const cnt = el("div", { style: { color: C.muted, fontSize: "11px", margin: "6px 0" } });
      const detail = el("div");
      const rows = refs.slice().sort((a, b) => (b.CDU || 0) - (a.CDU || 0));
      const render = () => {
        const f = q.value.trim().toLowerCase();
        const xs = rows.filter(r => (!rs.value || r.region === rs.value) && (!cs.value || r.configuration === cs.value) && (op.value === "0" || (r.CDU || 0) > 0) && (!f || [r.refinery, r.country, r.operator, r.city].join(" ").toLowerCase().includes(f)));
        const cdu = xs.reduce((a, r) => a + Math.max(r.CDU || 0, 0), 0);
        cnt.textContent = `${xs.length} refineries · CDU ${n(cdu, 0)} kb/cd${xs.length > 400 ? " · showing first 400, filter to narrow" : ""} · click a refinery for its units, slate and yields history`;
        tb.innerHTML = xs.slice(0, 400).map(r => `<tr data-id="${r.RefineryId}" style="border-bottom:1px solid #111a2c;cursor:pointer">` + K.map((k, i) => i < 4 ? td(esc(i === 0 ? String(r[k[0]] || "").split(" | ").slice(1).join(" | ") || r[k[0]] : r[k[0]] || "—"), 0, i ? C.muted : C.text, i === 0 ? "max-width:280px;overflow:hidden;text-overflow:ellipsis" : "") : td(r[k[0]] == null ? "" : n(r[k[0]], k[0].includes("%") ? 0 : 0), 1, k[0] === "CDU" ? C.text : C.muted, k[0] === "CDU" ? "font-weight:700" : "")).join("") + "</tr>").join("");
        tb.querySelectorAll("tr").forEach(tr => tr.addEventListener("click", () => showRef(+tr.dataset.id)));
      };
      sortable(table, rows, render);
      [q].forEach(x => x.addEventListener("input", render)); [rs, cs, op].forEach(x => x.addEventListener("change", render));
      async function showRef(id) {
        const r = refs.find(x => x.RefineryId === id); detail.innerHTML = `<div style="color:${C.muted};padding:10px">Loading ${esc(r.refinery)}…</div>`;
        const D = await (await fetch("/api/platts_data/refinery/" + id)).json();
        detail.innerHTML = "";
        const head = el("div", { style: { margin: "14px 0 8px", color: C.text, fontSize: "14px", fontWeight: "700" } }, `${r.refinery}`);
        detail.appendChild(head);
        detail.appendChild(note(`${r.configuration || "—"} · ${r.city || ""} ${r.state && r.state !== "Not applicable" ? r.state : ""} ${r.country} · operator ${r.operator || "—"} · owners: ${(D.owners || []).map(o => `${o.owner} ${n(o.PercentShare, 0)}%`).join(", ") || "—"}`));
        const g = el("div", { style: { display: "grid", gridTemplateColumns: "minmax(420px,1fr) minmax(420px,1fr)", gap: "14px", marginTop: "8px" } });
        const fk = Object.keys((D.units[0] || {})).find(k => k.startsWith("firm_changes")) || "firm";
        const ut = el("table", { style: { borderCollapse: "collapse", fontSize: "11.5px", width: "100%" } });
        ut.innerHTML = "<thead><tr>" + ["Process unit", "Operating kb/cd", "Firm changes to come", "Probable / less likely"].map((h, i) => th(h, i > 0)).join("") + "</tr></thead><tbody>" +
          D.units.sort((a, b) => b.operating_kbcd - a.operating_kbcd).map(u => `<tr style="border-bottom:1px solid #111a2c">${td(esc(u.unit))}${td(n(u.operating_kbcd, 1), 1, C.text, "font-weight:700")}${td(u[fk] ? sg(u[fk], 1) : "", 1, col(u[fk]))}${td(u.probable_or_less_likely_kbcd ? sg(u.probable_or_less_likely_kbcd, 1) : "", 1, C.muted)}</tr>`).join("") + "</tbody>";
        const us = scroll(380); us.appendChild(ut); g.appendChild(us);
        const d1 = chartDiv(185), d2 = chartDiv(185); g.appendChild(el("div", {}, [el("div", { style: { color: C.muted, fontSize: "11px" } }, "Crude slate, kb/d"), d1, el("div", { style: { color: C.muted, fontSize: "11px" } }, "Product output, kb/d"), d2]));
        detail.appendChild(g);
        const stack = (div, rows, keys) => plot(div, keys.map((k, i) => ({ x: rows.map(x => x.Year), y: rows.map(x => x[k]), name: k, type: "bar", marker: { color: PAL[i % PAL.length] } })), lay({ barmode: "stack", hovermode: "x unified", margin: { l: 45, r: 10, t: 5, b: 25 }, legend: { orientation: "v", x: 1.02, font: { size: 9 } } }));
        setTimeout(() => { stack(d1, D.slate, ["Light Sweet", "Light Sour", "Medium Sweet", "Medium Sour", "Heavy Sweet", "Heavy Sour"]); stack(d2, D.yields, ["LPG", "Naphtha", "Gasoline", "Kero/Jet", "Gasoil/Diesel", "Heavy Fuel Oil"]); }, 0);
        detail.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
      RC.removeChild(RC.lastChild);
      RC.appendChild(el("div", { style: { display: "flex", gap: "8px", marginBottom: "6px", flexWrap: "wrap" } }, [q, rs, cs, op]));
      RC.appendChild(sc); RC.appendChild(cnt); RC.appendChild(detail);
      RC.appendChild(note(`Capacity in kb/cd, owner shares summed. Operating = initial capacity + firm expansions + announced closures dated up to ${M.wrd_asof_yq || "now"}. Slate % = share of ${ly} crude runs by Platts quality bucket (light/medium/heavy × sweet/sour); yields % = share of ${ly} total product output.`));
      render();
    }
    {
      const cq = R.crude_quality || [];
      const q = inp("filter grade / region…", 220);
      const t = el("table", { style: { borderCollapse: "collapse", fontSize: "11.5px", width: "100%" } });
      const K = [["grade", "Grade"], ["api_gravity", "API°", 1], ["sulfur_pct", "Sulphur %", 1], ["density", "Density kg/m³", 1], ["regions", "Assessed in"], ["n_symbols", "Symbols", 1], ["example_symbol", "Example"]];
      t.innerHTML = "<thead><tr>" + K.map(k => th(k[1], k[2]).replace("<th ", `<th data-k="${k[0]}" `)).join("") + "</tr></thead>";
      const tb = el("tbody"); t.appendChild(tb); const sc = scroll(420); sc.appendChild(t);
      const rows = cq.slice();
      const render = () => { const f = q.value.trim().toLowerCase(); tb.innerHTML = rows.filter(r => !f || (r.grade + " " + r.regions).toLowerCase().includes(f)).map(r => `<tr style="border-bottom:1px solid #111a2c">${td(esc(r.grade))}${td(n(r.api_gravity, 1), 1)}${td(n(r.sulfur_pct, 2), 1, (r.sulfur_pct || 0) > 1 ? "#f97316" : C.text)}${td(n(r.density, 1), 1, C.muted)}${td(esc(r.regions), 0, C.muted, "max-width:340px;overflow:hidden;text-overflow:ellipsis")}${td(r.n_symbols, 1, C.muted)}${td(esc(r.example_symbol), 0, C.accent)}</tr>`).join(""); };
      sortable(t, rows, render); q.addEventListener("input", render);
      QC.removeChild(QC.lastChild);
      QC.appendChild(el("div", { style: { marginBottom: "6px" } }, [q])); QC.appendChild(sc);
      QC.appendChild(note(`${cq.length} grades. Full crude assays (distillation cuts, TAN, metals) are not available through our Platts API; this is the quality metadata Platts attaches to its crude assessments.`));
      render();
    }
  }

  async function renderEA(box, refresh) {
    box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading Energy Aspects data…</div>';
    let P;
    try {
      const r = await fetch("/api/ea" + (refresh ? "?refresh=1" : ""));
      if (!r.ok) throw new Error(await r.text());
      P = await r.json();
    } catch (e) { box.innerHTML = `<div style="color:#ef4444;padding:40px;">Failed to load Energy Aspects: ${e.message}</div>`; return; }
    await new Promise(res => loadPlotly(res));
    box.innerHTML = "";
    const M = P.meta, SR = P.series;
    const PAL = ["#38bdf8", "#f97316", "#22c55e", "#facc15", "#c084fc", "#f472b6", "#14b8a6", "#ef4444", "#a3a35a", "#94a3b8", "#818cf8", "#fb7185", "#4ade80", "#fde047"];
    const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const SC = { bbl: [1e-6, "mb"], kbbl: [1e-3, "mb"], kbbl_d: [1, "kb/d"], Mbbl_d: [1, "mb/d"], usd_bbl: [1, "$/bbl"], usd_t: [1, "$/t"], usd_gal: [1, "$/gal"], pct: [1, "%"], d: [1, "days"] };
    const unitOf = id => (SC[(M[id] || {}).unit] || [1, (M[id] || {}).unit || ""])[1];
    const k = id => (SC[(M[id] || {}).unit] || [1])[0];
    const lab = id => (M[id] || {}).label || id;
    const pts = (id, which) => { const s = SR[id]; if (!s || !s[which || "data"]) return []; const f = k(id); return Object.entries(s[which || "data"]).sort().map(([d, v]) => [d, v == null ? null : v * f]); };
    const val = (id, d, which) => { const s = SR[id]; const x = s && s[which || "data"] ? s[which || "data"][d] : null; return x == null ? null : x * k(id); };
    const rel = P.latest_release ? P.latest_release.slice(0, 10) : null;
    const m0 = (rel || new Date().toISOString()).slice(0, 7) + "-01";
    const addM = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); };
    const fmt = (v, u) => v == null ? "—" : Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(u === "mb/d" ? 2 : 1);
    const sg = (v, u) => v == null ? "—" : (v >= 0 ? "+" : "") + fmt(v, u);
    const colr = v => v == null || Math.abs(v) < 1e-9 ? C.muted : v > 0 ? "#4ade80" : v < 0 ? "#f87171" : C.text;
    const lastVal = (id, upto) => { const xs = pts(id).filter(p => p[1] != null && p[0] <= upto); return xs.length ? xs[xs.length - 1][1] : null; };
    const yavg = (id, y, which) => { const xs = pts(id, which).filter(p => p[0].startsWith(String(y)) && p[1] != null); return xs.length ? xs.reduce((a, p) => a + p[1], 0) / xs.length : null; };
    function plot(div, traces, layout) { try { Plotly.newPlot(div, traces, layout, { responsive: true, displayModeBar: false }); } catch (e) { div.innerHTML = `<div style="color:#ef4444;padding:12px">${e.message}</div>`; } }
    const chartDiv = h => el("div", { style: { width: "100%", height: (h || 360) + "px" } });
    const grid2 = () => el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(520px, 1fr))", gap: "14px" } });
    const note = t => el("div", { style: { color: C.muted, fontSize: "11px", marginTop: "6px", lineHeight: "1.5" } }, t);
    function lay(extra, unit) {
      return Object.assign({ paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", font: { color: C.muted, size: 11 }, showlegend: true, hovermode: "x unified",
        legend: { orientation: "h", y: -0.16, font: { size: 10 } }, margin: { l: 55, r: 20, t: 15, b: 55 },
        yaxis: { title: { text: unit || "" }, gridcolor: "#1e293b", zeroline: true, zerolinecolor: "#64748b" },
        xaxis: { gridcolor: "#1e293b", range: ["2025-01-01", "2027-12-31"] },
        shapes: [{ type: "line", xref: "x", yref: "paper", x0: m0, x1: m0, y0: 0, y1: 1, line: { color: "#64748b", dash: "dot", width: 1 } }] }, extra || {});
    }
    function lines(title, ids, opt) {
      opt = opt || {}; const d = chartDiv(opt.h); const c = card(title, d);
      const ok = ids.map(String).filter(id => SR[id]);
      const tr = [];
      ok.forEach((id, i) => {
        const p = pts(id), col = PAL[i % PAL.length], name = (opt.names && opt.names[ids.indexOf(Number(id))]) || lab(id);
        tr.push({ x: p.map(z => z[0]), y: p.map(z => z[1]), name, type: "scatter", mode: "lines", line: { color: col, width: 2 }, stackgroup: opt.stack ? "s" : undefined, hovertemplate: "%{y:.2f}<extra>" + esc(name) + "</extra>" });
        if (opt.prev !== false && !opt.stack && SR[id].prev) { const q = pts(id, "prev"); tr.push({ x: q.map(z => z[0]), y: q.map(z => z[1]), name: name + " (prev)", type: "scatter", mode: "lines", line: { color: col, width: 1, dash: "dot" }, showlegend: false, hovertemplate: "prev %{y:.2f}<extra>" + esc(name) + "</extra>" }); }
      });
      setTimeout(() => plot(d, tr, lay(opt.lay, opt.unit || (ok[0] ? unitOf(ok[0]) : ""))), 0);
      if (!ok.length) c.appendChild(note("No licensed data returned for these series."));
      return c;
    }
    function revTable(title, ids, months) {
      const ok = ids.map(String).filter(id => SR[id]);
      const ms = months || [0, 1, 2, 3, 6, 9, 12].map(n => addM(m0, n));
      const t = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12px" } });
      const th = (h, i) => `<th style="text-align:${i ? "right" : "left"};padding:5px 7px;color:${C.muted};border-bottom:1px solid ${C.border};font-weight:600">${h}</th>`;
      t.innerHTML = "<thead><tr>" + ["Series", "Unit", ...ms.map(m => new Date(m + "T00:00:00Z").toLocaleDateString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" }))].map(th).join("") + "</tr></thead>";
      const tb = el("tbody");
      ok.forEach(id => {
        const u = unitOf(id);
        const cells = ms.map(m => { const v = val(id, m), p = val(id, m, "prev"), dv = v != null && p != null ? v - p : null;
          return `<td style="text-align:right;padding:4px 7px;color:${C.text}">${fmt(v, u)}<div style="font-size:10px;color:${colr(dv)}">${dv == null ? "" : sg(dv, u)}</div></td>`; }).join("");
        tb.insertAdjacentHTML("beforeend", `<tr style="border-bottom:1px solid #111a2c"><td style="padding:4px 7px;color:${C.text}">${esc(lab(id))}</td><td style="padding:4px 7px;color:${C.muted}">${esc(u)}</td>${cells}</tr>`);
      });
      t.appendChild(tb); const w = el("div", { style: { overflowX: "auto" } }); w.appendChild(t);
      const c = card(title, w); c.appendChild(note("Latest EA release; small figure = change vs EA's previous release of the same series.")); return c;
    }
    function bars(title, items, unit) {
      const d = chartDiv(360); const c = card(title, d);
      setTimeout(() => plot(d, items.map((it, i) => ({ type: "bar", name: it.name, x: it.x, y: it.y, marker: { color: it.color || PAL[i % PAL.length] } })),
        lay({ barmode: "group", hovermode: "closest", shapes: [], xaxis: { tickangle: -35, tickfont: { size: 10 } }, margin: { l: 55, r: 20, t: 15, b: 100 } }, unit)), 0);
      return c;
    }
    const section = (t) => box.appendChild(el("div", { style: { fontSize: "13px", fontWeight: "800", color: C.gold, margin: "18px 0 8px", textTransform: "uppercase", letterSpacing: "1px" } }, t));
    const findIds = (sec, re) => ((P.sections.find(s => s.key === sec) || {}).ids || []).filter(id => re.test(lab(id)));

    // header
    const hdr = el("div", { style: { display: "flex", alignItems: "center", gap: "14px", marginBottom: "14px", flexWrap: "wrap" } });
    hdr.appendChild(el("div", { style: { fontSize: "20px", fontWeight: "800", color: C.amber } }, "📘 Energy Aspects"));
    const live = !P.error && !(P.errors || []).length;
    hdr.appendChild(el("span", { style: { fontSize: "11px", fontWeight: "700", padding: "3px 9px", borderRadius: "10px", background: live ? "rgba(16,185,129,0.15)" : "rgba(245,158,11,0.15)", color: live ? C.green : "#f59e0b" } }, live ? "● EA API live" : "○ partial / last pull"));
    const rb = el("button", { style: { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "6px", padding: "6px 12px", fontSize: "12px", cursor: "pointer" } }, "↻ Refresh from EA");
    rb.addEventListener("click", () => renderEA(box, true)); hdr.appendChild(rb);
    hdr.appendChild(el("span", { style: { color: C.muted, fontSize: "11px", marginLeft: "auto" } }, `Latest EA release ${P.latest_release ? P.latest_release.replace("T", " ") : "—"} UK · pulled ${P.generated_at ? P.generated_at.replace("T", " ").replace("Z", " UTC") : "—"} · ${Object.keys(SR).length} series`));
    box.appendChild(hdr);
    if (P.error || (P.errors || []).length) box.appendChild(el("div", { style: { color: "#f59e0b", fontSize: "12px", marginBottom: "10px" } }, [P.error, ...(P.errors || [])].filter(Boolean).join(" · ")));

    // read
    {
      const q = addM(m0, 1), q2 = addM(m0, 3);
      const L = [];
      const dated = val(3310, m0), datedP = val(3310, m0, "prev"), dq = val(3310, q2), dqP = val(3310, q2, "prev");
      L.push(`<b>Price deck:</b> Dated Brent ${fmt(dated)} $/bbl for ${m0.slice(0, 7)} (${sg(dated != null && datedP != null ? dated - datedP : null)} vs previous release), ${fmt(dq)} for ${q2.slice(0, 7)} (${sg(dq != null && dqP != null ? dq - dqP : null)}). WTI ${fmt(val(3311, m0))}, Dubai ${fmt(val(3312, m0))}, ULSD NWE ${fmt(val(3910, m0))} $/bbl.`);
      const sc = [m0, q, addM(m0, 2)].map(m => val(6471, m)), scP = [m0, q, addM(m0, 2)].map(m => val(6471, m, "prev"));
      const avg = a => a.filter(x => x != null).length ? a.filter(x => x != null).reduce((s, x) => s + x, 0) / a.filter(x => x != null).length : null;
      const s3 = avg(sc), s3p = avg(scP);
      L.push(`<b>Global liquids balance:</b> implied stock change ${sg(s3, "mb/d")} mb/d over the next 3 months (${sg(s3 != null && s3p != null ? s3 - s3p : null, "mb/d")} vs previous release; + = build). 2027 average ${sg(yavg(6471, 2027), "mb/d")} mb/d. Demand ${fmt(yavg(5214, 2026))} → ${fmt(yavg(5214, 2027))} kb/d (2026 → 2027), supply ${fmt(yavg(6769, 2026))} → ${fmt(yavg(6769, 2027))}.`);
      L.push(`<b>OPEC+:</b> actual spare capacity ${fmt(val(3306, m0))} kb/d (${fmt(val(3298, m0))}% of demand); Saudi spare ${fmt(val(3285, m0))}. Unplanned disruptions ${fmt(lastVal(114, m0))} kb/d worldwide (latest month).`);
      L.push(`<b>Europe diesel:</b> inventories ${fmt(val(11314, m0))} mb (${sg(val(11314, m0) != null && val(11314, m0, "prev") != null ? val(11314, m0) - val(11314, m0, "prev") : null)} vs previous), imports ${fmt(val(11283, m0))} kb/d, demand ${fmt(val(2067, m0))} kb/d.`);
      const d = el("div", { style: { color: C.text, fontSize: "13px", lineHeight: "1.7" } });
      d.innerHTML = L.map(x => `<div style="margin-bottom:4px">${x}</div>`).join("");
      box.appendChild(card("Read — what EA's latest release says", d));
    }

    section("1 · Price forecasts");
    let g = grid2();
    g.appendChild(lines("Crude price forecasts, $/bbl (dotted = previous release)", [3310, 3309, 3311, 3312, 3323, 3321]));
    g.appendChild(lines("Product price forecasts, $/bbl", [3910, 3911, 7250, 3920, 7248, 3915, 11955]));
    box.appendChild(g);
    box.appendChild(revTable("Price deck — latest vs previous release", [3310, 3309, 3311, 3312, 3323, 3321, 3322, 3910, 3911, 7250, 3920, 7248, 3921, 3915, 11955]));

    section("2 · Global crude & liquids balance");
    g = grid2();
    g.appendChild(lines("World liquids demand vs supply, kb/d", [5214, 6769]));
    g.appendChild(lines("Implied stock change, mb/d (+ = build)", [6471, 11234, 6470], { lay: { hovermode: "x unified" } }));
    box.appendChild(g);
    box.appendChild(revTable("Global balance — latest vs previous release", [5214, 6769, 14, 1063, 6471, 11234, 6470, 5239, 5240, 5269]));

    section("3 · Stocks & forward cover");
    g = grid2();
    g.appendChild(lines("Crude closing inventories by region (OilX nowcast), mb", findIds("stocks", /^crude oil closing inventories/), { prev: false, lay: { xaxis: { gridcolor: "#1e293b", range: ["2024-01-01", m0] } } }));
    g.appendChild(lines("Oil products closing inventories by region, mb", findIds("stocks", /^oil products closing inventories/), { prev: false, lay: { xaxis: { gridcolor: "#1e293b", range: ["2024-01-01", m0] } } }));
    g.appendChild(lines("OECD days of forward cover", findIds("stocks", /days of forward cover/), { prev: false, lay: { xaxis: { gridcolor: "#1e293b", range: ["2024-01-01", m0] } } }));
    g.appendChild(lines("Diesel closing inventories by region, mb", findIds("stocks", /^diesel closing inventories/), { prev: false, lay: { xaxis: { gridcolor: "#1e293b", range: ["2024-01-01", m0] } } }));
    box.appendChild(g);

    section("4 · US weekly product stock forecast (EA, 6 weeks ahead)");
    {
      const ids = (P.sections.find(s => s.key === "usweekly") || {}).ids || [];
      const inv = ids.filter(id => /closing inventories in United States/i.test(lab(id)));
      const pick = inv.length ? inv : ids.filter(id => /inventor|stock/i.test(lab(id))).slice(0, 8);
      g = grid2();
      g.appendChild(lines("US product inventories — weekly forecast", pick.slice(0, 8), { prev: false, lay: { xaxis: { gridcolor: "#1e293b", range: [addM(m0, -6), addM(m0, 2)] } } }));
      g.appendChild(lines("US refinery runs by PADD — weekly forecast, kb/d", ids.filter(id => /^refinery runs in PADD \d$/.test(lab(id))), { prev: false, lay: { xaxis: { gridcolor: "#1e293b", range: [addM(m0, -6), addM(m0, 2)] } } }));
      box.appendChild(g);
    }

    section("5 · OPEC+ quotas, spare capacity & disruptions");
    {
      const q = findIds("opec", /^crude oil production quota in OPEC\+: /);
      const prodBy = {}; findIds("opec", / OPEC crude production$/).forEach(id => { prodBy[lab(id).replace(" OPEC crude production", "")] = id; });
      const alias = { "United Arab Emirates": "UAE" };
      const rows = q.map(id => { const c = lab(id).replace("crude oil production quota in OPEC+: ", ""); const pid = prodBy[c] || prodBy[alias[c]]; return { c, quota: val(id, m0) ?? (pts(id).filter(p => p[1] != null).slice(-1)[0] || [])[1], prod: pid ? val(pid, m0) : null }; }).filter(r => r.quota != null && r.prod != null);
      g = grid2();
      g.appendChild(bars(`OPEC quota vs EA production forecast, ${m0.slice(0, 7)}, kb/d`, [{ name: "Quota", x: rows.map(r => r.c), y: rows.map(r => r.quota), color: "#64748b" }, { name: "EA production", x: rows.map(r => r.c), y: rows.map(r => r.prod), color: "#38bdf8" }, { name: "Over (+) / under (−)", x: rows.map(r => r.c), y: rows.map(r => r.prod - r.quota), color: "#f97316" }], "kb/d"));
      const sp = findIds("opec", /: spare crude production capacity$/);
      g.appendChild(bars(`Spare capacity by country, ${m0.slice(0, 7)}, kb/d`, [{ name: "Latest", x: sp.map(id => lab(id).split(":")[0]), y: sp.map(id => val(id, m0)) }, { name: "Previous release", x: sp.map(id => lab(id).split(":")[0]), y: sp.map(id => val(id, m0, "prev")), color: "#64748b" }], "kb/d"));
      g.appendChild(lines("Total OPEC+ spare capacity & world disruptions, kb/d", [3306, 3283, 114]));
      const dis = findIds("opec", /unplanned disruptions in (?!World)/).map(id => ({ id, v: lastVal(id, m0) })).filter(x => x.v).sort((a, b) => b.v - a.v).slice(0, 14);
      g.appendChild(bars(`Largest unplanned disruptions, latest month, kb/d`, [{ name: "Latest", x: dis.map(x => lab(x.id).replace("crude oil production unplanned disruptions in ", "")), y: dis.map(x => x.v) }, { name: "Previous release", x: dis.map(x => lab(x.id).replace("crude oil production unplanned disruptions in ", "")), y: dis.map(x => { const q = pts(x.id, "prev").filter(p => p[1] != null && p[0] <= m0); return q.length ? q[q.length - 1][1] : null; }), color: "#64748b" }], "kb/d"));
      box.appendChild(g);
    }

    section("6 · NWE/Med & Asia crude balances");
    g = grid2();
    g.appendChild(lines("NW Europe crude imports by origin, kb/d", findIds("regional", /^crude oil (pipeline )?imports to NW Europe from/), { stack: true }));
    g.appendChild(lines("Mediterranean crude imports by origin, kb/d", findIds("regional", /^crude oil imports to Mediterranean from/), { stack: true }));
    g.appendChild(lines("Asia Pacific crude imports by origin, kb/d", findIds("regional", /^crude oil (pipeline )?imports to Asia Pacific from/), { stack: true }));
    g.appendChild(lines("Refinery runs: NWE, Med, Asia, China, India, kb/d", [9051, 9072, 1671, 1655, 1657]));
    g.appendChild(lines("NWE and Med crude inventories, mb", [9058, 9077]));
    box.appendChild(g);

    section("7 · Product balances");
    g = grid2();
    g.appendChild(lines("Europe diesel: demand, supply, imports, exports, kb/d", [2067, 2081, 11283, 11282]));
    g.appendChild(lines("Europe diesel & jet inventories, mb", [11314, 583250, 19920]));
    g.appendChild(lines("Europe gasoline: end-user demand, supply, imports, exports, kb/d", [181243, 3051, 19917, 19918]));
    g.appendChild(lines("Europe jet/kero: demand, supply, imports, exports, kb/d", [2335, 2471, 13925, 13926]));
    box.appendChild(g);
    {
      const P4 = [["Diesel", 5224, 5221], ["Gasoline", 5236, 5233], ["Jet/kero", 2478, 2342], ["Fuel oil", 5230, 5227]];
      const t = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12px" } });
      const yrs = [2025, 2026, 2027];
      t.innerHTML = `<thead><tr>${["World, kb/d", ...yrs.map(y => y + " supply"), ...yrs.map(y => y + " demand"), ...yrs.map(y => y + " S−D")].map((h, i) => `<th style="text-align:${i ? "right" : "left"};padding:5px 7px;color:${C.muted};border-bottom:1px solid ${C.border}">${h}</th>`).join("")}</tr></thead>`;
      const tb = el("tbody");
      P4.forEach(([n, s, d]) => { const S = yrs.map(y => yavg(s, y)), D = yrs.map(y => yavg(d, y));
        tb.insertAdjacentHTML("beforeend", `<tr style="border-bottom:1px solid #111a2c"><td style="padding:4px 7px;color:${C.text}">${n}</td>${S.map(v => `<td style="text-align:right;padding:4px 7px">${fmt(v)}</td>`).join("")}${D.map(v => `<td style="text-align:right;padding:4px 7px">${fmt(v)}</td>`).join("")}${S.map((v, i) => { const x = v != null && D[i] != null ? v - D[i] : null; return `<td style="text-align:right;padding:4px 7px;color:${colr(x)}">${sg(x)}</td>`; }).join("")}</tr>`); });
      t.appendChild(tb); const c = card("Global product balances — annual averages (EA)", t);
      c.appendChild(note("Supply − demand is EA's regional supply minus demand summed to World; it is not a stock change (transfers, blending and statistical differences sit in between)."));
      box.appendChild(c);
    }
    box.appendChild(revTable("Product balances — latest vs previous release", [2067, 2081, 11283, 11282, 11314, 181243, 3051, 19920, 2335, 13925, 5221, 5224, 5233, 5236]));

    section("8 · Forward margins & freight");
    g = grid2();
    g.appendChild(lines("Daily forward crude refining margins (CDU/VDU), $/bbl", findIds("margins", /refining margins/), { lay: { xaxis: { gridcolor: "#1e293b", range: [addM(m0, -2), addM(m0, 3)] } } }));
    g.appendChild(lines("Dirty freight forecasts, $/t", findIds("margins", /^dirty freight/)));
    g.appendChild(lines("Clean freight forecasts, $/t", findIds("margins", /^clean freight/)));
    box.appendChild(g);

    // explorer
    {
      const wrap = el("div"); const sel = el("select", { style: { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "6px", padding: "5px 8px", fontSize: "12px", maxWidth: "100%" } });
      P.sections.forEach(s => { const og = el("optgroup"); og.setAttribute("label", s.title); s.ids.filter(id => SR[id]).forEach(id => og.appendChild(el("option", { value: String(id) }, lab(id) + " (" + unitOf(id) + ")"))); sel.appendChild(og); });
      const d = chartDiv(380); wrap.appendChild(sel); wrap.appendChild(d);
      const draw = () => { const id = sel.value; const p = pts(id), q = pts(id, "prev");
        plot(d, [{ x: p.map(z => z[0]), y: p.map(z => z[1]), name: "Latest " + ((SR[id] || {}).release || "").slice(0, 10), type: "scatter", mode: "lines", line: { color: "#38bdf8", width: 2 } },
          { x: q.map(z => z[0]), y: q.map(z => z[1]), name: "Previous " + ((SR[id] || {}).prev_release || "").slice(0, 10), type: "scatter", mode: "lines", line: { color: "#f97316", width: 1.5, dash: "dot" } }],
          lay({ xaxis: { gridcolor: "#1e293b" } }, unitOf(id))); };
      sel.addEventListener("change", draw); setTimeout(draw, 0);
      box.appendChild(card(`Series explorer — all ${Object.keys(SR).length} licensed series on this tab`, wrap));
    }
    box.appendChild(card("Source", note("Energy Aspects Data Service API (licensed to SOCAR). Forecast series are EA's latest release; dotted lines/small figures are EA's previous release of the same series. The vertical dotted line marks the current month. OilX-sourced inventories are nowcasts. Not licensed (not shown): refinery outages, quant paper balances/options, OilX flows/terminals/TankWatch, detailed refining margins, NGLs, biofuels.")));
  }

  async function renderCrudeDaily(box, refresh) {
    box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading Crude Daily Report from Kpler… (first pull takes ~15 s)</div>';
    let d;
    try {
      const r = await fetch("/api/crude_daily" + (refresh ? "?refresh=1" : ""));
      if (!r.ok) throw new Error(await r.text());
      d = await r.json();
    } catch (e) {
      box.innerHTML = `<div style="color:#ef4444;padding:40px;">Failed to load Crude Daily Report: ${e.message}</div>`;
      return;
    }
    box.innerHTML = "";
    const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const n0 = v => v == null ? "—" : Math.round(v).toLocaleString("en-US");
    const n1 = v => v == null ? "—" : v.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const mlab = ym => { const [y, m] = ym.split("-"); return ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][+m - 1] + "-" + y.slice(2); };
    const dlab = iso => new Date(iso + "T00:00:00Z").toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });
    function chg(v, f) {
      if (v == null) return '<span style="color:#7e8ba8">—</span>';
      const r = f === 1 ? Math.round(v * 10) / 10 : Math.round(v);
      if (r === 0) return `<span style="color:#cbd5e1">0 <span style="color:#eab308">▬</span></span>`;
      const t = (f === 1 ? n1(Math.abs(r)) : n0(Math.abs(r)));
      return r > 0 ? `<span style="color:#e8edf8">${t} <span style="color:#22c55e">▲</span></span>` : `<span style="color:#f87171">(${t}) <span style="color:#ef4444">▼</span></span>`;
    }
    function spark(vals, w, h) {
      w = w || 70; h = h || 18;
      const v = (vals || []).filter(x => x != null);
      if (v.length < 2) return "";
      const lo = Math.min(...v), hi = Math.max(...v), sp = hi - lo || 1;
      const pts = v.map((x, i) => `${(i / (v.length - 1) * (w - 2) + 1).toFixed(1)},${(h - 2 - (x - lo) / sp * (h - 4)).toFixed(1)}`).join(" ");
      return `<svg width="${w}" height="${h}" style="vertical-align:middle"><polyline points="${pts}" fill="none" stroke="#94a3b8" stroke-width="1.4"/></svg>`;
    }
    const TH = 'style="text-align:right;padding:4px 8px;color:#7e8ba8;font-weight:600;font-size:11px;border-bottom:1px solid #334155"';
    function rowStyle(kind) {
      if (kind === "total") return "font-weight:800;border-top:2px solid #64748b;background:rgba(148,163,184,0.06)";
      if (kind === "group") return "font-weight:800;background:rgba(148,163,184,0.10)";
      return "";
    }
    function countryTable(rows, m) {
      let h = `<table style="width:100%;border-collapse:collapse;font-size:12px;font-variant-numeric:tabular-nums"><thead><tr><th style="text-align:left;padding:4px 8px;color:#7e8ba8;font-size:11px;border-bottom:1px solid #334155">kb/d</th><th ${TH}>${esc(mlab(m))}</th><th ${TH}>vs M-1</th><th ${TH}>vs Y-1</th><th ${TH}>6M trend</th></tr></thead><tbody>`;
      rows.forEach(r => {
        const lab = r.indent ? `<i style="padding-left:14px;color:#cbd5e1">${esc(r.label)}</i>` : esc(r.label);
        h += `<tr style="${rowStyle(r.kind)}"><td style="padding:3px 8px;color:#e8edf8">${lab}</td><td style="padding:3px 8px;text-align:right;color:#e8edf8">${n0(r.m)}</td><td style="padding:3px 8px;text-align:right">${chg(r.mm)}</td><td style="padding:3px 8px;text-align:right">${chg(r.yy)}</td><td style="padding:3px 8px;text-align:right">${spark(r.trend)}</td></tr>`;
      });
      return h + "</tbody></table>";
    }
    const html = s => { const x = el("div"); x.innerHTML = s; return x; };
    const chartDiv = h => el("div", { style: { width: "100%", height: h + "px" } });
    const base = (extra) => Object.assign({ paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", font: { color: C.muted, size: 11 },
      margin: { l: 44, r: 44, t: 10, b: 40 }, legend: { orientation: "h", y: -0.18, font: { size: 10.5 } }, hovermode: "x unified",
      xaxis: { gridcolor: "#1e293b", color: C.muted }, yaxis: { gridcolor: "#1e293b", color: C.muted } }, extra || {});
    const plot = (div, tr, lay) => { try { Plotly.newPlot(div, tr, lay, { responsive: true, displayModeBar: false }); } catch (e) { div.innerHTML = `<div style="color:#ef4444">${e.message}</div>`; } };

    // header
    const hdr = el("div", { style: { display: "flex", alignItems: "center", gap: "14px", marginBottom: "14px", flexWrap: "wrap" } });
    hdr.appendChild(el("div", { style: { fontSize: "20px", fontWeight: "800", color: C.amber } }, "🛢️ Crude Daily Report"));
    const live = !d.stale && !(d.errors || []).length;
    hdr.appendChild(el("span", { style: { fontSize: "11px", fontWeight: "700", padding: "3px 9px", borderRadius: "10px", background: live ? "rgba(16,185,129,0.15)" : "rgba(234,179,8,0.15)", color: live ? C.green : "#eab308" } }, live ? "● Kpler live" : d.stale ? "○ cached, refreshing" : "◐ partial"));
    const rb = el("button", { style: { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "6px", padding: "6px 12px", fontSize: "12px", cursor: "pointer" } }, "↻ Refresh from Kpler");
    rb.addEventListener("click", () => renderCrudeDaily(box, true));
    hdr.appendChild(rb);
    hdr.appendChild(el("span", { style: { color: C.muted, fontSize: "11px", marginLeft: "auto" } }, `Crude/Co only · kb/d unless stated · pulled ${(d.generated_at || "").replace("T", " ").replace("Z", " UTC")}`));
    box.appendChild(hdr);
    (d.errors || []).forEach(e => box.appendChild(el("div", { style: { color: "#f59e0b", fontSize: "12px", marginBottom: "6px" } }, "Section unavailable — " + e)));
    if ((d.read || []).length) box.appendChild(card("Read", html(`<div style="color:#e8edf8;font-size:13px;line-height:1.65">${d.read.map(x => `<div style="margin-bottom:4px">• ${esc(x)}</div>`).join("")}</div>`)));

    const grid = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(560px, 1fr))", gap: "14px", alignItems: "start" } });
    const L = el("div"), R = el("div");
    grid.appendChild(L); grid.appendChild(R); box.appendChild(grid);
    const charts = [];

    // US weekly
    if (d.us_weekly) {
      const u = d.us_weekly, w = u.weeks, n = w.length;
      let h = `<table style="width:100%;border-collapse:collapse;font-size:12.5px;font-variant-numeric:tabular-nums"><thead><tr><th style="text-align:left;padding:4px 8px;color:#7e8ba8;font-size:11px;border-bottom:1px solid #334155">kb/d · EIA week</th><th ${TH}>W (p)<br>${dlab(w[n - 1])}</th><th ${TH}>W-1 (a)<br>${dlab(w[n - 2])}</th><th ${TH}>w/w</th><th ${TH}>6W trend</th></tr></thead><tbody>`;
      const PC = { "PADD 1": "#64748b", "PADD 2": "#94a3b8", "PADD 3": "#f97316", "PADD 5": "#cbd5e1" };
      u.rows.forEach(r => {
        if (r.label === "PADD 2" && !r.s.some(x => x)) return;
        const sw = PC[r.label] ? `<span style="display:inline-block;width:10px;height:10px;background:${PC[r.label]};margin-right:6px;border-radius:2px"></span>` : "";
        h += `<tr style="${r.kind === "total" ? "font-weight:800;border-top:1px solid #475569" : ""}"><td style="padding:4px 8px;color:#e8edf8">${sw}${esc(r.label)}</td><td style="padding:4px 8px;text-align:right;color:#e8edf8;font-size:${r.kind === "total" ? "15px" : "12.5px"}">${n0(r.s[n - 1])}</td><td style="padding:4px 8px;text-align:right;color:#cbd5e1">${n0(r.s[n - 2])}</td><td style="padding:4px 8px;text-align:right">${chg(r.s[n - 1] - r.s[n - 2])}</td><td style="padding:4px 8px;text-align:right">${spark(r.s.slice(-6))}</td></tr>`;
      });
      h += "</tbody></table>";
      if (u.us_bound_on_water) h += `<div style="color:#94a3b8;font-size:11.5px;margin-top:8px">US-bound crude on water: <b style="color:#e8edf8">${n1(u.us_bound_on_water.mb)} mb</b>, ${chg(u.us_bound_on_water.wow, 1)} mb w/w</div>`;
      h += `<div style="color:#64748b;font-size:10.5px;margin-top:4px">Seaborne arrivals/departures by Kpler (excludes Canadian pipeline imports), so not equal to EIA's weekly total. W (p) is the current, provisional week.</div>`;
      L.appendChild(card("US Weekly", html(h)));
    }

    // OPEC chart
    if (d.opec_chart) {
      const div = chartDiv(260), o = d.opec_chart;
      L.appendChild(card("OPEC exports · mb/d (incl. KRG)", div));
      charts.push(() => plot(div, [{ type: "bar", x: o.months.map(mlab), y: o.mbd, text: o.mbd.map(v => v == null ? "" : v.toFixed(2)), textposition: "outside", textangle: -90, cliponaxis: false,
        marker: { color: o.months.map((m, i) => i === o.months.length - 1 ? "#f97316" : "#64748b") }, hovertemplate: "%{x}: %{y:.2f} mb/d<extra></extra>" }],
        base({ showlegend: false, margin: { l: 36, r: 10, t: 30, b: 40 }, yaxis: { gridcolor: "#1e293b", color: C.muted, range: [Math.max(0, Math.min(...o.mbd) - 3), Math.max(...o.mbd) + 2.5] } })));
    }
    if (d.exports) L.appendChild(card(`Exports — ${mlab(d.month)}`, html(countryTable(d.exports, d.month) + '<div style="color:#64748b;font-size:10.5px;margin-top:6px">Group totals sum only the countries shown. Iraq = Basrah + KRG (Kirkuk ITP via Ceyhan); Kazakhstan = CPC Kazakhstan + KEBCO (inside Russia); Azerbaijan = Azeri BTC via Ceyhan.</div>')));

    // Mideast Gulf
    if (d.mideast_gulf) {
      const g = d.mideast_gulf, div = chartDiv(330);
      R.appendChild(card("Mideast Gulf & Gulf of Oman crude exports · mb/d (ex-Iran)", div));
      const ymax = Math.max(...g.hormuz.map((v, i) => v + g.goo_loadings[i]), g.prewar_avg || 0) * 1.08;
      charts.push(() => plot(div, [
        { type: "bar", name: "Loadings inside the Gulf (Hormuz transits)", x: g.days, y: g.hormuz, marker: { color: "#f87171" } },
        { type: "bar", name: "Gulf of Oman loadings (Fujairah + Oman)", x: g.days, y: g.goo_loadings, marker: { color: "#22c55e" } },
        { type: "scatter", mode: "markers", name: "Gulf of Oman net exports", x: g.days, y: g.goo_net, marker: { color: "#3b82f6", size: 5 } },
        { type: "scatter", mode: "lines", name: "Total, 7-day avg", x: g.days, y: g.ma7, line: { color: "#e8edf8", width: 2.5 } },
      ], base({ barmode: "stack", yaxis: { gridcolor: "#1e293b", color: C.muted, range: [Math.min(0, ...g.goo_net) * 1.1, ymax] },
        xaxis: { gridcolor: "#1e293b", color: C.muted, tickformat: "%d %b" },
        shapes: [
          { type: "rect", xref: "x", yref: "paper", x0: g.provisional_from, x1: g.days[g.days.length - 1], y0: 0, y1: 1, fillcolor: "rgba(148,163,184,0.10)", line: { width: 0 } },
          ...(g.prewar_avg ? [{ type: "line", xref: "paper", x0: 0, x1: 1, y0: g.prewar_avg, y1: g.prewar_avg, line: { color: "#94a3b8", dash: "dash", width: 1.5 } }] : [])],
        annotations: [
          ...(g.prewar_avg ? [{ xref: "paper", x: 0.01, y: g.prewar_avg, yanchor: "bottom", xanchor: "left", text: `Pre-war (Mar-25–Feb-26) avg ${g.prewar_avg.toFixed(1)}`, showarrow: false, font: { size: 10, color: "#cbd5e1" } }] : []),
          { xref: "x", yref: "paper", x: g.provisional_from, y: 1, xanchor: "left", yanchor: "top", text: "provisional (last 14 days)", showarrow: false, font: { size: 10, color: "#94a3b8" } }] })));
      R.lastChild.appendChild(el("div", { style: { color: "#64748b", fontSize: "10.5px", marginTop: "4px" } }, "Kpler crude/condensate only (our licence excludes DPP/CPP). Daily loadings are lumpy by cargo; the last 14 days revise as confirmations land."));
    }

    // Oil on water
    if (d.oil_on_water) {
      const o = d.oil_on_water;
      const COL = { "Mideast Gulf": "#1e3a5f", "GoO, Arabian, Red": "#3b5b8c", "MED Zone, Balt, Casp": "#94a3b8", "Indian Ocean": "#f472b6", "North Atlantic + Arctic": "#22c55e",
        "GoM + Caribs": "#f97316", "South Atlantic + WAF": "#dc2626", "Asia Pacific": "#a855f7", "Pacific Americas": "#84cc16", "Others": "#cbd5e1" };
      let h = `<table style="width:100%;border-collapse:collapse;font-size:12px;font-variant-numeric:tabular-nums"><thead><tr><th style="text-align:left;padding:4px 8px;color:#7e8ba8;font-size:11px;border-bottom:1px solid #334155">mb · ${dlab(o.date)}</th><th ${TH}>D</th><th ${TH}>vs D-1</th><th ${TH}>vs W-1</th><th ${TH}>vs M-1</th><th ${TH}>vs Y-1</th></tr></thead><tbody>`;
      o.table.forEach(r => {
        const sw = COL[r.label] ? `<span style="display:inline-block;width:10px;height:10px;background:${COL[r.label]};margin-right:6px;border-radius:2px"></span>` : r.kind === "fs" ? '<span style="display:inline-block;width:14px;height:2px;background:#e8edf8;margin-right:6px;vertical-align:middle"></span>' : "";
        h += `<tr style="${r.kind === "total" ? "font-weight:800;background:rgba(148,163,184,0.10)" : r.kind === "fs" ? "font-weight:700;border-top:1px solid #475569" : ""}"><td style="padding:3px 8px;color:#e8edf8">${sw}${esc(r.label)}</td><td style="padding:3px 8px;text-align:right;color:#e8edf8;font-size:${r.kind === "total" ? "15px" : "12px"}">${n0(r.d)}</td><td style="padding:3px 8px;text-align:right">${chg(r.d1)}</td><td style="padding:3px 8px;text-align:right">${chg(r.w1)}</td><td style="padding:3px 8px;text-align:right">${chg(r.m1)}</td><td style="padding:3px 8px;text-align:right">${chg(r.y1)}</td></tr>`;
      });
      h += "</tbody></table>";
      const wrap = html(h), div = chartDiv(300);
      wrap.appendChild(div);
      wrap.appendChild(el("div", { style: { color: "#64748b", fontSize: "10.5px", marginTop: "4px" } }, "Loaded crude/condensate tankers by current sea area (Kpler). Floating storage = loaded and stationary 7+ days, right axis."));
      R.appendChild(card("World Oil on Water", wrap));
      const ch = o.chart;
      const tr = Object.keys(ch.regions).map(n => ({ type: "scatter", mode: "lines", stackgroup: "w", name: n, x: ch.days, y: ch.regions[n], line: { width: 0 }, fillcolor: COL[n], hovertemplate: `${n}: %{y:.0f}<extra></extra>` }));
      tr.push({ type: "scatter", mode: "lines", name: "Floating storage (rhs)", x: ch.days, y: ch.floating, yaxis: "y2", line: { color: "#e8edf8", width: 1.6 } });
      charts.push(() => plot(div, tr, base({ showlegend: false, margin: { l: 44, r: 44, t: 6, b: 30 }, xaxis: { gridcolor: "#1e293b", color: C.muted, tickformat: "%b-%y" },
        yaxis: { gridcolor: "#1e293b", color: C.muted, title: { text: "mb", font: { size: 10 } } }, yaxis2: { overlaying: "y", side: "right", color: C.muted, showgrid: false, title: { text: "floating, mb", font: { size: 10 } } } })));
    }
    if (d.imports) R.appendChild(card(`Imports — ${mlab(d.month)}`, html(countryTable(d.imports, d.month) + '<div style="color:#64748b;font-size:10.5px;margin-top:6px">Seaborne crude/condensate imports; group totals sum only the countries shown.</div>')));
    loadPlotly(() => charts.forEach(f => f()));
  }

  async function renderCDiff(box, refresh) {
    box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading crude differentials from Platts…</div>';
    let blob;
    try {
      const r = await fetch("/api/crude_diffs" + (refresh ? "?refresh=1" : ""));
      if (!r.ok) throw new Error(await r.text());
      blob = await r.json();
    } catch (e) {
      box.innerHTML = `<div style="color:#ef4444;padding:40px;">Failed to load crude differentials: ${e.message}</div>`;
      return;
    }
    box.innerHTML = "";
    const groups = blob.groups || [];
    const COLS = {
      northsea: ["#3b82f6", "#f97316", "#93c5fd", "#22c55e", "#facc15", "#a3a35a", "#c084fc", "#f472b6", "#14b8a6", "#94a3b8", "#fb7185", "#a78bfa"],
      med: ["#38bdf8", "#f97316", "#bfdbfe", "#a3a35a", "#facc15", "#22c55e", "#818cf8", "#f472b6", "#ef4444", "#94a3b8", "#14b8a6"],
    };
    const YRCOL = { 2021: "#5b6577", 2022: "#64748b", 2023: "#0ea5e9", 2024: "#8b5cf6", 2025: "#ec4899", 2026: "#ffffff" };
    const f2 = v => v == null ? "—" : v.toFixed(2);
    const s2 = v => v == null ? "—" : (v >= 0 ? "+" : "") + v.toFixed(2);
    const col = v => v == null ? C.muted : v > 0 ? "#4ade80" : v < 0 ? "#f87171" : C.text;
    const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const dfmt = d => d ? new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }) : "—";
    function plot(div, traces, layout) { try { Plotly.newPlot(div, traces, layout, { responsive: true, displayModeBar: false }); } catch (e) { div.innerHTML = `<div style="color:#ef4444;padding:12px">${e.message}</div>`; } }
    function chartDiv(h) { return el("div", { style: { width: "100%", height: (h || 420) + "px" } }); }
    function addMonths(iso, m) { const d = new Date(iso + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + m); return d.toISOString().slice(0, 10); }
    function layout(title, x0, extra) {
      return Object.assign({
        title: { text: title, font: { color: C.text, size: 13 } },
        paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
        font: { color: C.muted, size: 11 }, showlegend: true, hovermode: "x unified",
        legend: { orientation: "h", y: -0.12, font: { size: 11 } },
        margin: { l: 50, r: 20, t: 40, b: 50 },
        yaxis: { title: { text: "$/bbl", font: { color: C.muted, size: 11 } }, gridcolor: "#1e293b", color: C.muted, zeroline: true, zerolinecolor: "#64748b" },
        xaxis: { gridcolor: "#1e293b", color: C.muted, tickfont: { size: 10 }, tickformat: "%b-%y", range: [x0, blob.as_of] },
      }, extra || {});
    }

    // ── header ──
    const hdr = el("div", { style: { display: "flex", alignItems: "center", gap: "14px", marginBottom: "16px", flexWrap: "wrap" } });
    hdr.appendChild(el("div", { style: { fontSize: "20px", fontWeight: "800", color: C.amber } }, "📉 Crude Differentials"));
    const live = blob.source === "platts" && !blob.error;
    hdr.appendChild(el("span", { style: { fontSize: "11px", fontWeight: "700", padding: "3px 9px", borderRadius: "10px", background: live ? "rgba(16,185,129,0.15)" : "rgba(239,68,68,0.15)", color: live ? C.green : C.red } }, live ? "● Platts live" : "○ last pull"));
    const rbtn = el("button", { style: { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "6px", padding: "6px 12px", fontSize: "12px", cursor: "pointer" } }, "↻ Refresh from Platts");
    rbtn.addEventListener("click", () => renderCDiff(box, true));
    hdr.appendChild(rbtn);
    const RANGES = [["3M", -3], ["6M", -6], ["Since Feb-26", "2026-02-01"], ["YTD", "ytd"], ["1Y", -12], ["2Y", -24], ["5Y", -60], ["All", "all"]];
    let x0 = "2026-02-01";
    const rsel = el("select", { style: { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "6px", padding: "5px 8px", fontSize: "12px" } });
    RANGES.forEach(([l]) => rsel.appendChild(el("option", { value: l }, l)));
    rsel.value = "Since Feb-26";
    hdr.appendChild(el("span", { style: { color: C.muted, fontSize: "12px" } }, "Chart range"));
    hdr.appendChild(rsel);
    hdr.appendChild(el("span", { style: { color: C.muted, fontSize: "11px", marginLeft: "auto" } }, "Latest assessment " + (blob.as_of || "—") + (blob.generated_at ? " · pulled " + blob.generated_at.replace("T", " ").replace("Z", " UTC") : "")));
    box.appendChild(hdr);
    if (blob.error) box.appendChild(el("div", { style: { color: "#f59e0b", fontSize: "12px", marginBottom: "10px" } }, blob.error));

    // ── read ──
    function read() {
      const parts = [];
      groups.forEach(g => {
        const gs = g.grades.filter(x => x.default && x.stats.status === "ok");
        if (!gs.length) return;
        const avgW = gs.reduce((a, x) => a + (x.stats.wow || 0), 0) / gs.length;
        const byW = [...gs].sort((a, b) => (a.stats.wow || 0) - (b.stats.wow || 0));
        const byV = [...gs].sort((a, b) => b.stats.value - a.stats.value);
        const by5 = [...gs].filter(x => x.stats.vs5y != null).sort((a, b) => b.stats.vs5y - a.stats.vs5y);
        const nm = x => `${x.name} ${s2(x.stats.value)}`;
        let t = `<b>${esc(g.short)}:</b> average ${s2(avgW)} $/bbl w/w. Strongest ${esc(nm(byV[0]))}, weakest ${esc(nm(byV[byV.length - 1]))}. ` +
          `Biggest w/w move ${esc(byW[0].name)} ${s2(byW[0].stats.wow)}` + (byW[byW.length - 1].stats.wow > 0 ? `, firmest ${esc(byW[byW.length - 1].name)} ${s2(byW[byW.length - 1].stats.wow)}` : "") + ". ";
        if (by5.length) t += `Most above the 5-year same-date average: ${esc(by5[0].name)} ${s2(by5[0].stats.vs5y)}; most below: ${esc(by5[by5.length - 1].name)} ${s2(by5[by5.length - 1].stats.vs5y)}.`;
        parts.push(t);
      });
      const find = n => { for (const g of groups) for (const x of g.grades) if (x.name === n) return x.stats; return null; };
      const fo = find("Forties"), cpc = find("CPC"), az = find("Azeri"), ur = find("Urals NWE"), mid = find("Midland CIF");
      const sp = [];
      if (fo && mid && fo.value != null && mid.value != null) sp.push(`Midland CIF − Forties ${s2(mid.value - fo.value)}`);
      if (fo && cpc && fo.value != null && cpc.value != null) sp.push(`CPC − Forties ${s2(cpc.value - fo.value)}`);
      if (az && cpc && az.value != null && cpc.value != null) sp.push(`Azeri − CPC ${s2(az.value - cpc.value)}`);
      if (fo && ur && fo.value != null && ur.value != null) sp.push(`Urals NWE − Forties ${s2(ur.value - fo.value)}`);
      if (sp.length) parts.push(`<b>Cross-grade spreads ($/bbl):</b> ${sp.join(" · ")}.`);
      const d = el("div", { style: { color: C.text, fontSize: "13px", lineHeight: "1.7" } });
      d.innerHTML = parts.map(p => `<div style="margin-bottom:4px">${p}</div>`).join("");
      return d;
    }
    box.appendChild(card("Read — physical crude diffs", read()));

    // ── charts (screenshot style) ──
    const cg = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(520px, 1fr))", gap: "14px" } });
    const charts = groups.map((g, gi) => {
      const d = chartDiv(440);
      cg.appendChild(card(`Fig. ${gi + 4}: ${g.name}, $/bbl`, d));
      return { g, d };
    });
    box.appendChild(cg);
    box.appendChild(el("div", { style: { color: C.muted, fontSize: "11px", margin: "-6px 0 14px 2px" } }, "Source: Platts (S&P Global Commodity Insights). Click a legend entry to hide/show a grade; greyed entries are extra grades off by default."));
    function drawCharts() {
      charts.forEach(({ g, d }) => {
        const traces = g.grades.map((x, i) => ({
          x: x.dates, y: x.values, name: x.name, type: "scatter", mode: "lines",
          line: { width: x.default ? 2 : 1.4, color: COLS[g.id][i % COLS[g.id].length] },
          visible: x.default ? true : "legendonly",
          hovertemplate: "%{y:.2f}<extra>" + x.name + "</extra>",
        }));
        const lo = x0 || (g.grades[0].dates || [])[0];
        let ymin = Infinity, ymax = -Infinity;
        g.grades.filter(x => x.default).forEach(x => x.dates.forEach((dt, i) => { if (dt >= lo) { ymin = Math.min(ymin, x.values[i]); ymax = Math.max(ymax, x.values[i]); } }));
        const pad = isFinite(ymin) ? Math.max(1, (ymax - ymin) * 0.06) : 0;
        const lay = layout("", lo);
        if (isFinite(ymin)) lay.yaxis.range = [ymin - pad, ymax + pad];
        plot(d, traces, lay);
      });
    }
    rsel.addEventListener("change", () => {
      const r = RANGES.find(z => z[0] === rsel.value)[1];
      x0 = typeof r === "number" ? addMonths(blob.as_of, r) : r === "ytd" ? blob.as_of.slice(0, 4) + "-01-01" : r === "all" ? null : r;
      drawCharts();
    });

    // ── tables ──
    function table(g) {
      const bd = "1px solid #24385a", HB = "#16325a", HB2 = "#0f2747";
      const cols = [["Last", "value"], ["d/d", "dod"], ["w/w", "wow"], ["m/m", "mom"], ["3m", "m3"], ["y/y", "yoy"], ["30d avg", "avg30"], ["YTD avg", "ytd_avg"], ["52w high", "hi52"], ["52w low", "lo52"], ["5y avg", "avg5y"], ["vs 5y", "vs5y"], ["5y %ile", "pctile5y"]];
      const chgKeys = new Set(["dod", "wow", "mom", "m3", "yoy", "vs5y"]);
      let h = '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:11.5px;color:' + C.text + ';min-width:1100px">';
      h += `<thead><tr style="background:${HB};color:#e2e8f0"><th style="padding:6px 8px;border:${bd};text-align:left">Grade</th><th style="padding:6px 8px;border:${bd};text-align:left">Platts symbol / basis</th>`;
      cols.forEach(c => { h += `<th style="padding:6px 8px;border:${bd};text-align:right">${c[0]}</th>`; });
      h += `</tr></thead><tbody>`;
      g.grades.forEach((x, i) => {
        const s = x.stats || {};
        const bg = x.default ? (i % 2 ? "#0b1424" : "#0f1d33") : "#0a111e";
        h += `<tr style="background:${bg};${x.default ? "" : "opacity:0.8"}">`;
        h += `<td style="padding:5px 8px;border:${bd};white-space:nowrap;font-weight:${x.default ? 700 : 400}"><span style="display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:6px;background:${COLS[g.id][i % COLS[g.id].length]}"></span>${esc(x.name)}</td>`;
        h += `<td style="padding:5px 8px;border:${bd};color:${C.muted};font-size:10.5px;white-space:nowrap"><code style="color:#93c5fd">${esc(x.symbol)}</code> ${esc(x.desc)}</td>`;
        if (s.status === "missing") { h += `<td colspan="${cols.length}" style="border:${bd};text-align:center;color:#f59e0b">no data from Platts</td></tr>`; return; }
        cols.forEach(([, k]) => {
          const v = s[k];
          let txt = k === "pctile5y" ? (v == null ? "—" : v + "%") : chgKeys.has(k) ? s2(v) : f2(v);
          let tip = "";
          if (k === "value") { tip = "Assessed " + s.date; if (s.status === "stale") txt += ` <span style="color:#f59e0b;font-size:10px">(${dfmt(s.date)})</span>`; }
          if (k === "hi52") tip = s.hi52_date; if (k === "lo52") tip = s.lo52_date;
          if (k === "vs5y" && s.five_n < 5 && v != null) txt += "<sup>†</sup>";
          const c = chgKeys.has(k) ? col(v) : k === "value" ? (v < 0 ? "#f87171" : "#e2e8f0") : C.text;
          h += `<td title="${esc(tip)}" style="padding:5px 8px;border:${bd};text-align:right;color:${c};${k === "value" ? "font-weight:700" : ""}">${txt}</td>`;
        });
        h += "</tr>";
      });
      h += "</tbody></table></div>";
      const w = el("div"); w.innerHTML = h; return w;
    }
    groups.forEach(g => box.appendChild(card(g.name + " — $/bbl", table(g))));
    const fy = blob.five_years || [];
    box.appendChild(el("div", { style: { color: C.muted, fontSize: "11px", lineHeight: "1.6", margin: "-4px 2px 14px" } },
      `Platts daily close assessments, live on every refresh (cached 30 min; ↻ forces a pull). North Sea grades are FOB vs the North Sea Dated strip; Midland CIF is CIF Rotterdam vs forward Dated. ` +
      `Med grades are vs the Med, BTC or CPC Dated strip as named. w/w, m/m, 3m and y/y compare with the last assessment on or before 7, 30, 91 and 365 days earlier. ` +
      `5y avg = average of the same date in ${fy[0]}–${fy[fy.length - 1]}; † fewer than 5 years of history. 5y %ile = rank of today's value in the last 5 years of daily assessments. Hover 52w high/low for dates.`));

    // ── seasonal view of one grade ──
    const sc = el("div");
    const gsel = el("select", { style: { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "6px", padding: "5px 8px", fontSize: "12px", marginBottom: "8px" } });
    groups.forEach(g => g.grades.forEach(x => gsel.appendChild(el("option", { value: x.symbol }, `${x.name} (${g.short})`))));
    const sd = chartDiv(380);
    sc.appendChild(gsel); sc.appendChild(sd);
    box.appendChild(card("Seasonal — one grade by year ($/bbl)", sc));
    function drawSeasonal() {
      let x = null; groups.forEach(g => g.grades.forEach(z => { if (z.symbol === gsel.value) x = z; }));
      if (!x) return;
      const byYr = {};
      x.dates.forEach((d, i) => { const y = +d.slice(0, 4); if (y >= 2021) (byYr[y] = byYr[y] || []).push(["2000-" + d.slice(5), x.values[i]]); });
      const tr = Object.keys(byYr).sort().map(y => ({ x: byYr[y].map(z => z[0]), y: byYr[y].map(z => z[1]), name: y, type: "scatter", mode: "lines",
        line: { width: +y >= 2026 ? 3 : +y >= 2024 ? 2 : 1.2, color: YRCOL[y] || "#64748b" }, hovertemplate: "%{y:.2f}<extra>" + y + "</extra>" }));
      const lay = layout(x.name + " — " + x.desc, null);
      lay.xaxis.tickformat = "%b"; lay.xaxis.range = ["2000-01-01", "2000-12-31"];
      plot(sd, tr, lay);
    }
    gsel.addEventListener("change", drawSeasonal);

    loadPlotly(() => { drawCharts(); drawSeasonal(); });
  }

  // ─── PRODUCT STOCKS TAB (weekly hub stocks, live from Platts: /api/product_stocks) ───
  // Regional summary (mmb, w/w, y/y, vs 2017–19), latest Platts stocks articles,
  // then per-hub detail: retrospective, stats table, history / seasonal / YoY charts.
  async function renderPS(box, refresh) {
    box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading Product Stocks from Platts…</div>';
    let blob;
    try {
      const r = await fetch("/api/product_stocks" + (refresh ? "?refresh=1" : ""));
      if (!r.ok) throw new Error(await r.text());
      blob = await r.json();
    } catch (e) {
      box.innerHTML = `<div style="color:#ef4444;padding:40px;">Failed to load Product Stocks: ${e.message}</div>`;
      return;
    }
    box.innerHTML = "";
    const regions = blob.regions || [];
    if (!regions.length) { box.innerHTML = '<div style="color:#94a3b8;padding:40px;">No data.</div>'; return; }

    const PAL = ["#22c55e", "#f59e0b", "#c084fc", "#38bdf8", "#ef4444", "#f9a8d4", "#94a3b8", "#14b8a6", "#f97316"];
    const YRCOL = { 2019: "#3f4a63", 2020: "#475569", 2021: "#5b6577", 2022: "#64748b", 2023: "#0ea5e9", 2024: "#8b5cf6", 2025: "#ec4899", 2026: "#ffffff" };
    const unitLbl = u => u === "kt" ? "kt" : "mmbbl";
    const fmt1 = v => v == null ? "—" : v.toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const signCol = v => v == null ? C.muted : v >= 0 ? C.green : C.red;
    const sfmt = v => v == null ? "—" : (v >= 0 ? "+" : "") + fmt1(v);
    const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

    function plot(div, traces, layout) { try { Plotly.newPlot(div, traces, layout, { responsive: true, displayModeBar: false }); } catch (e) { div.innerHTML = `<div style="color:#ef4444;padding:12px">${e.message}</div>`; } }
    function chartDiv(h) { return el("div", { style: { width: "100%", height: (h || 420) + "px" } }); }
    function baseLayout(title, yTitle, extra) {
      return Object.assign({
        title: { text: title, font: { color: C.text, size: 13 } },
        paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
        font: { color: C.muted, size: 11 }, showlegend: true,
        legend: { orientation: "h", y: -0.18, font: { size: 10 } },
        margin: { l: 64, r: 30, t: 40, b: 60 },
        yaxis: { title: { text: yTitle, font: { color: C.muted, size: 11 } }, gridcolor: "#1e293b", color: C.muted, separatethousands: true },
        xaxis: { gridcolor: "#1e293b", color: C.muted, tickfont: { size: 10 } },
      }, extra || {});
    }

    // stats over the last N points of a product (vs 2017–19 comes from the backend)
    function stats(p) {
      const pairs = p.dates.map((d, i) => [d, p.values[i]]).filter(x => x[1] != null);
      if (!pairs.length) return null;
      const n = pairs.length;
      const latest = pairs[n - 1][1], latestD = pairs[n - 1][0];
      const wow = n >= 2 ? latest - pairs[n - 2][1] : null;
      const w4 = n >= 5 ? latest - pairs[n - 5][1] : null;
      const yoy = p.stats && p.stats.yoy != null ? p.stats.yoy : (n >= 53 ? latest - pairs[n - 53][1] : null);
      const last52 = pairs.slice(-52).map(x => x[1]);
      const lo = Math.min(...last52), hi = Math.max(...last52);
      const win5 = pairs.slice(-260).map(x => x[1]).sort((a, b) => a - b);
      const pctile = win5.length ? Math.round(100 * win5.filter(v => v <= latest).length / win5.length) : null;
      const vs = p.stats ? p.stats.vs1719 : null, baseN = p.stats ? p.stats.base_n : 0;
      return { latest, latestD, wow, w4, yoy, lo, hi, pctile, vs, baseN };
    }

    function seasonal(p) {
      const byYr = {};
      p.dates.forEach((d, i) => {
        if (p.values[i] == null) return;
        const y = +d.slice(0, 4);
        (byYr[y] = byYr[y] || []).push(["2000-" + d.slice(5), p.values[i]]);
      });
      return Object.keys(byYr).sort().map(y => ({
        x: byYr[y].map(z => z[0]), y: byYr[y].map(z => z[1]), name: y,
        type: "scatter", mode: "lines",
        line: { width: (+y >= 2026 ? 3 : +y >= 2024 ? 2 : 1.2), color: YRCOL[y] || "#64748b" },
        opacity: (+y >= 2023 ? 1 : 0.5),
      }));
    }
    function rolling(vals, w) {
      return vals.map((_, i) => { const s = vals.slice(Math.max(0, i - w + 1), i + 1).filter(v => v != null); return s.length ? s.reduce((a, b) => a + b, 0) / s.length : null; });
    }
    function yoyW(dates, vals) {
      return vals.map((v, i) => (i >= 52 && v != null && vals[i - 52] != null) ? v - vals[i - 52] : null);
    }

    // ── header ──
    const hdr = el("div", { style: { display: "flex", alignItems: "center", gap: "14px", marginBottom: "16px", flexWrap: "wrap" } });
    hdr.appendChild(el("div", { style: { fontSize: "20px", fontWeight: "800", color: C.amber } }, "🛢️ Product Stocks"));
    const live = blob.source === "platts";
    hdr.appendChild(el("span", { style: { fontSize: "11px", fontWeight: "700", padding: "3px 9px", borderRadius: "10px", background: live ? "rgba(16,185,129,0.15)" : "rgba(239,68,68,0.15)", color: live ? C.green : C.red } }, live ? "● Platts live" : "○ static fallback"));
    const rbtn = el("button", { style: { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "6px", padding: "6px 12px", fontSize: "12px", cursor: "pointer" } }, "↻ Refresh from Platts");
    rbtn.addEventListener("click", () => renderPS(box, true));
    hdr.appendChild(rbtn);
    hdr.appendChild(el("span", { style: { color: C.muted, fontSize: "11px", marginLeft: "auto" } }, "Latest week " + (blob.as_of || "—") + (blob.generated_at ? " · pulled " + blob.generated_at.replace("T", " ").replace("Z", " UTC") : "")));
    box.appendChild(hdr);
    if (blob.error) box.appendChild(el("div", { style: { color: C.red, fontSize: "12px", marginBottom: "10px" } }, blob.error));

    // ── regional summary (mmb) ──
    const summ = blob.summary;
    const GROUPS = summ ? summ.groups : [];
    const REG_IDS = ["us", "ara", "singapore", "japan", "fujairah"];
    function summaryRead() {
      if (!summ) return null;
      const tot = summ.rows.find(r => r.id === "total");
      const bits = GROUPS.map(g => {
        const c = tot && tot.cells[g.id];
        if (!c || c.value == null) return null;
        return `${g.name} ${fmt1(c.value)} mmb (w/w ${sfmt(c.wow)}, y/y ${sfmt(c.yoy)}${c.vs1719 != null ? ", vs 2017–19 " + sfmt(c.vs1719) : ""})`;
      }).filter(Boolean);
      const defs = [];
      summ.rows.filter(r => REG_IDS.includes(r.id)).forEach(r => GROUPS.forEach(g => {
        const c = r.cells[g.id]; if (c && c.status === "ok" && c.vs1719 != null) defs.push([r.name + " " + g.name.toLowerCase(), c.vs1719]);
      }));
      defs.sort((a, b) => a[1] - b[1]);
      const wk = [];
      summ.rows.filter(r => REG_IDS.includes(r.id)).forEach(r => GROUPS.forEach(g => {
        const c = r.cells[g.id]; if (c && c.status === "ok" && c.wow != null) wk.push([r.name + " " + g.name.toLowerCase(), c.wow]);
      }));
      wk.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
      const w = el("div", { style: { color: C.text, fontSize: "13px", lineHeight: "1.7" } });
      w.innerHTML =
        `<div><b>Observable total (live hubs):</b> ${bits.join(" · ")}</div>` +
        `<div><b>Biggest moves this week:</b> ${wk.slice(0, 4).map(x => `${esc(x[0])} <span style="color:${signCol(x[1])}">${sfmt(x[1])}</span>`).join(" · ")}</div>` +
        `<div><b>Deepest deficits vs 2017–19:</b> ${defs.slice(0, 4).map(x => `${esc(x[0])} <span style="color:${signCol(x[1])}">${sfmt(x[1])}</span>`).join(" · ")}</div>`;
      return w;
    }

    function summaryTable() {
      const HB = "#16325c", HB2 = "#1d4170";
      const bd = "1px solid #24385a";
      let h = '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:11.5px;color:' + C.text + ';min-width:1050px">';
      h += `<thead><tr style="background:${HB};color:#e2e8f0"><th style="padding:6px 8px;border:${bd}"></th>`;
      GROUPS.forEach(g => { h += `<th colspan="4" style="padding:6px 8px;border:${bd};text-align:center">${g.name}</th>`; });
      h += `</tr><tr style="background:${HB2};color:#cbd5e1">`;
      h += `<th style="padding:5px 8px;border:${bd};text-align:left"></th>`;
      GROUPS.forEach(() => ["mmb", "w-o-w", "y-o-y", "vs 2017-19 av"].forEach(c => { h += `<th style="padding:5px 8px;border:${bd};text-align:right;font-weight:600">${c}</th>`; }));
      h += "</tr></thead><tbody>";
      summ.rows.forEach(r => {
        const isTot = r.kind === "total", isReg = r.kind === "region", isSpr = r.kind === "spr";
        const bg = isTot ? (r.id === "total" ? "#1d3a63" : "#152a49") : isSpr ? "#1d4170" : isReg ? "#0f1d33" : "#0b1424";
        const ind = r.kind === "sub" ? 18 : r.kind === "subsub" ? 30 : 8;
        const nameStyle = (isReg || isTot || isSpr) ? "font-weight:800;color:#e2e8f0" : r.kind === "subsub" ? "font-style:italic;color:" + C.muted : "color:#cbd5e1";
        h += `<tr style="background:${bg}"><td style="padding:5px 8px 5px ${ind}px;border:${bd};text-align:left;white-space:nowrap;${nameStyle}">${esc(r.name)}${isTot && r.members ? "" : ""}</td>`;
        GROUPS.forEach(g => {
          const c = r.cells[g.id];
          if (!c) { h += `<td colspan="4" style="border:${bd}"></td>`; return; }
          if (c.status === "na") { h += `<td colspan="4" title="${esc(c.note)}" style="border:${bd};text-align:center;color:${C.muted};font-size:10.5px">n/a</td>`; return; }
          if (c.status === "stale" || c.status === "missing") {
            const t = c.status === "stale" ? "Platts series stopped " + c.last : "No data from Platts";
            h += `<td colspan="4" title="${esc(t + " (" + (c.symbols || []).join(", ") + ")")}" style="border:${bd};text-align:center;color:#f59e0b;font-size:10.5px">${c.status === "stale" ? "stale since " + esc(c.last) : "no data"}</td>`; return;
          }
          const partial = c.vs1719 != null && c.base_n < 3;
          const w = isTot || isReg || isSpr ? "font-weight:700;" : "";
          const tip = esc((c.symbols || []).join(" + ") + (c.included ? "Includes: " + c.included.join(", ") : "") + " · latest week " + c.date);
          h += `<td title="${tip}" style="padding:5px 8px;border:${bd};text-align:right;${w}">${fmt1(c.value)}</td>`;
          ["wow", "yoy", "vs1719"].forEach(k => {
            const v = c[k];
            h += `<td style="padding:5px 8px;border:${bd};text-align:right;color:${v == null ? C.muted : v < 0 ? "#f87171" : "#e2e8f0"}">${v == null ? "" : sfmt(v)}${k === "vs1719" && partial ? "<sup>†</sup>" : ""}</td>`;
          });
        });
        h += "</tr>";
      });
      h += "</tbody></table></div>";
      const tot = summ.rows.find(r => r.id === "total");
      const incl = {};
      const rname = id => (summ.rows.find(r => r.id === id) || {}).name || id;
      GROUPS.forEach(g => { const c = tot && tot.cells[g.id]; if (c && c.included) incl[g.name] = c.included.map(rname).join(", "); });
      const f = summ.bbl_per_t || {};
      h += `<div style="color:${C.muted};font-size:11px;line-height:1.6;margin-top:10px">` +
        `Live from Platts on every refresh (cached 30 min; ↻ forces a pull). US = EIA WPSR; middle distillates = distillate fuel oil + jet/kero; crude = commercial ex-SPR ex-lease. ` +
        `ARA (Insights Global, kt) converted to mmb at ${f.gasoline} bbl/t gasoline, ${f.naphtha} naphtha, ${f.gasoil} gasoil, ${f.jet} jet, ${f.fueloil} fuel oil. ` +
        `y-o-y and vs 2017-19 av compare the latest week with the last report on or before the same calendar date a year earlier / in 2017, 2018 and 2019 (FGE convention). ` +
        `<sup>†</sup> Fewer than 3 base years in Platts history (ARA starts 2019, so ARA and totals that include it are vs 2019 only). ` +
        `Japan products: Platts' PAJ product series stopped on 21 Mar 2026, so Japan is crude-only and excluded from product totals. ` +
        `Totals sum only live hubs — ${Object.entries(incl).map(([k, v]) => k + ": " + v).join("; ")}. Hover a cell for symbols.</div>`;
      const w = el("div"); w.innerHTML = h; return w;
    }

    function fgeCheck(t) {
      const FL = { value: "level", wow: "w-o-w", yoy: "y-o-y", vs1719: "vs 2017-19" };
      const gname = id => (GROUPS.find(g => g.id === id) || {}).name || id;
      let n = 0, ok = 0; const miss = [], gaps = [];
      Object.entries(t.rows).forEach(([rid, vals]) => {
        const r = summ.rows.find(x => x.id === rid);
        (t.groups || []).forEach((g, gi) => {
          const f = vals[gi]; if (!f) return;
          const c = r && r.cells[g];
          const lbl = (r ? r.name : rid) + " " + gname(g).toLowerCase();
          if (!c || c.status !== "ok") { gaps.push(lbl + (c && c.status === "stale" ? " (Platts stale since " + c.last + ")" : " (not on Platts)")); return; }
          t.fields.forEach((k, ki) => {
            const fv = f[ki], ov = c[k]; if (fv == null || ov == null) return;
            n++; const d = ov - fv;
            if (Math.abs(d) <= 0.15) ok++; else miss.push({ lbl, k, fv, ov, d, tot: r.kind === "total" });
          });
        });
      });
      const real = miss.filter(m => !m.tot), tots = miss.filter(m => m.tot);
      const line = m => `<tr><td style="padding:3px 8px">${esc(m.lbl)}</td><td style="padding:3px 8px;color:${C.muted}">${FL[m.k]}</td>` +
        `<td style="padding:3px 8px;text-align:right">${sfmt(m.fv)}</td><td style="padding:3px 8px;text-align:right">${sfmt(m.ov)}</td>` +
        `<td style="padding:3px 8px;text-align:right;color:${C.amber}">${sfmt(m.d)}</td></tr>`;
      const w = el("div", { style: { color: C.text, fontSize: "12.5px", lineHeight: "1.6" } });
      w.innerHTML = `<div style="font-size:10.5px;color:${C.muted}">${esc(t.source)}</div>` +
        `<div style="margin:6px 0"><b style="color:${ok === n ? "#22c55e" : C.amber}">${ok} of ${n}</b> comparable figures match within ±0.15 mmb (FGE rounds to 0.1).</div>` +
        (real.length ? `<div style="margin-top:6px"><b>Hub-level differences</b></div><table style="border-collapse:collapse;font-size:11.5px"><tr style="color:${C.muted}"><td style="padding:3px 8px"></td><td></td><td style="padding:3px 8px;text-align:right">FGE</td><td style="padding:3px 8px;text-align:right">Ours</td><td style="padding:3px 8px;text-align:right">Δ</td></tr>${real.map(line).join("")}</table>` : `<div>Every hub-level level, w-o-w, y-o-y and vs 2017-19 figure matches.</div>`) +
        (gaps.length ? `<div style="margin-top:8px"><b>In FGE, missing from our feed:</b> ${gaps.map(esc).join("; ")}.</div>` : "") +
        (tots.length ? `<div style="margin-top:6px;color:${C.muted}">Totals differ on ${tots.length} figures only because our totals exclude the hubs above.</div>` : "");
      return w;
    }

    const top = el("div");
    box.appendChild(top);
    if (summ) {
      const rd = summaryRead();
      if (rd) top.appendChild(card("Read — global observable stocks", rd));
      top.appendChild(card("Regional oil stocks — mmb, w-o-w, y-o-y, vs 2017-19 average", summaryTable()));
      const cg = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(420px, 1fr))", gap: "14px" } });
      const dVs = chartDiv(360), dW = chartDiv(360);
      cg.appendChild(card("vs 2017-19 average by hub (mmb)", dVs));
      cg.appendChild(card("Week-on-week change by hub (mmb)", dW));
      top.appendChild(cg);
      const hubRows = summ.rows.filter(r => REG_IDS.includes(r.id));
      const GCOL = { light: "#22c55e", middle: "#38bdf8", fo: "#f59e0b", crude: "#c084fc" };
      const traces = k => GROUPS.map(g => ({
        x: hubRows.map(r => r.name), name: g.name, type: "bar", marker: { color: GCOL[g.id] },
        y: hubRows.map(r => { const c = r.cells[g.id]; return c && c.status === "ok" ? c[k] : null; }),
        hovertemplate: "%{x} " + g.name + ": %{y:+.1f} mmb<extra></extra>",
      }));
      loadPlotly(() => {
        plot(dVs, traces("vs1719"), baseLayout("Latest minus 2017-19 same-week average", "mmb", { barmode: "group" }));
        plot(dW, traces("wow"), baseLayout("Latest week change", "mmb", { barmode: "group" }));
      });
    }

    // ── latest articles (Platts live + research note on file) ──
    const newsBox = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(420px, 1fr))", gap: "14px" } });
    top.appendChild(newsBox);
    (async () => {
      let nb;
      try { const r = await fetch("/api/product_stocks/news" + (refresh ? "?refresh=1" : "")); if (!r.ok) throw new Error(await r.text()); nb = await r.json(); }
      catch (e) { newsBox.appendChild(card("Latest stocks articles — Platts", `Failed to load: ${e.message}`)); return; }
      const arts = nb.articles || [];
      const a = el("div", { style: { maxHeight: "520px", overflowY: "auto" } });
      a.innerHTML = arts.length ? arts.map(x => `<div style="padding:9px 0;border-bottom:1px solid ${C.border}">` +
        `<div style="font-size:10.5px;color:${C.muted}">${esc((x.updated || "").slice(0, 16).replace("T", " "))} UTC</div>` +
        `<a href="${esc(x.url)}" target="_blank" rel="noopener" style="color:${C.text};font-weight:700;font-size:13px;text-decoration:none">${esc(x.headline)}</a>` +
        (x.lead ? `<div style="color:#cbd5e1;font-size:12px;line-height:1.55;margin-top:4px">${esc(x.lead)}</div>` : "") + "</div>").join("")
        : `<div style="color:${C.muted}">${nb.error ? "Platts news unavailable: " + esc(nb.error) : "No stocks articles found."}</div>`;
      newsBox.appendChild(card("Latest stocks articles — Platts (live)", a));
      if (nb.note) {
        const n = nb.note, d = el("div", { style: { color: C.text, fontSize: "12.5px", lineHeight: "1.6" } });
        d.innerHTML = `<div style="font-size:10.5px;color:${C.muted}">${esc(n.source)} · ${esc(n.date)}</div>` +
          `<div style="font-weight:800;font-size:13.5px;margin:4px 0 8px">${esc(n.title)}</div>` +
          `<ul style="margin:0;padding-left:18px">${(n.points || []).map(p => `<li style="margin-bottom:4px">${esc(p)}</li>`).join("")}</ul>` +
          (n.trade ? `<div style="margin-top:8px;color:${C.amber}"><b>Trade read:</b> ${esc(n.trade)}</div>` : "");
        newsBox.appendChild(card("Latest research note — stocks", d));
        if (n.table && summ) newsBox.appendChild(card(`Cross-check — ${n.source} table (${n.table.date}) vs our Platts feed`, fgeCheck(n.table)));
      }
    })();

    // ── hub detail ──
    const hrow = el("div", { style: { display: "flex", alignItems: "center", gap: "10px", margin: "18px 0 12px" } });
    hrow.appendChild(el("div", { style: { fontSize: "15px", fontWeight: "800", color: C.amber } }, "Hub detail"));
    const sel = el("select", { style: { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "6px", padding: "7px 14px", fontSize: "13px", fontWeight: "600" } });
    regions.forEach(rg => { const o = document.createElement("option"); o.value = rg.id; o.textContent = rg.name; sel.appendChild(o); });
    hrow.appendChild(sel);
    box.appendChild(hrow);

    const view = el("div");
    box.appendChild(view);

    function latestTable(rg) {
      let h = '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:11.5px;color:' + C.text + '">';
      h += '<thead><tr style="background:#111a2e;color:' + C.amber + '">';
      ["Product", "Symbol", "Latest (" + unitLbl(rg.unit) + ")", "As of", "WoW", "4-wk Δ", "YoY", "vs 2017-19", "52w low", "52w high", "5y %ile"].forEach((c, i) => {
        h += `<th style="padding:7px 9px;text-align:${i < 2 ? "left" : "right"};border:1px solid ${C.border}">${c}</th>`;
      });
      h += "</tr></thead><tbody>";
      rg.products.forEach((p, ri) => {
        const s = stats(p); if (!s) return;
        const bg = ri % 2 ? "#0f172a" : C.card;
        const td = (v, st) => `<td style="padding:5px 9px;border:1px solid ${C.border};text-align:right;${st || ""}">${v}</td>`;
        h += `<tr style="background:${bg};${p.stale ? "opacity:0.55" : ""}">`;
        h += `<td style="padding:5px 9px;border:1px solid ${C.border};text-align:left">${esc(p.name)}${p.stale ? ' <span style="color:#f59e0b;font-size:10px">stale</span>' : ""}</td>`;
        h += `<td title="${esc(p.description)}" style="padding:5px 9px;border:1px solid ${C.border};text-align:left;color:${C.muted};font-family:monospace">${esc(p.symbol)}</td>`;
        h += td(fmt1(s.latest), "font-weight:700") + td(s.latestD, "color:" + (p.stale ? "#f59e0b" : C.muted));
        h += td(sfmt(s.wow), "color:" + signCol(s.wow)) + td(sfmt(s.w4), "color:" + signCol(s.w4)) + td(sfmt(s.yoy), "color:" + signCol(s.yoy));
        h += td(sfmt(s.vs) + (s.vs != null && s.baseN < 3 ? "<sup>†</sup>" : ""), "color:" + signCol(s.vs));
        h += td(fmt1(s.lo), "color:" + C.muted) + td(fmt1(s.hi), "color:" + C.muted) + td(s.pctile == null ? "—" : s.pctile + "%");
        h += "</tr>";
      });
      h += "</tbody></table></div>";
      const notes = [];
      if (rg.source) notes.push("Source: " + rg.source + " (Platts API).");
      if (rg.stale && rg.stale.length) notes.push("Stale on Platts: " + rg.stale.join("; ") + ".");
      if (rg.unavailable && rg.unavailable.length) notes.push("No data: " + rg.unavailable.join(", ") + ".");
      if (rg.products.some(p => p.stats && p.stats.vs1719 != null && p.stats.base_n < 3)) notes.push("† vs 2017-19 uses fewer than 3 base years (history starts later).");
      h += `<div style="color:${C.muted};font-size:11px;margin-top:8px;line-height:1.6">${esc(notes.join(" "))}</div>`;
      const w = el("div"); w.innerHTML = h; return w;
    }

    function render(rg) {
      view.innerHTML = "";
      const u = unitLbl(rg.unit);
      view.appendChild(card("Retrospective — " + rg.name + " stocks", rg.analysis));
      view.appendChild(card("Latest figures & stats", latestTable(rg)));
      const dC = chartDiv(460);
      view.appendChild(card(rg.name + " stocks history (weekly)", dC));
      plot(dC, rg.products.map((p, i) => ({
        x: p.dates, y: p.values, name: p.name, type: "scatter", mode: "lines",
        line: { width: 1.8, color: PAL[i % PAL.length] }, connectgaps: false,
        hovertemplate: "%{x}<br>" + p.name + ": %{y:,.1f} " + u + "<extra></extra>",
      })), baseLayout(rg.name + " — all series", u));

      const drow = el("div", { style: { display: "flex", alignItems: "center", gap: "10px", margin: "6px 0 12px" } });
      drow.appendChild(el("span", { style: { color: C.muted, fontSize: "12px" } }, "Product detail:"));
      const psel = el("select", { style: { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "6px", padding: "6px 12px", fontSize: "12px" } });
      rg.products.forEach(p => { const o = document.createElement("option"); o.value = p.name; o.textContent = p.name + (p.stale ? " (stale)" : ""); psel.appendChild(o); });
      drow.appendChild(psel);
      view.appendChild(drow);

      const dHist = chartDiv(380); view.appendChild(card("Product history & 4-week average", dHist));
      const dSeas = chartDiv(400); view.appendChild(card("Seasonal — weekly stocks by year", dSeas));
      const dYoy = chartDiv(320); view.appendChild(card("Year-on-year change", dYoy));

      function drawDetail() {
        const p = rg.products.find(z => z.name === psel.value) || rg.products[0];
        plot(dHist, [
          { x: p.dates, y: p.values, name: p.name, type: "scatter", mode: "lines", line: { width: 1.5, color: "#334155" }, connectgaps: false },
          { x: p.dates, y: rolling(p.values, 4), name: "4-wk avg", type: "scatter", mode: "lines", line: { width: 2.5, color: C.amber }, connectgaps: false },
        ], baseLayout(p.name + " — history", u));
        plot(dSeas, seasonal(p), baseLayout(p.name + " — seasonal (year overlay)", u, { xaxis: { tickformat: "%b", gridcolor: "#1e293b", color: C.muted }, hovermode: "closest" }));
        plot(dYoy, [{ x: p.dates, y: yoyW(p.dates, p.values), name: "YoY Δ", type: "bar", marker: { color: yoyW(p.dates, p.values).map(v => v == null ? "#334155" : v >= 0 ? C.green : C.red) } }], baseLayout(p.name + " — YoY change", u));
      }
      psel.addEventListener("change", drawDetail);
      drawDetail();
    }

    sel.addEventListener("change", () => { const rg = regions.find(z => z.id === sel.value); if (rg) loadPlotly(() => render(rg)); });
    loadPlotly(() => render(regions[0]));
  }


  // ─── PRICE MONITOR TAB (/api/pricemon, pushed by the Bloomberg bridge) ───
  // Every quote in bloomberg_oil_pricing_history.xlsx: live price, changes,
  // range and percentile vs history, plus cross-relationship charts.
  // ---------------- DESK TERMINAL: one dense live screen over every feed ----------------
  async function renderDeskTerm(box) {
    await new Promise(res => loadPlotly(res));
    const isN = v => typeof v === "number" && isFinite(v);
    const ex = v => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const f = (v, d = 2) => isN(v) ? v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—";
    const sg = (v, d = 2) => isN(v) ? (v >= 0 ? "+" : "") + f(v, d) : "—";
    const T = { mut: "#5f7090", text: "#d7e3f4", g: "#22e39a", r: "#ff4d6a", c: "#38d9ff", a: "#ffb020", p: "#a78bfa", b: "#3b82f6" };
    const col = v => !isN(v) ? T.mut : v > 0 ? T.g : v < 0 ? T.r : T.mut;
    const pcol = p => !isN(p) ? T.mut : p >= 90 ? T.r : p >= 75 ? T.a : p <= 10 ? T.c : p <= 25 ? T.b : T.text;
    const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const lab = m => /^\d{4}-\d{2}$/.test(m) ? MON[+m.slice(5, 7) - 1] + "-" + m.slice(2, 4) : m;
    const ageS = iso => {
      if (!iso) return null; const s = String(iso);
      const t = Date.parse(s.length <= 10 || /Z$|[+-]\d\d:?\d\d$/.test(s) ? s : s + "Z");
      return isFinite(t) ? Math.max(0, (Date.now() - t) / 1000) : null;
    };
    const ageTxt = s => !isN(s) ? "—" : s < 90 ? Math.round(s) + "s" : s < 5400 ? Math.round(s / 60) + "m" : s < 172800 ? (s / 3600).toFixed(1) + "h" : (s / 86400).toFixed(1) + "d";
    const FEEDS = {
      pm: ["/api/pricemon", 15], cot: ["/api/cot_strategy", 60], nsea: ["/api/nsea/board", 30], oi: ["/api/oivol", 300],
      cd: ["/api/crude_diffs", 600], hz: ["/api/signal/hormuz", 900], out: ["/api/outages", 1800],
      mp: ["/api/money_positioning", 1800], pos: ["/api/positioning/live", 300],
    };
    const st = box._dt || (box._dt = { D: {}, at: {}, err: {}, prev: {}, built: false });
    const q = id => box.querySelector("#dt-" + id);

    if (!document.getElementById("dt-style")) {
      const s = document.createElement("style"); s.id = "dt-style";
      s.textContent = `
.dt{font-family:'JetBrains Mono','SFMono-Regular',Menlo,Consolas,monospace;color:#d7e3f4;background:#03060c;margin:-22px -26px;padding:10px 12px 24px;min-height:100%}
.dt-top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px;flex-wrap:wrap}
.dt-brand{font-size:13px;font-weight:800;letter-spacing:2px}.dt-brand .lg{color:#38d9ff;text-shadow:0 0 10px #38d9ff}
.dt-badges{display:flex;gap:6px;flex-wrap:wrap}.dt-clock{font-size:12px;color:#8fa3c4;font-variant-numeric:tabular-nums}
.dt-grid{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:8px}
.dt-p{background:#060b14;border:1px solid #13203a;border-radius:4px;padding:8px 10px;min-width:0;position:relative;overflow:hidden}
.dt-p:before{content:"";position:absolute;left:0;right:0;top:0;height:1px;background:linear-gradient(90deg,transparent,#38d9ff66,transparent)}
.dt-h{display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:10px;letter-spacing:1.3px;text-transform:uppercase;color:#e6eefb;margin-bottom:6px;font-weight:700}
.dt-h b:before{content:"■ ";color:#38d9ff;font-size:8px}
.dt-tag{font-size:9px;padding:1px 6px;border:1px solid #1b2a47;border-radius:2px;color:#5f7090;letter-spacing:.6px;white-space:nowrap;font-weight:500;text-transform:none}
.dt-tag.ok{color:#22e39a;border-color:#22e39a55}.dt-tag.warn{color:#ffb020;border-color:#ffb02055}.dt-tag.bad{color:#ff4d6a;border-color:#ff4d6a66}
.dt-sub{font-size:10px;color:#8fa3c4;margin-bottom:4px;min-height:13px;white-space:normal}
.dt table{width:100%;border-collapse:collapse;font-size:10.5px;font-variant-numeric:tabular-nums}
.dt td,.dt th{padding:2px 4px;white-space:nowrap;text-align:right}
.dt th{color:#5f7090;font-weight:500;font-size:9px;letter-spacing:.8px;text-transform:uppercase;border-bottom:1px solid #13203a}
.dt td:first-child,.dt th:first-child{text-align:left;overflow:hidden;text-overflow:ellipsis;max-width:190px}
.dt tr:hover td{background:#0b1424}.dt tr.grp td{color:#38d9ff;font-size:9px;letter-spacing:1px;padding-top:5px}
.dt-mut{color:#5f7090}
.dt-tape{display:flex;gap:16px;overflow-x:auto;white-space:nowrap;font-size:11px;padding:6px 10px;border:1px solid #13203a;background:#050a12;border-radius:4px;margin-bottom:8px;font-variant-numeric:tabular-nums}
.dt-q{display:inline-flex;gap:5px;align-items:baseline;padding:0 3px;border-radius:2px}.dt-q i{font-style:normal;color:#5f7090;font-size:9.5px}
.dt-flash{animation:dtf 1.4s ease-out}@keyframes dtf{0%{background:#38d9ff55}100%{background:transparent}}
.dt-snap{padding:4px 0 8px;border-bottom:1px dashed #13203a;margin-bottom:6px;font-size:10.5px;line-height:1.5}
.dt-big{font-size:26px;font-weight:800;letter-spacing:.5px;line-height:1.15;display:inline-block;padding:0 3px;border-radius:2px}
.dt-log{max-height:520px;overflow:auto}.dt-log div{font-size:10.5px;line-height:1.5;white-space:normal;margin-bottom:3px}
.dt-log .k{display:inline-block;min-width:40px;padding:0 4px;margin-right:6px;font-size:9px;border-radius:2px;text-align:center;font-weight:800}
.dt-scroll{max-height:300px;overflow:auto}
.dt-rng{position:relative;display:inline-block;width:80px;height:8px;background:#0f1a2e;border-radius:2px;vertical-align:middle}
.dt-rng span{position:absolute;top:-2px;width:3px;height:12px;border-radius:1px}
.dt-sc{display:inline-block;min-width:24px;text-align:center;font-weight:800;border-radius:2px;padding:0 3px}
@media (max-width:1350px){.dt-grid>.dt-p{grid-column:span 6 !important}}
@media (max-width:820px){.dt-grid>.dt-p{grid-column:span 12 !important}}`;
      document.head.appendChild(s);
    }

    function build() {
      const P = (id, title, span, h) => `<div class="dt-p" style="grid-column:span ${span}"><div class="dt-h"><b>${title}</b><span id="dt-${id}-tag" class="dt-tag"></span></div>` +
        (h ? `<div id="dt-${id}-sub" class="dt-sub"></div><div id="dt-${id}-c" style="height:${h}px"></div>` : `<div id="dt-${id}-b"><span class="dt-mut">loading…</span></div>`) + `</div>`;
      box.innerHTML = `<div class="dt">
<div class="dt-top"><div class="dt-brand"><span class="lg">◆</span> SOCAR <span class="dt-mut">//</span> DESK TERMINAL <span class="dt-tag">crude · products · flows · positioning</span></div><div id="dt-badges" class="dt-badges"></div><div id="dt-clock" class="dt-clock"></div></div>
<div id="dt-tape" class="dt-tape"><span class="dt-mut">connecting to feeds…</span></div>
<div class="dt-grid">
${P("snap", "Brent // WTI", 3)}${P("mat", "Curve percentile matrix · 1Y", 5, 250)}${P("radar", "Trend radar · 50 MA signals", 4, 250)}
${P("ladder", "Score ladder · most stretched vs 1Y", 5)}${P("osc", "Edge oscillator · spread z vs 60d", 4, 250)}${P("nsea", "WTI → NSEA arb $/bbl", 3)}
${P("flow", "Fund flow model · k lots/wk", 5, 230)}${P("tier", "Tier drivers · last 5 weeks", 3, 230)}${P("oi", "OI / volume regime · 1w", 4)}
${P("diff", "Crude diffs vs Dated · 52w range", 4)}${P("hz", "Hormuz exits · 7d MA mb/d", 4, 260)}${P("log", "Desk log · numbers → verdict → trade", 4)}
</div></div>`;
      st.built = true;
      if (!st.clock) st.clock = setInterval(() => {
        const c = q("clock"); if (!c) return; const d = new Date();
        c.textContent = d.toISOString().slice(11, 19) + " UTC · " + new Date(d.getTime() + 4 * 3600e3).toISOString().slice(11, 16) + " DXB";
      }, 1000);
    }

    async function pull(k) {
      try { const r = await fetch(FEEDS[k][0]); if (!r.ok) throw new Error("HTTP " + r.status); st.D[k] = await r.json(); st.err[k] = null; }
      catch (e) { st.err[k] = e.message; }
      st.at[k] = Date.now();
    }
    async function cycle(force) {
      if (st.busy) return; st.busy = true;
      try {
        const now = Date.now();
        const due = Object.keys(FEEDS).filter(k => force || !st.at[k] || now - st.at[k] >= FEEDS[k][1] * 1000);
        if (due.length) { await Promise.all(due.map(pull)); render(); }
      } finally { st.busy = false; }
    }

    const L = extra => Object.assign({
      paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", uirevision: "dt",
      font: { family: "JetBrains Mono, Menlo, Consolas, monospace", color: T.mut, size: 9.5 },
      margin: { l: 36, r: 8, t: 6, b: 24 }, showlegend: false,
      xaxis: { gridcolor: "#0f1a2e", zerolinecolor: "#1b2a47", tickfont: { size: 9 } },
      yaxis: { gridcolor: "#0f1a2e", zerolinecolor: "#1b2a47", tickfont: { size: 9 } },
      hoverlabel: { bgcolor: "#0b1424", bordercolor: "#38d9ff", font: { family: "JetBrains Mono, Menlo, monospace", size: 10, color: T.text } },
    }, extra || {});
    const plot = (id, tr, lay) => { const d = q(id + "-c"); if (!d) return; Plotly.react(d, tr, L(lay), { responsive: true, displayModeBar: false }); };
    const tag = (id, txt, cls) => { const t = q(id + "-tag"); if (t) { t.textContent = txt || ""; t.className = "dt-tag" + (cls ? " " + cls : ""); } };
    const ageCls = (s, ok, warn) => !isN(s) ? "bad" : s <= ok ? "ok" : s <= warn ? "warn" : "bad";
    const none = (id, why) => { const b = q(id + "-b") || q(id + "-sub"); if (b) b.innerHTML = `<span class="dt-mut">${ex(why)}</span>`; };
    const spark = (a, w = 80, h = 16) => {
      const b = a.filter(isN); if (b.length < 2) return "";
      const lo = Math.min(...b), hi = Math.max(...b), rg = hi - lo || 1;
      const pts = a.map((v, i) => isN(v) ? `${(i / (a.length - 1) * w).toFixed(1)},${(h - 1 - (v - lo) / rg * (h - 2)).toFixed(1)}` : null).filter(Boolean).join(" ");
      return `<svg width="${w}" height="${h}" style="vertical-align:middle"><polyline points="${pts}" fill="none" stroke="${b[b.length - 1] >= b[0] ? T.g : T.r}" stroke-width="1.2"/></svg>`;
    };

    // Bloomberg Price Monitor helpers (same conventions as the Price Monitor tab)
    function pmCtx() {
      const D = st.D.pm; if (!D || !D.series || !D.series.length) return null;
      const V = D.values, dates = D.dates, N = dates.length, by = {}; D.series.forEach(s => by[s.key] = s);
      const today = (D.generated || "").slice(0, 10);
      const lastIdx = k => { const a = V[k] || []; for (let i = a.length - 1; i >= 0; i--) if (isN(a[i])) return i; return -1; };
      const live = k => { const s = by[k]; if (!s) return null; if (isN(s.live)) return s.live; const i = lastIdx(k); return i >= 0 ? V[k][i] : null; };
      const ago = (k, n) => { const i = lastIdx(k); if (i < 0) return null; const j = i - (today && dates[i] < today ? n - 1 : n); return j >= 0 && isN(V[k][j]) ? V[k][j] : null; };
      const win = (k, n = 252) => (V[k] || []).slice(Math.max(0, N - n)).filter(isN);
      const pct = (k, n = 252) => { const a = win(k, n), v = live(k); return a.length && isN(v) ? 100 * a.filter(x => x <= v).length / a.length : null; };
      const z = (k, n = 252) => {
        const a = win(k, n), v = live(k); if (a.length < 5 || !isN(v)) return null;
        const m = a.reduce((p, r) => p + r, 0) / a.length, s = Math.sqrt(a.reduce((p, r) => p + (r - m) ** 2, 0) / (a.length - 1));
        return s ? (v - m) / s : null;
      };
      const d = (k, n) => { const v = live(k), o = ago(k, n); return isN(v) && isN(o) ? v - o : null; };
      const idx = {}; dates.forEach((x, i) => idx[x] = i);
      return { D, V, dates, N, by, live, d, pct, z, win, idx };
    }

    function rBadges(X) {
      const now = st.D, B = [];
      const add = (n, s, cls) => B.push(`<span class="dt-tag ${cls}">${ex(n)} ${ex(s)}</span>`);
      const pa = X ? (isN(X.D.age_seconds) ? X.D.age_seconds + (Date.now() - st.at.pm) / 1000 : ageS(X.D.generated)) : null;
      add("BBG", X ? ageTxt(pa) : "off", X ? ageCls(pa, 180, 900) : "bad");
      const ns = now.nsea && now.nsea.sources; const pv = ns && ns.pvm ? ageS(ns.pvm.mtime) : null;
      add("K:/PVM", ageTxt(pv), ageCls(pv, 7200, 86400));
      const cot = now.cot; add("COT", cot ? cot.asof || "—" : "off", cot ? ageCls(ageS(cot.uploaded), 8 * 86400, 15 * 86400) : "bad");
      const oa = now.oi ? ageS(now.oi.generated) : null; add("OI/VOL", ageTxt(oa), ageCls(oa, 900, 86400));
      const ca = now.cd ? ageS(now.cd.as_of) : null; add("PLATTS", now.cd ? now.cd.as_of : "off", ageCls(ca, 3 * 86400, 6 * 86400));
      const ha = now.hz ? ageS(now.hz.end) : null; add("SIGNAL", now.hz ? now.hz.end : "off", ageCls(ha, 3 * 86400, 7 * 86400));
      const po = now.pos ? now.pos.stale_seconds : null; add("CTA LVLS", ageTxt(po), ageCls(po, 900, 86400));
      const err = Object.keys(st.err).filter(k => st.err[k]); if (err.length) add("ERR", err.join(","), "bad");
      q("badges").innerHTML = B.join("");
    }

    function rTape(X) {
      const t = q("tape"); if (!X) { t.innerHTML = `<span class="dt-mut">No Bloomberg feed. Start run_bridge.bat on the Bloomberg PC.</span>`; return; }
      const items = [["CO1", "BRENT"], ["CL1", "WTI"], ["DAT1", "DUBAI"], ["CO1 - CO2", "BRT M1/M2"], ["CL1 - CL2", "WTI M1/M2"], ["CL2 - CO1", "WTI-BRT"], ["CO1 - DAT3", "EFS"],
        ["FDBSM1", "DFL"], ["HO1", "HO"], ["XB1", "RBOB"], ["QS1", "GASOIL"], ["QSCO1", "GO CRK"], ["HOCL1", "HO CRK"], ["XBCL1", "RB CRK"], ["FJNBM1", "JET CRK"], ["TZT1", "TTF"]];
      t.innerHTML = items.filter(([k]) => X.by[k]).map(([k, n]) => {
        const v = X.live(k), d1 = X.d(k, 1), p = X.pct(k), fl = isN(st.prev[k]) && isN(v) && st.prev[k] !== v;
        return `<span class="dt-q${fl ? " dt-flash" : ""}"><i>${n}</i><b>${f(v, Math.abs(v) >= 1000 ? 0 : 2)}</b><span style="color:${col(d1)}">${sg(d1)}</span><i style="color:${pcol(p)}">p${isN(p) ? Math.round(p) : "—"}</i></span>`;
      }).join("");
      items.forEach(([k]) => { if (X.by[k]) st.prev[k] = X.live(k); });
    }

    function rSnap(X) {
      const b = q("snap-b"); if (!X) return none("snap", "No Bloomberg feed.");
      const big = (k, name) => {
        const v = X.live(k), d1 = X.d(k, 1), d5 = X.d(k, 5), p = X.pct(k), z = X.z(k), fl = isN(st.prev["big" + k]) && st.prev["big" + k] !== v;
        st.prev["big" + k] = v;
        return `<div class="dt-snap"><div class="dt-mut">${name} · ${ex((X.by[k] || {}).month || "")}</div><div class="dt-big${fl ? " dt-flash" : ""}">${f(v)}</div>
<div><span style="color:${col(d1)}">${sg(d1)} d/d</span> · <span style="color:${col(d5)}">${sg(d5)} w/w</span></div>
<div class="dt-mut">1Y pct <b style="color:${pcol(p)}">${isN(p) ? Math.round(p) : "—"}</b> · z <b style="color:${T.text}">${sg(z, 1)}</b> · range ${f(Math.min(...X.win(k)))}–${f(Math.max(...X.win(k)))}</div></div>`;
      };
      const rows = [["CO1 - CO2", "Brent M1/M2"], ["CL1 - CL2", "WTI M1/M2"], ["CL2 - CO1", "WTI-Brent"], ["CO1 - DAT3", "EFS"], ["FDBSM1", "DFL M1"], ["QSCO1", "Gasoil crack"], ["HOCL1", "HO crack"]];
      b.innerHTML = big("CO1", "BRENT") + big("CL1", "WTI") + `<table><tr><th>Spread</th><th>Live</th><th>w/w</th><th>pct</th></tr>` +
        rows.filter(([k]) => X.by[k]).map(([k, n]) => { const p = X.pct(k); return `<tr><td>${n}</td><td>${f(X.live(k))}</td><td style="color:${col(X.d(k, 5))}">${sg(X.d(k, 5))}</td><td style="color:${pcol(p)}">${isN(p) ? Math.round(p) : "—"}</td></tr>`; }).join("") + `</table>`;
      tag("snap", "live " + ageTxt(isN(X.D.age_seconds) ? X.D.age_seconds : ageS(X.D.generated)), ageCls(X.D.age_seconds, 180, 900));
    }

    function rMatrix(X) {
      if (!X) return none("mat", "No Bloomberg feed.");
      const G = [["WTI (NYMEX)", "WTI"], ["Brent (ICE)", "Brent"], ["Dubai swap", "Dubai"], ["Brent/Dubai swap", "Brt/Dub"], ["DFL (Dated to frontline)", "DFL"], ["Heating oil (NYMEX)", "HO"],
        ["RBOB (NYMEX)", "RBOB"], ["Gasoil (ICE)", "Gasoil"], ["Gasoil crack v Brent", "GO crk"], ["Heating oil crack v WTI", "HO crk"], ["RBOB crack v WTI", "RB crk"], ["EBOB-Brent", "EBOB crk"], ["Jet CIF NWE-Brent", "Jet crk"]];
      const byG = {}; X.D.series.forEach(s => (byG[s.group] = byG[s.group] || []).push(s));
      const rows = G.filter(([g]) => byG[g]).reverse();
      const zz = [], tt = [], hv = [];
      rows.forEach(([g]) => {
        const ss = byG[g].slice(0, 6); const zr = [], tr = [], hr = [];
        for (let i = 0; i < 6; i++) {
          const s = ss[i]; const p = s ? X.pct(s.key) : null; zr.push(p); tr.push(s && isN(X.live(s.key)) ? f(X.live(s.key)) : "");
          hr.push(s ? `${s.label}<br>live ${f(X.live(s.key))} · 1Y pct ${isN(p) ? Math.round(p) : "—"} · w/w ${sg(X.d(s.key, 5))}` : "");
        }
        zz.push(zr); tt.push(tr); hv.push(hr);
      });
      plot("mat", [{ type: "heatmap", z: zz, x: ["M1", "M2", "M3", "M4", "M5", "M6"], y: rows.map(r => r[1]), text: tt, customdata: hv, texttemplate: "%{text}", textfont: { size: 9, color: "#e6eefb" },
        hovertemplate: "%{customdata}<extra></extra>", zmin: 0, zmax: 100, xgap: 2, ygap: 2, showscale: false,
        colorscale: [[0, "#0891b2"], [0.15, "#1e3a8a"], [0.35, "#111827"], [0.65, "#111827"], [0.85, "#9a3412"], [1, "#e11d48"]] }],
        { margin: { l: 58, r: 4, t: 4, b: 20 }, xaxis: { side: "bottom", tickfont: { size: 9 }, showgrid: false, zeroline: false }, yaxis: { tickfont: { size: 9 }, showgrid: false, zeroline: false } });
      q("mat-sub").innerHTML = `cell = live price · colour = percentile of 1Y range · <span style="color:${T.c}">cyan cheap</span> / <span style="color:${T.r}">red rich</span>`;
      tag("mat", X.N + " rows");
    }

    function cotState(C, mkt) {
      const lv = C.live && C.live[mkt]; const px = lv && isN(lv.price) ? lv.price : (C.pull && C.pull[mkt] || {}).price;
      const fk = mkt === "brent" ? "bflip" : "wflip"; const fl = (C.signals || []).map(s => s[fk]).filter(isN);
      if (!isN(px) || !fl.length) return null;
      const long = fl.filter(v => px > v).length, below = fl.filter(v => v < px), above = fl.filter(v => v > px);
      return { px, long, n: fl.length, dn: below.length ? Math.max(...below) : null, up: above.length ? Math.min(...above) : null, quote: lv ? lv.quote : "workbook" };
    }

    function rRadar() {
      const C = st.D.cot; if (!C || !C.signals) return none("radar", "No COT strategy workbook loaded.");
      const sig = C.signals, th = s => s.lb / 255 * 360;
      const tr = [{ type: "scatterpolar", r: Array(73).fill(1.1), theta: [...Array(73).keys()].map(i => i * 5), mode: "lines", line: { color: "#334155", dash: "dot", width: 1 }, hoverinfo: "skip", showlegend: false }];
      [["brent", "b1", "bflip", T.c, "Brent"], ["wti", "w1", "wflip", T.a, "WTI"]].forEach(([m, k, fk, c, n]) => {
        const S = cotState(C, m); const px = S ? S.px : null;
        tr.push({ type: "scatterpolar", name: n, r: sig.map(s => s[k] + 1.1), theta: sig.map(th), mode: "lines+markers", line: { color: c, width: 1.5, shape: "spline" }, fill: "toself", fillcolor: c + "14",
          marker: { size: 6, color: sig.map(s => isN(px) && isN(s[fk]) ? (px > s[fk] ? T.g : T.r) : "#64748b"), line: { color: c, width: 1 } },
          customdata: sig.map(s => [s.lb, s[k], s[fk], s.tier]), hovertemplate: n + " %{customdata[0]}d MA · %{customdata[3]}<br>signal %{customdata[1]:.2f} · flips at %{customdata[2]:.2f}<extra></extra>" });
      });
      plot("radar", tr, { showlegend: true, legend: { orientation: "h", x: 0, y: -0.02, font: { size: 9, color: T.text } }, margin: { l: 20, r: 20, t: 10, b: 20 },
        polar: { bgcolor: "rgba(0,0,0,0)", radialaxis: { range: [0, 2.2], showticklabels: false, gridcolor: "#0f1a2e", linecolor: "#13203a" },
          angularaxis: { rotation: 90, direction: "clockwise", gridcolor: "#13203a", linecolor: "#1b2a47", tickvals: [5, 20, 60, 120, 250].map(v => v / 255 * 360), ticktext: ["5d", "20d", "60d", "120d", "250d"], tickfont: { size: 9 } } } });
      const line = m => { const S = cotState(C, m); return S ? `<b style="color:${m === "brent" ? T.c : T.a}">${m === "brent" ? "BRENT" : "WTI"}</b> ${S.long}/${S.n} long @ ${f(S.px)} · ↓${f(S.dn)} ↑${f(S.up)}` : ""; };
      q("radar-sub").innerHTML = line("brent") + "<br>" + line("wti") + ` <span class="dt-mut">· dot = long/short at live price; ring = zero signal</span>`;
      tag("radar", "wb " + (C.asof || ""), ageCls(ageS(C.uploaded), 8 * 86400, 15 * 86400));
    }

    function rLadder(X) {
      const b = q("ladder-b"); if (!X) return none("ladder", "No Bloomberg feed.");
      const R = X.D.series.map(s => ({ s, p: X.pct(s.key), n: X.win(s.key).length })).filter(o => isN(o.p) && o.n >= 120)
        .sort((a, c) => Math.abs(c.p - 50) - Math.abs(a.p - 50)).slice(0, 14);
      b.innerHTML = `<table><tr><th>Score · instrument</th><th>Live</th><th>w/w</th><th>m/m</th><th>z</th><th>60d</th></tr>` + R.map(({ s, p }) => {
        const nm = s.calc ? s.label : `${s.group.replace(/ \(.*\)$/, "")} ${s.short}`;
        return `<tr title="${ex(s.label + " · " + s.group)}"><td><span class="dt-sc" style="background:${pcol(p)}22;color:${pcol(p)}">${Math.round(p)}</span> ${ex(nm)}</td><td>${f(X.live(s.key))}</td>
<td style="color:${col(X.d(s.key, 5))}">${sg(X.d(s.key, 5))}</td><td style="color:${col(X.d(s.key, 21))}">${sg(X.d(s.key, 21))}</td><td>${sg(X.z(s.key), 1)}</td><td>${spark(X.V[s.key].slice(-60))}</td></tr>`;
      }).join("") + `</table>`;
      tag("ladder", X.D.series.length + " quotes");
      st.ladder = R;
    }

    function rOsc(X) {
      if (!X) return none("osc", "No Bloomberg feed.");
      const K = [["CO1 - CO2", "Brent M1/M2", T.c], ["CL2 - CO1", "WTI-Brent", T.a], ["CO1 - DAT3", "EFS", T.p], ["QSCO1", "Gasoil crack", T.g]].filter(([k]) => X.V[k]);
      const n0 = Math.max(0, X.N - 160), W = 60, tr = [], last = [];
      K.forEach(([k, n, c], j) => {
        const a = X.V[k], xs = [], ys = [];
        for (let i = n0; i < X.N; i++) {
          const w = a.slice(Math.max(0, i - W + 1), i + 1).filter(isN); if (w.length < 20 || !isN(a[i])) continue;
          const m = w.reduce((p, r) => p + r, 0) / w.length, s = Math.sqrt(w.reduce((p, r) => p + (r - m) ** 2, 0) / (w.length - 1));
          if (s) { xs.push(X.dates[i]); ys.push((a[i] - m) / s); }
        }
        tr.push({ x: xs, y: ys, name: n, type: "scatter", mode: "lines", line: { color: c, width: j ? 1.2 : 1.6 }, fill: j ? "none" : "tozeroy", fillcolor: c + "22", hovertemplate: n + " z %{y:.2f}<extra>%{x}</extra>" });
        if (ys.length) last.push(`<span style="color:${c}">${n} ${sg(ys[ys.length - 1], 1)}σ</span>`);
      });
      plot("osc", tr, { showlegend: false, shapes: [2, -2].map(y => ({ type: "line", xref: "paper", x0: 0, x1: 1, y0: y, y1: y, line: { color: y > 0 ? T.r + "88" : T.c + "88", dash: "dot", width: 1 } })), yaxis: { gridcolor: "#0f1a2e", zerolinecolor: "#1b2a47", tickfont: { size: 9 }, range: [-3.5, 3.5] } });
      q("osc-sub").innerHTML = last.join(" · ");
      tag("osc", "±2σ bands");
    }

    function rNsea() {
      const B = st.D.nsea; if (!B || !B.inputs) return none("nsea", "NSEA board unavailable" + (st.err.nsea ? ": " + st.err.nsea : ""));
      const M = nseaModel(B), cell = v => `<td style="color:${col(v)}">${f(v)}</td>`;
      const sp = M.econ(M.cur, false, true);
      let verdict = null;
      const rows = B.months.slice(0, 8).map(m => {
        const s = M.econ(m, true, false), x = M.econ(m, false, false);
        if (!verdict && isN(x.be)) verdict = { m, be: x.be, land: x.landR };
        return `<tr><td>${lab(m)}</td>${cell(s.be)}${cell(x.be)}<td>${f(x.landR)}</td></tr>`;
      }).join("");
      q("nsea-b").innerHTML = (verdict ? `<div style="font-size:11px;margin-bottom:4px">${lab(verdict.m)} XM <b style="color:${col(verdict.be)}">${verdict.be >= 0 ? "OPEN" : "SHUT"} ${f(Math.abs(verdict.be))}</b> · landed Rdam ${f(verdict.land)}</div>` : "") +
        `<table><tr><th>Load</th><th>SM B/E</th><th>XM B/E</th><th>Land Rdam</th></tr><tr><td>Spot XM</td><td class="dt-mut">—</td>${cell(sp.be)}<td>${f(sp.landR)}</td></tr>${rows}</table>
<div class="dt-mut" style="font-size:9.5px;margin-top:4px">B/E = TD7 bid − ICE cash offer (MEH + roll + CL−CO + TD25 + TVM + port). Inputs on WTI → NSEA Board tab.</div>`;
      st.nseaV = verdict;
      const ga = ageS(B.generated); tag("nsea", ageTxt(ga), ageCls(ga, 120, 900));
    }

    function rFlow() {
      const C = st.D.cot; if (!C || !C.fit) return none("flow", "No COT strategy workbook loaded.");
      const F = C.fit.slice(-52), x = F.map(r => r.week);
      plot("flow", [
        { x, y: F.map(r => r.b_rep), type: "bar", name: "Brent reported", marker: { color: F.map(r => r.b_rep >= 0 ? T.g + "99" : T.r + "99") }, hovertemplate: "reported %{y:.1f}k<extra>%{x}</extra>" },
        { x, y: F.map(r => r.b_mod), type: "scatter", mode: "lines", name: "Brent model", line: { color: T.c, width: 1.6 }, hovertemplate: "Brent model %{y:.1f}k<extra></extra>" },
        { x, y: F.map(r => r.w_mod), type: "scatter", mode: "lines", name: "WTI model", line: { color: T.a, width: 1, dash: "dot" }, hovertemplate: "WTI model %{y:.1f}k<extra></extra>" }],
        { hovermode: "x unified", bargap: 0.25 });
      const fs = C.fit_stats || {}, ck = C.check || {}, eb = ((C.drivers || {}).brent || {}).estimate || {}, ew = ((C.drivers || {}).wti || {}).estimate || {};
      q("flow-sub").innerHTML = `OOS R² <b style="color:${T.c}">Brent ${f((fs.oos || {}).brent)}</b> · <b style="color:${T.a}">WTI ${f((fs.oos || {}).wti)}</b> · corr since war ${f((ck.corr_war || {}).brent)} / ${f((ck.corr_war || {}).wti)} · est ${ex(eb.label || "")}: Brent <b style="color:${col(eb.model)}">${sg(eb.model, 1)}k</b> WTI <b style="color:${col(ew.model)}">${sg(ew.model, 1)}k</b>`;
      tag("flow", "52w · bars reported");
    }

    function rTier() {
      const C = st.D.cot; if (!C || !C.drivers) return none("tier", "No COT strategy workbook loaded.");
      const TI = [["vf", "very fast", "#f472b6"], ["f", "fast", T.a], ["m", "medium", T.c], ["s", "slow", T.p]], mk = ["wti", "brent"];
      plot("tier", TI.map(([k, n, c]) => ({ type: "bar", orientation: "h", name: n, y: ["WTI", "Brent"], x: mk.map(m => 100 * ((C.drivers[m] || {}).share || {})[k]),
        marker: { color: c }, text: mk.map(m => n + " " + Math.round(100 * ((C.drivers[m] || {}).share || {})[k]) + "%"), textposition: "inside", insidetextanchor: "middle", textfont: { size: 9, color: "#03060c" },
        hovertemplate: n + " %{x:.1f}%<extra>%{y}</extra>" })), { barmode: "stack", margin: { l: 42, r: 6, t: 4, b: 22 }, xaxis: { range: [0, 100], ticksuffix: "%", gridcolor: "#0f1a2e", tickfont: { size: 9 } } });
      const sb = {}; (C.beta || []).forEach(r => { sb[r.tier] = sb[r.tier] || { b: 0, w: 0 }; sb[r.tier].b += r.brent; sb[r.tier].w += r.wti; });
      q("tier-sub").innerHTML = "β sum by tier (Brent / WTI): " + Object.entries(sb).map(([t, v]) => `${ex(t.replace(/\s*\(.*\)/, ""))} ${sg(v.b, 0)}/${sg(v.w, 0)}`).join(" · ");
      tag("tier", "share of explained flow");
    }

    function rOI(X) {
      const O = st.D.oi; if (!O || !O.series) return none("oi", "No OI / volume feed.");
      const OV = O.values, od = O.dates, rows = [];
      const G = {}; O.series.forEach(s => { const g = G[s.group] = G[s.group] || { name: s.group }; if (s.field === "FUT_AGGTE_OPEN_INT") { g.oi = s.key; g.tk = s.ticker; } if (s.field === "FUT_AGGTE_VOL") g.vol = s.key; });
      const regime = (px, oi) => !isN(px) || !isN(oi) ? ["—", T.mut] : px >= 0 && oi >= 0 ? ["new longs", T.g] : px < 0 && oi >= 0 ? ["new shorts", T.r] : px >= 0 ? ["short cover", T.c] : ["long liq.", T.a];
      Object.values(G).filter(g => g.oi).forEach(g => {
        const a = OV[g.oi]; let i = a.length - 1; while (i >= 0 && !isN(a[i])) i--; if (i < 5) return;
        let j = i, n = 0; while (j > 0 && n < 5) { j--; if (isN(a[j])) n++; } if (n < 5) return;
        const doi = a[i] - a[j];
        const yr = a.slice(Math.max(0, i - 251), i + 1).filter(isN), p = 100 * yr.filter(v => v <= a[i]).length / yr.length;
        let dpx = null;
        if (X && X.V[g.tk]) { const pi = X.idx[od[i]], pj = X.idx[od[j]]; if (pi != null && pj != null && isN(X.V[g.tk][pi]) && isN(X.V[g.tk][pj])) dpx = X.V[g.tk][pi] - X.V[g.tk][pj]; }
        let vr = null; if (g.vol) { const v = OV[g.vol]; let k = v.length - 1; while (k >= 0 && !isN(v[k])) k--; const w = v.slice(Math.max(0, k - 20), k).filter(isN); if (k >= 0 && w.length) vr = v[k] / (w.reduce((s, x) => s + x, 0) / w.length); }
        const [rg, rc] = regime(dpx, doi);
        rows.push({ n: g.name.replace(/ \(.*\)$/, ""), oi: a[i], doi, pc: 100 * doi / a[j], p, dpx, vr, rg, rc, d: od[i] });
      });
      st.oiRows = rows;
      q("oi-b").innerHTML = `<table><tr><th>Market</th><th>OI k</th><th>ΔOI 1w</th><th>pct</th><th>Δpx 1w</th><th>vol/20d</th><th>Regime</th></tr>` + rows.map(r =>
        `<tr><td>${ex(r.n)}</td><td>${f(r.oi / 1000, 0)}</td><td style="color:${col(r.doi)}">${sg(r.pc, 1)}%</td><td style="color:${pcol(r.p)}">${Math.round(r.p)}</td><td style="color:${col(r.dpx)}">${sg(r.dpx)}</td><td>${isN(r.vr) ? f(r.vr, 2) + "×" : "—"}</td><td style="color:${r.rc};text-align:left">${r.rg}</td></tr>`).join("") +
        `</table><div class="dt-mut" style="font-size:9.5px;margin-top:4px">Total OI, all months; last OI date ${ex(rows[0] ? rows[0].d : "—")} (OI lags volume by a session).</div>`;
      const oa = ageS(O.generated); tag("oi", "push " + ageTxt(oa) + " ago", ageCls(oa, 900, 86400));
    }

    function rDiff() {
      const D = st.D.cd; if (!D || !D.groups) return none("diff", "No Platts crude diffs.");
      let h = `<div class="dt-scroll"><table><tr><th>Grade</th><th>Diff</th><th>d/d</th><th>w/w</th><th>52w lo → hi</th></tr>`; const all = [];
      D.groups.forEach(g => {
        h += `<tr class="grp"><td colspan="5">${ex(g.short || g.name)}</td></tr>`;
        g.grades.forEach(x => {
          const s = x.stats || {}; if (s.status !== "ok") return; all.push({ n: x.name, ...s });
          const pos = isN(s.hi52) && isN(s.lo52) && s.hi52 > s.lo52 ? Math.max(0, Math.min(1, (s.value - s.lo52) / (s.hi52 - s.lo52))) : null;
          const pc = isN(pos) ? pcol(pos * 100) : T.mut;
          h += `<tr title="${ex(x.desc || "")}"><td>${ex(x.name)}</td><td>${f(s.value)}</td><td style="color:${col(s.dod)}">${sg(s.dod)}</td><td style="color:${col(s.wow)}">${sg(s.wow)}</td>
<td><span class="dt-mut" style="font-size:9px">${f(s.lo52, 1)}</span> <span class="dt-rng">${isN(pos) ? `<span style="left:${(pos * 77).toFixed(0)}px;background:${pc}"></span>` : ""}</span> <span class="dt-mut" style="font-size:9px">${f(s.hi52, 1)}</span></td></tr>`;
        });
      });
      q("diff-b").innerHTML = h + `</table></div>`;
      st.diffs = all;
      const ca = ageS(D.as_of); tag("diff", "Platts " + D.as_of, ageCls(ca, 3 * 86400, 6 * 86400));
    }

    function rHz() {
      const H = st.D.hz; if (!H || !H.available) return none("hz", "Signal Hormuz feed unavailable.");
      const n0 = Math.max(0, H.dates.length - 150), ma = a => a.map((_, i) => { const w = a.slice(Math.max(0, i - 6), i + 1).filter(isN); return w.length ? w.reduce((s, x) => s + x, 0) / w.length : null; });
      const K = [["mainstream", "mainstream", T.c], ["sanctioned", "sanctioned", T.a], ["dark_unsanctioned", "dark", T.p], ["dark_sanctioned", "dark sanctioned", T.r]];
      const tot = H.dates.map((_, i) => K.reduce((s, [k]) => s + ((H.exit_vol_mb[k] || [])[i] || 0), 0)), tm = ma(tot);
      plot("hz", K.map(([k, n, c]) => ({ x: H.dates.slice(n0), y: ma(H.exit_vol_mb[k] || []).slice(n0), name: n, type: "scatter", mode: "lines", stackgroup: "one", line: { color: c, width: 0.8 }, fillcolor: c + "66", hovertemplate: n + " %{y:.2f}<extra>%{x}</extra>" })),
        { hovermode: "x unified", showlegend: true, legend: { orientation: "h", x: 0, y: 1.08, font: { size: 9, color: T.text } }, margin: { l: 30, r: 6, t: 16, b: 22 } });
      const l7 = tm[tm.length - 1], p30 = tm.length > 37 ? tm[tm.length - 31] : null, pk = Math.max(...tm.filter(isN));
      q("hz-sub").innerHTML = `latest 7d <b style="color:${T.text}">${f(l7)} mb/d</b> · 30d ago ${f(p30)} · peak ${f(pk)} · laden out last 7d ${(H.counts.out_laden || []).slice(-7).reduce((s, x) => s + (x || 0), 0)} ships`;
      st.hzV = { l7, p30, pk };
      const ha = ageS(H.end); tag("hz", "to " + H.end, ageCls(ha, 3 * 86400, 7 * 86400));
    }

    function rLog(X) {
      const out = [], add = (k, c, t) => out.push(`<div><span class="k" style="background:${c}22;color:${c}">${k}</span>${t}</div>`);
      const C = st.D.cot, b = cotState(C || {}, "brent"), w = cotState(C || {}, "wti");
      if (X) {
        [["CO1", "Brent"], ["CL1", "WTI"]].forEach(([k, n]) => { if (X.by[k]) add("PX", T.c, `${n} ${f(X.live(k))} (${sg(X.d(k, 1))} d/d, ${sg(X.d(k, 5))} w/w) · 1Y pct ${Math.round(X.pct(k))}`); });
        if (X.by["CO1 - CO2"]) add("CRV", T.c, `Brent M1/M2 ${f(X.live("CO1 - CO2"))} · pct ${Math.round(X.pct("CO1 - CO2"))} · WTI-Brent ${f(X.live("CL2 - CO1"))} · EFS ${f(X.live("CO1 - DAT3"))}`);
        (st.ladder || []).slice(0, 3).forEach(o => add("XTRM", pcol(o.p), `${ex(o.s.calc ? o.s.label : o.s.group + " " + o.s.short)} at ${Math.round(o.p)}th pct (${f(X.live(o.s.key))})`));
      } else add("PX", T.r, "Bloomberg feed offline: start run_bridge.bat on the Bloomberg PC.");
      if (st.nseaV) add("ARB", col(st.nseaV.be), `${lab(st.nseaV.m)} WTI→NSEA XM ${st.nseaV.be >= 0 ? "open" : "shut"} by ${f(Math.abs(st.nseaV.be))} $/bbl; landed Rdam ${f(st.nseaV.land)}`);
      if (b) add("COT", T.p, `Brent ${b.long}/${b.n} trend signals long @ ${f(b.px)} (${ex(b.quote)}); next flips ${f(b.dn)} below, ${f(b.up)} above`);
      if (w) add("COT", T.p, `WTI ${w.long}/${w.n} long @ ${f(w.px)}; corr since war ${f(((C.check || {}).corr_war || {}).wti)} vs Brent ${f(((C.check || {}).corr_war || {}).brent)}`);
      if (C && C.drivers) { const e = C.drivers.brent.estimate || {}, mi = ((C.check || {}).miss || {}).brent; add("FLOW", T.p, `Model fund flow wk ${ex(e.label || "")}: Brent ${sg(e.model, 1)}k lots (typical miss ±${f(mi, 1)}k), WTI ${sg((C.drivers.wti.estimate || {}).model, 1)}k`); }
      (st.oiRows || []).filter(r => /WTI|Brent/.test(r.n)).forEach(r => add("OI", r.rc, `${ex(r.n)}: ${r.rg} (OI ${sg(r.pc, 1)}% w/w, ${Math.round(r.p)}th pct of 1Y, as of ${ex(r.d)})`));
      if (st.diffs && st.diffs.length) { const m = st.diffs.filter(d => isN(d.wow)).sort((a, c) => Math.abs(c.wow) - Math.abs(a.wow))[0]; if (m) add("DIFF", col(m.wow), `Biggest weekly mover: ${ex(m.n)} ${f(m.value)} (${sg(m.wow)} w/w)`); }
      if (st.hzV) add("HMZ", T.a, `Hormuz exits ${f(st.hzV.l7)} mb/d 7d avg vs ${f(st.hzV.p30)} a month ago (peak ${f(st.hzV.pk)})`);
      const O = st.D.out; if (O && O.note) add("OUT", T.a, `${ex(O.note.headline)} (${ex(O.report_date)})`);
      const mp = st.D.mp && st.D.mp.summary; if (mp) add("POS", T.mut, `Money-manager Brent net ${f(mp.net_position / 1000, 0)}k, ${Math.round(mp.net_percentile)}th pct (as of ${ex(mp.latest_date)})`);
      // verdict, caveat and trade line
      if (b && w && C) {
        const cw = ((C.check || {}).corr_war || {});
        const bTrend = isN(cw.brent) && cw.brent > 0.4, wTrend = isN(cw.wti) && cw.wti > 0.4;
        const vt = `${bTrend ? "Brent trades as a trend market" : "Brent trend link is weak"} (${b.long}/${b.n} long); ${wTrend ? "WTI is trend-driven too" : "WTI funds are not trend-driven since the war"}. Trend-selling risk sits in ${bTrend && !wTrend ? "Brent, not WTI" : bTrend ? "both" : "neither"}.`;
        add("VERDICT", T.g, `<b>${vt}</b>`);
      }
      const stale = [];
      if (!X || X.D.age_seconds > 900) stale.push("Bloomberg");
      if (st.D.oi && ageS(st.D.oi.generated) > 86400) stale.push("OI/volume (" + ageTxt(ageS(st.D.oi.generated)) + ")");
      if (st.D.pos && st.D.pos.stale_seconds > 86400) stale.push("CTA levels (" + ageTxt(st.D.pos.stale_seconds) + ")");
      if (mp && ageS(mp.latest_date) > 14 * 86400) stale.push("money-positioning COT (" + ex(mp.latest_date) + ")");
      add("CAVEAT", T.a, (stale.length ? "Stale: " + stale.join(", ") + ". " : "") + "Flip levels are from the uploaded workbook and don't roll with the averages day to day.");
      const rd = C && (C.read || []).find(r => /shows|take|trade/i.test(r.title || ""));
      if (rd && rd.lines && rd.lines.length) add("TRADE", T.g, ex(rd.lines[0].replace(/^\d+\.\s*/, "")) + ` <span class="dt-mut">(workbook read)</span>`);
      q("log-b").innerHTML = `<div class="dt-log">${out.join("")}</div>`;
      tag("log", new Date().toISOString().slice(11, 19) + " UTC");
    }

    function render() {
      if (!st.built) build();
      const X = pmCtx();
      const run = (id, fn) => { try { fn(); } catch (e) { console.error("desk terminal " + id, e); none(id, "error: " + e.message); } };
      run("badges", () => rBadges(X)); run("tape", () => rTape(X)); run("snap", () => rSnap(X)); run("mat", () => rMatrix(X)); run("radar", rRadar);
      run("ladder", () => rLadder(X)); run("osc", () => rOsc(X)); run("nsea", rNsea); run("flow", rFlow); run("tier", rTier);
      run("oi", () => rOI(X)); run("diff", rDiff); run("hz", rHz); run("log", () => rLog(X));
    }

    if (!st.built) build();
    if (!st.timer) st.timer = setInterval(() => { if (box.offsetParent !== null) cycle(false); }, 5000);
    await cycle(!Object.keys(st.D).length);
  }

  // NSEA economics model (wtinsea method); shared by the NSEA board and the Desk Terminal.
  function nseaModel(B) {
    const isN = v => typeof v === "number" && isFinite(v);
    const addM = (m, k) => { let y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + k; y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12; return y + "-" + String(mo + 1).padStart(2, "0"); };
    const TD7_FACTOR = 0.1238571;
    const I = B.inputs, K = B.curves, MK = B.marks, cur = B.today.slice(0, 7);
    const yr = B.today.slice(0, 4);
    const mark = k => MK[k] && isN(MK[k].v) ? MK[k].v : null;
    const unitFor = m => (m === "SPOT" || m === "BALMO" || m.slice(0, 4) <= yr) ? "WSC" : "PMT";
    const flatOf = r => r === "TD25" ? I.flat_td25 : I.flat_td7;
    const frSrc = (r, m) => m === "SPOT" ? B.spot[r] : m === "BALMO" ? B.balmo[r] : (K[r] || {})[m];
    // freight in $/mt (point-of-use conversion from native units)
    const frMt = (r, m) => {
      const mk = mark(r + "|" + m);
      if (mk != null) return (MK[r + "|" + m].u || unitFor(m)) === "WSC" ? mk / 100 * flatOf(r) : mk;
      const s = frSrc(r, m); if (!s) return null;
      if (unitFor(m) === "WSC" && isN(s.wsc)) return s.wsc / 100 * flatOf(r);
      if (isN(s.pmt)) return s.pmt;
      return isN(s.wsc) ? s.wsc / 100 * flatOf(r) : null;
    };
    const frNative = (r, m) => { const mt = frMt(r, m); if (mt == null) return null; return unitFor(m) === "WSC" ? mt / flatOf(r) * 100 : mt; };
    const scale = 700 / I.cargo_kb;
    const td25bbl = (mt, flat) => mt == null ? null : mt / I.flat_td25 * flat * 0.10 * scale;
    const td7bbl = mt => mt == null ? null : mt / I.flat_td7 * TD7_FACTOR * I.td7_esc * scale;
    // current month freight leg = Balmo; earlier months are gone
    const legMt = (r, m) => m < cur ? null : m === cur ? (frMt(r, "BALMO") ?? frMt(r, m)) : frMt(r, m);
    const td25Weighted = (M, sm) => {
      const legs = sm ? [[addM(M, -1), I.sm_m0, false], [M, I.sm_m1, true]] : [[M, I.xm_m1, true], [addM(M, 1), I.xm_m2, false]];
      let w = 0, s = 0;
      for (const [m, wt, isM] of legs) {
        if (!(wt > 0)) continue;
        const v = legMt("TD25", m);
        if (v == null) { if (isM) return null; continue; }
        w += wt; s += wt * v;
      }
      return w > 0 ? s / w : null;
    };
    const auto = (k, m) => { const s = (K[k] || {})[m]; return s && isN(s.v) ? s.v : null; };
    const pick = (k, m) => { const mk = mark(k + "|" + m); return mk != null ? mk : auto(k, m); };
    const CLraw = m => auto("CL", m);
    const CLCL = m => { const mk = mark("CLCL|" + m); if (mk != null) return mk; const a = CLraw(m), b = CLraw(addM(m, 1)); return a != null && b != null ? a - b : null; };
    const CL = m => { const a = CLraw(m); if (a != null) return a; if (m < cur) return null; const n = CLraw(addM(m, 1)), r = mark("CLCL|" + m); return n != null && r != null ? n + r : null; };
    const CO = m => auto("CO", m);
    const MEH = m => {
      const v = pick("MEH", m); if (v != null) return v;
      const roll = mark("MEHROLL|" + m), nx = pick("MEH", addM(m, 1)), cc = CLCL(m);
      return roll != null && nx != null && cc != null ? nx + roll - cc : null;
    };
    const MEHROLL = m => { const mk = mark("MEHROLL|" + m); if (mk != null) return mk; const a = MEH(m), b = MEH(addM(m, 1)), c = CLCL(m); return a != null && b != null && c != null ? a + c - b : null; };
    const DBF = m => pick("DBF", m);
    const PDB = m => { const cy = auto("CY", m), d = DBF(m); return cy != null && d != null ? cy + d : null; };
    const DOCK = (n, m) => pick("DOCK" + n, m);
    const add = (...a) => a.some(x => x == null) ? null : a.reduce((p, q) => p + q, 0);

    function econ(M, sm, spot) {
      const D = sm ? M : addM(M, 1);
      const roll = sm ? 0 : CLCL(M);
      const t25mt = spot ? frMt("TD25", "SPOT") : td25Weighted(M, sm);
      const t25 = td25bbl(t25mt, I.flat_hou_rdam), t25a = td25bbl(t25mt, I.flat_hou_augs);
      const co = CO(D), cl = CL(D), pdb = PDB(D), meh = MEH(M);
      const arb = cl != null && co != null ? cl - co : null;
      const t7 = td7bbl(spot ? frMt("TD7", "SPOT") : legMt("TD7", D));
      const offer = co == null ? null : add(meh, roll, arb, t25, I.tvm, I.port_rdam);
      const bid = co == null ? null : add(t7, I.port_rdam);
      const be = offer != null && bid != null ? bid - offer : null;
      const bidDtd = add(bid, co, pdb != null ? -pdb : null);
      const dk = DOCK(sm ? 1 : 3, M);
      const clp = cl != null && pdb != null ? cl - pdb : null;
      const landR = add(dk, meh, roll, clp, t25, I.port_rdam);
      const landA = add(dk, meh, roll, clp, t25a, I.port_augs);
      return { M, D, sm, spot, offer, bid, be, landR, landA, bidDtd, hart: bidDtd != null ? bidDtd - I.hartree : null,
               parts: { meh, roll, arb, t25, t25a, t7, co, cl, pdb, dk, clp, t25mt } };
    }
    return { cur, unitFor, frNative, frSrc, td25bbl, td7bbl, CL, CO, CLCL, MEH, MEHROLL, DBF, PDB, DOCK, econ, mark, auto };
  }

  // ---------------- WTI Midland -> NSEA board (wtinsea method) ----------------
  async function renderNSEA(box) {
    const isN = v => typeof v === "number" && isFinite(v);
    const f2 = (v, d = 2) => isN(v) ? v.toFixed(d) : "–";
    const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const lab = m => /^\d{4}-\d{2}$/.test(m) ? MON[+m.slice(5, 7) - 1] + "-" + m.slice(2, 4) : m;
    const addM = (m, k) => { let y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + k; y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12; return y + "-" + String(mo + 1).padStart(2, "0"); };
    const TD7_FACTOR = 0.1238571;
    if (!box._ns) {
      box._ns = { B: null, prev: {}, saving: 0 };
      box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading WTI → NSEA board…</div>';
    }
    const ns = box._ns;
    async function load() {
      const r = await fetch("/api/nsea/board");
      if (!r.ok) throw new Error(await r.text());
      ns.B = await r.json();
    }
    try { await load(); } catch (e) { box.innerHTML = `<div style="color:#ef4444;padding:40px;">Failed to load NSEA board: ${esc(e.message)}</div>`; return; }

    function model() { return nseaModel(ns.B); }

    function ageTxt(iso) {
      if (!iso) return "never";
      const ms = Date.now() - Date.parse(iso.endsWith("Z") ? iso : iso + "Z");
      if (!isFinite(ms)) return iso;
      const h = ms / 3.6e6;
      return h < 1 ? Math.max(0, Math.round(ms / 6e4)) + " min ago" : h < 48 ? h.toFixed(1) + " h ago" : (h / 24).toFixed(1) + " d ago";
    }

    function render() {
      const B = ns.B, I = B.inputs, X = model(), S = B.sources;
      const cells = {};
      const months = B.months.slice(0, 13);
      const legs = I.legs || "both";
      const cls = v => !isN(v) ? "" : v >= 0 ? "pos" : "neg";
      const td = (id, v, extra = "", title = "") => { cells[id] = isN(v) ? v.toFixed(2) : null; return `<td data-id="${id}" class="${cls(v)} ${extra}" title="${esc(title)}">${f2(v)}</td>`; };

      // ---- economics table
      const rowsDef = [];
      if (legs !== "cross") rowsDef.push({ M: X.cur, sm: true, spot: true, label: "Spot " + lab(X.cur) + " SM" });
      if (legs !== "same") rowsDef.push({ M: X.cur, sm: false, spot: true, label: "Spot " + lab(X.cur) + " XM" });
      months.forEach(M => {
        if (legs !== "cross") rowsDef.push({ M, sm: true, label: lab(M) + " SM", sub: lab(M) });
        if (legs !== "same") rowsDef.push({ M, sm: false, label: lab(M) + " XM", sub: lab(addM(M, 1)) });
      });
      let verdict = null;
      const eRows = rowsDef.map((r, i) => {
        const e = X.econ(r.M, r.sm, r.spot);
        const P = e.parts, id = (r.spot ? "S" : "") + r.M + (r.sm ? "s" : "x");
        const tip = `M=${r.M} D=${e.D} | MEH ${f2(P.meh)} roll ${f2(P.roll)} CL−CO ${f2(P.arb)} TD25 ${f2(P.t25)} ($/mt ${f2(P.t25mt)}) TD7 ${f2(P.t7)} | CL(D) ${f2(P.cl)} PDB(D) ${f2(P.pdb)} dock ${f2(P.dk)}`;
        if (!verdict && !r.spot && isN(e.be) && isN(P.dk)) verdict = { e, r };
        const sep = (r.spot && !r.sm) || (!r.spot && (legs !== "both" || !r.sm)) ? " sep" : "";
        return `<tr class="${r.spot ? "spot" : ""}${sep}" title="${esc(tip)}"><td class="lbl">${esc(r.label)}</td><td class="mut">${lab(e.D)}</td>` +
          td(id + "o", e.offer) + td(id + "b", e.bid) + td(id + "e", e.be, "be") +
          td(id + "r", e.landR, "land") + td(id + "a", e.landA, "land") + td(id + "d", e.bidDtd) + td(id + "h", e.hart) + `</tr>`;
      }).join("");

      // ---- reference prices
      const editable = (key, v, autoV, autoSrc, unitTxt) => {
        const mk = X.mark(key); const m = B.marks[key];
        const title = mk != null ? `Desk mark ${mk} (${m.by}, ${m.at})` + (autoV != null ? ` · auto ${f2(autoV)} ${autoSrc || ""}` : "") + " · clear the cell to go back to auto"
          : autoV != null ? `Auto: ${autoSrc || ""}` : "No source — type a mark";
        cells["R" + key] = isN(v) ? v.toFixed(2) : null;
        return `<td data-id="R${key}" class="ed ${mk != null ? "mk" : autoV != null ? "au" : "na"}" title="${esc(title)}"><input data-key="${esc(key)}"${/^TD(25|7)\|/.test(key) ? ` data-unit="${unitTxt}"` : ""} value="${isN(v) ? (+v.toFixed(Math.abs(v - +v.toFixed(2)) > 1e-9 && unitTxt !== "WSC" && Math.abs(v * 1000 - Math.round(v * 1000)) < 1e-6 ? 3 : 2)) : ""}" placeholder="–"></td>`;
      };
      const ro = (id, v, title = "") => { cells["R" + id] = isN(v) ? v.toFixed(2) : null; return `<td data-id="R${id}" class="ro" title="${esc(title)}">${f2(v)}</td>`; };
      const frCell = (r, m) => {
        const s = X.frSrc(r, m), u = X.unitFor(m);
        const a = s ? (u === "WSC" ? (isN(s.wsc) ? s.wsc : isN(s.pmt) ? s.pmt / (r === "TD25" ? I.flat_td25 : I.flat_td7) * 100 : null) : (isN(s.pmt) ? s.pmt : isN(s.wsc) ? s.wsc / 100 * (r === "TD25" ? I.flat_td25 : I.flat_td7) : null)) : null;
        return editable(r + "|" + m, X.frNative(r, m), a, s && s.src ? s.src + " · " + u : "", u);
      };
      const refRows = [["SPOT", "Spot"], ["BALMO", "Balmo"]].concat(B.months.slice(0, 14).map(m => [m, lab(m)])).map(([m, l]) => {
        const isM = /^\d{4}-\d{2}$/.test(m);
        const src = (k) => ((B.curves[k] || {})[m] || {}).src;
        const bdbf = m === "BALMO" ? B.balmo.DBF : null;
        return `<tr><td class="lbl">${l}${isM ? ` <span class="u">${X.unitFor(m) === "WSC" ? "WS" : "$/t"}</span>` : ' <span class="u">WS</span>'}</td>` + frCell("TD25", m) + frCell("TD7", m) +
          (isM ? editable("MEH|" + m, X.MEH(m), X.auto("MEH", m), src("MEH"))
               + editable("DBF|" + m, X.DBF(m), X.auto("DBF", m), src("DBF"))
               + editable("DOCK1|" + m, X.DOCK(1, m), X.auto("DOCK1", m), src("DOCK1"))
               + editable("DOCK2|" + m, X.DOCK(2, m), X.auto("DOCK2", m), src("DOCK2"))
               + editable("DOCK3|" + m, X.DOCK(3, m), X.auto("DOCK3", m), src("DOCK3"))
               + editable("MEHROLL|" + m, X.MEHROLL(m), null, "HOU(M) − HOU(M+1) from MEH and CL/CL")
               + editable("CLCL|" + m, X.CLCL(m), null, "CL(M) − CL(M+1)")
               + ro("CL" + m, X.CL(m), src("CL") || (X.CL(m) != null ? "cash: CL(M+1) + CL/CL mark" : "expired"))
               + ro("CO" + m, X.CO(m), src("CO") || "expired")
               + ro("PDB" + m, X.PDB(m), ((B.curves.CY || {})[m] || {}).src ? "CY " + ((B.curves.CY[m].v) || 0).toFixed(2) + " (" + B.curves.CY[m].src + ") + DBF" : "")
             : `<td class="ro">–</td>${bdbf ? ro("BDBF", bdbf.v, bdbf.src) : '<td class="ro">–</td>'}<td class="ro" colspan="8"></td>`) + `</tr>`;
      }).join("");

      // ---- verdict line
      let read = "";
      if (verdict) {
        const { e, r } = verdict, dk = e.parts.dk, gap = e.be - dk;
        read = `<b>${esc(r.label)}</b> (discharge ${lab(e.D)}): NSEA bid covers the ICE cash offer by <b class="${cls(e.be)}">${f2(e.be)}</b> $/bbl vs Dock ${r.sm ? "1D" : "3D"} ${f2(dk)} → arb ${gap >= 0 ? `<b class="pos">open by ${f2(gap)}</b>` : `<b class="neg">shut by ${f2(-gap)}</b>`}. Landed Rotterdam DTD ${f2(e.landR)}, Augusta ${f2(e.landA)}.` +
          (B.refs.AWTID00 ? ` Platts WTI Midland DAP Rotterdam ${f2(B.refs.AWTID00.v)} (${B.refs.AWTID00.date}).` : "");
      }

      // ---- sources
      const srcRow = (name, when, detail, staleH) => {
        const h = when ? (Date.now() - Date.parse(when.endsWith("Z") ? when : when + "Z")) / 3.6e6 : Infinity;
        const col = h > staleH ? "#ef4444" : h > staleH / 2 ? "#f59e0b" : "#10b981";
        return `<span class="src"><i style="background:${col}"></i><b>${name}</b> ${esc(detail)} · ${ageTxt(when)}</span>`;
      };
      const bb = S.bloomberg, pv = S.pvm, g = (S.gfi || {}).TD25, cf = S.pvm_cfd, pl = S.platts || {};
      const srcHtml = [
        srcRow("K: push", S.kdrive_pushed, "bridge → platform", 3),
        srcRow("PVM", pv && pv.mtime, pv ? `${pv.file.replace(".csv", "")} ${pv.date}` : "no file", 26),
        srcRow("GFI", g && g.mtime, g ? `${g.file.replace(".csv", "")} ${g.date}` : "no file", 30),
        srcRow("PVM CFD", cf && cf.mtime, cf ? cf.date : "no file", 30),
        srcRow("Bloomberg", bb && bb.generated, bb ? `${bb.date}${bb.used ? " (anchors CL/CO)" : " (older than PVM, not used)"}` : "bridge not pushing", 1),
        srcRow("Platts", pl.fetched, pl.error ? "error: " + pl.error : `MEH/dock/spot ${pl.latest && pl.latest.AAYRH00 || "–"}`, 0.5),
      ].join("");

      const inp = (k, label, step = "0.01", w = 58) => `<label class="in"><span>${label}</span><input data-inp="${k}" type="number" step="${step}" value="${I[k]}" style="width:${w}px"></label>`;
      const legBtn = v => `<button data-legs="${v}" class="${legs === v ? "on" : ""}">${v[0].toUpperCase() + v.slice(1)}</button>`;

      box.innerHTML = `
<style>
.nsea{color:#e8edf8;font:12px/1.35 Inter,system-ui,sans-serif}
.nsea .bar{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:flex-end;background:#0b101c;border:1px solid #1a2338;border-radius:10px;padding:10px 12px;margin-bottom:10px}
.nsea .grp{display:flex;gap:6px;align-items:flex-end;border-right:1px solid #1a2338;padding-right:12px}
.nsea .grp:last-child{border-right:0}
.nsea .in{display:flex;flex-direction:column;gap:2px;color:#7e8ba8;font-size:10.5px}
.nsea .in input{background:#05070e;color:#f5b90f;border:1px solid #243049;border-radius:5px;padding:3px 5px;font:12px ui-monospace,monospace}
.nsea button{background:#111a2e;color:#cbd5e1;border:1px solid #243049;border-radius:5px;padding:4px 9px;cursor:pointer;font-size:11.5px}
.nsea button.on{background:#1d4ed8;color:#fff;border-color:#1d4ed8}
.nsea .wrap{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.12fr);gap:10px;align-items:start}
.nsea .pan{background:#0b101c;border:1px solid #1a2338;border-radius:10px;padding:8px 10px;overflow:auto}
.nsea h3{margin:2px 0 8px;font-size:11.5px;letter-spacing:1.1px;text-transform:uppercase;color:#38bdf8}
.nsea table{border-collapse:collapse;width:100%;font:11px ui-monospace,SFMono-Regular,Menlo,monospace}
.nsea th{position:sticky;top:0;background:#0f172a;color:#94a3b8;font-weight:600;padding:5px 4px;border-bottom:1px solid #243049;text-align:right;white-space:nowrap}
.nsea th.l,.nsea td.lbl{text-align:left}
.nsea td{padding:3px 4px;text-align:right;border-bottom:1px solid #121a2b;white-space:nowrap}
.nsea tr.sep td{border-bottom:1px solid #2a3654}
.nsea tr.spot td{background:#0e1626}
.nsea td.lbl{color:#cbd5e1;font-weight:600}
.nsea td.mut,.nsea .u{color:#64748b;font-size:10px}
.nsea td.pos,.nsea b.pos{color:#34d399}.nsea td.neg,.nsea b.neg{color:#f87171}
.nsea td.be{font-weight:700}.nsea td.land{background:rgba(56,189,248,.05)}
.nsea td.ed{padding:1px 2px}
.nsea td.ed input{width:50px;background:transparent;border:1px solid transparent;color:#e2e8f0;text-align:right;font:11.5px ui-monospace,monospace;padding:2px 3px;border-radius:4px}
.nsea td.ed input:focus{outline:none;border-color:#38bdf8;background:#05070e}
.nsea td.mk input{background:rgba(245,185,15,.16);color:#fbbf24}
.nsea td.au input{color:#93c5fd}
.nsea td.na input{color:#475569}
.nsea td.ro{color:#94a3b8}
.nsea .flash{animation:nsf 1.6s ease-out}
@keyframes nsf{0%{background:rgba(250,204,21,.45)}100%{background:transparent}}
.nsea .read{background:#0b101c;border:1px solid #1a2338;border-left:3px solid #38bdf8;border-radius:8px;padding:8px 12px;margin-bottom:10px;font-size:12.5px}
.nsea .srcs{display:flex;flex-wrap:wrap;gap:6px 14px;margin:8px 0;color:#94a3b8;font-size:11px}
.nsea .src i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:5px}
.nsea .leg{color:#64748b;font-size:10.5px;margin-top:6px}
.nsea details{margin-top:10px;color:#94a3b8;font-size:11.5px}
.nsea details code{color:#e2e8f0}
</style>
<div class="nsea">
 <div class="bar">
  <div class="grp"><span class="in"><span>Display leg months</span><span>${legBtn("both")}${legBtn("same")}${legBtn("cross")}</span></span></div>
  <div class="grp">${inp("sm_m0", "1H TD25 M−1 %", "5", 46)}${inp("sm_m1", "1H TD25 M %", "5", 46)}${inp("xm_m1", "2H TD25 M %", "5", 46)}${inp("xm_m2", "2H TD25 M+1 %", "5", 46)}</div>
  <div class="grp">${inp("tvm", "TVM")}${inp("port_rdam", "RDAM port")}${inp("port_augs", "AUGS port")}${inp("hartree", "Hartree lvl")}</div>
  <div class="grp">${inp("flat_td25", "WSFR TD25")}${inp("flat_hou_rdam", "HOU–RDAM flat")}${inp("flat_hou_augs", "HOU–AUGS flat")}</div>
  <div class="grp">${inp("flat_td7", "WSFR TD7")}${inp("td7_esc", "TD7 escalator")}${inp("cargo_kb", "Cargo kb", "10", 52)}</div>
  <div class="grp"><button data-act="refresh">↻ Refresh</button></div>
 </div>
 ${read ? `<div class="read">${read}</div>` : ""}
 <div class="srcs">${srcHtml}</div>
 <div class="wrap">
  <div class="pan"><h3>Monthly WTI Midland economics · $/bbl · ICE basis</h3>
   <table><thead><tr><th class="l">Load</th><th class="l">Disch</th><th>ICE cash offer</th><th>ICE cash bid</th><th>Dock B/E</th><th>Landed RDAM</th><th>Landed AUGS</th><th>DTD cash bid</th><th>vs Hartree</th></tr></thead>
   <tbody>${eRows}</tbody></table>
   <div class="leg">SM = discharge same month (D = M), XM = cross month (D = M+1). Offer/bid need an open ICE Brent month for D; landed values use the cash-WTI chain once Brent D has expired. Hover a row for its legs.</div>
  </div>
  <div class="pan"><h3>Reference prices · type to mark, clear to revert</h3>
   <table><thead><tr><th class="l">Period</th><th>TD25</th><th>TD7</th><th>MEH</th><th>DBF</th><th>Dock 1D</th><th>Dock 2D</th><th>Dock 3D</th><th>MEH roll</th><th>CL/CL</th><th>CL</th><th>CO</th><th>PDB</th></tr></thead>
   <tbody>${refRows}</tbody></table>
   <div class="leg"><span style="color:#fbbf24">■</span> desk mark (shared, overrides auto) · <span style="color:#93c5fd">■</span> automatic (Platts / GFI / PVM / Bloomberg) · <span style="color:#475569">■</span> missing — stays missing. TD25/TD7 in WS for ${B.today.slice(0, 4)} periods, $/mt beyond.</div>
  </div>
 </div>
 <details><summary>Method (wtinsea NSEA historical-economics study)</summary>
  <p><code>Cash offer ICE = MEH(M) + CL roll + [CL(D) − CO(D)] + TD25(M) + TVM + port</code> · <code>Cash bid ICE = TD7(D) + port</code> · <code>Dock B/E = bid − offer</code> · <code>Cash bid DTD = bid ICE + CO(D) − PDB(D)</code> · <code>Landed DTD = Dock(1D SM / 3D XM) + MEH(M) + CL roll + CL(D) − PDB(D) + TD25(M) + port</code>.</p>
  <p>CL roll = 0 same month, CL(M) − CL(M+1) cross month. PDB = Brent CMA (CY, real pricing-day weights; current month uses its priced-in days) + DBF. TD25 $/bbl = $/mt ÷ WSFR TD25 × HOU–RDAM flat × 0.10 × 700 ÷ cargo kb; TD7 $/bbl = $/mt ÷ WSFR TD7 × 0.1238571 × escalator × 700 ÷ cargo kb. Current-month freight legs use Balmo. Expired WTI/Brent/Argus months are masked by the wtinsea reviewed calendar; an expired WTI month is rebuilt as CL(M+1) + CL/CL mark, an expired MEH month as MEH(M+1) + MEH roll − CL/CL.</p>
  <p>Precedence: desk mark → automatic (Bloomberg when at least as new as PVM, else PVM; Platts MEH Mo01/Mo02 and decade docks mapped to the Argus trade month; GFI freight, Q value where no month is quoted) → missing. The bridge pushes K:\\plm_prices whenever a file changes; the board re-reads every 20 s.</p>
 </details>
</div>`;

      // flash changed cells
      Object.entries(cells).forEach(([id, v]) => {
        if (ns.prev[id] !== undefined && ns.prev[id] !== v) {
          const c = box.querySelector(`[data-id="${CSS.escape(id)}"]`); if (c) c.classList.add("flash");
        }
      });
      ns.prev = cells;

      box.querySelectorAll("[data-legs]").forEach(b => b.onclick = () => { I.legs = b.dataset.legs; save({ inputs: { legs: I.legs } }); render(); });
      box.querySelector('[data-act="refresh"]').onclick = () => tick(true);
      box.querySelectorAll("[data-inp]").forEach(x => x.onchange = () => {
        const v = parseFloat(x.value); if (!isFinite(v)) return;
        I[x.dataset.inp] = v; save({ inputs: { [x.dataset.inp]: v } }); render();
      });
      box.querySelectorAll("input[data-key]").forEach(x => x.onchange = () => {
        const k = x.dataset.key, t = x.value.trim();
        const v = t === "" ? null : parseFloat(t);
        if (t !== "" && !isFinite(v)) return;
        const u = x.dataset.unit || undefined;
        if (v == null) delete B.marks[k]; else B.marks[k] = { v, u, by: "you", at: new Date().toISOString().slice(0, 19) + "Z" };
        save({ marks: { [k]: v == null ? null : u ? { v, u } : v } }); render();
      });
    }

    async function save(body) {
      ns.saving++;
      try {
        const r = await fetch("/api/nsea/marks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        if (r.ok) { const j = await r.json(); ns.B.marks = j.marks; ns.B.inputs = j.inputs; }
      } catch (e) { /* keep local value; next poll reconciles */ }
      ns.saving--;
    }
    async function tick(force) {
      if (!force && (box.offsetParent === null || ns.saving || (document.activeElement && box.contains(document.activeElement) && document.activeElement.tagName === "INPUT"))) return;
      try { await load(); render(); } catch (e) { /* keep showing last board */ }
    }
    render();
    if (!box._nsTimer) box._nsTimer = setInterval(() => tick(false), 20000);
  }

  async function renderPriceMon(box) {
    if (!box._pmState) box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading Price Monitor…</div>';
    await new Promise(res => loadPlotly(res));
    let D;
    try {
      const r = await fetch("/api/pricemon");
      if (!r.ok) throw new Error(await r.text());
      D = await r.json();
    } catch (e) { box.innerHTML = `<div style="color:#ef4444;padding:40px;">Failed to load Price Monitor: ${e.message}</div>`; return; }
    box.innerHTML = "";
    if (!D.series || !D.series.length) {
      box.appendChild(card("Price Monitor", "No prices yet. Open bloomberg_oil_pricing_history.xlsx on the Bloomberg PC and start the bridge (run_bridge.bat) with the \"pricemon\" block in bridge_config.json. Every dated row in the PULL sheet is pushed."));
      if (!box._pmTimer) box._pmTimer = setInterval(() => { if (box.offsetParent !== null) renderPriceMon(box); }, 120000);
      return;
    }
    const S = D.series, dates = D.dates, V = D.values, N = dates.length;
    const byKey = {}; S.forEach(s => byKey[s.key] = s);
    const isN = v => typeof v === "number" && isFinite(v);
    const f2 = (v, d = 2) => isN(v) ? v.toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d }) : "—";
    const sg = (v, d = 2) => isN(v) ? (v >= 0 ? "+" : "") + f2(v, d) : "—";
    const sc = v => !isN(v) ? C.muted : v > 0 ? C.green : v < 0 ? C.red : C.muted;
    const WINS = { "3M": 63, "6M": 126, "1Y": 252, "All": 1e9 };
    const st = box._pmState || { win: "1Y", group: "All", q: "", sel: S[0].key, x: "CO1", y: "CL1", mode: "spread", sort: "" };
    box._pmState = st;
    if (!byKey[st.sel]) st.sel = S[0].key;
    if (!byKey[st.x]) st.x = S[0].key; if (!byKey[st.y]) st.y = (S[1] || S[0]).key;

    const lastIdx = k => { const a = V[k]; for (let i = N - 1; i >= 0; i--) if (isN(a[i])) return i; return -1; };
    const liveOf = k => { const s = byKey[k]; if (isN(s.live)) return s.live; const i = lastIdx(k); return i >= 0 ? V[k][i] : null; };
    const winArr = a => a.slice(Math.max(0, N - WINS[st.win]));
    const pctl = (arr, v) => { const a = arr.filter(isN); if (!a.length || !isN(v)) return null; return 100 * a.filter(x => x <= v).length / a.length; };
    const quant = (arr, q) => { const a = arr.filter(isN).sort((p, r) => p - r); if (!a.length) return null; const i = (a.length - 1) * q, lo = Math.floor(i); return a[lo] + (a[Math.min(lo + 1, a.length - 1)] - a[lo]) * (i - lo); };
    const mean = a => { const b = a.filter(isN); return b.length ? b.reduce((p, r) => p + r, 0) / b.length : null; };
    const sd = a => { const b = a.filter(isN), m = mean(b); return b.length > 1 ? Math.sqrt(b.reduce((p, r) => p + (r - m) * (r - m), 0) / (b.length - 1)) : null; };
    const today = (D.generated || "").slice(0, 10);
    // Live quote vs n sessions back: if the history has no row for today yet, its last row is already 1 session back.
    const ago = (k, n) => { const i = lastIdx(k); const j = i - (today && i >= 0 && dates[i] < today ? n - 1 : n); return j >= 0 ? V[k][j] : null; };
    const diff = a => a.map((v, i) => i && isN(v) && isN(a[i - 1]) ? v - a[i - 1] : null);
    function corr(a, b) {
      const p = []; a.forEach((v, i) => { if (isN(v) && isN(b[i])) p.push([v, b[i]]); });
      if (p.length < 5) return { r: null, beta: null, n: p.length };
      const mx = mean(p.map(z => z[0])), my = mean(p.map(z => z[1]));
      let sxy = 0, sxx = 0, syy = 0; p.forEach(([x, y]) => { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; });
      return { r: sxx && syy ? sxy / Math.sqrt(sxx * syy) : null, beta: sxx ? sxy / sxx : null, alpha: sxx ? my - mx * sxy / sxx : null, n: p.length };
    }
    function stats(k) {
      const live = liveOf(k), w = winArr(V[k]), s = sd(w), m = mean(w);
      return { live, d1: isN(live) && isN(ago(k, 1)) ? live - ago(k, 1) : null, d5: isN(live) && isN(ago(k, 5)) ? live - ago(k, 5) : null,
        d21: isN(live) && isN(ago(k, 21)) ? live - ago(k, 21) : null, min: quant(w, 0), max: quant(w, 1), avg: m,
        p: pctl(w, live), z: isN(live) && s ? (live - m) / s : null };
    }
    const plot = (div, tr, lay) => { try { Plotly.newPlot(div, tr, lay, { responsive: true, displayModeBar: false }); } catch (e) { div.textContent = e.message; } };
    const lay = (title, extra) => Object.assign({ title: { text: title, font: { color: C.text, size: 13 } }, paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
      font: { color: C.muted, size: 11 }, legend: { orientation: "h", y: -0.18, font: { size: 10 } }, margin: { l: 55, r: 25, t: 40, b: 45 },
      xaxis: { gridcolor: "#1e293b" }, yaxis: { gridcolor: "#1e293b" } }, extra || {});
    const chart = h => el("div", { style: { width: "100%", height: (h || 360) + "px" } });
    const pBar = p => { const w = el("div", { style: { position: "relative", width: "90px", height: "14px", background: "#111a2e", borderRadius: "3px" } });
      if (isN(p)) { const col = p >= 90 ? C.red : p >= 75 ? "#f59e0b" : p <= 10 ? C.cyan : p <= 25 ? C.blue : "#64748b";
        w.appendChild(el("div", { style: { position: "absolute", left: 0, top: 0, bottom: 0, width: p + "%", background: col, borderRadius: "3px", opacity: "0.85" } }));
        w.appendChild(el("span", { style: { position: "absolute", right: "4px", top: "0", fontSize: "10px", color: C.text } }, Math.round(p) + "")); }
      return w; };
    const selStyle = { background: "#0f172a", color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "4px 6px", fontSize: "12px" };
    const keySelect = (val, on) => { const s = el("select", { style: selStyle, onchange: e => on(e.target.value) });
      S.forEach(x => { const o = el("option", { value: x.key }, `${x.key} · ${x.label}`); if (x.key === val) o.selected = true; s.appendChild(o); }); return s; };
    const pill = (txt, on, act) => el("button", { onclick: on, style: { background: act ? C.accent : "#0f172a", color: act ? "#04111f" : C.text, border: `1px solid ${act ? C.accent : C.border}`,
      borderRadius: "14px", padding: "3px 10px", fontSize: "11.5px", cursor: "pointer", margin: "0 6px 6px 0", fontWeight: act ? "700" : "500" } }, txt);

    // header
    const age = D.age_seconds, fresh = isN(age) && age < 180;
    const hdr = el("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px", marginBottom: "12px" } }, [
      el("div", {}, [el("div", { style: { fontSize: "20px", fontWeight: "800", color: C.text } }, "Price Monitor"),
        el("div", { style: { fontSize: "12px", color: C.muted } }, `${S.length} quotes · ${N} daily rows ${dates[0]} → ${dates[N - 1]} · Bloomberg PX_LAST via bridge · percentiles use the selected window`)]),
      el("span", { style: { fontSize: "11.5px", padding: "4px 10px", borderRadius: "12px", background: fresh ? "rgba(16,185,129,.15)" : "rgba(245,158,11,.15)", color: fresh ? C.green : "#f59e0b", border: `1px solid ${fresh ? C.green : "#f59e0b"}` } },
        fresh ? `Bloomberg live · ${Math.round(age)}s ago` : `Cached · last push ${D.generated ? D.generated.slice(0, 16).replace("T", " ") + " UTC" : "—"} (bridge not running?)`)]);
    box.appendChild(hdr);
    const ctl = el("div", { style: { marginBottom: "8px" } }); box.appendChild(ctl);
    const tblCard = card("All quotes — live, changes, range and percentile"); box.appendChild(tblCard);
    const selCard = card("Selected quote"); box.appendChild(selCard);
    const xCard = card("Cross-relationship"); box.appendChild(xCard);
    const hmCard = card("Correlation of daily changes"); box.appendChild(hmCard);
    box.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, margin: "4px 0 20px" } }, "Rolling generic tickers (CL1, CO1, M0/M1…) jump on roll days: outright changes and correlations across a roll are distorted; spreads between them are fine. Fill=P carries the previous price over holidays. Percentile = share of days in the window at or below the live price."));

    const groups = ["All", "Outrights", "Cracks & spreads"].concat([...new Set(S.map(s => s.group))]);
    const inGroup = s => st.group === "All" || s.group === st.group || (st.group === "Outrights" && !s.calc && !/crack|-|\//i.test(s.group)) || (st.group === "Cracks & spreads" && (s.calc || /crack|-|\//i.test(s.group)));
    function drawCtl() {
      ctl.innerHTML = "";
      const r1 = el("div", { style: { display: "flex", alignItems: "center", flexWrap: "wrap", gap: "4px", marginBottom: "4px" } });
      r1.appendChild(el("span", { style: { fontSize: "11px", color: C.muted, marginRight: "6px" } }, "Window"));
      Object.keys(WINS).forEach(w => r1.appendChild(pill(w, () => { st.win = w; drawAll(); }, st.win === w)));
      const q = el("input", { placeholder: "search ticker / name", value: st.q, style: Object.assign({ marginLeft: "12px", width: "180px" }, selStyle) });
      q.addEventListener("input", e => { st.q = e.target.value; drawTable(); });
      r1.appendChild(q); ctl.appendChild(r1);
      const r2 = el("div", { style: { display: "flex", flexWrap: "wrap" } });
      groups.forEach(g => r2.appendChild(pill(g.replace(" (calculated)", " ⚙"), () => { st.group = g; drawCtl(); drawTable(); drawHeat(); }, st.group === g)));
      ctl.appendChild(r2);
    }
    function drawTable() {
      [...tblCard.children].slice(1).forEach(c => c.remove());
      const qq = st.q.trim().toLowerCase();
      let rows = S.filter(inGroup).filter(s => !qq || (s.key + " " + s.label + " " + s.group).toLowerCase().includes(qq)).map(s => ({ s, t: stats(s.key) }));
      if (st.sort === "p") rows.sort((a, b) => (b.t.p ?? -1) - (a.t.p ?? -1)); if (st.sort === "-p") rows.sort((a, b) => (a.t.p ?? 999) - (b.t.p ?? 999));
      if (st.sort === "z") rows.sort((a, b) => Math.abs(b.t.z ?? 0) - Math.abs(a.t.z ?? 0));
      const wrap = el("div", { style: { maxHeight: "520px", overflow: "auto" } });
      const T = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12px", color: C.text } });
      const th = (t, k) => el("th", { style: { position: "sticky", top: "0", background: "#0b101c", textAlign: t === "Group" || t === "Quote" || t === "Ticker" ? "left" : "right", padding: "6px", borderBottom: `1px solid ${C.border}`, color: k ? C.accent : C.muted, cursor: k ? "pointer" : "default", whiteSpace: "nowrap" },
        onclick: k ? () => { st.sort = st.sort === k ? (k === "p" ? "-p" : "") : k; drawTable(); } : null }, t);
      T.appendChild(el("tr", {}, [th("Group"), th("Quote"), th("Ticker"), th("Live"), th("Δ1d"), th("Δ1w"), th("Δ1m"), th(`${st.win} min`), th(`${st.win} max`), th(`${st.win} avg`), th("Percentile ↕", "p"), th("z ↕", "z")]));
      rows.forEach(({ s, t }) => {
        const td = (v, al, col) => el("td", { style: { padding: "4px 6px", textAlign: al || "right", color: col || C.text, borderBottom: "1px solid #111a2e", whiteSpace: "nowrap" } }, v);
        const pc = el("td", { style: { padding: "4px 6px", borderBottom: "1px solid #111a2e" } }, pBar(t.p)); pc.firstChild.style.marginLeft = "auto";
        const tr = el("tr", { style: { cursor: "pointer", background: s.key === st.sel ? "rgba(56,189,248,.10)" : "" }, onclick: () => { st.sel = s.key; drawTable(); drawSel(); } }, [
          td(s.group.replace(" (calculated)", " ⚙"), "left", C.muted), td(s.label, "left"), td(s.key, "left", C.muted), td(f2(t.live)), td(sg(t.d1), null, sc(t.d1)), td(sg(t.d5), null, sc(t.d5)), td(sg(t.d21), null, sc(t.d21)),
          td(f2(t.min)), td(f2(t.max)), td(f2(t.avg)), pc, td(isN(t.z) ? sg(t.z, 1) : "—", null, isN(t.z) && Math.abs(t.z) >= 2 ? "#f59e0b" : C.text)]);
        T.appendChild(tr);
      });
      wrap.appendChild(T); tblCard.appendChild(wrap);
      tblCard.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginTop: "6px" } }, `${rows.length} quotes · click a row to chart it · ⚙ = calculated in the workbook`));
    }
    function bands(a) { const w = winArr(a); return [quant(w, 0.1), quant(w, 0.5), quant(w, 0.9)]; }
    function bandTraces(x, b) { const nm = ["p10", "median", "p90"], cl = [C.cyan, "#94a3b8", C.red];
      return b.map((v, i) => ({ x: [x[0], x[x.length - 1]], y: [v, v], mode: "lines", name: `${st.win} ${nm[i]} ${f2(v)}`, line: { color: cl[i], dash: "dot", width: 1 } })); }
    function drawSel() {
      [...selCard.children].slice(1).forEach(c => c.remove());
      const s = byKey[st.sel], t = stats(st.sel), a = V[st.sel];
      selCard.appendChild(el("div", { style: { fontSize: "13px", color: C.text, marginBottom: "6px" } },
        `${s.label} (${s.key}${s.name ? " · " + s.name : ""}) — live ${f2(t.live)}, ${isN(t.p) ? Math.round(t.p) + "th percentile" : "no percentile"} of ${st.win}, z ${isN(t.z) ? sg(t.z, 1) : "—"}, range ${f2(t.min)} to ${f2(t.max)}`));
      const g = el("div", { style: { display: "grid", gridTemplateColumns: "2fr 1fr", gap: "12px" } }), c1 = chart(340), c2 = chart(340);
      g.appendChild(c1); g.appendChild(c2); selCard.appendChild(g);
      const W = Math.max(0, N - WINS[st.win]), x = dates.slice(W), y = a.slice(W);
      plot(c1, [{ x, y, mode: "lines", name: s.key, line: { color: C.accent, width: 1.8 } }, ...bandTraces(x, bands(a)),
        { x: [x[x.length - 1]], y: [t.live], mode: "markers", name: "live", marker: { color: C.gold, size: 9 } }], lay(`${s.label} — ${st.win} history with percentile bands`));
      plot(c2, [{ x: y.filter(isN), type: "histogram", marker: { color: "#334155" }, name: "days" }], lay(`Distribution (${st.win})`, { showlegend: false,
        shapes: isN(t.live) ? [{ type: "line", x0: t.live, x1: t.live, yref: "paper", y0: 0, y1: 1, line: { color: C.gold, width: 2 } }] : [] }));
    }
    function drawX() {
      [...xCard.children].slice(1).forEach(c => c.remove());
      const bar = el("div", { style: { display: "flex", alignItems: "center", flexWrap: "wrap", gap: "8px", marginBottom: "8px", fontSize: "12px", color: C.muted } });
      bar.appendChild(el("span", {}, "Y")); bar.appendChild(keySelect(st.y, v => { st.y = v; drawX(); }));
      bar.appendChild(el("span", {}, "X")); bar.appendChild(keySelect(st.x, v => { st.x = v; drawX(); }));
      ["spread", "ratio"].forEach(m => bar.appendChild(pill(m === "spread" ? "Y − X" : "Y ÷ X", () => { st.mode = m; drawX(); }, st.mode === m)));
      bar.appendChild(pill("⇄ swap", () => { [st.x, st.y] = [st.y, st.x]; drawX(); }, false));
      xCard.appendChild(bar);
      const ya = V[st.y], xa = V[st.x];
      const rel = ya.map((v, i) => isN(v) && isN(xa[i]) ? (st.mode === "spread" ? v - xa[i] : (xa[i] ? v / xa[i] : null)) : null);
      const ly = liveOf(st.y), lx = liveOf(st.x), lrel = isN(ly) && isN(lx) ? (st.mode === "spread" ? ly - lx : (lx ? ly / lx : null)) : null;
      const W = Math.max(0, N - WINS[st.win]), d = dates.slice(W), rw = rel.slice(W), m = mean(rw), s_ = sd(rw);
      const cl = corr(xa.slice(W), ya.slice(W)), cc = corr(diff(xa).slice(W), diff(ya).slice(W)), pr = pctl(rw, lrel), dp = st.mode === "ratio" ? 3 : 2;
      xCard.appendChild(el("div", { style: { fontSize: "13px", color: C.text, marginBottom: "6px" } },
        `${st.y} ${st.mode === "spread" ? "−" : "÷"} ${st.x}: live ${f2(lrel, dp)} · ${isN(pr) ? Math.round(pr) + "th pctl" : "—"} of ${st.win} · z ${isN(lrel) && s_ ? sg((lrel - m) / s_, 1) : "—"} · corr levels ${f2(cl.r)} · corr daily Δ ${f2(cc.r)} · beta of Δ ${f2(cc.beta)} (${cc.n} days)`));
      const g = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" } }), c1 = chart(330), c2 = chart(330), c3 = chart(260);
      g.appendChild(c1); g.appendChild(c2); xCard.appendChild(g); xCard.appendChild(c3);
      plot(c1, [{ x: d, y: rw, mode: "lines", name: st.mode === "spread" ? `${st.y} − ${st.x}` : `${st.y} ÷ ${st.x}`, line: { color: C.accent, width: 1.8 } }, ...bandTraces(d, [quant(rw, .1), quant(rw, .5), quant(rw, .9)]),
        { x: [d[d.length - 1]], y: [lrel], mode: "markers", name: "live", marker: { color: C.gold, size: 9 } }], lay(`Relationship (${st.win}) with percentile bands`));
      const px = [], py = [], pc = [], pt = []; for (let i = W; i < N; i++) if (isN(xa[i]) && isN(ya[i])) { px.push(xa[i]); py.push(ya[i]); pc.push(i - W); pt.push(dates[i]); }
      const lo = Math.min(...px), hi = Math.max(...px);
      plot(c2, [{ x: px, y: py, text: pt, mode: "markers", name: "daily", marker: { size: 6, color: pc, colorscale: "Viridis", showscale: false, opacity: .8 }, hovertemplate: "%{text}<br>X %{x:.2f}<br>Y %{y:.2f}<extra></extra>" },
        ...(isN(cl.beta) ? [{ x: [lo, hi], y: [cl.alpha + cl.beta * lo, cl.alpha + cl.beta * hi], mode: "lines", name: `fit Y = ${f2(cl.alpha)} + ${f2(cl.beta, 3)}·X, R² ${f2(cl.r * cl.r)}`, line: { color: C.gold, dash: "dash" } }] : []),
        { x: [lx], y: [ly], mode: "markers", name: "live", marker: { color: C.red, size: 11, symbol: "star" } }],
        lay(`${st.y} vs ${st.x} levels (dark = older)`, { xaxis: { title: st.x, gridcolor: "#1e293b" }, yaxis: { title: st.y, gridcolor: "#1e293b" } }));
      const dx = diff(xa), dy = diff(ya), rc = dates.map((_, i) => i < 20 ? null : corr(dx.slice(i - 19, i + 1), dy.slice(i - 19, i + 1)).r);
      plot(c3, [{ x: d, y: rc.slice(W), mode: "lines", name: "20-day correlation of daily changes", line: { color: C.purple } }], lay("Rolling 20-day correlation of daily changes", { yaxis: { range: [-1, 1], gridcolor: "#1e293b" } }));
    }
    function drawHeat() {
      [...hmCard.children].slice(1).forEach(c => c.remove());
      let ks = S.filter(inGroup).map(s => s.key);
      if (st.group === "All") { const seen = {}; ks = S.filter(s => { if (seen[s.group]) return false; seen[s.group] = 1; return true; }).map(s => s.key); }
      ks = ks.slice(0, 40);
      const W = Math.max(0, N - WINS[st.win]), dd = {}; ks.forEach(k => dd[k] = diff(V[k]).slice(W));
      const z = ks.map(a => ks.map(b => { const r = corr(dd[a], dd[b]).r; return isN(r) ? Math.round(r * 100) / 100 : null; }));
      hmCard.appendChild(el("div", { style: { fontSize: "11.5px", color: C.muted, marginBottom: "4px" } }, st.group === "All" ? "Front quote of each group (pick a group above to see its whole curve). Click a cell to load the pair into Cross-relationship." : `${ks.length} quotes in ${st.group}. Click a cell to load the pair into Cross-relationship.`));
      const c = chart(Math.max(380, ks.length * 18 + 120)); hmCard.appendChild(c);
      plot(c, [{ z, x: ks, y: ks, type: "heatmap", zmin: -1, zmax: 1, colorscale: [[0, "#ef4444"], [0.5, "#0b101c"], [1, "#10b981"]], hovertemplate: "%{y} vs %{x}: %{z}<extra></extra>" }],
        lay(`Correlation of daily changes (${st.win})`, { margin: { l: 110, r: 20, t: 40, b: 110 }, xaxis: { tickangle: -45 }, yaxis: { autorange: "reversed" } }));
      c.on && c.on("plotly_click", ev => { const p = ev.points[0]; st.x = p.x; st.y = p.y; drawX(); xCard.scrollIntoView({ behavior: "smooth" }); });
    }
    function drawAll() { drawCtl(); drawTable(); drawSel(); drawX(); drawHeat(); }
    drawAll();
    if (!box._pmTimer) box._pmTimer = setInterval(() => { if (box.offsetParent !== null) renderPriceMon(box); }, 120000);
  }

  // ─── OI & VOLUME ANALYSIS TAB (/api/oivol + /api/pricemon, pushed by the bridge) ───
  // "Volume and OI" sheet of the price workbook: total and per-contract volume /
  // open interest per commodity, read against the front-month price.
  async function renderCOTStrat(box) {
    if (!box._csInit) box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading COT strategy…</div>';
    await new Promise(res => loadPlotly(res));
    let D;
    try { const r = await fetch("/api/cot_strategy"); if (!r.ok) throw new Error(await r.text()); D = await r.json(); }
    catch (e) { box.innerHTML = `<div style="color:#ef4444;padding:40px;">Failed to load COT strategy: ${e.message}</div>`; return; }
    const sig = JSON.stringify([D.uploaded, D.filename, D.asof, ["brent", "wti"].map(m => D.live && D.live[m] && [D.live[m].price, D.live[m].quote])]);
    if (box._csInit && box._csSig === sig) return;
    const openNotes = box._csInit ? new Set([...box.querySelectorAll("details[open] > summary")].map(x => x.textContent)) : null;
    box._csSig = sig;
    box._csInit = true; box.innerHTML = "";
    if (!box._csTimer) box._csTimer = setInterval(() => { if (box.offsetParent !== null) renderCOTStrat(box); }, 60000);
    const ex = v => String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const st = box._csState || (box._csState = { mkt: "brent", weeks: 30 });
    const isN = v => typeof v === "number" && isFinite(v);
    const f1 = (v, d = 1) => isN(v) ? v.toFixed(d) : "—";
    const sg = (v, d = 1) => isN(v) ? (v > 0 ? "+" : "") + v.toFixed(d) : "—";
    const pc = v => isN(v) ? Math.round(v * 100) + "%" : "—";
    const kl = v => isN(v) ? (v > 0 ? "+" : "") + Math.round(v * 1000).toLocaleString("en-US") : "—";
    const col = v => !isN(v) ? C.muted : v > 0 ? C.green : v < 0 ? C.red : C.muted;
    const TIERS = [["vf", "Very fast (1-2w)", "#8b5cf6"], ["f", "Fast (1w-1m)", "#3b82f6"], ["m", "Medium (1-6m)", "#c08a2b"], ["s", "Slow (6-12m)", "#9ca3af"]];
    const tierKey = t => (TIERS.find(x => x[1] === t) || [])[0];
    const MK = { brent: { name: "Brent (ICE)", short: "Brent", b: "brent", s: "b" }, wti: { name: "WTI (NYMEX)", short: "WTI", b: "wti", s: "w" } };

    // Upload handler + header
    const up = el("input", { type: "file", accept: ".xlsx", style: { display: "none" } });
    up.addEventListener("change", async () => {
      if (!up.files[0]) return; const fd = new FormData(); fd.append("file", up.files[0]);
      msg.textContent = "Uploading…"; msg.style.color = C.muted;
      try { const r = await fetch("/api/cot_strategy/upload", { method: "POST", body: fd }); const j = await r.json();
        if (!r.ok) throw new Error(j.detail || "upload failed"); renderCOTStrat(box); }
      catch (e) { msg.textContent = e.message; msg.style.color = C.red; }
    });
    const msg = el("span", { style: { fontSize: "11px", marginLeft: "8px" } });
    const btn = el("button", { class: "mp-btn", style: { padding: "5px 12px", background: "#13203a", color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", cursor: "pointer", fontSize: "12px" }, onClick: () => up.click() }, "Upload new workbook");
    const head = el("div", { style: { display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap", marginBottom: "10px" } });
    head.appendChild(el("div", { style: { fontSize: "20px", fontWeight: "800", color: C.text } }, "COT Strategy · momentum β by speed tier"));
    if (D.empty) { box.appendChild(head); head.append(btn, up, msg); box.appendChild(card("No model yet", "Upload the momentum_beta_by_speed_tier workbook (sheets READ, BETA, FIT, DRIVERS, SIGNALS).")); return; }
    head.appendChild(el("span", { style: { fontSize: "12px", color: C.muted } }, `Model as of ${D.asof || "?"} · ${D.fit.length} weeks · ${D.filename || ""}`));
    head.append(btn, up, msg);
    box.appendChild(head);

    // Live price vs the flip levels
    const L = D.live || {};
    const pxOf = m => (L[m] && isN(L[m].price)) ? L[m].price : (D.pull[m] || {}).price;
    const liveTxt = m => L[m] ? `${MK[m].short} ${L[m].month || ""} ${f1(L[m].price, 2)} ${L[m].quote || (L[m].live ? "live" : "close " + (L[m].close_date || ""))}` : `${MK[m].short} ${(D.pull[m] || {}).month || ""} ${f1((D.pull[m] || {}).price, 2)} (model pull; no live quote on this contract)`;
    const tierState = m => {
      const px = pxOf(m), k = MK[m].s + "flip";
      return TIERS.map(([t, name]) => { const rows = D.signals.filter(r => tierKey(r.tier) === t && isN(r[k]));
        return { t, name, long: rows.filter(r => px > r[k]).length, n: rows.length }; });
    };
    const nextLevels = m => {
      const px = pxOf(m), k = MK[m].s + "flip", fl = D.signals.filter(r => isN(r[k]));
      const below = fl.filter(r => r[k] < px).sort((a, b) => b[k] - a[k]).slice(0, 3);
      const above = fl.filter(r => r[k] > px).sort((a, b) => a[k] - b[k]).slice(0, 3);
      return { below, above };
    };
    const chips = el("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "10px" } });
    ["brent", "wti"].forEach(m => chips.appendChild(el("span", { style: { fontSize: "11px", padding: "3px 9px", borderRadius: "10px", border: `1px solid ${C.border}`, color: L[m] && L[m].live ? C.green : C.muted } }, "● " + liveTxt(m))));
    box.appendChild(chips);

    // Verdict
    const vb = (() => {
      const lines = [];
      ["brent", "wti"].forEach(m => {
        const ts = tierState(m), nl = nextLevels(m), oos = (D.fit_stats.oos || {})[MK[m].b], war = (D.check.corr_war || {})[MK[m].b];
        const longN = ts.reduce((a, x) => a + x.long, 0), N = ts.reduce((a, x) => a + x.n, 0);
        const trend = isN(war) && war > 0.3 ? "trend market" : "not trading the trend";
        const est = ((D.drivers[m] || {}).estimate || {}).model;
        lines.push(`<b>${MK[m].short}</b> (${trend}; explains ${pc(oos)}, war corr ${f1(war, 2)}): at ${f1(pxOf(m), 2)} ${longN}/${N} signals long — ` +
          ts.map(x => `${x.name.split(" (")[0].toLowerCase()} ${x.long}/${x.n}`).join(", ") +
          `. Flips below ${nl.below.map(r => r.lb + "d " + f1(r[MK[m].s + "flip"], 2)).join(", ") || "—"}; above ${nl.above.map(r => r.lb + "d " + f1(r[MK[m].s + "flip"], 2)).join(", ") || "—"}. Model flow this week ${kl(est)} lots (typical miss ±${isN((D.check.miss || {})[MK[m].b]) ? Math.round(D.check.miss[MK[m].b] * 1000).toLocaleString("en-US") : "—"}).`);
      });
      return lines;
    })();
    const vd = el("div", { style: { background: "#0e1628", border: `1px solid ${C.border}`, borderLeft: `3px solid ${C.gold}`, borderRadius: "8px", padding: "10px 14px", marginBottom: "12px", fontSize: "13px", lineHeight: "1.6", color: C.text } });
    vd.innerHTML = vb.join("<br>") + `<div style="color:${C.muted};font-size:11px;margin-top:4px">Long/short at the current price assumes each average stays where the workbook put it; signals and flip levels refresh when you upload a new workbook.</div>`;
    box.appendChild(vd);

    // KPI table
    const kp = [
      ["Fund flows explained, out of sample", m => pc((D.fit_stats.oos || {})[m])],
      ["Explained in sample", m => pc((D.fit_stats.ins || {})[m])],
      ["Correlation model vs reported, whole sample", m => f1((D.check.corr_all || {})[m], 2)],
      ["Correlation since the war began", m => f1((D.check.corr_war || {})[m], 2)],
      ["Typical miss, k lots (1 sd)", m => f1((D.check.miss || {})[m], 1)],
      ["Tier drivers, last 5 weeks", m => { const s = (D.drivers[m] || {}).share || {}, fv = (D.drivers[m] || {}).five || {};
        return TIERS.map(([t, n]) => `${n.split(" (")[0].toLowerCase()} ${pc(s[t])} (${sg(fv[t], 0)}k)`).join(" · "); }],
      ["5-week flow, model / reported (k lots)", m => { const fv = (D.drivers[m] || {}).five || {}; return `${sg(fv.model, 1)} / ${sg(fv.reported, 1)}`; }],
      ["Model estimate, week to " + (((D.drivers.brent || {}).estimate || {}).label || "?"), m => { const e = (D.drivers[m] || {}).estimate || {}; return `${sg(e.model, 1)}k (vf ${sg(e.vf)}, f ${sg(e.f)}, m ${sg(e.m)}, s ${sg(e.s)}) · reported ${e.reported || "—"}`; }],
      ["Sum of β by tier (k lots)", m => TIERS.map(([t, n]) => `${n.split(" (")[0].toLowerCase()} ${sg(D.beta.filter(r => tierKey(r.tier) === t).reduce((a, r) => a + (r[m] || 0), 0), 0)}`).join(" · ")],
    ];
    const kt = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12.5px" } });
    kt.innerHTML = `<tr style="color:${C.muted};text-align:left"><th style="padding:5px 8px">Metric</th><th style="padding:5px 8px">Brent (ICE)</th><th style="padding:5px 8px">WTI (NYMEX)</th></tr>` +
      kp.map(([n, f]) => `<tr style="border-top:1px solid ${C.border}"><td style="padding:5px 8px;color:${C.muted}">${ex(n)}</td><td style="padding:5px 8px;color:${C.text}">${ex(f("brent"))}</td><td style="padding:5px 8px;color:${C.text}">${ex(f("wti"))}</td></tr>`).join("");
    box.appendChild(card("What speed funds trade", kt));

    // β heatmaps + tier drivers
    const uid = "cs" + Math.random().toString(36).slice(2, 7);
    const grid2 = el("div", { style: { display: "grid", gridTemplateColumns: "1fr", gap: "0" } });
    ["brent", "wti"].forEach(m => {
      const w = el("div", { style: { display: "grid", gridTemplateColumns: "300px 1fr", gap: "12px", alignItems: "center" } });
      w.appendChild(el("div", { id: `${uid}-td-${m}`, style: { height: "230px" } }));
      w.appendChild(el("div", { id: `${uid}-hm-${m}`, style: { height: "260px" } }));
      grid2.appendChild(card(`${MK[m].name}: momentum β by speed tier · explains ${pc((D.fit_stats.oos || {})[m])} out of sample; since the war corr ${f1((D.check.corr_war || {})[m], 2)}`, w));
    });
    box.appendChild(grid2);

    // Fit charts
    const fitRow = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" } });
    const wsel = el("div", { style: { display: "flex", gap: "6px", marginBottom: "8px" } });
    [["30w", 30], ["1Y", 52], ["All", 1e9]].forEach(([n, v]) => wsel.appendChild(el("button", { style: { padding: "3px 10px", fontSize: "11px", borderRadius: "5px", cursor: "pointer", border: `1px solid ${C.border}`, background: st.weeks === v ? "#1d3557" : "transparent", color: C.text }, onClick: () => { st.weeks = v; renderCOTStrat(box); } }, n)));
    ["brent", "wti"].forEach(m => { const c = el("div", {}); c.appendChild(el("div", { id: `${uid}-fit-${m}`, style: { height: "330px" } })); fitRow.appendChild(card(`${MK[m].short}: weekly change in fund net position, model vs reported (k lots)`, c)); });
    box.appendChild(wsel); box.appendChild(fitRow);

    // Signals + flips (market toggle)
    const msel = el("div", { style: { display: "flex", gap: "6px", marginBottom: "8px" } });
    ["brent", "wti"].forEach(m => msel.appendChild(el("button", { style: { padding: "3px 12px", fontSize: "11px", borderRadius: "5px", cursor: "pointer", border: `1px solid ${C.border}`, background: st.mkt === m ? "#1d3557" : "transparent", color: C.text }, onClick: () => { st.mkt = m; renderCOTStrat(box); } }, MK[m].short)));
    box.appendChild(msel);
    const sigRow = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" } });
    const sm = MK[st.mkt];
    sigRow.appendChild(card(`${sm.short} signals by lookback: ${D.signal_dates[0]} vs ${D.signal_dates[1]}`, el("div", { id: `${uid}-sig`, style: { height: "340px" } })));
    sigRow.appendChild(card(`${sm.short}: price where each signal flips (${(D.pull[st.mkt] || {}).month || ""} contract)`, el("div", { id: `${uid}-flip`, style: { height: "340px" } })));
    box.appendChild(sigRow);

    // Signal table
    const px = pxOf(st.mkt);
    const stbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12px" } });
    stbl.innerHTML = `<tr style="color:${C.muted};text-align:right"><th style="text-align:left;padding:4px 6px">Lookback</th><th style="text-align:left;padding:4px 6px">Tier</th><th style="padding:4px 6px">β (k lots)</th><th style="padding:4px 6px">Signal ${ex(D.signal_dates[0])}</th><th style="padding:4px 6px">Signal ${ex(D.signal_dates[1])}</th><th style="padding:4px 6px">Change</th><th style="padding:4px 6px">Flip price</th><th style="padding:4px 6px">Price − flip</th><th style="padding:4px 6px">At current price</th></tr>` +
      D.signals.map(r => { const b = (D.beta.find(x => x.lb === r.lb) || {})[sm.b], s0 = r[sm.s + "0"], s1 = r[sm.s + "1"], fl = r[sm.s + "flip"], dd = isN(px) && isN(fl) ? px - fl : null;
        return `<tr style="border-top:1px solid ${C.border};text-align:right"><td style="text-align:left;padding:3px 6px;color:${C.text}">${r.lb}d</td><td style="text-align:left;padding:3px 6px;color:${(TIERS.find(t => t[1] === r.tier) || [])[2] || C.muted}">${ex(r.tier)}</td>` +
          `<td style="padding:3px 6px;color:${col(b)}">${sg(b, 2)}</td><td style="padding:3px 6px;color:${col(s0)}">${sg(s0, 2)}</td><td style="padding:3px 6px;color:${col(s1)}">${sg(s1, 2)}</td><td style="padding:3px 6px;color:${col(s1 - s0)}">${sg(isN(s0) && isN(s1) ? s1 - s0 : null, 2)}</td>` +
          `<td style="padding:3px 6px;color:${C.text}">${f1(fl, 2)}</td><td style="padding:3px 6px;color:${col(dd)}">${sg(dd, 2)}</td><td style="padding:3px 6px;color:${col(dd)}">${dd == null ? "—" : dd > 0 ? "long" : "short"}</td></tr>`; }).join("");
    const sw = el("div", { style: { maxHeight: "420px", overflowY: "auto" } }); sw.appendChild(stbl);
    box.appendChild(card(`${sm.short} signal ladder · current price ${f1(px, 2)}`, sw));

    // Drivers table
    const dt = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12px" } });
    let dh = `<tr style="color:${C.muted};text-align:right"><th style="text-align:left;padding:4px 6px">Week to</th>${TIERS.map(t => `<th style="padding:4px 6px;color:${t[2]}">${t[1]}</th>`).join("")}<th style="padding:4px 6px">Model</th><th style="padding:4px 6px">Reported</th><th style="padding:4px 6px">Not trend</th></tr>`;
    ["brent", "wti"].forEach(m => { const d = D.drivers[m] || {};
      const row = (lab, r, bold) => `<tr style="border-top:1px solid ${C.border};text-align:right;${bold ? "font-weight:700" : ""}"><td style="text-align:left;padding:3px 6px;color:${C.text}">${ex(lab)}</td>${TIERS.map(([t]) => `<td style="padding:3px 6px;color:${col(r[t])}">${sg(r[t])}</td>`).join("")}<td style="padding:3px 6px;color:${col(r.model)}">${sg(r.model)}</td><td style="padding:3px 6px;color:${col(r.reported)}">${typeof r.reported === "string" ? ex(r.reported) : sg(r.reported)}</td><td style="padding:3px 6px;color:${C.muted}">${isN(r.reported) && isN(r.model) ? sg(r.reported - r.model) : "—"}</td></tr>`;
      dh += `<tr><td colspan="8" style="padding:8px 6px 3px;color:${C.gold};font-weight:700">${MK[m].name}</td></tr>` + (d.weeks || []).map(w => row(w.week, w)).join("") +
        (d.five ? row("Five weeks", d.five, true) : "") + (d.share ? `<tr style="text-align:right;color:${C.muted}"><td style="text-align:left;padding:3px 6px">Share of five weeks</td>${TIERS.map(([t]) => `<td style="padding:3px 6px">${pc(d.share[t])}</td>`).join("")}<td colspan="3"></td></tr>` : "") +
        (d.estimate ? row("Model estimate, week to " + (d.estimate.label || ""), d.estimate, true) : ""); });
    dt.innerHTML = dh;
    box.appendChild(card("Tier drivers: where the model-explained flow came from (k lots)", dt));

    // Read
    const rd = el("div", {});
    (D.read || []).forEach(s => { const isOpen = openNotes ? openNotes.has(s.title) : /shows us|stand now/i.test(s.title);
      const d = el("details", { open: isOpen ? "" : null, style: { marginBottom: "6px" } });
      if (!isOpen) d.removeAttribute("open");
      d.appendChild(el("summary", { style: { cursor: "pointer", color: C.gold, fontWeight: "700", fontSize: "12px" } }, s.title));
      s.lines.forEach(l => d.appendChild(el("div", { style: { color: C.text, fontSize: "12.5px", lineHeight: "1.6", margin: "4px 0 4px 12px" } }, l)));
      rd.appendChild(d); });
    box.appendChild(card("Desk read (from the workbook)", rd));

    // Charts
    const ly = (o) => ({ ...plotLayout, paper_bgcolor: "transparent", plot_bgcolor: "transparent", margin: { t: 10, b: 40, l: 55, r: 20 }, ...o });
    const cfg = { displayModeBar: false, responsive: true };
    requestAnimationFrame(() => {
      ["brent", "wti"].forEach(m => {
        const share = (D.drivers[m] || {}).share || {}, five = (D.drivers[m] || {}).five || {};
        const ord = [...TIERS].reverse();
        try { Plotly.newPlot(`${uid}-td-${m}`, [{ type: "bar", orientation: "h", y: ord.map(t => t[1].split(" (")[0]), x: ord.map(t => (share[t[0]] || 0) * 100), marker: { color: ord.map(t => t[2]) },
          text: ord.map(t => `${pc(share[t[0]])} (${sg(five[t[0]], 0)}k)`), textposition: "outside", hoverinfo: "skip" }],
          ly({ showlegend: false, title: { text: "Tier drivers, last 5 weeks", font: { size: 11, color: C.muted }, x: 0 }, margin: { t: 28, b: 20, l: 70, r: 80 }, xaxis: { range: [0, 100], showgrid: false, ticksuffix: "%" }, yaxis: { gridcolor: "transparent" } }), cfg); } catch (e) {}
        const maxN = Math.max(...TIERS.map(([t]) => D.beta.filter(r => tierKey(r.tier) === t).length));
        const z = [], tx = [];
        [...TIERS].reverse().forEach(([t]) => { const rows = D.beta.filter(r => tierKey(r.tier) === t); z.push(Array.from({ length: maxN }, (_, i) => rows[i] ? rows[i][m] : null)); tx.push(Array.from({ length: maxN }, (_, i) => rows[i] ? rows[i].lb + "d<br>" + sg(rows[i][m], 1) : "")); });
        const mx = Math.max(...D.beta.map(r => Math.abs(r[m] || 0)));
        try { Plotly.newPlot(`${uid}-hm-${m}`, [{ type: "heatmap", z, text: tx, texttemplate: "%{text}", textfont: { size: 9 }, hoverinfo: "text", colorscale: "RdBu", reversescale: true, zmin: -mx, zmax: mx, xgap: 2, ygap: 4,
          y: [...TIERS].reverse().map(([t, n]) => `${n.split(" (")[0]} · sum ${sg(D.beta.filter(r => tierKey(r.tier) === t).reduce((a, r) => a + (r[m] || 0), 0), 0)}`), colorbar: { title: { text: "β" }, thickness: 10 } }],
          ly({ showlegend: false, xaxis: { visible: false }, yaxis: { gridcolor: "transparent" }, margin: { t: 6, b: 6, l: 150, r: 10 } }), cfg); } catch (e) {}
        const F = D.fit.slice(-Math.min(st.weeks, D.fit.length)), e = (D.drivers[m] || {}).estimate || {};
        const k = MK[m].s; const lastW = F.length ? F[F.length - 1].week : null;
        const estX = lastW ? new Date(new Date(lastW).getTime() + 7 * 864e5).toISOString().slice(0, 10) : null;
        try { Plotly.newPlot(`${uid}-fit-${m}`, [
          { type: "bar", name: "reported", x: F.map(r => r.week), y: F.map(r => r[k + "_rep"]), marker: { color: "#6b7280" } },
          { type: "scatter", mode: "lines+markers", name: "model", x: F.map(r => r.week), y: F.map(r => r[k + "_mod"]), line: { color: C.blue, width: 2 }, marker: { size: 4 } },
          ...(isN(e.model) && estX ? [{ type: "scatter", mode: "markers+text", name: "this week (model)", x: [estX], y: [e.model], marker: { color: "#f97316", size: 10 }, text: [sg(e.model, 0)], textposition: "middle right", textfont: { color: "#f97316" } }] : []),
        ], ly({ yaxis: { gridcolor: "#1e293b", title: { text: "k lots", font: { size: 10 } } }, hovermode: "x unified", legend: { orientation: "h", y: -0.15, font: { size: 11, color: C.text } } }), cfg); } catch (err) {}
      });
      const S = D.signals, k = sm.s, shapes = [], ann = [];
      TIERS.forEach(([t, n, c]) => { const r = S.filter(x => tierKey(x.tier) === t); if (!r.length) return;
        shapes.push({ type: "rect", xref: "x", yref: "paper", x0: r[0].lb - 2.5, x1: r[r.length - 1].lb + 2.5, y0: 0, y1: 1, fillcolor: c, opacity: 0.07, line: { width: 0 } });
        ann.push({ x: (r[0].lb + r[r.length - 1].lb) / 2, y: 1, yref: "paper", text: n.split(" (")[0], showarrow: false, font: { size: 10, color: c }, yanchor: "bottom" }); });
      try { Plotly.newPlot(`${uid}-sig`, [
        { x: S.map(r => r.lb), y: S.map(r => r[k + "0"]), name: D.signal_dates[0], line: { color: "#9ca3af" } },
        { x: S.map(r => r.lb), y: S.map(r => r[k + "1"]), name: D.signal_dates[1], line: { color: C.blue, width: 3 } },
      ], ly({ shapes: [...shapes, { type: "line", xref: "paper", x0: 0, x1: 1, y0: 0, y1: 0, line: { color: "#475569", width: 1 } }], annotations: ann, margin: { t: 22, b: 40, l: 50, r: 20 },
        xaxis: { title: { text: "lookback, trading days", font: { size: 10 } }, gridcolor: "#1e293b" }, yaxis: { range: [-1, 1], gridcolor: "#1e293b", title: { text: "signal (−1 short … +1 long)", font: { size: 10 } } } }), cfg); } catch (e) {}
      const hl = [], ha = [];
      const pull = (D.pull[st.mkt] || {}).price;
      const lvl = (y, c, t, dash) => { hl.push({ type: "line", xref: "paper", x0: 0, x1: 1, y0: y, y1: y, line: { color: c, width: 1.3, dash: dash || "solid" } }); ha.push({ xref: "paper", x: 1, y, text: t, showarrow: false, xanchor: "right", yanchor: "bottom", font: { size: 10, color: c } }); };
      if (isN(pull)) lvl(pull, "#94a3b8", `model pull ${f1(pull, 2)}`, "dot");
      if (L[st.mkt] && isN(L[st.mkt].price)) lvl(L[st.mkt].price, C.green, `${L[st.mkt].live ? "live" : "last"} ${f1(L[st.mkt].price, 2)}`, "dash");
      if (st.mkt === "brent" && D.vendor) { (D.vendor.buy || []).forEach(v => lvl(v, "#f97316", `vendor buys ${f1(v, 2)}`)); (D.vendor.sell || []).forEach(v => lvl(v, "#f97316", `vendor sells ${f1(v, 2)}`)); }
      try { Plotly.newPlot(`${uid}-flip`, [{ x: S.map(r => r.lb), y: S.map(r => r[k + "flip"]), name: "flip price", line: { color: C.blue, width: 3 }, hovertemplate: "%{x}d: %{y:.2f}<extra></extra>" }],
        ly({ shapes: [...shapes, ...hl], annotations: [...ann, ...ha], showlegend: false, margin: { t: 22, b: 40, l: 55, r: 20 }, hovermode: "closest",
          xaxis: { title: { text: "lookback, trading days", font: { size: 10 } }, gridcolor: "#1e293b" }, yaxis: { gridcolor: "#1e293b", title: { text: "$/bbl", font: { size: 10 } } } }), cfg); } catch (e) {}
    });
  }

  async function renderOIVol(box) {
    if (!box._ovState) box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading OI & Volume…</div>';
    await new Promise(res => loadPlotly(res));
    let D, P;
    try {
      const [r1, r2] = await Promise.all([fetch("/api/oivol"), fetch("/api/pricemon")]);
      if (!r1.ok) throw new Error(await r1.text());
      D = await r1.json(); P = r2.ok ? await r2.json() : { series: [], dates: [], values: {} };
    } catch (e) { box.innerHTML = `<div style="color:#ef4444;padding:40px;">Failed to load OI & Volume: ${e.message}</div>`; return; }
    box.innerHTML = "";
    if (!box._ovTimer) box._ovTimer = setInterval(() => { if (box.offsetParent !== null) renderOIVol(box); }, 120000);
    if (!D.series || !D.series.length) {
      box.appendChild(card("OI & Volume Analysis", "No volume / open-interest data yet. Keep the price workbook (with its \"Volume and OI\" sheet) open on the Bloomberg PC and run run_bridge.bat."));
      return;
    }
    const isN = v => typeof v === "number" && isFinite(v);
    const S = D.series, dates = D.dates, V = D.values, N = dates.length;
    const today = (D.generated || "").slice(0, 10);
    const WINS = { "3M": 63, "6M": 126, "1Y": 252, "All": 1e9 };
    const fk = v => !isN(v) ? "—" : Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(2) + "m" : Math.abs(v) >= 1e3 ? (v / 1e3).toFixed(1) + "k" : Math.round(v) + "";
    const sk = v => !isN(v) ? "—" : (v >= 0 ? "+" : "") + fk(v);
    const sp = v => !isN(v) ? "—" : (v >= 0 ? "+" : "") + v.toFixed(1) + "%";
    const sc = v => !isN(v) ? C.muted : v > 0 ? C.green : v < 0 ? C.red : C.muted;
    const mean = a => { const b = a.filter(isN); return b.length ? b.reduce((p, r) => p + r, 0) / b.length : null; };
    const sd = a => { const b = a.filter(isN), m = mean(b); return b.length > 1 ? Math.sqrt(b.reduce((p, r) => p + (r - m) ** 2, 0) / (b.length - 1)) : null; };
    const pctl = (arr, v) => { const a = arr.filter(isN); if (!a.length || !isN(v)) return null; return 100 * a.filter(x => x <= v).length / a.length; };

    // commodity -> {tot vol, tot OI, contracts [{t, vol, oi}]}
    const G = [];
    S.forEach(s => {
      let g = G.find(x => x.name === s.group); if (!g) { g = { name: s.group, contracts: [] }; G.push(g); }
      if (s.field === "FUT_AGGTE_VOL") g.tv = s.key; else if (s.field === "FUT_AGGTE_OPEN_INT") g.toi = s.key;
      else { let c = g.contracts.find(x => x.t === s.ticker); if (!c) { c = { t: s.ticker, label: s.label.replace(/ (volume|open interest)$/i, "") }; g.contracts.push(c); }
        if (s.field === "PX_VOLUME") c.vol = s.key; if (s.field === "OPEN_INT") c.oi = s.key; }
    });
    G.forEach(g => g.front = (g.contracts[0] || {}).t || (g.tv || "").split("|")[0]);
    // Front-month price on the OI dates (from Price Monitor).
    const pIdx = {}; (P.dates || []).forEach((d, i) => pIdx[d] = i);
    const pKey = t => { const pv = P.values || {}; if (pv[t]) return t;
      const c = (P.series || []).filter(x => x.ticker === t); return ((c.find(x => !x.field || x.field === "PX_LAST") || c[0]) || {}).key; };
    const priceOn = t => { const a = (P.values || {})[pKey(t)]; return a ? dates.map(d => pIdx[d] != null ? a[pIdx[d]] : null) : dates.map(() => null); };
    // Last complete session: today's row is partial until the close.
    const closeIdx = k => { const a = V[k] || []; let last = -1; for (let i = N - 1; i >= 0; i--) if (isN(a[i])) { if (last < 0) last = i; if (dates[i] < today || !today) return i; } return last; };
    // Index n sessions before i, counting only rows where both series printed.
    const pairBack = (a, b, i, n) => { let j = i, m = 0; while (j > 0 && m < n) { j--; if (isN(a[j]) && isN(b[j])) m++; } return m === n ? j : -1; };
    const back = (a, i, n) => { let j = i, m = 0; while (j > 0 && m < n) { j--; if (isN(a[j])) m++; } return m === n ? a[j] : null; };

    const st = box._ovState || { win: "1Y", sel: G[0].name };
    box._ovState = st; if (!G.find(g => g.name === st.sel)) st.sel = G[0].name;
    const winStart = () => Math.max(0, N - WINS[st.win]);

    function metrics(g) {
      const vA = V[g.tv] || [], oA = V[g.toi] || [], pA = priceOn(g.front);
      const vi = closeIdx(g.tv), oi = closeIdx(g.toi), W = winStart();
      const vol = vi >= 0 ? vA[vi] : null, avg20 = mean(vA.slice(Math.max(0, vi - 20), vi));
      const OI = oi >= 0 ? oA[oi] : null;
      const d1 = isN(OI) && isN(back(oA, oi, 1)) ? OI - back(oA, oi, 1) : null;
      const d5 = isN(OI) && isN(back(oA, oi, 5)) ? OI - back(oA, oi, 5) : null;
      const d21 = isN(OI) && isN(back(oA, oi, 21)) ? OI - back(oA, oi, 21) : null;
      const px = oi >= 0 ? pA[oi] : null, j5 = isN(OI) && isN(px) ? pairBack(oA, pA, oi, 5) : -1;
      const dp5 = j5 >= 0 ? px - pA[j5] : null, r5 = j5 >= 0 ? OI - oA[j5] : null, px0 = j5 >= 0 ? pA[j5] : null;
      const c1 = g.contracts[0], c2 = g.contracts[1];
      const f1 = c1 && c1.oi ? (V[c1.oi] || [])[closeIdx(c1.oi)] : null;
      const v1 = c1 && c1.vol ? (V[c1.vol] || [])[closeIdx(c1.vol)] : null, v2 = c2 && c2.vol ? (V[c2.vol] || [])[closeIdx(c2.vol)] : null;
      let regime = "—", rc = C.muted;
      if (isN(dp5) && isN(r5)) {
        if (dp5 > 0 && r5 > 0) { regime = "New longs"; rc = C.green; } else if (dp5 < 0 && r5 > 0) { regime = "New shorts"; rc = C.red; }
        else if (dp5 > 0 && r5 < 0) { regime = "Short covering"; rc = "#f59e0b"; } else if (dp5 < 0 && r5 < 0) { regime = "Long liquidation"; rc = C.purple; }
      }
      const live = s => (S.find(x => x.key === s) || {}).live;
      return { vol, vDate: vi >= 0 ? dates[vi] : null, rv: isN(vol) && avg20 ? vol / avg20 : null, vP: pctl(vA.slice(W, vi + 1), vol),
        OI, oDate: oi >= 0 ? dates[oi] : null, d1, d5, d21, d5p: isN(d5) && isN(OI - d5) && OI - d5 ? 100 * d5 / (OI - d5) : null,
        oP: pctl(oA.slice(W, oi + 1), OI), oZ: (() => { const w = oA.slice(W, oi + 1), s_ = sd(w); return isN(OI) && s_ ? (OI - mean(w)) / s_ : null; })(),
        px, dp5, r5, r5p: isN(r5) && OI - r5 ? 100 * r5 / (OI - r5) : null, dp5p: isN(dp5) && px0 ? 100 * dp5 / Math.abs(px0) : null, regime, rc, front: isN(f1) && OI ? 100 * f1 / OI : null, roll: isN(v1) && isN(v2) && v1 ? v2 / v1 : null,
        liveVol: live(g.tv), liveOI: live(g.toi) };
    }
    const plot = (div, tr, lay) => { try { Plotly.newPlot(div, tr, lay, { responsive: true, displayModeBar: false }); } catch (e) { div.textContent = e.message; } };
    const lay = (title, extra) => Object.assign({ title: { text: title, font: { color: C.text, size: 13 } }, paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
      font: { color: C.muted, size: 11 }, legend: { orientation: "h", y: -0.18, font: { size: 10 } }, margin: { l: 60, r: 55, t: 40, b: 45 },
      xaxis: { gridcolor: "#1e293b" }, yaxis: { gridcolor: "#1e293b" } }, extra || {});
    const chart = h => el("div", { style: { width: "100%", height: (h || 340) + "px" } });
    const pill = (txt, on, act) => el("button", { onclick: on, style: { background: act ? C.accent : "#0f172a", color: act ? "#04111f" : C.text, border: `1px solid ${act ? C.accent : C.border}`,
      borderRadius: "14px", padding: "3px 10px", fontSize: "11.5px", cursor: "pointer", margin: "0 6px 6px 0", fontWeight: act ? "700" : "500" } }, txt);

    const age = D.age_seconds, fresh = isN(age) && age < 180;
    box.appendChild(el("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px", marginBottom: "12px" } }, [
      el("div", {}, [el("div", { style: { fontSize: "20px", fontWeight: "800", color: C.text } }, "OI & Volume Analysis"),
        el("div", { style: { fontSize: "12px", color: C.muted } }, `${G.length} markets · ${S.length} series · ${N} daily rows ${dates[0]} → ${dates[N - 1]} · Bloomberg FUT_AGGTE_VOL / FUT_AGGTE_OPEN_INT / PX_VOLUME / OPEN_INT · lots`)]),
      el("span", { style: { fontSize: "11.5px", padding: "4px 10px", borderRadius: "12px", background: fresh ? "rgba(16,185,129,.15)" : "rgba(245,158,11,.15)", color: fresh ? C.green : "#f59e0b", border: `1px solid ${fresh ? C.green : "#f59e0b"}` } },
        fresh ? `Bloomberg live · ${Math.round(age)}s ago` : `Cached · last push ${D.generated ? D.generated.slice(0, 16).replace("T", " ") + " UTC" : "—"}`)]));
    const ctl = el("div", { style: { marginBottom: "8px" } }); box.appendChild(ctl);
    const readCard = card("Read"); box.appendChild(readCard);
    const tblCard = card("All markets — last close (today's partial session excluded)"); box.appendChild(tblCard);
    const xCard = card("Cross-market"); box.appendChild(xCard);
    const selCard = card("Selected market"); box.appendChild(selCard);
    box.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, margin: "4px 0 20px" } }, "Regime = 1-week change in front-month price vs 1-week change in total open interest: price↑ OI↑ new longs, price↓ OI↑ new shorts, price↑ OI↓ short covering, price↓ OI↓ long liquidation. Rel. volume = last close ÷ prior 20-day average. Roll ratio = 2nd-month ÷ 1st-month volume (>1 = the market is rolling). Bloomberg reports total OI a day late, so the latest OI date can lag volume by one session; generic 1st/2nd/3rd contracts jump on roll days."));

    function drawCtl() {
      ctl.innerHTML = "";
      const r = el("div", { style: { display: "flex", alignItems: "center", flexWrap: "wrap", gap: "4px" } });
      r.appendChild(el("span", { style: { fontSize: "11px", color: C.muted, marginRight: "6px" } }, "Window"));
      Object.keys(WINS).forEach(w => r.appendChild(pill(w, () => { st.win = w; drawAll(); }, st.win === w)));
      r.appendChild(el("span", { style: { fontSize: "11px", color: C.muted, margin: "0 6px 0 14px" } }, "Market"));
      G.forEach(g => r.appendChild(pill(g.name, () => { st.sel = g.name; drawCtl(); drawTable(); drawSel(); }, st.sel === g.name)));
      ctl.appendChild(r);
    }
    function drawRead(M) {
      [...readCard.children].slice(1).forEach(c => c.remove());
      const ord = n => { n = Math.round(n); const t = n % 100, u = n % 10; return n + (t >= 11 && t <= 13 ? "th" : u === 1 ? "st" : u === 2 ? "nd" : u === 3 ? "rd" : "th"); };
      const hi = G.filter(g => isN(M[g.name].oP) && M[g.name].oP >= 80).map(g => `${g.name} ${ord(M[g.name].oP)}`);
      const lo = G.filter(g => isN(M[g.name].oP) && M[g.name].oP <= 20).map(g => `${g.name} ${ord(M[g.name].oP)}`);
      const hot = G.filter(g => isN(M[g.name].rv) && M[g.name].rv >= 1.3).map(g => `${g.name} ${M[g.name].rv.toFixed(1)}×`);
      const rolling = G.filter(g => isN(M[g.name].roll) && M[g.name].roll > 1).map(g => g.name);
      const reg = G.filter(g => M[g.name].regime !== "—").map(g => `${g.name}: ${M[g.name].regime} (OI ${sk(M[g.name].r5)}, px ${isN(M[g.name].dp5) ? (M[g.name].dp5 >= 0 ? "+" : "") + M[g.name].dp5.toFixed(2) : "—"})`);
      const line = (k, v) => el("div", { style: { fontSize: "12.5px", color: C.text, margin: "3px 0" } }, [el("span", { style: { color: C.muted } }, k + ": "), el("span", {}, v)]);
      readCard.appendChild(line("1-week regime", reg.join(" · ") || "—"));
      readCard.appendChild(line(`OI high in ${st.win} range (≥80th pctl)`, hi.join(", ") || "none"));
      readCard.appendChild(line(`OI low in ${st.win} range (≤20th pctl)`, lo.join(", ") || "none"));
      readCard.appendChild(line("Heavy volume (≥1.3× 20-day avg)", hot.join(", ") || "none"));
      readCard.appendChild(line("Rolling (2nd-month volume > 1st)", rolling.join(", ") || "none"));
    }
    function drawTable() {
      [...tblCard.children].slice(1).forEach(c => c.remove());
      const M = {}; G.forEach(g => M[g.name] = metrics(g)); drawRead(M);
      const wrap = el("div", { style: { overflow: "auto" } });
      const T = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12px", color: C.text } });
      const H = ["Market", "Volume", "Rel. vol", `Vol pctl ${st.win}`, "Total OI", "OI Δ1d", "OI Δ1w", "OI Δ1w %", "OI Δ1m", `OI pctl ${st.win}`, "OI z", "Front px Δ1w", "Regime (1w)", "Front-month OI share", "Roll ratio", "Live vol / OI"];
      T.appendChild(el("tr", {}, H.map((t, i) => el("th", { style: { position: "sticky", top: 0, background: "#0b101c", textAlign: i ? "right" : "left", padding: "6px", borderBottom: `1px solid ${C.border}`, color: C.muted, whiteSpace: "nowrap" } }, t))));
      G.forEach(g => {
        const m = M[g.name];
        const td = (v, col, al) => el("td", { style: { padding: "4px 6px", textAlign: al || "right", color: col || C.text, borderBottom: "1px solid #111a2e", whiteSpace: "nowrap" } }, v);
        T.appendChild(el("tr", { style: { cursor: "pointer", background: g.name === st.sel ? "rgba(56,189,248,.10)" : "" }, onclick: () => { st.sel = g.name; drawCtl(); drawTable(); drawSel(); } }, [
          td(g.name, null, "left"), td(fk(m.vol)), td(isN(m.rv) ? m.rv.toFixed(2) + "×" : "—", isN(m.rv) && m.rv >= 1.3 ? "#f59e0b" : null), td(isN(m.vP) ? Math.round(m.vP) + "" : "—"),
          td(fk(m.OI)), td(sk(m.d1), sc(m.d1)), td(sk(m.d5), sc(m.d5)), td(sp(m.d5p), sc(m.d5p)), td(sk(m.d21), sc(m.d21)),
          td(isN(m.oP) ? Math.round(m.oP) + "" : "—", isN(m.oP) && (m.oP >= 80 || m.oP <= 20) ? "#f59e0b" : null), td(isN(m.oZ) ? (m.oZ >= 0 ? "+" : "") + m.oZ.toFixed(1) : "—"),
          td(isN(m.dp5) ? (m.dp5 >= 0 ? "+" : "") + m.dp5.toFixed(2) : "—", sc(m.dp5)), td(m.regime, m.rc), td(isN(m.front) ? m.front.toFixed(0) + "%" : "—"),
          td(isN(m.roll) ? m.roll.toFixed(2) : "—", isN(m.roll) && m.roll > 1 ? "#f59e0b" : null), td(`${fk(m.liveVol)} / ${fk(m.liveOI)}`, C.muted)]));
      });
      wrap.appendChild(T); tblCard.appendChild(wrap);
      const dts = [...new Set(G.map(g => M[g.name].oDate).filter(Boolean))].sort();
      tblCard.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginTop: "6px" } }, `Click a row to chart it · OI as of ${dts.join(" / ") || "—"} · Live = today so far (row "Current (live)")`));
      drawX(M);
    }
    function drawX(M) {
      [...xCard.children].slice(1).forEach(c => c.remove());
      const g2 = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" } }), c1 = chart(320), c2 = chart(320);
      g2.appendChild(c1); g2.appendChild(c2); xCard.appendChild(g2);
      const nm = G.map(g => g.name);
      plot(c1, [{ x: nm, y: nm.map(n => M[n].oP), type: "bar", name: "OI percentile", marker: { color: nm.map(n => { const p = M[n].oP; return !isN(p) ? "#334155" : p >= 80 ? C.red : p <= 20 ? C.cyan : "#64748b"; }) } },
        { x: nm, y: nm.map(n => M[n].vP), type: "scatter", mode: "markers", name: "volume percentile", marker: { color: C.gold, size: 10, symbol: "diamond" } }],
        lay(`Open interest and volume percentile vs ${st.win} range`, { yaxis: { range: [0, 100], gridcolor: "#1e293b" } }));
      plot(c2, [{ x: nm.map(n => M[n].r5p), y: nm.map(n => M[n].dp5p), text: nm, mode: "markers+text", textposition: "top center",
        marker: { size: 12, color: nm.map(n => M[n].rc) }, hovertemplate: "%{text}<br>OI Δ1w %{x:.1f}%<br>price Δ1w %{y:.1f}%<extra></extra>" }],
        lay("1-week price change vs open-interest change (%)", { showlegend: false, xaxis: { title: "OI Δ1w %", zeroline: true, zerolinecolor: "#475569", gridcolor: "#1e293b" }, yaxis: { title: "front price Δ1w %", zeroline: true, zerolinecolor: "#475569", gridcolor: "#1e293b" },
          annotations: [["New longs", .98, .98, "right", "top"], ["Short covering", .02, .98, "left", "top"], ["New shorts", .98, .02, "right", "bottom"], ["Long liquidation", .02, .02, "left", "bottom"]].map(([t, x, y, xa, ya]) => ({ text: t, x, y, xref: "paper", yref: "paper", xanchor: xa, yanchor: ya, showarrow: false, font: { size: 10, color: "#64748b" } })) }));
    }
    function drawSel() {
      [...selCard.children].slice(1).forEach(c => c.remove());
      const g = G.find(x => x.name === st.sel), W = winStart(), x = dates.slice(W);
      const oA = (V[g.toi] || []).slice(W), vA = (V[g.tv] || []).slice(W), pA = priceOn(g.front).slice(W);
      const avg = vA.map((_, i) => i < 19 ? null : mean(vA.slice(i - 19, i + 1)));
      const grid = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" } }), c1 = chart(), c2 = chart(), c3 = chart(), c4 = chart(), c5 = chart(330);
      [c1, c2, c3, c4].forEach(c => grid.appendChild(c)); selCard.appendChild(grid); selCard.appendChild(c5);
      const y2 = { overlaying: "y", side: "right", showgrid: false, title: g.front + " price" };
      plot(c1, [{ x, y: oA, mode: "lines", name: "total OI", line: { color: C.accent, width: 2 }, connectgaps: true },
        { x, y: pA, mode: "lines", name: g.front + " price", yaxis: "y2", line: { color: C.gold, width: 1.4 }, connectgaps: true }],
        lay(`${g.name} — total open interest vs front-month price`, { yaxis2: y2 }));
      plot(c2, [{ x, y: vA, type: "bar", name: "total volume", marker: { color: "#334155" } }, { x, y: avg, mode: "lines", name: "20-day avg", line: { color: C.gold, width: 2 } }],
        lay(`${g.name} — total daily volume`));
      const cols = [C.accent, C.purple, C.cyan, C.green, C.red, "#f59e0b"];
      plot(c3, g.contracts.filter(c => c.oi).map((c, i) => ({ x, y: (V[c.oi] || []).slice(W), name: c.label, stackgroup: "oi", mode: "lines", line: { width: 0.5, color: cols[i % 6] } })),
        lay(`${g.name} — open interest by contract (1st / 2nd / 3rd)`));
      plot(c4, g.contracts.filter(c => c.vol).map((c, i) => ({ x, y: (V[c.vol] || []).slice(W), name: c.label, type: "bar", marker: { color: cols[i % 6] } })),
        lay(`${g.name} — volume by contract (roll activity)`, { barmode: "stack" }));
      // Rolling 5-session OI change vs price change.
      const oF = V[g.toi] || [], pF = priceOn(g.front), sx = [], sy = [], st_ = [], ci = [];
      for (let i = W; i < N; i++) { if (!isN(oF[i]) || !isN(pF[i])) continue; const j = pairBack(oF, pF, i, 5);
        if (j >= 0) { sx.push(oF[i] - oF[j]); sy.push(pF[i] - pF[j]); st_.push(dates[i]); ci.push(i); } }
      plot(c5, [{ x: sx, y: sy, text: st_, mode: "markers", marker: { size: 6, color: ci, colorscale: "Viridis", opacity: .8 }, hovertemplate: "%{text}<br>OI Δ5d %{x:,.0f}<br>price Δ5d %{y:.2f}<extra></extra>", name: "5-day windows" },
        ...(sx.length ? [{ x: [sx[sx.length - 1]], y: [sy[sy.length - 1]], mode: "markers", name: "latest", marker: { color: C.red, size: 12, symbol: "star" } }] : [])],
        lay(`${g.name} — 5-day OI change vs 5-day ${g.front} price change (dark = older)`, { xaxis: { title: "OI Δ5d (lots)", zeroline: true, zerolinecolor: "#475569", gridcolor: "#1e293b" }, yaxis: { title: "price Δ5d", zeroline: true, zerolinecolor: "#475569", gridcolor: "#1e293b" } }));
    }
    function drawAll() { drawCtl(); drawTable(); drawSel(); }
    drawAll();
  }

  // ─── VOLUME & OI TRACKER TAB (/api/voloi + live /api/voloi/live + COT) ───
  // 3-min volume anomaly flags vs a rolling baseline, cumulative signed-volume
  // (buying/selling pressure), daily OI regime (ΔOI vs Δprice), and a
  // CFTC-COT correlation that produces a potential-direction read.
  async function renderVOLOI(box) {
    box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading Volume & OI Tracker…</div>';
    let base, cot = null;
    try {
      const r = await fetch("/api/voloi");
      if (!r.ok) throw new Error(await r.text());
      base = await r.json();
    } catch (e) {
      box.innerHTML = `<div style="color:#ef4444;padding:40px;">Failed to load Volume & OI: ${e.message}</div>`;
      return;
    }
    try { const rc = await fetch("/api/cot/net-positioning"); if (rc.ok) cot = await rc.json(); } catch (e) { cot = null; }

    box.innerHTML = "";
    const COMMS = ["Brent", "RBOB", "Gasoil"];
    const CONTRACTS = { Brent: ["CO1", "CO2"], RBOB: ["XB1", "XB2"], Gasoil: ["QS1", "QS2"] };
    const Z_ELEV = 2, Z_EXTREME = 3, BASE_WIN = 100, SESSION_BARS = 700;

    const num = v => (typeof v === "number" && isFinite(v)) ? v : null;
    const fmt = (v, d) => v == null ? "—" : v.toLocaleString(undefined, { minimumFractionDigits: d || 0, maximumFractionDigits: d || 0 });
    const sgn = (v, d) => v == null ? "—" : (v >= 0 ? "+" : "") + fmt(v, d);
    const sCol = v => v == null ? C.muted : v > 0 ? C.green : v < 0 ? C.red : C.muted;

    function plot(div, traces, layout) { try { Plotly.newPlot(div, traces, layout, { responsive: true, displayModeBar: false }); } catch (e) { div.innerHTML = `<div style="color:#ef4444;padding:12px">${e.message}</div>`; } }
    function chartDiv(h) { return el("div", { style: { width: "100%", height: (h || 380) + "px" } }); }
    function baseLayout(title, extra) {
      return Object.assign({
        title: { text: title, font: { color: C.text, size: 13 } },
        paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)",
        font: { color: C.muted, size: 11 }, showlegend: true,
        legend: { orientation: "h", y: -0.2, font: { size: 10 } },
        margin: { l: 60, r: 60, t: 40, b: 55 },
        xaxis: { gridcolor: "#1e293b", color: C.muted, tickfont: { size: 10 } },
        yaxis: { gridcolor: "#1e293b", color: C.muted },
      }, extra || {});
    }

    // merge live tail bars onto the shipped baseline (append newer timestamps)
    function mergeLive(baseObj, live) {
      const out = JSON.parse(JSON.stringify(baseObj));
      if (!live || !live.data) return out;
      const ld = live.data;
      if (ld.intraday) {
        Object.keys(ld.intraday).forEach(code => {
          const b = out.intraday[code], l = ld.intraday[code];
          if (!b) { out.intraday[code] = l; return; }
          const last = b.t[b.t.length - 1];
          l.t.forEach((ts, i) => { if (ts > last) { b.t.push(ts); b.p.push(l.p[i]); b.v.push(l.v[i]); } });
          // update the final (in-progress) bar if same timestamp
          const li = l.t.indexOf(last);
          if (li >= 0) { b.p[b.p.length - 1] = l.p[li]; b.v[b.v.length - 1] = l.v[li]; }
        });
      }
      if (ld.oi) out.oi = Object.assign(out.oi, ld.oi);
      return out;
    }

    // rolling volume z-score + direction flags for a contract's bars
    function anomalies(series) {
      const t = series.t, p = series.p, v = series.v, n = v.length;
      const z = new Array(n).fill(null), flag = new Array(n).fill(0), dir = new Array(n).fill(0);
      for (let i = 0; i < n; i++) {
        const s = v.slice(Math.max(0, i - BASE_WIN), i).filter(x => x != null);
        if (s.length >= 20) {
          const m = s.reduce((a, b) => a + b, 0) / s.length;
          const sd = Math.sqrt(s.reduce((a, b) => a + (b - m) * (b - m), 0) / s.length) || 1;
          z[i] = (v[i] - m) / sd;
          flag[i] = Math.abs(z[i]) >= Z_EXTREME ? 2 : Math.abs(z[i]) >= Z_ELEV ? 1 : 0;
          const dp = i > 0 && p[i] != null && p[i - 1] != null ? p[i] - p[i - 1] : 0;
          dir[i] = dp > 0 ? 1 : dp < 0 ? -1 : 0;
        }
      }
      return { z, flag, dir };
    }
    function sessionOf(ts) { return ts.slice(0, 10); }

    // ── header ──
    const hdr = el("div", { style: { display: "flex", alignItems: "center", gap: "14px", marginBottom: "14px", flexWrap: "wrap" } });
    hdr.appendChild(el("div", { style: { fontSize: "20px", fontWeight: "800", color: C.amber } }, "📊 Volume & OI Tracker"));
    hdr.appendChild(el("span", { style: { color: C.muted, fontSize: "12px" } }, "Contract:"));
    const csel = el("select", { style: { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "6px", padding: "7px 12px", fontSize: "13px", fontWeight: "600" } });
    COMMS.forEach(cm => CONTRACTS[cm].forEach(code => { const o = document.createElement("option"); o.value = code; o.textContent = (base.intraday[code] || {}).label || code; csel.appendChild(o); }));
    hdr.appendChild(csel);
    const liveBadge = el("span", { style: { fontSize: "11px", fontWeight: "700", padding: "3px 9px", borderRadius: "10px", background: "rgba(148,163,184,0.15)", color: C.muted } }, "○ baseline");
    hdr.appendChild(liveBadge);
    hdr.appendChild(el("span", { style: { color: C.muted, fontSize: "11px", marginLeft: "auto" } }, "3-min bars · anomaly z-score vs " + BASE_WIN + "-bar baseline · not investment advice"));
    box.appendChild(hdr);

    const view = el("div");
    box.appendChild(view);

    let merged = base;

    // ── COT spec signal (single CFTC Managed-Money series loaded on the platform) ──
    function cotSignal() {
      if (!cot || !cot.series || !cot.series.length) return null;
      const s = cot.series, key = "Managed Money";
      const vals = s.map(r => num(r[key])).filter(x => x != null);
      if (vals.length < 6) return null;
      const latest = vals[vals.length - 1];
      const w1 = latest - vals[vals.length - 2];
      const w4 = vals.length >= 5 ? latest - vals[vals.length - 5] : null;
      const win = vals.slice(-104);
      const lo = Math.min(...win), hi = Math.max(...win);
      const pctile = Math.round(100 * win.filter(x => x <= latest).length / win.length);
      const date = s[s.length - 1].date;
      return { latest, w1, w4, pctile, lo, hi, date };
    }

    function oiRegime(commodity) {
      const oi = merged.oi[commodity]; if (!oi) return null;
      const c = oi.contracts[0]; // front contract
      const dates = c.dates, px = c.px, oiv = c.oi;
      // last valid OI (top rows lag / may be null)
      let li = oiv.length - 1; while (li >= 0 && oiv[li] == null) li--;
      let pi = li - 1; while (pi >= 0 && oiv[pi] == null) pi--;
      if (li < 1 || pi < 0) return { oi, c, rows: [] };
      const rows = [];
      let lastIdx = null;
      for (let i = 0; i < oiv.length; i++) {
        if (oiv[i] == null || px[i] == null) continue;
        if (lastIdx != null) {
          const dOI = oiv[i] - oiv[lastIdx], dP = px[i] - px[lastIdx];
          const prevOI = oiv[lastIdx];
          let reg = "—";
          // huge one-day OI jump on the generic front = contract roll, not flow
          if (prevOI && Math.abs(dOI) > 0.4 * prevOI) reg = "Contract roll";
          else if (dOI > 0 && dP > 0) reg = "New longs";
          else if (dOI > 0 && dP < 0) reg = "New shorts";
          else if (dOI < 0 && dP > 0) reg = "Short covering";
          else if (dOI < 0 && dP < 0) reg = "Long liquidation";
          rows.push({ date: dates[i], px: px[i], oi: oiv[i], dOI, dP, reg });
        }
        lastIdx = i;
      }
      return { oi, c, rows, latest: rows[rows.length - 1] };
    }

    function directionCard(commodity, code, flow) {
      const cs = cotSignal(), reg = oiRegime(commodity);
      let score = 0; const notes = [];
      if (cs) {
        const t = cs.w4 != null ? cs.w4 : cs.w1;
        if (t > 0) { score += 1; notes.push(`CFTC Managed-Money net ${sgn(cs.latest, 0)} and building (${sgn(t, 0)} over 4w, ${cs.pctile}%ile) — spec longs adding, bullish tilt.`); }
        else if (t < 0) { score -= 1; notes.push(`CFTC Managed-Money net ${sgn(cs.latest, 0)} and trimming (${sgn(t, 0)} over 4w, ${cs.pctile}%ile) — spec longs cutting, bearish tilt.`); }
        else notes.push(`CFTC Managed-Money net flat at ${fmt(cs.latest, 0)}.`);
      }
      if (reg && reg.latest) {
        const r = reg.latest;
        const m = { "New longs": 1, "Short covering": 0.5, "New shorts": -1, "Long liquidation": -0.5 }[r.reg] || 0;
        score += m;
        notes.push(`Latest OI regime: <b>${r.reg}</b> (ΔOI ${sgn(r.dOI, 0)}, Δprice ${sgn(r.dP, 2)}) — ${m > 0 ? "supportive" : m < 0 ? "negative" : "neutral"}.`);
      }
      if (flow != null) {
        if (flow > 0) { score += 1; notes.push(`Intraday signed volume net <b>buying</b> this session (${sgn(flow, 0)} lots) — demand at the offer.`); }
        else if (flow < 0) { score -= 1; notes.push(`Intraday signed volume net <b>selling</b> this session (${sgn(flow, 0)} lots) — supply at the bid.`); }
      }
      const lean = score >= 1 ? "BULLISH" : score <= -1 ? "BEARISH" : "MIXED / NEUTRAL";
      const col = score >= 1 ? C.green : score <= -1 ? C.red : C.gold;
      const wrap = el("div");
      wrap.appendChild(el("div", { style: { fontSize: "17px", fontWeight: "800", color: col, marginBottom: "8px" } }, `Potential direction — ${commodity}: ${lean}  (score ${sgn(score, 1)})`));
      const ul = el("div", { style: { color: C.text, fontSize: "12.5px", lineHeight: "1.7" } });
      ul.innerHTML = notes.map(n => "• " + n).join("<br>");
      wrap.appendChild(ul);
      wrap.appendChild(el("div", { style: { color: C.muted, fontSize: "10.5px", marginTop: "8px" } }, "Blend of CFTC spec positioning + daily OI regime + intraday volume flow. Directional lean, not investment advice."));
      return wrap;
    }

    function render(code) {
      view.innerHTML = "";
      const s = merged.intraday[code];
      if (!s) { view.appendChild(card("", "No data for " + code)); return; }
      const commodity = s.commodity, u = s.unit;
      const an = anomalies(s);
      const n = s.t.length;
      const start = Math.max(0, n - SESSION_BARS);
      const idx = []; for (let i = start; i < n; i++) idx.push(i);
      const curSession = sessionOf(s.t[n - 1]);

      // session flow (signed volume) + stats
      let flow = 0, sessVol = 0, nElev = 0, nExt = 0, maxV = 0, maxVt = null;
      for (let i = 0; i < n; i++) {
        if (sessionOf(s.t[i]) === curSession) {
          sessVol += s.v[i] || 0;
          if (an.dir[i]) flow += (s.v[i] || 0) * an.dir[i];
          if (an.flag[i] === 1) nElev++; if (an.flag[i] === 2) nExt++;
          if ((s.v[i] || 0) > maxV) { maxV = s.v[i]; maxVt = s.t[i]; }
        }
      }
      // direction / COT card first
      view.appendChild(card("Direction read", directionCard(commodity, code, flow)));

      // stat row
      const stats = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: "8px" } });
      const sc = (l, val, c) => { const b = el("div", { style: { background: C.card, border: "1px solid " + C.border, borderRadius: "8px", padding: "10px 12px", textAlign: "center" } }); b.appendChild(el("div", { style: { fontSize: "10px", color: C.muted, marginBottom: "3px" } }, l)); b.appendChild(el("div", { style: { fontSize: "16px", fontWeight: "700", color: c || C.text } }, val)); return b; };
      stats.appendChild(sc("Latest (" + u + ")", fmt(s.p[n - 1], 2)));
      stats.appendChild(sc("Session volume", fmt(sessVol, 0)));
      stats.appendChild(sc("Net signed vol", sgn(flow, 0), sCol(flow)));
      stats.appendChild(sc("Elevated bars", String(nElev), nElev ? C.gold : C.muted));
      stats.appendChild(sc("Extreme bars", String(nExt), nExt ? C.red : C.muted));
      stats.appendChild(sc("Biggest bar", fmt(maxV, 0) + (maxVt ? " @" + maxVt.slice(11) : "")));
      view.appendChild(card("Session snapshot — " + curSession + " (" + s.label + ")", stats));

      // volume anomaly chart (recent session window)
      const barCol = idx.map(i => an.flag[i] === 2 ? C.red : an.flag[i] === 1 ? C.gold : "#3b4d6b");
      const dV = chartDiv(400);
      view.appendChild(card("3-min volume with anomaly flags + price", dV));
      plot(dV, [
        { x: idx.map(i => s.t[i]), y: idx.map(i => s.v[i]), name: "Volume", type: "bar", marker: { color: barCol }, hovertemplate: "%{x}<br>vol %{y:,.0f}<extra></extra>" },
        { x: idx.map(i => s.t[i]), y: idx.map(i => s.p[i]), name: "Price (" + u + ")", type: "scatter", mode: "lines", line: { color: "#38bdf8", width: 1.5 }, yaxis: "y2", hovertemplate: "%{x}<br>px %{y:,.2f}<extra></extra>" },
      ], baseLayout(s.label + " — volume & price (last " + idx.length + " bars)", {
        yaxis: { title: { text: "Volume (lots)", font: { size: 10, color: C.muted } }, gridcolor: "#1e293b", color: C.muted },
        yaxis2: { title: { text: u, font: { size: 10, color: C.muted } }, overlaying: "y", side: "right", color: "#38bdf8", showgrid: false },
      }));

      // cumulative signed volume (buying/selling pressure) vs price
      const cum = []; let acc = 0;
      idx.forEach(i => { if (an.dir[i]) acc += (s.v[i] || 0) * an.dir[i]; cum.push(acc); });
      const dOBV = chartDiv(320);
      view.appendChild(card("Cumulative signed volume (buying vs selling pressure) vs price", dOBV));
      plot(dOBV, [
        { x: idx.map(i => s.t[i]), y: cum, name: "Cum. signed vol", type: "scatter", mode: "lines", line: { color: C.amber, width: 2 }, fill: "tozeroy", fillcolor: "rgba(245,158,11,0.10)" },
        { x: idx.map(i => s.t[i]), y: idx.map(i => s.p[i]), name: "Price", type: "scatter", mode: "lines", line: { color: "#38bdf8", width: 1.4 }, yaxis: "y2" },
      ], baseLayout("Pressure vs price — divergence flags absorption/exhaustion", {
        yaxis: { title: { text: "Σ signed vol", font: { size: 10, color: C.muted } }, gridcolor: "#1e293b", color: C.muted, zeroline: true, zerolinecolor: "#334155" },
        yaxis2: { title: { text: u, font: { size: 10, color: C.muted } }, overlaying: "y", side: "right", color: "#38bdf8", showgrid: false },
      }));

      // anomaly table (most recent flagged bars)
      const flagged = [];
      for (let i = n - 1; i >= 0 && flagged.length < 25; i--) if (an.flag[i]) flagged.push(i);
      let h = '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:11.5px;color:' + C.text + '">';
      h += '<thead><tr style="background:#111a2e;color:' + C.amber + '">';
      ["Time", "Price", "Δpx", "Volume", "×avg", "z", "Flag", "Flow"].forEach((c, i) => { h += `<th style="padding:6px 8px;text-align:${i === 0 ? "left" : "right"};border:1px solid ${C.border}">${c}</th>`; });
      h += "</tr></thead><tbody>";
      flagged.forEach((i, ri) => {
        const bg = ri % 2 ? "#0f172a" : C.card;
        const dp = i > 0 ? s.p[i] - s.p[i - 1] : null;
        const mult = an.z[i] != null ? (1 + an.z[i] * 0) : null;
        const s2 = s.v.slice(Math.max(0, i - BASE_WIN), i).filter(x => x != null);
        const avg = s2.length ? s2.reduce((a, b) => a + b, 0) / s2.length : null;
        const x = avg ? s.v[i] / avg : null;
        const fl = an.flag[i] === 2 ? "EXTREME" : "Elevated";
        const flc = an.flag[i] === 2 ? C.red : C.gold;
        const flow = an.dir[i] > 0 ? "BUY" : an.dir[i] < 0 ? "SELL" : "—";
        h += `<tr style="background:${bg}">`;
        h += `<td style="padding:4px 8px;border:1px solid ${C.border};text-align:left">${s.t[i].replace("T", " ")}</td>`;
        h += `<td style="padding:4px 8px;border:1px solid ${C.border};text-align:right">${fmt(s.p[i], 2)}</td>`;
        h += `<td style="padding:4px 8px;border:1px solid ${C.border};text-align:right;color:${sCol(dp)}">${sgn(dp, 2)}</td>`;
        h += `<td style="padding:4px 8px;border:1px solid ${C.border};text-align:right;font-weight:700">${fmt(s.v[i], 0)}</td>`;
        h += `<td style="padding:4px 8px;border:1px solid ${C.border};text-align:right">${x == null ? "—" : x.toFixed(1) + "×"}</td>`;
        h += `<td style="padding:4px 8px;border:1px solid ${C.border};text-align:right">${an.z[i] == null ? "—" : an.z[i].toFixed(1)}</td>`;
        h += `<td style="padding:4px 8px;border:1px solid ${C.border};text-align:right;color:${flc};font-weight:700">${fl}</td>`;
        h += `<td style="padding:4px 8px;border:1px solid ${C.border};text-align:right;color:${an.dir[i] > 0 ? C.green : an.dir[i] < 0 ? C.red : C.muted}">${flow}</td>`;
        h += "</tr>";
      });
      h += "</tbody></table></div>";
      const tw = el("div"); tw.innerHTML = h;
      view.appendChild(card("Recent volume anomalies (z ≥ " + Z_ELEV + ")", flagged.length ? tw : "No anomalies in the recent window."));

      // ── Open Interest ──
      const reg = oiRegime(commodity);
      if (reg && reg.oi) {
        const oi = reg.oi, cts = oi.contracts;
        const dOI = chartDiv(360);
        view.appendChild(card(commodity + " open interest & price (daily, 6 months)", dOI));
        const traces = [];
        const oiCol = ["#22c55e", "#8b5cf6"];
        cts.forEach((c, k) => {
          traces.push({ x: c.dates, y: c.oi, name: c.code + " OI", type: "scatter", mode: "lines", line: { color: oiCol[k], width: 2 }, connectgaps: false });
        });
        traces.push({ x: cts[0].dates, y: cts[0].px, name: cts[0].code + " price", type: "scatter", mode: "lines", line: { color: "#38bdf8", width: 1.4 }, yaxis: "y2", connectgaps: false });
        plot(dOI, traces, baseLayout(commodity + " — OI (front/2nd) vs front price", {
          yaxis: { title: { text: "Open interest", font: { size: 10, color: C.muted } }, gridcolor: "#1e293b", color: C.muted },
          yaxis2: { title: { text: oi.unit, font: { size: 10, color: C.muted } }, overlaying: "y", side: "right", color: "#38bdf8", showgrid: false },
        }));

        // OI regime table (recent 15 days)
        const rr = reg.rows.slice(-15).reverse();
        let oh = '<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse;font-size:11.5px;color:' + C.text + '">';
        oh += '<thead><tr style="background:#111a2e;color:' + C.amber + '">';
        ["Date", "Price", "ΔPrice", "OI", "ΔOI", "Regime"].forEach((c, i) => { oh += `<th style="padding:6px 8px;text-align:${i === 0 ? "left" : "right"};border:1px solid ${C.border}">${c}</th>`; });
        oh += "</tr></thead><tbody>";
        const regCol = { "New longs": C.green, "Short covering": "#4ade80", "New shorts": C.red, "Long liquidation": "#f87171" };
        rr.forEach((r, ri) => {
          const bg = ri % 2 ? "#0f172a" : C.card;
          oh += `<tr style="background:${bg}">`;
          oh += `<td style="padding:4px 8px;border:1px solid ${C.border};text-align:left">${r.date}</td>`;
          oh += `<td style="padding:4px 8px;border:1px solid ${C.border};text-align:right">${fmt(r.px, 2)}</td>`;
          oh += `<td style="padding:4px 8px;border:1px solid ${C.border};text-align:right;color:${sCol(r.dP)}">${sgn(r.dP, 2)}</td>`;
          oh += `<td style="padding:4px 8px;border:1px solid ${C.border};text-align:right">${fmt(r.oi, 0)}</td>`;
          oh += `<td style="padding:4px 8px;border:1px solid ${C.border};text-align:right;color:${sCol(r.dOI)}">${sgn(r.dOI, 0)}</td>`;
          oh += `<td style="padding:4px 8px;border:1px solid ${C.border};text-align:right;color:${regCol[r.reg] || C.muted};font-weight:700">${r.reg}</td>`;
          oh += "</tr>";
        });
        oh += "</tbody></table></div>";
        const ow = el("div"); ow.innerHTML = oh;
        view.appendChild(card("OI regime — ΔOI vs Δprice (front contract, last 15 days)", ow));
      }
    }

    // live polling — 3-min volume/OI pushes ~every 50s (vs prices every 5s), so a
    // single skipped push (transient Excel COM error) can leave the feed >120s old.
    // Always merge the newer live bars (they are real, strictly-newer 3-min bars);
    // staleness only drives the badge. Revert to baseline only when there is no
    // live data at all — never throw away bars just because the last push lagged.
    async function refreshLive() {
      try {
        const r = await fetch("/api/voloi/live");
        if (!r.ok) return;
        const live = await r.json();
        const hasData = live && live.data && live.data.intraday && Object.keys(live.data.intraday).length;
        if (hasData) {
          merged = mergeLive(base, live);
          const ss = live.stale_seconds;
          if (ss != null && ss < 600) {
            liveBadge.textContent = "● LIVE";
            liveBadge.style.background = "rgba(34,197,94,0.18)"; liveBadge.style.color = C.green;
          } else {
            const mins = ss != null ? Math.round(ss / 60) : null;
            liveBadge.textContent = mins != null ? ("◐ live · " + mins + "m ago") : "◐ live · delayed";
            liveBadge.style.background = "rgba(245,158,11,0.15)"; liveBadge.style.color = C.gold;
          }
        } else {
          merged = base;
          liveBadge.textContent = "○ baseline";
          liveBadge.style.background = "rgba(148,163,184,0.15)"; liveBadge.style.color = C.muted;
        }
      } catch (e) { /* keep last merged */ }
    }

    csel.addEventListener("change", () => loadPlotly(() => render(csel.value)));
    await refreshLive();
    loadPlotly(() => render(csel.value));
    setInterval(async () => { await refreshLive(); loadPlotly(() => render(csel.value)); }, 20000);
  }


  // ─── GENSCAPE EUROPE TAB ───
  async function renderGspeEurope(box) {
    box.innerHTML = "";
    const hdr = el("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "10px", marginBottom: "15px" } });
    hdr.appendChild(el("h2", { style: { color: C.amber, margin: 0, fontSize: "20px" } }, "🇪🇺 Genscape Europe & UK — Refinery Turnaround Tracker"));

    const controls = el("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" } });
    const lastPulledSpan = el("span", { style: { color: C.muted, fontSize: "11px" } }, "");

    // Region selector
    const regionSel = el("select", { style: { background: C.card, color: C.text, border: `1px solid ${C.border}`, padding: "6px 10px", borderRadius: "4px", fontSize: "12px" } });
    ["All EU+UK", "Europe", "United Kingdom"].forEach(r => {
      const o = document.createElement("option"); o.value = r; o.textContent = r; regionSel.appendChild(o);
    });
    controls.appendChild(regionSel);

    // Refresh button
    const refreshBtn = el("button", { style: { background: "#10b981", color: "#fff", border: "none", padding: "6px 14px", borderRadius: "4px", cursor: "pointer", fontSize: "12px", fontWeight: "600" } }, "↻ REFRESH EU (3d)");
    controls.appendChild(refreshBtn);
    const loadBtn = el("button", { style: { background: C.amber, color: "#000", border: "none", padding: "6px 14px", borderRadius: "4px", cursor: "pointer", fontSize: "12px", fontWeight: "600" } }, "LOAD DATA");
    controls.appendChild(loadBtn);
    controls.appendChild(lastPulledSpan);
    hdr.appendChild(controls);
    box.appendChild(hdr);

    // EU Briefing section
    const euBriefingBox = el("div", { style: { marginBottom: "20px" } });
    box.appendChild(euBriefingBox);

    const contentBox = el("div");
    box.appendChild(contentBox);

    let euData = null;

    function renderEuBriefing(data) {
      euBriefingBox.innerHTML = "";
      const panel = el("div", { style: { background: "linear-gradient(135deg, #0f172a 0%, #1a1f3a 100%)", border: "1px solid #60a5fa33", borderRadius: "12px", padding: "20px 24px", marginBottom: "8px" } });
      const bHdr = el("div", { style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "14px" } });
      bHdr.appendChild(el("span", { style: { fontSize: "15px", fontWeight: "800", color: "#60a5fa", letterSpacing: "0.02em" } }, "📋 TRADER BRIEFING — Europe & UK Refineries"));
      if (data.date_range) bHdr.appendChild(el("span", { style: { fontSize: "11px", color: "#64748b", marginLeft: "auto" } }, "Data: " + data.date_range.min + " to " + data.date_range.max));
      panel.appendChild(bHdr);

      const bullets = [];
      // Total offline
      const euCap = data.latest_by_country?.["Europe"] || 0;
      const ukCap = data.latest_by_country?.["United Kingdom"] || 0;
      const totalCap = euCap + ukCap;
      bullets.push(`Total EU+UK offline: ${totalCap.toLocaleString()} kb/d (Europe: ${euCap.toLocaleString()}, UK: ${ukCap.toLocaleString()})`);

      // By category
      if (data.latest_by_category) {
        const cats = Object.entries(data.latest_by_category).sort((a, b) => b[1] - a[1]).slice(0, 5);
        bullets.push("By unit type — " + cats.map(([c, v]) => `${c}: ${v.toLocaleString()} kb/d`).join(" | "));
      }

      // Offline facilities count
      const facs = data.facility_offline || [];
      if (facs.length > 0) {
        bullets.push(`Currently ${facs.length} units offline`);
        // Top outages
        const topFacs = facs.slice(0, 5);
        bullets.push("Largest outages:");
        topFacs.forEach(f => {
          const otype = f.outageType || "N/A";
          bullets.push(`  • ${f.facility} — ${f.category} ${f.unit} (${f.capacity} kb/d, ${otype})`);
        });
      }

      // Unplanned
      if (facs.length > 0) {
        const unplanned = facs.filter(f => f.outageType && (f.outageType.toLowerCase().includes("unplanned") || f.outageType.toLowerCase().includes("force")));
        if (unplanned.length > 0) {
          const unplCap = unplanned.reduce((s, f) => s + (f.capacity || 0), 0);
          bullets.push(`Unplanned/forced outages: ${unplanned.length} units, ${unplCap.toLocaleString()} kb/d offline`);
        }
      }

      // Summary badges
      const badges = el("div", { style: { display: "flex", gap: "10px", flexWrap: "wrap", marginBottom: "14px" } });
      const badge = (label, val, color) => {
        const b = el("div", { style: { background: color + "18", border: "1px solid " + color + "44", borderRadius: "8px", padding: "8px 14px", display: "flex", flexDirection: "column", alignItems: "center" } });
        b.appendChild(el("span", { style: { fontSize: "16px", fontWeight: "800", color: color } }, val));
        b.appendChild(el("span", { style: { fontSize: "9px", color: "#94a3b8", textTransform: "uppercase", letterSpacing: "0.05em", marginTop: "2px" } }, label));
        return b;
      };
      badges.appendChild(badge("EU Offline", euCap.toLocaleString() + " kb/d", "#ef4444"));
      badges.appendChild(badge("UK Offline", ukCap.toLocaleString() + " kb/d", "#f59e0b"));
      badges.appendChild(badge("Total", totalCap.toLocaleString() + " kb/d", "#60a5fa"));
      if (facs.length > 0) badges.appendChild(badge("Units Offline", String(facs.length), "#a78bfa"));
      panel.appendChild(badges);

      // Bullet list
      const list = el("div", { style: { display: "flex", flexDirection: "column", gap: "5px" } });
      bullets.forEach(b => {
        const isSub = b.startsWith("  •");
        const item = el("div", { style: { fontSize: "12px", color: isSub ? "#cbd5e1" : "#e2e8f0", paddingLeft: isSub ? "16px" : "0", lineHeight: "1.5", fontWeight: isSub ? "400" : "500" } });
        if (!isSub && !b.startsWith("Largest")) {
          item.textContent = "• " + b;
        } else if (b.startsWith("Largest")) {
          item.innerHTML = "<strong style='color:#f59e0b'>• " + b + "</strong>";
        } else {
          item.textContent = b;
        }
        list.appendChild(item);
      });
      panel.appendChild(list);
      euBriefingBox.appendChild(panel);
    }

    async function loadData() {
      contentBox.innerHTML = '<div style="text-align:center;padding:40px;color:#94a3b8;">Loading Europe/UK data...</div>';
      try {
        const [analytics, lastPulled] = await Promise.all([
          fetch("/api/genscape/europe_analytics").then(r => { if(!r.ok) throw new Error(r.statusText); return r.json(); }),
          fetch("/api/genscape/last_pulled").then(r => r.json()),
        ]);
        euData = analytics;
        if (lastPulled.last_pulled) {
          const d = new Date(lastPulled.last_pulled);
          lastPulledSpan.textContent = `Last pulled: ${d.toLocaleDateString()} ${d.toLocaleTimeString()}`;
        }
        renderEuBriefing(euData);
        renderEuContent(contentBox, euData, regionSel.value);
      } catch(e) {
        contentBox.innerHTML = `<div style="color:${C.red};padding:20px;">Error loading data: ${e.message}</div>`;
      }
    }

    regionSel.addEventListener("change", () => {
      if (euData) renderEuContent(contentBox, euData, regionSel.value);
    });

    refreshBtn.addEventListener("click", async () => {
      refreshBtn.textContent = "Refreshing..."; refreshBtn.disabled = true;
      try {
        const r = await fetch("/api/genscape/refresh_europe?lookback_days=3", { method: "POST" });
        if (!r.ok) throw new Error(await r.text());
        const res = await r.json();
        refreshBtn.textContent = `✓ ${res.new_records} rows`;
        await loadData();
      } catch(e) {
        refreshBtn.textContent = "Error!";
        contentBox.innerHTML += `<div style="color:${C.red};padding:10px;">Refresh error: ${e.message}</div>`;
      } finally {
        setTimeout(() => { refreshBtn.textContent = "↻ REFRESH EU (3d)"; refreshBtn.disabled = false; }, 3000);
      }
    });

    loadBtn.addEventListener("click", loadData);
    loadData();
  }

  function renderEuContent(container, data, regionFilter) {
    container.innerHTML = "";
    const isAll = regionFilter === "All EU+UK";
    const countries = isAll ? data.countries : [regionFilter];

    // Section helper
    function euSection(title, subtitle) {
      const s = el("div", { style: { marginBottom: "25px" } });
      s.appendChild(el("h3", { style: { color: C.amber, margin: "0 0 4px 0", fontSize: "16px", borderBottom: `1px solid ${C.border}`, paddingBottom: "6px" } }, title));
      if (subtitle) s.appendChild(el("p", { style: { color: C.muted, fontSize: "12px", margin: "0 0 10px 0" } }, subtitle));
      return s;
    }

    // ── Summary Cards ──
    const cardsSection = euSection("Summary — Latest Day (" + data.date_range.max + ")", `Data: ${data.date_range.min} to ${data.date_range.max}`);
    const cardsRow = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))", gap: "10px", marginBottom: "15px" } });

    // Country cards
    countries.forEach(c => {
      const stats = data.country_stats[c] || {};
      const offKbd = stats.latest_offline_kbd || 0;
      const card = el("div", { style: { background: C.card, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "12px" } });
      card.innerHTML = `
        <div style="color:${C.muted};font-size:11px;margin-bottom:4px;">${c}</div>
        <div style="color:${C.red};font-size:22px;font-weight:700;">${offKbd.toFixed(0)} <span style="font-size:12px;color:${C.muted}">kbd offline</span></div>
        <div style="color:${C.muted};font-size:11px;margin-top:4px;">${stats.total_facilities || 0} refineries · ${stats.total_units || 0} units</div>
      `;
      cardsRow.appendChild(card);
    });

    // Category cards
    const catEntries = Object.entries(data.latest_by_category).sort((a,b) => b[1] - a[1]);
    catEntries.forEach(([cat, val]) => {
      const card = el("div", { style: { background: C.card, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "12px" } });
      card.innerHTML = `
        <div style="color:${C.muted};font-size:11px;margin-bottom:4px;">${cat}</div>
        <div style="color:#f59e0b;font-size:20px;font-weight:700;">${val.toFixed(0)} <span style="font-size:12px;color:${C.muted}">kbd</span></div>
      `;
      cardsRow.appendChild(card);
    });
    cardsSection.appendChild(cardsRow);
    container.appendChild(cardsSection);

    // ── Charts ──
    const chartColors = ["#f59e0b", "#ef4444", "#3b82f6", "#10b981", "#8b5cf6", "#ec4899", "#06b6d4", "#f97316"];
    const catColors = { CDU: "#ef4444", FCC: "#f59e0b", HCU: "#3b82f6", VDU: "#10b981", COK: "#8b5cf6", RFM: "#ec4899", HT: "#06b6d4", ALK: "#f97316" };

    function plotDiv(id, h) {
      const d = el("div", { id: "gspe-eu-" + id, style: { width: "100%", height: (h||500) + "px", marginBottom: "20px" } });
      return d;
    }

    // 1) Total EU+UK offline time series
    const tsSection = euSection("Total Europe + UK Offline Capacity (180d)", "Daily total offline capacity across all European and UK refineries");
    const tsChart = plotDiv("total-ts", 450);
    tsSection.appendChild(tsChart);
    container.appendChild(tsSection);

    // 2) By Country
    if (isAll && data.daily_by_country) {
      const cntSection = euSection("Offline by Country", "Europe vs United Kingdom daily offline capacity");
      const cntChart = plotDiv("by-country", 450);
      cntSection.appendChild(cntChart);
      container.appendChild(cntSection);
    }

    // 3) By Category stacked area
    const catSection = euSection("Offline by Unit Category", "CDU, FCC, VDU, HCU, COK, RFM breakdown");
    const catChart = plotDiv("by-cat", 500);
    catSection.appendChild(catChart);
    container.appendChild(catSection);

    // 4) Seasonal overlay
    const seasonSection = euSection("Seasonal Overlay — Total EU+UK Offline", "Each year plotted on a Jan-Dec axis");
    const seasonChart = plotDiv("seasonal", 500);
    seasonSection.appendChild(seasonChart);
    container.appendChild(seasonSection);

    // 5) Latest offline facilities table
    const facSection = euSection("Currently Offline — Facility Detail", "All units offline as of " + data.date_range.max);
    const facTbl = el("div");
    facSection.appendChild(facTbl);
    container.appendChild(facSection);

    // 6) 2-week offline table
    const tblSection = euSection("2-Week Daily Offline Capacity Table", "Click to load detailed PADD-style table");
    const tblBox = el("div", { style: { overflowX: "auto" } });
    const tblLoadRow = el("div", { style: { display: "flex", gap: "8px", marginBottom: "10px" } });

    countries.forEach(c => {
      const b = el("button", { style: { background: C.amber, color: "#000", border: "none", padding: "6px 14px", borderRadius: "4px", cursor: "pointer", fontSize: "12px", fontWeight: "600" } }, `Load ${c}`);
      b.addEventListener("click", async () => {
        b.textContent = "Loading..."; b.disabled = true;
        try {
          const r = await fetch(`/api/genscape/offline_table?days=14&region=${encodeURIComponent(c)}`);
          if (!r.ok) throw new Error(await r.text());
          const d = await r.json();
          renderOfflineTable(tblBox, d);
        } catch(e) { tblBox.innerHTML = `<div style="color:${C.red}">Error: ${e.message}</div>`; }
        finally { b.textContent = `Load ${c}`; b.disabled = false; }
      });
      tblLoadRow.appendChild(b);
    });
    tblSection.appendChild(tblLoadRow);
    tblSection.appendChild(tblBox);
    container.appendChild(tblSection);

    // ── Draw charts ──
    function drawEuCharts() {
      const layout = (title) => ({
        title: { text: title, font: { color: C.text, size: 14 } },
        paper_bgcolor: "transparent", plot_bgcolor: "transparent",
        font: { color: C.text, size: 11 },
        xaxis: { gridcolor: "#1e293b", linecolor: C.border },
        yaxis: { title: "Offline Capacity (kbd)", gridcolor: "#1e293b", linecolor: C.border },
        legend: { orientation: "h", y: -0.15, font: { size: 10 } },
        margin: { t: 40, r: 20, b: 60, l: 60 },
        hovermode: "x unified",
      });

      // 1) Total time series
      if (data.daily_total) {
        Plotly.newPlot("gspe-eu-total-ts", [{
          x: data.daily_total.dates, y: data.daily_total.values,
          type: "scatter", mode: "lines", fill: "tozeroy",
          line: { color: "#ef4444", width: 2 }, fillcolor: "rgba(239,68,68,0.15)",
          name: "Total Offline",
        }], layout("Total EU + UK Offline Capacity (kbd)"), { responsive: true });
      }

      // 2) By country
      if (isAll && data.daily_by_country) {
        const traces = [];
        data.countries.forEach((c, i) => {
          const d = data.daily_by_country[c];
          if (d) traces.push({
            x: d.dates, y: d.values, type: "scatter", mode: "lines",
            fill: "tonexty", line: { color: chartColors[i % chartColors.length], width: 2 },
            name: c, stackgroup: "one",
          });
        });
        Plotly.newPlot("gspe-eu-by-country", traces, layout("Offline by Country (kbd)"), { responsive: true });
      }

      // 3) By category stacked
      if (data.daily_by_category) {
        const traces = [];
        Object.entries(data.daily_by_category).forEach(([cat, d]) => {
          traces.push({
            x: d.dates, y: d.values, type: "scatter", mode: "lines",
            fill: "tonexty", line: { color: catColors[cat] || "#94a3b8", width: 1.5 },
            name: cat, stackgroup: "one",
          });
        });
        Plotly.newPlot("gspe-eu-by-cat", traces, layout("Offline by Unit Category (kbd)"), { responsive: true });
      }

      // 4) Seasonal overlay
      if (data.seasonal) {
        const yrColors = { 2024: "#3b82f6", 2025: "#f59e0b", 2026: "#ef4444" };
        const traces = [];
        Object.entries(data.seasonal).forEach(([yr, d]) => {
          if (parseInt(yr) >= 2024) {
            // Convert DOY to month-day for display
            const xDates = d.doy.map(doy => {
              const dt = new Date(2024, 0, 1);
              dt.setDate(dt.getDate() + doy - 1);
              return `${String(dt.getMonth()+1).padStart(2,'0')}-${String(dt.getDate()).padStart(2,'0')}`;
            });
            traces.push({
              x: xDates, y: d.values, type: "scatter", mode: "lines",
              line: { color: yrColors[yr] || "#94a3b8", width: yr === "2026" ? 3 : 2, dash: yr === "2026" ? "solid" : "dot" },
              name: yr,
            });
          }
        });
        const sLayout = layout("Seasonal Overlay — EU+UK Offline (kbd)");
        sLayout.xaxis.type = "category";
        sLayout.xaxis.tickangle = -45;
        sLayout.xaxis.nticks = 24;
        Plotly.newPlot("gspe-eu-seasonal", traces, sLayout, { responsive: true });
      }
    }

    // ── Facility offline table ──
    const filteredFacs = data.facility_offline.filter(f => isAll || f.country === regionFilter);
    if (filteredFacs.length > 0) {
      const tbl = document.createElement("table");
      tbl.style.cssText = `width:100%;border-collapse:collapse;font-size:12px;`;
      const hdrS = `padding:8px 10px;border-bottom:2px solid ${C.border};color:${C.amber};font-weight:600;text-align:left;background:#111827;`;
      const cellS = `padding:6px 10px;border-bottom:1px solid ${C.border};`;
      tbl.innerHTML = `<thead><tr>
        <th style="${hdrS}">Country</th><th style="${hdrS}">Refinery</th><th style="${hdrS}">Unit</th>
        <th style="${hdrS}">Category</th><th style="${hdrS}text-align:right;">Capacity (kbd)</th><th style="${hdrS}">Outage Type</th>
      </tr></thead>`;
      const tbody = document.createElement("tbody");
      filteredFacs.forEach((f, i) => {
        const bgc = i % 2 === 0 ? "transparent" : "rgba(30,41,59,0.3)";
        const capColor = f.capacity >= 100 ? C.red : (f.capacity >= 50 ? "#f59e0b" : C.text);
        const otColor = f.outageType === "Unplanned" ? C.red : (f.outageType === "Planned" ? "#10b981" : C.muted);
        const tr = document.createElement("tr");
        tr.style.background = bgc;
        tr.innerHTML = `
          <td style="${cellS}color:${C.muted};">${f.country}</td>
          <td style="${cellS}color:${C.text};font-weight:600;">${f.facility}</td>
          <td style="${cellS}color:${C.text};">${f.unit}</td>
          <td style="${cellS}color:${catColors[f.category] || C.text};">${f.category}</td>
          <td style="${cellS}text-align:right;color:${capColor};font-weight:600;">${f.capacity.toFixed(1)}</td>
          <td style="${cellS}color:${otColor};">${f.outageType}</td>
        `;
        tbody.appendChild(tr);
      });
      tbl.appendChild(tbody);
      facTbl.appendChild(tbl);
    } else {
      facTbl.innerHTML = `<div style="color:${C.green};padding:10px;">No offline units for this region as of ${data.date_range.max}</div>`;
    }

    loadPlotly(() => drawEuCharts());
  }


  // ─── PLATTS ASSESSMENT · BFOETM TAB ───
  async function renderPlattsBFOE(box) {
    box.innerHTML = "";
    const GC = { midland_fob: "#94a3b8", midland_cif: "#64748b", forties: "#10b981", brent: "#f5b90f", oseberg: "#3b82f6", ekofisk: "#8b5cf6", troll: "#ef4444" };
    const st = { date: null, exqp: true, hidden: new Set(), data: null };
    const fmtD = d => { if (!d) return "—"; const x = new Date(d + "T00:00:00Z"); return x.toLocaleDateString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" }); };
    const f4 = v => v == null ? "—" : v.toFixed(4);
    const f2 = v => v == null ? "—" : v.toFixed(2);
    const fc = v => v == null ? "—" : (v >= 0 ? "+" : "") + v.toFixed(1);
    const th = (t, l) => el("th", { style: { textAlign: l ? "left" : "right", padding: "5px 8px", color: C.muted, fontSize: "10.5px", fontWeight: "600", borderBottom: `1px solid ${C.border}`, whiteSpace: "nowrap" } }, t);
    const td = (t, o = {}) => el("td", { style: { textAlign: o.l ? "left" : "right", padding: "5px 8px", color: o.c || C.text, fontWeight: o.b ? "700" : "400", fontVariantNumeric: "tabular-nums", borderBottom: `1px solid ${C.border}33`, whiteSpace: "nowrap", background: o.bg || "transparent" } }, t);
    const table = (heads, rows) => { const t = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12px" } }); const hr = el("tr", {}); heads.forEach((h, i) => hr.appendChild(th(h, i === 0))); t.appendChild(hr); rows.forEach(r => t.appendChild(r)); return t; };
    const btn = (label, on, active) => { const b = el("button", { onClick: on, style: { padding: "6px 12px", borderRadius: "6px", border: `1px solid ${active ? C.accent : C.border}`, background: active ? C.accent + "22" : C.card, color: active ? C.accent : C.text, fontSize: "12px", fontWeight: "600", cursor: "pointer" } }, label); return b; };

    const hdr = el("div", { style: { marginBottom: "14px" } });
    hdr.appendChild(el("h2", { style: { color: C.amber, margin: "0 0 6px 0", fontSize: "20px" } }, "⚖️ Platts Assessment — BFOETM grade curves & Dated basket"));
    hdr.appendChild(el("p", { style: { color: C.muted, fontSize: "12px", margin: 0 } }, "Platts day-by-day FOB grade curves (AWT symbols, $/bbl vs North Sea Dated strip), Platts QP, FAF and Forties de-escalator · window read from the data, not hardcoded"));
    box.appendChild(hdr);
    const bar = el("div", { style: { display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap", marginBottom: "12px" } });
    box.appendChild(bar);
    const body = el("div", {});
    box.appendChild(body);
    let plotReady = false;
    loadPlotly(() => { plotReady = true; });

    function drawBar() {
      bar.innerHTML = "";
      const d = st.data;
      bar.appendChild(el("span", { style: { color: C.muted, fontSize: "11px", fontWeight: "700", letterSpacing: "1px" } }, "AS OF"));
      const pb = btn("◀", () => d && d.prev_date && load(d.prev_date)); pb.disabled = !(d && d.prev_date); pb.title = "Previous assessment"; bar.appendChild(pb);
      const inp = el("input", { type: "date", style: { background: C.card, color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "5px 8px", fontSize: "12px", colorScheme: "dark" } });
      inp.value = d ? d.as_of : (st.date || "");
      inp.addEventListener("change", () => inp.value && load(inp.value));
      bar.appendChild(inp);
      const nb = btn("▶", () => d && d.next_date && load(d.next_date)); nb.disabled = !(d && d.next_date); nb.title = "Next assessment"; bar.appendChild(nb);
      bar.appendChild(btn("Latest", () => load(null), false));
      bar.appendChild(el("span", { style: { width: "16px" } }));
      bar.appendChild(el("span", { style: { color: C.muted, fontSize: "11px", fontWeight: "700", letterSpacing: "1px" } }, "PLATTS QP"));
      bar.appendChild(btn("Ex-QP (stripped)", () => { st.exqp = true; drawBar(); drawBody(); }, st.exqp));
      bar.appendChild(btn("Raw (incl. QP)", () => { st.exqp = false; drawBar(); drawBody(); }, !st.exqp));
      if (d && d.requested && d.requested !== d.as_of) bar.appendChild(el("span", { style: { color: C.amber, fontSize: "11px" } }, `No assessment on ${d.requested} — showing ${d.as_of}`));
    }

    function drawBody() {
      const d = st.data; body.innerHTML = "";
      const fld = st.exqp ? "ex_qp" : "raw";
      const bk = d.basket;
      const w = d.window;
      const top = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(200px,1fr))", gap: "10px", marginBottom: "12px" } });
      const kpi = (label, val, sub, col) => { const k = el("div", { style: { background: C.card, border: `1px solid ${C.border}`, borderRadius: "8px", padding: "10px 12px" } }); k.appendChild(el("div", { style: { color: C.muted, fontSize: "10.5px", fontWeight: "700", letterSpacing: "0.8px", textTransform: "uppercase" } }, label)); k.appendChild(el("div", { style: { color: col || C.text, fontSize: "22px", fontWeight: "800", margin: "4px 0", fontVariantNumeric: "tabular-nums" } }, val)); if (sub) k.appendChild(el("div", { style: { color: C.muted, fontSize: "11px" } }, sub)); return k; };
      top.appendChild(kpi("Dated basket ex-QP · reconstruction", bk.ex_qp == null ? "withheld" : bk.ex_qp.toFixed(2), bk.ex_qp == null ? (w ? `${bk.missing.length} window day(s) missing a grade` : "window unknown") : "$/bbl · avg of daily lows · not Platts' published Dated", bk.ex_qp == null ? C.red : C.gold));
      top.appendChild(kpi("Published window", w ? `${fmtD(w.start)} → ${fmtD(w.end)}` : "unknown", w ? `Day ${w.min_day}–${w.max_day} · loading = T+9+N · ${w.max_day - w.min_day + 1} days` : "no FOB grade returned data"));
      const setters = {}; bk.days.forEach(b => { if (b.setter) setters[b.setter] = (setters[b.setter] || 0) + 1; });
      const nameOf = k => (d.grades.find(g => g.key === k) || {}).name || k;
      const sTxt = Object.entries(setters).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${nameOf(k)} ${n}d`).join(" · ");
      top.appendChild(kpi("Daily-low setter", sTxt ? nameOf(Object.entries(setters).sort((a, b) => b[1] - a[1])[0][0]) : "—", sTxt || "", C.green));
      const brent = d.grades.find(g => g.key === "brent");
      if (brent && bk.ex_qp != null && brent.avg_raw_c != null) top.appendChild(kpi("Basket vs Brent curve", fc(bk.ex_qp * 100 - brent.avg_raw_c) + "¢", "¢/bbl · basket ex-QP − Brent window average"));
      body.appendChild(top);

      const chips = el("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "10px" } });
      d.grades.forEach(g => {
        const off = st.hidden.has(g.key);
        const ch = el("button", { onClick: () => { off ? st.hidden.delete(g.key) : st.hidden.add(g.key); drawBody(); }, title: g.in_basket ? "Click to show/hide on chart" : "Table only — not in Dated basket", style: { padding: "4px 10px", borderRadius: "999px", border: `1px solid ${GC[g.key]}`, background: off ? "transparent" : GC[g.key] + "33", color: off ? C.muted : C.text, fontSize: "11.5px", fontWeight: "600", cursor: "pointer", opacity: g.in_basket ? 1 : 0.7 } }, `● ${g.name}${g.has_qp ? " ·QP" : ""}${g.in_basket ? "" : " (table only)"} · ${g.points.length}d`);
        chips.appendChild(ch);
      });
      body.appendChild(chips);

      const grid = el("div", { style: { display: "grid", gridTemplateColumns: "minmax(0,2.2fr) minmax(320px,1fr)", gap: "12px", alignItems: "start" } });
      const left = el("div", {}), right = el("div", {});
      grid.appendChild(left); grid.appendChild(right); body.appendChild(grid);

      const chart = el("div", { style: { height: "420px" } });
      left.appendChild(card(`Grade curves ${st.exqp ? "ex-QP" : "raw"} · $/bbl vs North Sea Dated strip · as of ${fmtD(d.as_of)}`, chart));
      const traces = [];
      d.grades.filter(g => g.in_basket && !st.hidden.has(g.key)).forEach(g => {
        traces.push({ x: g.points.map(p => p.date), y: g.points.map(p => p[fld]), name: g.name, mode: "lines+markers", connectgaps: false, line: { color: GC[g.key], width: 2 }, marker: { size: 4 }, hovertemplate: `${g.name}<br>%{x|%d %b}: %{y:.4f}<extra></extra>` });
      });
      if (st.exqp && bk.days.some(b => b.low != null)) traces.push({ x: bk.days.map(b => b.date), y: bk.days.map(b => b.low), name: "Daily low (basket)", mode: "lines", line: { color: "#ffffff", width: 3, dash: "dot" }, hovertemplate: "Daily low %{x|%d %b}: %{y:.4f}<extra></extra>" });
      const shapes = bk.ex_qp != null && st.exqp ? [{ type: "line", xref: "paper", x0: 0, x1: 1, y0: bk.ex_qp, y1: bk.ex_qp, line: { color: C.gold, width: 1, dash: "dash" } }] : [];
      const draw = () => Plotly.newPlot(chart, traces, { ...plotLayout, shapes, legend: { orientation: "h", y: -0.15, font: { color: C.muted, size: 11 } }, xaxis: { ...plotLayout.xaxis, tickformat: "%d-%b" }, yaxis: { ...plotLayout.yaxis, title: "$/bbl" }, margin: { l: 55, r: 15, t: 15, b: 60 } }, { responsive: true, displayModeBar: false });
      if (plotReady) draw(); else loadPlotly(() => { plotReady = true; draw(); });

      // Daily table
      const fob = d.grades.filter(g => g.in_basket);
      const rows = bk.days.map(b => {
        const tr = el("tr", {});
        tr.appendChild(td(fmtD(b.date), { l: true }));
        fob.forEach(g => {
          const p = g.points.find(x => x.date === b.date);
          const v = p ? p[fld] : null;
          const isLow = st.exqp && b.setter === g.key;
          tr.appendChild(td(f4(v), { c: v == null ? C.red : (isLow ? C.bg : C.text), b: isLow, bg: isLow ? GC[g.key] : null }));
        });
        tr.appendChild(td(f4(b.low), { b: true, c: C.gold }));
        return tr;
      });
      const dt = el("div", { style: { overflowX: "auto", maxHeight: "460px", overflowY: "auto" } });
      dt.appendChild(table(["Loading date", ...fob.map(g => g.name.replace(" equiv. North Sea", "")), "Daily low ex-QP"], rows));
      left.appendChild(el("div", { style: { height: "12px" } }));
      left.appendChild(card(`Per-day curve · $/bbl · ${st.exqp ? "ex-QP, setter highlighted" : "raw values (lows computed ex-QP)"}`, dt));

      // Side panel
      const avgRows = d.grades.map(g => {
        const v = st.exqp ? g.avg_ex_c : g.avg_raw_c;
        const tr = el("tr", {});
        tr.appendChild(td(el("span", {}, [el("span", { style: { color: GC[g.key] } }, "● "), document.createTextNode(g.name + (g.in_basket ? "" : " †"))]), { l: true }));
        tr.appendChild(td(fc(v), { c: v == null ? C.muted : C.text, b: true }));
        tr.appendChild(td(String(g.points.length), { c: C.muted }));
        return tr;
      });
      const side = el("div", {});
      side.appendChild(table(["Grade", `Avg ${st.exqp ? "ex-QP" : "raw"} ¢/bbl`, "Days"], avgRows));
      side.appendChild(el("div", { style: { color: C.muted, fontSize: "10.5px", marginTop: "6px" } }, "Plain average of each grade's per-day curve ×100. Blank if any point missing. † Midland CIF Rotterdam: delivery = T+11+N (B/L −1 day), listed for reference, never in the basket."));
      right.appendChild(card("Grade averages", side));

      const qpRows = d.qp.map(q => { const tr = el("tr", {}); tr.appendChild(td(nameOf(q.grade), { l: true })); tr.appendChild(td(f4(q.m0))); tr.appendChild(td(f4(q.m1))); tr.appendChild(td(q.m0_date ? fmtD(q.m0_date) : "—", { c: C.muted })); return tr; });
      const qpBox = el("div", {});
      qpBox.appendChild(table(["Grade", "M0 $/bbl", "M1 $/bbl", "Published"], qpRows));
      const used = [];
      d.grades.filter(g => g.has_qp).forEach(g => { const seen = {}; g.points.forEach(p => { const m = p.date.slice(0, 7); if (!(m in seen)) { seen[m] = 1; used.push(`${g.name} ${m}: ${p.qp == null ? "missing" : p.qp.toFixed(4) + " (" + p.qp_symbol + ")"}`); } }); });
      qpBox.appendChild(el("div", { style: { color: C.muted, fontSize: "10.5px", marginTop: "6px", lineHeight: "1.5" } }, "Applied by loading month: " + used.join(" · ") + ". M0 in month m → loading m, M1 in m → m+1; latest ≤ as-of, M0 wins ties, no carry. Missing QP → point missing."));
      right.appendChild(el("div", { style: { height: "12px" } }));
      right.appendChild(card("Platts QP · Oseberg / Ekofisk / Troll", qpBox));

      const cif = d.grades.find(g => g.key === "midland_cif");
      if (cif) {
        const cRows = cif.points.map(p => { const tr = el("tr", {}); tr.appendChild(td(fmtD(p.date), { l: true })); tr.appendChild(td(fmtD(p.bl_date), { c: C.muted })); tr.appendChild(td(f4(p.raw))); return tr; });
        const cb = el("div", { style: { maxHeight: "240px", overflowY: "auto" } });
        cb.appendChild(table(["Rotterdam delivery", "Deemed B/L", "$/bbl"], cRows));
        right.appendChild(el("div", { style: { height: "12px" } }));
        right.appendChild(card(`Midland CIF Rotterdam · table only · avg ${fc(cif.avg_raw_c)}¢`, cb));
      }

      const fRows = d.faf.map(f => { const tr = el("tr", {}); tr.appendChild(td(f.route, { l: true })); tr.appendChild(td(f.symbol, { c: C.blue })); tr.appendChild(td(f4(f.value), { b: true })); tr.appendChild(td(f.date ? fmtD(f.date) : "—", { c: C.muted })); return tr; });
      const fb = el("div", {});
      fb.appendChild(table(["Route", "Symbol", "$/bbl", "Date"], fRows));
      fb.appendChild(el("div", { style: { color: C.muted, fontSize: "10.5px", marginTop: "6px" } }, "Platts CIF→FOB normalisation values, not real freight costs. Midland FOB curve already includes the FAF netback."));
      right.appendChild(el("div", { style: { height: "12px" } }));
      right.appendChild(card(`FAF · ${d.faf_date ? fmtD(d.faf_date) : "—"}`, fb));

      // Forties quality strip
      const fq = d.forties_quality;
      const strip = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: "8px" } });
      const cell = (label, val, src, col) => { const c = el("div", { style: { border: `1px solid ${C.border}`, borderRadius: "6px", padding: "8px 10px" } }); c.appendChild(el("div", { style: { color: C.muted, fontSize: "10px", fontWeight: "700", letterSpacing: "0.6px", textTransform: "uppercase" } }, label)); c.appendChild(el("div", { style: { color: col || C.text, fontSize: "16px", fontWeight: "700", margin: "3px 0", fontVariantNumeric: "tabular-nums" } }, val)); c.appendChild(el("div", { style: { color: C.muted, fontSize: "10px" } }, src)); return c; };
      const deV = fq.deesc != null ? fq.deesc : fq.deesc_manual;
      strip.appendChild(cell("Sulfur de-escalator", deV == null ? "n/a" : "$" + deV.toFixed(2) + "/bbl", fq.deesc != null ? `Platts ${fq.deesc_symbol} · ${fmtD(fq.deesc_date)}` : `manual input · Platts ${fq.deesc_symbol} not on our entitlement`, deV == null ? C.muted : C.text));
      strip.appendChild(cell("Buzzard % (weekly)", fq.buzzard_pct == null ? "no feed" : fq.buzzard_pct.toFixed(0) + "%", fq.buzzard_pct == null ? "INEOS FPS · not Platts" : "manual input · INEOS FPS, not Platts", fq.buzzard_pct == null ? C.muted : C.text));
      strip.appendChild(cell("Pctile", "no feed", "share of weeks ≤ latest Buzzard %", C.muted));
      strip.appendChild(cell("Est. sulfur", "no feed", "INEOS Buzzard→quality projection", C.muted));
      strip.appendChild(cell("Sulfur trigger", fq.sulfur_trigger.toFixed(2) + "%", "fixed model constant, not a feed"));
      strip.appendChild(cell("Maint", "no feed", "first month < 85% of peak FPS throughput", C.muted));
      body.appendChild(el("div", { style: { height: "12px" } }));
      body.appendChild(card("Forties quality strip", strip));

      body.appendChild(el("div", { style: { height: "12px" } }));
      body.appendChild(card("Method", el("div", { style: { color: C.muted, fontSize: "11.5px", lineHeight: "1.6" } }, [
        el("div", {}, "• Curves: AWT<grade><day>00, grade A Midland FOB · B Midland CIF · C Forties · D Brent · E Oseberg · F Ekofisk · G Troll; day A–Z = Day 1–26. FOB loading = T+9+N."),
        el("div", {}, "• Window = lowest → highest Day N with a close across the six FOB grades (Midland CIF excluded)."),
        el("div", {}, "• Ex-QP = per-day value − Platts QP for that loading month (Oseberg/Ekofisk/Troll only). Brent/Forties have no QP; Midland FOB is not adjusted."),
        el("div", {}, "• Dated basket ex-QP = average over window days of the lowest ex-QP value among Brent, Forties, Oseberg, Ekofisk, Troll, Midland FOB. Withheld if any day misses a grade. " + bk.label + "."),
      ])));
    }

    async function load(date) {
      st.date = date;
      body.innerHTML = `<div style="color:${C.muted};padding:40px;text-align:center;">Loading Platts BFOETM…</div>`;
      try {
        st.data = await plattsFetch("/api/platts/bfoetm" + (date ? "?date=" + date : ""));
        drawBar(); drawBody();
      } catch (e) {
        st.data = null; drawBar();
        body.innerHTML = `<div style="color:${C.red};padding:20px;">Error: ${e.message}</div>`;
      }
    }
    drawBar();
    load(null);
  }

  // ─── ASIA PRODUCT BALANCES TAB ───
  // ─── BRENT FORWARD CHAINS TAB (/api/brent_chains, Bloomberg tracker hand-loaded) ───
  async function renderCArbs(box) {
    box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading crude arbs…</div>';
    let d;
    try { const r = await fetch("/api/crude_arbs"); if (!r.ok) throw new Error(await r.text()); d = await r.json(); }
    catch (e) { box.innerHTML = `<div style="color:#ef4444;padding:40px;">Failed to load crude arbs: ${e.message}</div>`; return; }
    await new Promise(res => loadPlotly(res));
    box.innerHTML = "";
    const T = d.tables, N = d.note || {};
    const MONTHS = ["Dec-26", "Jan-27", "Feb-27", "Mar-27"], DEST = ["USGC", "NWE", "Med", "Asia-Pac", "India"];
    const DCOL = { "USGC": "#94a3b8", "NWE": "#38bdf8", "Med": "#22c55e", "Asia-Pac": "#f59e0b", "India": "#f472b6" };
    const f2 = v => v == null ? "" : (v > 0 ? "+" : "") + v.toFixed(2);
    const plot = (div, tr, ly) => { try { Plotly.newPlot(div, tr, ly, { responsive: true, displayModeBar: false }); } catch (e) { div.innerHTML = `<div style="color:#ef4444;padding:12px">${e.message}</div>`; } };
    const cdiv = h => el("div", { style: { width: "100%", height: (h || 380) + "px" } });
    const val = (t, r, m) => { const i = t.months.indexOf(m); return i < 0 ? null : r.v[i]; };
    const cells = []; T.forEach(t => t.rows.forEach(r => t.months.forEach((m, i) => { if (r.v[i] != null) cells.push({ t, g: r.grade, m, v: r.v[i] }); })));

    const hdr = el("div", { style: { display: "flex", alignItems: "baseline", gap: "14px", marginBottom: "6px", flexWrap: "wrap" } });
    hdr.appendChild(el("div", { style: { fontSize: "20px", fontWeight: "800", color: C.amber } }, "🧭 Crude Arbs"));
    hdr.appendChild(el("span", { style: { color: C.muted, fontSize: "11.5px", marginLeft: "auto" } }, `As of ${d.as_of} · ${d.source} · ${d.unit} · positive = arb open`));
    box.appendChild(hdr);

    // desk read
    const rd = card("Desk read — crude arbs");
    if (N.headline) rd.appendChild(el("div", { style: { fontSize: "15px", fontWeight: "700", color: C.amber, margin: "2px 0 6px" } }, N.headline));
    if (N.verdict) rd.appendChild(el("div", { style: { fontSize: "12.5px", color: C.text, background: "rgba(245,158,11,0.10)", borderLeft: "3px solid #f59e0b", padding: "6px 10px", borderRadius: "4px", marginBottom: "8px" } }, "Verdict: " + N.verdict));
    const sub = t => rd.appendChild(el("div", { style: { fontSize: "11px", fontWeight: "700", color: C.muted, textTransform: "uppercase", letterSpacing: "1px", margin: "10px 0 4px" } }, t));
    const item = h => { const x = el("div", { style: { fontSize: "12.5px", color: C.text, padding: "3px 0 3px 10px", lineHeight: "1.5", borderLeft: `2px solid ${C.border}`, marginBottom: "3px" } }); x.innerHTML = h; x.querySelectorAll("a").forEach(a => { a.style.color = "#38bdf8"; }); rd.appendChild(x); };
    sub("Energy Aspects read"); (N.ea || []).forEach(item);
    sub("What the tables say"); (N.ours || []).forEach(item);
    const tl = (lbl, t, col) => { if (!t) return; const r = el("div", { style: { fontSize: "12.5px", marginTop: "8px", lineHeight: "1.45" } }); r.appendChild(el("span", { style: { fontWeight: "700", color: col } }, lbl + " ")); r.appendChild(el("span", { style: { color: C.text } }, t)); rd.appendChild(r); };
    tl("Trade:", N.trade, C.green); tl("Kill line:", N.kill, C.red); tl("Caveat:", N.caveat, C.muted);
    box.appendChild(rd);

    // KPIs
    const mx = cells.reduce((a, c) => c.v > a.v ? c : a), mn = cells.reduce((a, c) => c.v < a.v ? c : a);
    const open = cells.filter(c => c.v > 0).length;
    const lastOf = (dest, kind, g) => { const t = T.find(t => t.dest === dest && t.kind === kind); const r = t && t.rows.find(r => r.grade === g); if (!r) return null; for (let i = r.v.length - 1; i >= 0; i--) if (r.v[i] != null) return [t.months[i], r.v[i]]; return null; };
    const wti = ["NWE", "Med", "Asia-Pac", "India"].map(x => { const l = lastOf(x, "sweet", "WTI"); return l ? `${x} ${f2(l[1])}` : null; }).filter(Boolean).join(" · ");
    const az = lastOf("NWE", "sweet", "Azeri Lt.");
    const asia = cells.filter(c => (c.t.dest === "Asia-Pac" || c.t.dest === "India") && c.m === "Mar-27");
    box.appendChild(card(null, statRow([
      ["Open arbs (all cells)", `${open}/${cells.length}`, C.text],
      ["Widest open", `${mx.g} → ${mx.t.dest} ${f2(mx.v)}`, C.green],
      ["Most closed", `${mn.g} → ${mn.t.dest} ${f2(mn.v)}`, C.red],
      ["Azeri → NWE " + (az ? az[0] : ""), az ? f2(az[1]) : "—", az && az[1] > 0 ? C.green : C.red],
      ["Open into Asia, Mar-27", `${asia.filter(c => c.v > 0).length}/${asia.length}`, C.amber],
      ["WTI, last month", wti, C.text],
    ])));

    // arb map heatmaps
    const ctl = el("div", { style: { display: "flex", gap: "8px", alignItems: "center", marginBottom: "8px", fontSize: "12px", color: C.muted } });
    ctl.appendChild(el("span", {}, "Loading month:"));
    const sel = el("select", { style: { background: "#0b1220", color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "4px 8px" } });
    MONTHS.forEach(m => { const o = el("option", { value: m }, m); if (m === "Mar-27") o.selected = true; sel.appendChild(o); });
    ctl.appendChild(sel);
    ctl.appendChild(el("span", { style: { marginLeft: "10px" } }, "Blue = open (economic), red = closed; blank = not assessed for that month"));
    const mapWrap = el("div"); mapWrap.appendChild(ctl);
    const gm = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(520px, 1fr))", gap: "14px" } });
    const hs = cdiv(440), hr = cdiv(440);
    const cs = card("Sweet arb map — grade × destination", hs), cr = card("Sour arb map — grade × destination", hr);
    gm.appendChild(cs); gm.appendChild(cr); mapWrap.appendChild(gm);
    box.appendChild(card("Arb map", mapWrap));
    const CS = [[0, "#7f1d1d"], [0.3, "#b91c1c"], [0.47, "#fca5a5"], [0.5, "#1e293b"], [0.53, "#93c5fd"], [0.7, "#2563eb"], [1, "#1e3a8a"]];
    const drawMap = (div, kind, m) => {
      const ts = T.filter(t => t.kind === kind);
      const grades = [...new Set(ts.flatMap(t => t.rows.map(r => r.grade)))].sort();
      const z = grades.map(g => DEST.map(x => { const t = ts.find(t => t.dest === x); const r = t && t.rows.find(r => r.grade === g); return r ? val(t, r, m) : null; }));
      const txt = z.map(row => row.map(v => v == null ? "" : v.toFixed(1)));
      plot(div, [{ type: "heatmap", x: DEST, y: grades, z, text: txt, texttemplate: "%{text}", textfont: { size: 11, color: "#f8fafc" }, colorscale: CS, zmin: -25, zmax: 25, zmid: 0, xgap: 3, ygap: 3,
        hovertemplate: "%{y} → %{x}<br>" + m + ": %{z:.2f} $/bbl<extra></extra>", colorbar: { title: { text: "$/bbl", side: "right" }, tickfont: { color: C.muted }, thickness: 10 } }],
        { paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", font: { color: C.muted, size: 11 }, margin: { l: 95, r: 20, t: 34, b: 10 },
          xaxis: { side: "top", color: C.text, type: "category" }, yaxis: { autorange: "reversed", color: C.text, type: "category" } });
    };
    const redraw = () => { drawMap(hs, "sweet", sel.value); drawMap(hr, "sour", sel.value); };
    sel.addEventListener("change", redraw); redraw();

    // grade forward curve by destination
    const allG = [...new Set(T.flatMap(t => t.rows.map(r => r.grade)))].sort();
    const gc = el("div");
    const gsel = el("select", { style: { background: "#0b1220", color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "4px 8px", marginBottom: "6px" } });
    allG.forEach(g => { const o = el("option", { value: g }, g); if (g === "WTI") o.selected = true; gsel.appendChild(o); });
    const gdiv = cdiv(360); gc.appendChild(gsel); gc.appendChild(gdiv);
    const drawG = () => {
      const g = gsel.value, tr = [];
      T.forEach(t => { const r = t.rows.find(r => r.grade === g); if (!r) return;
        tr.push({ type: "scatter", mode: "lines+markers+text", name: `${t.dest} (${t.kind})`, x: t.months, y: r.v, text: r.v.map(v => v == null ? "" : v.toFixed(1)), textposition: "top center", textfont: { size: 10, color: DCOL[t.dest] },
          line: { color: DCOL[t.dest], width: 2.5, dash: t.kind === "sour" ? "dot" : "solid" }, marker: { size: 7 }, connectgaps: false }); });
      plot(gdiv, tr, { paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", font: { color: C.muted, size: 11 }, hovermode: "x unified", margin: { l: 50, r: 20, t: 20, b: 50 },
        legend: { orientation: "h", y: -0.18 }, xaxis: { type: "category", categoryorder: "array", categoryarray: MONTHS, color: C.muted, gridcolor: "#1e293b" },
        yaxis: { title: { text: "$/bbl" }, color: C.muted, gridcolor: "#1e293b", zeroline: true, zerolinecolor: "#e2e8f0", zerolinewidth: 1.5 },
        shapes: [{ type: "rect", xref: "paper", x0: 0, x1: 1, yref: "y", y0: 0, y1: 40, fillcolor: "rgba(37,99,235,0.05)", line: { width: 0 }, layer: "below" }] });
    };
    gsel.addEventListener("change", drawG); drawG();
    box.appendChild(card("Grade arb curve by destination — where can it go, and when?", gc));

    // heatmap tables
    const bg = v => { if (v == null) return ""; const a = Math.min(Math.abs(v) / 15, 1) * 0.65 + 0.35; return v > 0 ? `background:rgba(37,99,235,${a.toFixed(2)})` : `background:rgba(185,28,28,${a.toFixed(2)})`; };
    const tbl = t => {
      const w = el("div", { style: { overflowX: "auto" } });
      const th = (x, al) => `<th style="padding:6px 8px;text-align:${al || "right"};color:${C.muted};font-weight:600;font-size:11px;border-bottom:1px solid ${C.border}">${x}</th>`;
      let h = `<table style="width:100%;border-collapse:separate;border-spacing:2px;font-size:12.5px;color:${C.text}"><tr>${th("Crude grade", "left")}${t.months.map(m => th(m)).join("")}${th("Curve Δ")}</tr>`;
      t.rows.forEach(r => {
        const nn = r.v.map((v, i) => [i, v]).filter(x => x[1] != null), dl = nn.length > 1 ? nn[nn.length - 1][1] - nn[0][1] : null;
        h += `<tr><td style="padding:6px 8px;color:${C.text};font-weight:600">${r.grade}</td>` +
          r.v.map(v => `<td style="padding:6px 8px;text-align:right;border-radius:3px;font-variant-numeric:tabular-nums;${v == null ? "color:#334155" : "color:#f8fafc;font-weight:600;"}${bg(v)}">${v == null ? "—" : v.toFixed(2)}</td>`).join("") +
          `<td style="padding:6px 8px;text-align:right;color:${dl == null ? C.muted : dl > 0 ? C.green : C.red}">${dl == null ? "" : (dl > 0 ? "▲ " : "▼ ") + f2(dl)}</td></tr>`;
      });
      w.innerHTML = h + "</table>";
      w.appendChild(el("div", { style: { fontSize: "10.5px", color: C.muted, marginTop: "6px" } }, `Fig ${t.fig} · ${t.region} · Curve Δ = last minus first assessed month (positive = arb improves along the curve)`));
      return w;
    };
    ["sweet", "sour"].forEach(kind => {
      box.appendChild(el("div", { style: { fontSize: "16px", fontWeight: "800", color: C.amber, margin: "18px 0 8px" } }, kind === "sweet" ? "Sweet arb tables" : "Sour arb tables"));
      const g = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(520px, 1fr))", gap: "14px" } });
      T.filter(t => t.kind === kind).forEach(t => g.appendChild(card(`${t.region} — ${t.title}, $/bbl`, tbl(t))));
      box.appendChild(g);
    });
    box.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, margin: "6px 0 20px" } }, "Source: Argus Media Group, LSEG, CME, Energy Aspects. Typed in by hand from the EA crude arbs report; not a live feed."));
  }

  async function renderBChain(box) {
    box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading Brent chains…</div>';
    let d;
    try { const r = await fetch("/api/brent_chains"); if (!r.ok) throw new Error(await r.text()); d = await r.json(); }
    catch (e) { box.innerHTML = `<div style="color:#ef4444;padding:40px;">Failed to load Brent chains: ${e.message}</div>`; return; }
    await new Promise(res => loadPlotly(res));
    box.innerHTML = "";
    const GCOL = { "WTI Midland": "#38bdf8", "Forties": "#f97316", "Ekofisk": "#22c55e", "Brent": "#facc15", "Oseberg": "#c084fc", "Troll": "#f472b6" };
    const HCOL = ["#38bdf8", "#f97316", "#22c55e", "#facc15", "#c084fc", "#f472b6", "#14b8a6", "#ef4444", "#a3a35a", "#94a3b8"];
    const M = d.months, G = d.grades, kb = d.cargo_kb || 700;
    const tot = m => G.reduce((a, g) => a + (d.counts[m][g] || 0), 0);
    const T = M.map(tot), last = M[M.length - 1], prev = M[M.length - 2];
    const plot = (div, tr, ly) => { try { Plotly.newPlot(div, tr, ly, { responsive: true, displayModeBar: false }); } catch (e) { div.innerHTML = `<div style="color:#ef4444;padding:12px">${e.message}</div>`; } };
    const cdiv = h => el("div", { style: { width: "100%", height: (h || 380) + "px" } });
    const lay = (extra) => Object.assign({ paper_bgcolor: "rgba(0,0,0,0)", plot_bgcolor: "rgba(0,0,0,0)", font: { color: C.muted, size: 11 }, barmode: "stack", hovermode: "x unified",
      legend: { orientation: "h", y: -0.15, font: { size: 11 } }, margin: { l: 45, r: 45, t: 10, b: 55 },
      xaxis: { color: C.muted, gridcolor: "#1e293b", type: "category" }, yaxis: { title: { text: "Cargoes" }, color: C.muted, gridcolor: "#1e293b" } }, extra || {});

    const hdr = el("div", { style: { display: "flex", alignItems: "baseline", gap: "14px", marginBottom: "6px", flexWrap: "wrap" } });
    hdr.appendChild(el("div", { style: { fontSize: "20px", fontWeight: "800", color: C.amber } }, "⛓️ Brent Forward Chains"));
    hdr.appendChild(el("span", { style: { color: C.muted, fontSize: "11.5px", marginLeft: "auto" } }, `As of ${d.as_of} · ${d.source} · ${kb} kb per cargo · month = loading month`));
    box.appendChild(hdr);

    // desk read
    const N = d.note || {};
    const rd = card("Desk read — " + last + " loading chains");
    if (N.headline) rd.appendChild(el("div", { style: { fontSize: "15px", fontWeight: "700", color: C.amber, margin: "2px 0 6px" } }, N.headline));
    if (N.verdict) rd.appendChild(el("div", { style: { fontSize: "12.5px", color: C.text, background: "rgba(245,158,11,0.10)", borderLeft: "3px solid #f59e0b", padding: "6px 10px", borderRadius: "4px", marginBottom: "8px" } }, "Verdict: " + N.verdict));
    (N.items || []).forEach(t => rd.appendChild(el("div", { style: { fontSize: "12.5px", color: C.text, padding: "3px 0 3px 10px", lineHeight: "1.5", borderLeft: `2px solid ${C.border}`, marginBottom: "3px" } }, t)));
    const tl = (lbl, t, col) => { if (!t) return; const r = el("div", { style: { fontSize: "12.5px", marginTop: "8px", lineHeight: "1.45" } }); r.appendChild(el("span", { style: { fontWeight: "700", color: col } }, lbl + " ")); r.appendChild(el("span", { style: { color: C.text } }, t)); rd.appendChild(r); };
    tl("Trade:", N.trade, C.green); tl("Kill line:", N.kill, C.red); tl("Caveat:", N.caveat, C.muted);
    box.appendChild(rd);

    // KPIs
    const m12 = M.slice(-12), s6 = M.slice(-6), p6 = M.slice(-12, -6);
    const avg = a => a.reduce((x, m) => x + tot(m), 0) / a.length;
    const pk = m12.reduce((a, m) => tot(m) > tot(a) ? m : a, m12[0]);
    const kl = Object.entries(d.kept_by[last] || {}).sort((a, b) => b[1] - a[1])[0] || ["—", 0];
    const w12 = m12.reduce((a, m) => a + d.counts[m]["WTI Midland"], 0) / m12.reduce((a, m) => a + tot(m), 0);
    const dm = tot(last) - tot(prev);
    box.appendChild(card(null, statRow([
      [last + " chained", `${tot(last)} (${(tot(last) * kb / 1000).toFixed(1)} mb)`, C.amber],
      ["m/m", (dm > 0 ? "+" : "") + dm, dm > 0 ? C.green : dm < 0 ? C.red : C.text],
      ["6M avg vs prior 6M", `${avg(s6).toFixed(1)} vs ${avg(p6).toFixed(1)}`, avg(s6) < avg(p6) ? C.red : C.green],
      ["12M peak", `${tot(pk)} (${pk})`],
      [last + " top holder", `${kl[0]} ${kl[1]}/${tot(last)}`, C.gold],
      ["WTI Midland share 12M", Math.round(w12 * 100) + "%"],
    ])));

    // charts row 1
    const g1 = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(520px, 1fr))", gap: "14px" } });
    const c1 = cdiv(400), c2 = cdiv(400);
    g1.appendChild(card("Chained North Sea cargoes by grade (loading month)", c1));
    g1.appendChild(card("Who kept the cargoes — end-of-chain holder by month", c2));
    box.appendChild(g1);
    const tr1 = G.filter(g => M.some(m => d.counts[m][g])).map(g => ({ type: "bar", name: g, x: M, y: M.map(m => d.counts[m][g]), marker: { color: GCOL[g] } }));
    tr1.push({ type: "scatter", mode: "lines+markers+text", name: "Volume (mb)", x: M, y: T.map(t => t * kb / 1000), yaxis: "y2", line: { color: "#ffffff", width: 1.5, dash: "dot" }, text: T.map(String), textposition: "top center", textfont: { color: C.text, size: 10 }, hovertemplate: "%{y:.1f} mb" });
    plot(c1, tr1, lay({ yaxis2: { overlaying: "y", side: "right", title: { text: "mb" }, color: C.muted, showgrid: false, rangemode: "tozero" } }));
    const holders = Object.keys(d.kept_by_12m).slice(0, 8);
    const tr2 = holders.map((h, i) => ({ type: "bar", name: h, x: M, y: M.map(m => d.kept_by[m][h] || 0), marker: { color: HCOL[i] } }));
    tr2.push({ type: "bar", name: "Others", x: M, y: M.map(m => Object.entries(d.kept_by[m]).filter(([h]) => !holders.includes(h)).reduce((a, [, v]) => a + v, 0)), marker: { color: "#475569" } });
    plot(c2, tr2, lay());

    // charts row 2
    const g2 = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(520px, 1fr))", gap: "14px" } });
    const c3 = cdiv(360), c4 = cdiv(360);
    g2.appendChild(card("Chained by (sellers into the chain) — last 12 months", c3));
    g2.appendChild(card("Kept by (end holders) — last 12 months", c4));
    box.appendChild(g2);
    const hb = (o, col) => { const e = Object.entries(o).slice(0, 12).reverse(); return [{ type: "bar", orientation: "h", x: e.map(x => x[1]), y: e.map(x => x[0]), marker: { color: col }, text: e.map(x => x[1]), textposition: "outside", hovertemplate: "%{y}: %{x} cargoes<extra></extra>" }]; };
    const hl = { showlegend: false, barmode: "group", hovermode: "closest", margin: { l: 100, r: 30, t: 10, b: 35 }, xaxis: { color: C.muted, gridcolor: "#1e293b", title: { text: "Cargoes" } }, yaxis: { color: C.text, type: "category" } };
    plot(c3, hb(d.chained_by_12m, "#64748b"), lay(hl));
    plot(c4, hb(d.kept_by_12m, "#f59e0b"), lay(hl));

    // summary table
    const th = t => `<th style="padding:6px 8px;text-align:right;color:${C.muted};font-weight:600;border-bottom:1px solid ${C.border}">${t}</th>`;
    const td = (t, s) => `<td style="padding:5px 8px;text-align:right;${s || ""}">${t}</td>`;
    const sm = el("div", { style: { overflowX: "auto" } });
    let h = `<table style="width:100%;border-collapse:collapse;font-size:12.5px;color:${C.text}"><tr>${th("Month").replace("right", "left")}${th("Total")}${th("mb")}${G.map(th).join("")}${th("Main holder").replace("right", "left")}</tr>`;
    [...M].reverse().forEach(m => {
      const t = tot(m), k = Object.entries(d.kept_by[m]).sort((a, b) => b[1] - a[1])[0];
      h += `<tr style="border-bottom:1px solid ${C.border}${m === last ? ";background:rgba(56,189,248,0.08)" : ""}">${td(m, "text-align:left;font-weight:600")}${td(t, "font-weight:700")}${td((t * kb / 1000).toFixed(1))}` +
        G.map(g => td(d.counts[m][g] || `<span style="color:#334155">0</span>`, d.counts[m][g] ? `color:${GCOL[g]}` : "")).join("") + td(`${k[0]} <span style="color:${C.muted}">${k[1]}/${t}</span>`, "text-align:left") + "</tr>";
    });
    sm.innerHTML = h + "</table>";
    box.appendChild(card("Total number of chained North Sea cargoes", sm));

    // cargo list
    const ctl = el("div", { style: { display: "flex", gap: "10px", marginBottom: "10px", alignItems: "center", flexWrap: "wrap" } });
    const sel = (opts) => { const s = el("select", { style: { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "6px", padding: "5px 8px", fontSize: "12px" } }); opts.forEach(o => s.appendChild(el("option", { value: o }, o))); return s; };
    const sM = sel(["All months", ...[...M].reverse()]), sG = sel(["All grades", ...G]), sH = sel(["All holders", ...Object.keys(d.kept_by_12m)]);
    ctl.appendChild(sM); ctl.appendChild(sG); ctl.appendChild(sH);
    const cnt = el("span", { style: { color: C.muted, fontSize: "12px" } }); ctl.appendChild(cnt);
    const lt = el("div", { style: { overflowX: "auto", maxHeight: "560px", overflowY: "auto" } });
    const wrap = el("div"); wrap.appendChild(ctl); wrap.appendChild(lt);
    const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
    function drawList() {
      const rows = d.rows.filter(r => (sM.value === "All months" || r.month === sM.value) && (sG.value === "All grades" || r.grade === sG.value) && (sH.value === "All holders" || r.kept_by === sH.value));
      cnt.textContent = `${rows.length} cargoes · ${(rows.length * kb / 1000).toFixed(1)} mb`;
      const L = s => th(s).replace("right", "left");
      let x = `<table style="width:100%;border-collapse:collapse;font-size:12px;color:${C.text}"><tr>${["Month", "Grade", "Cargo number", "Laycan", "Chained by", "Kept by", "Date of chain"].map(L).join("")}</tr>`;
      let pm = null;
      rows.forEach(r => {
        if (r.month !== pm) { x += `<tr><td colspan="7" style="padding:7px 8px 3px;color:#f87171;font-weight:700">${esc(r.month)}</td></tr>`; pm = r.month; }
        const c = s => `<td style="padding:4px 8px;border-bottom:1px solid ${C.border}">${s}</td>`;
        x += `<tr>${c("")}${c(`<span style="color:${GCOL[r.grade] || C.text};font-weight:600">${esc(r.grade)}</span>`)}${c(esc(r.cargo))}${c(esc(r.laycan))}${c(esc(r.chained_by))}${c(`<b>${esc(r.kept_by)}</b>`)}${c(esc(r.chain_date || "—"))}</tr>`;
      });
      lt.innerHTML = x + "</table>";
    }
    [sM, sG, sH].forEach(s => s.addEventListener("change", drawList));
    drawList();
    box.appendChild(card("Brent forward chains — cargo list", wrap));
    box.appendChild(el("div", { style: { color: C.muted, fontSize: "11px", margin: "-6px 0 14px 2px" } }, "Chains form when forward-cargo sellers nominate loading dates and pass them down to buyers; the last buyer ends up with the physical cargo. Traders use them to accumulate barrels in a bull play."));
  }

  async function renderOutages(box) {
    box.innerHTML = '<div style="text-align:center;padding:40px;color:#94a3b8;">Loading refinery outages...</div>';
    let data;
    try {
      const r = await fetch("/api/outages");
      if (!r.ok) throw new Error(r.status === 404 ? "no outage pack loaded yet" : r.statusText);
      data = await r.json();
    } catch (e) {
      box.innerHTML = `<div style="color:${C.red};padding:20px;">Error loading outages: ${e.message}</div>`;
      return;
    }
    box.innerHTML = "";
    const UNITS = [["crude", "Crude & Condensate"], ["fcc", "FCC & Reforming"], ["coking", "Coking & Hydrocracking"]];
    const UN = Object.fromEntries(UNITS);
    const SECTIONS = ["Overview", "NWE", "Med", "United States", "PADD 1 & 3", "Middle East", "India", "China", "Asia ex-China", "Russia & FSU", "Latin America", "Africa"];
    const M = data.months;
    const st = { unit: "crude", section: "Overview", kind: "all", q: "", activeOnly: true };
    const L = (o) => Object.assign({}, plotLayout, o || {});
    const cfg = { displayModeBar: false, responsive: true };
    const sg = v => v == null ? "–" : (v > 0 ? "+" : "") + Math.round(v).toLocaleString();
    const sgCol = v => v == null ? C.muted : v > 0 ? C.red : v < 0 ? C.green : C.text;
    const card = (title) => { const c = el("div", { style: { background: C.card, border: `1px solid ${C.border}`, borderRadius: "10px", padding: "12px 14px", marginBottom: "14px" } }); if (title) c.appendChild(el("div", { style: { fontSize: "13px", fontWeight: "700", color: C.text, marginBottom: "8px" } }, title)); return c; };
    const btn = (lbl, on, fn) => el("button", { style: { background: on ? C.accent : "transparent", color: on ? "#0b1220" : C.text, border: `1px solid ${on ? C.accent : C.border}`, borderRadius: "6px", padding: "5px 11px", fontSize: "12px", cursor: "pointer", fontWeight: on ? "700" : "500" }, onClick: fn }, lbl);

    const hdr = el("div", { style: { marginBottom: "14px" } });
    hdr.appendChild(el("h2", { style: { color: C.amber, margin: "0 0 6px 0", fontSize: "20px" } }, "🛠️ Global Refinery Outages"));
    hdr.appendChild(el("p", { style: { color: C.muted, fontSize: "12px", margin: 0 } },
      `Offline capacity in KBD by unit (crude & condensate, FCC & reforming, coking & hydrocracking) · planned & economic vs unplanned · ${M[0]} – ${M[M.length - 1]} · report ${data.report_date}, revisions vs ${data.prior_date} pack`));
    box.appendChild(hdr);

    // KPI strip: revision vs prior per unit
    const kp = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "10px", marginBottom: "14px" } });
    UNITS.forEach(([k, lbl]) => {
      const rv = data.revision[k].total, ls = data.listed_avg_kbd[k];
      const c = el("div", { style: { background: C.card, border: `1px solid ${C.border}`, borderRadius: "10px", padding: "12px 14px" } });
      c.appendChild(el("div", { style: { fontSize: "12px", fontWeight: "700", color: C.text, marginBottom: "6px" } }, lbl));
      const row = (t, v, col) => { const r = el("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "11.5px", padding: "2px 0" } }); r.appendChild(el("span", { style: { color: C.muted } }, t)); r.appendChild(el("span", { style: { color: col || C.text, fontWeight: "600", fontVariantNumeric: "tabular-nums" } }, v)); return r; };
      c.appendChild(row("Revision " + M[0] + " vs prior", sg(rv[0]) + " kb/d", sgCol(rv[0])));
      c.appendChild(row("Revision " + M[1] + "–" + M[M.length - 1] + " (sum)", sg(rv.slice(1).reduce((a, b) => a + b, 0)) + " kb/d", sgCol(rv.slice(1).reduce((a, b) => a + b, 0))));
      c.appendChild(row("Listed key outages " + M[0] + " (P&E / unpl.)", `${ls.planned[0].toLocaleString()} / ${ls.unplanned[0].toLocaleString()}`));
      kp.appendChild(c);
    });
    box.appendChild(kp);

    // Desk read
    const rd = card("Desk read — " + data.report_date + " pack vs " + data.prior_date);
    const N = data.note || {};
    if (N.headline) rd.appendChild(el("div", { style: { fontSize: "15px", fontWeight: "700", color: C.amber, margin: "2px 0 6px" } }, N.headline));
    if (N.verdict) rd.appendChild(el("div", { style: { fontSize: "12.5px", color: C.text, background: "rgba(245,158,11,0.10)", borderLeft: `3px solid ${C.amber}`, padding: "6px 10px", borderRadius: "4px", marginBottom: "8px" } }, "Verdict: " + N.verdict));
    const sg3 = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: "12px" } });
    (N.sections || []).forEach(sec => {
      const col = el("div", {}); col.appendChild(el("div", { style: { fontSize: "12px", fontWeight: "700", color: C.accent, marginBottom: "4px", textTransform: "uppercase", letterSpacing: "0.04em" } }, sec.title));
      sec.items.forEach(t => col.appendChild(el("div", { style: { fontSize: "12.3px", color: C.text, padding: "3px 0 3px 10px", lineHeight: "1.45", borderLeft: `2px solid ${C.border}`, marginBottom: "3px" } }, t)));
      sg3.appendChild(col);
    });
    rd.appendChild(sg3);
    const tl = (lbl, t, col) => { if (!t) return; const r = el("div", { style: { fontSize: "12.5px", marginTop: "8px", lineHeight: "1.45" } }); r.appendChild(el("span", { style: { fontWeight: "700", color: col } }, lbl + " ")); r.appendChild(el("span", { style: { color: C.text } }, t)); rd.appendChild(r); };
    tl("Trade:", N.trade, C.green); tl("Kill line:", N.kill, C.red); tl("Caveat:", N.caveat, C.muted);
    box.appendChild(rd);

    // Plotly charts row
    const g2 = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" } });
    const c1 = card("Revision vs " + data.prior_date + " (new − prior, kb/d)"), d1 = el("div", { style: { height: "300px" } }); c1.appendChild(d1);
    c1.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginTop: "4px" } }, data.revision_split_note));
    const c2 = card("Crude & condensate — global offline seasonality (kb/d)"), d2 = el("div", { style: { height: "300px" } }); c2.appendChild(d2);
    c2.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginTop: "4px" } }, data.crude_seasonal_total.note + "; 2026 = known outages only."));
    g2.appendChild(c1); g2.appendChild(c2); box.appendChild(g2);
    const g3 = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" } });
    const c3 = card("Crude & condensate — " + (data.m0 || M[0]) + " key outages by country (booked, kb/d)"), d3 = el("div", { style: { height: "330px" } }); c3.appendChild(d3);
    const c4 = card("Listed key outages — monthly average capacity offline (kb/d)"), d4 = el("div", { style: { height: "330px" } }); c4.appendChild(d4);
    c4.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginTop: "4px" } }, "Computed from the appendix list (days-weighted per month, duplicates removed). Key outages only, not the full pack totals."));
    g3.appendChild(c3); g3.appendChild(c4); box.appendChild(g3);
    loadPlotly(() => {
      const ucol = { crude: C.accent, fcc: C.gold, coking: C.purple };
      Plotly.newPlot(d1, UNITS.map(([k, lbl]) => ({ type: "bar", name: lbl, x: M, y: data.revision[k].total, marker: { color: ucol[k] }, text: data.revision[k].total.map(sg), textposition: "outside" })), L({ barmode: "group", margin: { l: 50, r: 10, t: 10, b: 40 }, legend: { orientation: "h", y: -0.15 } }), cfg);
      const s = data.crude_seasonal_total, MM = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      Plotly.newPlot(d2, [
        { x: MM, y: s["2025"], name: "2025", line: { color: C.red, width: 1.5 } },
        { x: MM, y: s["2026_all"], name: "2026 all outages", line: { color: C.text, width: 3 } },
        { x: MM, y: s["2026_forecast"], name: "2026 forecast", line: { color: C.gold, width: 2.5, dash: "dot" } },
        { x: MM, y: s["2027_booked"], name: "2027 booked only", line: { color: "#64748b", width: 2 } },
        ...(s["2027_forecast"] ? [{ x: MM, y: s["2027_forecast"], name: "2027 forecast", line: { color: "#b45309", width: 2, dash: "dash" } }] : []),
      ], L({ margin: { l: 55, r: 10, t: 10, b: 40 }, legend: { orientation: "h", y: -0.15 } }), cfg);
      const cc = data.crude_country_oct, ctry = [...new Set([...Object.keys(cc.planned), ...Object.keys(cc.unplanned)])].sort((a, b) => ((cc.planned[a] || 0) + (cc.unplanned[a] || 0)) - ((cc.planned[b] || 0) + (cc.unplanned[b] || 0)));
      Plotly.newPlot(d3, [
        { type: "bar", orientation: "h", name: "Planned & economic", y: ctry, x: ctry.map(c => cc.planned[c] || 0), marker: { color: C.accent } },
        { type: "bar", orientation: "h", name: "Unplanned", y: ctry, x: ctry.map(c => cc.unplanned[c] || 0), marker: { color: C.red } },
      ], L({ barmode: "stack", margin: { l: 130, r: 10, t: 10, b: 40 }, legend: { orientation: "h", y: -0.12 } }), cfg);
      const tr = [];
      UNITS.forEach(([k, lbl]) => {
        tr.push({ type: "bar", name: lbl + " P&E", x: M, y: data.listed_avg_kbd[k].planned, marker: { color: ucol[k] }, offsetgroup: k, legendgroup: k });
        tr.push({ type: "bar", name: lbl + " unpl.", x: M, y: data.listed_avg_kbd[k].unplanned, marker: { color: ucol[k], opacity: 0.45 }, offsetgroup: k, base: data.listed_avg_kbd[k].planned, legendgroup: k });
      });
      Plotly.newPlot(d4, tr, L({ barmode: "group", margin: { l: 50, r: 10, t: 10, b: 40 }, legend: { orientation: "h", y: -0.15, font: { size: 10 } } }), cfg);
       });

    // Pack charts browser
    const pc = card("Pack charts by unit and region");
    const bar1 = el("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "8px" } });
    const bar2 = el("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", marginBottom: "10px" } });
    const imgs = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" } });
    pc.appendChild(bar1); pc.appendChild(bar2);
    pc.appendChild(el("div", { style: { fontSize: "11px", color: C.amber, marginBottom: "8px" } }, "PADD 1 & 3 is a subset of United States — never add them. Hatched/amber caps = unbooked forecast, not attributed to any refinery."));
    pc.appendChild(imgs); box.appendChild(pc);
    const drawCharts = () => {
      bar1.innerHTML = ""; bar2.innerHTML = ""; imgs.innerHTML = "";
      UNITS.forEach(([k, lbl]) => bar1.appendChild(btn(lbl, st.unit === k, () => { st.unit = k; drawCharts(); drawTable(); })));
      SECTIONS.forEach(s => bar2.appendChild(btn(s, st.section === s, () => { st.section = s; drawCharts(); })));
      data.charts.filter(c => c.unit === st.unit && c.section === st.section).forEach(c => {
        const f = el("figure", { style: { margin: 0, background: "#fff", borderRadius: "6px", padding: "4px", gridColumn: c.w / c.h > 2.2 || st.section === "Overview" && c.title.startsWith("Key") ? "1 / -1" : "auto" } });
        const im = el("img", { src: "/api/outages/chart/" + c.file.replace(".webp", ""), alt: c.title, loading: "lazy", style: { width: "100%", display: "block", cursor: "zoom-in" }, onClick: () => window.open("/api/outages/chart/" + c.file.replace(".webp", ""), "_blank") });
        f.appendChild(im);
        f.appendChild(el("figcaption", { style: { fontSize: "11px", color: "#334155", padding: "3px 4px" } }, `${UN[c.unit]} · ${c.section} · ${c.title} · p.${c.page}`));
        imgs.appendChild(f);
      });
    };

    // Outage list
    const tc = card("Key refinery outages (appendix)");
    const ctr = el("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center", marginBottom: "8px" } });
    const tbx = el("div", { style: { maxHeight: "520px", overflow: "auto" } });
    tc.appendChild(ctr); tc.appendChild(tbx); box.appendChild(tc);
    const today = data.report_date;
    const drawTable = () => {
      ctr.innerHTML = "";
      ctr.appendChild(el("span", { style: { fontSize: "12px", color: C.muted } }, UN[st.unit] + " ·"));
      [["all", "All"], ["planned", "Planned & economic"], ["unplanned", "Unplanned"]].forEach(([k, l]) => ctr.appendChild(btn(l, st.kind === k, () => { st.kind = k; drawTable(); })));
      ctr.appendChild(btn(st.activeOnly ? "Active / upcoming only" : "Incl. ended", st.activeOnly, () => { st.activeOnly = !st.activeOnly; drawTable(); }));
      const inp = el("input", { placeholder: "search country / refinery", value: st.q, style: { background: "transparent", color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "5px 8px", fontSize: "12px", width: "200px" } });
      inp.addEventListener("input", () => { st.q = inp.value; drawRows(); });
      ctr.appendChild(inp);
      drawRows();
    };
    const drawRows = () => {
      const q = st.q.trim().toUpperCase();
      const rows = data.rows.filter(r => r.unit === st.unit && (st.kind === "all" || r.kind === st.kind) && (!st.activeOnly || r.end >= today) && (!q || (r.country + " " + r.refinery).toUpperCase().includes(q)))
        .sort((a, b) => b.kbd - a.kbd || a.start.localeCompare(b.start));
      const live = rows.filter(r => !r.dup && r.start <= today && r.end >= today).reduce((a, r) => a + r.kbd, 0);
      const t = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12px" } });
      const th = el("tr");
      ["Country", "Refinery", "Start", "End", "Days", "KBD", "Type", "Region"].forEach(h => th.appendChild(el("th", { style: { textAlign: h === "KBD" || h === "Days" ? "right" : "left", color: C.muted, padding: "5px 6px", borderBottom: `1px solid ${C.border}`, position: "sticky", top: 0, background: C.card } }, h)));
      t.appendChild(th);
      rows.forEach(r => {
        const tr = el("tr", { style: { opacity: r.dup ? 0.45 : 1 } });
        const on = r.start <= today && r.end >= today;
        const td = (v, al, col) => el("td", { style: { padding: "4px 6px", borderBottom: `1px solid ${C.border}`, textAlign: al || "left", color: col || C.text, fontVariantNumeric: "tabular-nums" } }, v);
        tr.appendChild(td(r.country)); tr.appendChild(td(r.refinery + (r.start_derived ? " †" : "") + (r.dup ? " (dup)" : "")));
        tr.appendChild(td(r.start, null, on ? C.green : C.text)); tr.appendChild(td(r.end)); tr.appendChild(td(String(r.days), "right"));
        tr.appendChild(td(r.kbd.toFixed(0), "right")); tr.appendChild(td(r.type, null, r.kind === "unplanned" ? C.red : C.accent)); tr.appendChild(td(r.region || "–", null, C.muted));
        t.appendChild(tr);
      });
      tbx.innerHTML = "";
      tbx.appendChild(el("div", { style: { fontSize: "11.5px", color: C.muted, marginBottom: "6px" } }, `${rows.length} rows · ${Math.round(live).toLocaleString()} kb/d offline on ${today} (excl. duplicates) · green start = running now · † start derived from end − duration · faded = duplicate row in the pack`));
      tbx.appendChild(t);
    };
    drawCharts(); drawTable();

    const cv = card("Methodology & caveats");
    data.caveats.forEach(t => cv.appendChild(el("div", { style: { fontSize: "11.5px", color: C.muted, padding: "2px 0" } }, "• " + t)));
    box.appendChild(cv);
  }

  async function renderSessPricing(box) {
    box.innerHTML = '<div style="text-align:center;padding:40px;color:#94a3b8;">Loading session pricing...</div>';
    let data;
    try {
      const r = await fetch("/api/session_pricing");
      if (!r.ok) throw new Error(r.status === 404 ? "no pricing pack loaded yet" : r.statusText);
      data = await r.json();
    } catch (e) { box.innerHTML = `<div style="color:${C.red};padding:20px;">Error loading session pricing: ${e.message}</div>`; return; }
    box.innerHTML = "";
    const SES = ["Asia", "Europe", "US", "Wknd gap"];
    const SCOL = { Asia: "#f59e0b", Europe: "#3b82f6", US: "#ef4444", "Wknd gap": "#64748b" };
    const SBG = { Asia: "rgba(245,158,11,0.07)", Europe: "rgba(59,130,246,0.07)", US: "rgba(239,68,68,0.07)" };
    const INS = data.instruments, BY = {}; INS.forEach(i => BY[i.key] = i);
    const L = (o) => Object.assign({}, plotLayout, o || {});
    const cfg = { displayModeBar: false, responsive: true };
    const sg = (v, d) => v == null ? "–" : (v > 0 ? "+" : "") + v.toFixed(d == null ? 2 : d);
    const col = v => v == null ? C.muted : v > 0 ? C.green : v < 0 ? C.red : C.text;
    const sessOf = h => (h >= 2 && h < 10) ? "Asia" : (h >= 10 && h < 18) ? "Europe" : "US";
    const tsD = s => new Date(s.replace(" ", "T") + ":00");
    const st = { key: "B12", hz: "win", days: 10 };

    const hdr = el("div", { style: { marginBottom: "14px" } });
    hdr.appendChild(el("h2", { style: { color: C.amber, margin: "0 0 6px 0", fontSize: "20px" } }, "🕒 Session Pricing — who moved Brent, Dubai, WTI & products"));
    hdr.appendChild(el("p", { style: { color: C.muted, fontSize: "12px", margin: "0 0 8px 0" } },
      `2h/4h Bloomberg bars, Dubai time · Asia 02–10 · Europe 10–18 · US 18–02 · weekend-gap bars kept separate · window from ${data.window_start.slice(0, 16)} (after the 1 Oct roll), week from ${data.week_start.slice(0, 10)} · last bar ${String(data.asof).slice(0, 16)} · workbook checks: ${data.validation}`));
    const chips = el("div", { style: { display: "flex", gap: "6px", flexWrap: "wrap" } });
    (data.contracts || []).forEach(t => chips.appendChild(el("span", { style: { fontSize: "11px", color: C.text, background: "#0f172a", border: `1px solid ${C.border}`, borderRadius: "12px", padding: "3px 10px" } }, t)));
    hdr.appendChild(chips); box.appendChild(hdr);

    // KPI strip
    const KP = ["B12", "D12", "BD1", "DFL2", "W23", "W12", "G12", "GC1", "RC1", "HG1"];
    const kp = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: "10px", marginBottom: "14px" } });
    KP.forEach(k => {
      const i = BY[k]; const s = i.sess_win; const top = ["Asia", "Europe", "US"].reduce((a, b) => Math.abs(s[b]) > Math.abs(s[a]) ? b : a);
      const c = el("div", { style: { background: C.card, border: `1px solid ${C.border}`, borderTop: `3px solid ${SCOL[top]}`, borderRadius: "10px", padding: "10px 12px", cursor: "pointer" }, onClick: () => { st.key = k; sel.value = k; drawKey(); } });
      c.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "4px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } }, i.label));
      c.appendChild(el("div", { style: { fontSize: "20px", fontWeight: "700", color: C.text, fontVariantNumeric: "tabular-nums" } }, i.last.toFixed(2) + " "));
      const r = el("div", { style: { fontSize: "11px", display: "flex", gap: "10px", fontVariantNumeric: "tabular-nums" } });
      r.appendChild(el("span", { style: { color: col(i.chg_win) } }, "2 Oct " + sg(i.chg_win)));
      r.appendChild(el("span", { style: { color: col(i.chg_wk) } }, "wk " + sg(i.chg_wk)));
      c.appendChild(r);
      c.appendChild(el("div", { style: { fontSize: "10.5px", color: SCOL[top], marginTop: "4px", fontWeight: "600" } }, `driver: ${top} ${sg(s[top])} ${i.unit}`));
      kp.appendChild(c);
    });
    box.appendChild(kp);

    // Read + research
    const rw = el("div", { style: { display: "grid", gridTemplateColumns: "1.25fr 1fr", gap: "12px" } });
    const rd = el("div", {});
    (data.read || []).forEach((t, n) => {
      const isTrade = t.startsWith("Trade"), isCav = t.startsWith("Caveat");
      rd.appendChild(el("div", { style: { background: isTrade ? "#132018" : "#0a0f1b", border: `1px solid ${isTrade ? C.green + "55" : C.border}`, borderLeft: `3px solid ${isTrade ? C.green : isCav ? C.muted : C.gold}`, borderRadius: "6px", padding: "8px 12px", fontSize: "12px", color: isCav ? C.muted : C.text, lineHeight: "1.5", marginBottom: "6px" } }, t));
    });
    rw.appendChild(card("Desk read", rd));
    const rt = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11.5px" } });
    const th = el("tr", {}); ["Research says", "Test", "Δ", "Driver", "Verdict"].forEach(h => th.appendChild(el("th", { style: { textAlign: "left", padding: "5px 6px", color: C.muted, borderBottom: `1px solid ${C.border}` } }, h))); rt.appendChild(th);
    (data.research || []).forEach(r => {
      const tr = el("tr", {});
      const td1 = el("td", { style: { padding: "6px", borderBottom: `1px solid ${C.border}`, color: C.text, lineHeight: "1.4" } });
      td1.appendChild(el("div", { style: { fontWeight: "600" } }, r.theme)); td1.appendChild(el("div", { style: { color: C.muted, fontSize: "10.5px" } }, `${r.source} — ${r.says}`));
      tr.appendChild(td1);
      tr.appendChild(el("td", { style: { padding: "6px", borderBottom: `1px solid ${C.border}`, color: C.text, whiteSpace: "nowrap" } }, `${r.key} (${r.horizon})`));
      tr.appendChild(el("td", { style: { padding: "6px", borderBottom: `1px solid ${C.border}`, color: col(r.chg), fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" } }, sg(r.chg) + " " + r.unit));
      tr.appendChild(el("td", { style: { padding: "6px", borderBottom: `1px solid ${C.border}`, color: C.muted, whiteSpace: "nowrap" } }, r.driver));
      const vc = r.verdict === "Confirms" ? C.green : r.verdict === "Contradicts" ? C.red : C.muted;
      tr.appendChild(el("td", { style: { padding: "6px", borderBottom: `1px solid ${C.border}` } }, el("span", { style: { color: vc, border: `1px solid ${vc}`, borderRadius: "10px", padding: "2px 8px", fontSize: "10.5px", fontWeight: "700" } }, r.verdict)));
      rt.appendChild(tr);
    });
    const rbox = el("div", {}); rbox.appendChild(el("div", { style: { fontSize: "12px", color: C.gold, marginBottom: "6px", fontWeight: "600" } }, data.research_score || "")); rbox.appendChild(rt);
    rw.appendChild(card("Price vs our research (fixtures · outages · Asia balances)", rbox));
    box.appendChild(rw);

    // Who moved it
    const hzBar = el("div", { style: { display: "flex", gap: "6px", marginBottom: "6px" } });
    const hzBtn = {};
    [["win", "Since 2 Oct"], ["wk", "This week"]].forEach(([k, t]) => { const b = el("button", { style: { padding: "5px 12px", borderRadius: "14px", border: `1px solid ${C.border}`, fontSize: "11.5px", cursor: "pointer", fontWeight: "600" }, onClick: () => { st.hz = k; drawWho(); } }, t); hzBtn[k] = b; hzBar.appendChild(b); });
    const whoDiv = el("div", { style: { width: "100%", height: "620px" } });
    const wb = el("div", {}); wb.appendChild(hzBar); wb.appendChild(whoDiv);
    wb.appendChild(el("div", { style: { fontSize: "11px", color: C.muted } }, "σ units = session change ÷ 2h-bar stdev, so $/t gasoil and $/bbl crude sit on one scale. Hover for raw change. Black diamond = net change."));
    box.appendChild(card("Who moved it — change by session", wb));

    // Selected instrument
    const bar = el("div", { style: { display: "flex", gap: "8px", alignItems: "center", margin: "6px 0 10px", flexWrap: "wrap" } });
    bar.appendChild(el("span", { style: { fontSize: "11px", color: C.muted, letterSpacing: "1px" } }, "INSTRUMENT"));
    const sel = el("select", { style: { background: "#0f172a", color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "5px 8px", fontSize: "12px" }, onChange: e => { st.key = e.target.value; drawKey(); } });
    let grp = null, og = null;
    INS.forEach(i => { if (i.group !== grp) { grp = i.group; og = el("optgroup", { label: grp }); sel.appendChild(og); } const o = el("option", { value: i.key }, i.label); og.appendChild(o); });
    sel.value = st.key; bar.appendChild(sel);
    bar.appendChild(el("span", { style: { fontSize: "11px", color: C.muted, marginLeft: "10px", letterSpacing: "1px" } }, "DAYS"));
    [5, 10, 30].forEach(n => bar.appendChild(el("button", { style: { padding: "4px 10px", borderRadius: "12px", border: `1px solid ${C.border}`, background: "#0f172a", color: C.text, fontSize: "11px", cursor: "pointer" }, onClick: () => { st.days = n; drawKey(); } }, n + "d")));
    box.appendChild(bar);
    const g2 = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" } });
    const pxDiv = el("div", { style: { width: "100%", height: "380px" } }), pathDiv = el("div", { style: { width: "100%", height: "380px" } });
    const dayDiv = el("div", { style: { width: "100%", height: "380px" } }), hourDiv = el("div", { style: { width: "100%", height: "380px" } });
    g2.appendChild(card("Price with session bands (Dubai time)", pxDiv)); g2.appendChild(card("Session path — cumulative change by session since 2 Oct", pathDiv));
    g2.appendChild(card("Day × session", dayDiv)); g2.appendChild(card("Where it trades — volume by bar hour", hourDiv));
    box.appendChild(g2);

    // Cross-market
    const g3 = el("div", { style: { display: "grid", gridTemplateColumns: "1.1fr 1fr", gap: "12px" } });
    const corDiv = el("div", { style: { width: "100%", height: "560px" } }), wtiDiv = el("div", { style: { width: "100%", height: "260px" } }), ovDiv = el("div", { style: { width: "100%", height: "290px" } });
    g3.appendChild(card(`Correlation of daily changes (${data.corr.ndays} weekdays)`, corDiv));
    const rc = el("div", {}); rc.appendChild(wtiDiv); rc.appendChild(ovDiv);
    g3.appendChild(card("WTI expiry roll · structure overview (rebased to 2 Oct)", rc));
    box.appendChild(g3);

    function drawWho() {
      Object.entries(hzBtn).forEach(([k, b]) => { b.style.background = k === st.hz ? C.accent : "#0f172a"; b.style.color = k === st.hz ? "#04111f" : C.text; });
      const ins = INS.slice().reverse(), y = ins.map(i => i.label), f = st.hz === "win" ? "sess_win" : "sess_wk", tot = st.hz === "win" ? "chg_win" : "chg_wk";
      const tr = SES.map(s => ({ type: "bar", orientation: "h", name: s, y, x: ins.map(i => i[f][s] / i.sd2h), marker: { color: SCOL[s] }, customdata: ins.map(i => `${sg(i[f][s])} ${i.unit}`), hovertemplate: `${s}: %{x:.1f}σ (%{customdata})<extra></extra>` }));
      tr.push({ type: "scatter", mode: "markers", name: "Net", y, x: ins.map(i => i[tot] / i.sd2h), marker: { symbol: "diamond", size: 9, color: "#f8fafc", line: { color: "#000", width: 1 } }, customdata: ins.map(i => `${sg(i[tot])} ${i.unit}`), hovertemplate: "Net %{x:.1f}σ (%{customdata})<extra></extra>" });
      Plotly.react(whoDiv, tr, L({ barmode: "relative", hovermode: "closest", margin: { t: 10, b: 60, l: 270, r: 20 }, xaxis: { gridcolor: "#1e293b", zerolinecolor: "#475569", title: "σ (2h-bar stdev)" }, yaxis: { tickfont: { size: 11 } } }), cfg);
    }
    function drawKey() {
      const i = BY[st.key]; const ser = i.series;
      const t1 = tsD(ser[ser.length - 1][0]), t0 = new Date(t1.getTime() - st.days * 86400000);
      const pts = ser.filter(p => tsD(p[0]) >= t0);
      const shapes = []; const d0 = new Date(t0); d0.setHours(0, 0, 0, 0);
      for (let d = new Date(d0); d <= t1; d = new Date(d.getTime() + 86400000)) {
        if (d.getDay() === 0) continue;
        [["Asia", 2, 10], ["Europe", 10, 18], ["US", 18, 26]].forEach(([s, a, b]) => shapes.push({ type: "rect", xref: "x", yref: "paper", y0: 0, y1: 1, x0: new Date(d.getTime() + a * 3600000), x1: new Date(d.getTime() + b * 3600000), fillcolor: SBG[s], line: { width: 0 }, layer: "below" }));
      }
      const pc = pts.map(p => SCOL[sessOf(tsD(p[0]).getHours())]);
      Plotly.react(pxDiv, [{ type: "scatter", mode: "lines+markers", x: pts.map(p => tsD(p[0])), y: pts.map(p => p[1]), line: { color: "#e2e8f0", width: 1.6 }, marker: { size: 5, color: pc }, name: i.label, hovertemplate: "%{x|%d %b %H:%M} · %{y:.2f}<extra></extra>" }],
        L({ shapes, showlegend: false, hovermode: "closest", yaxis: { gridcolor: "#1e293b", title: i.unit }, xaxis: { gridcolor: "#1e293b", rangebreaks: [{ bounds: ["sat", "mon"] }] }, margin: { t: 10, b: 40, l: 55, r: 15 } }), cfg);
      // session path
      const ws = tsD(data.window_start.slice(0, 16)); const cum = { Asia: 0, Europe: 0, US: 0, "Wknd gap": 0 }; const P = { x: [], Asia: [], Europe: [], US: [], "Wknd gap": [], tot: [] };
      for (let n = 1; n < ser.length; n++) {
        const t = tsD(ser[n][0]); if (t < ws) continue;
        const gap = (t - tsD(ser[n - 1][0])) / 3600000, dpx = ser[n][1] - ser[n - 1][1], bl = ser[n][3] || 2;
        if (gap > data.sessions_def.gap_hours) cum["Wknd gap"] += dpx;
        else { const a = sessOf(t.getHours()), b = bl > 2 ? sessOf((t.getHours() + bl - 2) % 24) : a; if (a === b) cum[a] += dpx; else { cum[a] += dpx / 2; cum[b] += dpx / 2; } } P.x.push(t); SES.forEach(k => P[k].push(cum[k])); P.tot.push(SES.reduce((a, k) => a + cum[k], 0)); P.x.push(t); SES.forEach(k => P[k].push(cum[k])); P.tot.push(SES.reduce((a, k) => a + cum[k], 0));
      }
      const pt = SES.map(s => ({ type: "scatter", mode: "lines", name: s, x: P.x, y: P[s], line: { color: SCOL[s], width: s === "Wknd gap" ? 1.2 : 2.2, dash: s === "Wknd gap" ? "dot" : "solid" } }));
      pt.push({ type: "scatter", mode: "lines", name: "Total", x: P.x, y: P.tot, line: { color: "#f8fafc", width: 1.4, dash: "dash" } });
      Plotly.react(pathDiv, pt, L({ yaxis: { gridcolor: "#1e293b", zerolinecolor: "#475569", title: i.unit }, xaxis: { gridcolor: "#1e293b", rangebreaks: [{ bounds: ["sat", "mon"] }] }, margin: { t: 10, b: 50, l: 55, r: 15 }, legend: { orientation: "h", y: -0.18, font: { size: 11, color: C.text } } }), cfg);
      // day x session heatmap
      const days = Object.keys(i.dayx).sort(); const S3 = ["Asia", "Europe", "US", "Wknd gap"];
      const z = S3.map(s => days.map(dd => i.dayx[dd][s] == null ? null : i.dayx[dd][s]));
      const mx = Math.max(...z.flat().filter(v => v != null).map(Math.abs), 1e-9);
      Plotly.react(dayDiv, [{ type: "heatmap", x: days.map(dd => new Date(dd + "T00:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" })), y: S3, z, zmin: -mx, zmax: mx, colorscale: [[0, "#ef4444"], [0.5, "#0b101c"], [1, "#10b981"]], text: z.map(r => r.map(v => v == null ? "" : sg(v))), texttemplate: "%{text}", textfont: { size: 10, color: "#e2e8f0" }, hovertemplate: "%{x} %{y}: %{z:.2f}<extra></extra>", showscale: false, xgap: 2, ygap: 2 }],
        L({ showlegend: false, hovermode: "closest", margin: { t: 10, b: 60, l: 75, r: 10 }, xaxis: { tickangle: -45, tickfont: { size: 10 } }, yaxis: { autorange: "reversed" } }), cfg);
      // volume by hour
      const vk = ["B12", "W12", "W23", "G12"].filter(k => BY[k].vol_hour);
      const hrs = Array.from({ length: 12 }, (_, n) => n * 2);
      const order = [2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 0];
      Plotly.react(hourDiv, vk.map((k, n) => { const tot = Object.values(BY[k].vol_hour).reduce((a, b) => a + b, 0); return { type: "bar", name: BY[k].label.split(" (")[0], x: order.map(h => String(h).padStart(2, "0") + ":00"), y: order.map(h => 100 * BY[k].vol_hour[h] / tot), marker: { color: [C.accent, C.purple, C.gold, C.green][n] }, hovertemplate: "%{x}: %{y:.1f}% of volume<extra></extra>" }; }),
        L({ barmode: "group", yaxis: { gridcolor: "#1e293b", title: "% of window volume", ticksuffix: "%" }, margin: { t: 10, b: 50, l: 55, r: 15 }, hovermode: "x unified",
          shapes: [["Asia", -0.5, 3.5], ["Europe", 3.5, 7.5], ["US", 7.5, 11.5]].map(([s, a, b]) => ({ type: "rect", xref: "x", yref: "paper", x0: a, x1: b, y0: 0, y1: 1, fillcolor: SBG[s], line: { width: 0 }, layer: "below" })),
          annotations: [["Asia", 1.5], ["Europe", 5.5], ["US", 9.5]].map(([s, x]) => ({ x, y: 1, yref: "paper", text: s, showarrow: false, font: { color: SCOL[s], size: 11 }, yanchor: "bottom" })) }), cfg);
    }
    function drawCross() {
      const K = data.corr.keys, lab = K.map(k => k);
      Plotly.react(corDiv, [{ type: "heatmap", x: lab, y: lab, z: data.corr.m, zmin: -1, zmax: 1, colorscale: [[0, "#ef4444"], [0.5, "#0b101c"], [1, "#38bdf8"]], text: data.corr.m.map(r => r.map(v => v == null ? "" : v.toFixed(2))), texttemplate: "%{text}", textfont: { size: 8.5 }, hovertemplate: "%{y} vs %{x}: %{z:.2f}<extra></extra>", xgap: 1, ygap: 1 }],
        L({ showlegend: false, hovermode: "closest", margin: { t: 10, b: 50, l: 50, r: 10 }, yaxis: { autorange: "reversed", tickfont: { size: 10 } }, xaxis: { tickfont: { size: 10 }, side: "bottom" } }), cfg);
      const dv = k => { const m = {}; BY[k].series.forEach(p => { if (p[2] == null) return; const d = new Date(tsD(p[0]).getTime() - 2 * 3600000).toISOString().slice(0, 10); m[d] = (m[d] || 0) + p[2]; }); return m; };
      const a = dv("W12"), b = dv("W23"); const ds = Object.keys(Object.assign({}, a, b)).sort().filter(d => d >= "2026-10-01" && new Date(d + "T12:00:00").getDay() !== 6);
      Plotly.react(wtiDiv, [{ type: "bar", name: "Nov/Dec (expiring) vol", x: ds, y: ds.map(d => a[d] || 0), marker: { color: C.gold } }, { type: "bar", name: "Dec/Jan vol", x: ds, y: ds.map(d => b[d] || 0), marker: { color: C.accent } },
        { type: "scatter", mode: "lines", name: "Nov/Dec price", yaxis: "y2", x: ds, y: ds.map(d => { const p = BY.W12.series.filter(q => new Date(tsD(q[0]).getTime() - 2 * 3600000).toISOString().slice(0, 10) === d); return p.length ? p[p.length - 1][1] : null; }), line: { color: "#f8fafc", width: 2 } }],
        L({ barmode: "group", margin: { t: 10, b: 40, l: 55, r: 45 }, yaxis: { gridcolor: "#1e293b", title: "lots" }, yaxis2: { overlaying: "y", side: "right", title: "$/bbl", showgrid: false }, legend: { orientation: "h", y: -0.25, font: { size: 10, color: C.text } } }), cfg);
      const OV = ["B12", "D12", "DFL2", "W23", "GC1", "RC1"]; const ws = tsD(data.window_start.slice(0, 16));
      Plotly.react(ovDiv, OV.map((k, n) => { const s = BY[k].series.filter(p => tsD(p[0]) >= ws); return { type: "scatter", mode: "lines", name: k, x: s.map(p => tsD(p[0])), y: s.map(p => (p[1] - BY[k].base) / BY[k].sd2h), line: { width: 1.6, color: [C.accent, C.gold, C.purple, C.green, "#f472b6", C.red][n] }, hovertemplate: `${BY[k].label}: %{customdata:.2f} (%{y:.1f}σ)<extra></extra>`, customdata: s.map(p => p[1]) }; }),
        L({ margin: { t: 10, b: 45, l: 55, r: 15 }, yaxis: { gridcolor: "#1e293b", zerolinecolor: "#475569", title: "Δ since 2 Oct (σ)" }, xaxis: { gridcolor: "#1e293b", rangebreaks: [{ bounds: ["sat", "mon"] }] }, hovermode: "closest", legend: { orientation: "h", y: -0.22, font: { size: 10, color: C.text } } }), cfg);
    }
    loadPlotly(() => { drawWho(); drawKey(); drawCross(); });
  }

  async function renderAsiaBal(box) {
    box.innerHTML = '<div style="text-align:center;padding:40px;color:#94a3b8;">Loading Asia balances...</div>';
    let data;
    try {
      const r = await fetch("/api/asia/balances");
      if (!r.ok) throw new Error(r.status === 404 ? "no balances pack loaded yet" : r.statusText);
      data = await r.json();
    } catch (e) {
      box.innerHTML = `<div style="color:${C.red};padding:20px;">Error loading Asia balances: ${e.message}</div>`;
      return;
    }
    box.innerHTML = "";
    const PRODS = [["gasoline", "⛽ Gasoline"], ["gasoil", "🛢️ Gasoil"], ["kerosene", "✈️ Jet / Kero"], ["fueloil", "🚢 Fuel oil"]];
    const PNAME = { gasoline: "Gasoline", gasoil: "Gasoil", kerosene: "Jet/kero", fueloil: "Fuel oil" };
    const AGG = ["Total Asia", "China", "Asia ex-China"];
    const MON = ["Sep", "Oct", "Nov", "Dec"];
    const MCOL = { Sep: "#64748b", Oct: C.accent, Nov: C.gold, Dec: C.purple };
    const st = { prod: "gasoil" };
    const f0 = v => eaFmt(v), s0 = v => eaSign(v), f2 = v => eaFmt(v, 2), s2 = v => eaSign(v, 2);
    const sgnCol = v => v == null ? C.muted : v > 0 ? C.green : v < 0 ? C.red : C.text;
    const pd = data.products;
    const get = (arr, name) => arr.find(c => c.name === name);
    const L = (o) => Object.assign({}, plotLayout, o || {});
    const cfg = { displayModeBar: false, responsive: true };

    const hdr = el("div", { style: { marginBottom: "16px" } });
    hdr.appendChild(el("h2", { style: { color: C.amber, margin: "0 0 6px 0", fontSize: "20px" } }, `🌏 ${data.title || "Asia Product Balances"}`));
    hdr.appendChild(el("p", { style: { color: C.muted, fontSize: "12px", margin: 0 } },
      `Monthly Asian product supply/demand, trade and stocks by country · balances & trade in kb/d, stocks in mb · Sep–Dec 2026 monthly, 2025/2026 annual averages, y/y changes · pack dated ${data.pack_date || "–"} · balance = supply − demand, net exports = exports − imports`));
    box.appendChild(hdr);

    // Overview strip: all four products
    const ov = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "10px", marginBottom: "14px" } });
    PRODS.forEach(([k, lbl]) => {
      const b = get(pd[k].balance, "Total Asia"), s = get(pd[k].stocks, "Total Reported");
      const c = el("div", { style: { background: C.card, border: `1px solid ${C.border}`, borderRadius: "10px", padding: "12px 14px", cursor: "pointer" }, onClick: () => { st.prod = k; draw(); } });
      c.appendChild(el("div", { style: { fontSize: "12px", fontWeight: "700", color: C.text, marginBottom: "6px" } }, lbl));
      const row = (t, v, col) => { const r = el("div", { style: { display: "flex", justifyContent: "space-between", fontSize: "11.5px", padding: "2px 0" } }); r.appendChild(el("span", { style: { color: C.muted } }, t)); r.appendChild(el("span", { style: { color: col || C.text, fontWeight: "600", fontVariantNumeric: "tabular-nums" } }, v)); return r; };
      const q4 = (b.net[3] + b.net[4] + b.net[5]) / 3;
      c.appendChild(row("Asia balance Oct", s0(b.net[3]) + " kb/d", sgnCol(b.net[3])));
      c.appendChild(row("Q4 avg balance", s0(Math.round(q4)) + " kb/d", sgnCol(q4)));
      c.appendChild(row("Demand y/y (2026)", s0(b.rows.Demand[10]) + " kb/d", sgnCol(b.rows.Demand[10])));
      if (s) c.appendChild(row("Stocks Dec / y/y", `${f2(s.stocks[4])} mb / ${s2(s.stocks[9])}`, sgnCol(s.stocks[9])));
      ov.appendChild(c);
    });
    box.appendChild(ov);

    // Read
    const n = data.notes || {};
    if (n.points) {
      const w = el("div", {});
      if (n.headline) w.appendChild(el("div", { style: { fontSize: "13.5px", color: C.text, fontWeight: "600", marginBottom: "10px", lineHeight: "1.5" } }, n.headline));
      const grid = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" } });
      n.points.forEach((pt, i) => {
        const c = el("div", { style: { background: "#0a0f1b", border: `1px solid ${C.border}`, borderLeft: `3px solid ${C.gold}`, borderRadius: "6px", padding: "10px 12px", fontSize: "12px", color: C.text, lineHeight: "1.5" } });
        c.appendChild(el("span", { style: { color: C.gold, fontWeight: "700", marginRight: "6px" } }, `${i + 1}.`));
        c.appendChild(document.createTextNode(pt));
        grid.appendChild(c);
      });
      w.appendChild(grid);
      if (n.conclusion) w.appendChild(el("div", { style: { marginTop: "10px", background: "#132018", border: `1px solid ${C.green}55`, borderRadius: "6px", padding: "12px 14px", fontSize: "12.5px", color: C.text, lineHeight: "1.55" } }, n.conclusion));
      box.appendChild(card("Desk read", w));
    }

    // Product selector + product area
    const bar = el("div", { style: { display: "flex", gap: "6px", alignItems: "center", margin: "6px 0 12px", flexWrap: "wrap" } });
    bar.appendChild(el("span", { style: { fontSize: "11px", color: C.muted, marginRight: "6px", letterSpacing: "1px" } }, "PRODUCT"));
    const pbtn = {};
    PRODS.forEach(([k, lbl]) => {
      const b = el("button", { style: { padding: "6px 14px", borderRadius: "16px", border: `1px solid ${C.border}`, fontSize: "12px", cursor: "pointer", fontWeight: "600" }, onClick: () => { st.prod = k; draw(); } }, lbl);
      pbtn[k] = b; bar.appendChild(b);
    });
    box.appendChild(bar);
    const area = el("div", {});
    box.appendChild(area);

    // Margins (static, below product area)
    const mbox = el("div", {});
    box.appendChild(mbox);
    (function margins() {
      const M = data.margins || [];
      if (!M.length) return;
      const cols = data.margin_cols;
      const t = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11.5px" } });
      const h = el("tr", {});
      h.appendChild(el("th", { style: { textAlign: "left", padding: "5px 8px", color: C.muted, borderBottom: `1px solid ${C.border}` } }, "$/bbl"));
      cols.forEach(c => h.appendChild(el("th", { style: { textAlign: "right", padding: "5px 8px", color: C.muted, borderBottom: `1px solid ${C.border}` } }, c === "2025" ? "2025 avg" : c + " 26")));
      t.appendChild(h);
      let g = null;
      M.forEach(r => {
        if (r.group !== g) { g = r.group; const gr = el("tr", {}); gr.appendChild(el("td", { colspan: String(cols.length + 1), style: { padding: "7px 8px 3px", color: C.amber, fontSize: "10.5px", fontWeight: "700", letterSpacing: "1px", textTransform: "uppercase" } }, g)); t.appendChild(gr); }
        const tr = el("tr", {});
        tr.appendChild(el("td", { style: { padding: "4px 8px", color: C.text, borderBottom: `1px solid ${C.border}22` } }, r.name));
        r.vals.forEach((v, i) => tr.appendChild(el("td", { style: { textAlign: "right", padding: "4px 8px", color: v < 0 ? C.red : (i === r.vals.length - 1 ? C.text : "#cbd5e1"), fontWeight: i === r.vals.length - 1 ? "700" : "400", fontVariantNumeric: "tabular-nums", borderBottom: `1px solid ${C.border}22` } }, f2(v))));
        t.appendChild(tr);
      });
      const wrap = el("div", { style: { display: "grid", gridTemplateColumns: "1.15fr 1fr", gap: "14px" } });
      const tw = el("div", { style: { overflowX: "auto" } }); tw.appendChild(t);
      const ch = el("div", { style: { height: "330px" } });
      wrap.appendChild(tw); wrap.appendChild(ch);
      mbox.appendChild(card("Singapore refining margins & cracks (monthly avg)", wrap));
      loadPlotly(() => {
        const mo = cols.slice(1);
        const cr = M.filter(r => r.group === "Cracks vs Dubai");
        const pal = [C.red, "#a3e635", C.accent, C.cyan, C.gold, "#f97316"];
        const tr = cr.map((r, i) => ({ x: mo, y: r.vals.slice(1), name: r.name, type: "scatter", mode: "lines+markers", line: { color: pal[i % pal.length], width: 2 } }));
        const avg = M.find(r => r.group === "Refining margin");
        if (avg) tr.push({ x: mo, y: avg.vals.slice(1), name: "Avg refining margin", type: "bar", marker: { color: "rgba(139,92,246,0.35)" } });
        Plotly.newPlot(ch, tr, L({ title: { text: "Cracks vs Dubai & avg margin, $/bbl", font: { size: 12, color: C.text } }, margin: { t: 34, b: 60, l: 45, r: 15 }, legend: Object.assign({}, plotLayout.legend, { y: -0.2 }) }), cfg);
      });
    })();

    function tbl(rows, cols, opts) {
      const o = opts || {};
      const t = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px" } });
      const h = el("tr", {});
      h.appendChild(el("th", { style: { textAlign: "left", padding: "5px 8px", color: C.muted, borderBottom: `1px solid ${C.border}`, position: "sticky", left: "0", background: C.card } }, o.first || ""));
      cols.forEach((c, i) => h.appendChild(el("th", { style: { textAlign: "right", padding: "5px 7px", color: c.startsWith("y/y") ? C.gold : C.muted, borderBottom: `1px solid ${C.border}`, borderLeft: i === o.yyFrom ? `1px solid ${C.border}` : "none", whiteSpace: "nowrap" } }, c)));
      t.appendChild(h);
      rows.forEach(r => {
        r.lines.forEach((ln, li) => {
          const tr = el("tr", { style: { background: li === 0 && AGG.concat(["Total Reported"]).includes(r.name) ? "rgba(56,189,248,0.06)" : "transparent" } });
          const sub = /power-gen|bunkers|feedstocks/.test(ln.label);
          tr.appendChild(el("td", { style: { padding: "4px 8px", paddingLeft: li === 0 ? "8px" : sub ? "30px" : "20px", color: li === 0 ? C.text : C.muted, fontWeight: li === 0 ? "700" : "400", fontStyle: sub ? "italic" : "normal", borderBottom: `1px solid ${C.border}22`, whiteSpace: "nowrap", position: "sticky", left: "0", background: C.card } }, li === 0 ? r.name + (r.fixed ? " ⚑" : "") : ln.label));
          ln.vals.forEach((v, i) => {
            const yy = i >= o.yyFrom;
            const signed = yy || ln.signed;
            tr.appendChild(el("td", { style: { textAlign: "right", padding: "4px 7px", color: signed ? sgnCol(v) : C.text, fontWeight: li === 0 ? "700" : "400", fontVariantNumeric: "tabular-nums", borderBottom: `1px solid ${C.border}22`, borderLeft: i === o.yyFrom ? `1px solid ${C.border}` : "none" } }, (signed ? (o.dec ? s2 : s0) : (o.dec ? f2 : f0))(v)));
          });
          t.appendChild(tr);
        });
      });
      const w = el("div", { style: { overflowX: "auto", maxHeight: "560px", overflowY: "auto" } }); w.appendChild(t); return w;
    }

    function draw() {
      PRODS.forEach(([k]) => { const on = k === st.prod; Object.assign(pbtn[k].style, { background: on ? C.accent : "transparent", color: on ? "#04111d" : C.text, borderColor: on ? C.accent : C.border }); });
      area.innerHTML = "";
      const P = pd[st.prod], nm = PNAME[st.prod];
      const tot = get(P.balance, "Total Asia"), cn = get(P.balance, "China"), xc = get(P.balance, "Asia ex-China");
      const ttot = get(P.trade, "Total Asia"), stk = get(P.stocks, "Total Reported");
      const ctry = P.balance.filter(c => !AGG.includes(c.name));
      const tctry = P.trade.filter(c => !AGG.includes(c.name));
      const sctry = P.stocks.filter(c => c.name !== "Total Reported");

      area.appendChild(card(`${nm} — key numbers`, statRow([
        ["Asia balance Oct", s0(tot.net[3]) + " kb/d", sgnCol(tot.net[3])],
        ["Nov / Dec", `${s0(tot.net[4])} / ${s0(tot.net[5])}`, sgnCol(tot.net[5])],
        ["2026 avg vs 2025", `${s0(tot.net[1])} vs ${s0(tot.net[0])}`, sgnCol(tot.net[1] - tot.net[0])],
        ["Demand 2026 y/y", `${s0(tot.rows.Demand[10])} (China ${s0(cn.rows.Demand[10])})`, sgnCol(tot.rows.Demand[10])],
        ["Asia exports Oct", `${f0(ttot.rows.Exports[3])} (${s0(ttot.rows.Exports[7])} y/y)`, sgnCol(ttot.rows.Exports[7])],
        ["Stocks Oct → Dec", stk ? `${f2(stk.stocks[2])} → ${f2(stk.stocks[4])} mb (${s2(stk.stocks[9])} y/y)` : "–", stk ? sgnCol(stk.stocks[4] - stk.stocks[2]) : C.text],
      ])));

      const grid = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" } });
      const mk = (title, h) => { const d = el("div", { style: { height: (h || 340) + "px" } }); grid.appendChild(card(title, d, { marginBottom: "0" })); return d; };
      const c1 = mk("Net balance by country, Sep–Dec (kb/d, + = long)");
      const c2 = mk("Demand & supply — Total Asia / China / Asia ex-China (kb/d)");
      const c3 = mk("Net exports by country, Sep–Dec (kb/d)");
      const c4 = mk("Reported stocks by country (mb) — stacked = total, dashed = year ago");
      const c5 = mk("2026 y/y change: demand vs supply by country (kb/d)");
      const c6 = mk(st.prod === "fueloil" ? "Fuel oil demand split — bunkers / feedstocks / power-gen (kb/d)" : "Monthly y/y change in Asia balance & exports (kb/d)");
      area.appendChild(grid);
      area.appendChild(el("div", { style: { height: "14px" } }));

      const bl = (c) => [{ label: "Balance", vals: c.net, signed: true }].concat(Object.entries(c.rows).map(([k, v]) => ({ label: k, vals: v })));
      area.appendChild(card(`${nm} supply / demand balance by country (kb/d)`, tbl(P.balance.map(c => ({ name: c.name, fixed: c.sign_fixed, lines: bl(c) })), data.balance_cols, { first: "kb/d", yyFrom: 6 })));
      area.appendChild(card(`${nm} trade by country (kb/d)`, tbl(P.trade.map(c => ({ name: c.name, lines: [{ label: "Net exports", vals: c.net, signed: true }].concat(Object.entries(c.rows).map(([k, v]) => ({ label: k, vals: v }))) })), data.balance_cols, { first: "kb/d", yyFrom: 6 })));
      area.appendChild(card(`${nm} stocks by country (mb)`, tbl(P.stocks.map(c => ({ name: c.name, lines: [{ label: "Stocks", vals: c.stocks }, { label: "m/m chg.", vals: (c.mm || []).concat([null, null, null, null, null]), signed: true }] })), data.stock_cols, { first: "mb", yyFrom: 5, dec: true })));
      const fx = (data.fixes || []).filter(f => f.startsWith(st.prod + ":"));
      area.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, margin: "-4px 0 14px", lineHeight: "1.5" } },
        "Sep–Dec 2026 months beyond the latest reported data are forecasts. Total Asia = China + Asia ex-China; country rows don't sum to Asia ex-China (smaller markets not shown separately). " +
        (fx.length ? `⚑ ${fx.length} fuel-oil country balances were printed with an inverted sign in the pack (supply − demand gave the opposite sign); they're shown here as supply − demand: ${fx.map(f => f.split(": ")[1].split(" balance")[0]).join(", ")}.` : "")));

      loadPlotly(() => {
        const names = ctry.map(c => c.name);
        Plotly.newPlot(c1, MON.map((m, i) => ({ x: names, y: ctry.map(c => c.net[2 + i]), name: m, type: "bar", marker: { color: MCOL[m] } })),
          L({ barmode: "group", margin: { t: 10, b: 80, l: 50, r: 10 }, xaxis: { gridcolor: "#1e293b", tickangle: -40, tickfont: { size: 10 } } }), cfg);
        const xs = ["2025 avg", "2026 avg"].concat(MON);
        const pick = v => [v[0], v[1], v[2], v[3], v[4], v[5]];
        const sd = [];
        [[tot, C.text], [cn, C.red], [xc, C.accent]].forEach(([c, col]) => {
          sd.push({ x: xs, y: pick(c.rows.Demand), name: `${c.name} demand`, type: "scatter", mode: "lines+markers", line: { color: col, width: 2 } });
          sd.push({ x: xs, y: pick(c.rows.Supply), name: `${c.name} supply`, type: "scatter", mode: "lines+markers", line: { color: col, width: 2, dash: "dot" } });
        });
        Plotly.newPlot(c2, sd, L({ margin: { t: 10, b: 80, l: 55, r: 10 }, legend: Object.assign({}, plotLayout.legend, { y: -0.18, font: { size: 10, color: C.text } }) }), cfg);
        const tn = tctry.map(c => c.name);
        Plotly.newPlot(c3, MON.map((m, i) => ({ x: tn, y: tctry.map(c => c.net[2 + i]), name: m, type: "bar", marker: { color: MCOL[m] } })),
          L({ barmode: "group", margin: { t: 10, b: 80, l: 50, r: 10 }, xaxis: { gridcolor: "#1e293b", tickangle: -40, tickfont: { size: 10 } } }), cfg);
        const sm = data.stock_cols.slice(0, 5);
        const pal = [C.accent, C.red, C.gold, C.green, C.purple, C.cyan, "#f97316", "#a3e635", "#e879f9", "#94a3b8"];
        const stT = sctry.map((c, i) => ({ x: sm, y: c.stocks.slice(0, 5), name: c.name, type: "bar", marker: { color: pal[i % pal.length] } }));
        if (stk) {
          stT.push({ x: sm, y: stk.stocks.slice(0, 5), name: "Total reported", type: "scatter", mode: "lines+markers+text", line: { color: "#fff", width: 3 }, text: stk.stocks.slice(0, 5).map(v => v.toFixed(1)), textposition: "top center", textfont: { color: "#fff", size: 10 } });
          stT.push({ x: sm, y: stk.stocks.slice(0, 5).map((v, i) => +(v - stk.stocks[5 + i]).toFixed(2)), name: "Total year ago", type: "scatter", mode: "lines", line: { color: "#94a3b8", width: 2, dash: "dash" } });
        }
        Plotly.newPlot(c4, stT, L({ barmode: "stack", margin: { t: 10, b: 70, l: 45, r: 15 }, legend: Object.assign({}, plotLayout.legend, { y: -0.16, font: { size: 10, color: C.text } }) }), cfg);
        const yc = ctry.filter(c => c.rows.Demand && c.rows.Supply);
        Plotly.newPlot(c5, [
          { x: yc.map(c => c.name), y: yc.map(c => c.rows.Demand[10]), name: "Demand y/y", type: "bar", marker: { color: C.red } },
          { x: yc.map(c => c.name), y: yc.map(c => c.rows.Supply[10]), name: "Supply y/y", type: "bar", marker: { color: C.green } },
          { x: yc.map(c => c.name), y: yc.map(c => c.net[10]), name: "Balance y/y", type: "scatter", mode: "markers", marker: { color: C.gold, size: 9, symbol: "diamond" } },
        ], L({ barmode: "group", margin: { t: 10, b: 80, l: 45, r: 10 }, xaxis: { gridcolor: "#1e293b", tickangle: -40, tickfont: { size: 10 } } }), cfg);
        if (st.prod === "fueloil") {
          const rows = [tot, cn, xc].concat(ctry.filter(c => c.rows.bunkers));
          const nm6 = rows.map(c => c.name);
          const comp = ["bunkers", "feedstocks", "power-gen"];
          const cc = { bunkers: C.accent, feedstocks: C.gold, "power-gen": C.purple };
          Plotly.newPlot(c6, comp.map(k => ({ x: nm6, y: rows.map(c => c.rows[k] ? c.rows[k][3] : null), name: k + " (Oct)", type: "bar", marker: { color: cc[k] } }))
            .concat([{ x: nm6, y: rows.map(c => c.rows.Supply ? c.rows.Supply[3] : null), name: "Supply (Oct)", type: "scatter", mode: "markers", marker: { color: C.green, size: 9 } }]),
            L({ barmode: "group", margin: { t: 10, b: 80, l: 45, r: 10 }, xaxis: { gridcolor: "#1e293b", tickangle: -40, tickfont: { size: 10 } } }), cfg);
        } else {
          Plotly.newPlot(c6, [
            { x: MON, y: tot.net.slice(6, 10), name: "Asia balance y/y", type: "bar", marker: { color: C.accent } },
            { x: MON, y: cn.net.slice(6, 10), name: "China balance y/y", type: "bar", marker: { color: C.red } },
            { x: MON, y: ttot.rows.Exports.slice(6, 10), name: "Asia exports y/y", type: "scatter", mode: "lines+markers", line: { color: C.gold, width: 2 } },
            { x: MON, y: ttot.rows.Imports.slice(6, 10), name: "Asia imports y/y", type: "scatter", mode: "lines+markers", line: { color: C.purple, width: 2, dash: "dot" } },
          ], L({ barmode: "group", margin: { t: 10, b: 60, l: 45, r: 10 } }), cfg);
        }
      });
    }
    draw();
  }

  // ─── LOCAL GASOLINE BALANCES — QUARTERLY (LEM) TAB ───
  async function renderLEM(box) {
    box.innerHTML = '<div style="text-align:center;padding:40px;color:#94a3b8;">Loading quarterly balances...</div>';
    let data;
    try {
      const r = await fetch("/api/lem/quarterly");
      if (!r.ok) throw new Error(r.statusText);
      data = await r.json();
    } catch(e) {
      box.innerHTML = `<div style="color:${C.red};padding:20px;">Error loading quarterly balance data: ${e.message}</div>`;
      return;
    }
    box.innerHTML = "";
    renderLEMQuarterly(box, data);
  }

  function renderLEMQuarterly(box, data) {
    const Q = data.quarters;
    const gas = data.gasoline;
    const notes = data.ai_notes || {};
    const fcIdx = data.forecast_from ? Q.indexOf(data.forecast_from) : Q.findIndex(q => q.endsWith("'26"));
    const isForecast = qi => fcIdx >= 0 && qi >= fcIdx;

    function lemSection(title, subtitle) {
      const s = el("div", { style: { marginBottom: "25px" } });
      s.appendChild(el("h3", { style: { color: C.amber, margin: "0 0 4px 0", fontSize: "16px", borderBottom: `1px solid ${C.border}`, paddingBottom: "6px" } }, title));
      if (subtitle) s.appendChild(el("p", { style: { color: C.muted, fontSize: "12px", margin: "0 0 10px 0" } }, subtitle));
      return s;
    }

    function qTable(rows, opts) {
      // rows: [{name, series:{Balance:[..8], Demand:[..], Supply:[..]}}]
      const o = opts || {};
      const t = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px" } });
      const thead = el("tr", {});
      thead.appendChild(el("th", { style: { textAlign: "left", padding: "5px 8px", color: C.muted, borderBottom: `1px solid ${C.border}` } }, o.firstCol || ""));
      Q.forEach((q, qi) => thead.appendChild(el("th", { style: { textAlign: "right", padding: "5px 8px", color: isForecast(qi) ? C.gold : C.muted, borderBottom: `1px solid ${C.border}` } }, isForecast(qi) ? q + "f" : q)));
      t.appendChild(thead);
      rows.forEach(row => {
        Object.keys(row.series).forEach((metric, mi) => {
          const vals = row.series[metric];
          if (!vals) return;
          const tr = el("tr", {});
          const isBal = metric === "Balance";
          const isRev = metric.startsWith("Δ");
          tr.appendChild(el("td", { style: { padding: "4px 8px", color: mi === 0 ? C.text : C.muted, fontWeight: mi === 0 ? "700" : "400", fontStyle: isRev ? "italic" : "normal", paddingLeft: mi === 0 ? "8px" : "20px", borderBottom: `1px solid ${C.border}22` } }, mi === 0 ? row.name : metric));
          vals.forEach(v => {
            const signed = isBal || isRev;
            const col = !signed ? C.text : v == null ? C.muted : v < 0 ? C.red : C.green;
            tr.appendChild(el("td", { style: { textAlign: "right", padding: "4px 8px", color: col, fontVariantNumeric: "tabular-nums", fontSize: isRev ? "10px" : "11px", opacity: isRev ? 0.8 : 1, borderBottom: `1px solid ${C.border}22` } }, signed ? eaSign(v, o.dec) : eaFmt(v, o.dec)));
          });
          t.appendChild(tr);
        });
      });
      const wrap = el("div", { style: { overflowX: "auto" } });
      wrap.appendChild(t);
      return wrap;
    }

    // ── Header ──
    const hdr = el("div", { style: { marginBottom: "20px" } });
    hdr.appendChild(el("h2", { style: { color: C.amber, margin: "0 0 6px 0", fontSize: "20px" } }, `⛽ Local Gasoline Balances — Quarterly (${Q[0]} → ${Q[Q.length - 1]})`));
    hdr.appendChild(el("p", { style: { color: C.muted, fontSize: "12px", margin: 0 } }, `${data.pack || "Quarterly light-ends balances"} · demand / supply / balance in kb/d · as of ${data.as_of}` + (fcIdx >= 0 ? ` · ${Q[fcIdx]} onward = forecast (f)` : "") + (data.previous_pack ? ` · Δ rows = revision vs ${data.previous_pack}` : "")));
    box.appendChild(hdr);

    // ── AI Analyst Notes ──
    if (notes.points) {
      const sec = lemSection("🤖 AI Analyst Notes — " + (notes.headline || ""), notes.generated);
      const grid = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" } });
      notes.points.forEach((pt, i) => {
        const c = el("div", { style: { background: C.card, border: `1px solid ${C.border}`, borderLeft: `3px solid ${C.gold}`, borderRadius: "6px", padding: "10px 12px", fontSize: "12px", color: C.text, lineHeight: "1.5" } });
        c.appendChild(el("span", { style: { color: C.gold, fontWeight: "700", marginRight: "6px" } }, `${i + 1}.`));
        c.appendChild(document.createTextNode(pt));
        grid.appendChild(c);
      });
      sec.appendChild(grid);
      if (notes.conclusion) {
        sec.appendChild(el("div", { style: { marginTop: "10px", background: "#132018", border: `1px solid ${C.green}55`, borderRadius: "6px", padding: "12px 14px", fontSize: "12.5px", color: C.text, lineHeight: "1.55" } }, notes.conclusion));
      }
      box.appendChild(sec);
    }

    // ── Regional quarterly balances ──
    const regSec = lemSection("🌍 Regional Gasoline Balances by Quarter (kb/d)", "Balance = supply − demand · negative = deficit (needs imports) · positive = surplus (exports)");
    const regChart = el("div", { style: { height: "360px", marginBottom: "12px" } });
    regSec.appendChild(card("Quarterly balance by region", regChart));
    const regionNames = Object.keys(gas.regions).filter(r => r !== "Global");
    const regRows = regionNames.concat(gas.regions.Global ? ["Global"] : []).map(r => ({
      name: r === "Global" ? "GLOBAL" : r,
      series: { Balance: gas.regions[r].balance, Demand: gas.regions[r].demand, Supply: gas.regions[r].supply, "Δ balance vs prev. pack": gas.regions[r].rev_balance },
    }));
    regSec.appendChild(card("Regional quarterly table (kb/d)", qTable(regRows, { firstCol: "Region / metric" })));
    box.appendChild(regSec);

    // ── Country explorer ──
    const ctrySec = lemSection("🗺️ Country Balances by Quarter (kb/d)", "Pick a region to see its country-level quarterly gasoline balances");
    const chipRow = el("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "10px" } });
    const ctryBody = el("div", {});
    ctrySec.appendChild(chipRow);
    ctrySec.appendChild(ctryBody);
    const ctryRegions = Object.keys(gas.countries);
    let activeReg = ctryRegions[0];
    function drawCountries() {
      ctryBody.innerHTML = "";
      const cs = gas.countries[activeReg];
      const rows = Object.keys(cs).map(cn => ({ name: cn === "Total" ? `TOTAL ${activeReg.toUpperCase()}` : cn, series: { Balance: cs[cn].balance, Demand: cs[cn].demand, Supply: cs[cn].supply } }));
      ctryBody.appendChild(card(`${activeReg} — country quarterly balances (kb/d)`, qTable(rows, { firstCol: "Country / metric" })));
    }
    ctryRegions.forEach(rn => {
      const chip = el("button", { style: { background: rn === activeReg ? C.gold : C.card, color: rn === activeReg ? "#000" : C.text, border: `1px solid ${C.border}`, borderRadius: "14px", padding: "5px 14px", fontSize: "12px", cursor: "pointer" } }, rn);
      chip.onclick = () => {
        activeReg = rn;
        Array.from(chipRow.children).forEach((c, i) => { c.style.background = ctryRegions[i] === rn ? C.gold : C.card; c.style.color = ctryRegions[i] === rn ? "#000" : C.text; });
        drawCountries();
      };
      chipRow.appendChild(chip);
    });
    drawCountries();
    box.appendChild(ctrySec);

    // ── US & PADD detail ──
    const usSec = lemSection("🇺🇸 United States & PADD Quarterly Balances (kb/d)", "US total incl. refinery gasoline + ethanol split · Canada & Mexico below");
    const usRows = Object.keys(gas.us).map(k => {
      const e = gas.us[k];
      const series = { Balance: e.balance, Demand: e.demand, Supply: e.supply };
      if (e.refinery_gasoline) series["· refinery gasoline"] = e.refinery_gasoline;
      if (e.ethanol) series["· ethanol"] = e.ethanol;
      return { name: k, series };
    });
    Object.keys(gas.north_america).forEach(k => {
      if (k === "Total") return;
      const e = gas.north_america[k];
      usRows.push({ name: k, series: { Balance: e.balance, Demand: e.demand, Supply: e.supply } });
    });
    usSec.appendChild(card("US / PADD / Canada / Mexico (kb/d)", qTable(usRows, { firstCol: "Area / metric" })));
    box.appendChild(usSec);

    // ── Naphtha ──
    const napSec = lemSection("🧪 Naphtha Quarterly Balances (kt)", "Country-level naphtha balances in thousand tonnes · demand includes petrochemical use and naphtha blended into gasoline · US supply split into refinery and gas-plant (NGL) naphtha");
    const napRow = (cn, e) => {
      const series = { Balance: e.balance, Demand: e.demand };
      if (e.supply) series.Supply = e.supply;
      if (e.ref_supply) series["· refinery supply"] = e.ref_supply;
      if (e.gp_supply) series["· gas-plant supply"] = e.gp_supply;
      return { name: cn.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2"), series };
    };
    Object.keys(data.naphtha.countries).forEach(reg => {
      const cs = data.naphtha.countries[reg];
      napSec.appendChild(card(`${reg} — naphtha quarterly balances (kt)`, qTable(Object.keys(cs).map(cn => napRow(cn, cs[cn])), { firstCol: "Country / metric" })));
    });
    if (data.naphtha.us) {
      const usNap = Object.keys(data.naphtha.us).map(k => napRow(k, data.naphtha.us[k]));
      Object.keys(data.naphtha.north_america || {}).forEach(k => { if (k !== "Total") usNap.push(napRow(k, data.naphtha.north_america[k])); });
      napSec.appendChild(card("US / PADD / Canada / Mexico — naphtha quarterly balances (kt)", qTable(usNap, { firstCol: "Area / metric" })));
    }
    box.appendChild(napSec);

    // ── Refinery runs + maintenance ──
    const mm = data.maintenance_kbd && data.maintenance_kbd.months || [];
    const refSec = lemSection("🏭 Refinery Runs, Margins & Maintenance", `Quarterly crude runs (mb/d) by region · refining margins ($/bbl) · monthly offline capacity (kb/d)${mm.length ? ` ${mm[0]}–${mm[mm.length - 1]}` : ""}`);
    const runsChart = el("div", { style: { height: "360px" } });
    const maintChart = el("div", { style: { height: "320px" } });
    refSec.appendChild(card("Refinery runs by region (mb/d)", runsChart));
    refSec.appendChild(card("Quarterly runs table (mb/d)", qTable(Object.keys(data.refinery_runs_mbd).map(k => ({ name: k, series: { Runs: data.refinery_runs_mbd[k] } })), { firstCol: "Region", dec: 1 })));
    if (data.margins_usd_bbl) {
      const mRows = Object.keys(data.margins_usd_bbl).map(k => ({
        name: `${k} — ${Object.keys(data.margins_usd_bbl[k])[0].toLowerCase()}`,
        series: data.margins_usd_bbl[k],
      }));
      refSec.appendChild(card("Refining margins by hub ($/bbl) — diesel- vs gasoline-oriented configurations", qTable(mRows, { firstCol: "Hub / configuration", dec: 2 })));
    }
    refSec.appendChild(card("Maintenance — offline capacity by region (kb/d)", maintChart));
    box.appendChild(refSec);

    loadPlotly(() => {
      const balTraces = regionNames.map(r => ({ x: Q, y: gas.regions[r].balance, name: r, type: "bar" }));
      Plotly.newPlot(regChart, balTraces, { ...plotLayout,
        barmode: "group", xaxis: { ...plotLayout.xaxis, type: "category" },
        yaxis: { ...plotLayout.yaxis, title: "kb/d", zeroline: true, zerolinecolor: "#64748b" },
      }, { responsive: true });

      const runKeys = ["North America", "Europe", "Asia", "Middle East", "FSU", "Latin America", "Africa", "Global Runs"].filter(k => data.refinery_runs_mbd[k]);
      Plotly.newPlot(runsChart, runKeys.map(k => ({
        x: Q, y: data.refinery_runs_mbd[k], name: k, mode: "lines+markers",
        line: { width: k === "Global Runs" ? 3 : 1.6 }, yaxis: k === "Global Runs" ? "y2" : "y",
      })), { ...plotLayout,
        xaxis: { ...plotLayout.xaxis, type: "category" }, yaxis: { ...plotLayout.yaxis, title: "regional mb/d" },
        yaxis2: { title: "global mb/d", overlaying: "y", side: "right", gridcolor: "#1e293b" },
      }, { responsive: true });

      const m = data.maintenance_kbd;
      Plotly.newPlot(maintChart, Object.keys(m.regions).filter(k => k !== "Total").map(k => ({
        x: m.months, y: m.regions[k], name: k, type: "bar",
      })), { ...plotLayout,
        barmode: "stack", xaxis: { ...plotLayout.xaxis, type: "category" }, yaxis: { ...plotLayout.yaxis, title: "kb/d offline" },
      }, { responsive: true });
    });
  }


  // ==========================================================================
  // Kpler Refinery Trade Flows tab
  // ==========================================================================
  // ========== LOCAL BALANCES (global gasoline) ==========

  function eaFmt(n, dec) { return n == null ? "–" : Number(n).toLocaleString(undefined, { maximumFractionDigits: dec == null ? 0 : dec, minimumFractionDigits: dec == null ? 0 : dec }); }
  function eaSign(n, dec) { if (n == null) return "–"; const s = eaFmt(n, dec); return s === "-0" ? "0" : (n > 0 ? "+" : "") + s; }

  // ═══════════════════════════════════════════════════════════════════════
  // PLATTS / S&P GLOBAL COMMODITY INSIGHTS
  // ═══════════════════════════════════════════════════════════════════════
  const PLATTS_BENCHMARKS = [
    { sym: "PCAAS00", name: "Dated Brent", uom: "$/bbl" },
    { sym: "POABC00", name: "Gasoil FOB Singapore", uom: "$/bbl" },
    { sym: "PJAAU00", name: "Jet CIF NWE", uom: "$/mt" },
    { sym: "PAAAL00", name: "Naphtha CIF NWE", uom: "$/mt" },
    { sym: "AAQZV00", name: "Gasoline Eurobob FOB AR", uom: "$/mt" },
    { sym: "PUMFD00", name: "Marine Fuel 0.5% FOB Rdam", uom: "$/mt" },
  ];

  async function plattsFetch(path) {
    const r = await fetch(path);
    if (!r.ok) {
      let msg = r.statusText;
      try { const j = await r.json(); msg = j.detail || j.error || msg; } catch (e) {}
      throw new Error(msg);
    }
    return r.json();
  }

  function plattsSection(box, title, subtitle) {
    const s = el("div", { style: { marginBottom: "24px" } });
    s.appendChild(el("h3", { style: { color: C.amber, margin: "0 0 4px 0", fontSize: "16px", borderBottom: `1px solid ${C.border}`, paddingBottom: "6px" } }, title));
    if (subtitle) s.appendChild(el("p", { style: { color: C.muted, fontSize: "12px", margin: "0 0 10px 0" } }, subtitle));
    box.appendChild(s);
    return s;
  }

  async function renderPlatts(box) {
    box.innerHTML = "";

    // ── Header + connection badge ──
    const hdr = el("div", { style: { display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "18px" } });
    const hl = el("div", {});
    hl.appendChild(el("h2", { style: { color: C.amber, margin: "0 0 6px 0", fontSize: "20px" } }, "🅿️ Platts — S&P Global Commodity Insights"));
    hl.appendChild(el("p", { style: { color: C.muted, fontSize: "12px", margin: 0 } }, "Live Platts assessments, forward curves & market commentary · credentials stay server-side"));
    hdr.appendChild(hl);
    const badge = el("span", { style: { fontSize: "10.5px", fontWeight: "700", letterSpacing: "1px", padding: "5px 10px", borderRadius: "999px", border: `1px solid ${C.border}`, color: C.muted, whiteSpace: "nowrap" } }, "○ CHECKING…");
    hdr.appendChild(badge);
    box.appendChild(hdr);

    plattsFetch("/api/platts/status").then(st => {
      if (st.connected) { badge.textContent = "● CONNECTED"; badge.style.color = C.green; badge.style.borderColor = C.green + "88"; }
      else if (st.configured) { badge.textContent = "○ AUTH ERROR"; badge.style.color = C.red; badge.style.borderColor = C.red + "88"; }
      else { badge.textContent = "○ NOT CONFIGURED"; badge.style.color = C.amber; }
    }).catch(() => { badge.textContent = "○ OFFLINE"; badge.style.color = C.red; });

    // ══ Benchmarks ══
    const benSec = plattsSection(box, "📊 Key Platts Benchmarks (latest assessment)", "Click a row to load its price history below");
    const benCard = card("Benchmarks", el("div", { style: { color: C.muted, fontSize: "12px", padding: "8px" } }, "Loading…"));
    benSec.appendChild(benCard);

    // ══ History chart target ══
    const histSec = plattsSection(box, "📈 Assessment History", "Select a benchmark above or search a symbol below");
    const histTitle = el("div", { style: { color: C.text, fontSize: "13px", fontWeight: "700", marginBottom: "8px" } }, "No symbol selected");
    const histChart = el("div", { style: { height: "340px" } });
    histSec.appendChild(card(histTitle, histChart));

    let plotReady = false;
    loadPlotly(() => { plotReady = true; });

    async function showHistory(sym, label, uom) {
      histTitle.textContent = `${label || sym} (${sym})${uom ? " · " + uom : ""}`;
      histChart.innerHTML = `<div style="color:${C.muted};padding:40px;text-align:center;">Loading history…</div>`;
      try {
        const start = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
        const j = await plattsFetch(`/api/platts/history?symbol=${encodeURIComponent(sym)}&start=${start}&bate=c&page_size=5000`);
        const res = (j.results || []).filter(r => r.symbol === sym);
        let pts = [];
        res.forEach(r => (r.data || []).forEach(d => pts.push([d.assessDate, d.value])));
        pts = pts.filter(p => p[1] != null).sort((a, b) => a[0] < b[0] ? -1 : 1);
        if (!pts.length) { histChart.innerHTML = `<div style="color:${C.muted};padding:40px;text-align:center;">No history returned</div>`; return; }
        const draw = () => Plotly.newPlot(histChart, [{
          x: pts.map(p => p[0].slice(0, 10)), y: pts.map(p => p[1]),
          mode: "lines", line: { color: C.amber, width: 1.8 }, name: sym,
          fill: "tozeroy", fillcolor: "rgba(56,189,248,0.06)",
        }], { ...plotLayout, yaxis: { ...plotLayout.yaxis, title: uom || "" } }, { responsive: true });
        if (plotReady) draw(); else loadPlotly(() => { plotReady = true; draw(); });
      } catch (e) {
        histChart.innerHTML = `<div style="color:${C.red};padding:20px;">Error: ${e.message}</div>`;
      }
    }

    // Load benchmark current values
    (async () => {
      try {
        const syms = PLATTS_BENCHMARKS.map(b => b.sym).join(",");
        const j = await plattsFetch(`/api/platts/current?symbols=${syms}&bate=c,h,l`);
        const bySym = {};
        (j.results || []).forEach(r => { bySym[r.symbol] = r.data || []; });
        const t = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12px" } });
        const hr = el("tr", {});
        ["Benchmark", "Symbol", "Close", "High", "Low", "Date"].forEach((h, i) =>
          hr.appendChild(el("th", { style: { textAlign: i === 0 ? "left" : "right", padding: "6px 10px", color: C.muted, borderBottom: `1px solid ${C.border}` } }, h)));
        t.appendChild(hr);
        PLATTS_BENCHMARKS.forEach(b => {
          const data = bySym[b.sym] || [];
          const pick = code => { const d = data.find(x => x.bate === code); return d ? d.value : null; };
          const dt = data.length ? (data[0].assessDate || "").slice(0, 10) : "";
          const tr = el("tr", { style: { cursor: "pointer" }, onClick: () => showHistory(b.sym, b.name, b.uom) });
          tr.addEventListener("mouseenter", () => tr.style.background = "rgba(56,189,248,0.06)");
          tr.addEventListener("mouseleave", () => tr.style.background = "transparent");
          tr.appendChild(el("td", { style: { padding: "6px 10px", color: C.text, fontWeight: "600", borderBottom: `1px solid ${C.border}22` } }, `${b.name} · ${b.uom}`));
          tr.appendChild(el("td", { style: { textAlign: "right", padding: "6px 10px", color: C.blue, fontVariantNumeric: "tabular-nums", borderBottom: `1px solid ${C.border}22` } }, b.sym));
          [pick("c"), pick("h"), pick("l")].forEach(v =>
            tr.appendChild(el("td", { style: { textAlign: "right", padding: "6px 10px", color: C.text, fontVariantNumeric: "tabular-nums", borderBottom: `1px solid ${C.border}22` } }, v == null ? "–" : eaFmt(v, 2))));
          tr.appendChild(el("td", { style: { textAlign: "right", padding: "6px 10px", color: C.muted, borderBottom: `1px solid ${C.border}22` } }, dt));
          t.appendChild(tr);
        });
        benCard.replaceChild(t, benCard.lastChild);
        // Auto-load first benchmark history
        showHistory(PLATTS_BENCHMARKS[0].sym, PLATTS_BENCHMARKS[0].name, PLATTS_BENCHMARKS[0].uom);
      } catch (e) {
        benCard.replaceChild(el("div", { style: { color: C.red, padding: "10px", fontSize: "12px" } }, "Error loading benchmarks: " + e.message), benCard.lastChild);
      }
    })();

    // ══ Symbol search ══
    const searchSec = plattsSection(box, "🔎 Symbol Search", "Search Platts' assessment universe by keyword (e.g. 'Dubai', 'ULSD', 'RBOB'). Click a result to chart it.");
    const searchRow = el("div", { style: { display: "flex", gap: "8px", marginBottom: "10px" } });
    const searchInput = el("input", { placeholder: "Search assessments…", style: { flex: "1", padding: "8px 12px", background: C.card, border: `1px solid ${C.border}`, borderRadius: "6px", color: C.text, fontSize: "13px" } });
    const searchBtn = el("button", { style: { padding: "8px 18px", background: C.amber, color: "#04121c", border: "none", borderRadius: "6px", fontWeight: "700", cursor: "pointer", fontSize: "13px" } }, "Search");
    searchRow.appendChild(searchInput); searchRow.appendChild(searchBtn);
    searchSec.appendChild(searchRow);
    const searchOut = el("div", {});
    searchSec.appendChild(searchOut);

    async function doSearch() {
      const q = searchInput.value.trim();
      if (!q) return;
      searchOut.innerHTML = `<div style="color:${C.muted};padding:12px;font-size:12px;">Searching…</div>`;
      try {
        const j = await plattsFetch(`/api/platts/search?q=${encodeURIComponent(q)}&page_size=40`);
        const rows = j.results || [];
        if (!rows.length) { searchOut.innerHTML = `<div style="color:${C.muted};padding:12px;font-size:12px;">No matches.</div>`; return; }
        searchOut.innerHTML = "";
        searchOut.appendChild(el("div", { style: { color: C.muted, fontSize: "11px", marginBottom: "6px" } }, `${j.count != null ? j.count.toLocaleString() : rows.length} matches · showing ${rows.length}`));
        const t = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11.5px" } });
        const hr = el("tr", {});
        ["Symbol", "Description", "Commodity", "Freq", "UOM"].forEach((h, i) =>
          hr.appendChild(el("th", { style: { textAlign: "left", padding: "5px 8px", color: C.muted, borderBottom: `1px solid ${C.border}` } }, h)));
        t.appendChild(hr);
        rows.forEach(r => {
          const tr = el("tr", { style: { cursor: "pointer" }, onClick: () => { showHistory(r.symbol, r.description, r.uom); histSec.scrollIntoView({ behavior: "smooth", block: "start" }); } });
          tr.addEventListener("mouseenter", () => tr.style.background = "rgba(56,189,248,0.06)");
          tr.addEventListener("mouseleave", () => tr.style.background = "transparent");
          tr.appendChild(el("td", { style: { padding: "5px 8px", color: C.blue, fontWeight: "700", borderBottom: `1px solid ${C.border}22` } }, r.symbol));
          tr.appendChild(el("td", { style: { padding: "5px 8px", color: C.text, borderBottom: `1px solid ${C.border}22` } }, r.description || ""));
          tr.appendChild(el("td", { style: { padding: "5px 8px", color: C.muted, borderBottom: `1px solid ${C.border}22` } }, r.commodity || ""));
          tr.appendChild(el("td", { style: { padding: "5px 8px", color: C.muted, borderBottom: `1px solid ${C.border}22` } }, r.assessment_frequency || ""));
          tr.appendChild(el("td", { style: { padding: "5px 8px", color: C.muted, borderBottom: `1px solid ${C.border}22` } }, r.uom || ""));
          t.appendChild(tr);
        });
        const wrap = el("div", { style: { overflowX: "auto", maxHeight: "360px", overflowY: "auto" } });
        wrap.appendChild(t);
        searchOut.appendChild(wrap);
      } catch (e) {
        searchOut.innerHTML = `<div style="color:${C.red};padding:12px;font-size:12px;">Error: ${e.message}</div>`;
      }
    }
    searchBtn.addEventListener("click", doSearch);
    searchInput.addEventListener("keydown", e => { if (e.key === "Enter") doSearch(); });

    // ══ Forward curves ══
    const curveSec = plattsSection(box, "📉 Forward Curves", "Search a forward curve (e.g. 'Brent', 'Gasoil') and chart its term structure.");
    const curveRow = el("div", { style: { display: "flex", gap: "8px", marginBottom: "10px" } });
    const curveInput = el("input", { placeholder: "Search forward curves…", value: "Brent", style: { flex: "1", padding: "8px 12px", background: C.card, border: `1px solid ${C.border}`, borderRadius: "6px", color: C.text, fontSize: "13px" } });
    const curveBtn = el("button", { style: { padding: "8px 18px", background: C.amber, color: "#04121c", border: "none", borderRadius: "6px", fontWeight: "700", cursor: "pointer", fontSize: "13px" } }, "Search");
    curveRow.appendChild(curveInput); curveRow.appendChild(curveBtn);
    curveSec.appendChild(curveRow);
    const curveList = el("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "10px" } });
    curveSec.appendChild(curveList);
    const curveChart = el("div", { style: { height: "320px" } });
    curveSec.appendChild(card("Term structure", curveChart));

    async function drawCurve(code, name) {
      curveChart.innerHTML = `<div style="color:${C.muted};padding:40px;text-align:center;">Loading ${name}…</div>`;
      try {
        const j = await plattsFetch(`/api/platts/curve?code=${encodeURIComponent(code)}&page_size=80`);
        const res = j.results || {};
        const rowsArr = Array.isArray(res) ? res : (res.symbol_data || []);
        const closeOf = d => {
          if (d.value != null) return d.value;
          const cs = (d.data || []).filter(x => x.bate === "c" && x.value != null).sort((a, b) => a.assessDate < b.assessDate ? 1 : -1);
          return cs.length ? cs[0].value : null;
        };
        const pts = rowsArr
          .map(d => ({ label: d.contract_label || d.contractLabel || d.symbol, pos: d.derivative_position != null ? d.derivative_position : 0, value: closeOf(d) }))
          .filter(p => p.value != null)
          .sort((a, b) => a.pos - b.pos);
        if (!pts.length) { curveChart.innerHTML = `<div style="color:${C.muted};padding:40px;text-align:center;">No curve data</div>`; return; }
        const draw = () => Plotly.newPlot(curveChart, [{
          x: pts.map(p => p.label), y: pts.map(p => p.value),
          mode: "lines+markers", line: { color: C.purple, width: 2 }, marker: { size: 6 }, name: name,
        }], { ...plotLayout, xaxis: { ...plotLayout.xaxis, type: "category" }, yaxis: { ...plotLayout.yaxis, title: "" } }, { responsive: true });
        if (plotReady) draw(); else loadPlotly(() => { plotReady = true; draw(); });
      } catch (e) {
        curveChart.innerHTML = `<div style="color:${C.red};padding:20px;">Error: ${e.message}</div>`;
      }
    }

    async function searchCurves() {
      const q = curveInput.value.trim();
      curveList.innerHTML = `<span style="color:${C.muted};font-size:12px;">Searching…</span>`;
      try {
        const j = await plattsFetch(`/api/platts/curve-search?q=${encodeURIComponent(q)}&page_size=20`);
        const rows = (j.results || []).filter(r => r.curve_code);
        if (!rows.length) { curveList.innerHTML = `<span style="color:${C.muted};font-size:12px;">No curves found.</span>`; return; }
        curveList.innerHTML = "";
        rows.forEach((r, i) => {
          const chip = el("button", { style: { padding: "5px 12px", borderRadius: "999px", fontSize: "11px", fontWeight: "600", cursor: "pointer", background: C.card, border: `1px solid ${C.border}`, color: C.text } }, r.curve_name || r.curve_code);
          chip.addEventListener("click", () => { Array.from(curveList.children).forEach(c => { c.style.background = C.card; c.style.borderColor = C.border; }); chip.style.background = C.purple + "33"; chip.style.borderColor = C.purple; drawCurve(r.curve_code, r.curve_name || r.curve_code); });
          curveList.appendChild(chip);
          if (i === 0) chip.click();
        });
      } catch (e) {
        curveList.innerHTML = `<span style="color:${C.red};font-size:12px;">Error: ${e.message}</span>`;
      }
    }
    curveBtn.addEventListener("click", searchCurves);
    curveInput.addEventListener("keydown", e => { if (e.key === "Enter") searchCurves(); });
    searchCurves();

    // ══ News ══
    const newsSec = plattsSection(box, "📰 Platts Market Commentary & News", "Latest headlines from Platts news & insights");
    const newsRow = el("div", { style: { display: "flex", gap: "8px", marginBottom: "10px" } });
    const newsInput = el("input", { placeholder: "Filter news (e.g. 'gasoline', 'OPEC')…", style: { flex: "1", padding: "8px 12px", background: C.card, border: `1px solid ${C.border}`, borderRadius: "6px", color: C.text, fontSize: "13px" } });
    const newsBtn = el("button", { style: { padding: "8px 18px", background: C.amber, color: "#04121c", border: "none", borderRadius: "6px", fontWeight: "700", cursor: "pointer", fontSize: "13px" } }, "Search");
    newsRow.appendChild(newsInput); newsRow.appendChild(newsBtn);
    newsSec.appendChild(newsRow);
    const newsOut = el("div", {});
    newsSec.appendChild(newsOut);

    async function loadNews() {
      const q = newsInput.value.trim();
      newsOut.innerHTML = `<div style="color:${C.muted};padding:12px;font-size:12px;">Loading…</div>`;
      try {
        const j = await plattsFetch(`/api/platts/news?page_size=25${q ? "&q=" + encodeURIComponent(q) : ""}`);
        const rows = j.results || [];
        if (!rows.length) { newsOut.innerHTML = `<div style="color:${C.muted};padding:12px;font-size:12px;">No headlines.</div>`; return; }
        newsOut.innerHTML = "";
        rows.forEach(r => {
          const item = el("div", { style: { padding: "8px 12px", borderBottom: `1px solid ${C.border}22`, display: "flex", justifyContent: "space-between", gap: "12px" } });
          const link = el("a", { href: r.documentUrl || "#", target: "_blank", style: { color: C.text, fontSize: "12.5px", textDecoration: "none", flex: "1", lineHeight: "1.4" } }, r.headline || "(untitled)");
          link.addEventListener("mouseenter", () => link.style.color = C.amber);
          link.addEventListener("mouseleave", () => link.style.color = C.text);
          item.appendChild(link);
          item.appendChild(el("span", { style: { color: C.muted, fontSize: "10.5px", whiteSpace: "nowrap" } }, (r.updatedDate || "").slice(0, 16).replace("T", " ")));
          newsOut.appendChild(item);
        });
      } catch (e) {
        newsOut.innerHTML = `<div style="color:${C.red};padding:12px;font-size:12px;">Error: ${e.message}</div>`;
      }
    }
    newsBtn.addEventListener("click", loadNews);
    newsInput.addEventListener("keydown", e => { if (e.key === "Enter") loadNews(); });
    loadNews();
  }

  function eaChipBar(options, active, onPick) {
    const bar = el("div", { style: { display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "12px" } });
    options.forEach(o => {
      const isOn = o.value === active;
      bar.appendChild(el("button", {
        style: {
          padding: "5px 12px", borderRadius: "999px", fontSize: "11px", fontWeight: "700", cursor: "pointer",
          border: `1px solid ${isOn ? C.amber : C.border}`, color: isOn ? "#000" : C.muted,
          background: isOn ? C.amber : "#0b1220",
        },
        onClick: () => onPick(o.value),
      }, o.label));
    });
    return bar;
  }

  // Weekly US/PADD gasoline balance table + trend predictions (shared by the
  // Local Balances tab and the Gasoline Stocks tab).
  function usWeeklyForecastBlock(container) {
    let area = "US";
    const wrap = el("div", {});
    container.appendChild(wrap);

    async function load() {
      wrap.innerHTML = '<div style="color:#94a3b8;padding:20px;">Loading weekly balance forecast…</div>';
      let d;
      try { const r = await fetch(`/api/localbal/usweekly?area=${encodeURIComponent(area)}`); if (!r.ok) throw new Error((await r.json()).detail || r.statusText); d = await r.json(); }
      catch (e) { wrap.innerHTML = `<div style="color:${C.red};padding:12px;">Weekly forecast unavailable: ${e.message}</div>`; return; }
      wrap.innerHTML = "";

      const asOf = d.as_of, a = d.data, dates = a.dates;
      const lastActualIdx = (() => { let k = -1; for (let i = 0; i < dates.length; i++) if (dates[i] <= asOf) k = i; return k; })();
      const startIdx = Math.max(0, lastActualIdx - 7);

      wrap.appendChild(eaChipBar((d.areas || []).map(x => ({ value: x, label: x })), area, v => { area = v; load(); }));

      const isUS = area === "US";
      const cols = isUS
        ? [["production", "Production kb/d"], ["imports", "Imports kb/d"], ["exports", "Exports kb/d"], ["net_imports", "Net imports kb/d"], ["product_supplied", "Product supplied kb/d"], ["stock_change", "Stock chg kb/d"], ["stocks", "Stocks mb"]]
        : [["production", "Production kb/d"], ["demand", "Demand kb/d"], ["net_imports", "Net imports kb/d"], ["stock_change", "Stock chg kb/d"], ["stocks", "Stocks mb"]];

      const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11.5px" } });
      const thr = el("tr", {});
      thr.appendChild(el("th", { style: { textAlign: "left", padding: "6px 8px", color: C.amber, borderBottom: `1px solid ${C.border}` } }, "Week ending"));
      cols.forEach(c => thr.appendChild(el("th", { style: { textAlign: "right", padding: "6px 8px", color: C.amber, borderBottom: `1px solid ${C.border}` } }, c[1])));
      thr.appendChild(el("th", { style: { textAlign: "center", padding: "6px 8px", color: C.amber, borderBottom: `1px solid ${C.border}` } }, ""));
      tbl.appendChild(thr);

      for (let i = startIdx; i < dates.length; i++) {
        const isFcst = dates[i] > asOf;
        const tr = el("tr", { style: { background: isFcst ? "rgba(245,185,15,0.06)" : "transparent" } });
        tr.appendChild(el("td", { style: { padding: "5px 8px", color: C.text, borderBottom: "1px solid #131c30", fontWeight: i === lastActualIdx ? "800" : "400" } }, dates[i]));
        cols.forEach(c => {
          let v = (a[c[0]] || [])[i];
          if (c[0] === "stocks" && v != null) v = v / 1000;
          const color = c[0] === "stock_change" ? (v > 0 ? C.green : v < 0 ? C.red : C.muted) : C.text;
          tr.appendChild(el("td", { style: { padding: "5px 8px", textAlign: "right", color, borderBottom: "1px solid #131c30" } },
            c[0] === "stocks" ? eaFmt(v, 1) : (c[0] === "stock_change" ? eaSign(v, 0) : eaFmt(v, 0))));
        });
        tr.appendChild(el("td", { style: { padding: "5px 8px", textAlign: "center", borderBottom: "1px solid #131c30" } },
          isFcst ? "FCST" : (i === lastActualIdx ? "LATEST" : "")));
        const tag = tr.lastChild; tag.style.fontSize = "9px"; tag.style.fontWeight = "800";
        tag.style.color = isFcst ? C.gold : (i === lastActualIdx ? C.cyan : C.muted);
        tbl.appendChild(tr);
      }
      wrap.appendChild(card(`${area} — Weekly gasoline balance & forecast (as of ${asOf})`, el("div", { style: { overflowX: "auto" } }, tbl)));

      // Stocks chart: history solid, forecast dashed
      const chartDiv = el("div", { style: { width: "100%", height: "380px" } });
      wrap.appendChild(card(`${area} — Gasoline stocks: history vs forecast`, chartDiv));

      // Trend read / predictions
      const st = a.stocks || [], sc = a.stock_change || [];
      const li = lastActualIdx;
      const avg = (arr, i0, i1) => { const xs = arr.slice(Math.max(0, i0), i1).filter(v => v != null); return xs.length ? xs.reduce((p, q) => p + q, 0) / xs.length : null; };
      const prod4 = avg(a.production || [], li - 3, li + 1), prod4p = avg(a.production || [], li - 7, li - 3);
      const demKey = isUS ? "product_supplied" : "demand";
      const dem4 = avg(a[demKey] || [], li - 3, li + 1), dem4p = avg(a[demKey] || [], li - 7, li - 3);
      const fcstChg = sc.slice(li + 1).filter(v => v != null);
      const cumFcst = fcstChg.length ? fcstChg.reduce((p, q) => p + q, 0) * 7 / 1000 : null;
      const endStock = st[st.length - 1], nowStock = st[li];
      const yrAgo = li >= 52 ? st[li - 52] : null;
      const lines = [];
      if (nowStock != null) lines.push(`Current ${area} gasoline stocks: ${eaFmt(nowStock / 1000, 1)} mb (week ending ${dates[li]})${yrAgo != null ? `, ${eaSign((nowStock - yrAgo) / 1000, 1)} mb vs a year ago` : ""}.`);
      if (prod4 != null && prod4p != null) lines.push(`Production trend: 4-week avg ${eaFmt(prod4, 0)} kb/d, ${eaSign(prod4 - prod4p, 0)} kb/d vs the prior 4 weeks — ${prod4 > prod4p ? "runs/blending ramping up" : "output easing"}.`);
      if (dem4 != null && dem4p != null) lines.push(`Demand trend: 4-week avg ${eaFmt(dem4, 0)} kb/d, ${eaSign(dem4 - dem4p, 0)} kb/d vs the prior 4 weeks — ${dem4 > dem4p ? "seasonal driving demand still building" : "demand momentum fading"}.`);
      if (cumFcst != null && endStock != null) lines.push(`Forecast (${fcstChg.length} weeks ahead): cumulative ${cumFcst < 0 ? "DRAW" : "BUILD"} of ${eaFmt(Math.abs(cumFcst), 1)} mb, taking stocks to ${eaFmt(endStock / 1000, 1)} mb by ${dates[dates.length - 1]}.`);
      if (cumFcst != null) lines.push(cumFcst < 0
        ? "Read: balances tighten into late summer — draws support prompt gasoline cracks and backwardation; upside risk to RBOB spreads if demand holds."
        : "Read: balances loosen — builds cap prompt gasoline cracks; watch for crack weakness and softer prompt spreads.");
      const txt = el("div", { style: { color: C.text, fontSize: "12.5px", lineHeight: "1.8" } });
      lines.forEach(l => txt.appendChild(el("div", {}, "• " + l)));
      txt.appendChild(el("div", { style: { color: C.muted, fontSize: "10.5px", marginTop: "8px" } }, `Source: weekly product stock forecast (release ${d.release_date}); weeks after ${asOf} are forecast. Trend read is model-derived from the series above.`));
      wrap.appendChild(card("Trend read & predictions", txt));

      loadPlotly(() => {
        const histD = dates.slice(0, li + 1), fcstD = dates.slice(li);
        const histS = st.slice(0, li + 1).map(v => v == null ? null : v / 1000);
        const fcstS = st.slice(li).map(v => v == null ? null : v / 1000);
        Plotly.newPlot(chartDiv, [
          { x: histD, y: histS, name: "Actual/nowcast", line: { color: C.cyan, width: 2 } },
          { x: fcstD, y: fcstS, name: "forecast", line: { color: C.gold, width: 2, dash: "dash" } },
        ], { ...plotLayout, yaxis: { ...plotLayout.yaxis, title: "mb" }, shapes: [{ type: "line", x0: asOf, x1: asOf, y0: 0, y1: 1, yref: "paper", line: { color: C.muted, width: 1, dash: "dot" } }] }, { responsive: true, displayModeBar: false });
      });
    }
    load();
    return wrap;
  }

  async function renderEABal(box) {
    box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading Local Balances…</div>';
    let meta, summary;
    try {
      const [r1, r2] = await Promise.all([fetch("/api/localbal/regions"), fetch("/api/localbal/summary")]);
      if (!r1.ok) throw new Error((await r1.json()).detail || r1.statusText);
      meta = await r1.json(); summary = await r2.json();
    } catch (e) { box.innerHTML = `<div style="color:${C.red};padding:20px;">Error: ${e.message}</div>`; return; }
    box.innerHTML = "";

    const hdr = el("div", { style: { marginBottom: "14px" } });
    hdr.appendChild(el("div", { style: { fontSize: "15px", fontWeight: "700", color: C.amber } }, "🌐 LOCAL BALANCES — Global & US Gasoline"));
    hdr.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginTop: "4px" } }, `As of ${meta.as_of} · release ${meta.release_date} · Monthly regional/country balances + weekly US/PADD stock forecast`));
    box.appendChild(hdr);

    // ── Main things (takeaways) ──
    const world = (summary.regions || []).find(r => r.code === "WORLD");
    const mt = el("div", { style: { color: C.text, fontSize: "12.5px", lineHeight: "1.8" } });
    if (world) {
      mt.appendChild(el("div", {}, `• World: demand ${eaFmt(world.demand / 1000, 1)} mb/d vs supply ${eaFmt(world.supply / 1000, 1)} mb/d in July — balance ${eaSign(world.balance, 0)} kb/d (${world.balance < 0 ? "global DEFICIT, stock-draw regime" : "global SURPLUS, stock-build regime"}); next 3 months avg ${eaSign(world.balance_next3m, 0)} kb/d.`));
      if (world.demand_yoy != null) mt.appendChild(el("div", {}, `• Global demand is ${world.demand_yoy > 0 ? "up" : "down"} ${eaFmt(Math.abs(world.demand_yoy), 0)} kb/d YoY.`));
    }
    if ((summary.tightening_most || []).length) mt.appendChild(el("div", {}, `• Tightening most vs last year: ${summary.tightening_most.join(", ")}.`));
    if ((summary.loosening_most || []).length) mt.appendChild(el("div", {}, `• Loosening most vs last year: ${summary.loosening_most.join(", ")}.`));
    const us = summary.us || {};
    if (us.stocks_mb != null) mt.appendChild(el("div", {}, `• US gasoline stocks ${eaFmt(us.stocks_mb, 1)} mb (${us.stocks_yoy_mb != null ? eaSign(us.stocks_yoy_mb, 1) + " mb YoY" : ""}); forecast avg ${eaSign(us.fcst_stock_change_kbd, 0)} kb/d over the next ${us.fcst_weeks} weeks — ${us.fcst_stock_change_kbd < 0 ? "draws ahead, constructive for RBOB cracks" : "builds ahead, bearish crack pressure"}.`));
    box.appendChild(card("Main things — what's changing (as of " + meta.as_of + ")", mt));

    // Region snapshot table
    const snap = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11.5px" } });
    const hRow = el("tr", {});
    ["Region", "Demand kb/d", "Supply kb/d", "Balance kb/d", "Demand YoY", "Bal next 3m", "Bal vs yr-ago"].forEach((h, i) =>
      hRow.appendChild(el("th", { style: { textAlign: i === 0 ? "left" : "right", padding: "6px 8px", color: C.amber, borderBottom: `1px solid ${C.border}` } }, h)));
    snap.appendChild(hRow);
    (summary.regions || []).forEach(r => {
      const tr = el("tr", { style: r.code === "WORLD" ? { background: "rgba(56,189,248,0.06)" } : {} });
      tr.appendChild(el("td", { style: { padding: "5px 8px", color: C.text, fontWeight: r.code === "WORLD" ? "800" : "400", borderBottom: "1px solid #131c30" } }, r.name));
      [[r.demand, 0, C.text], [r.supply, 0, C.text], [r.balance, 0, r.balance < 0 ? C.red : C.green],
       [r.demand_yoy, 0, r.demand_yoy > 0 ? C.green : C.red], [r.balance_next3m, 0, r.balance_next3m < 0 ? C.red : C.green],
       [r.balance_vs_yr_ago, 0, r.balance_vs_yr_ago < 0 ? C.red : C.green]].forEach(([v, dec, col], i) =>
        tr.appendChild(el("td", { style: { padding: "5px 8px", textAlign: "right", color: v == null ? C.muted : col, borderBottom: "1px solid #131c30" } }, i >= 2 ? eaSign(v, dec) : eaFmt(v, dec))));
      snap.appendChild(tr);
    });
    box.appendChild(card("Regional snapshot — July 2026 (negative balance = deficit / stock draw)", el("div", { style: { overflowX: "auto" } }, snap)));

    // ── Region explorer with filters ──
    let regionCode = "WORLD", countryName = "";
    const explorer = el("div", {});
    box.appendChild(explorer);

    async function loadRegion() {
      explorer.innerHTML = '<div style="color:#94a3b8;padding:20px;">Loading region…</div>';
      let d;
      try {
        const q = `/api/localbal/region?code=${regionCode}` + (countryName ? `&country=${encodeURIComponent(countryName)}` : "");
        const r = await fetch(q); if (!r.ok) throw new Error((await r.json()).detail || r.statusText); d = await r.json();
      } catch (e) { explorer.innerHTML = `<div style="color:${C.red};padding:12px;">${e.message}</div>`; return; }
      explorer.innerHTML = "";

      explorer.appendChild(eaChipBar(meta.regions.map(r => ({ value: r.code, label: r.name })), regionCode, v => { regionCode = v; countryName = ""; loadRegion(); }));

      const clist = (meta.countries || {})[regionCode] || [];
      if (clist.length) {
        const selWrap = el("div", { style: { marginBottom: "12px", display: "flex", alignItems: "center", gap: "8px" } });
        selWrap.appendChild(el("span", { style: { fontSize: "11px", color: C.muted } }, "Country filter:"));
        const sel = el("select", {
          style: { background: "#0b1220", color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "5px 8px", fontSize: "12px" },
          onChange: ev => { countryName = ev.target.value; loadRegion(); },
        });
        sel.appendChild(el("option", { value: "" }, `All ${d.name}`));
        clist.forEach(c => { const o = el("option", { value: c }, c); if (c === countryName) o.selected = true; sel.appendChild(o); });
        selWrap.appendChild(sel);
        explorer.appendChild(selWrap);
      }

      const src = d.country || d;
      const title = d.country ? `${d.country.name} (${d.name})` : d.name;
      const ch1 = el("div", { style: { width: "100%", height: "400px" } });
      explorer.appendChild(card(`${title} — Gasoline demand vs supply (kb/d, monthly; forecast beyond mid-2026)`, ch1));
      const ch2 = el("div", { style: { width: "100%", height: "340px" } });
      explorer.appendChild(card(`${title} — Balance (supply − demand, kb/d): negative = deficit`, ch2));

      // Monthly 2026 table
      const dts = src.dates || [], dem = src.demand || [], sup = src.supply || [], bal = src.balance || [];
      const idx26 = dts.map((dt, i) => [dt, i]).filter(([dt]) => dt.startsWith("2026"));
      if (idx26.length) {
        const t = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11.5px" } });
        const tr0 = el("tr", {});
        ["Month", "Supply kb/d", "Demand kb/d", "Balance kb/d", ""].forEach((h, i) =>
          tr0.appendChild(el("th", { style: { textAlign: i === 0 ? "left" : "right", padding: "6px 8px", color: C.amber, borderBottom: `1px solid ${C.border}` } }, h)));
        t.appendChild(tr0);
        idx26.forEach(([dt, i]) => {
          const isF = dt > d.as_of;
          const tr = el("tr", { style: { background: isF ? "rgba(245,185,15,0.06)" : "transparent" } });
          tr.appendChild(el("td", { style: { padding: "5px 8px", color: C.text, borderBottom: "1px solid #131c30" } }, dt.slice(0, 7)));
          [[sup[i], C.text], [dem[i], C.text], [bal[i], bal[i] < 0 ? C.red : C.green]].forEach(([v, col], k) =>
            tr.appendChild(el("td", { style: { padding: "5px 8px", textAlign: "right", color: v == null ? C.muted : col, borderBottom: "1px solid #131c30" } }, k === 2 ? eaSign(v, 0) : eaFmt(v, 0))));
          tr.appendChild(el("td", { style: { padding: "5px 8px", textAlign: "right", fontSize: "9px", fontWeight: "800", color: isF ? C.gold : C.muted, borderBottom: "1px solid #131c30" } }, isF ? "FCST" : ""));
          t.appendChild(tr);
        });
        explorer.appendChild(card(`${title} — 2026 monthly balance table`, el("div", { style: { overflowX: "auto" } }, t)));
      }

      loadPlotly(() => {
        Plotly.newPlot(ch1, [
          { x: dts, y: dem, name: "Demand", line: { color: C.cyan, width: 2 } },
          { x: dts, y: sup, name: "Supply", line: { color: C.gold, width: 2 } },
        ], { ...plotLayout, yaxis: { ...plotLayout.yaxis, title: "kb/d" }, shapes: [{ type: "line", x0: d.as_of, x1: d.as_of, y0: 0, y1: 1, yref: "paper", line: { color: C.muted, width: 1, dash: "dot" } }] }, { responsive: true, displayModeBar: false });
        Plotly.newPlot(ch2, [
          { x: dts, y: bal, name: "Balance", type: "bar", marker: { color: (bal || []).map(v => (v == null || v >= 0) ? C.green : C.red) } },
        ], { ...plotLayout, showlegend: false, yaxis: { ...plotLayout.yaxis, title: "kb/d" }, shapes: [{ type: "line", x0: d.as_of, x1: d.as_of, y0: 0, y1: 1, yref: "paper", line: { color: C.muted, width: 1, dash: "dot" } }] }, { responsive: true, displayModeBar: false });
      });
    }
    loadRegion();

    // ── US weekly forecast section ──
    box.appendChild(el("div", { style: { fontSize: "14px", fontWeight: "700", color: C.amber, margin: "18px 0 10px" } }, "🇺🇸 US WEEKLY GASOLINE BALANCE — actual + forecast by PADD"));
    usWeeklyForecastBlock(box);
  }

  async function renderKTF(box) {
    box.innerHTML = "";
    const uid = "ktf-" + Date.now() + "-";
    let curProduct = "Gasoline", curDirection = "export", curRegion = "US", curGran = "monthly";
    let curMode = "region";
    const regions = {
      "US": "United States", "NWE": "NW Europe", "MED": "Mediterranean",
      "Asia": "East Asia", "India": "India", "Middle East": "Middle East",
      "West Africa": "W. Africa", "Latin America": "Latin America",
      "Canada": "Canada", "Southeast Asia": "SE Asia", "Russia/FSU": "Russia/FSU",
    };
    const products = ["Gasoline","Naphtha","Crude","Gasoil","Diesel","Jet","Kerosene","Fuel Oil"];
    const ly = (yTitle, opts = {}) => ({
      paper_bgcolor: "transparent", plot_bgcolor: "transparent",
      font: { color: C.text, size: 11 }, margin: { l: 65, r: opts.r || 20, t: 30, b: 50 },
      xaxis: { gridcolor: "#1e293b", linecolor: "#334155", tickfont: { size: 10 } },
      yaxis: { title: yTitle, gridcolor: "#1e293b", linecolor: "#334155", tickfont: { size: 10 }, zeroline: true, zerolinecolor: "#334155" },
      ...(opts.yaxis2 ? { yaxis2: opts.yaxis2 } : {}),
      legend: { orientation: "h", x: 0, y: -0.15, font: { size: 10 } }, hovermode: "x unified",
    });
    const cfg = { responsive: true, displayModeBar: false };
    const colors = ["#f59e0b","#6366f1","#10b981","#ef4444","#06b6d4","#8b5cf6","#f97316","#ec4899","#14b8a6","#eab308","#a855f7","#84cc16","#0ea5e9","#d946ef","#64748b","#fb923c","#22d3ee","#a78bfa","#fbbf24","#4ade80","#f43e5e","#38bdf8","#c084fc","#facc15","#34d399"];

    // Mode toggle (Region View vs Refinery Explorer)
    const modeRow = el("div", { style: { display: "flex", gap: "4px", marginBottom: "12px" } });
    const modeRegBtn = el("button", { style: { padding: "8px 20px", background: C.amber, color: "#000", border: "none", borderRadius: "4px 0 0 4px", fontSize: "12px", fontWeight: "700", cursor: "pointer" } }, "📊 Region View");
    const modeExpBtn = el("button", { style: { padding: "8px 20px", background: C.card, color: C.muted, border: "1px solid " + C.border, borderRadius: "0 4px 4px 0", fontSize: "12px", fontWeight: "600", cursor: "pointer" } }, "🔍 Refinery Explorer");
    modeRow.appendChild(modeRegBtn); modeRow.appendChild(modeExpBtn);
    box.appendChild(modeRow);

    // Region mode container
    const regionModeBox = el("div", {});
    // Explorer mode container
    const explorerModeBox = el("div", { style: { display: "none" } });
    box.appendChild(regionModeBox);
    box.appendChild(explorerModeBox);

    modeRegBtn.onclick = () => { curMode = "region"; regionModeBox.style.display = "block"; explorerModeBox.style.display = "none"; modeRegBtn.style.background = C.amber; modeRegBtn.style.color = "#000"; modeExpBtn.style.background = C.card; modeExpBtn.style.color = C.muted; };
    modeExpBtn.onclick = () => { curMode = "explorer"; regionModeBox.style.display = "none"; explorerModeBox.style.display = "block"; modeExpBtn.style.background = C.amber; modeExpBtn.style.color = "#000"; modeRegBtn.style.background = C.card; modeRegBtn.style.color = C.muted; if (!explorerModeBox._loaded) { explorerModeBox._loaded = true; initExplorer(); } };

    // === REFINERY EXPLORER ===
    function initExplorer() {
      explorerModeBox.innerHTML = "";
      const searchRow = el("div", { style: { display: "flex", gap: "10px", alignItems: "center", marginBottom: "16px", flexWrap: "wrap" } });
      searchRow.appendChild(el("span", { style: { fontSize: "12px", color: C.amber, fontWeight: "700" } }, "🔍 Search any refinery/installation:"));
      const searchInput = el("input", { type: "text", placeholder: "Type refinery name (e.g. Jamnagar, ExxonMobil Beaumont, Valero...)", style: { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "4px", padding: "8px 12px", fontSize: "13px", width: "400px" } });
      searchRow.appendChild(searchInput);
      const searchBtn = el("button", { style: { background: C.amber, color: "#000", border: "none", borderRadius: "4px", padding: "8px 16px", fontWeight: "700", fontSize: "12px", cursor: "pointer" } }, "EXPLORE");
      searchRow.appendChild(searchBtn);
      explorerModeBox.appendChild(searchRow);

      const suggestBox = el("div", { style: { position: "relative" } });
      const suggestList = el("div", { style: { position: "absolute", top: "0", left: "0", zIndex: "100", background: "#1e293b", border: "1px solid " + C.border, borderRadius: "4px", maxHeight: "200px", overflowY: "auto", width: "400px", display: "none" } });
      suggestBox.appendChild(suggestList);
      explorerModeBox.appendChild(suggestBox);

      const explorerContent = el("div", {});
      explorerModeBox.appendChild(explorerContent);

      let searchTimer;
      searchInput.addEventListener("input", () => {
        clearTimeout(searchTimer);
        const q = searchInput.value.trim();
        if (q.length < 2) { suggestList.style.display = "none"; return; }
        searchTimer = setTimeout(async () => {
          try {
            const r = await fetch("/api/kpler/refinery_search?q=" + encodeURIComponent(q));
            const d = await r.json();
            suggestList.innerHTML = "";
            if (d.results && d.results.length > 0) {
              d.results.forEach(name => {
                const item = el("div", { style: { padding: "8px 12px", cursor: "pointer", fontSize: "12px", color: C.text, borderBottom: "1px solid " + C.border + "40" } }, name);
                item.onmouseenter = () => item.style.background = "rgba(245,158,11,0.15)";
                item.onmouseleave = () => item.style.background = "transparent";
                item.onclick = () => { searchInput.value = name; suggestList.style.display = "none"; loadExplorer(name); };
                suggestList.appendChild(item);
              });
              suggestList.style.display = "block";
            } else { suggestList.style.display = "none"; }
          } catch (e) { suggestList.style.display = "none"; }
        }, 300);
      });

      searchBtn.onclick = () => { suggestList.style.display = "none"; if (searchInput.value.trim()) loadExplorer(searchInput.value.trim()); };
      searchInput.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { suggestList.style.display = "none"; if (searchInput.value.trim()) loadExplorer(searchInput.value.trim()); } });

      async function loadExplorer(instName) {
        explorerContent.innerHTML = '<div style="text-align:center;padding:40px;color:' + C.muted + '">Loading data for ' + instName + '...</div>';
        try {
          const resp = await fetch("/api/kpler/refinery_explorer?installation=" + encodeURIComponent(instName) + "&start_date=2023-01-01&end_date=2026-12-31");
          if (!resp.ok) throw new Error("HTTP " + resp.status);
          const data = await resp.json();
          explorerContent.innerHTML = "";

          explorerContent.appendChild(el("h2", { style: { fontSize: "18px", fontWeight: "700", color: C.amber, margin: "0 0 16px 0" } }, "🏭 " + instName));

          const expProd = data.data.exports_by_product;
          const impProd = data.data.imports_by_product;
          const expDest = data.data.exports_by_destination;
          const impOrig = data.data.imports_by_origin;

          // Summary badges
          const badges = el("div", { style: { display: "flex", gap: "12px", flexWrap: "wrap", marginBottom: "16px" } });
          const expProds = (expProd && !expProd.error) ? Object.keys(expProd) : [];
          const impProds = (impProd && !impProd.error) ? Object.keys(impProd) : [];
          const totalExp = expProds.reduce((s, p) => s + (expProd[p].total || 0), 0);
          const totalImp = impProds.reduce((s, p) => s + (impProd[p].total || 0), 0);
          if (totalExp > 0) badges.appendChild(el("span", { style: { background: "rgba(16,185,129,0.15)", color: "#10b981", padding: "4px 12px", borderRadius: "20px", fontSize: "12px", fontWeight: "600" } }, "Exports: " + expProds.length + " products, " + totalExp.toFixed(0) + " kbd cumul."));
          if (totalImp > 0) badges.appendChild(el("span", { style: { background: "rgba(99,102,241,0.15)", color: "#6366f1", padding: "4px 12px", borderRadius: "20px", fontSize: "12px", fontWeight: "600" } }, "Imports: " + impProds.length + " products, " + totalImp.toFixed(0) + " kbd cumul."));
          explorerContent.appendChild(badges);

          // Exports by product chart
          if (expProds.length > 0) {
            const ch1 = el("div", { id: uid + "exp", style: { width: "100%", height: "380px", marginBottom: "16px" } });
            explorerContent.appendChild(card("Exports by Product (kbd) — Monthly since 2023", ch1));
            try {
              const traces = expProds.map((p, i) => ({ x: expProd[p].dates, y: expProd[p].values, name: p, stackgroup: "one", line: { color: colors[i], width: 0 }, fillcolor: colors[i] + "40" }));
              Plotly.newPlot(uid + "exp", traces, ly("kbd"), cfg);
            } catch (e) {}

            // Export product totals table
            const etbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12px", marginBottom: "16px" } });
            const eh = el("tr"); ["Product", "Total (kbd)", "Share %"].forEach(h => eh.appendChild(el("th", { style: { textAlign: h === "Product" ? "left" : "right", padding: "8px", borderBottom: "1px solid " + C.border, color: C.muted, fontSize: "10px" } }, h)));
            etbl.appendChild(el("thead", {}, eh));
            const ebody = el("tbody");
            expProds.forEach(p => { const tr = el("tr", { style: { borderBottom: "1px solid " + C.border + "40" } }); tr.appendChild(el("td", { style: { padding: "6px 8px", color: C.text } }, p)); tr.appendChild(el("td", { style: { textAlign: "right", padding: "6px 8px", color: C.text } }, expProd[p].total.toFixed(1))); tr.appendChild(el("td", { style: { textAlign: "right", padding: "6px 8px", color: C.muted } }, (totalExp > 0 ? (expProd[p].total / totalExp * 100).toFixed(1) : "0") + "%")); ebody.appendChild(tr); });
            etbl.appendChild(ebody);
            explorerContent.appendChild(card("Export Product Breakdown", etbl));
          }

          // Exports by destination chart
          if (expDest && !expDest.error && Object.keys(expDest).length > 0) {
            const dests = Object.keys(expDest);
            const ch2 = el("div", { id: uid + "exdest", style: { width: "100%", height: "380px", marginBottom: "16px" } });
            explorerContent.appendChild(card("Export Destinations (kbd) — Where product goes", ch2));
            try {
              const traces = dests.slice(0, 10).map((d, i) => ({ x: expDest[d].dates, y: expDest[d].values, name: d, stackgroup: "one", line: { color: colors[i], width: 0 }, fillcolor: colors[i] + "40" }));
              Plotly.newPlot(uid + "exdest", traces, ly("kbd"), cfg);
            } catch (e) {}
            // Destination pie
            const ch2p = el("div", { id: uid + "exdpie", style: { width: "100%", height: "350px", marginBottom: "16px" } });
            explorerContent.appendChild(card("Export Destination Share", ch2p));
            try {
              Plotly.newPlot(uid + "exdpie", [{ labels: dests, values: dests.map(d => expDest[d].total), type: "pie", hole: 0.45, textinfo: "label+percent", textfont: { size: 10, color: "#fff" }, marker: { colors: colors } }], { paper_bgcolor: "transparent", plot_bgcolor: "transparent", font: { color: C.text }, margin: { l: 20, r: 20, t: 25, b: 25 }, legend: { font: { size: 10 } } }, cfg);
            } catch (e) {}
          }

          // Imports by product chart
          if (impProds.length > 0) {
            const ch3 = el("div", { id: uid + "imp", style: { width: "100%", height: "380px", marginBottom: "16px" } });
            explorerContent.appendChild(card("Imports / Feedstock by Product (kbd) — What the refinery receives", ch3));
            try {
              const traces = impProds.map((p, i) => ({ x: impProd[p].dates, y: impProd[p].values, name: p, stackgroup: "one", line: { color: colors[i], width: 0 }, fillcolor: colors[i] + "40" }));
              Plotly.newPlot(uid + "imp", traces, ly("kbd"), cfg);
            } catch (e) {}
          }

          // Imports by origin country chart
          if (impOrig && !impOrig.error && Object.keys(impOrig).length > 0) {
            const origins = Object.keys(impOrig);
            const ch4 = el("div", { id: uid + "imporig", style: { width: "100%", height: "380px", marginBottom: "16px" } });
            explorerContent.appendChild(card("Import Origins (kbd) — Which countries supply this refinery", ch4));
            try {
              const traces = origins.slice(0, 12).map((o, i) => ({ x: impOrig[o].dates, y: impOrig[o].values, name: o, stackgroup: "one", line: { color: colors[i], width: 0 }, fillcolor: colors[i] + "40" }));
              Plotly.newPlot(uid + "imporig", traces, ly("kbd"), cfg);
            } catch (e) {}
            // Origin pie
            const ch4p = el("div", { id: uid + "impopie", style: { width: "100%", height: "350px", marginBottom: "16px" } });
            explorerContent.appendChild(card("Import Origin Share", ch4p));
            try {
              Plotly.newPlot(uid + "impopie", [{ labels: origins, values: origins.map(o => impOrig[o].total), type: "pie", hole: 0.45, textinfo: "label+percent", textfont: { size: 10, color: "#fff" }, marker: { colors: colors } }], { paper_bgcolor: "transparent", plot_bgcolor: "transparent", font: { color: C.text }, margin: { l: 20, r: 20, t: 25, b: 25 }, legend: { font: { size: 10 } } }, cfg);
            } catch (e) {}
            // Origin table
            const otbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12px" } });
            const oh = el("tr"); ["Country", "Total (kbd)", "Share %"].forEach(h => oh.appendChild(el("th", { style: { textAlign: h === "Country" ? "left" : "right", padding: "8px", borderBottom: "1px solid " + C.border, color: C.muted, fontSize: "10px" } }, h)));
            otbl.appendChild(el("thead", {}, oh));
            const obody = el("tbody");
            origins.forEach(o => { const tr = el("tr", { style: { borderBottom: "1px solid " + C.border + "40" } }); tr.appendChild(el("td", { style: { padding: "6px 8px", color: C.text } }, o)); tr.appendChild(el("td", { style: { textAlign: "right", padding: "6px 8px", color: C.text } }, impOrig[o].total.toFixed(1))); tr.appendChild(el("td", { style: { textAlign: "right", padding: "6px 8px", color: C.muted } }, impOrig[o].share_pct.toFixed(1) + "%")); obody.appendChild(tr); });
            otbl.appendChild(obody);
            explorerContent.appendChild(card("Import Origin Breakdown", otbl));
          }

          if (totalExp === 0 && totalImp === 0) {
            explorerContent.appendChild(el("div", { style: { textAlign: "center", padding: "40px", color: C.muted } }, "No trade flow data found for this installation. Try searching for a different name (e.g. add 'Refinery' suffix)."));
          }

        } catch (err) {
          explorerContent.innerHTML = '<div style="text-align:center;padding:40px;color:#ef4444">Error: ' + err.message + '</div>';
        }
      }
    }

    // === REGION VIEW (existing) ===
    // Controls
    const controls = el("div", { style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "16px", flexWrap: "wrap" } });
    const selStyle = { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "4px", padding: "5px 8px", fontSize: "12px" };

    controls.appendChild(el("span", { style: { fontSize: "11px", color: C.muted } }, "Product:"));
    const prodSel = el("select", { style: selStyle });
    products.forEach(p => { const o = el("option", { value: p }, p); if (p === curProduct) o.selected = true; prodSel.appendChild(o); });
    controls.appendChild(prodSel);

    controls.appendChild(el("span", { style: { fontSize: "11px", color: C.muted, marginLeft: "6px" } }, "Direction:"));
    const dirSel = el("select", { style: selStyle });
    [["export","Exports"],["import","Imports"]].forEach(([v,l]) => { const o = el("option", { value: v }, l); if (v === curDirection) o.selected = true; dirSel.appendChild(o); });
    controls.appendChild(dirSel);

    controls.appendChild(el("span", { style: { fontSize: "11px", color: C.muted, marginLeft: "6px" } }, "Region:"));
    const regSel = el("select", { style: selStyle });
    Object.entries(regions).forEach(([k,v]) => { const o = el("option", { value: k }, v); if (k === curRegion) o.selected = true; regSel.appendChild(o); });
    controls.appendChild(regSel);

    controls.appendChild(el("span", { style: { fontSize: "11px", color: C.muted, marginLeft: "6px" } }, "Period:"));
    const granSel = el("select", { style: selStyle });
    [["monthly","Monthly"],["weekly","Weekly"]].forEach(([v,l]) => { const o = el("option", { value: v }, l); if (v === curGran) o.selected = true; granSel.appendChild(o); });
    controls.appendChild(granSel);

    const loadBtn = el("button", { style: { background: C.amber, color: "#000", border: "none", borderRadius: "4px", padding: "6px 16px", fontWeight: "700", fontSize: "12px", cursor: "pointer", marginLeft: "8px" } }, "LOAD DATA");
    controls.appendChild(loadBtn);
    regionModeBox.appendChild(controls);

    // Content area
    const content = el("div", { id: uid + "content" });
    regionModeBox.appendChild(content);

    // Detail overlay for single installation
    const detailOverlay = el("div", { id: uid + "detail", style: { display: "none" } });
    regionModeBox.appendChild(detailOverlay);

    async function loadData() {
      curProduct = prodSel.value; curDirection = dirSel.value; curRegion = regSel.value; curGran = granSel.value;
      content.innerHTML = '<div style="text-align:center;padding:40px;color:' + C.muted + '">Loading ' + curProduct + ' ' + curDirection + 's from ' + (regions[curRegion] || curRegion) + '...</div>';
      detailOverlay.style.display = "none";
      detailOverlay.innerHTML = "";

      try {
        const resp = await fetch("/api/kpler/refinery_flows?product=" + encodeURIComponent(curProduct) + "&direction=" + curDirection + "&region=" + encodeURIComponent(curRegion) + "&granularity=" + curGran + "&start_date=2024-01-01&end_date=2026-12-31");
        if (!resp.ok) throw new Error("HTTP " + resp.status);
        const data = await resp.json();
        content.innerHTML = "";

        if (!data.installations || data.installations.length === 0) {
          content.innerHTML = '<div style="text-align:center;padding:40px;color:' + C.muted + '">No data available for this selection.</div>';
          return;
        }

        // Briefing header
        const dirLabel = curDirection === "export" ? "Exports" : "Imports";
        const instLabel = curDirection === "export" ? "Exporting Installations" : "Source Installations (foreign refineries)";
        const totalLatest = data.summary.reduce((s, r) => s + (r.latest || 0), 0);
        const totalAvg = data.summary.reduce((s, r) => s + (r.avg || 0), 0);
        const latestDate = data.latest_date || "N/A";
        const hdr = el("div", { style: { marginBottom: "16px" } });
        hdr.appendChild(el("h2", { style: { fontSize: "16px", fontWeight: "700", color: C.amber, margin: "0 0 8px 0" } }, "🚢 " + curProduct + " " + dirLabel + " — " + (regions[curRegion] || curRegion)));
        const badges = el("div", { style: { display: "flex", gap: "12px", flexWrap: "wrap", marginBottom: "12px" } });
        badges.appendChild(el("span", { style: { background: "rgba(245,158,11,0.15)", color: C.amber, padding: "4px 12px", borderRadius: "20px", fontSize: "12px", fontWeight: "600" } }, data.installations.length + " installations"));
        badges.appendChild(el("span", { style: { background: "rgba(16,185,129,0.15)", color: "#10b981", padding: "4px 12px", borderRadius: "20px", fontSize: "12px", fontWeight: "600" } }, "Latest actual: " + totalLatest.toFixed(0) + " kbd (" + latestDate + ")"));
        badges.appendChild(el("span", { style: { background: "rgba(99,102,241,0.15)", color: "#6366f1", padding: "4px 12px", borderRadius: "20px", fontSize: "12px", fontWeight: "600" } }, "Avg: " + totalAvg.toFixed(0) + " kbd"));
        hdr.appendChild(badges);
        content.appendChild(hdr);

        // Chart 1: Top installations bar chart (latest month)
        const ch1 = el("div", { id: uid + "bar", style: { width: "100%", height: "400px", marginBottom: "16px" } });
        content.appendChild(card("Top " + instLabel + " — " + latestDate + " (kbd)", ch1));
        const top15 = data.summary.slice(0, 15);
        try {
          Plotly.newPlot(uid + "bar", [{
            x: top15.map(r => r.installation),
            y: top15.map(r => r.latest),
            type: "bar",
            marker: { color: top15.map((r, i) => colors[i % colors.length]) },
            text: top15.map(r => r.latest.toFixed(1)),
            textposition: "outside",
            textfont: { size: 10, color: C.text },
            hovertemplate: "%{x}<br>%{y:.1f} kbd<extra></extra>",
          }], { ...ly("kbd"), xaxis: { ...ly("").xaxis, tickangle: -35, tickfont: { size: 9 } }, margin: { l: 55, r: 20, t: 25, b: 120 } }, cfg);
        } catch (e) {}

        // Chart 2: Time series — stacked area for top 10
        const ch2 = el("div", { id: uid + "ts", style: { width: "100%", height: "420px", marginBottom: "16px" } });
        content.appendChild(card("Monthly " + dirLabel + " by Installation (kbd)", ch2));
        const top10 = data.installations.slice(0, 10);
        try {
          const traces = top10.map((inst, i) => ({
            x: data.series[inst].dates, y: data.series[inst].values,
            name: inst.length > 25 ? inst.slice(0, 23) + "…" : inst,
            stackgroup: "one", line: { color: colors[i], width: 0 },
            fillcolor: colors[i] + "40",
            hovertemplate: inst + "<br>%{y:.1f} kbd<extra></extra>",
          }));
          Plotly.newPlot(uid + "ts", traces, ly("kbd"), cfg);
        } catch (e) {}

        // Chart 3: Seasonal overlay (total)
        if (data.seasonal && Object.keys(data.seasonal).length > 0) {
          const ch3 = el("div", { id: uid + "seas", style: { width: "100%", height: "380px", marginBottom: "16px" } });
          content.appendChild(card("Seasonal Overlay — Total " + dirLabel + " (kbd)", ch3));
          try {
            const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
            const yrs = Object.keys(data.seasonal).sort();
            const sTraces = yrs.map((yr, i) => ({
              x: data.seasonal[yr].months.map(m => months[m - 1]),
              y: data.seasonal[yr].values,
              name: yr, mode: "lines+markers",
              line: { color: colors[i % colors.length], width: yr === String(new Date().getFullYear()) ? 3 : 1.5, dash: yr === String(new Date().getFullYear()) ? "solid" : "dot" },
              marker: { size: yr === String(new Date().getFullYear()) ? 6 : 3 },
            }));
            Plotly.newPlot(uid + "seas", sTraces, ly("kbd"), cfg);
          } catch (e) {}
        }

        // Chart 4: M/M change for top 10
        const ch4 = el("div", { id: uid + "chg", style: { width: "100%", height: "350px", marginBottom: "16px" } });
        content.appendChild(card("Month-over-Month Change (kbd)", ch4));
        try {
          const chgData = top15.filter(r => r.change !== 0);
          Plotly.newPlot(uid + "chg", [{
            x: chgData.map(r => r.installation),
            y: chgData.map(r => r.change),
            type: "bar",
            marker: { color: chgData.map(r => r.change >= 0 ? "#10b981" : "#ef4444") },
            text: chgData.map(r => (r.change >= 0 ? "+" : "") + r.change.toFixed(1)),
            textposition: "outside",
            textfont: { size: 10, color: C.text },
          }], { ...ly("Change (kbd)"), xaxis: { ...ly("").xaxis, tickangle: -35, tickfont: { size: 9 } }, margin: { l: 55, r: 20, t: 25, b: 120 } }, cfg);
        } catch (e) {}

        // Summary table
        const tblWrap = el("div", { style: { overflowX: "auto", marginBottom: "16px" } });
        const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12px" } });
        const thead = el("thead");
        const headRow = el("tr");
        ["#", "Installation", "Latest (kbd)", "Average", "Max", "M/M Change", "M/M %", "Total"].forEach(h => {
          headRow.appendChild(el("th", { style: { textAlign: h === "Installation" ? "left" : "right", padding: "8px 10px", borderBottom: "1px solid " + C.border, color: C.muted, fontSize: "10px", fontWeight: "700" } }, h));
        });
        thead.appendChild(headRow); tbl.appendChild(thead);
        const tbody = el("tbody");
        data.summary.forEach((r, i) => {
          const tr = el("tr", { style: { cursor: "pointer", borderBottom: "1px solid " + C.border + "40" }, onClick: () => loadDetail(r.installation) });
          tr.onmouseenter = () => tr.style.background = "rgba(245,158,11,0.08)";
          tr.onmouseleave = () => tr.style.background = "transparent";
          const chColor = r.change >= 0 ? "#10b981" : "#ef4444";
          [
            String(i + 1),
            r.installation,
            r.latest.toFixed(1),
            r.avg.toFixed(1),
            r.max.toFixed(1),
            (r.change >= 0 ? "+" : "") + r.change.toFixed(1),
            (r.change_pct >= 0 ? "+" : "") + r.change_pct.toFixed(1) + "%",
            r.total.toFixed(0),
          ].forEach((v, ci) => {
            const td = el("td", { style: { textAlign: ci === 1 ? "left" : "right", padding: "7px 10px", color: (ci === 5 || ci === 6) ? chColor : C.text, fontSize: "12px" } }, v);
            tr.appendChild(td);
          });
          tbody.appendChild(tr);
        });
        tbl.appendChild(tbody);
        tblWrap.appendChild(tbl);
        content.appendChild(card(instLabel + " Summary (" + latestDate + ") — Click a row for detail", tblWrap));

        // Destination breakdown (only for exports — where the product goes)
        if (curDirection === "export") try {
          const destResp = await fetch("/api/kpler/refinery_destinations?product=" + encodeURIComponent(curProduct) + "&region=" + encodeURIComponent(curRegion) + "&start_date=2024-01-01&end_date=2026-12-31&split_by=DestinationTradingRegions");
          if (destResp.ok) {
            const destData = await destResp.json();
            if (destData.destinations && destData.destinations.length > 0) {
              // Pie chart of destinations
              const ch5 = el("div", { id: uid + "pie", style: { width: "100%", height: "400px", marginBottom: "16px" } });
              content.appendChild(card("Where Do " + (regions[curRegion] || curRegion) + " " + curProduct + " " + dirLabel + " Go? (excl. intra-region)", ch5));
              try {
                Plotly.newPlot(uid + "pie", [{
                  labels: destData.summary.map(r => r.destination),
                  values: destData.summary.map(r => r.total),
                  type: "pie",
                  hole: 0.45,
                  textinfo: "label+percent",
                  textfont: { size: 10, color: "#fff" },
                  marker: { colors: colors },
                  hovertemplate: "%{label}<br>%{value:.0f} kbd total<br>%{percent}<extra></extra>",
                }], { paper_bgcolor: "transparent", plot_bgcolor: "transparent", font: { color: C.text, size: 11 }, margin: { l: 20, r: 20, t: 25, b: 25 }, legend: { font: { size: 10 } }, showlegend: true }, cfg);
              } catch (e) {}

              // Stacked area of destination time series
              const ch6 = el("div", { id: uid + "destts", style: { width: "100%", height: "400px", marginBottom: "16px" } });
              content.appendChild(card(curProduct + " " + dirLabel + " by Destination Region (kbd)", ch6));
              try {
                const dTraces = destData.destinations.slice(0, 8).map((dest, i) => ({
                  x: destData.series[dest].dates, y: destData.series[dest].values,
                  name: dest, stackgroup: "one",
                  line: { color: colors[i], width: 0 },
                  fillcolor: colors[i] + "40",
                }));
                Plotly.newPlot(uid + "destts", dTraces, ly("kbd"), cfg);
              } catch (e) {}

              // Destination table
              const dtWrap = el("div", { style: { overflowX: "auto" } });
              const dtbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12px" } });
              const dhead = el("thead");
              const dhRow = el("tr");
              ["Destination", "Latest (kbd)", "Average", "Total", "Share %"].forEach(h => {
                dhRow.appendChild(el("th", { style: { textAlign: h === "Destination" ? "left" : "right", padding: "8px 10px", borderBottom: "1px solid " + C.border, color: C.muted, fontSize: "10px", fontWeight: "700" } }, h));
              });
              dhead.appendChild(dhRow); dtbl.appendChild(dhead);
              const dbody = el("tbody");
              destData.summary.forEach(r => {
                const tr = el("tr", { style: { borderBottom: "1px solid " + C.border + "40" } });
                [r.destination, r.latest.toFixed(1), r.avg.toFixed(1), r.total.toFixed(0), r.share_pct.toFixed(1) + "%"].forEach((v, ci) => {
                  tr.appendChild(el("td", { style: { textAlign: ci === 0 ? "left" : "right", padding: "7px 10px", color: C.text, fontSize: "12px" } }, v));
                });
                dbody.appendChild(tr);
              });
              dtbl.appendChild(dbody);
              dtWrap.appendChild(dtbl);
              content.appendChild(card("Destination Breakdown", dtWrap));
            }
          }
        } catch (e) {}

      } catch (err) {
        content.innerHTML = '<div style="text-align:center;padding:40px;color:#ef4444">Error: ' + err.message + '</div>';
      }
    }

    async function loadDetail(installation) {
      detailOverlay.style.display = "block";
      detailOverlay.innerHTML = '<div style="text-align:center;padding:30px;color:' + C.muted + '">Loading detail for ' + installation + '...</div>';
      content.style.display = "none";

      try {
        const resp = await fetch("/api/kpler/refinery_detail?installation=" + encodeURIComponent(installation) + "&start_date=2024-01-01&end_date=2026-12-31");
        if (!resp.ok) throw new Error("HTTP " + resp.status);
        const detail = await resp.json();
        detailOverlay.innerHTML = "";

        const backBtn = el("button", { style: { background: C.card, color: C.amber, border: "1px solid " + C.border, borderRadius: "4px", padding: "6px 14px", fontSize: "12px", fontWeight: "600", cursor: "pointer", marginBottom: "16px" }, onClick: () => { detailOverlay.style.display = "none"; detailOverlay.innerHTML = ""; content.style.display = "block"; } }, "← Back to Overview");
        detailOverlay.appendChild(backBtn);
        detailOverlay.appendChild(el("h2", { style: { fontSize: "16px", fontWeight: "700", color: C.amber, margin: "0 0 16px 0" } }, "🏭 " + installation));

        // Exports by product
        const expProd = detail.data.exports_by_product;
        if (expProd && !expProd.error) {
          const prods = Object.keys(expProd);
          if (prods.length > 0) {
            const ch = el("div", { id: uid + "dp", style: { width: "100%", height: "380px", marginBottom: "16px" } });
            detailOverlay.appendChild(card("Exports by Product (kbd)", ch));
            try {
              const traces = prods.map((p, i) => ({
                x: expProd[p].dates, y: expProd[p].values,
                name: p, stackgroup: "one",
                line: { color: colors[i], width: 0 }, fillcolor: colors[i] + "40",
              }));
              Plotly.newPlot(uid + "dp", traces, ly("kbd"), cfg);
            } catch (e) {}

            // Product pie
            const pie = el("div", { id: uid + "dpp", style: { width: "100%", height: "350px", marginBottom: "16px" } });
            detailOverlay.appendChild(card("Export Product Mix", pie));
            try {
              Plotly.newPlot(uid + "dpp", [{
                labels: prods, values: prods.map(p => expProd[p].total),
                type: "pie", hole: 0.45, textinfo: "label+percent",
                marker: { colors: colors },
                textfont: { size: 10, color: "#fff" },
              }], { paper_bgcolor: "transparent", plot_bgcolor: "transparent", font: { color: C.text }, margin: { l: 20, r: 20, t: 25, b: 25 }, legend: { font: { size: 10 } } }, cfg);
            } catch (e) {}
          }
        }

        // Exports by destination
        const expDest = detail.data.exports_by_destination;
        if (expDest && !expDest.error) {
          const dests = Object.keys(expDest);
          if (dests.length > 0) {
            const ch = el("div", { id: uid + "dd", style: { width: "100%", height: "380px", marginBottom: "16px" } });
            detailOverlay.appendChild(card("Export Destinations (kbd)", ch));
            try {
              const traces = dests.slice(0, 10).map((d, i) => ({
                x: expDest[d].dates, y: expDest[d].values,
                name: d, stackgroup: "one",
                line: { color: colors[i], width: 0 }, fillcolor: colors[i] + "40",
              }));
              Plotly.newPlot(uid + "dd", traces, ly("kbd"), cfg);
            } catch (e) {}

            // Destination table
            const dtWrap = el("div", { style: { overflowX: "auto" } });
            const dtbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12px" } });
            const dh = el("tr");
            ["Country", "Total (kbd)", "Share %"].forEach(h => {
              dh.appendChild(el("th", { style: { textAlign: h === "Country" ? "left" : "right", padding: "8px 10px", borderBottom: "1px solid " + C.border, color: C.muted, fontSize: "10px", fontWeight: "700" } }, h));
            });
            dtbl.appendChild(el("thead", {}, dh));
            const dbody = el("tbody");
            dests.forEach(d => {
              const tr = el("tr", { style: { borderBottom: "1px solid " + C.border + "40" } });
              tr.appendChild(el("td", { style: { padding: "7px 10px", color: C.text, fontSize: "12px" } }, d));
              tr.appendChild(el("td", { style: { textAlign: "right", padding: "7px 10px", color: C.text, fontSize: "12px" } }, expDest[d].total.toFixed(0)));
              tr.appendChild(el("td", { style: { textAlign: "right", padding: "7px 10px", color: C.text, fontSize: "12px" } }, expDest[d].share_pct.toFixed(1) + "%"));
              dbody.appendChild(tr);
            });
            dtbl.appendChild(dbody);
            dtWrap.appendChild(dtbl);
            detailOverlay.appendChild(card("Destination Breakdown", dtWrap));
          }
        }

        // Imports by product
        const impProd = detail.data.imports_by_product;
        if (impProd && !impProd.error) {
          const prods = Object.keys(impProd);
          if (prods.length > 0) {
            const ch = el("div", { id: uid + "di", style: { width: "100%", height: "380px", marginBottom: "16px" } });
            detailOverlay.appendChild(card("Imports / Feedstock by Product (kbd)", ch));
            try {
              const traces = prods.map((p, i) => ({
                x: impProd[p].dates, y: impProd[p].values,
                name: p, stackgroup: "one",
                line: { color: colors[i], width: 0 }, fillcolor: colors[i] + "40",
              }));
              Plotly.newPlot(uid + "di", traces, ly("kbd"), cfg);
            } catch (e) {}
          }
        }

      } catch (err) {
        detailOverlay.innerHTML = '<div style="text-align:center;padding:40px;color:#ef4444">Error loading detail: ' + err.message + '</div>';
      }
    }

    loadBtn.onclick = loadData;
    loadData();
  }


  // ==========================================================================
  // Kpler Inventories Tab
  // ==========================================================================
  async function renderKINV(box) {
    box.innerHTML = "";
    const uid = "kinv-" + Date.now() + "-";
    const ly = (yTitle, opts = {}) => ({
      paper_bgcolor: "transparent", plot_bgcolor: "transparent",
      font: { color: C.text, size: 11 }, margin: { l: 70, r: opts.r || 20, t: 30, b: 50 },
      xaxis: { gridcolor: "#1e293b", linecolor: "#334155", tickfont: { size: 10 } },
      yaxis: { title: yTitle, gridcolor: "#1e293b", linecolor: "#334155", tickfont: { size: 10 }, zeroline: true, zerolinecolor: "#334155" },
      ...(opts.yaxis2 ? { yaxis2: opts.yaxis2 } : {}),
      legend: { orientation: "h", x: 0, y: -0.15, font: { size: 10 } }, hovermode: "x unified",
    });
    const cfg = { responsive: true, displayModeBar: false };
    const colors = ["#f59e0b","#6366f1","#10b981","#ef4444","#06b6d4","#8b5cf6","#f97316","#ec4899","#14b8a6","#eab308","#a855f7","#84cc16"];

    const defaultZones = ["United States", "China", "Singapore Republic", "Greater ARA", "Japan", "India", "South Korea", "Fujairah"];

    box.appendChild(el("h2", { style: { fontSize: "16px", fontWeight: "700", color: C.amber, margin: "0 0 12px 0" } }, "🛢️ Global Inventories"));
    box.appendChild(el("p", { style: { fontSize: "12px", color: C.muted, margin: "0 0 16px 0" } }, "Crude: Kpler satellite-tracked storage. Gasoline: EIA weekly stocks (US) + global hub data."));

    // Product toggle
    let curInvProduct = "crude";
    const prodRow = el("div", { style: { display: "flex", gap: "4px", marginBottom: "12px" } });
    const crdBtn = el("button", { style: { padding: "8px 20px", background: C.amber, color: "#000", border: "none", borderRadius: "4px 0 0 4px", fontSize: "12px", fontWeight: "700", cursor: "pointer" } }, "🛢️ Crude Oil");
    const gasBtn = el("button", { style: { padding: "8px 20px", background: C.card, color: C.muted, border: "1px solid " + C.border, borderRadius: "0 4px 4px 0", fontSize: "12px", fontWeight: "600", cursor: "pointer" } }, "⛽ Gasoline");
    prodRow.appendChild(crdBtn); prodRow.appendChild(gasBtn);
    box.appendChild(prodRow);

    crdBtn.onclick = () => { curInvProduct = "crude"; crdBtn.style.background = C.amber; crdBtn.style.color = "#000"; gasBtn.style.background = C.card; gasBtn.style.color = C.muted; loadInventories(); };
    gasBtn.onclick = () => { curInvProduct = "gasoline"; gasBtn.style.background = C.amber; gasBtn.style.color = "#000"; crdBtn.style.background = C.card; crdBtn.style.color = C.muted; loadGasolineStocks(); };

    // Controls
    const controls = el("div", { style: { display: "flex", alignItems: "center", gap: "10px", marginBottom: "16px", flexWrap: "wrap" } });
    const selStyle = { background: C.card, color: C.text, border: "1px solid " + C.border, borderRadius: "4px", padding: "5px 8px", fontSize: "12px" };
    controls.appendChild(el("span", { style: { fontSize: "11px", color: C.muted } }, "Period:"));
    const periodSel = el("select", { style: selStyle });
    [["weekly","Weekly"],["daily","Daily"],["monthly","Monthly"]].forEach(([v,l]) => { const o = el("option", { value: v }, l); if (v === "weekly") o.selected = true; periodSel.appendChild(o); });
    controls.appendChild(periodSel);
    controls.appendChild(el("span", { style: { fontSize: "11px", color: C.muted, marginLeft: "8px" } }, "Start:"));
    const startInput = el("input", { type: "date", value: "2025-01-01", style: { ...selStyle, padding: "4px 6px" } });
    controls.appendChild(startInput);
    const loadBtn = el("button", { style: { background: C.amber, color: "#000", border: "none", borderRadius: "4px", padding: "6px 16px", fontWeight: "700", fontSize: "12px", cursor: "pointer", marginLeft: "8px" } }, "LOAD");
    controls.appendChild(loadBtn);
    box.appendChild(controls);

    const content = el("div", {});
    box.appendChild(content);

    async function loadInventories() {
      content.innerHTML = '<div style="text-align:center;padding:40px;color:' + C.muted + '">Loading inventories from Kpler satellite data...</div>';
      const period = periodSel.value;
      const sd = startInput.value || "2025-01-01";
      try {
        // Load multi-zone comparison
        const resp = await fetch("/api/kpler/inventories_multi?zones=" + encodeURIComponent(defaultZones.join(",")) + "&period=" + period + "&start_date=" + sd);
        if (!resp.ok) throw new Error("HTTP " + resp.status);
        const data = await resp.json();
        content.innerHTML = "";

        // Summary cards
        const cardsRow = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "12px", marginBottom: "16px" } });
        const zoneNames = Object.keys(data.zones);
        zoneNames.forEach((zone, i) => {
          const z = data.zones[zone];
          const cardEl = el("div", { style: { background: C.card, border: "1px solid " + C.border, borderRadius: "8px", padding: "12px", cursor: "pointer" }, onClick: () => loadZoneDetail(zone) });
          cardEl.onmouseenter = () => cardEl.style.borderColor = C.amber;
          cardEl.onmouseleave = () => cardEl.style.borderColor = C.border;
          cardEl.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "4px" } }, zone));
          cardEl.appendChild(el("div", { style: { fontSize: "18px", fontWeight: "700", color: colors[i % colors.length] } }, (z.latest_level / 1000).toFixed(1) + " mb"));
          const fillColor = z.latest_fill > 70 ? "#ef4444" : z.latest_fill > 50 ? "#f59e0b" : "#10b981";
          cardEl.appendChild(el("div", { style: { fontSize: "11px", color: fillColor, marginTop: "2px" } }, "Fill: " + z.latest_fill.toFixed(1) + "% | Cap: " + (z.latest_capacity / 1000).toFixed(1) + " mb"));
          // Mini fill bar
          const bar = el("div", { style: { height: "4px", background: "#1e293b", borderRadius: "2px", marginTop: "6px" } });
          bar.appendChild(el("div", { style: { height: "100%", width: z.latest_fill + "%", background: fillColor, borderRadius: "2px" } }));
          cardEl.appendChild(bar);
          cardsRow.appendChild(cardEl);
        });
        content.appendChild(cardsRow);

        // Chart 1: All zones inventory levels
        const ch1 = el("div", { id: uid + "levels", style: { width: "100%", height: "420px", marginBottom: "16px" } });
        content.appendChild(card("Crude Oil Inventory Levels by Hub (mb)", ch1));
        try {
          const traces = zoneNames.map((zone, i) => ({
            x: data.zones[zone].dates,
            y: data.zones[zone].levels.map(v => v / 1000),
            name: zone.replace(" Republic", "").replace("Greater ", ""),
            mode: "lines",
            line: { color: colors[i % colors.length], width: 2 },
          }));
          Plotly.newPlot(uid + "levels", traces, { ...ly("Level (mb)"), legend: { orientation: "h", x: 0, y: 1.1, font: { size: 10 } } }, cfg);
        } catch (e) {}

        // Chart 2: Fill % comparison
        const ch2 = el("div", { id: uid + "fill", style: { width: "100%", height: "380px", marginBottom: "16px" } });
        content.appendChild(card("Capacity Utilization (%) — All Hubs", ch2));
        try {
          const traces = zoneNames.map((zone, i) => ({
            x: data.zones[zone].dates,
            y: data.zones[zone].fill_pcts,
            name: zone.replace(" Republic", "").replace("Greater ", ""),
            mode: "lines",
            line: { color: colors[i % colors.length], width: 2 },
          }));
          Plotly.newPlot(uid + "fill", traces, { ...ly("Fill %"), shapes: [{ type: "line", x0: 0, x1: 1, xref: "paper", y0: 60, y1: 60, line: { color: "#f59e0b", width: 1, dash: "dot" } }] }, cfg);
        } catch (e) {}

        // Chart 3: Latest snapshot bar chart
        const ch3 = el("div", { id: uid + "snap", style: { width: "100%", height: "350px", marginBottom: "16px" } });
        content.appendChild(card("Latest Inventory Snapshot (mb) — Click a bar for detail", ch3));
        try {
          Plotly.newPlot(uid + "snap", [{
            x: zoneNames.map(z => z.replace(" Republic", "").replace("Greater ", "")),
            y: zoneNames.map(z => data.zones[z].latest_level / 1000),
            type: "bar",
            marker: { color: zoneNames.map((_, i) => colors[i % colors.length]) },
            text: zoneNames.map(z => (data.zones[z].latest_level / 1000).toFixed(1)),
            textposition: "outside",
            textfont: { size: 10, color: C.text },
          }], { ...ly("Level (mb)"), margin: { l: 55, r: 20, t: 25, b: 100 }, xaxis: { tickangle: -25, tickfont: { size: 10 }, gridcolor: "#1e293b" } }, cfg);
        } catch (e) {}

        // Cushing drone data
        try {
          const cushResp = await fetch("/api/kpler/cushing_drone?start_date=" + sd);
          if (cushResp.ok) {
            const cushData = await cushResp.json();
            if (cushData.data && cushData.data.length > 0) {
              const ch4 = el("div", { id: uid + "cushing", style: { width: "100%", height: "350px", marginBottom: "16px" } });
              content.appendChild(card("Cushing, OK — Drone Survey (Weekly)", ch4));
              try {
                Plotly.newPlot(uid + "cushing", [
                  { x: cushData.data.map(r => r.date), y: cushData.data.map(r => r.level_kb / 1000), name: "Level (mb)", type: "scatter", mode: "lines", line: { color: "#f59e0b", width: 2 }, fill: "tozeroy", fillcolor: "rgba(245,158,11,0.1)" },
                  { x: cushData.data.map(r => r.date), y: cushData.data.map(r => r.capacity_kb / 1000), name: "Capacity (mb)", type: "scatter", mode: "lines", line: { color: "#64748b", width: 1, dash: "dot" }, yaxis: "y" },
                ], { ...ly("mb"), legend: { orientation: "h", x: 0, y: 1.05, font: { size: 10 } } }, cfg);
              } catch (e) {}
            }
          }
        } catch (e) {}

        // Summary table
        const tblWrap = el("div", { style: { overflowX: "auto" } });
        const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12px" } });
        const thead = el("thead");
        const headRow = el("tr");
        ["Hub", "Level (mb)", "Capacity (mb)", "Fill %", "Local Supply (kbd)", "Local Demand (kbd)", "Cargoes (kbd)"].forEach(h => {
          headRow.appendChild(el("th", { style: { textAlign: h === "Hub" ? "left" : "right", padding: "8px 10px", borderBottom: "1px solid " + C.border, color: C.muted, fontSize: "10px", fontWeight: "700" } }, h));
        });
        thead.appendChild(headRow); tbl.appendChild(thead);
        const tbody = el("tbody");
        // For table data, load each zone individually to get flow metrics
        for (const zone of zoneNames) {
          const tr = el("tr", { style: { cursor: "pointer", borderBottom: "1px solid " + C.border + "40" }, onClick: () => loadZoneDetail(zone) });
          tr.onmouseenter = () => tr.style.background = "rgba(245,158,11,0.08)";
          tr.onmouseleave = () => tr.style.background = "transparent";
          const zd = data.zones[zone];
          const lvl = (zd.latest_level / 1000).toFixed(1);
          const cap = (zd.latest_capacity / 1000).toFixed(1);
          const fill = zd.latest_fill.toFixed(1) + "%";
          [zone, lvl, cap, fill, "—", "—", "—"].forEach((v, ci) => {
            tr.appendChild(el("td", { style: { textAlign: ci === 0 ? "left" : "right", padding: "7px 10px", color: C.text, fontSize: "12px" } }, v));
          });
          tbody.appendChild(tr);
        }
        tbl.appendChild(tbody);
        tblWrap.appendChild(tbl);
        content.appendChild(card("Global Inventory Summary — Click row for detail", tblWrap));

      } catch (err) {
        content.innerHTML = '<div style="text-align:center;padding:40px;color:#ef4444">Error: ' + err.message + '</div>';
      }
    }

    async function loadZoneDetail(zone) {
      content.innerHTML = '<div style="text-align:center;padding:40px;color:' + C.muted + '">Loading detail for ' + zone + '...</div>';
      const period = periodSel.value;
      const sd = startInput.value || "2025-01-01";
      try {
        const resp = await fetch("/api/kpler/inventories?zone=" + encodeURIComponent(zone) + "&period=" + period + "&start_date=" + sd + "&split=total");
        if (!resp.ok) throw new Error("HTTP " + resp.status);
        const data = await resp.json();
        content.innerHTML = "";

        // Back button
        const backBtn = el("button", { style: { background: C.card, color: C.amber, border: "1px solid " + C.border, borderRadius: "4px", padding: "6px 14px", fontSize: "12px", fontWeight: "600", cursor: "pointer", marginBottom: "16px" }, onClick: loadInventories }, "← Back to Overview");
        content.appendChild(backBtn);
        content.appendChild(el("h2", { style: { fontSize: "16px", fontWeight: "700", color: C.amber, margin: "0 0 16px 0" } }, "🛢️ " + zone + " — Inventory Detail"));

        // Summary badges
        if (data.data && data.data.length > 0) {
          const latest = data.data[data.data.length - 1];
          const badges = el("div", { style: { display: "flex", gap: "12px", flexWrap: "wrap", marginBottom: "16px" } });
          badges.appendChild(el("span", { style: { background: "rgba(245,158,11,0.15)", color: C.amber, padding: "4px 12px", borderRadius: "20px", fontSize: "12px", fontWeight: "600" } }, "Level: " + (latest.level_kb / 1000).toFixed(1) + " mb"));
          badges.appendChild(el("span", { style: { background: "rgba(99,102,241,0.15)", color: "#6366f1", padding: "4px 12px", borderRadius: "20px", fontSize: "12px", fontWeight: "600" } }, "Capacity: " + (latest.capacity_kb / 1000).toFixed(1) + " mb"));
          const fillColor = latest.fill_pct > 70 ? "#ef4444" : latest.fill_pct > 50 ? "#f59e0b" : "#10b981";
          badges.appendChild(el("span", { style: { background: `rgba(${fillColor === "#ef4444" ? "239,68,68" : fillColor === "#f59e0b" ? "245,158,11" : "16,185,129"},0.15)`, color: fillColor, padding: "4px 12px", borderRadius: "20px", fontSize: "12px", fontWeight: "600" } }, "Fill: " + latest.fill_pct.toFixed(1) + "%"));
          if (latest.cargoes_kbd) badges.appendChild(el("span", { style: { background: "rgba(6,182,212,0.15)", color: "#06b6d4", padding: "4px 12px", borderRadius: "20px", fontSize: "12px", fontWeight: "600" } }, "Cargoes: " + latest.cargoes_kbd.toFixed(1) + " kbd"));
          content.appendChild(badges);

          // Level chart
          const ch1 = el("div", { id: uid + "zl", style: { width: "100%", height: "380px", marginBottom: "16px" } });
          content.appendChild(card(zone + " — Inventory Level (mb)", ch1));
          try {
            Plotly.newPlot(uid + "zl", [
              { x: data.data.map(r => r.date), y: data.data.map(r => r.level_kb / 1000), name: "Level", type: "scatter", mode: "lines", line: { color: "#f59e0b", width: 2 }, fill: "tozeroy", fillcolor: "rgba(245,158,11,0.1)" },
              { x: data.data.map(r => r.date), y: data.data.map(r => r.capacity_kb / 1000), name: "Capacity", type: "scatter", mode: "lines", line: { color: "#64748b", width: 1, dash: "dot" } },
            ], ly("mb"), cfg);
          } catch (e) {}

          // Fill % chart
          const ch2 = el("div", { id: uid + "zf", style: { width: "100%", height: "320px", marginBottom: "16px" } });
          content.appendChild(card(zone + " — Utilization (%)", ch2));
          try {
            Plotly.newPlot(uid + "zf", [{
              x: data.data.map(r => r.date), y: data.data.map(r => r.fill_pct),
              type: "scatter", mode: "lines", line: { color: "#10b981", width: 2 },
              fill: "tozeroy", fillcolor: "rgba(16,185,129,0.1)",
            }], { ...ly("Fill %"), shapes: [{ type: "line", x0: 0, x1: 1, xref: "paper", y0: 60, y1: 60, line: { color: "#f59e0b", width: 1, dash: "dot" } }] }, cfg);
          } catch (e) {}

          // Flows chart (supply, demand, cargoes)
          const hasFlows = data.data.some(r => r.local_supply_kbd || r.local_demand_kbd || r.cargoes_kbd);
          if (hasFlows) {
            const ch3 = el("div", { id: uid + "zfl", style: { width: "100%", height: "350px", marginBottom: "16px" } });
            content.appendChild(card(zone + " — Flow Metrics (kbd)", ch3));
            try {
              Plotly.newPlot(uid + "zfl", [
                { x: data.data.map(r => r.date), y: data.data.map(r => r.local_supply_kbd), name: "Local Supply", type: "scatter", mode: "lines", line: { color: "#10b981", width: 2 } },
                { x: data.data.map(r => r.date), y: data.data.map(r => r.local_demand_kbd), name: "Local Demand", type: "scatter", mode: "lines", line: { color: "#ef4444", width: 2 } },
                { x: data.data.map(r => r.date), y: data.data.map(r => r.cargoes_kbd), name: "Net Cargoes", type: "bar", marker: { color: data.data.map(r => r.cargoes_kbd >= 0 ? "rgba(6,182,212,0.6)" : "rgba(239,68,68,0.6)") } },
              ], ly("kbd"), cfg);
            } catch (e) {}
          }

          // Data table
          const tblWrap = el("div", { style: { overflowX: "auto", maxHeight: "400px", overflowY: "auto" } });
          const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px" } });
          const th = el("tr");
          ["Date", "Level (mb)", "Capacity (mb)", "Fill %", "Supply (kbd)", "Demand (kbd)", "Cargoes (kbd)"].forEach(h => th.appendChild(el("th", { style: { textAlign: h === "Date" ? "left" : "right", padding: "6px 8px", borderBottom: "1px solid " + C.border, color: C.muted, fontSize: "10px", position: "sticky", top: 0, background: "#0f172a" } }, h)));
          tbl.appendChild(el("thead", {}, th));
          const tbody = el("tbody");
          data.data.slice().reverse().forEach(r => {
            const tr = el("tr", { style: { borderBottom: "1px solid " + C.border + "20" } });
            [r.date, (r.level_kb/1000).toFixed(1), (r.capacity_kb/1000).toFixed(1), r.fill_pct.toFixed(1)+"%", r.local_supply_kbd.toFixed(1), r.local_demand_kbd.toFixed(1), r.cargoes_kbd.toFixed(1)].forEach((v, ci) => {
              tr.appendChild(el("td", { style: { textAlign: ci === 0 ? "left" : "right", padding: "5px 8px", color: C.text, fontSize: "11px" } }, v));
            });
            tbody.appendChild(tr);
          });
          tbl.appendChild(tbody);
          tblWrap.appendChild(tbl);
          content.appendChild(card("Historical Data", tblWrap));
        }
      } catch (err) {
        content.innerHTML = '<div style="text-align:center;padding:40px;color:#ef4444">Error: ' + err.message + '</div>';
      }
    }

    async function loadGasolineStocks() {
      content.innerHTML = '<div style="text-align:center;padding:40px;color:' + C.muted + '">Loading EIA weekly gasoline stocks...</div>';
      const sd = startInput.value || "2020-01-01";
      try {
        const resp = await fetch("/api/eia_gasoline_stocks?start=" + sd);
        if (!resp.ok) throw new Error("HTTP " + resp.status);
        const data = await resp.json();
        content.innerHTML = "";

        content.appendChild(el("h3", { style: { fontSize: "14px", fontWeight: "700", color: "#10b981", margin: "0 0 12px 0" } }, "⛽ US Gasoline Stocks — EIA Weekly"));

        const products = data.products || {};
        const summary = data.summary || {};
        const paddData = data.padd_data || {};
        const latestDate = data.latest_date || "";

        // EPM0 = Total Motor Gasoline in products dict
        const totalProd = products["EPM0"];

        // Summary cards: US total + PADD breakdown
        const cardsRow = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "12px", marginBottom: "16px" } });
        const paddNames = { "U.S.": "🇺🇸 Total US", "PADD 1": "East Coast", "PADD 2": "Midwest", "PADD 3": "Gulf Coast", "PADD 4": "Rocky Mountain", "PADD 5": "West Coast" };
        const paddColorsMap = { "U.S.": "#f59e0b", "PADD 1": "#6366f1", "PADD 2": "#10b981", "PADD 3": "#ef4444", "PADD 4": "#06b6d4", "PADD 5": "#8b5cf6" };
        // US total card
        if (summary["EPM0"]) {
          const sm = summary["EPM0"];
          const cardEl = el("div", { style: { background: C.card, border: "1px solid " + C.border, borderRadius: "8px", padding: "12px" } });
          cardEl.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "4px" } }, "🇺🇸 Total US (" + latestDate + ")"));
          cardEl.appendChild(el("div", { style: { fontSize: "18px", fontWeight: "700", color: "#f59e0b" } }, (sm.latest / 1000).toFixed(1) + " mb"));
          const chgColor = sm.change >= 0 ? "#10b981" : "#ef4444";
          cardEl.appendChild(el("div", { style: { fontSize: "11px", color: chgColor, marginTop: "2px" } }, (sm.change >= 0 ? "▲ +" : "▼ ") + (sm.change / 1000).toFixed(2) + " mb w/w"));
          const avgColor = sm.diff_from_avg >= 0 ? "#10b981" : "#ef4444";
          cardEl.appendChild(el("div", { style: { fontSize: "10px", color: avgColor, marginTop: "2px" } }, "vs 5yr avg: " + (sm.diff_from_avg >= 0 ? "+" : "") + (sm.diff_from_avg / 1000).toFixed(1) + " mb (" + (sm.pct_diff_from_avg >= 0 ? "+" : "") + sm.pct_diff_from_avg.toFixed(1) + "%)"));
          cardsRow.appendChild(cardEl);
        }
        // PADD cards
        Object.keys(paddData).forEach((area, i) => {
          const pd = paddData[area];
          const cardEl = el("div", { style: { background: C.card, border: "1px solid " + C.border, borderRadius: "8px", padding: "12px" } });
          cardEl.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "4px" } }, paddNames[area] || area));
          cardEl.appendChild(el("div", { style: { fontSize: "18px", fontWeight: "700", color: paddColorsMap[area] || colors[i] } }, (pd.latest / 1000).toFixed(1) + " mb"));
          if (pd.change !== null) {
            const chgColor = pd.change >= 0 ? "#10b981" : "#ef4444";
            cardEl.appendChild(el("div", { style: { fontSize: "11px", color: chgColor, marginTop: "2px" } }, (pd.change >= 0 ? "▲ +" : "▼ ") + (pd.change / 1000).toFixed(2) + " mb w/w"));
          }
          cardsRow.appendChild(cardEl);
        });
        content.appendChild(cardsRow);

        // Chart 1: Total US Gasoline Stocks time series
        if (totalProd) {
          const ch1 = el("div", { id: uid + "gastot", style: { width: "100%", height: "380px", marginBottom: "16px" } });
          content.appendChild(card("Total US Motor Gasoline Stocks (mb)", ch1));
          try {
            Plotly.newPlot(uid + "gastot", [{
              x: totalProd.dates, y: totalProd.values.map(v => v !== null ? v / 1000 : null), name: "Total Gasoline",
              type: "scatter", mode: "lines", line: { color: "#f59e0b", width: 2 },
              fill: "tozeroy", fillcolor: "rgba(245,158,11,0.1)",
            }], ly("Stocks (mb)"), cfg);
          } catch (e) {}
        }

        // Chart 2: PADD breakdown
        const paddTraces = [];
        const paddAreas = Object.keys(paddData);
        paddAreas.forEach((area, i) => {
          const pd = paddData[area];
          if (!pd.values) return;
          paddTraces.push({
            x: pd.dates, y: pd.values.map(v => v !== null ? v / 1000 : null), name: paddNames[area] || area,
            stackgroup: "one", line: { color: paddColorsMap[area] || colors[i], width: 0 },
            fillcolor: (paddColorsMap[area] || colors[i]) + "40",
          });
        });
        if (paddTraces.length > 0) {
          const ch2 = el("div", { id: uid + "gaspadd", style: { width: "100%", height: "380px", marginBottom: "16px" } });
          content.appendChild(card("Gasoline Stocks by PADD Region (mb)", ch2));
          try { Plotly.newPlot(uid + "gaspadd", paddTraces, ly("Stocks (mb)"), cfg); } catch (e) {}
        }

        // Chart 3: Seasonal overlay (year over year)
        if (totalProd) {
          const ch3 = el("div", { id: uid + "gasseas", style: { width: "100%", height: "380px", marginBottom: "16px" } });
          content.appendChild(card("Seasonal Overlay — Total US Gasoline Stocks (mb)", ch3));
          try {
            const byYear = {};
            totalProd.dates.forEach((d, i) => {
              if (!d || totalProd.values[i] === null) return;
              const yr = d.substring(0, 4);
              if (!byYear[yr]) byYear[yr] = { dates: [], vals: [] };
              byYear[yr].dates.push(d.substring(5));
              byYear[yr].vals.push(totalProd.values[i] / 1000);
            });
            const years = Object.keys(byYear).sort();
            const traces = years.map((yr, i) => ({
              x: byYear[yr].dates, y: byYear[yr].vals, name: yr,
              mode: "lines", line: { color: colors[i % colors.length], width: yr === years[years.length - 1] ? 3 : 1.5, dash: yr === years[years.length - 1] ? "solid" : "dot" },
            }));
            Plotly.newPlot(uid + "gasseas", traces, { ...ly("Stocks (mb)"), xaxis: { title: "Week", gridcolor: "#1e293b", tickfont: { size: 10 } } }, cfg);
          } catch (e) {}
        }

        // Chart 4: Finished vs Blending Components
        const finProd = products["EPM0F"];
        const blendProd = products["EPOBG"];
        if (finProd && blendProd) {
          const ch4 = el("div", { id: uid + "gasfb", style: { width: "100%", height: "350px", marginBottom: "16px" } });
          content.appendChild(card("Finished Gasoline vs Blending Components (mb)", ch4));
          try {
            Plotly.newPlot(uid + "gasfb", [
              { x: finProd.dates, y: finProd.values.map(v => v !== null ? v / 1000 : null), name: "Finished Gasoline", type: "scatter", mode: "lines", line: { color: "#10b981", width: 2 } },
              { x: blendProd.dates, y: blendProd.values.map(v => v !== null ? v / 1000 : null), name: "Blending Components", type: "scatter", mode: "lines", line: { color: "#6366f1", width: 2 } },
            ], ly("Stocks (mb)"), cfg);
          } catch (e) {}
        }

        // Weekly change table
        if (totalProd) {
          const tblWrap = el("div", { style: { overflowX: "auto", maxHeight: "400px", overflowY: "auto" } });
          const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "11px" } });
          const th = el("tr");
          ["Date", "Total (mb)", "W/W Change (mb)", "W/W %"].forEach(h => th.appendChild(el("th", { style: { textAlign: h === "Date" ? "left" : "right", padding: "6px 8px", borderBottom: "1px solid " + C.border, color: C.muted, fontSize: "10px", position: "sticky", top: 0, background: "#0f172a" } }, h)));
          tbl.appendChild(el("thead", {}, th));
          const tbody = el("tbody");
          const vls = totalProd.values.filter(v => v !== null);
          const dts = totalProd.dates.filter((d, i) => totalProd.values[i] !== null);
          for (let i = vls.length - 1; i >= Math.max(0, vls.length - 52); i--) {
            const val = vls[i] / 1000;
            const prev = i > 0 ? vls[i - 1] / 1000 : val;
            const chg = val - prev;
            const pct = prev > 0 ? (chg / prev * 100) : 0;
            const chgColor = chg >= 0 ? "#10b981" : "#ef4444";
            const tr = el("tr", { style: { borderBottom: "1px solid " + C.border + "20" } });
            tr.appendChild(el("td", { style: { padding: "5px 8px", color: C.text } }, dts[i]));
            tr.appendChild(el("td", { style: { textAlign: "right", padding: "5px 8px", color: C.text } }, val.toFixed(1)));
            tr.appendChild(el("td", { style: { textAlign: "right", padding: "5px 8px", color: chgColor } }, (chg >= 0 ? "+" : "") + chg.toFixed(2)));
            tr.appendChild(el("td", { style: { textAlign: "right", padding: "5px 8px", color: chgColor } }, (pct >= 0 ? "+" : "") + pct.toFixed(2) + "%"));
            tbody.appendChild(tr);
          }
          tbl.appendChild(tbody);
          tblWrap.appendChild(tbl);
          content.appendChild(card("Weekly Changes (Last 52 Weeks)", tblWrap));
        }

      } catch (err) {
        content.innerHTML = '<div style="text-align:center;padding:40px;color:#ef4444">Error: ' + err.message + '</div>';
      }
    }

    loadBtn.onclick = () => { if (curInvProduct === "crude") loadInventories(); else loadGasolineStocks(); };
    loadInventories();
  }


  // ====================================================================
  // Kpler SQL Sync Tab
  // ====================================================================
  function renderKSQL(container) {
    container.innerHTML = "";

    const C2 = C; // alias

    // Header
    const hdr = el("div", { style: { marginBottom: "20px" } });
    hdr.innerHTML = `
      <h2 style="color:${C2.amber};margin:0 0 8px">🔄 Kpler → Azure SQL Sync</h2>
      <p style="color:${C2.muted};font-size:13px;margin:0">
        Push Kpler API data to your Azure SQL database (<b>SQL-D-sd027-Analytical-Data</b>). 
        Click the button below to pull fresh data from all Kpler resources and write to 20 <code>dbo.Kpler_*</code> tables.
      </p>
    `;
    container.appendChild(hdr);

    // Status section
    const statusBox = el("div", { style: { background: C2.card, border: "1px solid " + C2.border, borderRadius: "8px", padding: "16px", marginBottom: "20px" } });
    statusBox.innerHTML = '<p style="color:' + C2.muted + ';margin:0">Loading sync status...</p>';
    container.appendChild(statusBox);

    // Sync button
    const syncBtnRow = el("div", { style: { display: "flex", gap: "12px", marginBottom: "20px", flexWrap: "wrap" } });

    const syncAllBtn = el("button", {
      style: { background: "linear-gradient(135deg, #059669, #10b981)", color: "#fff", border: "none", borderRadius: "8px", padding: "14px 28px", cursor: "pointer", fontWeight: "700", fontSize: "14px", display: "flex", alignItems: "center", gap: "8px" },
      onClick: () => runSync(null)
    });
    syncAllBtn.textContent = "🔄 Sync ALL Kpler Tables to SQL";
    syncBtnRow.appendChild(syncAllBtn);

    // Individual table buttons
    const tableGroups = [
      { name: "Kpler_Flows", label: "Flows" },
      { name: "Kpler_Trades", label: "Trades" },
      { name: "Kpler_Inventories", label: "Inventories" },
      { name: "Kpler_Fixtures", label: "Fixtures" },
      { name: "Kpler_PortCalls", label: "Port Calls" },
      { name: "Kpler_STS", label: "STS" },
      { name: "Kpler_CongestionSeries", label: "Congestion" },
      { name: "Kpler_FleetMetrics", label: "Fleet" },
      { name: "Kpler_CushingDrone", label: "Cushing" },
      { name: "Kpler_TankLevels", label: "Tanks" },
      { name: "Kpler_Ref", label: "Reference" },
    ];

    tableGroups.forEach(tg => {
      const btn = el("button", {
        style: { background: C2.card, color: C2.text, border: "1px solid " + C2.border, borderRadius: "6px", padding: "8px 16px", cursor: "pointer", fontSize: "12px" },
        onClick: () => runSync(tg.name)
      });
      btn.textContent = "↻ " + tg.label;
      syncBtnRow.appendChild(btn);
    });

    container.appendChild(syncBtnRow);

    // Log / results area
    const logArea = el("div", { style: { background: "#0d1117", border: "1px solid " + C2.border, borderRadius: "8px", padding: "16px", fontFamily: "monospace", fontSize: "12px", color: "#c9d1d9", maxHeight: "400px", overflowY: "auto", whiteSpace: "pre-wrap" } });
    logArea.textContent = "Ready. Click a sync button to start.\n";
    container.appendChild(logArea);

    // Tables reference
    const refBox = el("div", { style: { background: C2.card, border: "1px solid " + C2.border, borderRadius: "8px", padding: "16px", marginTop: "20px" } });
    refBox.innerHTML = `
      <h3 style="color:${C2.amber};margin:0 0 12px;font-size:14px">📋 Tables Created in Azure SQL</h3>
      <table style="width:100%;border-collapse:collapse;font-size:12px">
        <tr style="border-bottom:1px solid ${C2.border}">
          <th style="text-align:left;padding:6px;color:${C2.muted}">Table</th>
          <th style="text-align:left;padding:6px;color:${C2.muted}">Source</th>
          <th style="text-align:left;padding:6px;color:${C2.muted}">Description</th>
          <th style="text-align:left;padding:6px;color:${C2.muted}">Update</th>
        </tr>
        <tr style="border-bottom:1px solid ${C2.border}"><td style="padding:6px;color:${C2.text}">Kpler_Flows</td><td style="padding:6px;color:${C2.muted}">Flows API</td><td style="padding:6px;color:${C2.muted}">Weekly product flows by country pair (Crude, Gasoline, Naphtha, Gasoil)</td><td style="padding:6px;color:${C2.muted}">Weekly</td></tr>
        <tr style="border-bottom:1px solid ${C2.border}"><td style="padding:6px;color:${C2.text}">Kpler_Trades</td><td style="padding:6px;color:${C2.muted}">Trades API</td><td style="padding:6px;color:${C2.muted}">Individual cargo movements with vessel, buyer/seller, grade, price</td><td style="padding:6px;color:${C2.muted}">Daily</td></tr>
        <tr style="border-bottom:1px solid ${C2.border}"><td style="padding:6px;color:${C2.text}">Kpler_Inventories</td><td style="padding:6px;color:${C2.muted}">Inventories API</td><td style="padding:6px;color:${C2.muted}">Satellite-tracked crude storage (US, China, ARA, Japan, India, etc.)</td><td style="padding:6px;color:${C2.muted}">Weekly</td></tr>
        <tr style="border-bottom:1px solid ${C2.border}"><td style="padding:6px;color:${C2.text}">Kpler_FleetMetrics</td><td style="padding:6px;color:${C2.muted}">Fleet API</td><td style="padding:6px;color:${C2.muted}">Floating storage + loaded vessels by zone</td><td style="padding:6px;color:${C2.muted}">Weekly</td></tr>
        <tr style="border-bottom:1px solid ${C2.border}"><td style="padding:6px;color:${C2.text}">Kpler_PortCalls</td><td style="padding:6px;color:${C2.muted}">PortCalls API</td><td style="padding:6px;color:${C2.muted}">Vessel arrivals/departures at key ports</td><td style="padding:6px;color:${C2.muted}">Daily</td></tr>
        <tr style="border-bottom:1px solid ${C2.border}"><td style="padding:6px;color:${C2.text}">Kpler_CongestionSeries</td><td style="padding:6px;color:${C2.muted}">Congestion API</td><td style="padding:6px;color:${C2.muted}">Vessel waiting counts, DWT, duration by port</td><td style="padding:6px;color:${C2.muted}">Weekly</td></tr>
        <tr style="border-bottom:1px solid ${C2.border}"><td style="padding:6px;color:${C2.text}">Kpler_Fixtures</td><td style="padding:6px;color:${C2.muted}">Fixtures API</td><td style="padding:6px;color:${C2.muted}">Chartering fixtures with rates, charterer, owner</td><td style="padding:6px;color:${C2.muted}">Daily</td></tr>
        <tr style="border-bottom:1px solid ${C2.border}"><td style="padding:6px;color:${C2.text}">Kpler_STS</td><td style="padding:6px;color:${C2.muted}">STS API</td><td style="padding:6px;color:${C2.muted}">Ship-to-ship transfer events</td><td style="padding:6px;color:${C2.muted}">Weekly</td></tr>
        <tr style="border-bottom:1px solid ${C2.border}"><td style="padding:6px;color:${C2.text}">Kpler_CushingDrone</td><td style="padding:6px;color:${C2.muted}">Drone API</td><td style="padding:6px;color:${C2.muted}">Cushing OK weekly drone/satellite survey</td><td style="padding:6px;color:${C2.muted}">Weekly</td></tr>
        <tr style="border-bottom:1px solid ${C2.border}"><td style="padding:6px;color:${C2.text}">Kpler_TankLevels</td><td style="padding:6px;color:${C2.muted}">Tank API</td><td style="padding:6px;color:${C2.muted}">Individual tank fill levels (US, last 30 days)</td><td style="padding:6px;color:${C2.muted}">Monthly</td></tr>
        <tr><td style="padding:6px;color:${C2.text}">Kpler_Zones/Products/Vessels/Players</td><td style="padding:6px;color:${C2.muted}">Reference</td><td style="padding:6px;color:${C2.muted}">Reference data: zones, products, vessels, traders</td><td style="padding:6px;color:${C2.muted}">Monthly</td></tr>
      </table>
    `;
    container.appendChild(refBox);

    // Load status
    async function loadStatus() {
      try {
        const r = await fetch("/api/kpler/sync_status");
        const d = await r.json();
        if (d.error) {
          statusBox.innerHTML = '<p style="color:#ef4444;margin:0">⚠️ ' + d.error + '</p>';
          return;
        }
        if (!d.configured) {
          statusBox.innerHTML = '<p style="color:#f59e0b;margin:0">⚠️ Azure SQL not configured. Set env vars: AZURE_SQL_SERVER, AZURE_SQL_DATABASE, AZURE_SQL_USERNAME, AZURE_SQL_PASSWORD</p>';
          return;
        }
        let html = '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><span style="color:' + C2.text + ';font-weight:600">📡 Connected to: ' + d.server + '</span><span style="color:#10b981;font-size:12px">● Connected</span></div>';
        if (d.last_syncs && d.last_syncs.length > 0) {
          html += '<table style="width:100%;border-collapse:collapse;font-size:11px">';
          html += '<tr style="border-bottom:1px solid ' + C2.border + '"><th style="text-align:left;padding:4px;color:' + C2.muted + '">Table</th><th style="padding:4px;color:' + C2.muted + '">Rows</th><th style="padding:4px;color:' + C2.muted + '">Status</th><th style="padding:4px;color:' + C2.muted + '">Last Sync</th></tr>';
          d.last_syncs.forEach(s => {
            const color = s.status === "success" ? "#10b981" : "#ef4444";
            html += '<tr style="border-bottom:1px solid ' + C2.border + '"><td style="padding:4px;color:' + C2.text + '">' + s.table + '</td><td style="padding:4px;color:' + C2.muted + ';text-align:center">' + (s.rows || 0) + '</td><td style="padding:4px;color:' + color + ';text-align:center">' + s.status + '</td><td style="padding:4px;color:' + C2.muted + '">' + (s.sync_end || '-') + '</td></tr>';
          });
          html += '</table>';
        } else {
          html += '<p style="color:' + C2.muted + ';margin:0;font-size:12px">No sync history yet. Click "Sync ALL" to start.</p>';
        }
        statusBox.innerHTML = html;
      } catch (e) {
        statusBox.innerHTML = '<p style="color:#ef4444;margin:0">Error checking status: ' + e.message + '</p>';
      }
    }

    async function runSync(tableName) {
      logArea.textContent = "";
      const label = tableName ? tableName : "ALL TABLES";
      logArea.textContent += "⏳ Starting sync: " + label + "...\n";
      logArea.textContent += "   This may take 2-5 minutes. Pulling from Kpler API and writing to Azure SQL...\n\n";

      syncAllBtn.disabled = true;
      syncAllBtn.style.opacity = "0.5";
      syncAllBtn.textContent = "⏳ Syncing...";

      try {
        const url = tableName
          ? "/api/kpler/sync_sql?tables=" + encodeURIComponent(tableName)
          : "/api/kpler/sync_sql";
        const r = await fetch(url, { method: "POST" });
        const d = await r.json();

        if (d.error) {
          logArea.textContent += "❌ ERROR: " + d.error + "\n";
          if (d.traceback) logArea.textContent += "\n" + d.traceback + "\n";
        } else {
          logArea.textContent += "✅ Sync completed: " + d.status + "\n";
          logArea.textContent += "   Synced at: " + d.synced_at + "\n\n";
          if (d.tables) {
            Object.entries(d.tables).forEach(([table, info]) => {
              const icon = info.status === "success" ? "✅" : "❌";
              logArea.textContent += "   " + icon + " " + table + ": " + info.status;
              if (info.rows !== undefined) logArea.textContent += " (" + info.rows + " rows)";
              if (info.error) logArea.textContent += " — " + info.error;
              logArea.textContent += "\n";
            });
          }
        }
      } catch (e) {
        logArea.textContent += "❌ Network error: " + e.message + "\n";
      }

      syncAllBtn.disabled = false;
      syncAllBtn.style.opacity = "1";
      syncAllBtn.textContent = "🔄 Sync ALL Kpler Tables to SQL";
      loadStatus();
    }

    loadStatus();
  }


  // ========== REFINERY MARGINS (seasonal %rank method) ==========
  async function renderMargins(box) {
    box.innerHTML = '<div style="color:#94a3b8;padding:40px;text-align:center;">Loading refinery margins…</div>';
    let data;
    try {
      const r = await fetch("/api/margins");
      data = await r.json();
      if (data.error) throw new Error(data.error);
    } catch (e) {
      box.innerHTML = `<div style="color:#ef4444;padding:30px;">Failed to load margins: ${e.message}</div>`;
      return;
    }
    await new Promise(res => loadPlotly(res));
    box.innerHTML = "";

    const rankColor = (r) => {
      if (r == null) return C.muted;
      if (r >= 90) return C.red;
      if (r <= 10) return C.green;
      if (r >= 75) return "#fb923c";
      if (r <= 25) return "#4ade80";
      return C.text;
    };
    const sigColor = (s) => s === "BUY" ? C.green : s === "SELL" ? C.red : C.muted;
    const seasonBadge = (s) => s === "WINTER"
      ? el("span", { style: { color: C.cyan, fontSize: "10px", fontWeight: "700" } }, "❄ WINTER")
      : el("span", { style: { color: C.amber, fontSize: "10px", fontWeight: "700" } }, "☀ SUMMER");

    // Header
    box.appendChild(el("div", { style: { fontSize: "16px", fontWeight: "800", color: C.amber, marginBottom: "3px" } },
      "📈 REFINERY MARGINS — Seasonal %Rank Model"));
    box.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "4px" } },
      `Weekly cracking/hydroskimming/coking margins ($/bbl) · ${data.start_date} → ${data.as_of} · ${data.n_weeks} weeks · 4 regions`));
    box.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginBottom: "14px" } },
      `Method: ${data.season_definition}. Seasonal %Rank compares the latest margin only against the same grade-season history. Signal: BUY < 10th pctile, SELL > 90th pctile.`));

    // Signal summary
    const buys = data.margins.filter(m => m.signal === "BUY").length;
    const sells = data.margins.filter(m => m.signal === "SELL").length;
    const neutrals = data.margins.filter(m => m.signal === "NEUTRAL").length;
    box.appendChild(card("Signal Summary", statRow([
      ["Total Margins", data.margins.length, C.text],
      ["🟢 BUY (cheap)", buys, C.green],
      ["🔴 SELL (rich)", sells, C.red],
      ["⚪ Neutral", neutrals, C.muted],
      ["Current Season", data.margins[0] ? data.margins[0].season : "-", C.amber],
    ])));

    // Dashboard table
    const tbl = el("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: "12px" } });
    const thead = el("thead");
    const hr = el("tr", { style: { borderBottom: `2px solid ${C.border}` } });
    ["Region", "Margin", "Latest $/bbl", "Season", "%Rank Seasonal", "%Rank All-Time", "Signal", "Trend", "Z-Score", "Winter Med", "Summer Med"].forEach((h, i) => {
      hr.appendChild(el("th", { style: { textAlign: i < 2 ? "left" : "right", padding: "8px 10px", color: C.amber, fontSize: "10px", textTransform: "uppercase", whiteSpace: "nowrap" } }, h));
    });
    thead.appendChild(hr);
    tbl.appendChild(thead);
    const tbody = el("tbody");
    let lastRegion = null;
    data.margins.forEach(m => {
      const tr = el("tr", { style: { borderBottom: `1px solid ${C.border}`, cursor: "pointer" }, onClick: () => showDetail(m.key) });
      tr.addEventListener("mouseenter", () => tr.style.background = "#1e293b");
      tr.addEventListener("mouseleave", () => tr.style.background = "transparent");
      const regCell = el("td", { style: { padding: "7px 10px", color: C.muted, fontSize: "11px", whiteSpace: "nowrap" } }, m.region === lastRegion ? "" : m.region);
      lastRegion = m.region;
      tr.appendChild(regCell);
      tr.appendChild(el("td", { style: { padding: "7px 10px", color: C.text, fontWeight: "600", whiteSpace: "nowrap" } }, m.name));
      tr.appendChild(el("td", { style: { padding: "7px 10px", textAlign: "right", color: C.text, fontWeight: "700" } }, m.latest.toFixed(2)));
      const sc = el("td", { style: { padding: "7px 10px", textAlign: "right" } }); sc.appendChild(seasonBadge(m.season)); tr.appendChild(sc);
      tr.appendChild(el("td", { style: { padding: "7px 10px", textAlign: "right", color: rankColor(m.rank_seasonal), fontWeight: "700" } }, m.rank_seasonal == null ? "—" : m.rank_seasonal + "%"));
      tr.appendChild(el("td", { style: { padding: "7px 10px", textAlign: "right", color: rankColor(m.rank_all) } }, m.rank_all == null ? "—" : m.rank_all + "%"));
      tr.appendChild(el("td", { style: { padding: "7px 10px", textAlign: "right", color: sigColor(m.signal), fontWeight: "800" } }, m.signal));
      tr.appendChild(el("td", { style: { padding: "7px 10px", textAlign: "right", color: m.trend === "RISING" ? C.green : C.red } }, m.trend === "RISING" ? "▲ RISING" : "▼ FALLING"));
      tr.appendChild(el("td", { style: { padding: "7px 10px", textAlign: "right", color: Math.abs(m.zscore || 0) >= 2 ? C.amber : C.text } }, m.zscore == null ? "—" : m.zscore.toFixed(2)));
      tr.appendChild(el("td", { style: { padding: "7px 10px", textAlign: "right", color: C.muted } }, m.winter_median == null ? "—" : m.winter_median.toFixed(1)));
      tr.appendChild(el("td", { style: { padding: "7px 10px", textAlign: "right", color: C.muted } }, m.summer_median == null ? "—" : m.summer_median.toFixed(1)));
      tbody.appendChild(tr);
    });
    tbl.appendChild(tbody);
    box.appendChild(card("Margins Dashboard — click a row for detail charts", tbl));

    // Detail area
    const detail = el("div", { id: "margins-detail" });
    box.appendChild(detail);

    function showDetail(key) {
      const m = data.margins.find(x => x.key === key);
      if (!m) return;
      detail.innerHTML = "";
      detail.appendChild(el("div", { style: { fontSize: "14px", fontWeight: "800", color: C.amber, margin: "10px 0 6px" } },
        `${m.region} — ${m.name}`));

      // Stats row
      detail.appendChild(card(null, statRow([
        ["Latest", m.latest.toFixed(2) + " $/bbl", C.text],
        ["Seasonal %Rank", (m.rank_seasonal ?? "—") + "%", rankColor(m.rank_seasonal)],
        ["Signal", m.signal, sigColor(m.signal)],
        ["4wk MA", m.ma4.toFixed(2), C.text],
        ["13wk MA", m.ma13.toFixed(2), C.text],
        ["52wk MA", m.ma52.toFixed(2), C.text],
      ])));
      detail.appendChild(card(null, statRow([
        ["Min", m.stats.min.toFixed(2), C.red],
        ["Median", m.stats.median.toFixed(2), C.text],
        ["Avg", m.stats.avg.toFixed(2), C.text],
        ["Max", m.stats.max.toFixed(2), C.green],
        ["Std Dev", m.stats.stdev.toFixed(2), C.muted],
        ["Z-Score", (m.zscore ?? "—"), C.amber],
      ])));

      // Chart 1: time series + MAs
      const c1 = el("div", { id: "mg-ts", style: { width: "100%", height: "420px" } });
      detail.appendChild(card("Margin History with Moving Averages ($/bbl)", c1));
      const dts = m.series_dates, vs = m.series_values;
      const roll = (n) => vs.map((_, i) => {
        const s = Math.max(0, i - n + 1); const seg = vs.slice(s, i + 1);
        return seg.reduce((a, b) => a + b, 0) / seg.length;
      });
      Plotly.newPlot("mg-ts", [
        { x: dts, y: vs, name: "Weekly Margin", line: { color: C.cyan, width: 1.5 } },
        { x: dts, y: roll(4), name: "4-Week MA", line: { color: C.amber, width: 2 } },
        { x: dts, y: roll(13), name: "13-Week MA", line: { color: C.purple, width: 2 } },
      ], { ...plotLayout, height: 420,
        yaxis: { ...plotLayout.yaxis, title: { text: "$/bbl", font: { size: 12 } } },
        shapes: [
          { type: "line", x0: dts[0], x1: dts[dts.length - 1], y0: m.winter_median, y1: m.winter_median, line: { color: C.blue, width: 1, dash: "dot" } },
          { type: "line", x0: dts[0], x1: dts[dts.length - 1], y0: m.summer_median, y1: m.summer_median, line: { color: "#f97316", width: 1, dash: "dot" } },
        ],
      }, { responsive: true });

      // Chart 2: seasonal distribution (winter vs summer) with current marker
      const c2 = el("div", { id: "mg-dist", style: { width: "100%", height: "380px" } });
      detail.appendChild(card(`Seasonal Distribution — where the latest margin sits (current season: ${m.season})`, c2));
      const winterVals = [], summerVals = [];
      m.series_values.forEach((v, i) => { (m.series_seasons[i] === "WINTER" ? winterVals : summerVals).push(v); });
      Plotly.newPlot("mg-dist", [
        { x: winterVals, type: "histogram", name: "❄ Winter (Sep–Feb)", opacity: 0.6, marker: { color: C.blue }, nbinsx: 40 },
        { x: summerVals, type: "histogram", name: "☀ Summer (Mar–Aug)", opacity: 0.6, marker: { color: "#f97316" }, nbinsx: 40 },
      ], { ...plotLayout, height: 380, barmode: "overlay",
        xaxis: { ...plotLayout.xaxis, title: { text: "Margin $/bbl", font: { size: 12 } } },
        yaxis: { ...plotLayout.yaxis, title: { text: "Weeks (count)", font: { size: 12 } } },
        shapes: [{ type: "line", x0: m.latest, x1: m.latest, y0: 0, y1: 1, yref: "paper", line: { color: C.green, width: 2.5 } }],
        annotations: [{ x: m.latest, y: 1, yref: "paper", text: `Latest ${m.latest.toFixed(1)}`, showarrow: false, font: { color: C.green, size: 11 }, bgcolor: "rgba(0,0,0,0.5)" }],
      }, { responsive: true });

      detail.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    // Auto-open first margin
    if (data.margins.length) showDetail(data.margins[0].key);
  }


  function inject() {
    if (injected) return;
    injected = true;

    // ─── SIGNAL OCEAN TAB (/api/signal/*) — DPP Aframax/Suezmax/VLCC strait passages ───
    async function renderDated(box) {
      box.innerHTML = "";
      const st = { unit: "c", dubMonth: null, d: null };
      const L = (extra) => { const b = JSON.parse(JSON.stringify(plotLayout)); return Object.assign(b, extra || {}); };
      const AX = (o) => Object.assign({ gridcolor: "#1e293b", tickfont: { size: 11 }, zerolinecolor: "#334155" }, o || {});
      const cfg = { displaylogo: false, responsive: true, modeBarButtonsToRemove: ["lasso2d", "select2d"] };
      const u = (v) => v == null ? null : (st.unit === "c" ? v : v / 100);
      const fv = (v, dp) => v == null ? "—" : (st.unit === "c" ? (v >= 0 ? "+" : "") + v.toFixed(dp == null ? 0 : dp) + "c" : (v >= 0 ? "+" : "") + (v / 100).toFixed(2));
      const uLbl = () => st.unit === "c" ? "cents/bbl" : "$/bbl";
      const SEV = { high: C.red, med: "#fb923c", low: C.gold, info: C.cyan };
      const esc = s => String(s == null ? "" : s).replace(/</g, "&lt;");

      const hdr = el("div", { style: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: "14px", flexWrap: "wrap", gap: "10px" } });
      const hl = el("div", {});
      hl.appendChild(el("div", { style: { fontSize: "20px", fontWeight: "800", color: C.amber } }, "⚖️ Dated Brent — CFD curve, per-cargo X, DFL & divergence"));
      const sub = el("div", { style: { fontSize: "12px", color: C.muted, marginTop: "3px" } }, "loading…");
      hl.appendChild(sub);
      hdr.appendChild(hl);
      const hr = el("div", { style: { display: "flex", gap: "8px", alignItems: "center" } });
      const unitBox = el("div", { style: { display: "flex", gap: "4px" } });
      const fileIn = el("input", { type: "file", accept: ".xlsx", style: { display: "none" } });
      const upBtn = el("button", { style: { background: "transparent", color: C.text, border: `1px solid ${C.border}`, borderRadius: "8px", padding: "6px 12px", cursor: "pointer", fontSize: "11.5px", fontWeight: "700" }, onClick: () => fileIn.click() }, "⬆ Upload new version (.xlsx)");
      fileIn.addEventListener("change", async () => {
        if (!fileIn.files.length) return;
        upBtn.textContent = "Uploading…";
        const fd = new FormData(); fd.append("file", fileIn.files[0]);
        const r = await fetch("/api/dated/upload", { method: "POST", body: fd, credentials: "same-origin" });
        const j = await r.json().catch(() => ({}));
        upBtn.textContent = "⬆ Upload new version (.xlsx)";
        if (!r.ok) { alert(j.detail || "Upload failed"); return; }
        load();
      });
      hr.appendChild(unitBox); hr.appendChild(upBtn); hr.appendChild(fileIn);
      hdr.appendChild(hr);
      box.appendChild(hdr);
      const body = el("div", {});
      box.appendChild(body);

      function pill(label, active, onClick) {
        return el("button", { style: { background: active ? C.amber : "transparent", color: active ? "#05070e" : C.text, border: `1px solid ${active ? C.amber : C.border}`, borderRadius: "999px", padding: "5px 12px", cursor: "pointer", fontSize: "11.5px", fontWeight: "700" }, onClick }, label);
      }
      function renderUnits() {
        unitBox.innerHTML = "";
        [["c", "¢"], ["$", "$/bbl"]].forEach(([k, l]) => unitBox.appendChild(pill(l, st.unit === k, () => { st.unit = k; renderUnits(); draw(); })));
      }
      function kpi(title, value, subtxt, color) {
        const k = el("div", { style: { background: C.card, border: `1px solid ${C.border}`, borderLeft: `3px solid ${color || C.amber}`, borderRadius: "10px", padding: "10px 12px" } });
        k.appendChild(el("div", { style: { fontSize: "10.5px", color: C.muted, fontWeight: "700", letterSpacing: ".5px", textTransform: "uppercase" } }, title));
        k.appendChild(el("div", { style: { fontSize: "20px", fontWeight: "800", color: C.text, marginTop: "4px" } }, value));
        if (subtxt) k.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginTop: "2px" } }, subtxt));
        return k;
      }
      function table(cols, rows) {
        let h = `<table style="border-collapse:collapse;font-size:11.5px;white-space:nowrap;width:100%"><thead><tr>` + cols.map(c => `<th style="padding:6px 8px;text-align:${c.num ? "right" : "left"};color:${C.amber};border-bottom:1px solid ${C.border}">${c.h}</th>`).join("") + `</tr></thead><tbody>`;
        rows.forEach(r => { h += `<tr${r._dim ? ' style="opacity:.5"' : ""}>` + cols.map(c => { const v = c.f(r); return `<td style="padding:4px 8px;border-bottom:1px solid #111827;color:${c.color ? c.color(r) : C.text};text-align:${c.num ? "right" : "left"}">${v == null || v === "" ? "<span style='color:#334155'>—</span>" : v}</td>`; }).join("") + `</tr>`; });
        const w = el("div", { style: { overflow: "auto" } }); w.innerHTML = h + "</tbody></table>"; return w;
      }
      const note = (t) => el("div", { style: { fontSize: "11px", color: C.muted, marginTop: "8px", lineHeight: "1.5" } }, t);
      const plotDiv = (id, h) => el("div", { id, style: { height: (h || 380) + "px" } });
      const grid2 = () => el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" } });
      const rc = (v) => v == null ? C.muted : (v > 0 ? C.red : C.green);

      async function load() {
        body.innerHTML = `<div style="color:${C.muted};padding:30px;text-align:center">Reading Dated workbook…</div>`;
        let d;
        try { const r = await fetch("/api/dated/model", { credentials: "same-origin" }); d = await r.json(); } catch (e) { d = { loaded: false, error: String(e) }; }
        if (!d.loaded) { body.innerHTML = ""; body.appendChild(card("No Dated workbook", (d.error || "") + " Upload the per-cargo X workbook (.xlsx) with the button above.")); sub.textContent = "no workbook"; return; }
        st.d = d;
        sub.textContent = `Workbook ${d.version} · run as-of ${d.asof} · all values vs ${d.basis} unless stated · grid ${d.grid_start} → ${d.grid_end} · uploaded ${d.file_mtime.slice(0, 16).replace("T", " ")} UTC · source workbook marked AI-generated, recomputed and audited here`;
        draw();
      }

      function draw() {
        const d = st.d; if (!d) return;
        body.innerHTML = "";
        const dflBy = {}; d.dfl.forEach(r => dflBy[r.month] = r);
        const divDec = d.divergence[0];
        const front = d.weeks.find(w => w.contains_asof) || d.weeks[0];
        const nHigh = d.findings.filter(f => f.sev === "high").length;

        // KPI strip
        const k = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: "10px", marginBottom: "14px" } });
        d.dfl.slice(0, 3).forEach(r => k.appendChild(kpi(`${r.month} DFL (vs ${r.front_line})`, r.quoted == null ? "—" : fv(r.quoted), `curve-implied ${fv(r.implied)} · ${r.fitted ? "fitted (solve constraint)" : (r.rich == null ? "" : (r.rich > 0 ? "quote " + fv(r.rich) + " rich" : "quote " + fv(-r.rich) + " cheap"))}`, r.fitted ? C.muted : rc(r.rich))));
        k.appendChild(kpi(`CFD ${front.start.slice(5)} → ${front.end.slice(5)}`, fv(front.level), "current week, vs Dec futures (chained level)", C.cyan));
        k.appendChild(kpi(`${divDec.month} divergence`, fv(divDec.divergence), `BFOE ${fv(divDec.bfoe)} − avg Dated ${fv(divDec.avg_dated)} · ${divDec.coverage} days`, divDec.divergence < 0 ? C.red : C.green));
        k.appendChild(kpi("Audit flags", `${nHigh} high / ${d.findings.length}`, "see Workbook audit below", nHigh ? C.red : C.green));
        body.appendChild(k);

        // 1. Dated curve
        const c1 = card("1 · Dated CFD curve vs " + d.basis + " — step (weekly CFDs) vs smooth daily (KKT) with BFOE membrane", plotDiv("dt-curve", 440));
        c1.appendChild(note("Stepped amber = weekly CFD levels chained from the frozen front week through the rolls. Smooth cyan = workbook daily KKT solve. Purple = BFOE month value on the same basis (futures + EFP) across its Dated universe (11th M-1 → 10th M): the membrane says Dated should sit at or below it. Red dots = days where Dated is above its BFOE. Shaded = realized (before as-of). × = English bank holidays, which Platts does not assess and which are excluded from all averages here."));
        body.appendChild(c1);

        // 2. ladder + roll
        const g2 = grid2();
        const c2 = card("2 · Weekly CFD ladder & rolls", plotDiv("dt-ladder", 340));
        c2.appendChild(note("Bars = weekly CFD level vs Dec futures, line = roll to next week (right axis). A red-outlined bar means the smooth curve's weekly average does not tie to the step."));
        const c3 = card("3 · Divergence by BFOE month (BFOE − avg Dated in universe)", plotDiv("dt-div", 340));
        c3.appendChild(note("Divergence should be ≥ 0 (membrane). Faded bars = universe not fully covered by the grid; that number is indicative only. Feb/Mar use the Jan EFP as a placeholder."));
        g2.appendChild(c2); g2.appendChild(c3); body.appendChild(g2);

        // 4. per-cargo
        const c4 = card("4 · Per-cargo X — Forties B/L cargoes (vs Dec BFOE)", plotDiv("dt-cargo", 380));
        c4.appendChild(table([
          { h: "Cargo", f: r => r.cargo }, { h: "B/L", f: r => r.bl },
          { h: "Contract window (±5d)", f: r => `${r.win_start.slice(5)} → ${r.win_end.slice(5)} · ${r.n_quotes}q` },
          { h: "Window avg CFD", num: 1, f: r => fv(r.avg_cal, 1) },
          { h: "X = EFP − avg", num: 1, f: r => fv(r.x, 1), color: r => r.x < 0 ? C.red : C.green },
          { h: `X bid / offer (±${d.inputs.half_spread}c)`, num: 1, f: r => `${fv(r.x_bid)} / ${fv(r.x_offer)}` },
          { h: "Cargo vs Dec futs", num: 1, f: r => fv(r.prem_dec, 1) },
          { h: "2-1-2 avg (5 quotes)", num: 1, f: r => fv(r.avg_5q, 1) },
          { h: "Natural Platts window", f: r => r.nat_from ? `${r.nat_from.slice(5)} → ${r.nat_to.slice(5)}` : "" },
          { h: "Natural avg", num: 1, f: r => fv(r.avg_natural, 0) },
          { h: "B/L-pricing time spread", num: 1, f: r => fv(r.pricing_value, 0), color: () => C.gold },
        ], d.cargoes));
        c4.appendChild(note("X (workbook definition) = Dec EFP − average Dated CFD over B/L ±5 calendar days = Dec BFOE − cargo Dated. Negative X = cargo prices OVER Dec BFOE (front of Nov), positive = under. This is the cargo vs DEC BFOE, not vs Nov BFOE (that would need the Nov/Dec cash BFOE spread). Bid/offer is a flat desk haircut, not a quote. 'Natural Platts window' = assessment dates 10–30 days before B/L, when the cargo sits in the Dated basket; the gap to the contract window is the time-spread embedded in B/L pricing. Holidays excluded."));
        body.appendChild(c4);

        // 5. DFL
        const g5 = grid2();
        const c5 = card("5 · DFL: quoted vs curve-implied vs 1/3–2/3 skeleton", plotDiv("dt-dfl", 360));
        c5.appendChild(note("Curve-implied = avg smooth Dated in the calendar month (business days, no holidays) + futures spreads to the front line (Oct→Dec, Nov→Jan, Dec→Feb, Jan→Mar). Skeleton = 1/3 S(M/M+2) + 2/3 S(M+1/M+2) from ICE spreads; skeleton − quoted ≈ weighted divergence + EFP terms. Hatched = month fitted by the solve (not a check) or incomplete grid."));
        const c6 = card("DFL / DTD check table", null);
        c6.appendChild(table([
          { h: "Month", f: r => r.month }, { h: "Front line", f: r => r.front_line },
          { h: "Quoted", num: 1, f: r => fv(r.quoted) }, { h: "Curve-implied", num: 1, f: r => fv(r.implied, 1) },
          { h: "Quote − curve", num: 1, f: r => r.fitted ? "fitted" : fv(r.rich, 1), color: r => r.fitted ? C.muted : rc(r.rich) },
          { h: "Skeleton", num: 1, f: r => fv(r.skeleton, 1) }, { h: "Skel − quoted", num: 1, f: r => fv(r.skel_resid, 1) },
          { h: "Days", num: 1, f: r => r.coverage, color: r => r.complete ? C.text : C.red },
        ], d.dfl));
        c6.appendChild(el("div", { style: { height: "12px" } }));
        c6.appendChild(table([
          { h: "DTD spread", f: r => r.name }, { h: "Quoted", num: 1, f: r => fv(r.quoted) },
          { h: "Identity (DFL₁ − DFL₂ + front spread)", num: 1, f: r => fv(r.identity, 1) },
          { h: "Curve (avg₁ − avg₂)", num: 1, f: r => fv(r.curve, 1) },
          { h: "Quote − curve", num: 1, f: r => fv(r.quoted == null ? null : r.quoted - r.curve, 1), color: r => rc(r.quoted == null ? null : r.quoted - r.curve) },
        ], d.dtd));
        c6.appendChild(note("Red = quote richer than the curve stack (curve says sell it), green = cheaper. Bal-month uses as-of → month-end."));
        g5.appendChild(c5); g5.appendChild(c6); body.appendChild(g5);

        // 6. Brent–Dubai
        if (d.dubai && d.dubai.snapshots.length) {
          const months = Object.keys(d.dubai.series.bd || {});
          if (!st.dubMonth || !months.includes(st.dubMonth)) st.dubMonth = months.find(m => (d.dubai.series.bd[m] || []).slice(-1)[0] != null) || months[0];
          const c7 = card("6 · Brent–Dubai complex across snapshots ($/bbl)", null);
          const mp = el("div", { style: { display: "flex", gap: "6px", marginBottom: "8px", flexWrap: "wrap" } });
          months.forEach(m => mp.appendChild(pill(m, st.dubMonth === m, () => { st.dubMonth = m; draw(); })));
          c7.appendChild(mp); c7.appendChild(plotDiv("dt-dub", 360));
          const g7 = grid2();
          const tri = d.dubai.efs_bd_dub.map(r => Object.assign({ _dim: (r.bd_month < "Oct" && r.bd_month.startsWith("Sep")) }, r));
          const idMax = {};
          d.dubai.identity.forEach(r => { idMax[r.snap] = Math.max(idMax[r.snap] || 0, Math.abs(r.err)); });
          const left = el("div", {});
          left.appendChild(el("div", { style: { fontSize: "11px", fontWeight: "700", color: C.amber, margin: "6px 0" } }, "Triangle 1 — Dated/Dub − (DFL + B/D) (arithmetic identity)"));
          left.appendChild(table([{ h: "Snapshot", f: r => r[0] }, { h: "max |error|", num: 1, f: r => r[1].toFixed(3), color: r => r[1] > 0.02 ? C.red : C.green }], Object.entries(idMax)));
          left.appendChild(note("Ties to the cent in every snapshot, but one leg is derived from the other two, so this proves consistency of inputs, not market value. Murban/Dub − (Murban/Brent + EFS) is exact for the same reason."));
          const right = el("div", {});
          right.appendChild(el("div", { style: { fontSize: "11px", fontWeight: "700", color: C.amber, margin: "6px 0" } }, "Triangle 2 (added) — EFS(M+2) − B/D(M) vs Dubai M/M+2"));
          right.appendChild(table([{ h: "B/D month", f: r => r.bd_month }, { h: "EFS month", f: r => r.efs_month }, { h: "Snapshot", f: r => r.snap }, { h: "EFS − B/D", num: 1, f: r => r.efs_minus_bd.toFixed(2) }, { h: "Dubai M/M+2", num: 1, f: r => r.dubai_spread.toFixed(2) }, { h: "Gap", num: 1, f: r => r.err.toFixed(2), color: r => Math.abs(r.err) > 0.3 ? "#fb923c" : C.green }], tri.slice(-12)));
          right.appendChild(note("Independent check: front-line Brent vs Dubai M (B/D) and Brent vs Dubai M+2 (EFS) must differ by the Dubai M/M+2 spread. EFP (Brent futures vs BFOE, cents) and EFS (Brent futures vs Dubai swap, $) are different instruments: not interchangeable."));
          g7.appendChild(left); g7.appendChild(right); c7.appendChild(g7);
          body.appendChild(c7);
        }

        // 7. Marketwire
        if (d.marketwire && d.marketwire.grades.length) {
          const c8 = card(`7 · North Sea grades over the Dated setter (Platts ${d.marketwire.date || ""})`, plotDiv("dt-mw", 360));
          c8.appendChild(note(`Dated-setting grade in the workbook period: WTI Midland (diff ${d.marketwire.setter}). Read Forties/BFOE grades relative to the setter, not as Dated itself. Period-specific; check the setter each window.`));
          body.appendChild(c8);
        }

        // 8. Audit
        const c9 = card(`Workbook audit — ${d.version} (${d.findings.length} findings)`, null);
        d.findings.forEach(f => {
          const r = el("div", { style: { borderLeft: `3px solid ${SEV[f.sev]}`, padding: "6px 10px", marginBottom: "8px", background: "#0a1020", borderRadius: "6px" } });
          r.appendChild(el("div", { style: { fontSize: "12.5px", fontWeight: "700", color: C.text } }, `${f.sev.toUpperCase()} · ${f.title}`));
          r.appendChild(el("div", { style: { fontSize: "11.5px", color: C.muted, marginTop: "3px", lineHeight: "1.5" } }, f.detail));
          c9.appendChild(r);
        });
        body.appendChild(c9);

        const c10 = card("Conventions used on this tab", null);
        c10.innerHTML += `<div style="font-size:12px;color:${C.muted};line-height:1.7">
          <b style="color:${C.text}">CFD</b> = Dated vs BFOE/futures over a weekly pricing window; quoted here vs ${esc(d.basis)}. Buy CFD = long Dated. Each level embeds a time spread (CFD vs Dec = CFD vs producing month + that month/Dec).<br>
          <b style="color:${C.text}">BFOE(M) vs Dec futures</b> = (M futures − Dec futures) + EFP(M). Inputs: Dec EFP ${d.inputs.efp_dec}, Jan EFP ${d.inputs.efp_jan}, DecJan ${d.inputs.dec_jan}, JanFeb ${d.inputs.jan_feb}, FebMar ${d.inputs.feb_mar ?? "—"}.<br>
          <b style="color:${C.text}">Divergence(M)</b> = BFOE(M) − average Dated over 11th M-1 → 10th M. Not observable directly (X factor: grade option, tolerance, membrane).<br>
          <b style="color:${C.text}">DFL(M)</b> = Cal-M Dated − front-line futures ≈ 1/3 S(M/M+2) + 2/3 S(M+1/M+2) + EFP effect − weighted divergence (Dated ≈ 1/3 M-loading + 2/3 M+1-loading).<br>
          <b style="color:${C.text}">Per-cargo X</b> = Dec EFP − window-average CFD (workbook sign): Dec BFOE minus the cargo's Dated. Not divergence and not vs Nov BFOE.<br>
          <b style="color:${C.text}">Corrected vs workbook</b>: averages skip English bank holidays; week levels re-chained from the rolls; months with incomplete grid coverage flagged rather than shown as numbers.</div>`;
        body.appendChild(c10);

        setTimeout(() => loadPlotly(() => plots(d)), 0);
      }

      function plots(d) {
        const days = d.daily.map(x => x.date);
        const sm = d.daily.map(x => x.holiday ? null : u(x.smooth));
        const shapes = [], ann = [];
        shapes.push({ type: "rect", xref: "x", yref: "paper", x0: d.grid_start, x1: d.asof, y0: 0, y1: 1, fillcolor: "rgba(148,163,184,0.07)", line: { width: 0 }, layer: "below" });
        ann.push({ x: d.asof, y: 1, yref: "paper", text: "as-of " + d.asof, showarrow: false, font: { size: 10, color: C.muted }, xanchor: "left", yanchor: "bottom" });
        const tr = [
          { x: days, y: sm, name: "Smooth daily Dated (KKT)", mode: "lines", line: { color: C.cyan, width: 2.6, shape: "spline", smoothing: 0.6 }, fill: "tozeroy", fillcolor: "rgba(34,211,238,0.08)", hovertemplate: "%{x}<br>smooth %{y:.1f}<extra></extra>" },
          { x: days, y: d.daily.map(x => u(x.step)), name: "Weekly CFD step", mode: "lines", line: { color: C.gold, width: 2, shape: "hv" }, hovertemplate: "step %{y:.1f}<extra></extra>" },
        ];
        d.divergence.forEach((v, i) => {
          if (v.start > d.grid_end) return;
          const x1 = v.end < d.grid_end ? v.end : d.grid_end;
          tr.push({ x: [v.start, x1], y: [u(v.bfoe), u(v.bfoe)], name: `BFOE ${v.month} (membrane)`, mode: "lines", line: { color: C.purple, width: 2.5, dash: "dash" }, legendgroup: "bfoe", showlegend: i === 0, hovertemplate: `BFOE ${v.month} %{y:.1f}<extra></extra>` });
          shapes.push({ type: "line", xref: "x", yref: "paper", x0: v.start, x1: v.start, y0: 0, y1: 1, line: { color: "rgba(139,92,246,0.35)", width: 1, dash: "dot" } });
          ann.push({ x: v.start, y: 0.98, yref: "paper", text: `${v.month} universe`, showarrow: false, font: { size: 9.5, color: C.purple }, xanchor: "left" });
        });
        const bfoeFor = (date) => { const v = d.divergence.find(x => x.start <= date && date <= x.end); return v ? v.bfoe : null; };
        const vx = [], vy = [];
        d.daily.forEach(x => { const b = bfoeFor(x.date); if (b != null && !x.holiday && x.smooth > b) { vx.push(x.date); vy.push(u(x.smooth)); } });
        if (vx.length) tr.push({ x: vx, y: vy, name: "Dated > BFOE (membrane breach)", mode: "markers", marker: { color: C.red, size: 7, line: { color: "#fff", width: 0.5 } }, hovertemplate: "%{x} above BFOE<extra></extra>" });
        const hx = d.daily.filter(x => x.holiday);
        if (hx.length) tr.push({ x: hx.map(x => x.date), y: hx.map(x => u(x.smooth)), name: "UK holiday (excluded)", mode: "markers", marker: { symbol: "x", color: C.muted, size: 9 } });
        Plotly.newPlot("dt-curve", tr, L({ xaxis: AX({ type: "date" }), yaxis: AX({ title: { text: uLbl() } }), shapes, annotations: ann, margin: { t: 30, b: 60, l: 65, r: 20 } }), cfg);

        const w = d.weeks;
        Plotly.newPlot("dt-ladder", [
          { x: w.map(x => x.start.slice(5) + "→" + x.end.slice(5)), y: w.map(x => u(x.level)), type: "bar", name: "CFD level", marker: { color: w.map(x => x.realized ? "#475569" : (x.contains_asof ? C.cyan : C.gold)), line: { color: w.map(x => Math.abs(x.fit_err || 0) > 2 ? C.red : "rgba(0,0,0,0)"), width: 2.5 } }, text: w.map(x => fv(x.level)), textposition: "outside", textfont: { size: 9.5, color: C.text }, hovertemplate: "%{x}<br>level %{y:.1f}<extra></extra>" },
          { x: w.map(x => x.start.slice(5) + "→" + x.end.slice(5)), y: w.map(x => u(x.roll_to_next)), name: "Roll to next", yaxis: "y2", mode: "lines+markers", line: { color: C.purple, width: 2 }, marker: { size: 6 } },
        ], L({ xaxis: AX({ tickangle: -45, tickfont: { size: 9.5 } }), yaxis: AX({ title: { text: uLbl() } }), yaxis2: AX({ overlaying: "y", side: "right", showgrid: false, title: { text: "roll" } }), margin: { t: 20, b: 80, l: 60, r: 50 }, hovermode: "closest" }), cfg);

        const dv = d.divergence.filter(x => x.avg_dated != null);
        Plotly.newPlot("dt-div", [
          { x: dv.map(x => x.month), y: dv.map(x => u(x.divergence)), type: "bar", name: "Divergence (holidays excl.)", marker: { color: dv.map(x => x.divergence < 0 ? C.red : C.green), opacity: dv.map(x => x.complete ? 1 : 0.4) }, text: dv.map(x => fv(x.divergence, 1) + (x.complete ? "" : " · " + x.coverage + " days")), textposition: "outside", textfont: { color: C.text } },
          { x: dv.map(x => x.month), y: dv.map(x => u(x.divergence_wb)), type: "scatter", mode: "markers", name: "Workbook (incl. holidays)", marker: { symbol: "diamond", size: 11, color: C.gold } },
        ], L({ yaxis: AX({ title: { text: uLbl() } }), xaxis: AX(), margin: { t: 20, b: 50, l: 60, r: 20 }, hovermode: "closest" }), cfg);

        const cg = d.cargoes;
        Plotly.newPlot("dt-cargo", [
          { x: cg.map(c => c.cargo + " " + c.bl.slice(5)), y: cg.map(c => u(c.avg_natural)), type: "bar", name: "Natural Platts window (B/L −30…−10d)", marker: { color: "rgba(139,92,246,0.55)" } },
          { x: cg.map(c => c.cargo + " " + c.bl.slice(5)), y: cg.map(c => u(c.avg_cal)), type: "bar", name: "Contract window B/L ±5d", marker: { color: C.cyan } },
          { x: cg.map(c => c.cargo + " " + c.bl.slice(5)), y: cg.map(c => u(c.avg_5q)), type: "bar", name: "5 quotes 2-1-2", marker: { color: "rgba(56,189,248,0.4)" } },
          { x: cg.map(c => c.cargo + " " + c.bl.slice(5)), y: cg.map(c => u(c.x)), name: "X = EFP − window (bid/offer bars)", mode: "markers+lines", yaxis: "y2", line: { color: C.gold, width: 2 }, marker: { size: 9, color: C.gold }, error_y: { type: "data", array: cg.map(() => u(d.inputs.half_spread)), color: C.gold, thickness: 1.2 } },
        ], L({ barmode: "group", xaxis: AX(), yaxis: AX({ title: { text: "avg Dated vs Dec, " + uLbl() } }), yaxis2: AX({ overlaying: "y", side: "right", showgrid: false, title: { text: "X" }, zeroline: true, zerolinecolor: C.gold }), margin: { t: 20, b: 60, l: 65, r: 55 }, hovermode: "x unified" }), cfg);

        const df = d.dfl;
        Plotly.newPlot("dt-dfl", [
          { x: df.map(r => r.month), y: df.map(r => u(r.skel_s1)), type: "bar", name: "1/3 × S(M/M+2)", marker: { color: "rgba(139,92,246,0.7)" }, offsetgroup: "s" },
          { x: df.map(r => r.month), y: df.map(r => u(r.skel_s2)), type: "bar", name: "2/3 × S(M+1/M+2)", marker: { color: "rgba(139,92,246,0.35)" }, offsetgroup: "s", base: df.map(r => u(r.skel_s1)) },
          { x: df.map(r => r.month), y: df.map(r => u(r.implied)), type: "bar", name: "Curve-implied", offsetgroup: "c", marker: { color: C.cyan, opacity: df.map(r => (r.fitted || !r.complete) ? 0.35 : 1), pattern: { shape: df.map(r => (r.fitted || !r.complete) ? "/" : "") } } },
          { x: df.map(r => r.month), y: df.map(r => u(r.quoted)), name: "Quoted (run)", mode: "markers+text", marker: { symbol: "diamond", size: 14, color: C.gold, line: { color: "#000", width: 1 } }, text: df.map(r => r.quoted == null ? "" : fv(r.quoted)), textposition: "top center", textfont: { color: C.gold, size: 11 } },
        ], L({ barmode: "group", xaxis: AX(), yaxis: AX({ title: { text: uLbl() } }), margin: { t: 20, b: 50, l: 60, r: 20 }, hovermode: "x unified" }), cfg);

        if (d.dubai && document.getElementById("dt-dub")) {
          const s = d.dubai.series, m = st.dubMonth, X = d.dubai.snapshots;
          const S = (k, name, col, dash) => ({ x: X, y: (s[k] || {})[m] || [], name, mode: "lines+markers", line: { color: col, width: 2.4, dash }, marker: { size: 7 }, connectgaps: false });
          Plotly.newPlot("dt-dub", [
            S("dated_dub", "Dated/Dubai", C.cyan), S("dfl", "DFL (Dated − front Brent)", C.gold), S("bd", "B/D swap (front Brent − Dubai)", C.purple),
            S("efs", "EFS (Brent fut − Dubai swap, same month)", C.green, "dot"), S("murban_dub", "Murban/Dubai", "#f472b6", "dash"), S("murban_brent", "Murban/Brent", "#fb923c", "dash"),
          ], L({ xaxis: AX({ type: "category" }), yaxis: AX({ title: { text: "$/bbl · " + m } }), margin: { t: 20, b: 60, l: 60, r: 20 } }), cfg);
        }
        if (d.marketwire && document.getElementById("dt-mw")) {
          const g = d.marketwire.grades.filter(x => x.over_setter != null).sort((a, b) => a.over_setter - b.over_setter);
          Plotly.newPlot("dt-mw", [{ y: g.map(x => x.grade), x: g.map(x => x.over_setter), type: "bar", orientation: "h", marker: { color: g.map(x => x.over_setter === 0 ? C.gold : (x.cif ? "rgba(139,92,246,0.7)" : C.cyan)) }, text: g.map(x => x.over_setter.toFixed(2)), textposition: "outside", textfont: { color: C.text, size: 10 }, name: "over setter" }],
            L({ xaxis: AX({ title: { text: "$/bbl over WTI Midland (setter)" } }), yaxis: AX({ tickfont: { size: 10.5 } }), margin: { t: 10, b: 50, l: 200, r: 40 }, showlegend: false, hovermode: "closest" }), cfg);
        }
      }

      renderUnits();
      load();
    }

    async function renderSignal(box) {
      box.innerHTML = "";
      const CLASS_COL = { VLCC: C.purple, Suezmax: C.cyan, Aframax: C.gold, All: C.amber, Unknown: C.muted };
      const PAL = ["#38bdf8", "#8b5cf6", "#22d3ee", "#f5b90f", "#10b981", "#ef4444", "#f472b6", "#a3e635", "#fb923c", "#60a5fa", "#c084fc", "#34d399"];
      const state = { days: 90, cls: "All", load: "All", scope: "key", strait: "ALL", data: null, status: null, view: "passages" };
      const LOAD_COL = { All: C.amber, Laden: C.green, Ballast: C.muted };
      const VIEWS = [["passages", "⛵ Strait passages"], ["hormuz", "🚧 Hormuz flows"], ["fleet", "📍 Fleet tracker"], ["flows", "🛢 Crude flows"], ["tonnage", "⚓ Tonnage lists"], ["fixtures", "📝 Fixtures"]];
      const TITLES = { passages: "Tanker Strait Passages", hormuz: "Hormuz Flows & Dark Transits", fleet: "Fleet Tracker (live AIS)", flows: "Dirty Crude Flows (voyages)", tonnage: "Available Tonnage (supply)", fixtures: "Spot Fixtures" };
      const SUBS = { passages: "daily vessel crossings of straits & waypoints (AIS), laden vs ballast", hormuz: "oil leaving the Gulf: AIS-confirmed Hormuz exits + reconstructed unobserved (dark) transits, Gulf of Oman by-pass routes, Red Sea exits", fleet: "latest AIS position, voyage status, destination & ETA for every DPP VLCC / Suezmax / Aframax", flows: "weekly dirty loadings by load region, load→discharge matrix and cargo currently on the water (Signal voyage estimates, barrels)", tonnage: "vessels that can reach each configured load port within N days · open/fixed status, ETA buckets, history", fixtures: "reported spot fixtures — on subs / fully fixed / failed, laycan, route, charterer, rate (WS / lump sum)" };

      const hdr = el("div", { style: { display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "14px", flexWrap: "wrap", gap: "10px" } });
      const hl = el("div", {});
      const titleEl = el("div", { style: { fontSize: "20px", fontWeight: "800", color: C.amber } }, "📡 Signal — " + TITLES.passages);
      const subEl = el("div", { style: { fontSize: "12px", color: C.muted, marginTop: "3px" } }, "Signal Ocean enterprise feed · Dirty (DPP) Aframax / Suezmax / VLCC · " + SUBS.passages);
      hl.appendChild(titleEl); hl.appendChild(subEl);
      hdr.appendChild(hl);
      const statusPill = el("span", { style: { fontSize: "10.5px", fontWeight: "800", letterSpacing: ".05em", borderRadius: "999px", padding: "4px 12px", border: `1px solid ${C.border}`, color: C.muted, background: "#0b1220" } }, "○ CONNECTING…");
      hdr.appendChild(statusPill);
      box.appendChild(hdr);

      const subnav = el("div", { style: { display: "flex", gap: "4px", borderBottom: `1px solid ${C.border}`, marginBottom: "14px" } });
      box.appendChild(subnav);
      const ctrl = el("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginBottom: "14px" } });
      const body = el("div", {});
      box.appendChild(ctrl); box.appendChild(body);
      const vstate = { fleet: { cls: "All", load: "All", status: "All", q: "", region: "All", data: null }, flows: { days: 365, src: "ALL", data: null }, tonnage: { days: 90, port: null, data: null }, hormuz: { days: 270, cargo: "all", rsCls: "VLCC", split: "status", data: null, timer: null }, fixtures: { days: 3, cls: "All", status: "All", area: "All", q: "", data: null } };
      const AXB = { gridcolor: "#1e293b", tickfont: { size: 11 } }; // fresh axis objects: Plotly mutates the layout it is given, so never share plotLayout.xaxis
      function renderSubnav() {
        subnav.innerHTML = "";
        VIEWS.forEach(([id, label]) => {
          const active = state.view === id;
          subnav.appendChild(el("button", { style: { background: "transparent", border: "none", borderBottom: active ? `2px solid ${C.amber}` : "2px solid transparent", color: active ? C.amber : C.muted, padding: "8px 14px", cursor: "pointer", fontSize: "12.5px", fontWeight: "700", marginBottom: "-1px" }, onClick: () => { if (state.view === id) return; state.view = id; titleEl.textContent = "📡 Signal — " + TITLES[id]; subEl.textContent = "Signal Ocean enterprise feed · Dirty (DPP) Aframax / Suezmax / VLCC · " + SUBS[id]; renderSubnav(); showView(); } }, label));
        });
      }
      function showView() {
        if (state.view === "passages") { ctrl.style.display = "flex"; if (state.data) draw(); else load(true); return; }
        ctrl.style.display = "none";
        if (state.status && !state.status.connected) { renderNotConnected(state.status); return; }
        if (state.view === "fleet") loadFleet(false);
        else if (state.view === "flows") loadFlows(false);
        else if (state.view === "hormuz") loadHormuz(false);
        else if (state.view === "fixtures") loadFixtures(false);
        else loadTonnage(false);
      }

      function pill(label, active, onClick, color) {
        return el("button", { style: { background: active ? (color || C.amber) : "transparent", color: active ? "#05070e" : (color || C.text), border: `1px solid ${color || C.border}`, borderRadius: "999px", padding: "5px 13px", cursor: "pointer", fontSize: "11.5px", fontWeight: "700" }, onClick }, label);
      }
      function setPill(txt, col) { statusPill.textContent = txt; statusPill.style.color = col; statusPill.style.borderColor = col; }

      function renderControls() {
        ctrl.innerHTML = "";
        ctrl.appendChild(el("span", { style: { fontSize: "10.5px", color: C.muted, fontWeight: "700", letterSpacing: "1px" } }, "WINDOW"));
        [30, 90, 180, 365, 730].forEach(d => ctrl.appendChild(pill(d >= 365 ? (d / 365) + "y" : d + "d", state.days === d, () => { state.days = d; load(true); })));
        ctrl.appendChild(el("span", { style: { width: "14px" } }));
        ctrl.appendChild(el("span", { style: { fontSize: "10.5px", color: C.muted, fontWeight: "700", letterSpacing: "1px" } }, "CLASS"));
        const classes = ["All"].concat((state.data && state.data.classes) || ["VLCC", "Suezmax", "Aframax"]);
        classes.forEach(c => ctrl.appendChild(pill(c, state.cls === c, () => { state.cls = c; draw(); }, CLASS_COL[c])));
        if (isWp()) {
          ctrl.appendChild(el("span", { style: { width: "14px" } }));
          ctrl.appendChild(el("span", { style: { fontSize: "10.5px", color: C.muted, fontWeight: "700", letterSpacing: "1px" } }, "LOAD"));
          ["All", "Laden", "Ballast"].forEach(l => ctrl.appendChild(pill(l, state.load === l, () => { state.load = l; draw(); }, LOAD_COL[l])));
          ctrl.appendChild(el("span", { style: { width: "14px" } }));
          ctrl.appendChild(el("span", { style: { fontSize: "10.5px", color: C.muted, fontWeight: "700", letterSpacing: "1px" } }, "SCOPE"));
          ctrl.appendChild(pill("Key straits", state.scope === "key", () => { state.scope = "key"; state.strait = "ALL"; draw(); }));
          ctrl.appendChild(pill("All waypoints", state.scope === "all", () => { state.scope = "all"; state.strait = "ALL"; draw(); }));
        }
        const refreshBtn = el("button", { style: { marginLeft: "auto", background: "transparent", color: C.muted, border: `1px solid ${C.border}`, borderRadius: "8px", padding: "5px 12px", cursor: "pointer", fontSize: "11.5px" }, onClick: () => load(true, true) }, "↻ Refresh from Signal");
        ctrl.appendChild(refreshBtn);
      }

      function isWp() { return !!(state.data && state.data.source && state.data.source.mode === "waypoints"); }
      // cells: [dayIdx, classIdx, dirCode, laden(0/1), n] — lets any class × load × direction slice be built client-side
      function cellsFor(st, dir) {
        const n = state.data.dates.length, out = new Array(n).fill(0);
        const ci = state.cls === "All" ? -1 : state.data.classes.indexOf(state.cls);
        const li = state.load === "All" ? -1 : (state.load === "Laden" ? 1 : 0);
        for (const c of st.cells) {
          if (ci >= 0 && c[1] !== ci) continue;
          if (li >= 0 && c[3] !== li) continue;
          if (dir && c[2] !== dir) continue;
          out[c[0]] += c[4];
        }
        return out;
      }
      function sumCells(sel, dir) {
        const out = new Array(state.data.dates.length).fill(0);
        sel.forEach(st => cellsFor(st, dir).forEach((v, i) => { out[i] += v; }));
        return out;
      }
      function seriesFor(st) {
        if (isWp()) {
          if (state.load === "All") return state.cls === "All" ? st.total : (st.by_class[state.cls] || st.total.map(() => 0));
          return cellsFor(st, null);
        }
        if (state.cls === "All") return st.total;
        return st.by_class[state.cls] || st.total.map(() => 0);
      }
      function lySeriesFor(st) {
        if (!isWp() || state.load !== "All") return null;
        return state.cls === "All" ? st.ly_total : (st.ly_by_class[state.cls] || null);
      }
      function dirLabel(code) { return (state.data.direction_labels || {})[code] || code; }
      function movAvg(arr, n) { return arr.map((_, i) => { const s = arr.slice(Math.max(0, i - n + 1), i + 1); return s.reduce((a, b) => a + b, 0) / s.length; }); }

      function renderNotConnected(status) {
        body.innerHTML = "";
        const c = card("Connection", null);
        const msg = el("div", { style: { color: C.text, fontSize: "13px", lineHeight: "1.7" } });
        if (!status || !status.configured) {
          msg.innerHTML = `Signal SQL credentials are not configured on the server. Set <code>SIGNAL_SQL_SERVER</code>, <code>SIGNAL_SQL_USERNAME</code>, <code>SIGNAL_SQL_PASSWORD</code> (and optional <code>SIGNAL_SQL_DATABASE</code>) as Fly secrets.`;
        } else {
          msg.innerHTML = `<div style="color:${C.red};font-weight:700;margin-bottom:6px">Login to Signal SQL Server failed</div>
            <div><span style="color:${C.muted}">Server:</span> <code>${status.server}</code>${status.database ? ` · <span style="color:${C.muted}">DB:</span> <code>${status.database}</code>` : ""}</div>
            <div style="margin-top:6px;color:${C.muted};font-family:monospace;font-size:11.5px;white-space:pre-wrap">${(status.error || "").replace(/</g, "&lt;")}</div>
            <div style="margin-top:10px;color:${C.muted}">The server is reachable and is rejecting the SQL login (error 18456). Ask the Signal team to confirm the login <b>Socar_user</b> is active on this instance, the password, and the database name. This tab will populate automatically once the login is accepted.</div>`;
        }
        c.appendChild(msg);
        body.appendChild(c);
      }

      async function renderSchemaExplorer(reason) {
        const c = card("Data explorer", null);
        c.appendChild(el("div", { style: { color: C.muted, fontSize: "12.5px", marginBottom: "10px" } }, reason || "Browse the tables exposed by the Signal login."));
        const wrap = el("div", { style: { display: "grid", gridTemplateColumns: "260px 1fr", gap: "14px" } });
        const list = el("div", { style: { maxHeight: "520px", overflowY: "auto", borderRight: `1px solid ${C.border}`, paddingRight: "8px" } });
        const view = el("div", { style: { overflowX: "auto", minHeight: "120px" } });
        view.appendChild(el("div", { style: { color: C.muted, fontSize: "12px" } }, "Select a table to preview its latest rows."));
        wrap.appendChild(list); wrap.appendChild(view); c.appendChild(wrap); body.appendChild(c);
        try {
          const r = await fetch("/api/signal/schema"); const sc = await r.json();
          if (sc.error) { list.appendChild(el("div", { style: { color: C.red, fontSize: "12px" } }, sc.error)); return; }
          if (!sc.tables.length) list.appendChild(el("div", { style: { color: C.muted, fontSize: "12px" } }, "No tables visible to this login."));
          sc.tables.forEach(t => {
            const key = t.schema + "." + t.name;
            const b = el("button", { style: { display: "block", width: "100%", textAlign: "left", background: "transparent", border: "none", color: C.text, padding: "6px 8px", cursor: "pointer", fontSize: "12px", borderRadius: "6px" }, onClick: async () => {
              view.innerHTML = `<div style="color:${C.muted};font-size:12px">Loading ${key}…</div>`;
              const pr = await (await fetch(`/api/signal/preview?table=${encodeURIComponent(key)}&limit=50`)).json();
              if (pr.error) { view.innerHTML = `<div style="color:${C.red};font-size:12px">${pr.error}</div>`; return; }
              let h = `<div style="color:${C.muted};font-size:11.5px;margin-bottom:6px">${key} · ${pr.row_count != null ? pr.row_count.toLocaleString() + " rows · " : ""}showing ${pr.rows.length}</div>`;
              h += `<table style="border-collapse:collapse;font-size:11px;white-space:nowrap"><thead><tr>` + pr.columns.map(cn => `<th style="padding:5px 8px;text-align:left;color:${C.amber};border-bottom:1px solid ${C.border}">${cn}</th>`).join("") + `</tr></thead><tbody>`;
              pr.rows.forEach(row => { h += "<tr>" + pr.columns.map(cn => `<td style="padding:4px 8px;border-bottom:1px solid #111827;color:${C.text}">${row[cn] == null ? "" : String(row[cn]).slice(0, 60)}</td>`).join("") + "</tr>"; });
              view.innerHTML = h + "</tbody></table>";
            } }, `${t.name}`);
            b.appendChild(el("span", { style: { color: C.muted, fontSize: "10px", marginLeft: "6px" } }, `${t.columns.length} cols`));
            list.appendChild(b);
          });
        } catch (e) { list.appendChild(el("div", { style: { color: C.red, fontSize: "12px" } }, e.message)); }
      }

      function draw() {
        renderControls();
        const d = state.data;
        body.innerHTML = "";
        if (!d || !d.available) return;
        let straits = d.straits.filter(st => (isWp() && state.scope === "key") ? st.key : true);
        if (!isWp() || state.scope === "all") straits = straits.filter(st => seriesFor(st).some(v => v > 0));
        if (!straits.length) { body.appendChild(card(null, `No ${state.cls} passages in the last ${d.days} days.`)); return; }

        // KPI strip: 7d avg vs prior-30d avg and vs same week last year, per strait
        const kpi = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: "10px", marginBottom: "14px" } });
        straits.forEach((st, i) => {
          const s = seriesFor(st); const a7 = s.slice(-7).reduce((a, b) => a + b, 0) / Math.min(7, s.length);
          const p30 = s.slice(-37, -7); const a30 = p30.length ? p30.reduce((a, b) => a + b, 0) / p30.length : null;
          const dpct = a30 ? (a7 - a30) / a30 * 100 : null;
          const ly = lySeriesFor(st); const ly7 = ly ? ly.slice(-7).reduce((a, b) => a + b, 0) / Math.min(7, ly.length) : null;
          const ypct = ly7 ? (a7 - ly7) / ly7 * 100 : null;
          const k = el("div", { style: { background: C.card, border: `1px solid ${C.border}`, borderLeft: `3px solid ${PAL[i % PAL.length]}`, borderRadius: "10px", padding: "10px 12px" } });
          k.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, fontWeight: "700", letterSpacing: ".5px", textTransform: "uppercase" } }, st.strait));
          const row = el("div", { style: { display: "flex", alignItems: "baseline", gap: "8px", marginTop: "4px" } });
          row.appendChild(el("span", { style: { fontSize: "20px", fontWeight: "800", color: C.text } }, a7.toFixed(1)));
          row.appendChild(el("span", { style: { fontSize: "10.5px", color: C.muted } }, `/day (7d avg) · latest ${s[s.length - 1]}`));
          k.appendChild(row);
          k.appendChild(el("div", { style: { fontSize: "11px", color: dpct == null ? C.muted : dpct >= 0 ? C.green : C.red, marginTop: "2px" } }, dpct == null ? `no prior-30d base` : `${dpct >= 0 ? "▲" : "▼"} ${Math.abs(dpct).toFixed(0)}% vs prior 30d (${a30.toFixed(1)}/day)`));
          if (ypct != null) k.appendChild(el("div", { style: { fontSize: "11px", color: ypct >= 0 ? C.green : C.red, marginTop: "1px" } }, `${ypct >= 0 ? "▲" : "▼"} ${Math.abs(ypct).toFixed(0)}% y/y (same week 2025: ${ly7.toFixed(1)}/day)`));
          else if (ly && ly7 === 0 && a7 > 0) k.appendChild(el("div", { style: { fontSize: "11px", color: C.green, marginTop: "1px" } }, "y/y: none last year"));
          kpi.appendChild(k);
        });
        body.appendChild(kpi);

        // Main chart: all straits, 7d moving average, stacked bars toggle
        const mainDiv = el("div", { style: { height: "380px" } });
        const mainCard = card(`Daily passages by strait — ${state.cls}${isWp() && state.load !== "All" ? " · " + state.load : ""} (7-day moving average, hover for daily)`, mainDiv);
        body.appendChild(mainCard);
        loadPlotly(() => {
          const traces = straits.map((st, i) => ({ x: d.dates, y: movAvg(seriesFor(st), 7), name: st.strait, mode: "lines", line: { color: PAL[i % PAL.length], width: 2 }, customdata: seriesFor(st), hovertemplate: "%{fullData.name}<br>7d avg %{y:.1f} · day %{customdata}<extra></extra>" }));
          Plotly.newPlot(mainDiv, traces, { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB }, yaxis: { ...AXB, title: { text: "transits / day", font: { size: 10, color: C.muted } } }, margin: { t: 10, b: 60, l: 50, r: 20 } }, { responsive: true, displayModeBar: false });
        });

        // Class mix (stacked) for the selected strait or all
        const straitSel = el("select", { style: { background: "#0b1220", color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "4px 8px", fontSize: "12px" } });
        ["ALL"].concat(straits.map(s => s.strait)).forEach(sname => { const o = el("option", { value: sname }, sname === "ALL" ? (state.scope === "key" ? "All key straits" : "All waypoints") : sname); if (sname === state.strait) o.selected = true; straitSel.appendChild(o); });
        straitSel.addEventListener("change", () => { state.strait = straitSel.value; draw(); });
        const mixDiv = el("div", { style: { height: "300px" } });
        const mixWrap = el("div", {}, [el("div", { style: { marginBottom: "8px" } }, straitSel), mixDiv]);
        body.appendChild(card(`Vessel-class mix — daily passages (stacked${isWp() && state.load !== "All" ? ", " + state.load.toLowerCase() + " only" : ""})`, mixWrap));
        loadPlotly(() => {
          const sel = state.strait === "ALL" ? straits : straits.filter(s => s.strait === state.strait);
          const saveCls = state.cls;
          const traces = d.classes.map(cl => {
            let y;
            if (isWp() && state.load !== "All") { state.cls = cl; y = sumCells(sel, null); state.cls = saveCls; }
            else y = d.dates.map((_, i) => sel.reduce((a, st) => a + ((st.by_class[cl] || [])[i] || 0), 0));
            return { x: d.dates, y, name: cl, type: "bar", marker: { color: CLASS_COL[cl] || C.muted } };
          });
          Plotly.newPlot(mixDiv, traces, { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB }, barmode: "stack", yaxis: { ...AXB, title: { text: "transits / day", font: { size: 10, color: C.muted } } }, margin: { t: 10, b: 60, l: 50, r: 20 } }, { responsive: true, displayModeBar: false });
        });

        // Laden vs ballast split (crude on the water vs repositioning) for the selected scope
        if (isWp() && state.load === "All") {
          const ldDiv = el("div", { style: { height: "280px" } });
          body.appendChild(card(`Laden vs ballast — ${state.strait === "ALL" ? (state.scope === "key" ? "all key straits" : "all waypoints") : state.strait} · ${state.cls}`, ldDiv));
          loadPlotly(() => {
            const sel = state.strait === "ALL" ? straits : straits.filter(s => s.strait === state.strait);
            const saveLoad = state.load;
            const traces = ["Laden", "Ballast"].map(l => { state.load = l; const y = sumCells(sel, null); state.load = saveLoad; return { x: d.dates, y, name: l, type: "bar", marker: { color: LOAD_COL[l] } }; });
            Plotly.newPlot(ldDiv, traces, { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB }, barmode: "stack", yaxis: { ...AXB, title: { text: "transits / day", font: { size: 10, color: C.muted } } }, margin: { t: 10, b: 60, l: 50, r: 20 } }, { responsive: true, displayModeBar: false });
          });
        }

        // Small multiples per strait, with direction split when available
        const grid = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(420px, 1fr))", gap: "12px" } });
        straits.forEach((st, i) => {
          const dv = el("div", { style: { height: "220px" } });
          grid.appendChild(card(st.strait, dv, { marginBottom: "0" }));
          loadPlotly(() => {
            const dirs = Object.keys(st.by_direction || {}).sort();
            let traces;
            if (dirs.length && isWp()) traces = dirs.map((dn, j) => ({ x: d.dates, y: cellsFor(st, dn), name: dirLabel(dn), type: "bar", marker: { color: PAL[(i + j * 3) % PAL.length] } }));
            else if (dirs.length && state.cls === "All") traces = dirs.map((dn, j) => ({ x: d.dates, y: st.by_direction[dn], name: dn, type: "bar", marker: { color: PAL[(i + j * 3) % PAL.length] } }));
            else traces = [{ x: d.dates, y: seriesFor(st), name: "daily", type: "bar", marker: { color: PAL[i % PAL.length], opacity: 0.55 } }];
            traces.push({ x: d.dates, y: movAvg(seriesFor(st), 7), name: "7d avg", mode: "lines", line: { color: "#e8edf8", width: 1.5 } });
            const ly = lySeriesFor(st);
            if (ly) traces.push({ x: d.dates, y: movAvg(ly, 7), name: "7d avg, year ago", mode: "lines", line: { color: C.muted, width: 1.2, dash: "dot" } });
            Plotly.newPlot(dv, traces, { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB }, barmode: "stack", showlegend: true, margin: { t: 8, b: 40, l: 36, r: 10 }, legend: { ...plotLayout.legend, y: -0.3 } }, { responsive: true, displayModeBar: false });
          });
        });
        body.appendChild(grid);

        // Source footnote
        const src = d.source || {};
        body.appendChild(el("div", { style: { color: C.muted, fontSize: "11px", marginTop: "12px" } },
          src.mode === "waypoints"
            ? `Source: Signal Ocean · ${src.table_key} (AIS waypoint crossings, one row per vessel per day) · ${src.class} · direction=${src.direction}, laden/ballast=${src.loading} · data through ${d.dates[d.dates.length - 1]} · fetched ${d.fetched_at.slice(0, 16).replace("T", " ")} UTC · cached 15 min · dotted line = same period one year earlier`
            : `Source: Signal Ocean SQL · ${src.mode === "auto" ? `${src.table_key} (date=${src.date}, strait=${src.strait}${src.class ? ", class=" + src.class : ""}${src.vessel ? ", vessel=" + src.vessel : ""})` : "custom SQL"} · ${d.rows.toLocaleString()} grouped rows · fetched ${d.fetched_at.slice(0, 16).replace("T", " ")} UTC · cached 15 min`));
      }

      // ── shared helpers for the fleet / flows / tonnage views ──
      function lbl(t) { return el("span", { style: { fontSize: "10.5px", color: C.muted, fontWeight: "700", letterSpacing: "1px" } }, t); }
      function gap() { return el("span", { style: { width: "14px" } }); }
      function kpiCard(title, value, sub, color) {
        const k = el("div", { style: { background: C.card, border: `1px solid ${C.border}`, borderLeft: `3px solid ${color || C.amber}`, borderRadius: "10px", padding: "10px 12px" } });
        k.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, fontWeight: "700", letterSpacing: ".5px", textTransform: "uppercase" } }, title));
        k.appendChild(el("div", { style: { fontSize: "20px", fontWeight: "800", color: C.text, marginTop: "4px" } }, value));
        if (sub) k.appendChild(el("div", { style: { fontSize: "11px", color: C.muted, marginTop: "2px" } }, sub));
        return k;
      }
      function table(cols, rows, opts) {
        opts = opts || {};
        let h = `<table style="border-collapse:collapse;font-size:11.5px;white-space:nowrap;width:100%"><thead><tr>` + cols.map(c => `<th style="padding:6px 8px;text-align:${c.num ? "right" : "left"};color:${C.amber};border-bottom:1px solid ${C.border};position:sticky;top:0;background:${C.card}">${c.h}</th>`).join("") + `</tr></thead><tbody>`;
        rows.forEach(r => { h += `<tr>` + cols.map(c => { const v = c.f(r); return `<td style="padding:4px 8px;border-bottom:1px solid #111827;color:${c.color ? c.color(r) : C.text};text-align:${c.num ? "right" : "left"}">${v == null || v === "" ? "<span style='color:#334155'>—</span>" : v}</td>`; }).join("") + `</tr>`; });
        const w = el("div", { style: { overflow: "auto", maxHeight: (opts.maxH || 420) + "px" } });
        w.innerHTML = h + "</tbody></table>";
        return w;
      }
      const esc = s => String(s == null ? "" : s).replace(/</g, "&lt;");
      const failBox = (what, d) => { body.innerHTML = ""; body.appendChild(card(null, `Error reading ${what}: ${d.error || d.reason}`)); };
      const stamp = (d, extra) => el("div", { style: { color: C.muted, fontSize: "11px", marginTop: "12px" } }, `Source: Signal Ocean · ${d.source.table_key}${extra ? " · " + extra : ""} · fetched ${d.fetched_at.slice(0, 16).replace("T", " ")} UTC · cached 15 min`);
      function refreshBtn(fn) { return el("button", { style: { marginLeft: "auto", background: "transparent", color: C.muted, border: `1px solid ${C.border}`, borderRadius: "8px", padding: "5px 12px", cursor: "pointer", fontSize: "11.5px" }, onClick: fn }, "↻ Refresh from Signal"); }

      // ── FLEET TRACKER ──
      const STATUS_ORDER = ["Laden", "Ballast", "Loading", "WaitToLoad", "Discharging", "WaitToDischarge", "Repairs", "Unknown"];
      const STATUS_COL = { Laden: C.green, Ballast: C.muted, Loading: C.gold, WaitToLoad: "#fb923c", Discharging: C.cyan, WaitToDischarge: "#60a5fa", Repairs: C.red, Unknown: "#475569" };
      async function loadFleet(force) {
        const fs = vstate.fleet;
        if (!fs.data || force) {
          body.innerHTML = `<div style="color:${C.muted};padding:30px;text-align:center">Loading fleet positions from Signal…</div>`;
          try { fs.data = await (await fetch(`/api/signal/fleet${force ? "?refresh=1" : ""}`)).json(); }
          catch (e) { body.innerHTML = `<div style="color:${C.red};padding:30px">${e.message}</div>`; return; }
        }
        if (!fs.data.available) return failBox("fleet", fs.data);
        drawFleet();
      }
      function drawFleet() {
        const fs = vstate.fleet, d = fs.data;
        body.innerHTML = "";
        const c = el("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginBottom: "14px" } });
        c.appendChild(lbl("CLASS"));
        ["All"].concat(d.classes).forEach(cl => c.appendChild(pill(cl, fs.cls === cl, () => { fs.cls = cl; drawFleet(); }, CLASS_COL[cl])));
        c.appendChild(gap()); c.appendChild(lbl("LOAD"));
        ["All", "Laden", "Ballast"].forEach(l => c.appendChild(pill(l, fs.load === l, () => { fs.load = l; drawFleet(); }, LOAD_COL[l])));
        c.appendChild(gap()); c.appendChild(lbl("STATUS"));
        const stSel = el("select", { style: { background: "#0b1220", color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "4px 8px", fontSize: "12px" } });
        ["All"].concat(STATUS_ORDER.filter(s => d.vessels.some(v => v.status === s))).forEach(s => { const o = el("option", { value: s }, s); if (s === fs.status) o.selected = true; stSel.appendChild(o); });
        stSel.addEventListener("change", () => { fs.status = stSel.value; drawFleet(); }); c.appendChild(stSel);
        c.appendChild(gap()); c.appendChild(lbl("REGION"));
        const rgSel = el("select", { style: { background: "#0b1220", color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "4px 8px", fontSize: "12px" } });
        ["All"].concat(d.by_region.map(r => r.region)).forEach(s => { const o = el("option", { value: s }, s); if (s === fs.region) o.selected = true; rgSel.appendChild(o); });
        rgSel.addEventListener("change", () => { fs.region = rgSel.value; drawFleet(); }); c.appendChild(rgSel);
        c.appendChild(gap());
        const q = el("input", { placeholder: "🔍 vessel name / IMO / operator / destination", value: fs.q, style: { background: "#0b1220", color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "5px 10px", fontSize: "12px", width: "300px" } });
        let qt; q.addEventListener("input", () => { clearTimeout(qt); qt = setTimeout(() => { fs.q = q.value; drawFleet(); const nq = body.querySelector("input"); if (nq) { nq.focus(); nq.setSelectionRange(nq.value.length, nq.value.length); } }, 250); });
        c.appendChild(q);
        c.appendChild(refreshBtn(() => loadFleet(true)));
        body.appendChild(c);

        const ql = fs.q.trim().toLowerCase();
        const vs = d.vessels.filter(v => (fs.cls === "All" || v.cls === fs.cls) && (fs.load === "All" || (fs.load === "Laden") === v.laden) && (fs.status === "All" || v.status === fs.status) && (fs.region === "All" || v.region === fs.region)
          && (!ql || [v.name, v.imo, v.op, v.dest, v.dest_area, v.area, v.port, v.next_port].some(x => x != null && String(x).toLowerCase().includes(ql))));
        const laden = vs.filter(v => v.laden).length, moving = vs.filter(v => v.spd != null && v.spd >= 3).length, repairs = vs.filter(v => v.status === "Repairs").length;
        const ladenDwt = vs.filter(v => v.laden).reduce((a, v) => a + (v.dwt || 0), 0);
        const kpi = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: "10px", marginBottom: "14px" } });
        kpi.appendChild(kpiCard("Vessels tracked", vs.length.toLocaleString(), `of ${d.count.toLocaleString()} DPP ${fs.cls === "All" ? "VLCC/Suez/Afra" : fs.cls} · AIS as of ${(d.as_of || "").replace("T", " ")} UTC`, C.amber));
        kpi.appendChild(kpiCard("Laden", `${laden} · ${vs.length ? (laden / vs.length * 100).toFixed(0) : 0}%`, `≈ ${(ladenDwt / 1e6).toFixed(1)} m dwt laden · ${vs.length - laden} ballast`, C.green));
        kpi.appendChild(kpiCard("Under way (≥3 kn)", moving.toLocaleString(), `${vs.length - moving} stationary / at berth / anchorage`, C.cyan));
        kpi.appendChild(kpiCard("In repairs / yard", repairs.toLocaleString(), `${vs.filter(v => v.status === "WaitToLoad").length} waiting to load · ${vs.filter(v => v.status === "WaitToDischarge").length} waiting to discharge`, C.red));
        body.appendChild(kpi);

        // world map
        const mapDiv = el("div", { style: { height: "560px" } });
        body.appendChild(card(`Live positions — ${vs.length.toLocaleString()} vessels (● laden, ◇ ballast; colour = class; hover for details, drag to pan, toolbar to zoom)`, mapDiv));
        loadPlotly(() => {
          const traces = [];
          d.classes.forEach(cl => [true, false].forEach(ld => {
            const sub = vs.filter(v => v.cls === cl && v.laden === ld);
            if (!sub.length) return;
            traces.push({ type: "scattergeo", mode: "markers", name: `${cl} ${ld ? "laden" : "ballast"}`, lat: sub.map(v => v.lat), lon: sub.map(v => v.lon),
              marker: { size: cl === "VLCC" ? 8 : cl === "Suezmax" ? 6.5 : 5.5, color: CLASS_COL[cl], symbol: ld ? "circle" : "diamond-open", opacity: ld ? 0.9 : 0.75, line: { width: ld ? 0 : 1.2, color: CLASS_COL[cl] } },
              customdata: sub.map(v => [v.name || v.imo, v.status, v.spd, v.dest || "—", v.eta ? v.eta.replace("T", " ") : "—", v.area || "—", v.dwt ? v.dwt.toLocaleString() : "—", v.op || "—", v.imo]),
              hovertemplate: `<b>%{customdata[0]}</b> · ${cl} · %{customdata[6]} dwt<br>%{customdata[1]} · %{customdata[2]} kn · %{customdata[5]}<br>→ %{customdata[3]} ETA %{customdata[4]}<br>%{customdata[7]} · IMO %{customdata[8]}<extra></extra>` });
          }));
          Plotly.newPlot(mapDiv, traces, { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB }, margin: { t: 0, b: 0, l: 0, r: 0 }, legend: { ...plotLayout.legend, orientation: "h", y: 0.02, x: 0.5, xanchor: "center", bgcolor: "rgba(5,7,14,.6)" }, dragmode: "pan",
            geo: { projection: { type: "natural earth" }, showland: true, landcolor: "#0f172a", showocean: true, oceancolor: "#060a14", showcountries: true, countrycolor: "#1e293b", coastlinecolor: "#334155", showlakes: false, bgcolor: "rgba(0,0,0,0)", showframe: false, lataxis: { range: [-58, 75] }, lonaxis: { range: [-180, 180] } } }, { responsive: true, displayModeBar: true, displaylogo: false, modeBarButtonsToRemove: ["toImage", "select2d", "lasso2d"], scrollZoom: false });
        });

        // status by class + region distribution
        const two = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" } });
        const stDiv = el("div", { style: { height: "280px" } }); two.appendChild(card("Voyage status by class (all tracked vessels)", stDiv, { marginBottom: "0" }));
        const rgDiv = el("div", { style: { height: "280px" } }); two.appendChild(card("Where the fleet is — laden vs ballast by region", rgDiv, { marginBottom: "0" }));
        body.appendChild(two);
        loadPlotly(() => {
          const sts = STATUS_ORDER.filter(s => d.classes.some(cl => (d.by_status[cl] || {})[s]));
          Plotly.newPlot(stDiv, sts.map(s => ({ type: "bar", name: s, x: d.classes, y: d.classes.map(cl => (d.by_status[cl] || {})[s] || 0), marker: { color: STATUS_COL[s] } })), { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB }, barmode: "stack", margin: { t: 10, b: 40, l: 40, r: 10 } }, { responsive: true, displayModeBar: false });
          const rg = d.by_region.slice(0, 16);
          Plotly.newPlot(rgDiv, [{ type: "bar", name: "Laden", orientation: "h", y: rg.map(r => r.region), x: rg.map(r => r.Laden), marker: { color: C.green } }, { type: "bar", name: "Ballast", orientation: "h", y: rg.map(r => r.region), x: rg.map(r => r.Ballast), marker: { color: C.muted } }],
            { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB }, barmode: "stack", margin: { t: 10, b: 30, l: 150, r: 10 }, yaxis: { ...AXB, autorange: "reversed", tickfont: { size: 10 } } }, { responsive: true, displayModeBar: false });
        });

        // vessel table
        const sorted = vs.slice().sort((a, b) => (b.ts || "").localeCompare(a.ts || "") || (b.dwt || 0) - (a.dwt || 0)).slice(0, 400);
        const tw = table([
          { h: "Vessel", f: v => `<b>${esc(v.name || v.imo)}</b>` }, { h: "IMO", f: v => v.imo }, { h: "Class", f: v => v.cls, color: v => CLASS_COL[v.cls] }, { h: "DWT", num: true, f: v => v.dwt ? v.dwt.toLocaleString() : null }, { h: "Built", f: v => v.built },
          { h: "Status", f: v => v.status, color: v => STATUS_COL[v.status] || C.text }, { h: "Kn", num: true, f: v => v.spd }, { h: "Draught", num: true, f: v => v.draught }, { h: "Area", f: v => esc(v.area) }, { h: "Nearest port", f: v => esc(v.port) },
          { h: "AIS destination", f: v => esc(v.dest) }, { h: "Next port (Signal)", f: v => v.next_port ? esc(v.next_port) + (v.dest_area ? ` <span style="color:${C.muted}">${esc(v.dest_area)}</span>` : "") : null }, { h: "ETA", f: v => v.eta ? v.eta.replace("T", " ") : null },
          { h: "Operator", f: v => esc(v.op) }, { h: "Lat / Lon", f: v => `${v.lat}, ${v.lon}` }, { h: "AIS (UTC)", f: v => v.ts ? v.ts.replace("T", " ") : null, color: () => C.muted },
        ], sorted, { maxH: 480 });
        body.appendChild(card(`Vessel list — ${sorted.length.toLocaleString()}${vs.length > 400 ? ` of ${vs.length.toLocaleString()} (narrow with filters/search)` : ""} · newest AIS first`, tw));
        body.appendChild(stamp(d, `${d.source.laden_def} · positions older than 30 days excluded`));
      }

      // ── CRUDE FLOWS (voyages) ──
      async function loadFlows(force) {
        const fs = vstate.flows;
        if (!fs.data || force || fs.data.days !== fs.days) {
          body.innerHTML = `<div style="color:${C.muted};padding:30px;text-align:center">Loading ${fs.days}-day voyage flows from Signal…</div>`;
          try { fs.data = await (await fetch(`/api/signal/flows?days=${fs.days}${force ? "&refresh=1" : ""}`)).json(); }
          catch (e) { body.innerHTML = `<div style="color:${C.red};padding:30px">${e.message}</div>`; return; }
        }
        if (!fs.data.available) return failBox("voyages", fs.data);
        drawFlows();
      }
      function drawFlows() {
        const fs = vstate.flows, d = fs.data;
        body.innerHTML = "";
        const c = el("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginBottom: "14px" } });
        c.appendChild(lbl("WINDOW"));
        [90, 180, 365, 730].forEach(n => c.appendChild(pill(n >= 365 ? (n / 365) + "y" : n + "d", fs.days === n, () => { fs.days = n; loadFlows(false); })));
        c.appendChild(gap()); c.appendChild(lbl("LOAD REGION"));
        const srcSel = el("select", { style: { background: "#0b1220", color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "4px 8px", fontSize: "12px" } });
        const srcs = Object.keys(d.by_source).filter(s => s !== "Other").concat(["Other"]);
        ["ALL"].concat(srcs).forEach(s => { const o = el("option", { value: s }, s === "ALL" ? "All load regions" : s); if (s === fs.src) o.selected = true; srcSel.appendChild(o); });
        srcSel.addEventListener("change", () => { fs.src = srcSel.value; drawFlows(); }); c.appendChild(srcSel);
        c.appendChild(refreshBtn(() => loadFlows(true)));
        body.appendChild(c);

        const W = d.weeks.length, full = W - 1; // last week is partial
        const tot = fs.src === "ALL" ? d.total_bbl : (d.by_source[fs.src] || { bbl: [] }).bbl;
        const last4 = tot.slice(Math.max(0, full - 4), full), prev4 = tot.slice(Math.max(0, full - 8), full - 4);
        const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
        const l4 = avg(last4) / 7 / 1e3, p4 = avg(prev4) / 7 / 1e3;
        const ly = tot.slice(Math.max(0, full - 56), full - 48); const lyv = ly.length === 8 ? avg(ly.slice(0, 4)) / 7 / 1e3 : null;
        const onw = d.on_water.reduce((a, r) => a + r.bbl, 0), onwN = d.on_water.reduce((a, r) => a + r.n, 0), sanc = d.on_water.reduce((a, r) => a + r.sanctioned, 0);
        const kpi = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: "10px", marginBottom: "14px" } });
        kpi.appendChild(kpiCard(`Dirty loadings · 4-wk avg${fs.src === "ALL" ? "" : " · " + fs.src}`, `${(l4/1000).toFixed(2)} mb/d`, `prior 4 wks ${(p4/1000).toFixed(2)} mb/d (${p4 ? ((l4 - p4) / p4 * 100 >= 0 ? "▲" : "▼") + Math.abs((l4 - p4) / p4 * 100).toFixed(0) + "%" : "—"})${lyv ? ` · yr-ago ${(lyv/1000).toFixed(2)}` : ""}`, C.amber));
        kpi.appendChild(kpiCard("Last full week", `${(tot[full - 1] / 1e6).toFixed(1)} mb`, `w/c ${d.weeks[full - 1]} · partial current wk ${(tot[W - 1] / 1e6).toFixed(1)} mb`, C.cyan));
        kpi.appendChild(kpiCard("Dirty cargo on the water", `${(onw / 1e6).toFixed(0)} mb`, `${onwN.toLocaleString()} laden voyages en route · VLCC ${((d.on_water_by_class.VLCC || {}).bbl / 1e6 || 0).toFixed(0)} / Suez ${((d.on_water_by_class.Suezmax || {}).bbl / 1e6 || 0).toFixed(0)} / Afra ${((d.on_water_by_class.Aframax || {}).bbl / 1e6 || 0).toFixed(0)} mb`, C.green));
        kpi.appendChild(kpiCard("On sanctioned vessels", `${onwN ? (sanc / onwN * 100).toFixed(0) : 0}%`, `${sanc} of ${onwN} en-route voyages flagged EU / OFAC / OFSI`, C.red));
        body.appendChild(kpi);

        const wkDiv = el("div", { style: { height: "360px" } });
        body.appendChild(card(`Weekly dirty loadings by load region — ${fs.src === "ALL" ? "top 12 regions, stacked" : fs.src + " by vessel class"} (mb / week; last bar is the partial current week)`, wkDiv));
        loadPlotly(() => {
          let traces;
          if (fs.src === "ALL") traces = srcs.map((s, i) => ({ type: "bar", name: s, x: d.weeks, y: d.by_source[s].bbl.map(v => v / 1e6), marker: { color: s === "Other" ? "#334155" : PAL[i % PAL.length] }, customdata: d.by_source[s].n, hovertemplate: "%{fullData.name}<br>%{y:.1f} mb · %{customdata} voyages<extra></extra>" }));
          else traces = [{ type: "bar", name: fs.src, x: d.weeks, y: d.by_source[fs.src].bbl.map(v => v / 1e6), marker: { color: C.amber }, customdata: d.by_source[fs.src].n, hovertemplate: "%{y:.1f} mb · %{customdata} voyages<extra></extra>" }];
          traces.push({ type: "scatter", mode: "lines", name: "4-wk avg (total)", x: d.weeks.slice(0, full), y: movAvg(tot.slice(0, full), 4).map(v => v / 1e6), line: { color: "#e8edf8", width: 1.5 } });
          Plotly.newPlot(wkDiv, traces, { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB }, barmode: "stack", yaxis: { ...AXB, title: { text: "mb / week", font: { size: 10, color: C.muted } } }, margin: { t: 10, b: 60, l: 50, r: 20 }, legend: { ...plotLayout.legend, font: { size: 10 } } }, { responsive: true, displayModeBar: false });
        });

        const clsDiv = el("div", { style: { height: "260px" } });
        const two = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginBottom: "14px" } });
        two.appendChild(card("Weekly loadings by vessel class (all regions, mb)", clsDiv, { marginBottom: "0" }));
        const cgDiv = el("div", { style: { height: "260px" } });
        two.appendChild(card("Dirty cargo mix — last 90 days of loadings", cgDiv, { marginBottom: "0" }));
        body.appendChild(two);
        loadPlotly(() => {
          Plotly.newPlot(clsDiv, d.classes.map(cl => ({ type: "bar", name: cl, x: d.weeks, y: d.by_class_bbl[cl].map(v => v / 1e6), marker: { color: CLASS_COL[cl] } })), { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB }, barmode: "stack", margin: { t: 10, b: 50, l: 45, r: 10 } }, { responsive: true, displayModeBar: false });
          const cg = d.cargo_90d.slice(0, 8);
          Plotly.newPlot(cgDiv, [{ type: "pie", hole: 0.55, labels: cg.map(x => x.cargo), values: cg.map(x => x.bbl), marker: { colors: PAL }, textinfo: "label+percent", textposition: "inside", insidetextorientation: "horizontal", textfont: { size: 10 }, hovertemplate: "%{label}<br>%{value:,.0f} bbl · %{percent}<extra></extra>" }], { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB }, showlegend: false, margin: { t: 10, b: 10, l: 10, r: 10 } }, { responsive: true, displayModeBar: false });
        });

        // origin→destination heatmap (90d)
        const mx = fs.src === "ALL" ? d.matrix_90d : d.matrix_90d.filter(r => r.src === fs.src);
        const srcTot = {}, dstTot = {}; mx.forEach(r => { srcTot[r.src] = (srcTot[r.src] || 0) + r.bbl; dstTot[r.dst] = (dstTot[r.dst] || 0) + r.bbl; });
        const S = Object.keys(srcTot).sort((a, b) => srcTot[b] - srcTot[a]).slice(0, 14), D = Object.keys(dstTot).sort((a, b) => dstTot[b] - dstTot[a]).slice(0, 16);
        const z = S.map(s => D.map(dd => { const r = mx.find(x => x.src === s && x.dst === dd); return r ? r.bbl / 1e6 : 0; }));
        const hmDiv = el("div", { style: { height: Math.max(300, 34 * S.length + 120) + "px" } });
        body.appendChild(card(`Load region → discharge region — last 90 days of loadings (mb; "Unknown / in transit" = discharge not yet declared)`, hmDiv));
        loadPlotly(() => {
          Plotly.newPlot(hmDiv, [{ type: "heatmap", z, x: D, y: S, colorscale: [[0, "#0b1220"], [0.25, "#1e3a5f"], [0.6, "#0e7490"], [1, "#f5b90f"]], showscale: true, colorbar: { thickness: 8, tickfont: { color: C.muted, size: 9 } }, hovertemplate: "%{y} → %{x}<br>%{z:.1f} mb<extra></extra>", text: z.map(r => r.map(v => v >= 1 ? v.toFixed(0) : "")), texttemplate: "%{text}", textfont: { size: 9, color: "#e8edf8" } }],
            { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB }, margin: { t: 10, b: 120, l: 160, r: 20 }, xaxis: { ...AXB, tickangle: -40, tickfont: { size: 10 } }, yaxis: { ...AXB, autorange: "reversed", tickfont: { size: 10 } } }, { responsive: true, displayModeBar: false });
        });

        const ow = table([{ h: "Discharge region (declared / estimated)", f: r => esc(r.dst) }, { h: "Voyages", num: true, f: r => r.n }, { h: "mb", num: true, f: r => (r.bbl / 1e6).toFixed(1) }, { h: "Share", num: true, f: r => (r.bbl / onw * 100).toFixed(1) + "%" }, { h: "Sanctioned vessels", num: true, f: r => r.sanctioned || null, color: () => C.red }], d.on_water.slice(0, 30), { maxH: 380 });
        body.appendChild(card(`Dirty cargo currently on the water by destination — ${(onw / 1e6).toFixed(0)} mb on ${onwN.toLocaleString()} laden voyages (sailed from load port, not yet arrived)`, ow));
        body.appendChild(stamp(d, `${d.source.filter} · week = ${d.source.date} · quantity = ${d.source.qty}`));
      }

      // ── TONNAGE LISTS ──
      const OPS_COL = { "Ballast Unfixed": C.green, "Ballast Fixed": C.cyan, "Discharging": "#60a5fa", "Waiting to Discharge": "#818cf8", "Laden": C.muted, "Loading": C.gold, "Waiting to Load": "#fb923c", "Repairs": C.red };
      const BUCKET_COL = ["#10b981", "#22d3ee", "#38bdf8", "#8b5cf6", "#475569"];
      async function loadTonnage(force) {
        const ts = vstate.tonnage;
        if (!ts.data || force || ts.data.days !== ts.days) {
          body.innerHTML = `<div style="color:${C.muted};padding:30px;text-align:center">Loading tonnage lists from Signal…</div>`;
          try { ts.data = await (await fetch(`/api/signal/tonnage?days=${ts.days}${force ? "&refresh=1" : ""}`)).json(); }
          catch (e) { body.innerHTML = `<div style="color:${C.red};padding:30px">${e.message}</div>`; return; }
        }
        if (!ts.data.available) return failBox("tonnage lists", ts.data);
        if (!ts.port || !ts.data.ports.some(p => p.port === ts.port)) ts.port = (ts.data.ports.find(p => p.port === "Ras Tanura") || ts.data.ports[0] || {}).port;
        drawTonnage();
      }
      function drawTonnage() {
        const ts = vstate.tonnage, d = ts.data;
        body.innerHTML = "";
        const c = el("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginBottom: "14px" } });
        c.appendChild(lbl("HISTORY"));
        [30, 90, 180, 365].forEach(n => c.appendChild(pill(n >= 365 ? "1y" : n + "d", ts.days === n, () => { ts.days = n; loadTonnage(false); })));
        c.appendChild(gap()); c.appendChild(lbl("LOAD PORT"));
        const pSel = el("select", { style: { background: "#0b1220", color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "4px 8px", fontSize: "12px" } });
        d.ports.slice().sort((a, b) => a.port.localeCompare(b.port)).forEach(p => { const o = el("option", { value: p.port }, `${p.port} (${p.area}) — ${p.config_classes.join("/")}`); if (p.port === ts.port) o.selected = true; pSel.appendChild(o); });
        pSel.addEventListener("change", () => { ts.port = pSel.value; drawTonnage(); }); c.appendChild(pSel);
        c.appendChild(refreshBtn(() => loadTonnage(true)));
        body.appendChild(c);

        const sumB = (p, cl, bs) => bs.reduce((a, b) => a + ((p.by_class_bucket[cl] || {})[b] || 0), 0);
        const promptAll = p => d.classes.reduce((a, cl) => a + sumB(p, cl, ["0-5", "6-10", "11-15"]), 0);
        // overview: prompt-available by port
        const kpi = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: "8px", marginBottom: "14px" } });
        d.ports.forEach(p => {
          const h = d.history[p.port]; let delta = null;
          if (h && d.history_dates.length > 8) { const tot = d.history_dates.map((_, i) => d.classes.reduce((a, cl) => a + (h[cl][i] || 0), 0)); const now = tot.slice(-1)[0], wk = tot[tot.length - 8]; delta = wk ? (now - wk) / wk * 100 : null; }
          const k = el("div", { style: { background: p.port === ts.port ? "#0f1a2e" : C.card, border: `1px solid ${p.port === ts.port ? C.amber : C.border}`, borderRadius: "10px", padding: "9px 11px", cursor: "pointer" }, onClick: () => { ts.port = p.port; drawTonnage(); } });
          k.appendChild(el("div", { style: { fontSize: "10.5px", color: C.muted, fontWeight: "700", textTransform: "uppercase", letterSpacing: ".4px" } }, `${p.port} · ${p.config_classes.join("/")}`));
          const row = el("div", { style: { display: "flex", alignItems: "baseline", gap: "6px", marginTop: "3px" } });
          row.appendChild(el("span", { style: { fontSize: "19px", fontWeight: "800", color: C.text } }, String(p.prompt_available)));
          row.appendChild(el("span", { style: { fontSize: "10px", color: C.muted } }, `open ≤15d · ${p.total} ≤30d`));
          k.appendChild(row);
          if (delta != null) k.appendChild(el("div", { style: { fontSize: "10.5px", color: delta >= 0 ? C.green : C.red } }, `${delta >= 0 ? "▲" : "▼"} ${Math.abs(delta).toFixed(0)}% vs 7d ago`));
          kpi.appendChild(k);
        });
        body.appendChild(kpi);

        const p = d.ports.find(x => x.port === ts.port); if (!p) return;
        const hasCls = d.classes.filter(cl => Object.values(p.by_class_bucket[cl] || {}).some(v => v));
        const two = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginBottom: "14px" } });
        const bDiv = el("div", { style: { height: "280px" } }); two.appendChild(card(`${p.port} — vessels by days to ETA and class (all statuses, ${d.as_of})`, bDiv, { marginBottom: "0" }));
        const oDiv = el("div", { style: { height: "280px" } }); two.appendChild(card(`${p.port} — operational status of vessels within 30 days`, oDiv, { marginBottom: "0" }));
        body.appendChild(two);
        loadPlotly(() => {
          Plotly.newPlot(bDiv, hasCls.map(cl => ({ type: "bar", name: cl, x: d.buckets.map(b => b + " d"), y: d.buckets.map(b => p.by_class_bucket[cl][b] || 0), marker: { color: CLASS_COL[cl] } })), { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB }, barmode: "group", margin: { t: 10, b: 40, l: 40, r: 10 }, xaxis: { ...AXB, type: "category" }, yaxis: { ...AXB, title: { text: "vessels", font: { size: 10, color: C.muted } } } }, { responsive: true, displayModeBar: false });
          const ops = Object.entries(p.by_ops).sort((a, b) => b[1] - a[1]);
          Plotly.newPlot(oDiv, [{ type: "bar", orientation: "h", y: ops.map(o => o[0]), x: ops.map(o => o[1]), marker: { color: ops.map(o => OPS_COL[o[0]] || C.muted) }, text: ops.map(o => o[1]), textposition: "outside", textfont: { color: C.text, size: 10 } }], { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB }, margin: { t: 10, b: 30, l: 140, r: 40 }, xaxis: { ...AXB, type: "linear" }, yaxis: { ...AXB, type: "category", autorange: "reversed" } }, { responsive: true, displayModeBar: false });
        });

        const h = d.history[p.port];
        const hDiv = el("div", { style: { height: "300px" } });
        body.appendChild(card(`${p.port} — open tonnage able to arrive within 15 days, daily history (${d.history_def})`, hDiv));
        loadPlotly(() => {
          const traces = h ? d.classes.filter(cl => h[cl].some(v => v)).map(cl => ({ type: "bar", name: cl, x: d.history_dates, y: h[cl], marker: { color: CLASS_COL[cl] } })) : [];
          if (h) { const tot = d.history_dates.map((_, i) => d.classes.reduce((a, cl) => a + (h[cl][i] || 0), 0)); traces.push({ type: "scatter", mode: "lines", name: "7d avg", x: d.history_dates, y: movAvg(tot, 7), line: { color: "#e8edf8", width: 1.5 } }); }
          Plotly.newPlot(hDiv, traces, { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB }, barmode: "stack", margin: { t: 10, b: 50, l: 40, r: 10 }, yaxis: { ...AXB, title: { text: "open vessels ≤15d", font: { size: 10, color: C.muted } } } }, { responsive: true, displayModeBar: false });
        });

        // all-ports summary table
        const tw = table([
          { h: "Load port", f: r => `<b>${esc(r.port)}</b> <span style="color:${C.muted}">${esc(r.area)}</span>` }, { h: "List class", f: r => r.config_classes.join(" / ") },
          { h: "Open ≤15d", num: true, f: r => r.prompt_available, color: () => C.green }, { h: "Total ≤30d", num: true, f: r => r.total },
          ...d.classes.map(cl => ({ h: cl + " ≤15d", num: true, f: r => sumB(r, cl, ["0-5", "6-10", "11-15"]) || null, color: () => CLASS_COL[cl] })),
          { h: "Ballast unfixed", num: true, f: r => r.by_ops["Ballast Unfixed"] || null }, { h: "Ballast fixed", num: true, f: r => r.by_ops["Ballast Fixed"] || null }, { h: "Laden", num: true, f: r => r.by_ops["Laden"] || null }, { h: "On subs / poss. fixed", num: true, f: r => ((r.by_com["On Subs"] || 0) + (r.by_com["Poss Fixed"] || 0)) || null },
          { h: "Spot", num: true, f: r => r.by_dep["Spot"] || null }, { h: "Programme / TC", num: true, f: r => ((r.by_dep["Program"] || 0) + (r.by_dep["Contract"] || 0) + (r.by_dep["Relet"] || 0)) || null },
        ], d.ports, { maxH: 460 });
        body.appendChild(card(`All configured load ports — tonnage list ${d.as_of}`, tw));
        body.appendChild(stamp(d, `configurations from ${d.source.config} · distinct vessels per port/day · negative DaysToETA (already passed) excluded`));
      }

      // ── FIXTURES (spot fixtures reported on voyages) ──
      const FX_STATUS_COL = { OnSubs: "#38bdf8", FullyFixed: C.green, PossFixed: C.gold, Failed: C.red, Unknown: C.muted };
      const FX_STATUS_LBL = { OnSubs: "On Subs", FullyFixed: "Fully Fixed", PossFixed: "Poss. Fixed", Failed: "Failed", Unknown: "?" };
      const fxRate = r => r.rate == null ? null : (r.rate_type === "WS" ? `WS ${r.rate % 1 ? r.rate.toFixed(1) : r.rate.toFixed(0)}` : r.rate_type === "LS" ? `$${r.rate >= 1e6 ? (r.rate / 1e6).toFixed(2) + "M" : (r.rate / 1e3).toFixed(0) + "k"} LS` : `${r.rate} ${r.rate_type || ""}`);
      const fxQty = r => r.qty != null && r.qty_unit ? (/tonne/i.test(r.qty_unit) ? `${(r.qty / 1000).toFixed(0)} kt` : `${r.qty.toLocaleString()} ${r.qty_unit}`) : (r.bbl ? `${(r.bbl / 1e6).toFixed(2)} mb` : null);
      const fxLaycan = r => !r.laycan_from ? null : (r.laycan_to && r.laycan_to !== r.laycan_from ? `${r.laycan_from.slice(5)} → ${r.laycan_to.slice(5)}` : r.laycan_from.slice(5));
      const median = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
      async function loadFixtures(force) {
        const fs = vstate.fixtures;
        if (!fs.data || force || fs.data.days !== fs.days) {
          body.innerHTML = `<div style="color:${C.muted};padding:30px;text-align:center">Loading fixtures from Signal…</div>`;
          try { fs.data = await (await fetch(`/api/signal/fixtures?days=${fs.days}${force ? "&refresh=1" : ""}`)).json(); }
          catch (e) { body.innerHTML = `<div style="color:${C.red};padding:30px">${e.message}</div>`; return; }
          if (state.view !== "fixtures") return;
        }
        if (!fs.data.available) return failBox("fixtures", fs.data);
        drawFixtures();
      }
      function drawFixtures() {
        const fs = vstate.fixtures, d = fs.data;
        body.innerHTML = "";
        const c = el("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginBottom: "10px" } });
        c.appendChild(lbl("FIXTURE DATE"));
        [[3, "Last 3d"], [7, "7d"], [14, "14d"], [30, "30d"], [60, "60d"]].forEach(([n, l]) => c.appendChild(pill(l, fs.days === n, () => { fs.days = n; loadFixtures(false); })));
        c.appendChild(gap()); c.appendChild(lbl("CLASS"));
        ["All", "VLCC", "Suezmax", "Aframax"].forEach(cl => c.appendChild(pill(cl, fs.cls === cl, () => { fs.cls = cl; drawFixtures(); }, CLASS_COL[cl])));
        c.appendChild(refreshBtn(() => loadFixtures(true)));
        body.appendChild(c);
        const c2 = el("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginBottom: "14px" } });
        c2.appendChild(lbl("STATE"));
        ["All", ...d.statuses].forEach(st => c2.appendChild(pill(st === "All" ? "All" : FX_STATUS_LBL[st], fs.status === st, () => { fs.status = st; drawFixtures(); }, st === "All" ? null : FX_STATUS_COL[st])));
        c2.appendChild(gap()); c2.appendChild(lbl("LOAD AREA"));
        const areas = [...new Set(d.rows.map(r => r.load_area).filter(Boolean))].sort();
        const aSel = el("select", { style: { background: "#0b1220", color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "4px 8px", fontSize: "12px" } });
        ["All", ...areas].forEach(a => { const o = el("option", { value: a }, a); if (a === fs.area) o.selected = true; aSel.appendChild(o); });
        aSel.addEventListener("change", () => { fs.area = aSel.value; drawFixtures(); }); c2.appendChild(aSel);
        c2.appendChild(gap());
        const qIn = el("input", { placeholder: "Find vessel / charterer / port…", value: fs.q, style: { background: "#0b1220", color: C.text, border: `1px solid ${C.border}`, borderRadius: "6px", padding: "5px 9px", fontSize: "12px", width: "230px" } });
        qIn.addEventListener("keydown", e => { if (e.key === "Enter") { fs.q = qIn.value.trim(); drawFixtures(); } });
        qIn.addEventListener("change", () => { fs.q = qIn.value.trim(); drawFixtures(); });
        c2.appendChild(qIn);
        body.appendChild(c2);

        const q = fs.q.toLowerCase();
        const base = d.rows.filter(r => (fs.cls === "All" || r.cls === fs.cls) && (fs.area === "All" || r.load_area === fs.area) && (!q || [r.vessel, r.charterer, r.load_port, r.dis_port, r.operator, r.load_country, r.dis_country].some(v => v && String(v).toLowerCase().includes(q))));
        const rows = base.filter(r => fs.status === "All" || r.status === fs.status);
        const live = base.filter(r => r.status !== "Failed");
        const cnt = st => base.filter(r => r.status === st).length;
        const kpi = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(175px, 1fr))", gap: "10px", marginBottom: "14px" } });
        kpi.appendChild(kpiCard(`Fixtures · last ${d.days}d`, String(live.length), `${cnt("OnSubs")} on subs · ${cnt("FullyFixed")} fully fixed · ${cnt("PossFixed")} poss. · ${cnt("Failed")} failed`, C.amber));
        d.classes.forEach(cl => { const n = live.filter(r => r.cls === cl).length; if (fs.cls === "All" || fs.cls === cl) kpi.appendChild(kpiCard(`${cl} fixtures`, String(n), `${live.filter(r => r.cls === cl && r.status === "OnSubs").length} on subs · ${live.filter(r => r.cls === cl && r.coa).length} COA`, CLASS_COL[cl])); });
        const ag = live.filter(r => /Arabian Gulf|Red Sea|Gulf of Oman/i.test(r.load_area || ""));
        kpi.appendChild(kpiCard("Middle East loading", String(ag.length), `${ag.filter(r => r.load_port && /Fujairah|Khor Fakkan|Sohar|Mina Al Fahal|Duqm|Yanbu|Jeddah|Ras Markaz/i.test(r.load_port)).length} outside Hormuz (Fujairah / Oman / Red Sea)`, "#f472b6"));
        const ws = live.filter(r => r.rate_type === "WS" && r.cls === (fs.cls === "All" ? "VLCC" : fs.cls)).map(r => r.rate), ls = live.filter(r => r.rate_type === "LS" && r.cls === (fs.cls === "All" ? "VLCC" : fs.cls)).map(r => r.rate);
        kpi.appendChild(kpiCard(`${fs.cls === "All" ? "VLCC" : fs.cls} reported rates`, ws.length ? `WS ${median(ws).toFixed(0)}` : (ls.length ? `$${(median(ls) / 1e6).toFixed(2)}M` : "—"), `median · ${ws.length} WS prints${ls.length ? ` · ${ls.length} lump sums, median $${(median(ls) / 1e6).toFixed(2)}M` : ""}`, C.cyan));
        kpi.appendChild(kpiCard("Charterer disclosed", `${live.length ? Math.round(live.filter(r => r.charterer).length / live.length * 100) : 0}%`, `rate disclosed on ${live.length ? Math.round(live.filter(r => r.rate != null).length / live.length * 100) : 0}%`, C.muted));
        body.appendChild(kpi);

        const two = el("div", { style: { display: "grid", gridTemplateColumns: "1.3fr 1fr", gap: "12px", marginBottom: "14px" } });
        const dDiv = el("div", { style: { height: "290px" } }); two.appendChild(card("Fixtures per day by class (excl. failed)", dDiv, { marginBottom: "0" }));
        const aDiv = el("div", { style: { height: "290px" } }); two.appendChild(card("Fixtures by load area and class", aDiv, { marginBottom: "0" }));
        body.appendChild(two);
        const two2 = el("div", { style: { display: "grid", gridTemplateColumns: "1fr 1.3fr", gap: "12px", marginBottom: "14px" } });
        const cDiv = el("div", { style: { height: "300px" } }); two2.appendChild(card("Most active charterers (disclosed only)", cDiv, { marginBottom: "0" }));
        const rDiv = el("div", { style: { height: "300px" } }); two2.appendChild(card("Reported Worldscale prints by fixture time (hover for route)", rDiv, { marginBottom: "0" }));
        body.appendChild(two2);
        loadPlotly(() => {
          const days = [...new Set(live.map(r => r.day))].sort();
          Plotly.newPlot(dDiv, d.classes.map(cl => ({ type: "bar", name: cl, x: days, y: days.map(x => live.filter(r => r.day === x && r.cls === cl).length), marker: { color: CLASS_COL[cl] } })), { ...plotLayout, barmode: "stack", margin: { t: 10, b: 40, l: 35, r: 10 }, xaxis: { ...AXB, type: "date" }, yaxis: { ...AXB, title: { text: "fixtures", font: { size: 10, color: C.muted } } }, legend: { orientation: "h", y: 1.1, font: { size: 10 } } }, { responsive: true, displayModeBar: false });
          const ac = {}; live.forEach(r => { const a = r.load_area || "Unknown"; ac[a] = ac[a] || {}; ac[a][r.cls] = (ac[a][r.cls] || 0) + 1; });
          const al = Object.keys(ac).sort((a, b) => Object.values(ac[a]).reduce((x, y) => x + y, 0) - Object.values(ac[b]).reduce((x, y) => x + y, 0)).slice(-14);
          Plotly.newPlot(aDiv, d.classes.map(cl => ({ type: "bar", orientation: "h", name: cl, y: al, x: al.map(a => ac[a][cl] || 0), marker: { color: CLASS_COL[cl] } })), { ...plotLayout, barmode: "stack", showlegend: false, margin: { t: 10, b: 30, l: 150, r: 10 }, xaxis: { ...AXB }, yaxis: { ...AXB, type: "category" } }, { responsive: true, displayModeBar: false });
          const ch = {}; live.filter(r => r.charterer).forEach(r => { ch[r.charterer] = ch[r.charterer] || {}; ch[r.charterer][r.cls] = (ch[r.charterer][r.cls] || 0) + 1; });
          const cl2 = Object.keys(ch).sort((a, b) => Object.values(ch[a]).reduce((x, y) => x + y, 0) - Object.values(ch[b]).reduce((x, y) => x + y, 0)).slice(-15);
          Plotly.newPlot(cDiv, d.classes.map(cl => ({ type: "bar", orientation: "h", name: cl, y: cl2, x: cl2.map(a => ch[a][cl] || 0), marker: { color: CLASS_COL[cl] } })), { ...plotLayout, barmode: "stack", showlegend: false, margin: { t: 10, b: 30, l: 150, r: 10 }, xaxis: { ...AXB }, yaxis: { ...AXB, type: "category" } }, { responsive: true, displayModeBar: false });
          Plotly.newPlot(rDiv, d.classes.map(cl => { const rs = live.filter(r => r.cls === cl && r.rate_type === "WS"); return { type: "scatter", mode: "markers", name: cl, x: rs.map(r => r.fixed_at), y: rs.map(r => r.rate), text: rs.map(r => `${r.vessel} · ${r.load_port || "?"} → ${r.dis_port || "?"} · ${r.charterer || "n/d"}`), hovertemplate: "%{text}<br>WS %{y}<extra></extra>", marker: { color: CLASS_COL[cl], size: 8, opacity: .85 } }; }), { ...plotLayout, margin: { t: 10, b: 40, l: 45, r: 10 }, xaxis: { ...AXB, type: "date" }, yaxis: { ...AXB, title: { text: "Worldscale", font: { size: 10, color: C.muted } } }, legend: { orientation: "h", y: 1.1, font: { size: 10 } } }, { responsive: true, displayModeBar: false });
        });

        const badge = st => `<span style="border:1px solid ${FX_STATUS_COL[st] || C.muted};color:${FX_STATUS_COL[st] || C.muted};border-radius:4px;padding:1px 6px;font-size:10.5px;font-weight:700">${FX_STATUS_LBL[st] || esc(st)}</span>`;
        const tw = table([
          { h: "Vessel", f: r => `<b>${esc(r.vessel)}</b> <span style="color:${C.muted}">(${r.built || "?"}, ${r.dwt_k ? r.dwt_k + "k" : "?"})</span><br><span style="color:${C.muted};font-size:10.5px">${esc(r.operator || "")}</span>${r.sanctioned ? ` <span style="color:${C.red};font-size:10px;font-weight:700">SANCTIONED ${esc(r.sanctioned)}</span>` : ""}` },
          { h: "Class", f: r => r.cls, color: r => CLASS_COL[r.cls] || C.text },
          { h: "Fixture date", f: r => (r.fixed_at || "").replace("T", " ").slice(0, 16) },
          { h: "State", f: r => badge(r.status) + (r.coa ? ` <span style="color:${C.muted};font-size:10px">COA</span>` : "") + (r.hold ? ` <span style="color:${C.muted};font-size:10px">HOLD</span>` : "") },
          { h: "Laycan", f: fxLaycan },
          { h: "Load", f: r => r.load_port ? `${esc(r.load_port)}<br><span style="color:${C.muted};font-size:10.5px">${esc(r.load_area || "")}</span>` : null },
          { h: "Discharge", f: r => r.dis_port ? `${esc(r.dis_port)}<br><span style="color:${C.muted};font-size:10.5px">${esc(r.dis_country || "")}</span>` : null },
          { h: "Charterer", f: r => esc(r.charterer || "") },
          { h: "Rate", num: true, f: fxRate, color: () => C.cyan },
          { h: "Quantity", num: true, f: fxQty },
          { h: "Cargo", f: r => esc(r.cargo || r.cargo_group || "") },
        ], rows, { maxH: 620 });
        body.appendChild(card(`Fixture list — ${rows.length} of ${d.rows.length} fixtures in the last ${d.days} days (newest first)`, tw));
        body.appendChild(stamp(d, `VLCC / Suezmax / Aframax DPP only · fixtures are those Signal has matched to a voyage, so a few broker-only reports on the Signal screen (no voyage yet) won't appear · rates shown as reported (WS points or lump sum $), not normalised · TCE / broker / source fields are not in the data warehouse`));
      }

      // ── HORMUZ FLOWS (observed + reconstructed dark transits) ──
      async function loadHormuz(force) {
        const hs = vstate.hormuz;
        clearTimeout(hs.timer);
        const need = !hs.data || force || hs.data.days !== hs.days || hs.data.status === "building";
        if (need) {
          if (!hs.data || hs.data.days !== hs.days || force) body.innerHTML = `<div style="color:${C.muted};padding:30px;text-align:center">Loading ${hs.days}-day Hormuz reconstruction from Signal…</div>`;
          let d;
          try { d = await (await fetch(`/api/signal/hormuz?days=${hs.days}${force ? "&refresh=1" : ""}`)).json(); }
          catch (e) { body.innerHTML = `<div style="color:${C.red};padding:30px">${e.message}</div>`; return; }
          if (state.view !== "hormuz") return;
          if (d.available && d.status === "building") {
            hs.data = { days: hs.days, status: "building" };
            const since = d.started_at ? Math.round(Date.now() / 1000 - d.started_at) : 0;
            body.innerHTML = `<div style="color:${C.muted};padding:40px;text-align:center;line-height:1.8"><div style="font-size:22px">⏳</div>Signal is rebuilding the Hormuz dataset (waypoint fixes ⋈ daily AIS zone changes ⋈ voyages)…<br><span style="font-size:11.5px">first build takes 1–2 minutes · running for ${since}s · this page refreshes automatically</span></div>`;
            hs.timer = setTimeout(() => { if (state.view === "hormuz") loadHormuz(false); }, 6000);
            return;
          }
          if (d.available && d.status === "error") { body.innerHTML = ""; body.appendChild(card(null, `Hormuz build failed: ${esc(d.error)} — click Refresh to retry.`)); body.appendChild(refreshBtn(() => loadHormuz(true))); return; }
          hs.data = d;
        }
        if (!hs.data.available) return failBox("Hormuz flows", hs.data);
        drawHormuz();
      }
      function drawHormuz() {
        const hs = vstate.hormuz, d = hs.data, n = d.dates.length;
        body.innerHTML = "";
        const ma = a => movAvg(a, 7);
        const add = (...arrs) => d.dates.map((_, i) => arrs.reduce((s, a) => s + (a[i] || 0), 0));
        const fmt = (v, p) => v == null ? "—" : Number(v).toFixed(p == null ? 2 : p);
        const pct = (a, b) => b ? ((a - b) / b * 100 >= 0 ? "▲" : "▼") + Math.abs((a - b) / b * 100).toFixed(0) + "%" : "—";
        const c = el("div", { style: { display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginBottom: "14px" } });
        c.appendChild(lbl("WINDOW"));
        [90, 180, 270, 365].forEach(k => c.appendChild(pill(k === 365 ? "1y" : k + "d", hs.days === k, () => { hs.days = k; loadHormuz(false); })));
        c.appendChild(gap()); c.appendChild(lbl("CARGO"));
        [["all", "Crude + products"], ["dirty", "Dirty (crude / fuel oil)"]].forEach(([k, l]) => c.appendChild(pill(l, hs.cargo === k, () => { hs.cargo = k; drawHormuz(); })));
        c.appendChild(refreshBtn(() => loadHormuz(true)));
        body.appendChild(c);

        const K = d.kpi, ev = d.exit_vol_mb, cnt = d.counts;
        const total = add(ev.mainstream, ev.sanctioned, ev.dark_unsanctioned, ev.dark_sanctioned);
        const confirmed = add(ev.mainstream, ev.sanctioned);
        const dark = add(ev.dark_unsanctioned, ev.dark_sanctioned);
        const kpi = el("div", { style: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: "10px", marginBottom: "14px" } });
        kpi.appendChild(kpiCard(`Hormuz oil exits · 7d to ${K.asof}`, `${fmt(K.exit_7d_mbd)} mb/d`, `prior 7d ${fmt(K.exit_prev7d_mbd)} (${pct(K.exit_7d_mbd, K.exit_prev7d_mbd)}) · first 30d of window ${fmt(K.exit_first30d_mbd)} mb/d`, C.amber));
        kpi.appendChild(kpiCard("of which AIS-confirmed", `${fmt(K.exit_confirmed_7d_mbd)} mb/d`, `waypoint fix at the strait · laden VLCC / Suezmax / Aframax`, C.green));
        kpi.appendChild(kpiCard("of which dark / unobserved", `${fmt(K.exit_dark_7d_mbd)} mb/d`, `${(K.dark_share_30d * 100).toFixed(0)}% of exits over the last 30d had no strait fix · ${d.dark_transits_total} reconstructed laden transits in window`, C.red));
        kpi.appendChild(kpiCard("Crossings · 7d avg / day", `${fmt(K.out_7d_per_day, 1)} out · ${fmt(K.in_7d_per_day, 1)} in`, `all DPP tankers, laden + ballast, confirmed + reconstructed`, C.cyan));
        body.appendChild(kpi);

        // Fig 1 — exit volume estimate: current (incl. dark) vs what AIS showed
        const f1 = el("div", { style: { height: "340px" } });
        body.appendChild(card(`Oil & product volumes exiting Hormuz — 7-day moving average, mb/d (${d.start} → ${d.end}; last 1–2 days incomplete)`, f1));
        loadPlotly(() => {
          Plotly.newPlot(f1, [
            { type: "bar", name: "Daily total (incl. dark)", x: d.dates, y: total, marker: { color: "rgba(245,185,15,.18)" }, hovertemplate: "%{x}<br>%{y:.2f} mb<extra>daily</extra>" },
            { type: "scatter", mode: "lines", name: "Current estimate (AIS-confirmed + reconstructed dark transits)", x: d.dates, y: ma(total), line: { color: C.amber, width: 2.5 }, hovertemplate: "%{x}<br>%{y:.2f} mb/d<extra>current</extra>" },
            { type: "scatter", mode: "lines", name: "AIS-confirmed only (what was visible at the strait)", x: d.dates, y: ma(confirmed), line: { color: "#94a3b8", width: 1.8, dash: "dash" }, hovertemplate: "%{x}<br>%{y:.2f} mb/d<extra>confirmed</extra>" },
            { type: "scatter", mode: "lines", name: "First-30-day average of window", x: [d.dates[0], d.dates[n - 1]], y: [K.exit_first30d_mbd, K.exit_first30d_mbd], line: { color: "#475569", width: 1, dash: "dot" }, hoverinfo: "skip" },
          ], { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB, title: { text: "mb/d", font: { size: 10, color: C.muted } }, rangemode: "tozero" }, margin: { t: 10, b: 40, l: 45, r: 10 }, legend: { ...plotLayout.legend, orientation: "h", y: 1.08, font: { size: 10 } } }, { responsive: true, displayModeBar: false });
        });

        // Fig 2 — crossings out / in
        const f2 = el("div", { style: { height: "320px" } });
        body.appendChild(card("Daily Hormuz crossings — outbound vs inbound tankers, 7-day moving average (VLCC / Suezmax / Aframax; dashed = laden only)", f2));
        const outAll = add(cnt.out_laden, cnt.out_ballast, cnt.out_dark), inAll = add(cnt.in_laden, cnt.in_ballast, cnt.in_dark);
        const outLaden = add(cnt.out_laden, cnt.out_laden_dark), inLaden = add(cnt.in_laden, cnt.in_laden_dark);
        loadPlotly(() => {
          Plotly.newPlot(f2, [
            { type: "bar", name: "Outbound (daily)", x: d.dates, y: outAll, marker: { color: "rgba(56,189,248,.18)" }, hovertemplate: "%{x}<br>%{y} out<extra></extra>" },
            { type: "bar", name: "Inbound (daily)", x: d.dates, y: inAll.map(v => -v), marker: { color: "rgba(139,92,246,.18)" }, customdata: inAll, hovertemplate: "%{x}<br>%{customdata} in<extra></extra>" },
            { type: "scatter", mode: "lines", name: "Outbound, all tankers", x: d.dates, y: ma(outAll), line: { color: C.cyan, width: 2.2 } },
            { type: "scatter", mode: "lines", name: "Outbound, laden", x: d.dates, y: ma(outLaden), line: { color: C.cyan, width: 1.4, dash: "dash" } },
            { type: "scatter", mode: "lines", name: "Inbound, all tankers", x: d.dates, y: ma(inAll).map(v => -v), customdata: ma(inAll), line: { color: C.purple, width: 2.2 }, hovertemplate: "%{x}<br>%{customdata:.1f}/d in<extra></extra>" },
            { type: "scatter", mode: "lines", name: "Inbound, laden", x: d.dates, y: ma(inLaden).map(v => -v), customdata: ma(inLaden), line: { color: C.purple, width: 1.4, dash: "dash" }, hovertemplate: "%{x}<br>%{customdata:.1f}/d in laden<extra></extra>" },
            { type: "scatter", mode: "lines", name: "Outbound with no strait fix (reconstructed)", x: d.dates, y: ma(cnt.out_dark), line: { color: C.red, width: 1.4 } },
          ], { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB, title: { text: "vessels / day  (in shown below zero)", font: { size: 10, color: C.muted } } }, barmode: "overlay", margin: { t: 10, b: 40, l: 45, r: 10 }, legend: { ...plotLayout.legend, orientation: "h", y: 1.08, font: { size: 10 } } }, { responsive: true, displayModeBar: false });
        });

        // Fig 3 — exits by visibility / sanction status, or by cargo
        const f3 = el("div", { style: { height: "340px" } });
        const f3c = el("div", { style: { display: "flex", gap: "6px", marginBottom: "8px" } });
        [["status", "Mainstream / sanctioned / dark"], ["cargo", "Crude / fuel oil / clean"]].forEach(([k, l]) => f3c.appendChild(pill(l, hs.split === k, () => { hs.split = k; drawHormuz(); })));
        const f3w = el("div", {}); f3w.appendChild(f3c); f3w.appendChild(f3);
        body.appendChild(card("Volumes exiting Hormuz by vessel visibility — 7-day moving average, mb/d (stacked)", f3w));
        loadPlotly(() => {
          const S = hs.split === "status"
            ? [["Mainstream (AIS-visible, not sanctioned)", ev.mainstream, "#38bdf8"], ["Sanctioned vessel, AIS-visible at strait", ev.sanctioned, "#f5b90f"], ["Dark transit, not sanctioned", ev.dark_unsanctioned, "#fb923c"], ["Dark transit, sanctioned", ev.dark_sanctioned, "#ef4444"]]
            : [["Crude / condensate", d.exit_vol_cargo_mb.crude, "#38bdf8"], ["Fuel oil / VGO / other dirty", d.exit_vol_cargo_mb.fuel_oil, "#8b5cf6"], ["Clean products (naphtha, etc.)", d.exit_vol_cargo_mb.clean, "#10b981"], ["Cargo not identified (DWT proxy)", d.exit_vol_cargo_mb.unknown, "#475569"]];
          Plotly.newPlot(f3, S.map(([name, y, col]) => ({ type: "scatter", mode: "lines", stackgroup: "a", name, x: d.dates, y: ma(y), line: { width: 0.5, color: col }, fillcolor: col + "bf", hovertemplate: "%{x}<br>%{y:.2f} mb/d<extra>%{fullData.name}</extra>" })),
            { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB, title: { text: "mb/d", font: { size: 10, color: C.muted } } }, margin: { t: 10, b: 40, l: 45, r: 10 }, legend: { ...plotLayout.legend, orientation: "h", y: 1.08, font: { size: 10 } } }, { responsive: true, displayModeBar: false });
        });

        // Fig 4 — Gulf + Gulf of Oman outflow by route
        const R = hs.cargo === "dirty" ? d.routes_dirty_mb : d.routes_mb;
        const f4 = el("div", { style: { height: "420px" } });
        body.appendChild(card(`Middle East Gulf & Gulf of Oman oil outflows by route — 7-day moving average, mb/d (stacked; ${hs.cargo === "dirty" ? "dirty cargoes only" : "crude + products"})`, f4));
        const routeTot = add(R.hormuz, R.dark, R.sts_oman_uae, R.fujairah, R.oman);
        loadPlotly(() => {
          const S = [["Hormuz — AIS-confirmed transits", R.hormuz, "#38bdf8"], ["Hormuz — dark / unobserved transits (est.)", R.dark, "#ef4444"], ["STS loadings off Oman / UAE (Fujairah, Sohar, Khor Fakkan)", R.sts_oman_uae, "#f472b6"], ["Fujairah / Khor Fakkan terminal loadings (ADCOP by-pass)", R.fujairah, "#f5b90f"], ["Oman loadings (Mina al Fahal, Duqm, Sohar)", R.oman, "#10b981"]];
          const tr = S.map(([name, y, col]) => ({ type: "scatter", mode: "lines", stackgroup: "r", name, x: d.dates, y: ma(y), line: { width: 0.5, color: col }, fillcolor: col + "bf", hovertemplate: "%{x}<br>%{y:.2f} mb/d<extra>%{fullData.name}</extra>" }));
          tr.push({ type: "scatter", mode: "lines", name: "Total ex-Gulf + Gulf of Oman", x: d.dates, y: ma(routeTot), line: { color: "#e8edf8", width: 1.8 } });
          tr.push({ type: "scatter", mode: "lines", name: "Yanbu (Red Sea, East-West pipeline) — not stacked", x: d.dates, y: ma(R.yanbu), line: { color: "#a3e635", width: 1.5, dash: "dot" } });
          tr.push({ type: "scatter", mode: "lines", name: "Hormuz cargoes relayed to Fujairah / Sohar (excluded from stack)", x: d.dates, y: ma(R.hormuz_relay), line: { color: "#94a3b8", width: 1.2, dash: "dash" } });
          Plotly.newPlot(f4, tr, { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB, title: { text: "mb/d", font: { size: 10, color: C.muted } } }, margin: { t: 10, b: 40, l: 45, r: 10 }, legend: { ...plotLayout.legend, orientation: "h", y: -0.12, yanchor: "top", font: { size: 10 } } }, { responsive: true, displayModeBar: false });
        });

        // Fig 5 — Red Sea exits north vs south
        const f5 = el("div", { style: { height: "320px" } });
        const f5c = el("div", { style: { display: "flex", gap: "6px", marginBottom: "8px", alignItems: "center" } });
        f5c.appendChild(lbl("CLASS"));
        ["VLCC", "Suezmax", "Aframax", "All"].forEach(cl => f5c.appendChild(pill(cl, hs.rsCls === cl, () => { hs.rsCls = cl; drawHormuz(); }, CLASS_COL[cl])));
        const f5w = el("div", {}); f5w.appendChild(f5c); f5w.appendChild(f5);
        body.appendChild(card(`Red Sea laden ${hs.rsCls === "All" ? "tanker" : hs.rsCls} exits — north (Suez + SUMED/Ain Sukhna) vs south (Bab el Mandeb), 7-day moving average, mb/d`, f5w));
        const rsSum = key => { const cls = hs.rsCls === "All" ? d.classes : [hs.rsCls]; return add(...cls.map(cl => d.redsea_mb[key][cl] || [])); };
        const rsN = key => { const cls = hs.rsCls === "All" ? d.classes : [hs.rsCls]; return add(...cls.map(cl => d.redsea_n[key][cl] || [])); };
        const north = add(rsSum("north_suez"), rsSum("north_sumed")), south = rsSum("south_bem");
        const nN = add(rsN("north_suez"), rsN("north_sumed")).reduce((a, b) => a + b, 0), sN = rsN("south_bem").reduce((a, b) => a + b, 0);
        loadPlotly(() => {
          Plotly.newPlot(f5, [
            { type: "bar", name: "North (daily)", x: d.dates, y: north, marker: { color: "rgba(56,189,248,.15)" }, hoverinfo: "skip" },
            { type: "bar", name: "South (daily)", x: d.dates, y: south, marker: { color: "rgba(245,185,15,.15)" }, hoverinfo: "skip" },
            { type: "scatter", mode: "lines", name: `Exits north via Suez / SUMED (${nN} voyages)`, x: d.dates, y: ma(north), line: { color: C.cyan, width: 2.4 } },
            { type: "scatter", mode: "lines", name: `Exits south via Bab el Mandeb (${sN} voyages)`, x: d.dates, y: ma(south), line: { color: C.gold, width: 2.4 } },
            { type: "scatter", mode: "lines", name: "of north: SUMED discharges at Ain Sukhna", x: d.dates, y: ma(rsSum("north_sumed")), line: { color: C.cyan, width: 1.2, dash: "dot" } },
          ], { ...plotLayout, xaxis: { ...AXB }, yaxis: { ...AXB, title: { text: "mb/d", font: { size: 10, color: C.muted } }, rangemode: "tozero" }, barmode: "overlay", margin: { t: 10, b: 40, l: 45, r: 10 }, legend: { ...plotLayout.legend, orientation: "h", y: 1.08, font: { size: 10 } } }, { responsive: true, displayModeBar: false });
        });

        // destinations + dark transit list
        const dsDiv = el("div", { style: { height: "300px" } });
        body.appendChild(card("Where Hormuz exits are heading — declared discharge country of the voyages that left the Gulf in this window (mb, confirmed + dark)", dsDiv));
        const dk = d.dark_transits || [];
        const tw = table([
          { h: "Est. exit", f: r => r.est_day }, { h: "Vessel", f: r => `<b>${esc(r.vessel || r.imo)}</b> <span style="color:${C.muted}">${r.imo}</span>` }, { h: "Class", f: r => r.cls, color: r => CLASS_COL[r.cls] },
          { h: "Cargo", f: r => esc(r.cargo) }, { h: "mb", num: true, f: r => (r.bbl / 1e6).toFixed(2) + (r.bbl_proxy ? "*" : "") },
          { h: "Sanctioned", f: r => r.sanctioned ? esc(r.sanctioned) : null, color: () => C.red }, { h: "Last AIS inside", f: r => r.last_ais }, { h: "Re-appeared", f: r => `${r.reappeared} · ${esc(r.area)}` }, { h: "Gap d", num: true, f: r => r.gap_days },
          { h: "Load → discharge", f: r => `${esc(r.load || "?")} → ${esc(r.dest || "?")}${r.dest_ctry ? ` <span style="color:${C.muted}">${esc(r.dest_ctry)}</span>` : ""}` },
        ], dk, { maxH: 320 });
        body.appendChild(card(`Reconstructed dark / unobserved laden exits — latest ${dk.length} of ${d.dark_transits_total} (* = DWT proxy volume)`, tw));
        loadPlotly(() => {
          const ds = d.dest_90d_mb || [];
          Plotly.newPlot(dsDiv, [{ type: "bar", x: ds.map(r => r.dest), y: ds.map(r => r.mb), marker: { color: C.amber }, text: ds.map(r => r.mb.toFixed(0)), textposition: "outside", textfont: { size: 10, color: C.muted }, hovertemplate: "%{x}: %{y:.1f} mb<extra></extra>" }], { ...plotLayout, showlegend: false, xaxis: { ...AXB, tickfont: { size: 10 } }, yaxis: { ...AXB, title: { text: "mb", font: { size: 10, color: C.muted } } }, margin: { t: 25, b: 60, l: 45, r: 10 } }, { responsive: true, displayModeBar: false });
        });

        // methodology
        const m = d.method || {};
        const meth = el("div", { style: { color: C.muted, fontSize: "11.5px", lineHeight: "1.7" } });
        meth.innerHTML = `<div><b style="color:${C.text}">AIS-confirmed:</b> ${esc(m.confirmed)}</div><div><b style="color:${C.text}">Dark / unobserved transit:</b> ${esc(m.dark)}</div><div><b style="color:${C.text}">Sanctioned:</b> ${esc(m.sanctioned)}</div><div><b style="color:${C.text}">Volumes:</b> ${esc(m.volume)} · ${K.proxy_volume_n} crossings used the proxy</div><div><b style="color:${C.text}">Routes:</b> ${esc(m.routes)}</div><div><b style="color:${C.text}">Red Sea:</b> ${esc(m.redsea)}</div><div><b style="color:${C.red}">Coverage:</b> ${esc(m.coverage)} — so absolute levels sit below all-vessel estimates (e.g. Rystad / Kpler); the dark share and the trend are the useful reads.</div>`;
        body.appendChild(card("How this is built (Signal DW_Socar, not a Rystad feed)", meth));
        body.appendChild(el("div", { style: { color: C.muted, fontSize: "11px", marginTop: "12px" } }, `Source: Signal Ocean · uvs_WaypointsTracking ⋈ uvs_AISPerDay ⋈ uvs_VesselDataPerDayEnhanced ⋈ uvS_VoyagesSummary · ${d.rows.waypoint_fixes.toLocaleString()} Hormuz fixes, ${d.rows.zone_changes.toLocaleString()} zone changes, ${d.rows.loadings.toLocaleString()} by-pass loadings, ${d.rows.redsea_fixes.toLocaleString()} Red Sea fixes · data through ${d.end} · built ${(d.fetched_at || "").slice(0, 16).replace("T", " ")} UTC · cached 3 h${d.refreshing ? " · refreshing in background" : ""}`));
      }

      async function load(reset, force) {
        if (reset) { body.innerHTML = `<div style="color:${C.muted};padding:30px;text-align:center">Loading ${state.days}-day passages from Signal…</div>`; }
        try {
          if (!state.status || force) {
            state.status = await (await fetch("/api/signal/status")).json();
          }
          if (!state.status.connected) { setPill("● OFFLINE", C.red); renderControls(); renderNotConnected(state.status); return; }
          setPill(`● CONNECTED · ${state.status.database || "SQL"}`, C.green);
          const r = await fetch(`/api/signal/passages?days=${state.days}${force ? "&refresh=1" : ""}`);
          const d = await r.json();
          state.data = d;
          if (state.view !== "passages") return;
          if (!d.available) {
            renderControls(); body.innerHTML = "";
            const why = d.reason === "no_passages_table" ? "Connected, but no table with strait/passage columns was auto-detected — browse the tables below and tell me which one holds the transits (or set SIGNAL_PASSAGES_SQL)." : `Error reading passages: ${d.error || d.reason}`;
            body.appendChild(card(null, why));
            await renderSchemaExplorer();
            return;
          }
          draw();
        } catch (e) {
          setPill("● ERROR", C.red);
          body.innerHTML = `<div style="color:${C.red};padding:30px">Failed to load Signal data: ${e.message}</div>`;
        }
      }
      renderSubnav();
      renderControls();
      load(true);
    }

    // Global theme styles
    const gstyle = document.createElement("style");
    gstyle.textContent = `
      @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
      #mp-overlay, #mp-overlay * { font-family: 'Inter', -apple-system, 'Segoe UI', sans-serif; }
      #mp-overlay ::-webkit-scrollbar { width: 9px; height: 9px; }
      #mp-overlay ::-webkit-scrollbar-track { background: #070b14; }
      #mp-overlay ::-webkit-scrollbar-thumb { background: #1c2740; border-radius: 5px; }
      #mp-overlay ::-webkit-scrollbar-thumb:hover { background: #2a3a5c; }
      .mp-nav-item { display:flex; align-items:center; gap:10px; width:100%; text-align:left; padding:9px 14px 9px 16px;
        background:transparent; border:none; border-left:3px solid transparent; color:#7e8ba8; cursor:pointer;
        font-size:12.5px; font-weight:600; letter-spacing:0.2px; transition: all .15s ease; border-radius:0 8px 8px 0; }
      .mp-nav-item:hover { background:rgba(56,189,248,0.06); color:#cdd8ec; }
      .mp-nav-item.active { background:linear-gradient(90deg, rgba(56,189,248,0.14), rgba(56,189,248,0.02));
        border-left:3px solid #38bdf8; color:#38bdf8; }
      .mp-nav-group { font-size:9.5px; font-weight:800; letter-spacing:2px; color:#4a5670; padding:16px 16px 6px; text-transform:uppercase; }
      @keyframes mp-live { 0%,100% { opacity:1; } 50% { opacity:0.35; } }
    `;
    document.head.appendChild(gstyle);

    // Overlay = main app shell (sidebar + content)
    const overlay = el("div", { id: "mp-overlay", style: { position: "fixed", inset: "0", background: `radial-gradient(1200px 700px at 80% -10%, rgba(56,189,248,0.07), transparent), ${C.bg}`, zIndex: "100000", display: "flex", flexDirection: "column", overflow: "hidden" } });

    // ── Top header bar ──
    const topBar = el("div", { style: { background: "rgba(9,13,24,0.92)", backdropFilter: "blur(8px)", borderBottom: `1px solid ${C.border}`, padding: "0 22px", display: "flex", alignItems: "center", justifyContent: "space-between", height: "54px", flexShrink: "0" } });
    const brand = el("div", { style: { display: "flex", alignItems: "center", gap: "12px" } });
    brand.appendChild(el("div", { style: { width: "30px", height: "30px", borderRadius: "8px", background: "linear-gradient(135deg,#38bdf8,#8b5cf6)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "16px", boxShadow: "0 0 18px rgba(56,189,248,0.45)" } }, "🛢"));
    const brandTxt = el("div", {});
    brandTxt.appendChild(el("div", { style: { fontSize: "14.5px", fontWeight: "800", color: C.text, letterSpacing: "1.5px" } }, "BARREL TERMINAL"));
    brandTxt.appendChild(el("div", { style: { fontSize: "9px", fontWeight: "600", color: C.muted, letterSpacing: "2.5px" } }, "CRUDE & PRODUCTS MARKET INTELLIGENCE"));
    brand.appendChild(brandTxt);
    topBar.appendChild(brand);
    const hdrRight = el("div", { style: { display: "flex", alignItems: "center", gap: "16px" } });
    const liveDot = el("span", { style: { display: "inline-block", width: "8px", height: "8px", borderRadius: "50%", background: C.green, animation: "mp-live 1.6s ease-in-out infinite", marginRight: "6px" } });
    const liveWrap = el("span", { style: { fontSize: "10.5px", fontWeight: "700", color: C.green, letterSpacing: "1.5px" } });
    liveWrap.appendChild(liveDot); liveWrap.appendChild(document.createTextNode("LIVE"));
    hdrRight.appendChild(liveWrap);
    const clock = el("span", { style: { fontSize: "12px", fontWeight: "600", color: C.muted, fontVariantNumeric: "tabular-nums" } });
    const tick = () => { clock.textContent = new Date().toISOString().slice(0, 16).replace("T", "  ") + " UTC"; };
    tick(); setInterval(tick, 15000);
    hdrRight.appendChild(clock);
    topBar.appendChild(hdrRight);
    overlay.appendChild(topBar);

    // ── Body: sidebar + content ──
    const body = el("div", { style: { flex: "1", display: "flex", overflow: "hidden" } });

    const navGroups = [
      { name: "Intelligence", items: [
        { id: "deskterm", label: "Desk Terminal", icon: "🖥️" },
        { id: "si", label: "Superior Intelligence", icon: "🪟" },
        { id: "ea", label: "Energy Aspects", icon: "📘" },
        { id: "mktcomm", label: "Market Commentary", icon: "🧭" },
        { id: "xmkt", label: "Cross-Market", icon: "🧠" },
      ]},
      { name: "Positioning & Pricing", items: [
        { id: "mp", label: "Money Positioning", icon: "💰" },
        { id: "voloi", label: "Volume & OI Tracker", icon: "📊" },
        { id: "pricemon", label: "Price Monitor", icon: "💹" },
        { id: "oivol", label: "OI & Volume Analysis", icon: "📈" },
        { id: "cotstrat", label: "COT Strategy", icon: "🧮" },
        { id: "pricing", label: "Pricing", icon: "🏷️" },
        { id: "sessp", label: "Session Pricing", icon: "🕒" },
        { id: "xmove", label: "Cross-Asset Moves", icon: "🔀" },
        { id: "margins", label: "Refinery Margins", icon: "📈" },
      ]},
      { name: "Brent Complex", items: [
        { id: "dated", label: "Dated Brent", icon: "⚖️" },
        { id: "cdiff", label: "Crude Differentials", icon: "📉" },
        { id: "bchain", label: "Brent Chains", icon: "⛓️" },
        { id: "carbs", label: "Crude Arbs", icon: "🧭" },
        { id: "nsea", label: "WTI → NSEA Board", icon: "🚢" },
      ]},
      { name: "Balances & Stocks", items: [
        { id: "gb", label: "Gasoline Balances", icon: "⛽" },
        { id: "jodi", label: "JODI Global", icon: "🌍" },
        { id: "cbm", label: "Crude Balances", icon: "🛢️" },
        { id: "lgb", label: "Local Gasoline Bal", icon: "⛽" },
        { id: "eabal", label: "Local Balances", icon: "🌐" },
        { id: "asia", label: "Asia Balances", icon: "🌏" },
        { id: "gs", label: "Gasoline Stocks", icon: "📊" },
        { id: "ps", label: "Product Stocks", icon: "🛢️" },
      ]},
      { name: "Refineries", items: [
        { id: "gspe", label: "Genscape Refinery", icon: "🏭" },
        { id: "gseu", label: "Genscape Europe", icon: "🇪🇺" },
        { id: "iir", label: "IIR Turnarounds", icon: "🔧" },
        { id: "outages", label: "Refinery Outages", icon: "🛠️" },
      ]},
      { name: "Platts / SPGCI", items: [
        { id: "platts", label: "Platts", icon: "🅿️" },
        { id: "pbfoe", label: "Platts Assessment", icon: "⚖️" },
        { id: "pdata", label: "Platts Data", icon: "🗂️" },
      ]},
      { name: "Flows & Data", items: [
        { id: "cdr", label: "Crude Daily Report", icon: "🛢️" },
        { id: "signal", label: "Signal", icon: "📡" },
        { id: "kpler", label: "Kpler Flows", icon: "🚢" },
        { id: "ktf", label: "Kpler Refinery Flows", icon: "🏭" },
        { id: "kinv", label: "Kpler Inventories", icon: "🛢️" },
        { id: "ksql", label: "Kpler SQL Sync", icon: "🔄" },
      ]},
    ];
    const tabs = navGroups.flatMap(g => g.items);
    const firstTab = "mktcomm";

    const sidebar = el("div", { style: { width: "228px", flexShrink: "0", background: "rgba(8,12,22,0.85)", borderRight: `1px solid ${C.border}`, overflowY: "auto", paddingBottom: "20px" } });
    const btns = {}, panes = {};
    navGroups.forEach(g => {
      sidebar.appendChild(el("div", { class: "mp-nav-group" }, g.name));
      g.items.forEach(t => {
        const b = el("button", { class: "mp-nav-item" + (t.id === firstTab ? " active" : ""), onClick: () => switchTab(t.id) },
          [el("span", { style: { fontSize: "14px", width: "18px", textAlign: "center" } }, t.icon), el("span", {}, t.label)]);
        btns[t.id] = b;
        sidebar.appendChild(b);
      });
    });
    body.appendChild(sidebar);

    // Content
    const content = el("div", { style: { flex: "1", overflowY: "auto", padding: "22px 26px" } });
    tabs.forEach(t => {
      const p = el("div", { style: { display: t.id === firstTab ? "block" : "none", maxWidth: "1400px", margin: "0 auto" } });
      panes[t.id] = p;
      content.appendChild(p);
    });
    body.appendChild(content);
    overlay.appendChild(body);

    function switchTab(id) {
      tabs.forEach(t => {
        btns[t.id].classList.toggle("active", t.id === id);
        panes[t.id].style.display = t.id === id ? "block" : "none";
      });
      content.scrollTop = 0;
      if (id === "mp" && !panes.mp._loaded) { panes.mp._loaded = true; renderMP(panes.mp); }
      if (id === "pricing" && !panes.pricing._loaded) { panes.pricing._loaded = true; renderPricing(panes.pricing); }
      if (id === "gb" && !panes.gb._loaded) { panes.gb._loaded = true; renderGBal(panes.gb); }
      if (id === "jodi" && !panes.jodi._loaded) { panes.jodi._loaded = true; renderJODI(panes.jodi); }
      if (id === "kpler" && !panes.kpler._loaded) { panes.kpler._loaded = true; renderKpler(panes.kpler); }
      if (id === "mktcomm" && !panes.mktcomm._loaded) { panes.mktcomm._loaded = true; renderMarketCommentary(panes.mktcomm); }
      if (id === "xmkt" && !panes.xmkt._loaded) { panes.xmkt._loaded = true; renderCrossMarket(panes.xmkt); }
      if (id === "gspe" && !panes.gspe._loaded) { panes.gspe._loaded = true; renderGenscape(panes.gspe); }
      if (id === "gseu" && !panes.gseu._loaded) { panes.gseu._loaded = true; renderGspeEurope(panes.gseu); }
      if (id === "iir" && !panes.iir._loaded) { panes.iir._loaded = true; renderIIR(panes.iir); }
      if (id === "outages" && !panes.outages._loaded) { panes.outages._loaded = true; renderOutages(panes.outages); }
      if (id === "cbm" && !panes.cbm._loaded) { panes.cbm._loaded = true; renderCBM(panes.cbm); }
      if (id === "margins" && !panes.margins._loaded) { panes.margins._loaded = true; renderMargins(panes.margins); }
      if (id === "lgb" && !panes.lgb._loaded) { panes.lgb._loaded = true; renderLEM(panes.lgb); }
      if (id === "eabal" && !panes.eabal._loaded) { panes.eabal._loaded = true; renderEABal(panes.eabal); }
      if (id === "asia" && !panes.asia._loaded) { panes.asia._loaded = true; renderAsiaBal(panes.asia); }
      if (id === "sessp" && !panes.sessp._loaded) { panes.sessp._loaded = true; renderSessPricing(panes.sessp); }
      if (id === "gs" && !panes.gs._loaded) { panes.gs._loaded = true; renderGS(panes.gs); }
      if (id === "ps" && !panes.ps._loaded) { panes.ps._loaded = true; renderPS(panes.ps); }
      if (id === "pricemon" && !panes.pricemon._loaded) { panes.pricemon._loaded = true; renderPriceMon(panes.pricemon); }
      if (id === "oivol" && !panes.oivol._loaded) { panes.oivol._loaded = true; renderOIVol(panes.oivol); }
      if (id === "voloi" && !panes.voloi._loaded) { panes.voloi._loaded = true; renderVOLOI(panes.voloi); }
      if (id === "platts" && !panes.platts._loaded) { panes.platts._loaded = true; renderPlatts(panes.platts); }
      if (id === "pbfoe" && !panes.pbfoe._loaded) { panes.pbfoe._loaded = true; renderPlattsBFOE(panes.pbfoe); }
      if (id === "pdata" && !panes.pdata._loaded) { panes.pdata._loaded = true; renderPlattsData(panes.pdata); }
      if (id === "ktf" && !panes.ktf._loaded) { panes.ktf._loaded = true; renderKTF(panes.ktf); }
      if (id === "kinv" && !panes.kinv._loaded) { panes.kinv._loaded = true; renderKINV(panes.kinv); }
      if (id === "ksql" && !panes.ksql._loaded) { panes.ksql._loaded = true; renderKSQL(panes.ksql); }
      if (id === "si" && !panes.si._loaded) { panes.si._loaded = true; renderSI(panes.si); }
      if (id === "ea" && !panes.ea._loaded) { panes.ea._loaded = true; renderEA(panes.ea); }
      if (id === "xmove" && !panes.xmove._loaded) { panes.xmove._loaded = true; renderXMove(panes.xmove); }
      if (id === "cdr" && !panes.cdr._loaded) { panes.cdr._loaded = true; renderCrudeDaily(panes.cdr); }
      if (id === "cdiff" && !panes.cdiff._loaded) { panes.cdiff._loaded = true; renderCDiff(panes.cdiff); }
      if (id === "bchain" && !panes.bchain._loaded) { panes.bchain._loaded = true; renderBChain(panes.bchain); }
      if (id === "carbs" && !panes.carbs._loaded) { panes.carbs._loaded = true; renderCArbs(panes.carbs); }
      if (id === "nsea" && !panes.nsea._loaded) { panes.nsea._loaded = true; renderNSEA(panes.nsea); }
      if (id === "deskterm" && !panes.deskterm._loaded) { panes.deskterm._loaded = true; panes.deskterm.style.maxWidth = "none"; renderDeskTerm(panes.deskterm); }
      if (id === "cotstrat" && !panes.cotstrat._loaded) { panes.cotstrat._loaded = true; renderCOTStrat(panes.cotstrat); }
      if (id === "dated" && !panes.dated._loaded) { panes.dated._loaded = true; renderDated(panes.dated); }
      if (id === "signal" && !panes.signal._loaded) { panes.signal._loaded = true; renderSignal(panes.signal); }
    }

    document.body.appendChild(overlay);

    // Launch directly into the terminal on the first tab
    panes[firstTab]._loaded = true;
    renderMarketCommentary(panes[firstTab]);
  }

  function init() {
    if (document.getElementById("root")) setTimeout(inject, 1500);
    else setTimeout(init, 500);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
