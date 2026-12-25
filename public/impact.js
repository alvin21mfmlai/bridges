/* Impact Analytics: how traffic & weather change bridge health & time in CS1.
   Bridges are split into low, medium & high thirds of one factor (ADT, ADTT, freeze-thaw cycles …),
   then compared like with like: same state, period, age band & element type.
   Data: data/<ST>/traffic.json (scripts/traffic.py) & data/<ST>/weather.json (scripts/weather.py),
   rows = rows of data/<ST>/bridges.json.
   Plain JS. Browser: window.IMP. Node: module.exports. */
(function (root) {
  const MIN_N = 20; // bridges a band needs in an age band (or in total) before it is compared
  const BANDS = [
    { key: "low", name: "Low", col: "#a493d1", dash: "6 4" },
    { key: "mid", name: "Medium", col: "#6a4fb0", dash: "" },
    { key: "high", name: "High", col: "#2b1863", dash: "" },
  ];
  // the factors a visitor can pick. Traffic at the period's last data year, weather as the long-term average
  const FACTORS = [
    // what: in a sentence, adj: before "value", many: "matter" not "matters", bands: the three bands in
    // plain words (also "bridges with <band>")
    { key: "adt", src: "traffic", name: "Traffic (ADT)", what: "traffic", adj: "traffic", unit: "vehicles a day", bands: ["low traffic", "medium traffic", "high traffic"] },
    { key: "adtt", src: "traffic", name: "Truck traffic (ADTT)", what: "truck traffic", adj: "truck traffic", unit: "trucks a day", bands: ["few trucks", "some trucks", "many trucks"] },
    { key: "ft", src: "weather", name: "Freeze-thaw cycles", what: "freeze-thaw cycles", adj: "freeze-thaw", unit: "cycles a year", many: true, bands: ["few freeze-thaw cycles", "medium freeze-thaw cycles", "many freeze-thaw cycles"] },
    { key: "cold", src: "weather", name: "Cold days", what: "cold days", adj: "cold-day", unit: "days a year", many: true, bands: ["few cold days", "medium cold days", "many cold days"] },
    { key: "pr", src: "weather", name: "Precipitation", what: "precipitation", adj: "precipitation", unit: "mm a year", bands: ["low precipitation", "medium precipitation", "high precipitation"] },
    { key: "wet", src: "weather", name: "Wet days", what: "wet days", adj: "wet-day", unit: "days a year", many: true, bands: ["few wet days", "medium wet days", "many wet days"] },
  ];
  const factor = (k) => FACTORS.find((f) => f.key === k) || FACTORS[0];

  /* ---------- data ---------- */
  // an ADT typed with extra digits (50103 one year, 501030 the next) is left out: above ADT_BIG & over
  // 3 times the bridge's lowest ADT. Steady high values stay (e.g. 531,000 every year)
  const ADT_BIG = 400000;
  function dropTypos(list) {
    const low = Math.min(...list.map((r) => (r.adt > 0 ? r.adt : Infinity)));
    list.forEach((r) => { if (r.adt > ADT_BIG && r.adt > 3 * low) r.adt = null; });
    return list;
  }
  // traffic.json -> per bridge row: runs { y0, y1, adt, tp } (years as calendar years)
  function decodeTraffic(d, nRows) {
    const runs = new Array(nRows); let row = 0, k = 0;
    for (let i = 0; i < d.row.length; i++) {
      row += d.row[i]; const list = [];
      for (let j = 0; j < d.nrun[i]; j++, k++) list.push({ y0: d.base + Math.floor(d.yy[k] / 100), y1: d.base + (d.yy[k] % 100), adt: d.adt[k], tp: d.tp[k] });
      runs[row] = dropTypos(list);
    }
    return runs;
  }
  // weather.json -> per bridge row: long-term averages { ft, cold, pr, wet } (null = no weather).
  // null for a state with no bridge on the grid (Alaska, Hawaii, Puerto Rico, Guam)
  function decodeWeather(d) {
    if (!d.cell.some((c) => c >= 0)) return null;
    const wi = (d.wetMM || []).indexOf(1), out = new Array(d.cell.length);
    d.cell.forEach((c, row) => {
      if (c < 0) return;
      out[row] = { ft: d.ftA[c] / 10, cold: d.coldA[c] / 10, pr: d.prA[c] / 10, wet: wi >= 0 ? d.wetA[wi][c] / 10 : null };
    });
    return { rows: out, avg: d.avg, years: d.years };
  }
  // both files of a state (weather is optional: null when not built)
  async function load(st, getJSON) {
    const B = await getJSON(`data/${st}/bridges.json`);
    const n = B.id.length;
    let traffic = null, weather = null, tErr = null;
    try { traffic = decodeTraffic(await getJSON(`data/${st}/traffic.json`), n); } catch (e) { tErr = e; }
    try { weather = decodeWeather(await getJSON(`data/${st}/weather.json`)); } catch (e) { /* not built for this state */ }
    if (!traffic && !weather) throw tErr || new Error("no traffic or weather data");
    return { st, n, ids: B.id, traffic, weather };
  }
  const hasAdt = (r) => r.adt != null, hasShare = (r) => r.tp > 0; // a 0% truck share = not recorded
  // the traffic record for year E: the run holding E, else the latest before E (only records passing ok)
  function trafficAt(runs, E, ok = hasAdt) {
    if (!runs) return null;
    let best = null;
    for (const r of runs) {
      if (!ok(r)) continue;
      if (r.y0 <= E && r.y1 >= E) return r;
      if (r.y1 < E && (!best || r.y1 > best.y1)) best = r;
    }
    return best;
  }
  // a bridge's value of factor f (null if unknown)
  function value(D, row, f, E) {
    if (f.src === "traffic") {
      const r = D.traffic && trafficAt(D.traffic[row], E); if (!r) return null;
      if (f.key === "adt") return r.adt;
      const t = trafficAt(D.traffic[row], E, hasShare); // latest truck share recorded
      return t ? (r.adt * t.tp) / 100 : null;
    }
    const w = D.weather && D.weather.rows[row];
    return w && w[f.key] != null ? w[f.key] : null;
  }
  const has = (D, f) => (f.src === "traffic" ? !!D.traffic : !!D.weather);

  /* ---------- bands ---------- */
  // value at share p of a sorted list, interpolated
  function quant(v, p) {
    if (!v.length) return null;
    const i = p * (v.length - 1), lo = Math.floor(i), hi = Math.ceil(i);
    return v[lo] + (v[hi] - v[lo]) * (i - lo);
  }
  // cut points of the low, medium & high thirds of a list of values: real values of the list, hence
  // low = up to c1, medium = above c1 up to c2, high = above c2 (equal values stay in one band)
  function cuts(vals) {
    const v = vals.slice().sort((a, b) => a - b), n = v.length;
    return { c1: v[Math.max(0, Math.ceil(n / 3) - 1)], c2: v[Math.max(0, Math.ceil((2 * n) / 3) - 1)], min: v[0], max: v[n - 1], n };
  }
  const bandOf = (v, c) => (v <= c.c1 ? 0 : v <= c.c2 ? 1 : 2);

  /* ---------- bridge level: health by age per band ----------
     items: [{ v: factor value, age, s: score }], ageBins: age groups of equal width ({ lo, label })
     -> per band & age group: average & spread, & per band its age-matched average */
  function healthByAge(items, ageBins) {
    const c = cuts(items.map((d) => d.v)), NU = ageBins.length, AW = ageBins.length > 1 ? ageBins[1].lo - ageBins[0].lo : 5;
    const vals = BANDS.map(() => ageBins.map(() => []));
    const all = BANDS.map(() => ({ n: 0, sum: 0, ages: [], fv: [] }));
    items.forEach((d) => {
      const b = bandOf(d.v, c), u = Math.floor((d.age - ageBins[0].lo) / AW);
      if (u < 0 || u >= NU) return;
      vals[b][u].push(d.s); all[b].n++; all[b].sum += d.s; all[b].ages.push(d.age); all[b].fv.push(d.v);
    });
    const cells = vals.map((row) => row.map((v) => {
      v.sort((a, b) => a - b);
      return { n: v.length, mean: v.length ? v.reduce((a, x) => a + x, 0) / v.length : null, p25: quant(v, 0.25), p50: quant(v, 0.5), p75: quant(v, 0.75) };
    }));
    const bands = all.map((a) => {
      a.ages.sort((x, y) => x - y); a.fv.sort((x, y) => x - y);
      return { n: a.n, mean: a.n ? a.sum / a.n : null, medAge: quant(a.ages, 0.5), lo: a.fv[0], hi: a.fv[a.fv.length - 1] };
    });
    // age-matched average per band: the age groups where all three bands have MIN_N bridges, each
    // weighted by its bridges in all bands, hence every band has the same age mix
    const use = ageBins.map((a, u) => cells.every((row) => row[u].n >= MIN_N));
    const wt = ageBins.map((a, u) => (use[u] ? cells.reduce((x, row) => x + row[u].n, 0) : 0)), W = wt.reduce((x, y) => x + y, 0);
    const matched = cells.map((row) => (W ? row.reduce((x, d, u) => x + wt[u] * (use[u] ? d.mean : 0), 0) / W : null));
    // per age group: high band minus low band (null with fewer than MIN_N bridges in either)
    const diff = ageBins.map((a, u) => (cells[2][u].n >= MIN_N && cells[0][u].n >= MIN_N ? cells[2][u].mean - cells[0][u].mean : null));
    return { cuts: c, cells, bands, matched, groups: use.filter(Boolean).length, diff, gap: gapByAge(cells, 2, 0) };
  }
  /* age-matched gap between two bands: average of (band a − band b) over the age bands where both have
     MIN_N bridges, each age band weighted by the smaller of the two counts */
  function gapByAge(cells, a, b) {
    let w = 0, s = 0, k = 0, big = null;
    cells[a].forEach((A, u) => {
      const Bc = cells[b][u]; if (A.n < MIN_N || Bc.n < MIN_N) return;
      const m = Math.min(A.n, Bc.n), d = A.mean - Bc.mean;
      w += m; s += m * d; k++;
      if (!big || Math.abs(d) > Math.abs(big.d)) big = { u, d, a: A.mean, b: Bc.mean };
    });
    return k ? { d: s / w, ages: k, big } : null;
  }

  /* ---------- element level: CS1 per band ----------
     loc: data/<ST>/loc/<EN>.json. Each bridge once, at its latest record in [s, e] (as the charts),
     left out as the charts (exclusion code, no year built, age outside 1–100). valueOf(row) -> factor
     value or null. Returns per band the points for WB.fit, & the counts. */
  function cs1ByBand(loc, s, e, ageBins, valueOf) {
    const recs = []; let row = 0, k = 0, noValue = 0, out = 0;
    for (let i = 0; i < loc.row.length; i++) {
      row += loc.row[i]; let pick = -1, py = -1;
      for (let j = 0; j < loc.nrun[i]; j++, k++) {
        const y0 = loc.base + Math.floor(loc.yy[k] / 100), y1 = loc.base + (loc.yy[k] % 100), y = Math.min(y1, e);
        if (y0 <= e && y >= s && y > py) { py = y; pick = k; }
      }
      if (pick < 0) continue;
      if (loc.ex[pick] || !loc.yb[pick]) { out++; continue; }
      const age = py - loc.yb[pick];
      if (age < ageBins[0].lo || age > ageBins[ageBins.length - 1].lo + 4) { out++; continue; }
      const v = valueOf(row, py); if (v == null) { noValue++; continue; }
      recs.push({ v, age, q: loc.q[pick], s1: loc.s1[pick] / 1000 });
    }
    if (!recs.length) return { recs: 0, noValue, out, bands: null };
    const c = cuts(recs.map((d) => d.v));
    const acc = BANDS.map(() => ageBins.map(() => ({ n: 0, q1: 0, tot: 0 })));
    recs.forEach((d) => { const a = acc[bandOf(d.v, c)][Math.floor((d.age - ageBins[0].lo) / 5)]; a.n++; a.q1 += d.q * d.s1; a.tot += d.q; });
    const bands = acc.map((row) => {
      const points = [];
      row.forEach((a, u) => { if (a.n && a.tot > 0) points.push({ u, t: ageBins[u].lo + 2, p: a.q1 / a.tot, w: a.n, q1: a.q1, tot: a.tot, label: ageBins[u].label }); });
      return { points, n: points.reduce((x, p) => x + p.w, 0) };
    });
    return { recs: recs.length, noValue, out, cuts: c, bands };
  }

  /* ---------- charts ---------- */
  const NS = "http://www.w3.org/2000/svg";
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  // room on the right for the end-of-line labels (about 7 px a character), at most a third of the chart
  const padR = (W, names) => Math.round(Math.max(84, Math.min(W * 0.34, Math.max(...names.map((t) => t.length)) * 7 + 18)));
  // end-of-line labels in the band colours, moved apart so they don't overlap
  function endLabels(list, x, minGap, top, bottom) {
    const L = list.filter((d) => d.y != null).sort((a, b) => a.y - b.y);
    for (let i = 1; i < L.length; i++) if (L[i].y - L[i - 1].y < minGap) L[i].y = L[i - 1].y + minGap;
    const over = L.length ? L[L.length - 1].y - bottom : 0;
    if (over > 0) L.forEach((d) => (d.y -= over));
    return L.map((d) => `<text class="im-lbl" x="${x}" y="${Math.max(top + 4, d.y + 4).toFixed(1)}" fill="${BANDS[d.b].col}">${esc(d.text)}</text>`).join("");
  }
  /* bridge level: average health score per age group, one line per band, labelled at its end. With
     spread, the middle half of the bridges (interquartile range) as a shaded band behind each line.
     Points with fewer than MIN_N bridges are left out.
     cfg: { cells, ageBins, names (band names), spread, onHover(u | null, x, y), ariaLabel } */
  function ageChart(box, cfg) {
    const W = Math.max(300, box.clientWidth || 700), narrow = W < 520;
    if (narrow) cfg = { ...cfg, names: cfg.names.map((t) => t.split(" ")[0]) }; // first word only on a phone
    const H = narrow ? 270 : 320, mL = 46, mR = padR(W, cfg.names), mT = 14, mB = 44, pw = W - mL - mR, ph = H - mT - mB;
    const NU = cfg.ageBins.length, slot = pw / NU, ok = (c) => c.n >= MIN_N;
    const vals = cfg.cells.flatMap((row) => row.filter(ok).flatMap((c) => (cfg.spread ? [c.p25, c.mean] : [c.mean])));
    const lo0 = vals.length ? Math.min(...vals) : 50;
    const yLo = Math.max(0, Math.min(90, Math.floor((lo0 - 3) / 10) * 10)), yHi = 100, step = yHi - yLo > 40 ? 10 : 5;
    const x = (u) => mL + slot * (u + 0.5), y = (v) => mT + ph - ((v - yLo) / (yHi - yLo)) * ph;
    let s = `<svg xmlns="${NS}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(cfg.ariaLabel || "")}">`;
    for (let v = yLo; v <= yHi + 1e-9; v += step) s += `<line class="d-grid" x1="${mL}" x2="${mL + pw}" y1="${y(v)}" y2="${y(v)}"/><text class="d-tick" x="${mL - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
    s += `<line class="d-axis" x1="${mL}" x2="${mL + pw}" y1="${mT + ph}" y2="${mT + ph}"/>`;
    const every = slot >= 40 ? 1 : 2;
    cfg.ageBins.forEach((a, u) => { if (u % every === 0) s += `<text class="d-tick" x="${x(u)}" y="${mT + ph + 16}" text-anchor="middle">${a.label}</text>`; });
    s += `<text class="d-axlbl" x="${mL + pw / 2}" y="${H - 4}" text-anchor="middle">Bridge age (years)</text>`;
    s += `<text class="d-axlbl" transform="translate(12 ${mT + ph / 2}) rotate(-90)" text-anchor="middle">Average health score (%)</text>`;
    if (!vals.length) {
      s += `<text class="hs-empty" x="${mL + pw / 2}" y="${mT + ph / 2}" text-anchor="middle">No age group has ${MIN_N} or more bridges in a band.</text>`;
    } else {
      const ends = [];
      cfg.cells.forEach((row, b) => {
        const B = BANDS[b];
        if (cfg.spread) { // shaded middle half, one block per run of drawn points
          let top = "", bot = "";
          const flush = () => { if (top) s += `<path class="im-band" fill="${B.col}" d="${top}${bot}Z"/>`; top = bot = ""; };
          row.forEach((c, u) => {
            if (!ok(c)) { flush(); return; }
            top += `${top ? "L" : "M"}${x(u).toFixed(1)} ${y(c.p75).toFixed(1)}`;
            bot = `L${x(u).toFixed(1)} ${y(c.p25).toFixed(1)}` + bot;
          });
          flush();
        }
        let d = "", prev = false, last = null;
        row.forEach((c, u) => { if (ok(c)) { d += `${prev ? "L" : "M"}${x(u).toFixed(1)} ${y(c.mean).toFixed(1)}`; prev = true; last = u; } else prev = false; });
        if (d) s += `<path class="im-line" stroke="${B.col}"${B.dash ? ` stroke-dasharray="${B.dash}"` : ""} d="${d}"/>`;
        row.forEach((c, u) => { if (ok(c)) s += `<circle class="im-dot" fill="${B.col}" cx="${x(u).toFixed(1)}" cy="${y(c.mean).toFixed(1)}" r="3.6"/>`; });
        if (last != null) ends.push({ b, y: y(row[last].mean), text: cfg.names[b] });
      });
      s += endLabels(ends, mL + pw + 8, 15, mT, mT + ph);
      cfg.ageBins.forEach((a, u) => (s += `<rect class="im-hit" data-u="${u}" x="${(mL + slot * u).toFixed(1)}" y="${mT}" width="${slot.toFixed(1)}" height="${ph}"/>`));
    }
    s += "</svg>";
    box.innerHTML = s;
    if (!vals.length) return;
    const svg = box.firstChild;
    const tip = (ev) => { const r = ev.target.closest(".im-hit"); if (r && cfg.onHover) cfg.onHover(+r.dataset.u, ev.clientX, ev.clientY); };
    svg.addEventListener("mousemove", tip);
    svg.addEventListener("click", tip);
    svg.addEventListener("mouseleave", () => cfg.onHover && cfg.onHover(null));
  }
  /* bridge level: high band minus low band per age group, as bars about zero (green: the high band is
     healthier, red: less healthy, grey: within 1 point), each with its value. Same width as ageChart
     (names), hence the age groups line up. cfg: { diff, ageBins, names, upText, downText, onHover, ariaLabel } */
  function gapChart(box, cfg) {
    const W = Math.max(300, box.clientWidth || 700), narrow = W < 520;
    if (narrow) cfg = { ...cfg, names: cfg.names.map((t) => t.split(" ")[0]) };
    const H = narrow ? 200 : 220, mL = 46, mR = padR(W, cfg.names), mT = 18, mB = 40, pw = W - mL - mR, ph = H - mT - mB;
    const NU = cfg.ageBins.length, slot = pw / NU, bw = Math.max(6, Math.min(40, slot * 0.6));
    const has = cfg.diff.filter((v) => v != null);
    const big = Math.max(2, ...has.map(Math.abs)), stepV = big > 20 ? 10 : big > 10 ? 5 : big > 4 ? 2 : 1, top = Math.ceil(big / stepV) * stepV;
    const x = (u) => mL + slot * (u + 0.5), y = (v) => mT + ph / 2 - (v / top) * (ph / 2);
    let s = `<svg xmlns="${NS}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(cfg.ariaLabel || "")}">`;
    for (let v = -top; v <= top + 1e-9; v += stepV) s += `<line class="${v === 0 ? "d-axis" : "d-grid"}" x1="${mL}" x2="${mL + pw}" y1="${y(v)}" y2="${y(v)}"/><text class="d-tick" x="${mL - 6}" y="${y(v) + 4}" text-anchor="end">${v > 0 ? "+" : ""}${v}</text>`;
    const every = slot >= 40 ? 1 : 2;
    cfg.ageBins.forEach((a, u) => { if (u % every === 0) s += `<text class="d-tick" x="${x(u)}" y="${H - 22}" text-anchor="middle">${a.label}</text>`; });
    s += `<text class="d-axlbl" x="${mL + pw / 2}" y="${H - 4}" text-anchor="middle">Bridge age (years)</text>`;
    s += `<text class="d-axlbl" transform="translate(12 ${mT + ph / 2}) rotate(-90)" text-anchor="middle">Points</text>`;
    s += `<text class="im-side up" x="${mL + pw + 8}" y="${mT + 10}">${esc(cfg.upText)}</text><text class="im-side down" x="${mL + pw + 8}" y="${mT + ph - 2}">${esc(cfg.downText)}</text>`;
    cfg.diff.forEach((v, u) => {
      if (v == null) { s += `<text class="im-na" x="${x(u)}" y="${y(0) - 4}" text-anchor="middle">–</text>`; return; }
      const y0 = y(0), y1 = y(v);
      s += `<rect class="im-gap ${Math.abs(v) < 1 ? "flat" : v > 0 ? "up" : "down"}" x="${(x(u) - bw / 2).toFixed(1)}" y="${Math.min(y0, y1).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, Math.abs(y1 - y0)).toFixed(1)}" rx="2"/>`;
      if (slot >= 26) s += `<text class="im-gapv" x="${x(u)}" y="${(v >= 0 ? y1 - 4 : y1 + 12).toFixed(1)}" text-anchor="middle">${v > 0 ? "+" : ""}${v.toFixed(1)}</text>`;
    });
    cfg.ageBins.forEach((a, u) => (s += `<rect class="im-hit" data-u="${u}" x="${(mL + slot * u).toFixed(1)}" y="${mT}" width="${slot.toFixed(1)}" height="${ph}"/>`));
    s += "</svg>";
    box.innerHTML = s;
    const svg = box.firstChild;
    const tip = (ev) => { const r = ev.target.closest(".im-hit"); if (r && cfg.onHover) cfg.onHover(+r.dataset.u, ev.clientX, ev.clientY); };
    svg.addEventListener("mousemove", tip);
    svg.addEventListener("click", tip);
    svg.addEventListener("mouseleave", () => cfg.onHover && cfg.onHover(null));
  }
  /* element level: the predicted share still in CS1 by age, one curve per band, labelled at its end.
     A dashed line marks level (e.g. 90% = 10% has left CS1), with the age each curve crosses it. With
     dots, the actual share per 5-year age band (sized by bridges).
     cfg: { bands: [{ points, model }], S (WB.S), names, level, dots, onHover(u | null, x, y), ariaLabel } */
  function cs1Chart(box, cfg) {
    const W = Math.max(300, box.clientWidth || 700), narrow = W < 520;
    if (narrow) cfg = { ...cfg, names: cfg.names.map((t) => t.split(" ")[0]) };
    const H = narrow ? 280 : 340, mL = 52, mR = padR(W, cfg.names), mT = 14, mB = 44, pw = W - mL - mR, ph = H - mT - mB;
    // the y axis starts just below the lowest value shown, hence small gaps between groups stay visible
    const shown = cfg.bands.flatMap((b) => (b.use && b.model && b.model.departed ? [cfg.S(100, b.model.beta, b.model.eta)] : []).concat(cfg.dots ? b.points.map((d) => d.p) : []));
    const yLo = Math.max(0, Math.floor(((shown.length ? Math.min(...shown) : 0) - 0.05) * 10) / 10), gs = 1 - yLo > 0.5 ? 0.2 : 0.1;
    const x = (t) => mL + (t / 100) * pw, y = (p) => mT + ph - ((p - yLo) / (1 - yLo)) * ph;
    let s = `<svg xmlns="${NS}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(cfg.ariaLabel || "")}">`;
    for (let k = Math.round(yLo / gs); k * gs <= 1.0001; k++) { const p = k * gs; s += `<line class="d-grid" x1="${mL}" x2="${mL + pw}" y1="${y(p)}" y2="${y(p)}"/><text class="d-tick" x="${mL - 6}" y="${y(p) + 4}" text-anchor="end">${Math.round(p * 100)}%</text>`; }
    s += `<line class="d-axis" x1="${mL}" x2="${mL + pw}" y1="${mT + ph}" y2="${mT + ph}"/>`;
    for (let t = 0; t <= 100; t += narrow ? 20 : 10) s += `<line class="d-axis" x1="${x(t)}" x2="${x(t)}" y1="${mT + ph}" y2="${mT + ph + 4}"/><text class="d-tick" x="${x(t)}" y="${mT + ph + 16}" text-anchor="middle">${t}</text>`;
    s += `<text class="d-axlbl" x="${mL + pw / 2}" y="${H - 6}" text-anchor="middle">Bridge age (years)</text>`;
    s += `<text class="d-axlbl" transform="translate(13 ${mT + ph / 2}) rotate(-90)" text-anchor="middle">Share still in CS1 (good)</text>`;
    if (cfg.level != null) s += `<line class="im-ref" x1="${mL}" x2="${mL + pw}" y1="${y(cfg.level)}" y2="${y(cfg.level)}"/><text class="im-reflbl" x="${mL + 6}" y="${y(cfg.level) - 6}">${esc(cfg.levelText || "")}</text>`;
    const wMax = Math.max(1, ...cfg.bands.flatMap((b) => b.points.map((d) => d.w))), ends = [];
    cfg.bands.forEach((b, i) => {
      const B = BANDS[i], m = b.model;
      if (cfg.dots) b.points.forEach((d) => (s += `<circle class="im-pt" fill="${B.col}" cx="${x(d.t + (i - 1) * 0.6).toFixed(1)}" cy="${y(d.p).toFixed(1)}" r="${(2 + 4 * Math.sqrt(d.w / wMax)).toFixed(1)}"/>`));
      if (m && m.departed && b.use) {
        let d = "";
        for (let t = 0; t <= 100; t += 0.5) d += `${t ? "L" : "M"}${x(t).toFixed(1)} ${y(cfg.S(t, m.beta, m.eta)).toFixed(1)}`;
        s += `<path class="im-curve" stroke="${B.col}"${B.dash ? ` stroke-dasharray="${B.dash}"` : ""} d="${d}"/>`;
        ends.push({ b: i, y: y(cfg.S(100, m.beta, m.eta)), text: cfg.names[i] });
        const tc = cfg.level != null ? m.eta * Math.pow(-Math.log(cfg.level), 1 / m.beta) : null;
        if (tc != null && tc <= 100) s += `<circle class="im-med" stroke="${B.col}" cx="${x(tc).toFixed(1)}" cy="${y(cfg.level).toFixed(1)}" r="5"/><text class="im-cross" x="${x(tc).toFixed(1)}" y="${(y(cfg.level) + 20 + i * 14).toFixed(1)}" text-anchor="middle" fill="${B.col}">${Math.round(tc)} yrs</text>`;
      }
    });
    s += endLabels(ends, mL + pw + 8, 15, mT, mT + ph);
    s += `<line class="d-guide" x1="0" x2="0" y1="${mT}" y2="${mT + ph}" visibility="hidden"/>`;
    s += `<rect class="d-over" x="${mL}" y="${mT}" width="${pw}" height="${ph}"/></svg>`;
    box.innerHTML = s;
    const svg = box.firstChild, over = svg.querySelector(".d-over"), guide = svg.querySelector(".d-guide");
    const pick = (ev) => {
      const r = svg.getBoundingClientRect(), t = ((((ev.clientX - r.left) / r.width) * W - mL) / pw) * 100;
      const u = Math.max(0, Math.min(19, Math.floor((t - 1) / 5)));
      guide.setAttribute("x1", x(u * 5 + 3)); guide.setAttribute("x2", x(u * 5 + 3)); guide.setAttribute("visibility", "visible");
      cfg.onHover && cfg.onHover(u, ev.clientX, ev.clientY);
    };
    over.addEventListener("mousemove", pick);
    over.addEventListener("click", pick);
    over.addEventListener("mouseleave", () => { guide.setAttribute("visibility", "hidden"); cfg.onHover && cfg.onHover(null); });
  }
  // legend key for a band (line style & colour)
  const key = (b) => `<svg width="28" height="12" aria-hidden="true"><line x1="1" x2="27" y1="6" y2="6" stroke="${BANDS[b].col}" stroke-width="2.4"${BANDS[b].dash ? ` stroke-dasharray="${BANDS[b].dash}"` : ""}/><circle cx="14" cy="6" r="3.4" fill="${BANDS[b].col}"/></svg>`;

  const api = { MIN_N, BANDS, FACTORS, factor, load, value, has, trafficAt, cuts, bandOf, quant, healthByAge, gapByAge, cs1ByBand, ageChart, gapChart, cs1Chart, key };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.IMP = api;
})(typeof window !== "undefined" ? window : this);
