#!/usr/bin/env python3
"""Download NOAA nClimGrid-Daily (daily weather grids) & reduce each month to counts per grid cell.

    python scripts/noaa_download.py [--out noaa] [--years 2016-2025] [--keep] [--no-reduce]

Writes:
    <out>/daily/<year>/ncdd-<YYYYMM>-grd-scaled.nc   one month of daily tmax, tmin, prcp & tavg (deleted after
                                                     reducing unless --keep, as each is large)
    <out>/cells/<YYYYMM>.npz                         monthly counts per grid cell (see scripts/weather.py),
                                                     the input of prepare_nbi.py

Source (public, no login): https://www.ncei.noaa.gov/data/nclimgrid-daily/access/grids/<year>/
Also on AWS (NOAA Open Data): https://noaa-nclimgrid-daily-pds.s3.amazonaws.com/index.html

Only "scaled" months are used (final values, matched to the monthly nClimGrid). The latest months are
"prelim" for about 3 months: listed at the end & picked up by a later run (--prelim to use them now).
Months already reduced are skipped, hence a stopped run can simply be started again.
Keep <out> outside the repo (or in .gitignore).
If NOAA changes its links: download the monthly ncdd-*.nc files by hand into <out>/daily/<year>/ & run
    python scripts/weather.py <out>/daily <out>/cells

Requires: pip install numpy netCDF4 (for reducing)
"""
import argparse, os, re, sys, time, urllib.error, urllib.request

BASE = "https://www.ncei.noaa.gov/data/nclimgrid-daily/access/grids"
AGENT = "Mozilla/5.0 (bridge-data-pipeline)"
NAME = re.compile(r'href="(ncdd-(\d{6})-grd-(scaled|prelim)\.nc)"')


def years(text):
    """'2016-2025' or '2016,2020' -> [2016, ...]"""
    out = []
    for part in text.split(","):
        a, _, b = part.strip().partition("-")
        out += list(range(int(a), int(b or a) + 1))
    return sorted(set(out))


def get(url, timeout=60):
    req = urllib.request.Request(url, headers={"User-Agent": AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def month_files(base, yr):
    """{YYYYMM: (file name, 'scaled' | 'prelim')} from the year's folder listing (scaled wins)."""
    html = get(f"{base}/{yr}/").decode("utf-8", "replace")
    out = {}
    for name, ym, kind in NAME.findall(html):
        if ym not in out or kind == "scaled":
            out[ym] = (name, kind)
    return out


def looks_right(path):
    """A netCDF file starts with the HDF5 (netCDF-4) or CDF (classic) signature, not an HTML page."""
    with open(path, "rb") as f:
        head = f.read(8)
    return head.startswith(b"\x89HDF") or head.startswith(b"CDF")


def fetch(url, path, base_wait=5.0):
    """Download url to path (via path.part). Returns 'ok', 'missing' or an error message."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    part = path + ".part"
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": AGENT})
            with urllib.request.urlopen(req, timeout=300) as r, open(part, "wb") as f:
                while True:
                    chunk = r.read(1 << 20)
                    if not chunk:
                        break
                    f.write(chunk)
            if not looks_right(part):
                os.remove(part)
                return "missing"
            os.replace(part, path)
            return "ok"
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return "missing"
            err = f"HTTP {e.code}"
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            err = str(getattr(e, "reason", e))
        if os.path.exists(part):
            os.remove(part)
        time.sleep(base_wait * (attempt + 1))
    return err


def main():
    ap = argparse.ArgumentParser(description="Download nClimGrid-Daily months & reduce them to counts per grid cell.")
    ap.add_argument("--out", default="noaa", help="output folder (default: noaa)")
    ap.add_argument("--years", default="2016-2025", help="years (default: 2016-2025)")
    ap.add_argument("--keep", action="store_true", help="keep the monthly .nc files after reducing")
    ap.add_argument("--no-reduce", action="store_true", help="download only (reduce later with weather.py)")
    ap.add_argument("--prelim", action="store_true", help="also use preliminary months")
    ap.add_argument("--base", default=BASE, help=argparse.SUPPRESS)  # for testing against a local copy
    ap.add_argument("--pause", type=float, default=1.0, help="seconds between downloads (default: 1)")
    a = ap.parse_args()
    if not a.no_reduce:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import weather
    cells = os.path.join(a.out, "cells")
    got = skipped = 0
    prelim, missing, failed = [], [], []
    for yr in years(a.years):
        try:
            listing = month_files(a.base, yr)
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            listing = {}
            print(f"{yr}: folder listing not available ({getattr(e, 'reason', e)}), trying the usual file names")
        for mo in range(1, 13):
            ym = f"{yr}{mo:02d}"
            npz = os.path.join(cells, f"{ym}.npz")
            if not a.no_reduce and os.path.exists(npz):
                skipped += 1
                continue
            name, kind = listing.get(ym, (f"ncdd-{ym}-grd-scaled.nc", "scaled"))
            if kind == "prelim" and not a.prelim:
                prelim.append(ym)
                continue
            path = os.path.join(a.out, "daily", str(yr), name)
            if not (os.path.exists(path) and looks_right(path)):
                res = fetch(f"{a.base}/{yr}/{name}", path)
                if res == "missing":
                    missing.append(ym)
                    continue
                if res != "ok":
                    failed.append(f"{ym} ({res})")
                    print(f"{ym} failed: {res}", file=sys.stderr)
                    continue
                got += 1
                time.sleep(a.pause)
            elif a.no_reduce:
                skipped += 1
                continue
            if a.no_reduce:
                print(f"{ym} downloaded")
                continue
            os.makedirs(cells, exist_ok=True)
            weather.reduce_month(path, npz)
            if not a.keep:
                os.remove(path)
            print(f"{ym} {kind} reduced")
    print(f"\ndownloaded {got}, already done {skipped}, preliminary {len(prelim)}, not on NOAA {len(missing)}, "
          f"failed {len(failed)}")
    if prelim:
        print("preliminary only (run again in a few months, or use --prelim): " + ", ".join(prelim))
    if missing:
        print("not on NOAA: " + ", ".join(missing))
    if failed:
        print("failed (run again to retry):\n  " + "\n  ".join(failed))
        sys.exit(1)


if __name__ == "__main__":
    main()
