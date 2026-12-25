#!/usr/bin/env python3
"""Pre-build the site's data files from the NBI element export.

    python scripts/prepare_nbi.py <summary_states_nbi_data.zip | extracted folder> [<nbi_inventory folder> [<weather cells folder>]]

Reads every <STATE>/bridge_element_yearly.csv (by_element/ holds the same rows, ignored) and writes
gzip JSON files (<name>.json.gz) to public/data/ (built in .tmp/data_new first & moved over once
complete, hence a stopped run leaves the site's data as it was):

    index.json            jurisdictions, years, bridge counts
    <ST>/index.json       a state's element types, valid periods, bridges per period
    <ST>/<EN>.json        condition profile cells & (0, 5]% counts, grouped by end year & record year
    <ST>/fit.json         inputs of both Deterioration Analytics methods per element type (forecast)
    With the inventory folder (see scripts/nbi_inventory.py):
    <ST>/bridges.json     every bridge's position & the years it is in the NBI inventory & element data
    all-bridges.json      every bridge with a position (the "Every bridge" view)
    <ST>/loc/<EN>.json    bridges with that element & their record per data year (bridge map, forecast)
    <ST>/health.json      every bridge's health score inputs per data year (see scripts/health.py)
    <ST>/traffic.json     every bridge's ADT, truck share & future ADT per inventory year (see scripts/traffic.py)
    The inventory folder also fills missing ages & deck areas.
    With the weather cells folder as well (see scripts/weather.py):
    <ST>/weather.json     freeze-thaw cycles, cold days, precipitation & wet days at every bridge's grid cell

Profile rule, per state × element type × period:
  - Each bridge counts once, at its latest data year inside the period.
  - Bridge = state + structure number with spaces & leading zeros removed (some states write
    "000037SR0010004" one year & "37SR0010004" another).
  - Age = BRIDGE_AGE_YEARS (data year − year built), 5-year bins 1–5 … 96–100.
  - CSk share = CSk / TOTALQTY × 100, 5% bins [0,5], (5,10] … (95,100].
  - A cell holds the summed deck area (sq ft) & the number of bridges.
  - Left out, with counts: no quantity, quantity check failed, no deck area, no age, age outside 1–100.
Data years from MIN_YEAR (2016). Periods: any start & end data year with at least 5 data years
(5 or fewer data years: one period covering all).

Storage: per valid end year e, every bridge's latest record up to e grouped by that record's year g
(ends[e][g]). Period [s, e] = sum of groups g = s … e at end e (= "latest record inside [s, e]"),
done in the browser.

Requires: pip install duckdb (+ shapely with the inventory folder)
"""
import duckdb, gzip, json, os, shutil, sys, tempfile, time, zipfile

GROUP_FIELDS = ["bridges", "deckArea", "excluded", "cells", "low", "qty"]
EXCLUSIONS = ["no_quantity", "quantity_check", "no_deck_area", "no_age", "age_out_of_range"]
AGE_MIN, AGE_MAX, AGE_W, CS_W, WIN = 1, 100, 5, 5, 5
MIN_YEAR = 2016  # data years before this are dropped (2015 is too sparse)
# order for picking one of several records of the same bridge, element & year: positive quantity
# first, then the largest, then the other values (the pick never depends on read order)
TIEBREAK_Y = ("(y.tot > 0) DESC NULLS LAST, y.tot DESC NULLS LAST, y.cs1 DESC NULLS LAST, y.cs2 DESC NULLS LAST, "
              "y.cs3 DESC NULLS LAST, y.cs4 DESC NULLS LAST, y.age NULLS LAST, y.area DESC NULLS LAST, y.qc NULLS LAST")
ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
SITE = os.path.join(ROOT, "public", "data")      # the data the website reads
OUT = os.path.join(ROOT, ".tmp", "data_new")     # built here first, moved to SITE when complete
OLD = os.path.join(ROOT, ".tmp", "data_old")     # the previous data, removed after the move
STATE_NAMES = {
    "AL": "Alabama", "AK": "Alaska", "AZ": "Arizona", "AR": "Arkansas", "CA": "California", "CO": "Colorado",
    "CT": "Connecticut", "DE": "Delaware", "DC": "District of Columbia", "FL": "Florida", "GA": "Georgia",
    "HI": "Hawaii", "ID": "Idaho", "IL": "Illinois", "IN": "Indiana", "IA": "Iowa", "KS": "Kansas",
    "KY": "Kentucky", "LA": "Louisiana", "ME": "Maine", "MD": "Maryland", "MA": "Massachusetts",
    "MI": "Michigan", "MN": "Minnesota", "MS": "Mississippi", "MO": "Missouri", "MT": "Montana",
    "NE": "Nebraska", "NV": "Nevada", "NH": "New Hampshire", "NJ": "New Jersey", "NM": "New Mexico",
    "NY": "New York", "NC": "North Carolina", "ND": "North Dakota", "OH": "Ohio", "OK": "Oklahoma",
    "OR": "Oregon", "PA": "Pennsylvania", "RI": "Rhode Island", "SC": "South Carolina", "SD": "South Dakota",
    "TN": "Tennessee", "TX": "Texas", "UT": "Utah", "VT": "Vermont", "VA": "Virginia", "WA": "Washington",
    "WV": "West Virginia", "WI": "Wisconsin", "WY": "Wyoming", "PR": "Puerto Rico", "GU": "Guam",
    "VI": "U.S. Virgin Islands", "AS": "American Samoa", "MP": "Northern Mariana Islands",
}


def source_glob(src):
    """Return a glob of yearly CSVs, extracting them from the zip if needed."""
    if os.path.isdir(src):
        return os.path.join(src, "*", "bridge_element_yearly.csv"), None
    tmp = tempfile.mkdtemp(prefix="nbi_")
    with zipfile.ZipFile(src) as z:
        names = [n for n in z.namelist() if n.endswith("/bridge_element_yearly.csv") and n.count("/") == 1]
        for n in names:
            z.extract(n, tmp)
    return os.path.join(tmp, "*", "bridge_element_yearly.csv"), tmp


def total_ram_bytes():
    """Physical memory of this machine, or None if it cannot be read."""
    try:
        if os.name == "nt":
            import ctypes

            class MS(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                            ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                            ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                            ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]
            m = MS(); m.dwLength = ctypes.sizeof(MS)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
            return m.ullTotalPhys
        return os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
    except Exception:
        return None


def memory_limit():
    """DuckDB memory limit: NBI_MEMORY_LIMIT if set (e.g. "6GB"), else 40% of RAM, between 3 and 8 GB."""
    if os.environ.get("NBI_MEMORY_LIMIT"):
        return os.environ["NBI_MEMORY_LIMIT"]
    ram = total_ram_bytes()
    gb = 3 if not ram else min(8, max(3, int(ram / 2**30 * 0.4)))
    return f"{gb}GB"


def write_json(path, obj):
    """Write obj as compact JSON, gzip-compressed, to path + ".gz" (the site reads the .gz files).
    mtime=0 keeps the bytes identical when the data is unchanged, so git only sees real changes."""
    data = json.dumps(obj, separators=(",", ":")).encode("utf-8")
    with open(path + ".gz", "wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", compresslevel=9, mtime=0, filename="") as gz:
        gz.write(data)


def retry(step, tries=10, wait=3):
    """Run step(), waiting & trying again while another program (e.g. Dropbox) holds a file open."""
    for i in range(tries):
        try:
            return step()
        except PermissionError:
            if i == tries - 1:
                raise
            print(f"a file is in use, trying again in {wait} s ({i + 1} of {tries - 1})")
            time.sleep(wait)


def clear(path):
    if os.path.isdir(path):
        retry(lambda: shutil.rmtree(path))


def publish():
    """Swap the finished build into public/data. If the swap fails, the previous data stays in place."""
    clear(OLD)
    had = os.path.isdir(SITE)
    try:
        if had:
            retry(lambda: os.rename(SITE, OLD))
        try:
            retry(lambda: os.rename(OUT, SITE))
        except OSError:
            if had:
                retry(lambda: os.rename(OLD, SITE))
            raise
    except OSError as e:
        sys.exit(f"The new data is ready in {OUT}, but public/data is in use ({e}).\n"
                 "The website still has its previous data. Close the program using it (e.g. pause Dropbox),\n"
                 "then replace public/data with that folder, or run this script again.")
    try:
        clear(OLD)
    except OSError:
        print(f"the previous data could not be removed, delete it by hand: {OLD}")


def fit_inputs(st, files):
    """data/<ST>/fit.json: per element type, the qty lists of its own file (ends[e][g] =
    [ageBin, bridges, qCS1, qCS2, qCS3, qCS4, ...]) & its unit. The browser fits both Deterioration
    Analytics methods from these for the forecast, as the Deterioration Analytics tab does."""
    return {"state": st,
            "unit": {str(en): f["unit"] for en, f in sorted(files.items())},
            "qty": {str(en): {e: {g: grp[5] for g, grp in ge.items()} for e, ge in f["ends"].items()}
                    for en, f in sorted(files.items())}}


def main(src, inv_dir=None, cells_dir=None):
    t0 = time.time()
    pattern, tmp = source_glob(src)
    work = tempfile.mkdtemp(prefix="nbi_db_")
    con = duckdb.connect(os.path.join(work, "work.duckdb"))
    mem = memory_limit()
    con.execute(f"SET memory_limit='{mem}'; SET threads=2; SET temp_directory='{work}'; SET preserve_insertion_order=false")
    print(f"database memory limit {mem} (set NBI_MEMORY_LIMIT, e.g. 6GB, to change it)")
    # quantities & areas as exact decimals, so sums don't depend on the order the database adds them
    # (parallel float sums can differ in the last digit). Same input → byte-identical output.
    con.execute(f"""
        CREATE TABLE y AS SELECT
            STATE_CODE AS st, ltrim(upper(replace(STRUCNUM, ' ', '')), '0') AS sn,
            (length(replace(STRUCNUM, ' ', '')) - length(ltrim(replace(STRUCNUM, ' ', ''), '0')))::UTINYINT AS pad,
            EN::INTEGER AS en, ELEMENT_NAME AS name, QUANTITY_UNIT AS unit,
            DATA_YEAR::INTEGER AS yr, TOTALQTY::DECIMAL(18,3) AS tot,
            CS1::DECIMAL(18,3) AS cs1, CS2::DECIMAL(18,3) AS cs2, CS3::DECIMAL(18,3) AS cs3, CS4::DECIMAL(18,3) AS cs4,
            BRIDGE_AGE_YEARS::INTEGER AS age, DECK_AREA_SQFT::DECIMAL(18,2) AS area, QUANTITY_CHECK AS qc
        FROM read_csv('{pattern}', header=true, union_by_name=true, sample_size=-1)
        WHERE DATA_YEAR >= {MIN_YEAR}""")
    print(f"loaded {con.execute('select count(*) from y').fetchone()[0]:,} rows in {time.time()-t0:.0f}s")
    # bridge key: structure number without spaces & leading zeros (some states pad it in some years:
    # "0001826" one year, "1826" the next is one bridge). Both spellings in the same year of a state
    # are two bridges (MN "02585" & "2585" are 120 km apart), so those keep their zeros.
    con.execute("""CREATE TABLE splitk AS SELECT DISTINCT st, sn AS k FROM
                   (SELECT st, sn, yr FROM y GROUP BY st, sn, yr HAVING count(DISTINCT pad) > 1)""")
    if inv_dir:
        import nbi_inventory
        nf, nr = nbi_inventory.load(con, inv_dir, work)
        print(f"loaded {nr:,} inventory records from {nf} files in {time.time()-t0:.0f}s")
    nsplit = con.execute("SELECT count(*) FROM splitk").fetchone()[0]
    con.execute("UPDATE y SET sn = repeat('0', y.pad) || y.sn FROM splitk WHERE splitk.st = y.st AND splitk.k = y.sn")
    con.execute("ALTER TABLE y DROP COLUMN pad")
    print(f"{nsplit} structure numbers are two bridges (with and without leading zeros in the same year)")
    if inv_dir:
        nbi_inventory.fill_age_and_area(con)
        con.execute("CHECKPOINT")

    # data years, valid periods & valid end years per state
    # period [s, e]: between two data years, at least WIN data years (WIN or fewer: one period, all years)
    years = {st: sorted(ys) for st, ys in con.execute("select st, list(distinct yr) from y group by st").fetchall()}
    windows = []  # (st, key, start, end)
    for st, ys in years.items():
        if len(ys) <= WIN:
            windows.append((st, f"{ys[0]}-{ys[-1]}", ys[0], ys[-1]))
        else:
            for i, s in enumerate(ys):
                for j in range(i + WIN - 1, len(ys)):
                    windows.append((st, f"{s}-{ys[j]}", s, ys[j]))
    ends = sorted({(st, e) for st, _, _, e in windows})
    con.execute("CREATE TABLE ends (st VARCHAR, e INTEGER)")
    con.executemany("INSERT INTO ends VALUES (?,?)", ends)

    # per valid end year e: latest record per bridge × element up to e, labelled with its year g.
    # Latest record in [s, e] = latest up to e whenever g ≥ s, so any period = sum of groups g = s..e.
    pick_sql = f"""
        SELECT *,
          CASE WHEN tot IS NULL OR tot <= 0 THEN 'no_quantity'
               WHEN qc IS NOT NULL AND qc <> 'ok' THEN 'quantity_check'
               WHEN area IS NULL OR area <= 0 THEN 'no_deck_area'
               WHEN age IS NULL THEN 'no_age'
               WHEN age < {AGE_MIN} OR age > {AGE_MAX} THEN 'age_out_of_range'
               ELSE NULL END AS excl
        FROM (
          SELECT y.*, ends.e, y.yr AS g FROM y JOIN ends ON y.st = ends.st AND y.yr <= ends.e
          WHERE y.st = $st
          QUALIFY row_number() OVER (PARTITION BY y.st, y.en, ends.e, y.sn ORDER BY y.yr DESC, {TIEBREAK_Y}) = 1
        )"""
    # one state at a time keeps memory bounded
    con.execute(f"CREATE TABLE pick AS {pick_sql.replace('$st', repr(sorted(years)[0]))} LIMIT 0")
    for st in sorted(years):
        con.execute(f"INSERT INTO pick {pick_sql}", {"st": st})
    print(f"picked latest records per end year in {time.time()-t0:.0f}s")
    # long format: one row per bridge × CS, bin indices
    con.execute(f"""
        CREATE TABLE cellsz AS
        WITH long AS (
          SELECT st, en, e, g, sn, area, age, k, 100.0 * q / tot AS pct FROM (
            SELECT st, en, e, g, sn, area, age, tot, unnest([1,2,3,4]) AS k, unnest([cs1,cs2,cs3,cs4]) AS q
            FROM pick WHERE excl IS NULL)
        ), b AS (
          SELECT *, ((age - {AGE_MIN}) // {AGE_W})::INTEGER AS u,
                 CASE WHEN round(pct, 9) <= {CS_W} THEN 0
                      ELSE least({100 // CS_W - 1}, ceil(round(pct, 9) / {CS_W} - 1e-9)::INTEGER - 1) END AS v,
                 round(pct, 9) <= 0 AS z
          FROM long
        )
        SELECT st, en, e, g, k, u, v, z, sum(area) AS area, count(*) AS n
        FROM b GROUP BY ALL""")
    # cells: 3D profile bins (a 0% share falls in the first bin, [0, 5]).
    # low: bridges with a share above 0% & up to 5% (csBin 0 minus exact zeros), per age band. Stored
    # instead of the zeros as it's far sparser (most bridges have no CS3/CS4). 0% count = csBin 0 − low.
    print(f"binned cells in {time.time()-t0:.0f}s")
    con.execute("CREATE TABLE cells AS SELECT st, en, e, g, k, u, v, sum(area) AS area, sum(n) AS n FROM cellsz GROUP BY ALL")
    con.execute("CREATE TABLE zeros AS SELECT st, en, e, g, k, u, area, n FROM cellsz WHERE v = 0 AND NOT z")

    # check: in every state × element × end × group, each CS holds the same bridges & area
    bad = con.execute("""
        SELECT count(*) FROM (SELECT st, en, e, g, count(DISTINCT round(a, 3)) d, count(DISTINCT nn) dn
          FROM (SELECT st, en, e, g, k, sum(area) a, sum(n) nn FROM cells GROUP BY ALL) GROUP BY ALL)
        WHERE d > 1 OR dn > 1""").fetchone()[0]
    assert bad == 0, f"{bad} groups have inconsistent totals across CS figures"

    meta_el = con.execute("""
        SELECT en, arg_max(name, n) AS name, arg_max(unit, n) AS unit FROM (
          SELECT en, name, unit, count(*) * 1000000 + row_number() OVER (PARTITION BY en ORDER BY name, unit) AS n
          FROM y GROUP BY en, name, unit) GROUP BY en""").fetchall()
    el_info = {en: {"name": n, "unit": u} for en, n, u in meta_el}

    # the website's data isn't touched until the whole build is complete (publish)
    clear(OUT)
    os.makedirs(OUT)

    bridges_state = dict(con.execute("SELECT st, count(DISTINCT sn) FROM y GROUP BY st").fetchall())
    rows_year = {}
    for st, yr, n in con.execute("SELECT st, yr, count(DISTINCT sn) FROM y GROUP BY st, yr").fetchall():
        rows_year.setdefault(st, {})[yr] = n
    rows_year = {st: dict(sorted(d.items())) for st, d in rows_year.items()}
    nv = 100 // CS_W
    nu = (AGE_MAX - AGE_MIN + 1) // AGE_W

    # one state at a time, so only one state's cells are in memory
    states_index = {}
    for st in sorted(years):
        groups = con.execute("""
            SELECT en, e, g, count(*) FILTER (WHERE excl IS NULL) n, coalesce(sum(area) FILTER (WHERE excl IS NULL), 0) a,
                   count(*) FILTER (WHERE excl='no_quantity'), count(*) FILTER (WHERE excl='quantity_check'),
                   count(*) FILTER (WHERE excl='no_deck_area'), count(*) FILTER (WHERE excl='no_age'),
                   count(*) FILTER (WHERE excl='age_out_of_range')
            FROM pick WHERE st = ? GROUP BY ALL ORDER BY en, e, g""", [st]).fetchall()
        by_group = {}
        for en, e, g, k, u, v, area, n in con.execute(
                "SELECT en, e, g, k, u, v, area, n FROM cells WHERE st = ? ORDER BY en, e, g, k, u, v", [st]).fetchall():
            # packed cell: code = (cs − 1)·nu·nv + ageBin·nv + csBin, then deck area (sq ft, rounded), then bridges
            by_group.setdefault((en, e, g), []).extend([(k - 1) * nu * nv + u * nv + v, round(area), n])
        zero_group = {}
        for en, e, g, k, u, area, n in con.execute(
                "SELECT en, e, g, k, u, area, n FROM zeros WHERE st = ? ORDER BY en, e, g, k, u", [st]).fetchall():
            # packed low count: code = (cs − 1)·nu + ageBin, then deck area (sq ft, rounded), then bridges
            zero_group.setdefault((en, e, g), []).extend([(k - 1) * nu + u, round(area), n])
        # element quantity per CS, summed per age band, for Deterioration Analytics
        # (CS1 Deterioration Modeling, CS Transition Modeling, the forecast)
        qty_group = {}
        for en, e, g, u, n, q1, q2, q3, q4 in con.execute(f"""
                SELECT en, e, g, ((age - {AGE_MIN}) // {AGE_W})::INTEGER AS u, count(*) AS n,
                       sum(cs1), sum(cs2), sum(cs3), sum(cs4)
                FROM pick WHERE excl IS NULL AND st = ? GROUP BY ALL ORDER BY en, e, g, u""", [st]).fetchall():
            # [ageBin, bridges, CS1 qty, CS2 qty, CS3 qty, CS4 qty], quantities rounded
            qty_group.setdefault((en, e, g), []).extend([u, n, round(q1), round(q2), round(q3), round(q4)])

        files = {}
        for en, e, g, n, a, e1, e2, e3, e4, e5 in groups:
            f = files.setdefault(en, {"en": en, **el_info[en], "state": st, "groupFields": GROUP_FIELDS, "ends": {}})
            # ends[e][g]: bridges whose latest record up to end year e is from year g.
            # Each group is a list in GROUP_FIELDS order (names are not repeated, to save space):
            #   bridges, deckArea (sq ft),
            #   excluded: [no_quantity, quantity_check, no_deck_area, no_age, age_out_of_range], or 0 if none,
            #   cells: flat triples [code, deckAreaSqFt, bridges], code = (cs−1)·400 + ageBin·20 + csBin,
            #   low: flat triples [code, deckAreaSqFt, bridges] for a CS share above 0% & up to 5%,
            #        code = (cs−1)·20 + ageBin. csBin 0 of cells minus low = exactly 0%,
            #   qty: flat 6-tuples per age band [ageBin, bridges, qCS1, qCS2, qCS3, qCS4] in the element's unit.
            ex = [e1, e2, e3, e4, e5]
            f["ends"].setdefault(str(e), {})[str(g)] = [
                n, round(a), ex if any(ex) else 0,
                by_group.get((en, e, g), []), zero_group.get((en, e, g), []), qty_group.get((en, e, g), [])]

        sw = [(k, s, e) for (s_, k, s, e) in windows if s_ == st]
        els = []
        os.makedirs(os.path.join(OUT, st), exist_ok=True)
        for en, f in files.items():
            els.append({"en": en, "name": f["name"], "unit": f["unit"],
                        "bridges": [sum(grp[0] for gy, grp in f["ends"].get(str(e), {}).items() if int(gy) >= s)
                                    for _, s, e in sw]})
            write_json(os.path.join(OUT, st, f"{en}.json"), f)
        # the forecast fits both methods for every element type in the browser.
        # fit.json holds only their inputs (each element's qty lists), so it loads as one small file.
        write_json(os.path.join(OUT, st, "fit.json"), fit_inputs(st, files))
        els.sort(key=lambda x: x["en"])
        write_json(os.path.join(OUT, st, "index.json"),
                   {"state": st, "name": STATE_NAMES.get(st, st), "years": years[st],
                    "windows": [{"key": k, "start": s, "end": e} for k, s, e in sw],
                    "bridgesPerYear": rows_year[st], "elements": els})
        states_index[st] = {"name": STATE_NAMES.get(st, st), "years": years[st], "bridges": bridges_state[st],
                            "elementTypes": len(els)}
    print(f"wrote element files in {time.time()-t0:.0f}s")

    if inv_dir:
        inv_years = [r[0] for r in con.execute("SELECT DISTINCT yr FROM inv ORDER BY yr").fetchall()]
        years_all = list(range(min(inv_years[0], MIN_YEAR), max(inv_years[-1], max(max(v) for v in years.values())) + 1))
        loc = nbi_inventory.write_locations(con, OUT, years_all, write_json)
        for st, v in loc.items():
            if st in states_index:
                states_index[st]["locations"] = v
        print(f"wrote bridges.json for {len(loc)} states: {sum(v['withPosition'] for v in loc.values()):,} of "
              f"{sum(v['bridges'] for v in loc.values()):,} bridges have a position")
        nf, nrec, nruns = nbi_inventory.write_element_locations(con, OUT, MIN_YEAR, AGE_MIN, AGE_MAX, write_json,
        TIEBREAK_Y.replace("y.", ""))
        print(f"wrote {nf} loc/<EN>.json files: {nrec:,} element records stored as {nruns:,} runs")
        import health
        nh, hrec, hruns = health.write_health(con, OUT, MIN_YEAR, write_json, TIEBREAK_Y.replace("y.", ""))
        print(f"wrote health.json for {nh} states: {hrec:,} bridge scores stored as {hruns:,} runs")
        import traffic
        tsum, truns = traffic.write_traffic(con, OUT, write_json)
        for st, v in tsum.items():
            if st in states_index:
                states_index[st]["traffic"] = v
        print(f"wrote traffic.json for {len(tsum)} states: {sum(v['bridges'] for v in tsum.values()):,} bridges, "
              f"{truns:,} runs")
        if cells_dir:
            import weather
            wsum = weather.write_weather(con, OUT, cells_dir, MIN_YEAR, write_json)
            for st, v in wsum.items():
                if st in states_index:
                    states_index[st]["weather"] = v
            print(f"wrote weather.json for {len(wsum)} states: {sum(v['bridges'] for v in wsum.values()):,} bridges "
                  f"in {sum(v['cells'] for v in wsum.values()):,} grid cells")

    write_json(os.path.join(OUT, "index.json"),
               {"generated": time.strftime("%Y-%m-%d"), "source": os.path.basename(src.rstrip("/")),
                "rule": {"minYear": MIN_YEAR, "ageMin": AGE_MIN, "ageMax": AGE_MAX, "ageBinWidth": AGE_W, "csBinWidth": CS_W, "minPeriodYears": WIN},
                "states": states_index})
    con.close()
    shutil.rmtree(work, ignore_errors=True)
    if tmp:
        shutil.rmtree(tmp, ignore_errors=True)
    total = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(OUT) for f in fs)
    nfiles = sum(len(fs) for _, _, fs in os.walk(OUT))
    publish()
    print(f"wrote {nfiles} files, {total/1e6:.1f} MB, to {SITE} in {time.time()-t0:.0f}s")


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3, 4):
        sys.exit(__doc__)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    main(*sys.argv[1:])
