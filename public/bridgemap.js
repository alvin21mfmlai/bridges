/* Bridge locations map (top of step 4), on a GIS basemap (Leaflet). It has two levels, matching
   step 3:
     element type level  one dot per bridge that has the selected element in the period, coloured
                         by condition, bridge age or one colour (Location)
     bridge level        one dot per bridge with a health score in the period (opts.bridgeScores),
                         coloured by health score, bridge age or one colour (Location)

   Data, both from scripts/prepare_nbi.py run with the NBI inventory folder:
     data/<ST>/bridges.json(.gz)   every bridge's position (id, lat, lon ×1e5, year masks)
     data/<ST>/loc/<EN>.json(.gz)  the bridges with that element and their record per data year
   A bridge is shown at its latest record inside the period, and left out for the same reasons
   as in the charts, so the count matches the figures above the charts.
   At element type level the hover box also shows the selected element's score (from its CS
   shares) and the bridge's health score over all its element types (data/<ST>/health.json,
   through opts.health) for its latest data year in the period, once the scores have loaded.
   At bridge level each dot is at the bridge's latest score year in the period, and the hover box
   shows that score.

   Settings (basemap key, credits, state border) are in mapconfig.js, which loads before this
   file. With a CARTO basemaps key the map uses the light grey Positron map; without one it uses
   OpenStreetMap's standard tiles, which are fine for testing but not for heavy use. */
(function (root) {
  const CFG = Object.assign({ cartoKey: "", credits: "full", stateOutline: true }, root.MAP_CONFIG || {});
  const CARTO_KEY = String(CFG.cartoKey || "").trim();

  const BASEMAPS = {
    carto: {
      url: `https://basemaps.cartocdn.com/rastertiles/light_all/{z}/{x}/{y}{r}.png?key=${CARTO_KEY}`,
      opts: { maxNativeZoom: 18, maxZoom: 20,
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors, © <a href="https://carto.com/attribution/">CARTO</a>' },
    },
    osm: {
      url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
      opts: { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' },
    },
  };
  const AGE_MIN = 1, AGE_MAX = 100;
  const OTHER = "#8a52c9"; // other bridges (purple)
  const EXCL = ["", "no_quantity", "quantity_check", "no_deck_area", "no_age"];
  // colours: condition uses the site's CS colours; age uses five 20-year groups (light to dark)
  const COND = [{ c: "#2e8540", label: "None" }, { c: "#c99a06", label: "Above 0% to 5%" }, { c: "#c4302b", label: "Above 5%" }];
  // the last two groups only occur at bridge level, which keeps every bridge with a score
  const AGEC = [{ c: "#c6dbef", label: "1–20 years" }, { c: "#85b7eb", label: "21–40 years" }, { c: "#378add", label: "41–60 years" },
    { c: "#185fa5", label: "61–80 years" }, { c: "#0c2f5c", label: "81–100 years" },
    { c: "#4a5560", label: "Over 100 years", extra: true }, { c: "#c3c9ce", label: "Year built unknown", extra: true }];
  const ONE = "#0071b8";
  const CS_COLORS = ["#2e8540", "#c99a06", "#e0702a", "#c4302b"]; // CS1 to CS4, as in the charts
  // bridge health score bands, in the CS1 to CS4 colours (most bridges score high, so the bands are finer at the top)
  const BHI = [{ c: CS_COLORS[0], label: "95% or more" }, { c: CS_COLORS[1], label: "85% to below 95%" },
    { c: CS_COLORS[2], label: "70% to below 85%" }, { c: CS_COLORS[3], label: "Below 70%" }];
  // the element's quantity is labelled by its unit: a length, an area or a count
  const QTY_LABEL = { "ft": "Length", "sq ft": "Area", "each": "Count" };

  function decodeLoc(d) {
    // rows are delta-encoded; runs are listed bridge by bridge in columns
    const rows = new Int32Array(d.row.length);
    let acc = 0;
    for (let i = 0; i < d.row.length; i++) { acc += d.row[i]; rows[i] = acc; }
    const start = new Int32Array(d.nrun.length + 1);
    for (let i = 0; i < d.nrun.length; i++) start[i + 1] = start[i] + d.nrun[i];
    return { base: d.base, rows, start, yy: d.yy, yb: d.yb, q: d.q, s1: d.s1, s2: d.s2, s3: d.s3, ex: d.ex };
  }

  // Bridges with the element in period [s, e]: latest record up to e, kept if its year is >= s.
  function pick(L, B, s, e) {
    const out = [], excluded = {};
    let noPos = 0;
    const eo = e - L.base, so = s - L.base;
    for (let i = 0; i < L.rows.length; i++) {
      let best = -1, bestY = -1;
      for (let j = L.start[i]; j < L.start[i + 1]; j++) {
        const y0 = Math.floor(L.yy[j] / 100), y1 = L.yy[j] % 100;
        if (y0 > eo) continue;
        const y = Math.min(y1, eo);
        if (y > bestY) { bestY = y; best = j; }
      }
      if (best < 0 || bestY < so) continue;
      const year = L.base + bestY, ex = L.ex[best];
      if (ex) { excluded[EXCL[ex]] = (excluded[EXCL[ex]] || 0) + 1; continue; }
      const age = year - L.yb[best];
      if (age < AGE_MIN || age > AGE_MAX) { excluded.age_out_of_range = (excluded.age_out_of_range || 0) + 1; continue; }
      const r = L.rows[i], lat = B.lat[r], lon = B.lon[r];
      if (lat == null || lon == null) { noPos++; continue; }
      const s1 = L.s1[best], s2 = L.s2[best], s3 = L.s3[best];
      out.push({ row: r, lat: lat / 1e5, lon: lon / 1e5, year, age, yb: L.yb[best], q: L.q[best], s: [s1, s2, s3, Math.max(0, 1000 - s1 - s2 - s3)] });
    }
    return { pts: out, excluded, noPos };
  }

  // bridge level: each bridge with a score, at its latest score year ({ row, v, y, n, yb } from opts.bridgeScores)
  function pickBridges(P, B) {
    const out = [];
    let noPos = 0;
    for (const q of P) {
      const lat = B.lat[q.row], lon = B.lon[q.row];
      if (lat == null || lon == null) { noPos++; continue; }
      out.push({ row: q.row, lat: lat / 1e5, lon: lon / 1e5, year: q.y, yb: q.yb || null, age: q.yb ? q.y - q.yb : null, v: q.v, n: q.n, q: q.q || [0, 0, 0] });
    }
    return { pts: out, excluded: {}, noPos };
  }

  const condClass = (p) => { const poor = p.s[2] + p.s[3]; return poor === 0 ? 0 : poor <= 50 ? 1 : 2; };
  const bhiClass = (p) => (p.v >= 95 ? 0 : p.v >= 85 ? 1 : p.v >= 70 ? 2 : 3);
  const ageClass = (p) => (p.age == null || p.age < 0 ? 6 : p.age > AGE_MAX ? 5 : Math.min(4, Math.max(0, Math.floor((p.age - 1) / 20))));
  const ageBand = (age) => Math.floor((age - AGE_MIN) / 5);

  /* Chart of one bridge's health score (BHI) by year, for the hover box and the pinned box at both
     levels. vals[k] is the score in year s + k of the period chosen in step 2 (null for a year
     without data). fc is the bridge's forecast: { state: "ready" | "loading" | "none" | "failed",
     data: { E, pts: [{ k, y, v }] } } with k = 0 (its score in E) and 10, 20, 30, 40, 50 years.
     o = { W, Hbase, live, hint }: width, plot height, live = the pinned box (pointing at the chart
     shows each year's score, and a table lists them all), hint = a line saying how to see them.
     The period's years sit one step apart. The forecast sits to the right of a break, its five
     points one step apart too (so a step there is 10 years), in a lightly shaded zone, dashed with
     open dots. The background shows the map's BHI bands in their colours, a missing year breaks the
     line, and the first, last and 50-year scores are written next to their dots. */
  const BANDS = [[95, 100.01], [85, 95], [70, 85], [0, 70]];
  const bandOf = (v) => (v >= 95 ? 0 : v >= 85 ? 1 : v >= 70 ? 2 : 3);
  function histChart(vals, s, e, latest, fc, o) {
    const pts = vals.map((v, k) => (v == null ? null : { y: s + k, v })).filter(Boolean);
    if (!pts.length) return "";
    const fp = fc && fc.state === "ready" && fc.data ? fc.data.pts.filter((d) => d.k > 0) : [];
    const f0 = fp.length ? fc.data.pts.find((d) => d.k === 0) : null;
    const zone = fp.length ? "Forecast, no repairs" : fc && fc.state === "loading" ? "Forecast loading…" : fc && fc.state === "none" ? `No forecast: no ${e} data` : fc && fc.state === "failed" ? "Forecast not available" : "";
    const W = o.W, H = o.Hbase + (fp.length ? 8 : 0), mL = 30, mR = 36, mT = zone || o.live ? 20 : 8, mB = 18, pw = W - mL - mR, ph = H - mT - mB;
    const vs = pts.map((d) => d.v).concat(fp.map((d) => d.v));
    let lo = Math.floor((Math.min(...vs) - 2) / 5) * 5, hi = Math.ceil((Math.max(...vs) + 2) / 5) * 5;
    while (hi - lo < 10) { if (hi < 100) hi += 5; else lo -= 5; } // at least 10 points, so a flat line looks flat
    lo = Math.max(0, lo); hi = Math.min(100, hi);
    const span = hi - lo, step = span > 40 ? 20 : span > 15 ? (ph >= 90 ? 5 : 10) : ph >= 90 ? 2 : 5, n = e - s, GAP = 3.4, inset = 7;
    const U = fp.length ? n + GAP + fp.length - 1 : n, dx = U ? (pw - 2 * inset) / U : 0;
    const X = (u) => mL + inset + (U ? u * dx : (pw - 2 * inset) / 2);
    const xh = (yr) => X(yr - s), xf = (i) => X(n + GAP + i);
    const y = (v) => mT + ph - ((v - lo) / span) * ph;
    const f1 = (v) => v.toFixed(1), r1 = (v) => Math.round(v * 10) / 10;
    const aria = `Bridge health score by data year, ${s} to ${e}: ${pts.map((d) => `${d.y} ${f1(d.v)}%`).join(", ")}` +
      (fp.length ? `. Forecast with no repairs: ${fp.map((d) => `${d.y} ${f1(d.v)}%`).join(", ")}` : "");
    // the pinned box reads each slot's year and score where the pointer is (wireCharts)
    const slots = vals.map((v, k) => ({ x: r1(xh(s + k)), cy: v == null ? null : r1(y(v)), y: s + k, v, f: 0 }))
      .concat(fp.map((d, i) => ({ x: r1(xf(i)), cy: r1(y(d.v)), y: d.y, v: d.v, f: 1 })));
    let g = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${aria}"` +
      (o.live ? ` class="bmh-live" data-slots='${JSON.stringify(slots)}'` : "") + `>`;
    BANDS.forEach(([a, b], k) => {
      const t = Math.min(hi, b), u = Math.max(lo, a);
      if (t > u) g += `<rect x="${mL}" y="${y(t).toFixed(1)}" width="${pw}" height="${(y(u) - y(t)).toFixed(1)}" fill="${CS_COLORS[k]}" fill-opacity=".13"/>`;
    });
    if (fp.length) {
      const zx = X(n + GAP / 2);
      g += `<rect x="${zx.toFixed(1)}" y="${mT}" width="${(mL + pw - zx).toFixed(1)}" height="${ph}" fill="#1d3047" fill-opacity=".05"/>`;
      g += `<line class="bmh-sep" x1="${zx.toFixed(1)}" x2="${zx.toFixed(1)}" y1="${mT}" y2="${mT + ph}"/>`;
      // break marks on the axis: the step changes from 1 year to 10 years here
      g += `<path class="bmh-brk" d="M${(zx - 4).toFixed(1)} ${mT + ph + 3}l3 -6M${(zx + 1).toFixed(1)} ${mT + ph + 3}l3 -6"/>`;
    }
    if (zone) g += `<text class="bmh-zone" x="${W - 2}" y="12" text-anchor="end">${zone}</text>`;
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) g += `<line class="bmh-grid" x1="${mL}" x2="${mL + pw}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="bmh-tick" x="${mL - 5}" y="${(y(v) + 3.5).toFixed(1)}" text-anchor="end">${v}</text>`;
    // year labels about 28 px apart: every k-th year of the period, and the forecast years
    const room = 28, ev = U ? [1, 2, 3, 4, 5].find((k) => n % k === 0 && k * dx >= room) || Math.ceil(room / dx) : 1;
    for (let yr = s; yr <= e; yr++) {
      g += `<line class="bmh-grid" x1="${xh(yr).toFixed(1)}" x2="${xh(yr).toFixed(1)}" y1="${mT + ph}" y2="${mT + ph + 3}"/>`;
      if ((yr - s) % ev === 0) g += `<text class="bmh-tick" x="${xh(yr).toFixed(1)}" y="${H - 4}" text-anchor="middle">${yr}</text>`;
    }
    if (fp.length) {
      const fk = [1, 2, 4].find((k) => k * dx >= room + 8 && (fp.length - 1) % k === 0) || fp.length - 1; // forecast labels a little further apart
      fp.forEach((d, i) => {
        g += `<line class="bmh-grid" x1="${xf(i).toFixed(1)}" x2="${xf(i).toFixed(1)}" y1="${mT + ph}" y2="${mT + ph + 3}"/>`;
        if (i % fk === 0) g += `<text class="bmh-tick" x="${xf(i).toFixed(1)}" y="${H - 4}" text-anchor="middle">${d.y}</text>`;
      });
    }
    // the period: line segments between consecutive years with data (a missing year breaks the line)
    let path = "";
    pts.forEach((d, k) => { path += `${k && pts[k - 1].y === d.y - 1 ? "L" : "M"}${xh(d.y).toFixed(1)} ${y(d.v).toFixed(1)}`; });
    g += `<path class="bmh-line" d="${path}"/>`;
    // the forecast: dashed from the score in E through the five forecast points
    if (fp.length) g += `<path class="bmh-fline" d="M${xh(fc.data.E).toFixed(1)} ${y(f0 ? f0.v : pts[pts.length - 1].v).toFixed(1)}${fp.map((d, i) => `L${xf(i).toFixed(1)} ${y(d.v).toFixed(1)}`).join("")}"/>`;
    pts.forEach((d) => {
      const last = d.y === latest;
      g += `<circle cx="${xh(d.y).toFixed(1)}" cy="${y(d.v).toFixed(1)}" r="${last ? 4.2 : 3.3}" fill="${CS_COLORS[bandOf(d.v)]}" stroke="${last ? "#1d3047" : "#fff"}" stroke-width="${last ? 1.6 : 1}"/>`;
    });
    fp.forEach((d, i) => { g += `<circle cx="${xf(i).toFixed(1)}" cy="${y(d.v).toFixed(1)}" r="3.4" fill="#fff" stroke="${CS_COLORS[bandOf(d.v)]}" stroke-width="1.9"/>`; });
    // labels: the first score above or below its dot, away from the line. The last score to the
    // right of its dot, or above or below it when the forecast carries on to the right, where the
    // 50-year score goes instead.
    const a = pts[0], z = pts[pts.length - 1];
    const vlab = (x, yy, v, anchor = "middle") => `<text class="bmh-val" x="${x.toFixed(1)}" y="${yy.toFixed(1)}" text-anchor="${anchor}">${f1(v)}</text>`;
    const side = (d, nextV) => { const dy = y(d.v), above = dy - 8, below = dy + 15; return (nextV <= d.v && above >= mT + 8) || below > mT + ph - 1 ? above : below; };
    // the first score to the left of its dot when there is room (no earlier year with data)
    if (a !== z) g += xh(a.y) - mL >= 30 ? vlab(xh(a.y) - 7, y(a.v) + 4, a.v, "end") : vlab(Math.max(mL + 14, xh(a.y)), side(a, pts[1].v), a.v);
    if (fp.length) {
      // the last score above-right of its dot (or below-right when the forecast rises), clear of
      // the line coming in from the left
      const zy = y(z.v), up = fp[0].v <= z.v ? (zy - 8 >= mT + 8 ? zy - 8 : zy + 15) : zy + 15 <= mT + ph - 1 ? zy + 15 : zy - 8;
      g += vlab(xh(z.y) + 6, up, z.v, "start");
      const L = fp[fp.length - 1];
      g += vlab(xf(fp.length - 1) + 7, y(L.v) + 4, L.v, "start");
    } else g += vlab(xh(z.y) + 7, y(z.v) + 4, z.v, "start");
    if (o.live) g += `<line class="bmh-guide" x1="0" x2="0" y1="${mT}" y2="${mT + ph}"/><circle class="bmh-ring" r="6" cx="0" cy="0"/><g class="bmh-read"><rect x="0" y="1" width="10" height="16" rx="3"/><text x="0" y="13"></text></g>`;
    g += `</svg>`;
    const miss = vals.map((v, k) => (v == null ? s + k : null)).filter((v) => v != null);
    const note = !miss.length ? "" : miss.length <= 3 ? `No data in ${miss.join(", ").replace(/, (\d+)$/, " and $1")}` : `Data for ${pts.length} of the ${n + 1} years`;
    const hint = o.live ? "Point at the chart to read each year's score." : o.hint ? "Click the dot to keep this box open & read each year's score." : "";
    // pinned box: every score in a table, the period on the left and the forecast on the right
    let tbl = "";
    if (o.live) {
      const rows = Math.max(vals.length, fp.length);
      let tb = "";
      for (let k = 0; k < rows; k++) {
        const v = vals[k], d = fp[k];
        tb += `<tr>${k < vals.length ? `<td>${s + k}</td><td>${v == null ? '<span class="nd">No data</span>' : `${f1(v)}%`}</td>` : "<td></td><td></td>"}` +
          `${fp.length ? (d ? `<td class="fy">${d.y}</td><td>${f1(d.v)}%</td>` : "<td class=\"fy\"></td><td></td>") : ""}</tr>`;
      }
      tbl = `<details class="bmh-tbl"><summary>Each year's score in a table</summary><table><thead><tr><th>Year</th><th>Score</th>${fp.length ? '<th class="fy">Year</th><th>Forecast, no repairs</th>' : ""}</tr></thead><tbody>${tb}</tbody></table></details>`;
    }
    const notes = [note, hint].filter(Boolean).map((t) => `<span class="n">${t}</span>`).join("");
    return `<div class="bm-hist"><span class="k">Bridge health score by year</span>${g}${notes}${tbl}</div>`;
  }
  /* pinned box: pointing at the chart (or tapping it) shows that year's score at the top of the
     chart, with a guide line and a ring on the dot */
  function wireCharts(box) {
    if (!box) return;
    box.querySelectorAll("svg.bmh-live").forEach((svg) => {
      if (svg.__wired) return;
      svg.__wired = true;
      const slots = JSON.parse(svg.getAttribute("data-slots")), W = +svg.getAttribute("width");
      const guide = svg.querySelector(".bmh-guide"), ring = svg.querySelector(".bmh-ring"), rd = svg.querySelector(".bmh-read"), rt = rd.querySelector("text"), rr = rd.querySelector("rect");
      const show = (ev) => {
        const r = svg.getBoundingClientRect(), px = ((ev.clientX - r.left) * W) / r.width;
        let b = slots[0];
        for (const sl of slots) if (Math.abs(sl.x - px) < Math.abs(b.x - px)) b = sl;
        guide.setAttribute("x1", b.x); guide.setAttribute("x2", b.x); guide.style.visibility = "visible";
        rt.textContent = b.v == null ? `${b.y}: no data` : b.f ? `${b.y} forecast: ${b.v.toFixed(1)}%` : `${b.y}: ${b.v.toFixed(1)}%`;
        const tw = rt.getComputedTextLength() + 14, x = Math.min(Math.max(b.x - tw / 2, 1), W - tw - 1);
        rr.setAttribute("x", x.toFixed(1)); rr.setAttribute("width", tw.toFixed(1)); rt.setAttribute("x", (x + 7).toFixed(1));
        rd.style.visibility = "visible";
        if (b.cy != null) { ring.setAttribute("cx", b.x); ring.setAttribute("cy", b.cy); ring.style.visibility = "visible"; } else ring.style.visibility = "hidden";
      };
      const hide = () => { guide.style.visibility = ring.style.visibility = rd.style.visibility = "hidden"; };
      svg.addEventListener("pointermove", show);
      svg.addEventListener("pointerdown", show);
      // a finger lifting fires pointerleave too, so on touch the reading stays until the next tap
      svg.addEventListener("pointerleave", (ev) => { if (ev.pointerType !== "touch") hide(); });
    });
  }

  function create(opts) {
    const { el, load, fmt } = opts;
    const $ = (q) => el.querySelector(q);
    let map = null, base = null, outlineLayer = null, outlineRenderer = null, dotLayer = null, otherLayer = null, renderer = null, otherRenderer = null;
    let tileErrors = 0, tileLoads = 0, states = null, othersN = 0, pinRing = null;
    let cur = { st: null, en: null, level: null, s: 0, e: 0 }, B = null, L = null, picked = null, token = 0;
    // { st, at(row, s, e) → { v, y, n, q } | null, hist(row, s, e) → scores by year } once opts.health has loaded the state's scores
    let health = null;
    // the bridges' own forecasts for the hover box: { key, state, fn(row) } from opts.forecast
    let fcast = null, openTip = null, pinned = null;
    // pixels taken off the hover box's chart so the whole box fits the part of the map in view
    let tipShrink = 0;
    // colour choice kept per level: element type level starts on Condition, bridge level on BHI
    const ui = { colour: "cond", colourBy: { element: "cond", bridge: "bhi" }, others: false, age: "all", hide: new Set() };
    const isBridge = () => cur.level === "bridge";
    const keyOf = (c) => `${c.st}/${c.level === "bridge" ? "bridge" : c.en}/${c.s}-${c.e}`;

    function ensureMap() {
      if (map) return;
      map = root.L.map($(".bm-map"), { zoomSnap: 0.25, scrollWheelZoom: false, worldCopyJump: true, preferCanvas: true,
        attributionControl: CFG.credits !== "none" });
      const bm = CARTO_KEY ? BASEMAPS.carto : BASEMAPS.osm;
      if (map.attributionControl) {
        map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
        if (CFG.credits === "compact") compactCredits(map.attributionControl.getContainer());
      }
      base = root.L.tileLayer(bm.url, bm.opts).addTo(map);
      base.on("tileerror", () => { tileErrors++; noteTiles(); });
      base.on("tileload", () => { tileLoads++; noteTiles(); });
      // the grey "other bridges" sit in their own pane below the dots and ignore the mouse,
      // so hovering always reaches the coloured dots
      const pane = map.createPane("bmOthers");
      pane.style.zIndex = 350; pane.style.pointerEvents = "none";
      // the state border likewise, so it never covers the dots whenever it is drawn
      const opane = map.createPane("bmOutline");
      opane.style.zIndex = 340; opane.style.pointerEvents = "none";
      outlineRenderer = root.L.canvas({ padding: 0.3, pane: "bmOutline" });
      renderer = root.L.canvas({ padding: 0.3, tolerance: 4 });
      map.on("zoomend", () => { if (dotLayer) { const r = dotR(), w = dotW(); dotLayer.eachLayer((m) => m.setStyle({ radius: r, weight: w })); } });
      otherRenderer = root.L.canvas({ padding: 0.3, pane: "bmOthers" });
      // reset view button
      const Reset = root.L.Control.extend({
        options: { position: "topleft" },
        onAdd() {
          const box = root.L.DomUtil.create("div", "leaflet-bar leaflet-control");
          const b = root.L.DomUtil.create("a", "bm-reset", box);
          b.href = "#"; b.title = "Show the whole state"; b.setAttribute("role", "button"); b.setAttribute("aria-label", "Show the whole state");
          b.innerHTML = "&#8634;";
          root.L.DomEvent.on(b, "click", (ev) => { root.L.DomEvent.preventDefault(ev); fitState(); });
          root.L.DomEvent.disableClickPropagation(box);
          return box;
        },
      });
      new Reset().addTo(map);
      map.on("popupclose", clearPin);
      // wheel zoom only after the map is clicked, so the page still scrolls normally
      map.on("click focus", () => map.scrollWheelZoom.enable());
      map.getContainer().addEventListener("mouseleave", () => map.scrollWheelZoom.disable());
    }
    // credits folded into a small (i) button; a click opens or closes them, links still work
    function compactCredits(box) {
      $(".bm-map").classList.add("bm-compact");
      box.setAttribute("role", "button"); box.setAttribute("tabindex", "0");
      box.setAttribute("aria-label", "Map credits"); box.title = "Map credits";
      const toggle = (ev) => {
        if (ev.target.closest("a")) return;
        box.classList.toggle("bm-open");
        box.setAttribute("aria-expanded", box.classList.contains("bm-open"));
      };
      box.setAttribute("aria-expanded", "false");
      box.addEventListener("click", toggle);
      box.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); toggle(ev); } });
      root.L.DomEvent.disableClickPropagation(box);
    }
    const tilesFailed = () => tileErrors > 3 && tileLoads === 0;
    function noteTiles() {
      const n = $(".bm-tilenote");
      n.hidden = !tilesFailed();
      // without a basemap the state border is the only reference, so draw it then
      if (tilesFailed() && outlineLayer && !map.hasLayer(outlineLayer)) outlineLayer.addTo(map);
    }
    async function loadOutline(st) {
      try {
        if (!states) states = await load("geo/states.json");
        const f = states.features.find((x) => x.properties.st === st);
        if (outlineLayer) outlineLayer.remove();
        // the border is always loaded, as it sets the view of the whole state; drawn only if asked
        outlineLayer = f ? root.L.geoJSON(f, { interactive: false, renderer: outlineRenderer, pane: "bmOutline", style: { color: "#5b6670", weight: 1.2, fill: false } }) : null;
        if (outlineLayer && (CFG.stateOutline || tilesFailed())) outlineLayer.addTo(map);
      } catch (e) { outlineLayer = null; }
    }
    function fitState() {
      if (!map) return;
      const pts = picked && picked.pts.length ? picked.pts : null;
      if (outlineLayer) map.fitBounds(outlineLayer.getBounds(), { padding: [12, 12] });
      else if (pts) map.fitBounds(root.L.latLngBounds(pts.map((p) => [p.lat, p.lon])), { padding: [20, 20] });
    }

    function colourOf(p) {
      if (ui.colour === "cond") return COND[condClass(p)].c;
      if (ui.colour === "bhi") return BHI[bhiClass(p)].c;
      if (ui.colour === "age") return AGEC[ageClass(p)].c;
      return ONE;
    }
    // dot size follows the zoom: small dots without an outline at state zoom, so crowded areas show
    // their real mix of colours, growing as the map zooms in
    const dotR = () => { const z = map ? map.getZoom() : 6; return z < 6 ? 1.6 : z < 7 ? 2 : z < 8 ? 2.6 : z < 9 ? 3.1 : 3.6; };
    const dotW = () => (map && map.getZoom() >= 8 ? 0.6 : 0);
    // class of a dot for the current colour, and the legend groups switched off by a click
    const classOf = () => (ui.colour === "cond" ? condClass : ui.colour === "bhi" ? bhiClass : ui.colour === "age" ? ageClass : () => 0);
    function shown() {
      if (!picked) return [];
      return ui.age === "all" || isBridge() ? picked.pts : picked.pts.filter((p) => ageBand(p.age) === +ui.age);
    }
    const scoreRow = (k, v, note) => `<span class="k">${k}:</span><span class="v">${v.toFixed(1)}%</span><span class="n">${note}</span>`;
    const posOf = (r) => `${(B.lat[r] / 1e5).toFixed(4)}, ${(B.lon[r] / 1e5).toFixed(4)}`; // 4 decimals: about 10 m
    // hover box at bridge level: the bridge's facts, its health score with a bar in its band colour,
    // then the total quantity of its elements in each unit (0 when it has none in that unit)
    function tipBridge(p, pin) {
      const row = (k, v) => `<span class="k">${k}:</span><span>${v}</span>`, q = p.q;
      return `<b>Structure ${fmt.esc(B.id[p.row])}</b>` +
        `<div class="bm-kv">${row("Built year", p.yb || "Unknown")}${p.age != null ? row("Age", `${p.age} years (${p.year} data)`) : ""}${row("Lat, Long", posOf(p.row))}</div>` +
        `<div class="bm-kv bm-score">${scoreRow("Bridge health score", p.v, `Weighted by quantity × unit cost over ${p.n} element type${p.n === 1 ? "" : "s"} on this bridge, ${p.year} data`)}</div>` +
        `<span class="bm-bar bm-sbar"><i style="width:${p.v.toFixed(1)}%;background:${BHI[bhiClass(p)].c}"></i></span>` +
        chartFor(p.row, p.year, pin) +
        `<div class="bm-kv bm-score bm-qty">${row("Total sq ft", fmt.int(q[0]))}${row("Total ft", fmt.int(q[1]))}${row("Total units (each)", fmt.int(q[2]))}` +
        `<span class="n">Elements counted in the health score, ${p.year} data</span></div>`;
    }
    // hover box (and pinned popup) for one bridge: its facts, then the condition bar and CS shares
    function tipHtml(p, pin = false) {
      if (isBridge()) return tipBridge(p, pin);
      const id = B.id[p.row];
      const pc = (v) => `${(v / 10).toFixed(v % 10 ? 1 : 0)}%`;
      const w = p.s.map((v) => (v / 10).toFixed(2));
      const unit = cur.unit ? ` ${fmt.esc(cur.unit)}` : "";
      const qLabel = QTY_LABEL[cur.unit] || "Quantity";
      const pos = posOf(p.row);
      const row = (k, v) => `<span class="k">${k}:</span><span>${v}</span>`;
      const score = scoreRow;
      // element score: the selected element only, from the CS shares listed below (shares are in 0.1%)
      const es = (p.s[0] + 0.67 * p.s[1] + 0.33 * p.s[2]) / 10;
      // bridge health score: the average over every element type on the bridge, in its latest data year of the period
      const hv = health && health.st === cur.st ? health.at(p.row, cur.s, cur.e) : null;
      return `<b>Structure ${fmt.esc(id)}</b>` +
        `<div class="bm-kv">${row("Built year", p.yb)}${row("Age", `${p.age} years (${p.year} record)`)}${row(qLabel, `${cur.unit === "each" ? fmt.int(Math.round(p.q)) : fmt.sig3(p.q)}${unit}`)}${row("Lat, Long", pos)}</div>` +
        `<div class="bm-kv bm-score">${hv ? `${score("Bridge health score", hv.v, `Weighted by quantity × unit cost over ${hv.n} element type${hv.n === 1 ? "" : "s"} on this bridge, ${hv.y} data`)}` : ""}${score("Element score", es, "This element type only, from the CS shares below")}</div>` +
        `<span class="bm-bar">${p.s.map((v, k) => `<i style="width:${w[k]}%;background:${CS_COLORS[k]}"></i>`).join("")}</span>` +
        `<div class="bm-kv bm-cs">${p.s.map((v, k) => row(`<i style="background:${CS_COLORS[k]}"></i>CS${k + 1}`, pc(v))).join("")}</div>` +
        (hv ? chartFor(p.row, hv.y, pin) : "");
    }
    // the bridge health score chart for one bridge (both levels): its score in each year of the
    // period and, once the state's forecast is ready, its forecast at 10 to 50 years
    function chartFor(row, latest, pin) {
      if (!health || health.st !== cur.st) return "";
      const vals = health.hist(row, cur.s, cur.e); if (!vals) return "";
      ensureForecast();
      const ok = fcast && fcast.key === fcKeyOf() ? fcast : null;
      const d = ok && ok.state === "ready" ? ok.fn(row) : null;
      const fc = !ok ? { state: "loading" } : ok.state !== "ready" ? { state: ok.state } : d ? { state: "ready", data: d } : { state: "none" };
      // 318 px wide (the box is 340 px), narrower in a phone's pinned box. Shorter on a tablet's
      // 420 px map, where the hover box would not fit otherwise.
      const sz = map ? map.getSize() : { x: 900, y: 520 }, big = sz.y >= 480;
      // The pinned box scrolls on a small map, so its chart keeps a good height there too.
      const Hb = pin ? (big ? 132 : 120) : Math.max(70, (big ? 132 : 70) - tipShrink);
      return histChart(vals, cur.s, cur.e, latest, fc, { W: Math.max(220, Math.min(318, sz.x - 64)), Hbase: Hb, live: !!pin, hint: !pin && big });
    }
    const fcKeyOf = () => `${cur.st}|${cur.s}|${cur.e}`;
    // asks once per state and period for the forecast. When it arrives, an open hover box or pinned
    // box is drawn again so it shows the forecast.
    function ensureForecast() {
      if (!opts.forecast || !cur.st) return;
      const key = fcKeyOf();
      if (fcast && fcast.key === key) return;
      const me = (fcast = { key, state: "loading", fn: null });
      opts.forecast(cur.st, cur.s, cur.e).then((fn) => { me.fn = fn; me.state = "ready"; }, () => { me.state = "failed"; })
        .then(() => { if (fcast === me) refreshOpen(); });
    }
    function refreshOpen() {
      if (openTip && openTip.t.isOpen()) { openTip.t.update(); placeTip(openTip.m, openTip.t); }
      if (pinned && map && map._popup && map._popup.isOpen()) { map._popup.setContent(tipHtml(pinned, true)); wireCharts(map._popup.getElement()); }
    }
    // the part of the map in view: below the page's sticky header and above the bottom of the
    // window. The hover box can't scroll (it closes when the pointer leaves the dot), so it must fit
    // there. A map mostly out of view uses the whole map.
    function viewBand(sz) {
      const r = map.getContainer().getBoundingClientRect(), hd = root.document.querySelector("header.top");
      const hb = hd && /sticky|fixed/.test(root.getComputedStyle(hd).position) ? hd.getBoundingClientRect().bottom : 0;
      const top = Math.max(0, hb - r.top), bot = Math.min(sz.y, root.innerHeight - r.top);
      return bot - top >= 160 ? { top, bot } : { top: 0, bot: sz.y };
    }
    // the hover box goes above the dot as before when it fits. Otherwise (the bridge level box is
    // about 470 px tall) it goes beside the dot, moved up or down to stay inside the map in view,
    // since the map clips anything outside its frame. A box taller than the space in view is drawn
    // again with a shorter chart, and if it still doesn't fit its top (the bridge's name) shows.
    function placeTip(m, t) {
      let box = t.getElement(); if (!box || !map) return;
      box.classList.remove("bm-tip-free");
      const sz = map.getSize(), pt = map.latLngToContainerPoint(m.getLatLng()), g = 12, pad = 4, band = viewBand(sz);
      const T = band.top + pad, Bt = band.bot - pad;
      if (box.offsetHeight > Bt - T && !tipShrink && box.querySelector(".bm-hist svg")) {
        tipShrink = box.offsetHeight - (Bt - T); t.update(); box = t.getElement(); box.classList.remove("bm-tip-free");
      }
      const h = box.offsetHeight, w = box.offsetWidth;
      if (pt.y - h - g >= T && pt.x - w / 2 >= pad && pt.x + w / 2 <= sz.x - pad) return;
      const right = pt.x + g + w <= sz.x - pad, left = pt.x - g - w >= pad;
      const fitY = (y) => (h > Bt - T ? T : Math.min(Math.max(T, y), Bt - h));
      let x, y;
      if (right || left) { x = right ? pt.x + g : pt.x - g - w; y = fitY(pt.y - h / 2); }
      else { x = Math.min(Math.max(pad, pt.x - w / 2), sz.x - w - pad); y = fitY(pt.y + g + h <= Bt ? pt.y + g : pt.y - g - h); }
      box.classList.add("bm-tip-free");
      root.L.DomUtil.setPosition(box, map.containerPointToLayerPoint([Math.round(x), Math.round(y)]));
    }
    function drawDots() {
      if (!map || !picked) return;
      if (dotLayer) dotLayer.remove();
      const all = shown(), cf = classOf();
      const pts = ui.hide.size ? all.filter((p) => !ui.hide.has(cf(p))) : all.slice();
      // draw order: worse condition (or older bridges) last so they stay on top. BHI uses a fixed
      // shuffle (by row) instead, so in crowded areas each band shows in proportion to its share.
      // Click "Below 70%" in the legend to see only the lowest scores.
      if (ui.colour === "cond") pts.sort((a, b) => condClass(a) - condClass(b));
      else if (ui.colour === "bhi") { const mix = (r) => Math.imul(r + 1, 2654435761) >>> 0; pts.sort((a, b) => mix(a.row) - mix(b.row)); }
      else if (ui.colour === "age") pts.sort((a, b) => (a.age ?? -1) - (b.age ?? -1));
      const r = dotR(), w = dotW();
      dotLayer = root.L.layerGroup(pts.map((p) => {
        const m = root.L.circleMarker([p.lat, p.lon], { renderer, radius: r, weight: w, color: "#ffffff", opacity: 0.9, fillColor: colourOf(p), fillOpacity: 0.92 });
        m.bindTooltip(() => tipHtml(p), { direction: "top", offset: [0, -4], className: "bm-tip", sticky: false });
        m.on("tooltipopen", (ev) => { openTip = { m, t: ev.tooltip }; placeTip(m, ev.tooltip); });
        m.on("tooltipclose", () => { if (openTip && openTip.m === m) { openTip = null; tipShrink = 0; } });
        m.on("click", () => { m.closeTooltip(); pinPoint(p, false); findOut(""); });
        return m;
      })).addTo(map);
      drawLegend(all);
    }
    // other bridges, in purple: the state's bridges with element data in the period that are not
    // shown as coloured dots (no such element, left out of the charts, or outside the age band)
    function drawOthers() {
      if (otherLayer) { otherLayer.remove(); otherLayer = null; }
      othersN = 0;
      if (!ui.others || isBridge() || !map || !B || !picked) return;
      const have = new Set(shown().map((p) => p.row));
      const y0 = B.years[0], mask = Array.from({ length: cur.e - cur.s + 1 }, (_, i) => 1 << (cur.s + i - y0)).reduce((a, b) => a | b, 0);
      const ms = [];
      for (let r = 0; r < B.id.length; r++) {
        if (have.has(r) || B.lat[r] == null || !(B.el[r] & mask)) continue;
        ms.push(root.L.circleMarker([B.lat[r] / 1e5, B.lon[r] / 1e5], { renderer: otherRenderer, radius: 1.5, stroke: false, fillColor: OTHER, fillOpacity: 0.32, interactive: false }));
      }
      othersN = ms.length;
      otherLayer = root.L.layerGroup(ms).addTo(map);
      if (dotLayer) dotLayer.eachLayer((m) => m.bringToFront());
    }
    // ---- pinned bridge: a popup that stays open, with a ring round the dot ----
    function clearPin() { if (pinRing) { pinRing.remove(); pinRing = null; } pinned = null; }
    function pinAt(ll, html) {
      clearPin();
      // on a small map the popup scrolls instead of running past the top of the map
      const maxH = Math.max(200, map.getSize().y - 56);
      map.openPopup(root.L.popup({ className: "bm-pop", offset: [0, -6], maxWidth: Math.min(370, map.getSize().x - 24), maxHeight: maxH, autoPanPadding: [24, 24] }).setLatLng(ll).setContent(html));
      // the box never grows past maxH, even after the table opens, and scrolls (up-down and
      // left-right) whenever its content doesn't fit. Opening the table moves it to the top of the box.
      const pop = map._popup, c = pop && pop.getElement() && pop.getElement().querySelector(".leaflet-popup-content");
      if (c) {
        c.style.maxHeight = `${maxH}px`;
        c.addEventListener("toggle", (ev) => {
          if (!ev.target.classList || !ev.target.classList.contains("bmh-tbl") || map._popup !== pop) return;
          // re-measure and re-pan without redrawing the content (update() would close the table again)
          if (pop._updateLayout) { pop._updateLayout(); pop._updatePosition(); if (pop._adjustPan) pop._adjustPan(); }
          if (ev.target.open) c.scrollTop += ev.target.getBoundingClientRect().top - c.getBoundingClientRect().top - 4;
        }, true);
      }
      pinRing = root.L.circleMarker(ll, { renderer, radius: 9, weight: 2.5, color: "#1b2733", fill: false, interactive: false }).addTo(map);
    }
    function pinPoint(p, zoom) {
      if (!map) return;
      if (zoom) map.setView([p.lat, p.lon], Math.max(map.getZoom(), 13), { animate: false });
      pinAt([p.lat, p.lon], tipHtml(p, true)); pinned = p; wireCharts(map._popup && map._popup.getElement());
    }
    // ---- find a bridge by structure number ----
    const norm = (s) => String(s || "").toUpperCase().replace(/\s+/g, "");
    function findOut(html) { $(".bm-find-out").innerHTML = html; }
    function showPoint(p) {
      // a bridge outside the selected age band: show all ages so its dot is on the map
      if (!isBridge() && ui.age !== "all" && ageBand(p.age) !== +ui.age) { setAge("all"); if (opts.onAge) opts.onAge("all"); }
      // its legend group switched off: switch it back on
      const k = classOf()(p);
      if (ui.hide.has(k)) { ui.hide.delete(k); drawDots(); }
      pinPoint(p, true);
      findOut("");
    }
    function find(qRaw) {
      if (!picked || !B) return;
      const q = norm(qRaw), q0 = q.replace(/^0+/, "");
      if (!q) { findOut(""); return; }
      const same = (id) => id === q || id === q0 || id.replace(/^0+/, "") === q0;
      const p = picked.pts.find((x) => same(B.id[x.row]));
      if (p) { showPoint(p); return; }
      const r = B.id.findIndex((id) => same(id));
      if (r >= 0) {
        const id = fmt.esc(B.id[r]);
        if (B.lat[r] == null) { findOut(`Structure ${id} has no recorded position.`); return; }
        const ll = [B.lat[r] / 1e5, B.lon[r] / 1e5];
        map.setView(ll, Math.max(map.getZoom(), 13), { animate: false });
        pinAt(ll, `<b>Structure ${id}</b><br>Not one of the bridges shown: ${isBridge() ? "it has no health score" : `it has no usable record of ${fmt.esc(cur.name || "this element")}`} in ${cur.s}–${cur.e}.`);
        findOut(`Structure ${id} is not one of the bridges shown (see the map).`);
        return;
      }
      map.closePopup();
      // no exact match: suggest bridges shown whose number contains the text, those starting with it first
      const hits = picked.pts.filter((x) => B.id[x.row].includes(q0 || q))
        .sort((a, b) => (B.id[b.row].startsWith(q0 || q) - B.id[a.row].startsWith(q0 || q)) || B.id[a.row].localeCompare(B.id[b.row]));
      if (!hits.length) { findOut(`No bridge numbered ${fmt.esc(qRaw)} in ${fmt.esc(cur.stateName || "this state")}.`); return; }
      findOut(`No exact match. Did you mean:<div class="bm-sugg">${hits.slice(0, 6).map((x) => `<button type="button" data-row="${x.row}">${fmt.esc(B.id[x.row])}</button>`).join("")}</div>` +
        (hits.length > 6 ? `<span>and ${fmt.int(hits.length - 6)} more. Type more of the number to narrow it down.</span>` : ""));
    }

    function drawLegend(pts) {
      const one = [{ c: ONE, label: isBridge() ? "Bridges with a health score" : "Bridges with this element" }];
      const cls = ui.colour === "cond" ? COND : ui.colour === "bhi" ? BHI : ui.colour === "age" ? AGEC : one;
      const cf = classOf(), counts = cls.map(() => 0);
      pts.forEach((p) => { counts[cf(p)]++; });
      const tot = pts.length || 1, pc = (n) => (n && n / tot < 0.005 ? "<1%" : `${Math.round((100 * n) / tot)}%`);
      const many = cls.length > 1;
      $(".bm-leg-title").textContent = ui.colour === "cond" ? "Share of the element in CS3 or CS4" : ui.colour === "bhi" ? "Bridge Health Index (BHI)" : ui.colour === "age" ? "Bridge age" : "Bridges";
      // the extra age groups (over 100 years, year built unknown) are listed only when some bridges are in them
      // each group is a button: click to hide or show its dots. Counts and shares cover every group.
      $(".bm-leg-rows").innerHTML = cls.map((c, i) => (c.extra && !counts[i] ? "" : many
        ? `<button type="button" class="bm-row bm-row-btn" data-k="${i}" aria-pressed="${!ui.hide.has(i)}"><span class="bm-dot" style="background:${c.c}"></span>${c.label}<span class="bm-n">${fmt.int(counts[i])}<small>${pc(counts[i])}</small></span></button>`
        : `<div class="bm-row"><span class="bm-dot" style="background:${c.c}"></span>${c.label}<span class="bm-n">${fmt.int(counts[i])}</span></div>`)).join("") +
        (many ? `<p class="bm-leg-hint">Click or tap a group to hide or show it.</p>` : "") +
        (ui.others ? `<div class="bm-row bm-row-other"><span class="bm-dot" style="background:${OTHER}"></span>Other bridges<span class="bm-n">${fmt.int(othersN)}</span></div>` : "");
    }
    function drawSummary() {
      const n = picked.pts.length + picked.noPos, sh = shown().length;
      const ageTxt = ui.age === "all" ? "" : `, ${fmt.int(sh)} of them aged ${opts.ageLabel(+ui.age)} years`;
      const pos = picked.noPos ? ` ${fmt.int(picked.noPos)} ${picked.noPos === 1 ? "has" : "have"} no recorded position.` : "";
      if (isBridge()) { $(".bm-sub").textContent = `${fmt.int(n)} bridge${n === 1 ? "" : "s"} in ${cur.stateName} with a health score, ${cur.s} to ${cur.e}.${pos}`; return; }
      $(".bm-sub").textContent = `${fmt.int(n)} bridge${n === 1 ? "" : "s"} in ${cur.stateName} with ${cur.name} (element ${cur.en}), ${cur.s} to ${cur.e}${ageTxt}.${pos}`;
    }
    function fillAgeSelect() {
      const counts = new Map();
      picked.pts.forEach((p) => { const u = ageBand(p.age); counts.set(u, (counts.get(u) || 0) + 1); });
      if (ui.age !== "all" && !counts.has(+ui.age)) ui.age = "all";
      const sel = $(".bm-age");
      sel.innerHTML = `<option value="all">All ages</option>` + [...counts.keys()].sort((a, b) => a - b)
        .map((u) => `<option value="${u}">${opts.ageLabel(u)} years (${fmt.int(counts.get(u))})</option>`).join("");
      sel.value = ui.age;
    }

    // colour buttons of this level: Condition at element type level, BHI at bridge level
    function setLevelButtons() {
      const lv = isBridge() ? "bridge" : "element";
      if (ui.colour !== ui.colourBy[lv]) ui.hide.clear();
      ui.colour = ui.colourBy[lv];
      el.classList.toggle("bm-bridge", lv === "bridge");
      el.querySelectorAll(".bm-seg button").forEach((b) => {
        b.hidden = (b.dataset.colour === "cond" && lv === "bridge") || (b.dataset.colour === "bhi" && lv === "element");
        b.setAttribute("aria-pressed", String(b.dataset.colour === ui.colour));
      });
    }
    async function update(sel) {
      const my = ++token;
      Object.assign(cur, sel);
      cur.level = sel.level === "bridge" ? "bridge" : sel.en != null ? "element" : null;
      if (!cur.level) { el.hidden = true; return; }
      const key = keyOf(cur);
      if (key !== cur.key) ui.hide.clear(); // a new selection shows every legend group again
      el.hidden = false;
      setLevelButtons();
      if (el.classList.contains("bm-collapsed")) return; // loads when shown again
      $(".bm-sub").textContent = "Loading bridge positions…";
      if (map) { map.closePopup(); clearPin(); }
      findOut("");
      const lvl = cur.level;
      let Bn, Ln, Pn;
      try {
        if (lvl === "bridge") [Bn, Pn] = await Promise.all([load(`data/${sel.st}/bridges.json`), opts.bridgeScores(sel.st, sel.s, sel.e)]);
        else [Bn, Ln] = await Promise.all([load(`data/${sel.st}/bridges.json`), load(`data/${sel.st}/loc/${sel.en}.json`)]);
      } catch (e) {
        if (my !== token) return;
        $(".bm-sub").textContent = lvl === "bridge" ? "The health scores could not be loaded for this selection." : "Bridge positions are not available for this selection."; return;
      }
      if (my !== token) return;
      const newState = !B || B.state !== Bn.state;
      B = Bn;
      if (lvl === "bridge") picked = pickBridges(Pn, B);
      else { L = Ln.__dec || (Ln.__dec = decodeLoc(Ln)); picked = pick(L, B, sel.s, sel.e); ui.age = sel.age ?? ui.age; }
      ensureMap();
      map.invalidateSize();
      if (newState || !cur.key || cur.key.split("/")[0] !== sel.st) { await loadOutline(sel.st); fitState(); }
      cur.key = key;
      if (lvl === "element") fillAgeSelect();
      drawSummary(); drawOthers(); drawDots();
      if (opts.onCount) opts.onCount(picked);
      // health scores load after the dots are drawn, and show in the hover box once they arrive
      if (opts.health && (!health || health.st !== sel.st)) {
        const st = sel.st;
        opts.health(st).then((api) => { if (cur.st === st) health = { st, ...api }; }).catch(() => {});
      }
      // the bridges' forecasts for the hover box: asked for straight away at bridge level (section 2
      // builds the same forecast), a moment later at element type level so the charts draw first
      if (fcast && fcast.key !== fcKeyOf()) fcast = null;
      const myTok = token;
      setTimeout(() => { if (myTok === token && !el.classList.contains("bm-collapsed")) ensureForecast(); }, lvl === "bridge" ? 0 : 1500);
    }
    function setAge(v) {
      ui.age = v; if (!picked || isBridge()) return;
      const s = $(".bm-age"); if ([...s.options].some((o) => o.value === v)) s.value = v; else { ui.age = "all"; s.value = "all"; }
      drawSummary(); drawOthers(); drawDots();
    }

    // controls
    $(".bm-leg-rows").addEventListener("click", (ev) => {
      const b = ev.target.closest(".bm-row-btn"); if (!b) return;
      const k = +b.dataset.k, n = $(".bm-leg-rows").querySelectorAll(".bm-row-btn").length;
      if (ui.hide.has(k)) ui.hide.delete(k);
      else if (ui.hide.size < n - 1) ui.hide.add(k); // at least one group stays on
      drawDots();
    });
    el.querySelectorAll(".bm-seg button").forEach((b) => b.addEventListener("click", () => {
      if (ui.colour !== b.dataset.colour) ui.hide.clear();
      ui.colour = b.dataset.colour;
      ui.colourBy[isBridge() ? "bridge" : "element"] = ui.colour;
      el.querySelectorAll(".bm-seg button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      drawDots();
    }));
    $(".bm-others").addEventListener("change", (ev) => { ui.others = ev.target.checked; drawOthers(); drawDots(); });
    $(".bm-age").addEventListener("change", (ev) => { setAge(ev.target.value); if (opts.onAge) opts.onAge(ui.age); });
    $(".bm-find").addEventListener("submit", (ev) => { ev.preventDefault(); find($(".bm-find-in").value); });
    $(".bm-find-out").addEventListener("click", (ev) => {
      const b = ev.target.closest("button[data-row]"); if (!b || !picked) return;
      const p = picked.pts.find((x) => x.row === +b.dataset.row); if (p) { $(".bm-find-in").value = B.id[p.row]; showPoint(p); }
    });
    $(".bm-toggle").addEventListener("click", () => {
      const hide = !el.classList.contains("bm-collapsed");
      el.classList.toggle("bm-collapsed", hide);
      $(".bm-toggle").textContent = hide ? "Show map" : "Hide map";
      $(".bm-toggle").setAttribute("aria-expanded", String(!hide));
      try { localStorage.setItem("bridgeMapHidden", hide ? "1" : "0"); } catch (e) { /* storage unavailable */ }
      if (!hide) { if (cur.key !== keyOf(cur)) update({ ...cur }); else if (map) { map.invalidateSize(); } }
    });
    try {
      if (localStorage.getItem("bridgeMapHidden") === "1") {
        el.classList.add("bm-collapsed"); $(".bm-toggle").textContent = "Show map"; $(".bm-toggle").setAttribute("aria-expanded", "false");
      }
    } catch (e) { /* storage unavailable */ }

    return { update, setAge, get picked() { return picked; }, get map() { return map; } };
  }

  const api = { create, decodeLoc, pick, pickBridges, CARTO_KEY };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.BridgeMap = api;
})(typeof window !== "undefined" ? window : globalThis);
