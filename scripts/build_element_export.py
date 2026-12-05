#!/usr/bin/env python3
"""Build the element export (<ST>/bridge_element_yearly.csv) from the FHWA source files.

    python scripts/build_element_export.py <element folder> <inventory folder> <export folder>
    e.g. python scripts/build_element_export.py fhwa/element fhwa/inventory nbi_export

Reads every <year><ST>_ElementData.zip (NBI element data, XML, from fhwa_download.py) & the inventory
file of the same state & year, then writes one CSV per state, the input of prepare_nbi.py:

    <export folder>/<ST>/bridge_element_yearly.csv

One row per element record (<FHWAED>) in the XML, i.e. per bridge, element & year. A protective
coating (510, 515, 521) listed under 2 parent elements stays 2 rows (prepare_nbi.py picks one).
Columns:
  STATE_CODE         state postal code (from the record's FIPS code, else the file name)
  STRUCNUM           structure number, as in the XML (outer spaces trimmed)
  EN, EPN            element number & parent element number (EPN only for 510, 515, 521)
  ELEMENT_NAME       from ELEMENTS below (AASHTO element list), "Unknown element (EN x)" otherwise
  QUANTITY_UNIT      sq ft, ft or each, from ELEMENTS (empty for unknown elements)
  DATA_YEAR          year of the file
  TOTALQTY, CS1-CS4  as in the XML
  QUANTITY_CHECK     ok = CS1 + CS2 + CS3 + CS4 equals TOTALQTY, mismatch = it doesn't, empty = a value missing
  BRIDGE_AGE_YEARS   DATA_YEAR - year built (inventory item 27, same year)
  DECK_AREA_SQFT     structure length x deck width (items 49 x 52, metres) in sq ft, same year
Bridges are matched to the inventory on structure number without spaces & leading zeros (the key
prepare_nbi.py uses). Age & deck area stay empty when the bridge isn't in that year's inventory,
hence prepare_nbi.py fills them from the bridge's other years.
Defect records (EN 1000 & up), if any, are skipped (the site only uses elements).

Requires: Python 3.9+ only (standard library)
"""
import csv, glob, math, os, re, sys, zipfile
import xml.etree.ElementTree as ET

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nbi_inventory import FIPS, SQFT_PER_M2, _split_tolerant  # same rules as the inventory step

COLUMNS = ["STATE_CODE", "STRUCNUM", "EN", "EPN", "ELEMENT_NAME", "QUANTITY_UNIT", "DATA_YEAR", "TOTALQTY",
           "CS1", "CS2", "CS3", "CS4", "QUANTITY_CHECK", "BRIDGE_AGE_YEARS", "DECK_AREA_SQFT"]
POSTAL = {int(v): k for k, v in FIPS.items()} | {11: "DC", 66: "GU", 78: "VI"}
FILE = re.compile(r"(\d{4})([A-Za-z]{2})_ElementData\.(zip|xml)$", re.I)
INV_WANT = ["STRUCTURE_NUMBER_008", "YEAR_BUILT_027", "STRUCTURE_LEN_MT_049", "DECK_WIDTH_MT_052"]
AMBIG = object()

# element number: (name, unit), AASHTO Manual for Bridge Element Inspection (names as in the site)
ELEMENTS = {
    12: ('Reinforced Concrete Deck', 'sq ft'),
    13: ('Prestressed Concrete Deck', 'sq ft'),
    15: ('Prestressed Concrete Top Flange', 'sq ft'),
    16: ('Reinforced Concrete Top Flange', 'sq ft'),
    28: ('Steel Deck with Open Grid', 'sq ft'),
    29: ('Steel Deck with Concrete Filled Grid', 'sq ft'),
    30: ('Steel Deck with Corrugated or Orthotropic Plate', 'sq ft'),
    31: ('Timber Deck', 'sq ft'),
    38: ('Reinforced Concrete Slab', 'sq ft'),
    54: ('Timber Slab', 'sq ft'),
    60: ('Other Deck', 'sq ft'),
    65: ('Other Slab', 'sq ft'),
    102: ('Steel Closed Web/Box Girder', 'ft'),
    104: ('Prestressed Concrete Closed Web/Box Girder', 'ft'),
    105: ('Reinforced Concrete Closed Web/Box Girder', 'ft'),
    106: ('Other Closed Web/Box Girder', 'ft'),
    107: ('Steel Open Girder/Beam', 'ft'),
    109: ('Prestressed Concrete Girder/Beam', 'ft'),
    110: ('Reinforced Concrete Girder/Beam', 'ft'),
    111: ('Timber Girder/Beam', 'ft'),
    112: ('Other Girder/Beam', 'ft'),
    113: ('Steel Stringer', 'ft'),
    115: ('Prestressed Concrete Stringer', 'ft'),
    116: ('Reinforced Concrete Stringer', 'ft'),
    117: ('Timber Stringer', 'ft'),
    118: ('Other Stringer', 'ft'),
    120: ('Steel Truss', 'ft'),
    135: ('Timber Truss', 'ft'),
    136: ('Other Truss', 'ft'),
    141: ('Steel Arch', 'ft'),
    142: ('Other Arch', 'ft'),
    143: ('Prestressed Concrete Arch', 'ft'),
    144: ('Reinforced Concrete Arch', 'ft'),
    145: ('Masonry Arch', 'ft'),
    146: ('Timber Arch', 'ft'),
    147: ('Steel Main Cable', 'ft'),
    148: ('Steel Secondary Cable', 'each'),
    149: ('Other Secondary Cable', 'each'),
    152: ('Steel Floor Beam', 'ft'),
    154: ('Prestressed Concrete Floor Beam', 'ft'),
    155: ('Reinforced Concrete Floor Beam', 'ft'),
    156: ('Timber Floor Beam', 'ft'),
    157: ('Other Floor Beam', 'ft'),
    161: ('Steel Pin and/or Pin and Hanger Assembly', 'each'),
    162: ('Steel Gusset Plate', 'each'),
    202: ('Steel Column', 'each'),
    203: ('Other Column', 'each'),
    204: ('Prestressed Concrete Column', 'each'),
    205: ('Reinforced Concrete Column', 'each'),
    206: ('Timber Column', 'each'),
    207: ('Steel Column Tower/Trestle', 'ft'),
    208: ('Timber Column Tower/Trestle', 'ft'),
    210: ('Reinforced Concrete Pier Wall', 'ft'),
    211: ('Other Pier Wall', 'ft'),
    212: ('Timber Pier Wall', 'ft'),
    213: ('Masonry Pier Wall', 'ft'),
    215: ('Reinforced Concrete Abutment', 'ft'),
    216: ('Timber Abutment', 'ft'),
    217: ('Masonry Abutment', 'ft'),
    218: ('Other Abutment', 'ft'),
    219: ('Steel Abutment', 'ft'),
    220: ('Reinforced Concrete Pile Cap/Footing', 'ft'),
    225: ('Steel Pile', 'each'),
    226: ('Prestressed Concrete Pile', 'each'),
    227: ('Reinforced Concrete Pile', 'each'),
    228: ('Timber Pile', 'each'),
    229: ('Other Pile', 'each'),
    231: ('Steel Pier Cap', 'ft'),
    233: ('Prestressed Concrete Pier Cap', 'ft'),
    234: ('Reinforced Concrete Pier Cap', 'ft'),
    235: ('Timber Pier Cap', 'ft'),
    236: ('Other Pier Cap', 'ft'),
    240: ('Steel Culvert', 'ft'),
    241: ('Reinforced Concrete Culvert', 'ft'),
    242: ('Timber Culvert', 'ft'),
    243: ('Other Culvert', 'ft'),
    244: ('Masonry Culvert', 'ft'),
    245: ('Prestressed Concrete Culvert', 'ft'),
    300: ('Strip Seal Expansion Joint', 'ft'),
    301: ('Pourable Joint Seal', 'ft'),
    302: ('Compression Joint Seal', 'ft'),
    303: ('Assembly Joint with Seal (Modular)', 'ft'),
    304: ('Open Expansion Joint', 'ft'),
    305: ('Assembly Joint without Seal', 'ft'),
    306: ('Other Joint', 'ft'),
    310: ('Elastomeric Bearing', 'each'),
    311: ('Movable Bearing', 'each'),
    312: ('Enclosed/Concealed Bearing', 'each'),
    313: ('Fixed Bearing', 'each'),
    314: ('Pot Bearing', 'each'),
    315: ('Disk Bearing', 'each'),
    316: ('Other Bearing', 'each'),
    330: ('Metal Bridge Railing', 'ft'),
    331: ('Reinforced Concrete Bridge Railing', 'ft'),
    332: ('Timber Bridge Railing', 'ft'),
    333: ('Other Bridge Railing', 'ft'),
    334: ('Masonry Bridge Railing', 'ft'),
    510: ('Wearing Surfaces', 'sq ft'),
    515: ('Steel Protective Coating', 'sq ft'),
    521: ('Concrete Protective Coating', 'sq ft'),
}


def num(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


def round2(v):
    """Round half away from zero to 2 decimals (as the database's round() in nbi_inventory.py)."""
    return math.copysign(math.floor(abs(v) * 100 + 0.5), v) / 100


def inventory(path, yr):
    """{structure number key: (year built, deck area sq ft)} for one state file of one year."""
    raw, norm = {}, {}
    if not path:
        return raw, norm
    with open(path, encoding="latin-1", newline="") as f:
        lines = f.read().lstrip("﻿").splitlines()
    header = [h.strip().strip("'").upper() for h in lines[0].split(",")]
    idx = [header.index(x) for x in INV_WANT]
    for line in lines[1:]:
        if not line.strip():
            continue
        r = next(csv.reader([line], quotechar="'"))
        if len(r) != len(header):
            r = _split_tolerant(line)
            if len(r) != len(header):
                continue
        sn, yb, ln, wd = (r[i].strip() for i in idx)
        yb = int(yb) if re.fullmatch(r"\d{4}", yb) and 1700 <= int(yb) <= yr else None
        ln, wd = num(ln), num(wd)
        area = round2(ln * wd) * SQFT_PER_M2 if ln is not None and wd is not None and ln > 0 and wd >= 0 else None
        k = sn.replace(" ", "").upper()
        raw[k] = (yb, area)
        n = k.lstrip("0")
        norm[n] = AMBIG if n in norm and norm[n] != (yb, area) else (yb, area)
    return raw, norm


def records(path):
    """Yield one dict per <FHWAED> record (tag names upper case) from a zip or an XML file."""
    def parse(fh):
        rec = root = None
        for ev, el in ET.iterparse(fh, events=("start", "end")):
            if root is None:
                root = el
            tag = el.tag.rsplit("}", 1)[-1].upper()
            if ev == "start" and tag == "FHWAED":
                rec = {}
            elif ev == "end":
                if tag == "FHWAED":
                    yield rec
                    rec = None
                    root.clear()  # drop finished records, hence memory stays flat on large states
                elif rec is not None:
                    rec[tag] = (el.text or "").strip()
    if path.lower().endswith(".zip"):
        with zipfile.ZipFile(path) as z:
            for name in sorted(n for n in z.namelist() if n.lower().endswith(".xml")):
                with z.open(name) as fh:
                    yield from parse(fh)
    else:
        with open(path, "rb") as fh:
            yield from parse(fh)


def find_inventory(inv_dir, yr, st):
    hits = glob.glob(os.path.join(inv_dir, str(yr), f"{st}{yr % 100:02d}.txt")) or \
           [p for p in glob.glob(os.path.join(inv_dir, str(yr), "*")) if os.path.basename(p).upper() == f"{st}{yr % 100:02d}.TXT"]
    return hits[0] if hits else None


def main(el_dir, inv_dir, out_dir):
    files = {}
    for p in sorted(glob.glob(os.path.join(el_dir, "**", "*_ElementData.*"), recursive=True)):
        m = FILE.search(os.path.basename(p))
        if m:
            files.setdefault(m.group(2).upper(), {}).setdefault(int(m.group(1)), p)
    if not files:
        raise SystemExit(f"no <year><ST>_ElementData.zip files found under {el_dir}")
    total = {"rows": 0, "matched": 0, "defects": 0, "bad": 0, "no_inv": []}
    for st in sorted(files):
        os.makedirs(os.path.join(out_dir, st), exist_ok=True)
        rows = matched = 0
        with open(os.path.join(out_dir, st, "bridge_element_yearly.csv"), "w", newline="", encoding="utf-8") as fo:
            w = csv.writer(fo)
            w.writerow(COLUMNS)
            for yr, path in sorted(files[st].items()):
                inv_path = find_inventory(inv_dir, yr, st)
                if not inv_path:
                    total["no_inv"].append(f"{st} {yr}")
                raw, norm = inventory(inv_path, yr)
                for r in records(path):
                    en = r.get("EN", "")
                    if not en.isdigit():
                        total["bad"] += 1
                        continue
                    if int(en) >= 1000:
                        total["defects"] += 1
                        continue
                    fips = r.get("STATE", "")
                    fips = fips[:2] if len(fips) == 3 else fips
                    code = POSTAL.get(int(fips), st) if fips.isdigit() else st
                    sn = r.get("STRUCNUM", "")
                    name, unit = ELEMENTS.get(int(en), (f"Unknown element (EN {int(en)})", ""))
                    q = [r.get(k, "") for k in ("TOTALQTY", "CS1", "CS2", "CS3", "CS4")]
                    v = [num(x) for x in q]
                    qc = "" if None in v else ("ok" if abs(sum(v[1:]) - v[0]) < 1e-6 else "mismatch")
                    k = sn.replace(" ", "").upper()
                    hit = raw.get(k) or norm.get(k.lstrip("0"))
                    yb, area = hit if hit and hit is not AMBIG else (None, None)
                    if hit and hit is not AMBIG:
                        matched += 1
                    w.writerow([code, sn, int(en), r.get("EPN", ""), name, unit, yr, *q, qc,
                                "" if yb is None else yr - yb, "" if area is None else repr(area)])
                    rows += 1
        total["rows"] += rows
        total["matched"] += matched
        print(f"{st}: {rows:,} element records from {len(files[st])} years, "
              f"{100 * matched / rows if rows else 0:.1f}% matched to the inventory")
    print(f"\n{total['rows']:,} element records in {len(files)} states -> {out_dir}"
          f" ({100 * total['matched'] / max(total['rows'], 1):.1f}% matched to the inventory)")
    if total["defects"] or total["bad"]:
        print(f"skipped: {total['defects']:,} defect records, {total['bad']:,} records with no valid element number")
    if total["no_inv"]:
        print("no inventory file (age & deck area left to prepare_nbi.py): " + ", ".join(total["no_inv"]))


if __name__ == "__main__":
    if len(sys.argv) != 4:
        raise SystemExit(__doc__)
    main(*sys.argv[1:])
