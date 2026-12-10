"""Platts Data tab: the grade-model pull (crude grades, yields & netbacks,
freight, products, benchmarks) and the World Refinery Database (refinery
configurations, unit capacity, crude slate, product yields, margins), kept
up to date from the SPGCI API in a background thread and stored on disk.

Licensed Platts data: files live on the server volume only (never in git).
"""
import collections
import concurrent.futures as _cf
import json
import os
import re
import threading
import time
import traceback
from datetime import date, datetime, timedelta

import pandas as pd

DIR = os.environ.get("PLATTS_DATA_DIR") or ("/data/platts" if os.path.isdir("/data") else os.path.join(os.path.dirname(__file__), "..", "data", "platts"))
HIST_DAYS = 400
GRADE_INC_EVERY = 2 * 3600
GRADE_FULL_EVERY = 7 * 86400
WRD_FULL_EVERY = 7 * 86400
WRD_MARGIN_EVERY = 6 * 3600
WRD = "/odata/refinery-data/v2.2/"

_state = {"grade": {"running": False, "error": None, "step": None}, "wrd": {"running": False, "error": None, "step": None}}
_mem = {}
_mem_lock = threading.Lock()


def _p(*a):
    return os.path.join(DIR, *a)


def _meta():
    try:
        with open(_p("meta.json")) as f:
            return json.load(f)
    except Exception:
        return {}


def _save_meta(**kw):
    m = _meta()
    m.update(kw)
    tmp = _p("meta.json.tmp")
    with open(tmp, "w") as f:
        json.dump(m, f)
    os.replace(tmp, _p("meta.json"))


def _now():
    return datetime.utcnow().replace(microsecond=0).isoformat() + "Z"


def _g(get, path, params, tries=3):
    err = None
    for i in range(tries):
        try:
            return get(path, params)
        except Exception as e:  # noqa: BLE001
            err = e
            time.sleep(2 * (i + 1))
    raise err


def _put(name, df):
    tmp = _p(name + ".parquet.tmp")
    df.to_parquet(tmp, index=False)
    os.replace(tmp, _p(name + ".parquet"))
    with _mem_lock:
        _mem.pop(name, None)


def load(name, cache=True):
    f = _p(name + ".parquet")
    if not os.path.exists(f):
        return None
    mt = os.path.getmtime(f)
    with _mem_lock:
        hit = _mem.get(name)
        if hit and hit[0] == mt:
            return hit[1]
    df = pd.read_parquet(f)
    if cache:
        with _mem_lock:
            _mem[name] = (mt, df)
    return df


def _xlsx(path, sheets):
    """Write sheets [(name, DataFrame)] with openpyxl write-only mode (low memory)."""
    from openpyxl import Workbook
    wb = Workbook(write_only=True)
    for name, df in sheets:
        ws = wb.create_sheet(name[:31])
        ws.append([str(c) for c in df.columns])
        for row in df.itertuples(index=False, name=None):
            ws.append([None if (v is None or (isinstance(v, float) and v != v)) else (v.item() if hasattr(v, "item") else (v.isoformat()[:10] if hasattr(v, "isoformat") else v)) for v in row])
    tmp = path + ".tmp"
    wb.save(tmp)
    os.replace(tmp, path)


# ─────────────────────────── grade model ───────────────────────────

def _symbol_map():
    M = []

    def a(b, req, typ, bm, sym):
        M.append(dict(block=b, requested=req, type=typ, benchmark=bm, symbol=sym))
    ns = [("Forties", "PCADJ00", "AAGWZ00", "North Sea Dated strip"), ("Brent (BNB)", "AAVJA00", "AAVJB00", "North Sea Dated strip"),
          ("Ekofisk", "PCADI00", "AAGXB00", "North Sea Dated strip"), ("Oseberg", "PCAEU00", "AAGXF00", "North Sea Dated strip"),
          ("Troll", "AAWEX00", "AAWEY00", "North Sea Dated strip"), ("Johan Sverdrup", "AJSVA00", "AJSVB00", "North Sea Dated strip"),
          ("WTI Midland CIF Rotterdam", "WMCRD00", "WMCRB00", "Forward Dated Brent")]
    usg = [("WTI MEH", "AAYRG00", "AAYRH00", "WTI Mo01"), ("WTI FOB USGC", "AAYBA00", "AWTUA00", "Dated Brent strip"),
           ("Mars", "AAMBR00", "AAGWH00", "WTI Mo01"), ("LLS", "PCABN00", "AAGWN00", "WTI Mo01")]
    waf = [("Bonny Light", "PCAIC00", "AAGXL00", "WAF Dated strip"), ("Qua Iboe", "PCAID00", "AAGXN00", "WAF Dated strip"),
           ("Forcados", "PCABC00", "AAGXP00", "WAF Dated strip"), ("Agbami", "AAQZB00", "AAQZC00", "WAF Dated strip"),
           ("Girassol", "AASNL00", "AASJD00", "Angola Dated strip"), ("Cabinda", "PCAFD00", "AAGXT00", "Angola Dated strip"),
           ("Doba", "AAXUU00", "AAXUV00", "Dated Brent"), ("Liza FOB Guyana", "ALIZA00", "ALIZB00", "LatAm Dated Brent strip"),
           ("Liza CFR Rotterdam", "LCRFB00", "LCRFA00", "Forward Dated Brent"), ("Unity Gold", "AUNIA00", "AUNID00", "LatAm Dated Brent strip"),
           ("Payara Gold", "AYARA00", "AYARB00", "LatAm Dated Brent strip")]
    med = [("Azeri Light CIF Augusta", "AAGZX00", "AAHPM00", "BTC Dated strip"), ("Azeri Light FOB Ceyhan (Suezmax)", "AAUFM00", "AAUFN00", "BTC Dated strip"),
           ("Azeri Light FOB Ceyhan (Aframax)", "AAUFK00", "AAUFL00", "BTC Dated strip"), ("CPC Blend CIF Augusta", "AAGZU00", "AAHPL00", "CPC Dated strip"),
           ("Saharan Blend", "AAGZY00", "AAHPN00", "BTC Dated strip"), ("Es Sider", "PCACO00", "AAGYH00", "BTC Dated strip")]
    me = [("Murban", "AAKNL00", "AARBZ00", "Dubai"), ("Upper Zakum", "AAOUQ00", "DBDUZ00", "Dubai"), ("Umm Lulu", "AUFAA00", "DBDUL00", "Dubai"),
          ("Das Blend", "AAXOF00", "DBDDS00", "Dubai"), ("Basrah Medium", "BSMAM01", "BSMBM01", "Basrah Medium OSP"), ("Basrah Heavy", "AALZC00", "AALZJ00", "Basrah Heavy OSP")]
    oth = [("Napo", "AAMCA00", "AAXBI00", "LatAm Dated Brent strip"), ("Oriente", "PCADE00", "AAXBH00", "LatAm Dated Brent strip"),
           ("Canadian heavy (Cold Lake FOB Westridge)", "ATMXA00", "ATMXB00", "ICE Brent CMA"), ("Canadian heavy (Dilbit FOB Westridge)", "ATMXE00", "ATMXF00", "ICE Brent CMA"),
           ("ESPO", "AARWF00", "AASEU00", "Dubai Mo01")]
    for blk, lst in [("2 Crude - North Sea", ns), ("2 Crude - US Gulf", usg), ("2 Crude - WAF/Guyana", waf), ("2 Crude - Med/Caspian", med),
                     ("2 Crude - Middle East", me), ("2 Crude - Others", oth)]:
        for req, o, d, bm in lst:
            a(blk, req, "outright", "", o)
            a(blk, req, "differential", bm, d)
    a("2 Crude - US Gulf", "WTI FOB USGC", "differential", "WTI MEH", "ADECD00")
    a("2 Crude - Others", "Napo", "differential", "LatAm WTI strip", "AAMCD00")
    a("2 Crude - Others", "Oriente", "differential", "LatAm WTI strip", "PCAGU00")
    a("2 Crude - Others", "Canadian heavy (Cold Lake FOB Westridge)", "differential", "Dubai CMA", "ATMXI00")
    a("2 Crude - Others", "Maya (Pemex formula, Americas; no market assessment)", "outright", "", "AAVLO00")
    for req, s in [("North Sea-Continent Aframax 80kt", "TDACD00"), ("WAF-Continent Suezmax 130kt", "TDACR00"), ("WAF-Far East VLCC 260kt", "TDACN00"),
                   ("USGC-Continent Aframax 70kt", "TDUCF00"), ("USGC-Continent VLCC 270kt", "DTGCB00"), ("USGC-China VLCC 270kt", "TDUCA00"),
                   ("AG-China VLCC 270kt", "AASLC00"), ("AG-Continent VLCC 280kt", "TDAAE00"), ("Black Sea-Med Suezmax 135kt", "TDADL00"),
                   ("Cross-Med Aframax (Ceyhan-Med 80kt)", "TDABL00"), ("Cross-Med Aframax (Libya-Med 80kt)", "TDLMA00"), ("Med-Far East Suezmax 130kt", "DMFEA00"),
                   ("Vancouver-Far East Aframax 80kt", "TVBCB00"), ("Kozmino-North China Aframax 100kt", "TDDKA00")]:
        a("3 Freight", req, "freight $/mt", "", s)
    for req, s in [("NWE Propane", "PMABA00"), ("NWE Naphtha", "PAAAL00"), ("NWE Eurobob", "AAQZV00"), ("NWE Jet", "PJAAU00"), ("NWE Diesel 10ppm", "AAVBG00"),
                   ("NWE Fuel oil 3.5%", "PUABC00"), ("NWE Marine fuel 0.5%", "PUMFD00"), ("Asia Propane CFR N Asia", "AAVAK00"), ("Naphtha C+F Japan", "PAAAD00"),
                   ("Singapore Gasoline 92", "PGAEY00"), ("Singapore Jet kero", "PJABF00"), ("Singapore Gasoil 10ppm", "AAOVC00"), ("Singapore HSFO 380", "PPXDK00"),
                   ("Singapore Marine fuel 0.5%", "AMFSA00")]:
        a("4 Products", req, "product", "", s)
    for req, s in [("Dated Brent", "PCAAS00"), ("North Sea Dated strip", "AAKWH00"), ("Dubai Mo01", "PCAAT00"), ("Oman Mo01", "PCABS00")]:
        a("5 Benchmarks", req, "benchmark", "", s)
    return M


_YN = re.compile(r'^(.+?) (NWE|Med|USGC|Singapore|USAC|USWC|Midwest|ARA) (Cracking|Coking|Hydroskimming)? ?(Yield|Netback Margin|Netback|Margin|Freight)( \$/b)?( \(Platts\))?$')
_KIND = {"Yield": "yield (gross product worth)", "Netback": "netback", "Netback Margin": "netback margin", "Margin": "netback margin", "Freight": "freight to refinery"}


def _ref_all(get, params):
    out, pg = [], 1
    while True:
        j = _g(get, "/market-data/reference-data/v3/search", {**params, "pageSize": 1000, "page": pg})
        out += j.get("results", [])
        if pg >= int((j.get("metadata") or {}).get("total_pages") or 1):
            return out
        pg += 1


def _yields_netbacks(get, have):
    yn = {}
    qs = ["Cracking Yield", "Cracking Netback", "Coking Yield", "Coking Netback", "Netback Margin", "Cracking Margin", "Coking Margin", "Freight", "Platts Yield", "Platts Netback"]
    with _cf.ThreadPoolExecutor(6) as ex:
        for res in ex.map(lambda q: _ref_all(get, {"q": q}), qs):
            for x in res:
                if x.get("assessment_frequency") != "Daily (weekday)":
                    continue
                m = _YN.match(x.get("description", ""))
                if m:
                    yn[x["symbol"]] = m
    rows = []
    for s, m in sorted(yn.items(), key=lambda t: (t[1].group(1), t[1].group(2), t[1].group(4))):
        if s not in have:
            rows.append(dict(block="1 Yields & netbacks", requested=f"{m.group(1)} | {m.group(2)} {m.group(3) or ''}".strip(),
                             type=_KIND[m.group(4)], benchmark=m.group(2), symbol=s, grade=m.group(1), centre=m.group(2), process=m.group(3) or ""))
    return rows


def _hist(get, syms, start, bate):
    q = ",".join(f'"{s}"' for s in syms)
    f = f'symbol IN ({q}) AND assessDate >= "{start}"' + (' AND bate:"c"' if bate else "")
    out, pg = collections.defaultdict(list), 1
    while True:
        j = _g(get, "/market-data/v3/value/history/symbol", {"filter": f, "pageSize": 10000, "page": pg})
        for r in j.get("results", []):
            for d in r.get("data", []):
                out[r["symbol"]].append(d)
        if pg >= int((j.get("metadata") or {}).get("totalPages") or 1):
            return out
        pg += 1


def _pull_values(get, syms, start):
    H = {}
    with _cf.ThreadPoolExecutor(6) as ex:
        for o in ex.map(lambda b: _hist(get, b, start, True), [syms[i:i + 10] for i in range(0, len(syms), 10)]):
            H.update(o)
    miss = [s for s in syms if s not in H]
    if miss:
        with _cf.ThreadPoolExecutor(6) as ex:
            for o in ex.map(lambda b: _hist(get, b, start, False), [miss[i:i + 10] for i in range(0, len(miss), 10)]):
                H.update(o)
    rows = []
    for s, ds in H.items():
        byd = collections.defaultdict(dict)
        for d in ds:
            if d.get("value") is None or not d.get("assessDate"):
                continue
            byd[d["assessDate"][:10]][d.get("bate")] = float(d["value"])
        for day, bv in byd.items():
            if "c" in bv:
                v, b = bv["c"], "c"
            elif "u" in bv:
                v, b = bv["u"], "u"
            elif "h" in bv and "l" in bv:
                v, b = (bv["h"] + bv["l"]) / 2, "mid(h,l)"
            else:
                b = next(iter(bv))
                v = bv[b]
            rows.append((s, day, v, b))
    return pd.DataFrame(rows, columns=["symbol", "date", "value", "bate"])


def _unit(u):
    return {"BBL": "$/bbl", "MT": "$/mt", "WSC": "WS"}.get(u or "", u or "")


def grade_full(get):
    os.makedirs(DIR, exist_ok=True)
    DS = "grade"
    _step(DS, "enumerating symbols")
    M = _symbol_map()
    M += _yields_netbacks(get, {r["symbol"] for r in M})
    syms = list(dict.fromkeys(r["symbol"] for r in M))
    _step(DS, f"reference data for {len(syms)} symbols")
    ref = {}
    with _cf.ThreadPoolExecutor(6) as ex:
        bs = [syms[i:i + 100] for i in range(0, len(syms), 100)]
        for res in ex.map(lambda b: _g(get, "/market-data/reference-data/v3/search", {"filter": "symbol IN (" + ",".join(f'"{s}"' for s in b) + ")", "pageSize": 1000}).get("results", []), bs):
            for x in res:
                ref[x["symbol"]] = x
    mp = pd.DataFrame(M)
    for c in ("grade", "centre", "process"):
        if c not in mp:
            mp[c] = ""
    mp = mp.fillna("")
    mp["description"] = mp.symbol.map(lambda s: (ref.get(s) or {}).get("description", ""))
    mp["unit"] = mp.symbol.map(lambda s: _unit((ref.get(s) or {}).get("uom")))
    mp["currency"] = mp.symbol.map(lambda s: (ref.get(s) or {}).get("currency", ""))
    mp["api_gravity"] = pd.to_numeric(mp.symbol.map(lambda s: (ref.get(s) or {}).get("api_gravity")), errors="coerce")
    mp["sulfur_pct"] = pd.to_numeric(mp.symbol.map(lambda s: (ref.get(s) or {}).get("sulfur")), errors="coerce")
    mp["in_reference"] = mp.symbol.isin(ref.keys())
    _step(DS, f"{HIST_DAYS}-day history for {len(syms)} symbols")
    start = (date.today() - timedelta(days=HIST_DAYS)).isoformat()
    vals = _pull_values(get, syms, start)
    _put("grade_map", mp)
    _put("grade_values", vals.sort_values(["symbol", "date"]).reset_index(drop=True))
    _save_meta(grade_full=_now(), grade_inc=_now(), grade_full_ts=time.time(), grade_inc_ts=time.time())
    grade_export()


def grade_incremental(get):
    mp, old = load("grade_map"), load("grade_values")
    if mp is None or old is None:
        return grade_full(get)
    _step("grade", "latest closes")
    start = (date.today() - timedelta(days=10)).isoformat()
    syms = list(dict.fromkeys(mp.symbol))
    new = _pull_values(get, syms, start)
    cut = (date.today() - timedelta(days=HIST_DAYS)).isoformat()
    allv = pd.concat([old, new]).drop_duplicates(["symbol", "date"], keep="last")
    allv = allv[allv.date >= cut].sort_values(["symbol", "date"]).reset_index(drop=True)
    changed = len(allv) != len(old) or not allv.tail(2000).equals(old.tail(2000))
    _put("grade_values", allv)
    _save_meta(grade_inc=_now(), grade_inc_ts=time.time())
    if changed or not os.path.exists(_p("platts_grade_model.xlsx")):
        grade_export()


GRADE_NOTES = [
    ("Source", "S&P Global Platts market data API, daily close (bate c; u where Platts publishes only u). Licensed: internal use only."),
    ("Brent", "Platts has no standalone 'Brent Blend FOB' grade; Brent is BNB (Brent Ninian Blend) FOB North Sea, AAVJA00/AAVJB00."),
    ("Maya", "No Platts market assessment; Pemex Maya formula (Americas) AAVLO00. Maya USGC coking yield/netback is in block 1."),
    ("Ecuador-Far East freight", "No Platts dirty-tanker route from Ecuador/WCSA."),
    ("Gulf-Continent freight", "VLCC 280kt (TDAAE00); no Suezmax AG-UKC $/mt route."),
    ("Cross-Med freight", "Platts quotes cross-Med by load port; Ceyhan-Med and Libya-Med 80kt both given."),
    ("Yields", "Platts 'Cracking/Coking Yield' = $/bbl gross product worth per grade and refining centre, not % splits. Netback = yield minus freight; netback margin = netback minus crude price."),
    ("Refining centres", "NWE = Rotterdam, Med = Augusta, plus USGC, Singapore, USAC, USWC, Midwest."),
]


def grade_tables():
    mp, v = load("grade_map"), load("grade_values")
    if mp is None or v is None:
        return None
    info = mp.drop_duplicates("symbol").set_index("symbol")
    data = v.merge(info[["description", "unit", "currency", "block", "type"]], left_on="symbol", right_index=True, how="left")
    data = data[["symbol", "description", "date", "value", "unit", "currency", "block", "type", "bate"]].sort_values(["block", "symbol", "date"])
    st = stats(v)
    cov = mp.merge(st, on="symbol", how="left")
    cov["status"] = cov.apply(lambda r: "ok" if pd.notna(r.get("last_date")) and (date.today() - date.fromisoformat(r["last_date"])).days <= 7
                              else ("stale (>7d)" if pd.notna(r.get("last_date")) else ("no data returned (likely not entitled)" if r["in_reference"] else "not found in reference")), axis=1)
    q = cov[cov.block.str.startswith("2")].drop_duplicates("requested")[["block", "requested", "symbol", "description", "api_gravity", "sulfur_pct"]]
    return data, cov, q


def stats(v):
    rows = []
    cut = (date.today() - timedelta(days=366)).isoformat()
    for s, g in v.groupby("symbol", sort=False):
        g = g.sort_values("date")
        ds, vs = g.date.tolist(), g.value.tolist()
        last, ld = vs[-1], ds[-1]
        yr = [x for d, x in zip(ds, vs) if d >= cut]

        def back(n):
            t = (date.fromisoformat(ld) - timedelta(days=n)).isoformat()
            xs = [x for d, x in zip(ds, vs) if d <= t]
            return None if not xs else last - xs[-1]
        mu = sum(yr) / len(yr) if yr else None
        sd = (sum((x - mu) ** 2 for x in yr) / (len(yr) - 1)) ** 0.5 if len(yr) > 2 else None
        rows.append(dict(symbol=s, last_date=ld, last_value=last, dod=last - vs[-2] if len(vs) > 1 else None, wow=back(7), mom=back(30),
                         lo_1y=min(yr) if yr else None, hi_1y=max(yr) if yr else None, avg_1y=mu,
                         z_1y=(last - mu) / sd if sd else None,
                         pct_1y=round(100 * sum(x <= last for x in yr) / len(yr)) if yr else None, days=len(vs)))
    return pd.DataFrame(rows, columns=["symbol", "last_date", "last_value", "dod", "wow", "mom", "lo_1y", "hi_1y", "avg_1y", "z_1y", "pct_1y", "days"])


def grade_export():
    t = grade_tables()
    if not t:
        return
    data, cov, q = t
    _step("grade", "writing Excel/CSV")
    cols = ["block", "requested", "type", "benchmark", "symbol", "description", "unit", "currency", "api_gravity", "sulfur_pct", "last_date", "last_value", "dod", "wow", "mom", "lo_1y", "hi_1y", "z_1y", "pct_1y", "days", "status"]
    _xlsx(_p("platts_grade_model.xlsx"), [("DATA", data), ("COVERAGE", cov[cols]), ("QUALITY", q), ("NOTES", pd.DataFrame(GRADE_NOTES, columns=["item", "note"]))])
    tmp = _p("platts_grade_model.csv.tmp")
    data.to_csv(tmp, index=False)
    os.replace(tmp, _p("platts_grade_model.csv"))
    _save_meta(grade_export=_now())


# ─────────────────────── World Refinery Database ───────────────────────

def _odata(get, ep, extra=None, ps=1000, keep=None):
    """Pull an OData collection page by page into a DataFrame (stable order by Year filter where present)."""
    j = _g(get, WRD + ep, {"pageSize": ps, "$count": "true", **(extra or {})})
    n = int(j.get("@odata.count") or len(j.get("value", [])))
    frames = [pd.json_normalize(j.get("value", []))]

    def pg(s):
        return pd.json_normalize(_g(get, WRD + ep, {"pageSize": ps, "$skip": s, **(extra or {})}).get("value", []))
    with _cf.ThreadPoolExecutor(6) as ex:
        frames += list(ex.map(pg, range(ps, n, ps)))
    df = pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()
    if keep is not None and len(df):
        df = df[[c for c in keep if c in df.columns]]
    return df, n


def _odata_by_year(get, ep, keep, y0=1980, y1=None):
    y1 = y1 or date.today().year + 16
    j = _g(get, WRD + ep, {"pageSize": 1, "$count": "true"})
    total = int(j.get("@odata.count") or 0)

    def yr(y):
        df, _ = _odata(get, ep, {"$filter": f"Year eq {y}", "$orderby": "RefineryId,ProcessUnitId,OwnerId"}, keep=keep)
        return df
    with _cf.ThreadPoolExecutor(3) as ex:
        frames = [f for f in ex.map(yr, range(y0, y1 + 1)) if len(f)]
    df = pd.concat(frames, ignore_index=True).drop_duplicates()
    return df, total


UNIT_GROUPS = {
    "CDU": ["Atmos Distillation", "Condensate Splitter"], "VDU": ["Vac Distillation"],
    "FCC": ["Fluid Cat Cracking", "Resid Cat Cracking", "High Olefin FCC", "Other Cat Cracking"],
    "Hydrocracking": ["Dist Hydrocracking", "Resid Hydrocracking", "Hydrocracking - Other"],
    "Coking": ["Delayed Coking", "Fluid Coking", "Flexicoking"], "Visbreaking/Thermal": ["Visbreaking", "Thermal Cracking"],
    "Reforming": ["Cat Reform Cyclic", "Cat Reform Semi-Regen", "Cat Reform Continuous Regen", "Cat Reform Other"],
    "Alkylation": ["Alkylation - Sulfuric Acid", "Alkylation-HF", "Alkylation - Other"], "Isomerization": ["C4 Isomerization", "C5/C6 Isomerization"],
    "Resid desulph": ["Resid Desulphurization"], "VGO HDT": ["Vacuum Gasoil HDT", "Other Heavy Gasoil HDT"],
    "Diesel/ULSD HDT": ["Distillate Hydrotreating", "ULSD HDT"], "Kero/Jet HDT": ["Kero/Jet HDT"], "Naphtha HDT": ["Naphtha Hydrotreating", "Cat Reformer Feed HDT"],
    "Deasphalting": ["Propane Deasphalting", "Other Deasphalting"], "Aromatics BTX": ["Aromatics - BTX"],
    "Lubes": ["Lube Oil Plant", "Paraffinic Base Oil Group I", "Paraffinic Base Oil Group II", "Paraffinic Base Oil Group III", "Naphthenic Base Oil"],
    "Asphalt": ["Asphalt Plant"], "Sulfur rec (kt/d)": ["Sulfur Rec (000 mT/D)"],
    "Hydrogen (MMscf/d)": ["Hydrogen Methane Reforming (MMSF/D)", "Hydrogen Naphtha Reforming (MMSF/D)", "Hydrogen Other (MMSF/D)", "Renewable Hydrogen (MMSF/D)"],
}
SLATE = ["Light Sweet", "Light Sour", "Medium Sweet", "Medium Sour", "Heavy Sweet", "Heavy Sour"]
PRODS = ["LPG", "Naphtha", "Gasoline", "Kero/Jet", "Gasoil/Diesel", "Heavy Fuel Oil"]
VOLK = ["Year", "Quarter", "RefineryId", "OwnerId", "ProcessUnitId", "CapacityStatusId", "Mbcd"]


def wrd_full(get):
    os.makedirs(DIR, exist_ok=True)
    DS = "wrd"
    counts = {}
    _step(DS, "reference tables")
    for ep in ["configurations", "marginTypes", "CapacityStatuses", "Regions", "ProcessUnits", "Countries", "Owners", "Operators"]:
        df, n = _odata(get, ep)
        _put("wrd_" + ep, df)
        counts[ep] = n
    _step(DS, "refineries")
    df, n = _odata(get, "Refineries", {"$expand": "*"})
    _put("wrd_Refineries", df)
    counts["Refineries"] = n
    _step(DS, "ownership")
    df, n = _odata(get, "ownership", keep=["Year", "Quarter", "RefineryId", "OwnerId", "PercentShare"])
    _put("wrd_ownership", df)
    counts["ownership"] = n
    _step(DS, "capacity")
    df, n = _odata_by_year(get, "capacity", ["Year", "Quarter", "CapacityId", "RefineryId", "OwnerId", "ProcessUnitId", "CapacityStatusId", "OwnerPercentShare", "Mbcd", "Mbsd", "Mmtcy"])
    _put("wrd_capacity", df)
    counts["capacity"] = n
    for ep in ["runs", "yields"]:
        _step(DS, "crude slate" if ep == "runs" else "product yields")
        df, n = _odata_by_year(get, ep, VOLK, 2000, date.today().year + 1)
        _put("wrd_" + ep, df)
        counts[ep] = n
    _step(DS, "crude quality (reference metadata)")
    cr = pd.DataFrame(_ref_all(get, {"filter": 'commodity:"Crude oil"'}))
    keep = [c for c in ["symbol", "description", "commodity_grade", "delivery_region", "api_gravity", "sulfur", "density"] if c in cr.columns]
    _put("wrd_crude_ref", cr[keep] if len(cr) else pd.DataFrame(columns=keep))
    counts["crude_reference_symbols"] = len(cr)
    _save_meta(wrd_full=_now(), wrd_full_ts=time.time(), wrd_counts=counts)
    wrd_margins(get)


def wrd_margins(get):
    _step("wrd", "margins")
    df, n = _odata(get, "margins", {"$orderby": "Date,MarginTypeId"}, keep=["Date", "MarginTypeId", "Margin"])
    df = df.drop_duplicates()
    _put("wrd_margins", df)
    m = _meta()
    c = m.get("wrd_counts") or {}
    c["margins"] = n
    _save_meta(wrd_margin=_now(), wrd_margin_ts=time.time(), wrd_counts=c)
    wrd_build()


def _now_yq():
    t = date.today()
    return t.year, (t.month - 1) // 3 + 1


def wrd_build():
    _step("wrd", "building tables")

    def R(name):
        return load(name, cache=False)
    if R("wrd_capacity") is None:
        return
    pu = R("wrd_ProcessUnits").rename(columns={"Id": "ProcessUnitId", "Name": "unit"})
    stt = R("wrd_CapacityStatuses").rename(columns={"Id": "CapacityStatusId", "Name": "status"})
    ow = R("wrd_Owners").rename(columns={"Id": "OwnerId", "Name": "owner"})
    ref = R("wrd_Refineries").rename(columns={"Id": "RefineryId", "Name": "refinery", "Country.Name": "country", "Region.Name": "region", "PADD.Name": "padd",
                                               "City.Name": "city", "State.Name": "state", "Configuration.Name": "configuration", "Operator.Name": "operator",
                                               "Latitude": "lat", "Longitude": "lon"})
    for c in ["padd", "state", "city", "operator", "configuration", "region", "country"]:
        if c not in ref:
            ref[c] = None
    ref = ref[["RefineryId", "refinery", "country", "region", "state", "padd", "city", "lat", "lon", "configuration", "operator"]]
    cap = R("wrd_capacity").merge(pu, on="ProcessUnitId", how="left").merge(stt, on="CapacityStatusId", how="left").merge(ow, on="OwnerId", how="left")
    y, q = _now_yq()
    done = (cap.Year * 10 + cap.Quarter) <= y * 10 + q
    oper = cap[done & cap.CapacityStatusId.isin([1, 2, 4])].groupby(["RefineryId", "unit"]).Mbcd.sum()
    fut = cap[~done & cap.CapacityStatusId.isin([2, 4])].groupby(["RefineryId", "unit"]).Mbcd.sum()
    prob = cap[~done & cap.CapacityStatusId.isin([3, 5])].groupby(["RefineryId", "unit"]).Mbcd.sum()
    cl = pd.concat({"operating_kbcd": oper, f"firm_changes_after_{y}Q{q}_kbcd": fut, "probable_or_less_likely_kbcd": prob}, axis=1).fillna(0).round(2).reset_index()
    cl = cl[cl.iloc[:, 2:].abs().sum(axis=1) > 1e-6].merge(ref[["RefineryId", "refinery", "country", "region", "configuration"]], on="RefineryId")
    cl = cl[["RefineryId", "refinery", "country", "region", "configuration", "unit"] + list(cl.columns[2:5])]
    o = oper.reset_index()
    u2g = {u: g for g, us in UNIT_GROUPS.items() for u in us}
    o["grp"] = o.unit.map(u2g)
    wide = o.dropna(subset=["grp"]).pivot_table(index="RefineryId", columns="grp", values="Mbcd", aggfunc="sum").round(1)
    wide = wide[[g for g in UNIT_GROUPS if g in wide.columns]]
    if "CDU" in wide:
        for g, lab in [("VDU", "VDU/CDU"), ("FCC", "FCC/CDU"), ("Hydrocracking", "HCK/CDU"), ("Coking", "Coker/CDU"), ("Reforming", "Reformer/CDU")]:
            if g in wide:
                wide[lab + " %"] = (wide[g] / wide["CDU"].where(wide["CDU"] > 0) * 100).round(1)
    runs = R("wrd_runs").merge(pu, on="ProcessUnitId")
    yl = R("wrd_yields").merge(pu, on="ProcessUnitId")
    ly = int(runs.Year.max()) if len(runs) else None
    REF = ref.set_index("RefineryId").join(wide, how="left")
    if ly:
        sl = runs[runs.Year == ly].pivot_table(index="RefineryId", columns="unit", values="Mbcd", aggfunc="sum")
        tot = sl.get("Total Slate")
        add = pd.DataFrame(index=sl.index)
        for k in SLATE:
            if k in sl and tot is not None:
                add[f"slate {k} %"] = (sl[k] / tot.where(tot > 0) * 100).round(1)
        if tot is not None:
            add[f"crude run {ly} kb/d"] = tot.round(1)
        pv = yl[yl.Year == ly].pivot_table(index="RefineryId", columns="unit", values="Mbcd", aggfunc="sum")
        tp = pv.get("Total Production")
        for k in PRODS:
            if k in pv and tp is not None:
                add[f"yield {k} %"] = (pv[k] / tp.where(tp > 0) * 100).round(1)
        REF = REF.join(add, how="left")
    REF = REF.reset_index().sort_values(["region", "country", "refinery"])

    def wide_year(d):
        w = d.pivot_table(index=["RefineryId", "Year"], columns="unit", values="Mbcd", aggfunc="sum").round(2).reset_index()
        return ref[["RefineryId", "refinery", "country", "region", "configuration"]].merge(w, on="RefineryId")
    SL = wide_year(runs)
    SL = SL[[c for c in SL.columns if c not in SLATE + ["Total Slate"]] + [c for c in SLATE + ["Total Slate"] if c in SL.columns]]
    YL = wide_year(yl)
    YL = YL[[c for c in YL.columns if c not in PRODS + ["Total Production"]] + [c for c in PRODS + ["Total Production"] if c in YL.columns]]
    m = R("wrd_margins").merge(R("wrd_marginTypes").rename(columns={"Id": "MarginTypeId", "Name": "margin"}), on="MarginTypeId")
    m["date"] = m.Date.astype(str).str[:10]
    MW = m.pivot_table(index="date", columns="margin", values="Margin", aggfunc="last").round(3).reset_index().sort_values("date")
    own = R("wrd_ownership").merge(ow, on="OwnerId").merge(ref[["RefineryId", "refinery", "country"]], on="RefineryId")
    own = own[(own.Year * 10 + own.Quarter) <= y * 10 + q].sort_values(["Year", "Quarter"]).groupby(["RefineryId", "OwnerId"]).tail(1)
    own = own[own.PercentShare > 0][["RefineryId", "refinery", "country", "owner", "PercentShare", "Year", "Quarter"]]
    ev = cap.merge(ref[["RefineryId", "refinery", "country", "region"]], on="RefineryId", how="left")
    ev = ev[["RefineryId", "refinery", "country", "region", "owner", "OwnerPercentShare", "unit", "status", "Year", "Quarter", "Mbcd", "Mbsd", "Mmtcy"]].sort_values(["refinery", "unit", "Year", "Quarter"])
    cq = R("wrd_crude_ref")
    if cq is not None and len(cq) and "api_gravity" in cq:
        cq = cq.copy()
        cq["api_gravity"] = pd.to_numeric(cq.api_gravity, errors="coerce")
        cq["sulfur"] = pd.to_numeric(cq.get("sulfur"), errors="coerce")
        cq = cq.dropna(subset=["api_gravity"])
        CQ = cq.groupby("commodity_grade").agg(api_gravity=("api_gravity", "median"), sulfur_pct=("sulfur", "median"), density=("density", "first"),
                                               regions=("delivery_region", lambda s: ", ".join(sorted(set(map(str, s.dropna())))[:6])),
                                               n_symbols=("symbol", "count"), example_symbol=("symbol", "first"), example_description=("description", "first")).reset_index()
        CQ.insert(0, "grade", CQ.commodity_grade.str.replace("Platts - Crude Oil - ", "", regex=False))
        CQ = CQ.sort_values("grade")
    else:
        CQ = pd.DataFrame(columns=["grade"])
    notes = pd.DataFrame({"note": [
        f"Source: S&P Global Platts World Refinery Database (WRD) API, odata/refinery-data/v2.2, refreshed {_now()}. Licensed: internal use only.",
        f"REFINERIES: one row per refinery: location, Platts configuration class, operator, operating capacity by unit group as of {y} Q{q} (kb/cd, owner shares summed), conversion ratios to CDU, {ly} crude slate by quality class and {ly} product yields (% of total production).",
        f"Operating capacity = Initial Capacity + Firm Expansions + Announced Closures dated on/before {y} Q{q}. Capacity rows are change events (negative = closure).",
        "CAPACITY_BY_UNIT: every refinery x process unit: operating now, firm changes still to come, and probable/less-likely projects.",
        f"CRUDE_SLATE and PRODUCT_YIELDS: WRD annual estimates to {ly} (kb/d). Crude classes are Platts quality buckets (light/medium/heavy x sweet/sour), not grades.",
        "MARGINS: Platts WRD daily refining margins by crude/region/configuration, $/bbl.",
        "CAPACITY_EVENTS: raw WRD capacity records incl. projects, closures, cancelled. OWNERSHIP: latest owner shares.",
        "Crude assays: no full assay (distillation cuts, TAN, metals) is available through our Platts API. CRUDE_QUALITY has what Platts publishes: API gravity, sulphur and density per grade (median across its assessed symbols)."]})
    sheets = [("NOTES", notes), ("REFINERIES", REF), ("CAPACITY_BY_UNIT", cl), ("CRUDE_SLATE", SL), ("PRODUCT_YIELDS", YL), ("MARGINS", MW),
              ("OWNERSHIP", own), ("CAPACITY_EVENTS", ev), ("CRUDE_QUALITY", CQ), ("REF_UNITS", pu)]
    for name, df in sheets:
        _put("wrd_out_" + name, df)
    _step("wrd", "writing Excel")
    _xlsx(_p("platts_refinery_database.xlsx"), sheets)
    _save_meta(wrd_export=_now(), wrd_asof_yq=f"{y}Q{q}", wrd_last_year=ly)


WRD_SHEETS = ["NOTES", "REFINERIES", "CAPACITY_BY_UNIT", "CRUDE_SLATE", "PRODUCT_YIELDS", "MARGINS", "OWNERSHIP", "CAPACITY_EVENTS", "CRUDE_QUALITY", "REF_UNITS"]
GRADE_SHEETS = ["DATA", "COVERAGE", "QUALITY"]


# ─────────────────────────── scheduling ───────────────────────────
# Each refresh runs in a child process so its peak memory is returned to the
# OS when it exits (the web worker shares a 1 GB VM).

_procs = {}


def _step(ds, text):
    try:
        with open(_p(f"state_{ds}.json.tmp"), "w") as f:
            json.dump({"step": text, "t": _now()}, f)
        os.replace(_p(f"state_{ds}.json.tmp"), _p(f"state_{ds}.json"))
    except Exception:  # noqa: BLE001
        pass


def _read_step(ds):
    try:
        with open(_p(f"state_{ds}.json")) as f:
            return json.load(f).get("step")
    except Exception:  # noqa: BLE001
        return None


def _running(ds):
    pr = _procs.get(ds)
    return bool(pr and pr.poll() is None)


def _run(ds, mode):
    import subprocess
    import sys
    if _running(ds):
        return False
    os.makedirs(DIR, exist_ok=True)
    st = _state[ds]
    st.update(running=True, error=None, started=_now())
    log = open(_p(f"job_{ds}.log"), "w")
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
    pr = subprocess.Popen([sys.executable, "-m", "app.platts_data", ds, mode], cwd=root, stdout=log, stderr=subprocess.STDOUT, env={**os.environ, "PLATTS_DATA_DIR": DIR})
    _procs[ds] = pr

    def wait():
        rc = pr.wait()
        log.close()
        err = None
        if rc != 0:
            try:
                with open(_p(f"job_{ds}.log")) as f:
                    tail = [x.strip() for x in f.read().strip().splitlines() if x.strip()]
                err = (tail[-1] if tail else f"exit {rc}")[:300]
            except Exception:  # noqa: BLE001
                err = f"exit {rc}"
        st.update(running=False, error=err, finished=_now())
        _step(ds, None)
    threading.Thread(target=wait, daemon=True, name=f"platts-data-{ds}").start()
    return True


def trigger(ds, get=None, full=False):
    if ds == "grade":
        return _run("grade", "full" if full or not os.path.exists(_p("grade_map.parquet")) else "inc")
    return _run("wrd", "full" if full or not os.path.exists(_p("wrd_capacity.parquet")) else "margins")


def _due():
    m, t = _meta(), time.time()
    out = []
    if not os.path.exists(_p("grade_values.parquet")) or t - m.get("grade_full_ts", 0) > GRADE_FULL_EVERY:
        out.append(("grade", True))
    elif t - m.get("grade_inc_ts", 0) > GRADE_INC_EVERY:
        out.append(("grade", False))
    if not os.path.exists(_p("wrd_capacity.parquet")) or t - m.get("wrd_full_ts", 0) > WRD_FULL_EVERY:
        out.append(("wrd", True))
    elif t - m.get("wrd_margin_ts", 0) > WRD_MARGIN_EVERY:
        out.append(("wrd", False))
    return out


def start_scheduler(get=None, delay=90):
    if os.environ.get("PLATTS_DATA_AUTO", "1") != "1":
        return

    def loop():
        time.sleep(delay)
        while True:
            try:
                for ds, full in _due():
                    if trigger(ds, None, full):
                        while _running(ds):
                            time.sleep(5)
            except Exception:  # noqa: BLE001
                traceback.print_exc()
            time.sleep(600)
    threading.Thread(target=loop, daemon=True, name="platts-data-scheduler").start()


_TOK = {"token": None, "exp": 0.0}


def _env_get(path, params):
    """Standalone SPGCI GET for the child process (credentials from env, never logged)."""
    import urllib.parse as up
    import urllib.request as ur
    ua = "Mozilla/5.0 (compatible; BarrelTerminal/1.0)"
    if not _TOK["token"] or time.time() > _TOK["exp"] - 60:
        body = up.urlencode({"username": os.environ["SPGCI_USERNAME"], "password": os.environ["SPGCI_PASSWORD"]}).encode()
        req = ur.Request("https://api.platts.com/auth/api", data=body, method="POST", headers={"Content-Type": "application/x-www-form-urlencoded", "User-Agent": ua, "Accept": "application/json"})
        with ur.urlopen(req, timeout=30) as r:
            d = json.loads(r.read().decode())
        _TOK.update(token=d["access_token"], exp=time.time() + float(d.get("expires_in", 3600)))
    clean = {k: v for k, v in params.items() if v is not None and v != ""}
    url = "https://api.platts.com" + path + ("?" + up.urlencode(clean) if clean else "")
    req = ur.Request(url, headers={"Authorization": "Bearer " + _TOK["token"], "Accept": "application/json", "User-Agent": ua})
    try:
        with ur.urlopen(req, timeout=60) as r:
            return json.loads(r.read().decode())
    except ur.HTTPError as e:
        raise RuntimeError(f"Platts API {e.code} on {path}") from None


# ─────────────────────────── API payloads ───────────────────────────

def _rec(df):
    return json.loads(df.to_json(orient="records", double_precision=4))


def status():
    m = _meta()
    files = {}
    for f in ["platts_grade_model.xlsx", "platts_grade_model.csv", "platts_refinery_database.xlsx"]:
        p = _p(f)
        if os.path.exists(p):
            files[f] = {"bytes": os.path.getsize(p), "modified": datetime.utcfromtimestamp(os.path.getmtime(p)).replace(microsecond=0).isoformat() + "Z"}
    state = {ds: {**_state[ds], "running": _running(ds), "step": _read_step(ds) if _running(ds) else None} for ds in _state}
    return {"meta": {k: v for k, v in m.items() if not k.endswith("_ts")}, "state": state, "files": files,
            "schedule": {"grade_incremental_h": GRADE_INC_EVERY / 3600, "grade_full_d": GRADE_FULL_EVERY / 86400, "wrd_margins_h": WRD_MARGIN_EVERY / 3600, "wrd_full_d": WRD_FULL_EVERY / 86400}}


def summary():
    out = {"status": status()}
    t = grade_tables()
    if t:
        data, cov, q = t
        out["grade"] = {"coverage": _rec(cov.drop(columns=["in_reference"])), "as_of": data.date.max(), "rows": len(data), "symbols": int(cov.symbol.nunique()),
                        "with_data": int(cov.last_date.notna().sum()), "notes": GRADE_NOTES}
    ref, mw = load("wrd_out_REFINERIES"), load("wrd_out_MARGINS")
    if ref is not None and mw is not None:
        cut = (date.today() - timedelta(days=3 * 366)).isoformat()
        mh = mw[mw.date >= cut]
        ml = []
        for c in [c for c in mw.columns if c != "date"]:
            s = mw[["date", c]].dropna()
            if not len(s):
                continue
            yr = s[s.date >= (date.today() - timedelta(days=366)).isoformat()][c]
            last = float(s[c].iloc[-1])
            ml.append({"margin": c, "date": s.date.iloc[-1], "value": last, "dod": last - float(s[c].iloc[-2]) if len(s) > 1 else None,
                       "avg_1y": float(yr.mean()) if len(yr) else None, "lo_1y": float(yr.min()) if len(yr) else None, "hi_1y": float(yr.max()) if len(yr) else None,
                       "pct_1y": round(100 * float((yr <= last).mean())) if len(yr) else None})
        grp = [g for g in ["CDU", "FCC", "Hydrocracking", "Coking", "Reforming"] if g in ref.columns]
        reg = ref.groupby("region")[grp].sum().round(0)
        reg["refineries"] = ref[ref.get("CDU", pd.Series(0, index=ref.index)).fillna(0) > 0].groupby("region").size()
        reg = reg.fillna(0).reset_index().sort_values("CDU", ascending=False)
        cfg = ref[ref.get("CDU").fillna(0) > 0].groupby("configuration").agg(refineries=("RefineryId", "count"), CDU=("CDU", "sum")).round(0).reset_index().sort_values("CDU", ascending=False)
        out["wrd"] = {"margins_latest": ml, "margins_hist": {"dates": mh.date.tolist(), "series": {c: [None if pd.isna(v) else round(float(v), 3) for v in mh[c]] for c in mh.columns if c != "date"}},
                      "regions": _rec(reg), "configs": _rec(cfg), "refineries": len(ref), "world_cdu": float(ref.get("CDU").fillna(0).clip(lower=0).sum())}
    return out


def series(symbols):
    v, mp = load("grade_values"), load("grade_map")
    if v is None:
        return {}
    info = mp.drop_duplicates("symbol").set_index("symbol")
    out = {}
    for s in symbols:
        g = v[v.symbol == s].sort_values("date")
        out[s] = {"dates": g.date.tolist(), "values": [round(x, 4) for x in g.value], "description": info.description.get(s, ""), "unit": info.unit.get(s, "")}
    return out


def refineries():
    ref, cq = load("wrd_out_REFINERIES"), load("wrd_out_CRUDE_QUALITY")
    if ref is None:
        return {"refineries": [], "crude_quality": []}
    return {"refineries": _rec(ref), "crude_quality": _rec(cq) if cq is not None else []}


def refinery(rid):
    cl, sl, yl, own = load("wrd_out_CAPACITY_BY_UNIT"), load("wrd_out_CRUDE_SLATE"), load("wrd_out_PRODUCT_YIELDS"), load("wrd_out_OWNERSHIP")
    if cl is None:
        return {}
    return {"units": _rec(cl[cl.RefineryId == rid]), "slate": _rec(sl[sl.RefineryId == rid].sort_values("Year")),
            "yields": _rec(yl[yl.RefineryId == rid].sort_values("Year")), "owners": _rec(own[own.RefineryId == rid])}


def download_path(ds, fmt, sheet=None):
    """Return (path, filename, media) for a download, building CSVs from stored tables on demand."""
    if ds == "grade":
        if fmt == "xlsx":
            return _p("platts_grade_model.xlsx"), "platts_grade_model.xlsx"
        if not sheet or sheet == "DATA":
            return _p("platts_grade_model.csv"), "platts_grade_model.csv"
        t = grade_tables()
        if not t:
            return None, None
        df = {"COVERAGE": t[1].drop(columns=["in_reference"]), "QUALITY": t[2]}.get(sheet)
    else:
        if fmt == "xlsx":
            return _p("platts_refinery_database.xlsx"), "platts_refinery_database.xlsx"
        if sheet not in WRD_SHEETS:
            return None, None
        df = load("wrd_out_" + sheet)
    if df is None:
        return None, None
    name = f"platts_{'grade_model' if ds == 'grade' else 'refinery'}_{sheet.lower()}.csv"
    path = _p("dl_" + name)
    df.to_csv(path + ".tmp", index=False)
    os.replace(path + ".tmp", path)
    return path, name


if __name__ == "__main__":
    import sys
    ds, mode = sys.argv[1], sys.argv[2]
    os.makedirs(DIR, exist_ok=True)
    fn = {("grade", "full"): grade_full, ("grade", "inc"): grade_incremental, ("wrd", "full"): wrd_full, ("wrd", "margins"): wrd_margins}[(ds, mode)]
    try:
        fn(_env_get)
    except Exception as e:  # noqa: BLE001
        traceback.print_exc()
        print(f"{type(e).__name__}: {str(e)[:250]}")
        sys.exit(1)
