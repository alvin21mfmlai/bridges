"""Traffic per bridge & year (NBI items 29, 30, 109, 114, 115), for the traffic impact views & forecast.

Used by prepare_nbi.py with the inventory folder, which writes public/data/<ST>/traffic.json(.gz) for
every state. Values come from table inv (see nbi_inventory.py), one record per bridge & inventory year.

ADTT (average daily truck traffic) isn't stored: the browser works it out as adt × tp ÷ 100.

File columns (bridges are rows of <ST>/bridges.json, every bridge sorted by id)
  base   first inventory year (run years are offsets from it)
  row    per bridge in the inventory: its row in bridges.json, delta-encoded
  nrun   number of runs per bridge
  Per run (consecutive inventory years with the same five values), null where the value is unusable:
  yy     y0·100 + y1, offsets from base (first & last year of the run)
  adt    item 29 ADT (vehicles per day)
  yadt   item 30 year of ADT
  tp     item 109 truck share (% of ADT)
  fadt   item 114 future ADT (vehicles per day)
  yf     item 115 year of future ADT
Same input gives a byte-identical file.
"""
import os

COLS = ["adt", "yadt", "tp", "fadt", "yf"]


def write_traffic(con, out_dir, write_json):
    """Write <out_dir>/<ST>/traffic.json for every state with element data. Returns per-state counts."""
    base = con.execute("SELECT min(yr) FROM inv").fetchone()[0]
    same = " AND ".join(f"lag({c}) OVER w IS NOT DISTINCT FROM {c}" for c in COLS)
    # inventory records of bridges in the element data (keys as in table y)
    con.execute(f"""
        CREATE TEMP TABLE trun AS
        WITH r AS (
          SELECT i.st, i.k AS sn, i.yr, {", ".join("i." + c for c in COLS)} FROM inv i
          WHERE EXISTS (SELECT 1 FROM y WHERE y.st = i.st AND y.sn = i.k)),
        f AS (
          SELECT *, CASE WHEN lag(yr) OVER w = yr - 1 AND {same} THEN 0 ELSE 1 END AS brk
          FROM r WINDOW w AS (PARTITION BY st, sn ORDER BY yr)),
        g AS (SELECT *, sum(brk) OVER (PARTITION BY st, sn ORDER BY yr) AS run FROM f)
        SELECT st, sn, run, min(yr) AS y0, max(yr) AS y1, {", ".join(f"any_value({c}) AS {c}" for c in COLS)}
        FROM g GROUP BY st, sn, run""")
    summary = {}
    for st in [r[0] for r in con.execute("SELECT DISTINCT st FROM y ORDER BY st").fetchall()]:
        ids = [r[0] for r in con.execute("SELECT DISTINCT sn FROM y WHERE st = ? ORDER BY sn", [st]).fetchall()]
        row_of = {sn: i for i, sn in enumerate(ids)}
        out = {"state": st, "base": base, "row": [], "nrun": [], "yy": [], **{c: [] for c in COLS}}
        last, prev_row = None, 0
        for sn, y0, y1, *vals in con.execute(
                f"SELECT sn, y0, y1, {', '.join(COLS)} FROM trun WHERE st = ? ORDER BY sn, y0", [st]).fetchall():
            if sn != last:
                r = row_of[sn]
                out["row"].append(r - prev_row); prev_row = r
                out["nrun"].append(0); last = sn
            out["nrun"][-1] += 1
            out["yy"].append((y0 - base) * 100 + (y1 - base))
            for c, v in zip(COLS, vals):
                out[c].append(None if v is None else int(v))
        write_json(os.path.join(out_dir, st, "traffic.json"), out)
        # bridges with an ADT & a truck share in their latest inventory year
        n_adt, n_tp = con.execute("""
            SELECT count(*) FILTER (WHERE adt IS NOT NULL), count(*) FILTER (WHERE tp IS NOT NULL) FROM (
              SELECT * FROM trun WHERE st = ? QUALIFY row_number() OVER (PARTITION BY sn ORDER BY y1 DESC) = 1)""",
            [st]).fetchone()
        summary[st] = {"bridges": len(out["nrun"]), "withADT": n_adt, "withTruckShare": n_tp}
    nruns = con.execute("SELECT count(*) FROM trun").fetchone()[0]
    con.execute("DROP TABLE trun")
    return summary, nruns
