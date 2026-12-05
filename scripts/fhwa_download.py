#!/usr/bin/env python3
"""Download the FHWA source files of the data pipeline: NBI element data & NBI inventory.

    python scripts/fhwa_download.py [--out fhwa] [--element-years 2016-2025] [--inventory-years 2015-2025] [--states MN,TX]

Writes:
    <out>/element/<year>/<year><ST>_ElementData.zip   NBI element data (XML inside), one zip per state & year
    <out>/inventory/<year>/<ST><yy>.txt               NBI inventory, comma-delimited (' as text qualifier)

Sources (public, no login):
    https://www.fhwa.dot.gov/bridge/nbi/element.cfm   element data, one page per year
    https://www.fhwa.dot.gov/bridge/nbi/ascii.cfm     inventory, "Delimited Files" per state & year

Existing files are skipped, hence a stopped run can simply be started again.
Files FHWA doesn't have (e.g. a state with no data that year) are listed at the end, not errors.
Keep <out> outside the repo (or in .gitignore): the files are far too large for Git & Vercel.
If FHWA changes its links: download the year's "individual state files" zip from the pages above
& unzip it into <out>/element/<year>/ or <out>/inventory/<year>/ by hand (same file names).

Requires: Python 3.9+ only (standard library)
"""
import argparse, os, sys, time, urllib.error, urllib.request

BASE = "https://www.fhwa.dot.gov/bridge/nbi"
# states & territories FHWA publishes (postal codes), DC & Puerto Rico included
STATES = ["AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "DC", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY",
          "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND", "OH",
          "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY", "PR", "GU", "VI"]
AGENT = "Mozilla/5.0 (bridge-data-pipeline)"  # FHWA refuses some default library user agents


def years(text):
    """'2016-2025' or '2019,2021' -> [2016, ...]"""
    out = []
    for part in text.split(","):
        a, _, b = part.strip().partition("-")
        out += list(range(int(a), int(b or a) + 1))
    return sorted(set(out))


def element_url(base, yr, st):
    return f"{base}/element/{yr}/{yr}{st}_ElementData.zip"


def inventory_url(base, yr, st):
    return f"{base}/{yr}/delimited/{st}{yr % 100:02d}.txt"


def looks_right(path, kind):
    """A zip must start with PK, an inventory file with its header (not an HTML error page)."""
    with open(path, "rb") as f:
        head = f.read(4096)
    if kind == "element":
        return head[:2] == b"PK"
    return b"STRUCTURE_NUMBER_008" in head.upper()


def fetch(url, path, kind, base_wait=2.0):
    """Download url to path (via path.part). Returns 'ok', 'missing' or an error message."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    part = path + ".part"
    for attempt in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": AGENT})
            with urllib.request.urlopen(req, timeout=120) as r, open(part, "wb") as f:
                while True:
                    chunk = r.read(1 << 16)
                    if not chunk:
                        break
                    f.write(chunk)
            if not looks_right(part, kind):
                os.remove(part)
                return "missing"  # FHWA answers some missing files with a web page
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
    ap = argparse.ArgumentParser(description="Download FHWA NBI element data & inventory files.")
    ap.add_argument("--out", default="fhwa", help="output folder (default: fhwa)")
    ap.add_argument("--element-years", default="2016-2025", help="element data years (default: 2016-2025)")
    ap.add_argument("--inventory-years", default="2015-2025", help="inventory years (default: 2015-2025)")
    ap.add_argument("--states", default=",".join(STATES), help="postal codes, e.g. MN,TX (default: all)")
    ap.add_argument("--base", default=BASE, help=argparse.SUPPRESS)  # for testing against a local copy
    ap.add_argument("--pause", type=float, default=0.5, help="seconds between downloads (default: 0.5)")
    a = ap.parse_args()
    states = [s.strip().upper() for s in a.states.split(",") if s.strip()]

    jobs = []
    for yr in years(a.element_years):
        for st in states:
            jobs.append(("element", element_url(a.base, yr, st),
                         os.path.join(a.out, "element", str(yr), f"{yr}{st}_ElementData.zip")))
    for yr in years(a.inventory_years):
        for st in states:
            jobs.append(("inventory", inventory_url(a.base, yr, st),
                         os.path.join(a.out, "inventory", str(yr), f"{st}{yr % 100:02d}.txt")))

    got = skipped = 0
    missing, failed = [], []
    for i, (kind, url, path) in enumerate(jobs, 1):
        if os.path.exists(path) and looks_right(path, kind):
            skipped += 1
            continue
        res = fetch(url, path, kind)
        tag = os.path.relpath(path, a.out)
        if res == "ok":
            got += 1
            print(f"[{i}/{len(jobs)}] {tag}")
        elif res == "missing":
            missing.append(tag)
        else:
            failed.append(f"{tag} ({res})")
            print(f"[{i}/{len(jobs)}] {tag} failed: {res}", file=sys.stderr)
        time.sleep(a.pause)

    print(f"\ndownloaded {got}, already there {skipped}, not on FHWA {len(missing)}, failed {len(failed)}")
    if missing:
        print("not on FHWA (no data that year, normal for a few states):\n  " + "\n  ".join(missing))
    if failed:
        print("failed (run again to retry):\n  " + "\n  ".join(failed))
        sys.exit(1)


if __name__ == "__main__":
    main()
