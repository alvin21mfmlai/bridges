#!/usr/bin/env python3
"""Weather per bridge (NOAA nClimGrid-Daily): freeze-thaw cycles, cold days, precipitation & wet days.

Two steps:

1. Reduce each monthly nClimGrid-Daily file to monthly counts per grid cell (noaa_download.py does
   this right after each download, or run it on files already downloaded):

       python scripts/weather.py <folder of ncdd-YYYYMM-grd-*.nc files> <cells folder>

   Writes <cells folder>/<YYYYMM>.npz (about 1–3 MB each, so the 100 MB monthly file can be deleted).

2. prepare_nbi.py, given the cells folder, writes public/data/<ST>/weather.json(.gz):

       python scripts/prepare_nbi.py <element export> <nbi_inventory folder> <cells folder>

Source: nClimGrid-Daily v1, one netCDF file per month, variables tmax & tmin (°C) and prcp (mm) per
day, on a 1/24° grid (596 latitudes × 1,385 longitudes, about 4.6 km × 3–4 km, lower 48 states, land
only). No data for Alaska, Hawaii, Puerto Rico & Guam.

Per grid cell & month (the .npz columns, one 596 × 1385 array each, -1 = no data):
  nd     days with tmax, tmin & prcp
  ft     freeze-thaw cycles: days with tmin < 0 °C & tmax > 0 °C
  cold   cold days: days with tmax < 0 °C
  pr     precipitation, 0.1 mm
  w<X>   wet days: days with prcp ≥ X mm, for X in WET_MM
  lat, lon  the grid's cell centres (degrees)

weather.json (bridges are rows of <ST>/bridges.json, every bridge sorted by id):
  years   years with yearly values (complete years from MIN_YEAR on)
  avg     [first, last] years of the long-term average (every complete year in the cells folder)
  wetMM   the X values of the wet-day columns
  grid    [lat0, lon0, dlat, dlon, nlon]: cell centre of grid index g = (lat0 + (g // nlon) × dlat, lon0 + (g % nlon) × dlon)
  cell    per bridge: index into the cell columns below, -1 if no position or no weather (AK, HI, PR, GU)
  Per cell used by the state's bridges (sorted by grid position):
  gi      grid index = latitude row × 1385 + longitude column, delta-encoded
  ftA, coldA, prA (mm), wetA (one list per X)   long-term averages × 10 (whole numbers)
  ft, cold, pr (mm), wet (one list per X)        yearly values, cell by cell (cell 0's years, then cell 1's ...),
                                                 null where a year has missing days
A bridge takes the grid cell its position falls in. A cell with no data (coast, lake) is replaced by the
nearest cell with data within MAX_STEP cells (about 15 km).

Requires: pip install numpy netCDF4 (step 1) & numpy (step 2)
"""
import calendar, glob, os, re, sys

WET_MM = [1, 5, 10, 25]
MAX_STEP = 3
NAME = re.compile(r"ncdd-(\d{6})-grd-(scaled|prelim)\.nc$")


def reduce_month(nc_path, out_path):
    """Monthly counts per grid cell of one nClimGrid-Daily file -> out_path (.npz)."""
    import numpy as np
    from netCDF4 import Dataset
    with Dataset(nc_path) as ds:
        ds.set_auto_mask(True)
        lat = np.asarray(ds["lat"][:], dtype="f8")
        lon = np.asarray(ds["lon"][:], dtype="f8")
        shape = (len(lat), len(lon))
        nd = np.zeros(shape, "i2"); ft = np.zeros(shape, "i2"); cold = np.zeros(shape, "i2")
        pr = np.zeros(shape, "i4"); wet = {x: np.zeros(shape, "i2") for x in WET_MM}
        for t in range(ds["tmax"].shape[0]):          # one day at a time keeps memory small
            tx = np.ma.filled(ds["tmax"][t].astype("f4"), np.nan)
            tn = np.ma.filled(ds["tmin"][t].astype("f4"), np.nan)
            p = np.ma.filled(ds["prcp"][t].astype("f4"), np.nan)
            ok = ~(np.isnan(tx) | np.isnan(tn) | np.isnan(p))
            nd += ok
            ft += ok & (tn < 0) & (tx > 0)
            cold += ok & (tx < 0)
            pr += np.where(ok, np.rint(p * 10), 0).astype("i4")
            for x in WET_MM:
                wet[x] += ok & (p >= x)
    none = nd == 0
    cols = {"nd": nd, "ft": ft, "cold": cold, "pr": pr, **{f"w{x}": w for x, w in wet.items()}}
    for v in cols.values():
        v[none] = -1
    tmp = out_path + ".part.npz"
    np.savez_compressed(tmp, lat=lat, lon=lon, **cols)
    os.replace(tmp, out_path)


def reduce_folder(nc_dir, cells_dir):
    """Reduce every ncdd file under nc_dir (sub-folders included). A scaled file wins over a prelim one."""
    files = {}
    for p in sorted(glob.glob(os.path.join(nc_dir, "**", "ncdd-*.nc"), recursive=True)):
        m = NAME.search(os.path.basename(p))
        if m and (m.group(1) not in files or m.group(2) == "scaled"):
            files[m.group(1)] = p
    os.makedirs(cells_dir, exist_ok=True)
    for ym, p in sorted(files.items()):
        out = os.path.join(cells_dir, f"{ym}.npz")
        if not os.path.exists(out):
            reduce_month(p, out)
            print(f"{ym} reduced")
    return len(files)


def load_years(cells_dir, cols):
    """Yearly sums per grid cell for every complete year (12 months in cells_dir): ({col: year × lat × lon
    array, -1 where days are missing}, [years], (lat, lon))."""
    import numpy as np
    months = {}
    for p in glob.glob(os.path.join(cells_dir, "[0-9]" * 6 + ".npz")):
        ym = os.path.basename(p)[:6]
        months.setdefault(int(ym[:4]), {})[int(ym[4:])] = p
    yrs = []
    for yr in sorted(months):
        if len(months[yr]) == 12:
            yrs.append(yr)
        else:
            print(f"weather: {yr} skipped ({len(months[yr])} of 12 months in the cells folder)")
    if not yrs:
        return None, [], None
    z = np.load(months[yrs[0]][1])
    grid = (z["lat"], z["lon"]); shape = z["nd"].shape
    stack = {c: np.zeros((len(yrs),) + shape, "i4" if c == "pr" else "i2") for c in cols}
    for k, yr in enumerate(yrs):
        nd = np.zeros(shape, "i2")
        for mo in range(1, 13):
            z = np.load(months[yr][mo])
            ok = z["nd"] >= 0
            nd += np.where(ok, z["nd"], 0).astype("i2")
            for c in cols:
                stack[c][k] += np.where(ok, z[c], 0).astype(stack[c].dtype)
        full = nd == (366 if calendar.isleap(yr) else 365)
        for c in cols:
            stack[c][k][~full] = -1
    return stack, yrs, grid


def _cell_of(lat, lon, grid, valid):
    """Grid index (row, col) for a position: its own cell, else the nearest valid within MAX_STEP."""
    import numpy as np
    glat, glon = grid
    i = int(np.abs(glat - lat).argmin()); j = int(np.abs(glon - lon).argmin())
    if abs(glat[i] - lat) > 0.05 or abs(glon[j] - lon) > 0.05:
        return None                      # outside the grid
    if valid[i, j]:
        return i, j
    best = None
    for di in range(-MAX_STEP, MAX_STEP + 1):
        for dj in range(-MAX_STEP, MAX_STEP + 1):
            a, b = i + di, j + dj
            if 0 <= a < valid.shape[0] and 0 <= b < valid.shape[1] and valid[a, b]:
                d = (glat[a] - lat) ** 2 + ((glon[b] - lon) * np.cos(np.radians(lat))) ** 2
                if best is None or d < best[0]:
                    best = (d, a, b)
    return None if best is None else (best[1], best[2])


def write_weather(con, out_dir, cells_dir, min_year, write_json):
    """Write <out_dir>/<ST>/weather.json for every state with element data. Returns per-state counts."""
    import numpy as np
    cols = ["ft", "cold", "pr"] + [f"w{x}" for x in WET_MM]
    stack, yrs_all, grid = load_years(cells_dir, cols)
    if not yrs_all:
        print(f"weather: no complete year in {cells_dir}, weather.json not written")
        return {}
    yrs = [y for y in yrs_all if y >= min_year]
    valid_y = stack["ft"] >= 0
    valid = valid_y.any(axis=0)
    nlon = len(grid[1])
    # cell centre of grid index g: lat = lat0 + (g // nlon) × dlat, lon = lon0 + (g % nlon) × dlon
    step = lambda a: round(float(a[-1] - a[0]) / (len(a) - 1), 7)
    grid_info = [round(float(grid[0][0]), 5), round(float(grid[1][0]), 5), step(grid[0]), step(grid[1]), nlon]
    # long-term average over the complete years of each cell
    navg = valid_y.sum(axis=0)
    avg = {c: np.where(valid, np.where(valid_y, stack[c], 0).sum(axis=0) / np.maximum(navg, 1), -1) for c in cols}
    yi = [yrs_all.index(y) for y in yrs]
    # each bridge's position: its latest NBI year with a usable position (as bridges.json)
    pos = {(st, k): (lat, lon) for st, k, lat, lon in con.execute("""
        SELECT st, k, arg_max(lat, yr), arg_max(lon, yr) FROM inv WHERE pos_ok GROUP BY st, k""").fetchall()}
    summary = {}
    for st in [r[0] for r in con.execute("SELECT DISTINCT st FROM y ORDER BY st").fetchall()]:
        ids = [r[0] for r in con.execute("SELECT DISTINCT sn FROM y WHERE st = ? ORDER BY sn", [st]).fetchall()]
        ij = []
        for sn in ids:
            p = pos.get((st, sn))
            ij.append(None if p is None else _cell_of(p[0], p[1], grid, valid))
        used = sorted({c for c in ij if c is not None})
        idx = {c: n for n, c in enumerate(used)}
        out = {"state": st, "years": yrs, "avg": [yrs_all[0], yrs_all[-1]], "wetMM": WET_MM, "grid": grid_info,
               "cell": [-1 if c is None else idx[c] for c in ij], "gi": []}
        prev = 0
        for i, j in used:
            g = i * nlon + j
            out["gi"].append(g - prev); prev = g
        rows_ = [i for i, _ in used]; cols_ = [j for _, j in used]
        out["wetA"] = []
        for c in cols:
            # averages × 10 as whole numbers (pr is already in 0.1 mm, i.e. mm × 10)
            v = [int(round(float(x) * (1 if c == "pr" else 10))) for x in avg[c][rows_, cols_]]
            if c.startswith("w"):
                out["wetA"].append(v)
            else:
                out[c + "A"] = v
        for c in cols:
            vals = []
            for i, j in used:
                for k in yi:
                    x = int(stack[c][k, i, j])
                    vals.append(None if x < 0 else (int(round(x / 10)) if c == "pr" else x))
            if c.startswith("w"):
                out.setdefault("wet", []).append(vals)
            else:
                out[c] = vals
        write_json(os.path.join(out_dir, st, "weather.json"), out)
        summary[st] = {"bridges": sum(c is not None for c in ij), "cells": len(used)}
    return summary


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    n = reduce_folder(sys.argv[1], sys.argv[2])
    print(f"{n} monthly files in {sys.argv[1]}, counts in {sys.argv[2]}")
