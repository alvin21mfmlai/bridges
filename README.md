# Bridge Deterioration Modeling

A web prototype (Bentley Systems) to explore how bridge elements deteriorate with age, and how
healthy whole bridges are, from National Bridge Inventory (NBI) element data, 2016–2025.

- **Front end:** plain HTML, CSS & JavaScript (no framework), Leaflet for the map
- **Data:** pre-built by Python scripts into small gzip JSON files (no database, no server code)
- **Hosting:** Vercel, as static files (no build step), behind a team password

## How the site works

Four steps, top to bottom:

1. **State.** Pick a state on the US map (coloured by number of bridges), or switch to "Every
   bridge" (one dot per bridge).
2. **Period.** Any span of at least 5 data years (default: latest 5 years).
3. **Analysis level.** Element deterioration analytics or Bridge analytics.
4. **Analysis.** The bridge locations map, then the views of that level.

| Level | View | What it shows |
| --- | --- | --- |
| Element deterioration analytics | Data Insights | Condition by bridge age (four 3D charts, CS1–CS4) & bridges by condition-state range |
| | Deterioration Analytics | CS1 Deterioration Modeling (CS1 → CS2) & CS Transition Modeling (CS2 → CS3 → CS4) |
| | Advanced Analytics | Placeholder (coming soon) |
| Bridge analytics | Bridge Health | Health score (BHI) by data year, health score forecast, average health by age & health by age (3D) |

Every feature has key findings, a table or CSV download, and the selection is kept in the URL,
so a link opens the same view.

## Repository structure

```
bridges/
├── public/                     the website, served as is
│   ├── index.html              page layout, styles & app logic
│   ├── profile3d.js            3D bar charts
│   ├── csdist.js               condition-state range charts
│   ├── weibull.js              CS1 Deterioration Modeling
│   ├── markov.js               CS Transition Modeling
│   ├── forecast.js             health score forecast
│   ├── bridgedots.js           "Every bridge" view (step 1)
│   ├── bridgemap.js            bridge locations map (step 4)
│   ├── mapconfig.js            map settings (CARTO key, credits, state border)
│   ├── usmap.js                US state shapes (step 1 map)
│   ├── geo/states.json.gz      state outlines (bridge map)
│   ├── assets/                 Bentley Systems logo
│   ├── vendor/leaflet/         Leaflet 1.9.4
│   └── data/                   pre-built data (gzip JSON, about 64 MB, 7,786 files)
├── scripts/                    data pipeline (Python)
│   ├── prepare_nbi.py          builds public/data/ from the NBI export
│   ├── nbi_inventory.py        reads the NBI inventory (positions, year built, deck area)
│   ├── health.py               bridge health scores per data year
│   └── geo/states-10m.geojson  state outlines, for checking bridge positions
├── middleware.js               team password gate (Vercel)
├── package.json                marks middleware.js as an ES module (nothing to install)
├── vercel.json                 hosting settings
└── .gitignore
```

## Front-end code (`public/`)

`index.html` loads the scripts below in this order. Each one is a plain script with no outside
libraries (except Leaflet for the map) and exposes one global object.

| File | Global | What it does |
| --- | --- | --- |
| `usmap.js` | `US_MAP` | US state shapes for the step 1 map (us-atlas, Albers USA projection) |
| `profile3d.js` | `Profile3D` | Draws the 3D bar charts (SVG, drag to rotate) for Data Insights & Health by age (3D) |
| `csdist.js` | `CSD` | Draws the "Bridges by condition-state range" histograms |
| `weibull.js` | `WB` | Fits & draws CS1 Deterioration Modeling: the share of an element still in CS1 by age |
| `markov.js` | `MK` | Fits & draws CS Transition Modeling: yearly chances of moving CS2 → CS3 → CS4 |
| `forecast.js` | `FC` | Forecasts every bridge's health score with no repairs, using both methods |
| `bridgedots.js` | `BridgeDots` | Projects & paints the "Every bridge" dots (with insets for Puerto Rico & Guam) |
| `vendor/leaflet/leaflet.js` | `L` | Map library (BSD-2-Clause licence in the folder) |
| `mapconfig.js` | `MAP_CONFIG` | Your map settings (see [Settings](#settings)) |
| `bridgemap.js` | `BridgeMap` | Bridge locations map: dots, colours, legend, hover box with each bridge's health score chart & forecast |

`weibull.js`, `markov.js` and `forecast.js` also run in Node (`module.exports`), for testing.

### Inside `index.html`

One file holds the page, its styles and the app script. The main functions, by job:

| Job | Functions |
| --- | --- |
| Load data | `loadJSON()`, `getJSON()` (fetch & unpack the `.json.gz` files) |
| Steps 1–3 | `renderMap()`, `selectState()`, `renderYears()`, `selectWindow()`, `selectLevel()`, `renderTypes()`, `selectElement()`, `resetFilters()` |
| Links | `writeHash()`, `route()` (selection ↔ URL) |
| Data Insights | `periodData()`, `buildProfile()`, `renderProfile()`, `drawProfiles()`, `buildDist()`, `drawDist()` |
| Deterioration Analytics | `renderBasicAnalytics()`, `buildWeibull()`, `drawWeibull()`, `buildMarkov()`, `drawMarkov()` |
| Bridge Health | `loadHealth()`, `healthFor()`, `healthScores()`, `renderBridgeTab()`, `drawHealth()` |
| Forecast | `forecastFor()`, `renderForecast()`, `drawForecast()`, `drawBackcheck()` |
| Health by age | `healthByAge()`, `drawAgeAvg()`, `drawAge3D()` |
| Unit costs | `setCosts()`, `showCosts()`, `costForm()` |
| Shared | `setFindings()`, `kfNumbers()`, `csvDownload()`, `sig3()` (3 significant figures) |
| Advanced Analytics | `renderAdvancedAnalytics(ctx)` (placeholder), with `ctx` from `analysisContext()` |

### Links

| URL | Opens |
| --- | --- |
| `/#/TX/2016-2025` | Texas, 2016–2025 (no analysis level yet) |
| `/#/TX/2016-2025/element` | Element deterioration analytics (no element type yet) |
| `/#/TX/2016-2025/107` | Element type 107 (add `/analytics` or `/advanced` for the other tabs) |
| `/#/TX/2016-2025/bridge` | Bridge analytics |

## Data files (`public/data/`)

Every file is gzip-compressed JSON (`<name>.json.gz`), so the whole data set fits the Vercel
Hobby limit of 100 MB. The browser unpacks each file with `DecompressionStream`.
`<ST>` is a state code (e.g. `TX`) and `<EN>` an element number (e.g. `107`).

| File | Contents | Loaded when |
| --- | --- | --- |
| `index.json.gz` | Jurisdictions, data years & bridge counts | The page opens |
| `all-bridges.json.gz` | Every bridge with a position (about 290 KB) | "Every bridge" is switched on |
| `<ST>/index.json.gz` | The state's periods, bridges per year & element types | A state is picked |
| `<ST>/<EN>.json.gz` | One element type: profile cells & CS quantities by age band | An element type is picked |
| `<ST>/bridges.json.gz` | Every bridge's position & the years it is in the NBI and the element data | The map opens |
| `<ST>/loc/<EN>.json.gz` | The bridges with that element & their record in every data year | The map opens (element level), the forecast |
| `<ST>/health.json.gz` | Every bridge's health score inputs for each data year | Bridge analytics or a map hover box |
| `<ST>/fit.json.gz` | The inputs of both methods for every element type | The forecast |

**Periods are built in the browser.** Storing every period would take about 160 MB. Instead,
each element file groups bridges by end year `e` and the year `g` of their latest record up to
`e` (`ends[e][g]`). Period `[s, e]` is then the sum of `ends[e][s]` … `ends[e][e]`
(`periodData()`), which gives exactly the same result as computing the period directly.

The column layout of each file is described at the top of the script that writes it
(`prepare_nbi.py`, `nbi_inventory.py`, `health.py`).

## Data pipeline (`scripts/`)

| Script | What it does |
| --- | --- |
| `prepare_nbi.py` | Reads the NBI element export & writes all of `public/data/` (calls the two scripts below) |
| `nbi_inventory.py` | Reads the FHWA inventory files: positions (items 16 & 17), year built (27), deck area (49 × 52) |
| `health.py` | Works out each bridge's health score inputs for every data year |

**Rules:**

- Data years from 2016 (`MIN_YEAR`), since 2015 is too sparse.
- Each bridge counts once per period, at its latest data year inside the period.
- Bridges are matched on state + structure number, with spaces & leading zeros removed (the
  same bridge is sometimes written both ways).
- Missing ages & deck areas are filled from the NBI inventory. Values in the export are never
  changed.
- Left out (and counted): no element quantity, a failed quantity check, no deck area, no year
  built, or an age outside 1–100 years.

**Run:**

```
pip install duckdb shapely
python scripts/prepare_nbi.py path/to/summary_states_nbi_data.zip path/to/nbi_inventory
```

- First argument: the element export (zip or folder). Only `<STATE>/bridge_element_yearly.csv`
  is read.
- Second argument (optional): the NBI inventory folder, one sub-folder per year (`2015/` …
  `2025/`) with the FHWA state files (e.g. `2025/TX25.txt`). Without it, there are no positions,
  no map and no health scores.
- Takes about 4–5 minutes and replaces all of `public/data/`. If it stops with "Out of Memory",
  raise the limit first (PowerShell: `$env:NBI_MEMORY_LIMIT = "6GB"`).
- Commit with `git add -A public/data`, so removed files are removed in git too.

On Windows, use `py` in place of `python`.

## Key calculations

**Condition profiles.** Bridge age in 5-year bands (1–5 … 96–100 years) × share of the element
in each condition state, in 5% bands. Each cell holds the bridges' total deck area (sq ft) &
their number.

**Bridge Health Index (BHI).** A score from 0% to 100% for each bridge & data year:

- Element score = 100 × (CS1 + 0.67 CS2 + 0.33 CS3) ÷ total quantity
- BHI = Σ(quantity × unit cost × element score) ÷ Σ(quantity × unit cost), over the bridge's
  element types

| Unit | Default unit cost |
| --- | --- |
| sq ft | $40 |
| ft | $1,200 |
| each | $16,000 |

The NBI has no unit costs, so these are placeholders (`UNIT_COST_BY_UNIT` in `health.py`,
`COST_DEFAULT` in `index.html`), set so a typical element weighs about the same whatever its
unit. Visitors can change them in the "BHI unit costs" bar above the bridge level map. Every
score is then worked out again in the browser (`healthScores()`), exactly as `health.py` does,
and kept in their browser (`localStorage` key `bhiUnitCosts`). Map bands: 95% or more, 85% to
below 95%, 70% to below 85%, below 70%.

**CS1 Deterioration Modeling (`weibull.js`).** For each 5-year age band, the share of the element
quantity still in CS1. A survival curve S(t) = exp(−(t/η)^β) is fitted to these shares (maximum
likelihood, each band weighted by its number of bridges). Gives the median time in CS1 and the
share still in CS1 at any age. A warning shows with fewer than 3 age bands or 20 bridges, or when
none of the element has left CS1.

**CS Transition Modeling (`markov.js`).** A yearly chain on the shares in CS1–CS4, starting all in
CS1 when new. CS1 → CS2 comes from the CS1 curve. CS2 → CS3 and CS3 → CS4 have one yearly chance
per 20-year age group (1–20 … 81–100), fitted so the predicted mix matches the actual mix in each
5-year age band (chances kept between 0.001% and 50% a year).

**Health score forecast (`forecast.js`).** Where each bridge's score is heading with no repairs:

1. Fit both methods for every element type of the state & period (from `fit.json`).
2. Start every element of every bridge from its condition in the period's last data year (from
   the `loc/` files).
3. Age each element one year at a time. Nothing moves back to a better state, so a forecast never
   goes up.
4. Keep each year to 10 years ahead, plus 20, 30, 40 & 50 years for the map's hover box.

The "Check against past years" chart runs the same forecast from the period's first year, on the
fixed set of bridges with scores in both the first and last year. `forecastFor()` builds the
forecast once per state & period and shares it between the Bridge Health tab and the map.

## Settings

| Where | Setting | What it does |
| --- | --- | --- |
| `public/mapconfig.js` | `cartoKey` | CARTO basemap key (light grey map). Empty: OpenStreetMap tiles |
| | `credits` | Map credits: `"compact"` (small (i) button), `"full"` or `"none"` |
| | `stateOutline` | Draw the selected state's border (`false` by default) |
| `public/index.html` | `SHOW_MORE_THAN` | Show the "More than x%" chart in Data Insights (`false`) |
| | `SHOW_METHOD_NOTES` | Show the method notes under the Deterioration Analytics charts (`false`) |
| | `COST_DEFAULT` | Default unit costs (keep in step with `health.py`) |
| `middleware.js` | `DAYS` | How long a browser stays signed in (7 days) |

`mapconfig.js` holds your own key and choices. Update packages leave it out.

## Run locally

The page loads its data with `fetch()`, so serve the folder rather than opening the file:

```
python -m http.server 8000 --directory public
```

Then open http://localhost:8000. With Node.js instead: `npx serve public` (on Windows
PowerShell, `npx.cmd serve public`). Local runs skip the password gate.

**On Windows (PowerShell):**

1. Go to your copy of the repo & bring it up to date: `cd "C:\path\to\bridges"`, then `git pull`.
2. Unzip an update package over the repo. Unzipping never deletes files, so remove any file a
   release drops with `git rm`.
3. Start the server: `py -m http.server 8000 --directory public`.
4. Check the site (both analysis levels, the map, the tabs). Press F12 for errors in the Console
   tab, and Ctrl+F5 if an old version shows.
5. Commit & push. Vercel redeploys on its own:
   ```powershell
   git add -A
   git commit -m "Describe the change"
   git push
   ```

## Deploy on Vercel

Import the repo with Root Directory left as the repo root. Every push to `main` redeploys.
`vercel.json` sets:

- no framework, no install & no build step, with `public/` served as is (clean URLs)
- security headers (`nosniff`, `SAMEORIGIN`, strict referrer)
- data files cached for 1 hour in the visitor's browser only (`private`), and `.gz` files served
  as `application/gzip`

**Team password (`middleware.js`).** Vercel runs this file before every request (page, scripts &
data). A visitor who isn't signed in sees a sign-in page with one password field. The right
password keeps that browser signed in for 7 days, and `/logout` signs it out.

1. In Vercel, open **Settings > Environment Variables** & add `SITE_PASSWORD` (the team password)
   for Production & Preview.
2. Push, or redeploy (**Deployments > ⋯ > Redeploy**) if the variable came after the last
   deployment.
3. Check the site in a private (incognito) window.

To change the password, edit `SITE_PASSWORD` & redeploy. Everyone is signed out. If
`SITE_PASSWORD` is missing, the site stays locked. The password is never in the repo.

## Data sources & notes

- **NBI element data & NBI inventory:** Federal Highway Administration (FHWA).
- **Coverage:** 49 jurisdictions (46 states, DC, Puerto Rico & Guam). No data for Georgia, Iowa,
  Maryland or Pennsylvania.
- **Bridges:** 295,532, of which 294,373 (99.6%) have a usable position.
- **Element numbers** not in the element list (88–90, 321, 600–610) show under "Unclassified".
- **Map shapes:** US Census Bureau boundaries via us-atlas (ISC licence, notice in `usmap.js`).
- **Basemap:** CARTO Positron or OpenStreetMap, credited on the map.
- **Map library:** Leaflet 1.9.4 (BSD-2-Clause, `public/vendor/leaflet/LICENSE`).
