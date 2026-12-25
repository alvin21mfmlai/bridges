# Bridge Deterioration Modeling

A web prototype that explores how bridge elements deteriorate with age, and how
healthy whole bridges are, from National Bridge Inventory (NBI) element data, 2016–2025.

- **Front end:** plain HTML, CSS & JavaScript (no framework), Leaflet for the map
- **Data:** pre-built by Python scripts into small gzip JSON files (no database, no server code)
- **Hosting:** Vercel, as static files (no build step), together with a team password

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
| | Impact Analytics | Time in CS1 by group (low, medium & high traffic or weather) |
| Bridge analytics | Bridge Health | Health score (BHI) by data year, health score forecast, average health by age & health by age (3D) |
| | Impact Analytics | Health by age, by group (low, medium & high traffic or weather) & the gap at each age |

Every feature has key findings, a table or CSV download, and the selection is kept in the URL,
hence a link opens the same view.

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
│   ├── impact.js               Impact Analytics (traffic & weather bands)
│   ├── bridgedots.js           "Every bridge" view (step 1)
│   ├── bridgemap.js            bridge locations map (step 4)
│   ├── mapconfig.js            map settings (CARTO key, credits, state border)
│   ├── usmap.js                US state shapes (step 1 map)
│   ├── geo/states.json.gz      state outlines (bridge map)
│   ├── assets/                 Bentley Systems logo
│   ├── vendor/leaflet/         Leaflet 1.9.4
│   └── data/                   pre-built data (gzip JSON, about 87 MB, 8,571 files)
├── scripts/                    data pipeline (Python)
│   ├── fhwa_download.py        downloads the FHWA source files (element data & inventory)
│   ├── build_element_export.py builds the NBI element export (per-state CSVs) from those files
│   ├── prepare_nbi.py          builds public/data/ from the NBI export
│   ├── nbi_inventory.py        reads the NBI inventory (positions, year built, deck area, traffic)
│   ├── health.py               bridge health scores per data year
│   ├── traffic.py              traffic per bridge & inventory year (ADT, truck share, future ADT)
│   ├── noaa_download.py        downloads the NOAA daily weather grids (nClimGrid-Daily)
│   ├── weather.py              weather per grid cell & year (freeze-thaw, cold days, precipitation, wet days)
│   └── geo/states-10m.geojson  state outlines, for checking bridge positions
├── fhwa/                       FHWA source files (local only, in .gitignore)
├── nbi_export/                 rebuilt element export (local only, in .gitignore)
├── noaa/                       weather counts per grid cell (local only, in .gitignore)
├── middleware.js               team password gate (Vercel)
├── package.json                marks middleware.js as an ES module (nothing to install)
├── vercel.json                 hosting settings
└── .gitignore
```

## Front-end code (`public/`)

`index.html` loads the below scripts in this order. Each one is a plain script with no outside
libraries (except Leaflet for the map) and exposes one global object.

| File | Global | What it does |
| --- | --- | --- |
| `usmap.js` | `US_MAP` | US state shapes for the step 1 map (us-atlas, Albers USA projection) |
| `profile3d.js` | `Profile3D` | Draws the 3D bar charts (SVG, drag to rotate) for Data Insights & Health by age (3D) |
| `csdist.js` | `CSD` | Draws the "Bridges by condition-state range" histograms |
| `weibull.js` | `WB` | Fits & draws CS1 Deterioration Modeling: the share of an element still in CS1 by age |
| `markov.js` | `MK` | Fits & draws CS Transition Modeling: yearly chances of moving CS2 → CS3 → CS4 |
| `forecast.js` | `FC` | Forecasts every bridge's health score with no repairs, using both methods |
| `impact.js` | `IMP` | Splits bridges into low, medium & high bands of traffic or weather & draws the Impact Analytics charts |
| `bridgedots.js` | `BridgeDots` | Projects & paints the "Every bridge" dots (with insets for Puerto Rico & Guam) |
| `vendor/leaflet/leaflet.js` | `L` | Map library (BSD-2-Clause licence in the folder) |
| `mapconfig.js` | `MAP_CONFIG` | Your map settings (see [Settings](#settings)) |
| `bridgemap.js` | `BridgeMap` | Bridge locations map: dots, colours, legend, hover box with each bridge's health score chart & forecast |

### Inside `index.html`

One file holds the following: (a) the page, (b) its styles and (c) the app script. The main functions, grouped by the respective job are defined as follows:

| Job | Functions |
| --- | --- |
| Load data | `loadJSON()`, `getJSON()` (fetch & unpack the `.json.gz` files) |
| Steps 1–3 | `renderMap()`, `selectState()`, `renderYears()`, `selectWindow()`, `selectLevel()`, `renderTypes()`, `selectElement()`, `resetFilters()` |
| Links | `writeHash()`, `route()` (selection ↔ URL) |
| Data Insights | `periodData()`, `buildProfile()`, `renderProfile()`, `drawProfiles()`, `buildDist()`, `drawDist()` |
| Deterioration Analytics | `renderBasicAnalytics()`, `buildWeibull()`, `drawWeibull()`, `buildMarkov()`, `drawMarkov()` |
| Bridge Health | `loadHealth()`, `healthFor()`, `healthScores()`, `fairStart()`, `sameBridges()`, `renderBridgeTab()`, `drawHealth()` |
| Forecast | `forecastFor()`, `renderForecast()`, `drawForecast()`, `drawBackcheck()` |
| Health by age | `healthByAge()`, `drawAgeAvg()`, `drawAge3D()` |
| Impact Analytics | `impactFor()`, `renderImpactEl()`, `drawImpactEl()`, `renderImpactBr()`, `drawImpactBr()` |
| Unit costs | `setCosts()`, `showCosts()`, `costForm()` |
| Shared | `setFindings()`, `kfNumbers()`, `csvDownload()`, `sig3()` (3 significant figures) |

### Links

| URL | Opens |
| --- | --- |
| `/#/TX/2016-2025` | Texas, 2016–2025 (no analysis level yet) |
| `/#/TX/2016-2025/element` | Element deterioration analytics (no element type yet) |
| `/#/TX/2016-2025/107` | Element type 107 (add `/analytics` or `/impact` for the other tabs) |
| `/#/TX/2016-2025/bridge` | Bridge analytics (add `/impact` for Impact Analytics) |

## Data files (`public/data/`)

Every file is gzip-compressed JSON (`<name>.json.gz`). The browser unpacks each file with `DecompressionStream`.
`<ST>` is a state code (e.g. `TX`) and `<EN>` an element number (e.g. `107`).

| File | Contents | Loaded when |
| --- | --- | --- |
| `index.json.gz` | Jurisdictions, data years & bridge counts | The page opens |
| `all-bridges.json.gz` | Every bridge with a position (about 335 KB) | "Every bridge" is switched on |
| `<ST>/index.json.gz` | The state's periods, bridges per year & element types | A state is picked |
| `<ST>/<EN>.json.gz` | One element type: profile cells & CS quantities by age band | An element type is picked |
| `<ST>/bridges.json.gz` | Every bridge's position & the years it is in the NBI and the element data | The map opens |
| `<ST>/loc/<EN>.json.gz` | The bridges with that element & their record in every data year | The map opens (element level), the forecast |
| `<ST>/health.json.gz` | Every bridge's health score inputs for each data year | Bridge analytics or a map hover box |
| `<ST>/fit.json.gz` | The inputs of both methods for every element type | The forecast |
| `<ST>/traffic.json.gz` | Every bridge's ADT, truck share & future ADT for each inventory year | Impact Analytics |
| `<ST>/weather.json.gz` | Freeze-thaw cycles, cold days, precipitation & wet days at every bridge, yearly & long-term average | Impact Analytics (weather options are off for a state without it) |

The column layout of each file is described at the top of the script that writes it
(`prepare_nbi.py`, `nbi_inventory.py`, `health.py`, `traffic.py`, `weather.py`).

## Data pipeline (`scripts/`)

| Script | What it does |
| --- | --- |
| `fhwa_download.py` | Downloads the FHWA element data (XML) & inventory files (comma-delimited), per state & year |
| `build_element_export.py` | Turns those files into the NBI element export (`<ST>/bridge_element_yearly.csv`) |
| `prepare_nbi.py` | Reads the NBI element export & writes all of `public/data/` (calls `nbi_inventory.py`, `health.py`, `traffic.py` & `weather.py`) |
| `nbi_inventory.py` | Reads the FHWA inventory files: positions (items 16 & 17), year built (27), deck area (49 × 52), traffic (29, 30, 109, 114 & 115) |
| `health.py` | Works out each bridge's health score inputs for every data year |
| `traffic.py` | Writes each bridge's traffic for every inventory year (ADTT = ADT × truck share ÷ 100 is worked out in the browser) |
| `noaa_download.py` | Downloads the NOAA daily weather grids, one file per month, & reduces each to counts per grid cell |
| `weather.py` | Reduces the monthly weather files & writes each bridge's weather (from its grid cell) |

**Rules:**

- Data years from 2016 (`MIN_YEAR`), since 2015 is too sparse.
- Each bridge counts once per period, at its latest data year inside the period.
- Bridges are matched on state + structure number, with spaces & leading zeros removed.
- Missing ages & deck areas are filled from the NBI inventory. Values in the export are never changed.
- Left out (and counted): no element quantity, a failed quantity check, no deck area, no year built, or an age outside 1–100 years.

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
- Third argument (optional): the weather cells folder from `noaa_download.py` (e.g. `noaa/cells`).
  Without it, there are no `weather.json` files.
- Takes about 4–5 minutes and replaces all of `public/data/`. If it stops with "Out of Memory",
  raise the limit first (PowerShell: `$env:NBI_MEMORY_LIMIT = "6GB"`).
- The new data is built in `.tmp/data_new` & moved to `public/data/` only when complete, hence a
  stopped run leaves the website's data as it was.
- If a file is in use (e.g. by Dropbox), the script waits & tries again for about 30 seconds. If it's
  still in use, the message shows where the new data is, ready to be moved by hand.

### From the FHWA website (`fhwa_download.py` & `build_element_export.py`)

**Why.** The element export (`summary_states_nbi_data.zip`) was a ready-made file, and the steps
that built it were not kept. These two scripts rebuild it from FHWA's public NBI files, hence the
whole of `public/data/` can be traced back to the source & refreshed every year (FHWA publishes each
year's data by 15 June).

**How.** Three steps, run from the repo root:

```
python scripts/fhwa_download.py --out fhwa
python scripts/build_element_export.py fhwa/element fhwa/inventory nbi_export
python scripts/prepare_nbi.py nbi_export fhwa/inventory
```

1. **`fhwa_download.py`: get the source files.**
   - Element data 2016–2025: one zip per state & year with one XML file inside
     ([element.cfm](https://www.fhwa.dot.gov/bridge/nbi/element.cfm)). Each record holds the state,
     structure number, element number (EN), parent element (EPN, for 510, 515 & 521), total quantity
     & CS1–CS4.
   - Inventory 2015–2025: one comma-delimited file per state & year
     ([ascii.cfm](https://www.fhwa.dot.gov/bridge/nbi/ascii.cfm)), the same files `nbi_inventory.py` reads.
   - Writes `<out>/element/<year>/<year><ST>_ElementData.zip` & `<out>/inventory/<year>/<ST><yy>.txt`.
   - Files already there are skipped, hence a stopped run can be restarted. Files FHWA doesn't have
     (e.g. a state with no data that year) are listed at the end.
   - Options: `--states MN,TX`, `--element-years 2016-2026`, `--inventory-years 2015-2026`, `--out`.
2. **`build_element_export.py`: rebuild the element export.** One row per element record, in the
   same layout as the original export (`<ST>/bridge_element_yearly.csv`):

   | Column | From |
   | --- | --- |
   | `STATE_CODE`, `STRUCNUM`, `EN`, `EPN`, `TOTALQTY`, `CS1`–`CS4` | The element XML (state code from its FIPS number) |
   | `ELEMENT_NAME`, `QUANTITY_UNIT` | AASHTO element list held in the script (unknown elements: "Unknown element (EN x)", no unit) |
   | `DATA_YEAR` | Year of the file |
   | `QUANTITY_CHECK` | `ok` when CS1 + CS2 + CS3 + CS4 equals the total, `mismatch` otherwise |
   | `BRIDGE_AGE_YEARS` | Data year − year built (inventory item 27, same year) |
   | `DECK_AREA_SQFT` | Structure length × deck width (items 49 × 52, in sq ft, same year), as in `nbi_inventory.py` |

   - Bridges are matched to the inventory on structure number without spaces & leading zeros. Age &
     deck area are left empty when the bridge isn't in that year's inventory, hence `prepare_nbi.py`
     fills them from the bridge's other years.
   - A protective coating under two parent elements stays two rows (`prepare_nbi.py` keeps one).
     Defect records (EN 1000 & up), if any, are skipped.
3. **`prepare_nbi.py`: pre-build the site's data**, as above.

**Notes:**

- Steps 1 & 2 need only Python (no packages). Downloads are roughly 3 GB. `fhwa/` & `nbi_export/`
  sit in the repo folder but are in `.gitignore`, hence they're never pushed.
- Try steps 1 & 2 on one state first (`--states DE`). Run step 3 only with all states, since it
  replaces all of `public/data/`.
- Check: the output is byte-identical for the same input, hence `git status public/data` shows what
  changed vs the current data. Small differences are normal, as FHWA corrects its files during the year.
- New data year (e.g. 2026): download with `--element-years 2016-2026 --inventory-years 2015-2026`,
  then run steps 2 & 3.
- If FHWA changes its links: download the year's state files by hand from the pages above & unzip
  them into the same folders, with the same file names.

### From the NOAA website (`noaa_download.py` & `weather.py`)

**Why.** Weather per bridge, to see how freeze-thaw cycles, cold days & rainfall affect deterioration
& BHI. Source: NOAA nClimGrid-Daily, daily minimum & maximum temperature (°C) & precipitation (mm) on
a 1/24° grid (about 4–5 km, 596 × 1,385 cells, lower 48 states, land only, from 1951). The monthly
nClimGrid has no daily values, hence it can't count freeze-thaw cycles, cold days or wet days.

**How.** Two steps, run from the repo root (after the FHWA steps above):

```
pip install numpy netCDF4
python scripts/noaa_download.py --out noaa --years 2016-2025
python scripts/prepare_nbi.py nbi_export fhwa/inventory noaa/cells
```

1. **`noaa_download.py`: get & reduce the weather files.**
   - One netCDF file per month from [NCEI](https://www.ncei.noaa.gov/data/nclimgrid-daily/access/grids/)
     (`ncdd-<YYYYMM>-grd-scaled.nc`, about 100 MB each, 120 files for 2016–2025).
   - Each file is reduced right away to monthly counts per grid cell (`<out>/cells/<YYYYMM>.npz`,
     a few MB) & then deleted (`--keep` to keep it).
   - Only final ("scaled") months are used. The latest months stay preliminary for about 3 months,
     hence they're listed at the end & picked up by a later run (`--prelim` to use them now).
   - Months already reduced are skipped, hence a stopped run can be restarted.
2. **`prepare_nbi.py`: pre-build the site's data**, with the cells folder as third argument.
   `weather.py` writes `<ST>/weather.json.gz`:

   | Measure | Per grid cell & year |
   | --- | --- |
   | Freeze-thaw cycles | Days with a minimum below 0 °C & a maximum above 0 °C |
   | Cold days | Days with a maximum below 0 °C |
   | Precipitation | Yearly total (mm) |
   | Wet days | Days with X mm or more, for X = 1, 5, 10 & 25 (`WET_MM`) |

   - Yearly values from 2016 (`MIN_YEAR`), plus the long-term average of every complete year in
     the cells folder (e.g. 2016–2025).
   - Each bridge takes the grid cell its position falls in (position as in `bridges.json`). A cell
     with no data (coast, lake) is replaced by the nearest cell with data within 3 cells (about
     15 km).
   - Stored once per grid cell, hence bridges in the same cell share one set of values (about
     330,000 bridges in about 103,000 cells).

**Notes:**

- Downloads are roughly 12 GB in total, but only one month is on disk at a time. The cells folder
  is about 0.25 GB. `noaa/` sits in the repo folder but is in `.gitignore`, hence it's never pushed.
- No weather for Alaska, Hawaii, Puerto Rico & Guam (`cell` = -1), as the grid covers the lower 48
  states only.
- Expected size of the new files for all states: about 6 MB for `traffic.json.gz` & 8 MB for
  `weather.json.gz`. Wet days at one X only (`WET_MM = [1]`) saves about 2 MB.
- If NOAA changes its links: download the monthly `ncdd-*.nc` files by hand (also on
  [AWS](https://noaa-nclimgrid-daily-pds.s3.amazonaws.com/index.html)) into `noaa/daily/<year>/`
  & run `python scripts/weather.py noaa/daily noaa/cells`.

## Key calculations

**Condition profiles.** Bridge age in 5-year bands (1–5 … 96–100 years) × share of the element
in each condition state, in 5% bands. Each cell holds the bridges' total deck area (sq ft) &
their number.

**Bridge Health Index (BHI).** A score from 0% to 100% for each bridge & data year, as follows:

- Element score = 100 × (CS1 + 0.67 CS2 + 0.33 CS3) ÷ total quantity
- BHI = Σ(quantity × unit cost × element score) ÷ Σ(quantity × unit cost), over the bridge's
  element types

| Unit | Default unit cost |
| --- | --- |
| sq ft | $40 |
| ft | $1,200 |
| each | $16,000 |

The NBI has no accurate unit costs at this stage, hence these are placeholders (`UNIT_COST_BY_UNIT` in `health.py`,
`COST_DEFAULT` in `index.html`). 

Users can change them in the "BHI unit costs" bar above the bridge level map. Every
score is then worked out again in the browser (`healthScores()`), exactly as `health.py` does,
and kept in their browser (`localStorage` key `bhiUnitCosts`). Map bands: 95% or more, 85% to
below 95%, 70% to below 85%, below 70%.

**CS1 Deterioration Modeling (`weibull.js`).** For each 5-year age band, the share of the element
quantity still in CS1. A survival curve S(t) = exp(−(t/η)^β) is fitted to these shares (maximum
likelihood analysis, where each band is weighted by its number of bridges). The analysis gives the median time in CS1 and the
share still in CS1 at any age. A warning will appear with fewer than 3 age bands or 20 bridges, or when
none of the element has left CS1.

**CS Transition Modeling (`markov.js`).** A yearly chain on the shares in CS1–CS4, starting all in
CS1 when new. CS1 → CS2 comes from the CS1 curve. CS2 → CS3 and CS3 → CS4 have one yearly chance
per 20-year age group (1–20 … 81–100). They are fitted such that the predicted mix matches the actual mix in each
5-year age band (chances are kept between 0.001% and 50% a year).

**Health score forecast (`forecast.js`).** Assumption is that there are no repairs for modeling the bridge's score as follows:

1. Fit both methods for every element type of the state & period (from `fit.json`).
2. Start every element of every bridge from its condition in the period's last data year (from
   the `loc/` files).
3. Age each element one year at a time. Nothing moves back to a better state, hence a forecast never
   goes up.
4. Keep each year to 10 years ahead, plus 20, 30, 40 & 50 years for the map's hover box.

The "Check against past years" chart runs the same forecast from an earlier year, on the fixed set of
bridges with scores in both that year and the period's last year. It starts from the first year holding
at least 60% of the last year's bridges (`fairStart()`), hence a year with few bridges doesn't
mislead (e.g. Minnesota 2016 holds 8%). The "Health score by data year" findings start from the same
year, and also compare the same bridges like for like, since the bridges counted change every year. `forecastFor()` builds the
forecast once per state & period and shares it between the Bridge Health tab and the map.

**Impact Analytics (`impact.js`).** Do traffic or weather change deterioration? Bridges are compared
like with like (same state, period, element type & age), in three groups of one factor:

| Factor | Value per bridge |
| --- | --- |
| Traffic (ADT) | Item 29, in the year compared (else the latest year before it) |
| Truck traffic (ADTT) | ADT × latest truck share recorded (item 109) ÷ 100, only bridges with a truck share above 0% |
| Freeze-thaw cycles, cold days, precipitation, wet days (1 mm or more) | Long-term average at the bridge (`weather.json`) |

- Traffic values cleaned in the browser (the data files keep the original values):
  - A truck share of 0% counts as not recorded, hence the bridge's latest share above 0% is used.
    Bridges with none are left out of the truck groups.
  - An ADT above 400,000 & over 3 times the bridge's lowest ADT is treated as a typing error (e.g.
    50,103 one year, then 501,030). The bridge's latest valid ADT is used.
- Groups: low, medium & high = the bottom, middle & top third of the bridges compared, by the factor's
  value (cut at real values, hence equal values stay in one group).
- Year compared: the period's last data year at bridge level, the record's own year at element type
  level (each bridge's latest record in the period, as the other charts).
- Each view opens with a one-sentence answer, then one tile per group & the key findings.
- Bridge level (10-year age groups, as 5-year bands hold too few bridges per group):
  - Tiles: each group's age-matched average BHI, over the age groups where all three groups have 20 or
    more bridges, each age group weighted by its bridges in all groups (hence every group has the same
    age mix). The answer compares the high & low groups (within 1 point: about equally healthy).
  - Chart 1: average BHI per group & age group, labelled at the line ends ("Show the spread" adds the
    interquartile range as shading).
  - Chart 2: the gap at each age, high group minus low group (green: healthier, red: poorer, grey:
    within 1 point, dash: fewer than 20 bridges in either group).
- Element type level: one CS1 curve per group (as CS1 Deterioration Modeling), from the element's
  records in `loc/<EN>.json`, labelled at the line ends ("Show the actual data" adds the dots).
  - Measure: the age by which half has left CS1 (median time in CS1), else the age by which 10% has
    left (when a median is beyond 100 years), marked on the chart with a dashed line.
  - High & low groups are compared on that measure. A difference of 10% or more counts as clear.
  - Groups with fewer than 20 bridges or 3 age bands are left out of the comparison.
- Busier or colder bridges can also differ in material, design & repairs, hence results show links, not
  proven causes.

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

- **NBI element data & NBI inventory:** Federal Highway Administration (FHWA), from
  [element.cfm](https://www.fhwa.dot.gov/bridge/nbi/element.cfm) & [ascii.cfm](https://www.fhwa.dot.gov/bridge/nbi/ascii.cfm).
- **Weather:** NOAA NCEI nClimGrid-Daily v1
  ([product page](https://www.ncei.noaa.gov/products/land-based-station/nclimgrid-daily)).
- **Coverage:** 53 jurisdictions (50 states, DC, Puerto Rico & Guam).
- **Bridges:** 335,854, of which 334,759 (99.7%) have a usable position.
- **Element numbers** not in the element list (88–90, 321, 600–610) show under "Unclassified".
- **Map shapes:** US Census Bureau boundaries via us-atlas (ISC licence, notice in `usmap.js`).
- **Basemap:** CARTO Positron or OpenStreetMap, credited on the map.
- **Map library:** Leaflet 1.9.4 (BSD-2-Clause, `public/vendor/leaflet/LICENSE`).
