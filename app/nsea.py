"""WTI Midland -> NSEA board (wtinsea method).

Inputs, by precedence (typed mark > automatic > published source):
  CL, CO        Bloomberg generics pushed by the bridge (anchor) + PVM AM/PM curve
                (K:\\plm_prices, pushed by the bridge) for the spreads beyond.
  DBF           Bloomberg DFL swaps (FDBSM0..3), else PVM CFD DBF, else PVM DFL swap.
  MEH           Platts WTI MEH vs WTI Mo01 / Mo02 (AAYRH00 / AAYYA00).
  Dock 1D/2D/3D Platts WTI FOB USGC decade vs MEH (ADECD00 / ADECG00 / ADECJ00).
  TD25, TD7     GFI FFA months (K:), spot = newer of GFI BITR and Platts.
Expired contracts are masked by the wtinsea reviewed calendar; missing stays missing.
The board arithmetic runs in the browser so model inputs apply instantly.
"""
import gzip
import json
import os
import threading
import time
from datetime import date, datetime, timedelta

_DIR = os.path.dirname(__file__)
CAL = json.load(open(os.path.join(_DIR, "nsea_calendar.json")))

# Files read from K:\plm_prices and the rows kept (instrument filter).
KDRIVE_FILES = {
    "pvm_pm_master.csv": {"WTI FUT", "BRT FUT", "DTD SWP", "DFL SWP/SWP"},
    "pvm_am_master.csv": {"WTI FUT", "BRT FUT", "DTD SWP", "DFL SWP/SWP"},
    "pvm_cfd.csv": {"DBF"},
    "GFI_xlsx.csv": {"TD25", "TD7"},
    "GFI_josh.csv": {"TD25", "TD7"},
}

REQUIRED_COLS = {
    "pvm": {"date", "instrument", "period", "value"},
    "pvm_cfd": {"date", "instrument", "period", "periodType", "value"},
    "gfi": {"date", "instrument", "period", "periodType", "uom", "value"},
}

PLATTS = {
    "AAYRH00": "MEH Mo01 vs WTI Mo01", "AAYYA00": "MEH Mo02 vs WTI Mo02",
    "ADECD00": "WTI FOB USGC 1st decade vs MEH", "ADECG00": "WTI FOB USGC 2nd decade vs MEH",
    "ADECJ00": "WTI FOB USGC 3rd decade vs MEH",
    "TDUCG00": "TD25 spot (WS)", "TDUCF00": "TD25 spot ($/mt)",
    "PFAKD10": "TD7 spot (WS)", "TDACD00": "TD7 spot ($/mt)",
    "PCAAS00": "Dated Brent",
    "WMCRB00": "WTI Midland CIF Rotterdam vs Fwd Dated",
    "AWTID00": "WTI Midland DAP Rotterdam vs Fwd Dated",
    "AWTIB00": "WTI Midland DAP Augusta vs Fwd Dated",
}

DEFAULT_INPUTS = {
    "tvm": 0.18, "port_rdam": 0.13, "port_augs": 0.11,
    "flat_td25": 21.01, "flat_td7": 10.63, "flat_hou_rdam": 21.47, "flat_hou_augs": 24.87,
    "td7_esc": 7.14, "cargo_kb": 700, "hartree": 1.78,
    "sm_m0": 50, "sm_m1": 50, "xm_m1": 100, "xm_m2": 0, "legs": "both",
}

# Desk marks for legs with no automatic source, read off the wtinsea board of 8 Dec 2026.
SEED_MARKS = {
    "MEHROLL|2026-12": 3.00, "CLCL|2026-12": 0.35,
    "DOCK1|2026-12": 0.70, "DOCK2|2026-12": 0.00, "DOCK3|2026-12": -1.05,
    "MEH|2027-03": 1.41, "MEH|2027-04": 1.53, "MEH|2027-05": 1.57, "MEH|2027-06": 1.63,
    "MEH|2027-07": 1.80, "MEH|2027-08": 1.78, "MEH|2027-09": 1.85, "MEH|2027-10": 1.80,
    "MEH|2027-11": 1.83, "MEH|2027-12": 1.70,
}
for _m in ("2027-02", "2027-03", "2027-04", "2027-05", "2027-06", "2027-07", "2027-08",
           "2027-09", "2027-10", "2027-11", "2027-12"):
    SEED_MARKS[f"DOCK1|{_m}"] = 1.00
    SEED_MARKS[f"DOCK2|{_m}"] = 0.50
    SEED_MARKS[f"DOCK3|{_m}"] = 0.00

_LOCK = threading.Lock()


def _data_dir():
    return "/data" if os.path.isdir("/data") and os.access("/data", os.W_OK) else _DIR


def _path(name):
    return os.path.join(_data_dir(), name)


def _save(name, obj):
    tmp = _path(name) + ".tmp"
    with open(tmp, "w") as f:
        json.dump(obj, f, separators=(",", ":"))
    os.replace(tmp, _path(name))


def _load(name, default):
    try:
        with open(_path(name)) as f:
            return json.load(f)
    except Exception:
        return default


# ---------- calendar ----------

def ym(d):
    return d[:7]


def add_m(m, k):
    y, mo = int(m[:4]), int(m[5:7]) - 1 + k
    return f"{y + mo // 12:04d}-{mo % 12 + 1:02d}"


def expired(sched, m, on):
    """True once contract month m of schedule is past its last day (the last day itself counts)."""
    ld = CAL["last_day"].get(sched, {}).get(m)
    return bool(ld) and ld < on


def live_months(sched, on, n=40):
    """Unexpired contract months from `on`, front first."""
    out, m = [], add_m(ym(on), -3)
    while len(out) < n:
        if not expired(sched, m, on) and CAL["last_day"].get(sched, {}).get(m):
            out.append(m)
        m = add_m(m, 1)
        if m > "2031-12":
            break
    return out


def pricing_days(m, holidays="PLATTSEU"):
    hol = set(CAL["holidays"].get(holidays, []))
    d = date(int(m[:4]), int(m[5:7]), 1)
    out = []
    while d.month == int(m[5:7]):
        s = d.isoformat()
        if d.weekday() < 5 and s not in hol:
            out.append(s)
        d += timedelta(days=1)
    return out


# ---------- K: drive store ----------

def kdrive_ingest(body: bytes, gz: bool):
    if gz:
        body = gzip.decompress(body)
    j = json.loads(body.decode())
    files = j.get("files") or {}
    if not isinstance(files, dict) or not files:
        return {"ok": False, "error": "expected {files: {name: {mtime, cols, rows}}}"}
    now = datetime.utcnow().isoformat() + "Z"
    with _LOCK:
        st = _load("nsea_kdrive.json", {"files": {}})
        got = {}
        for name, f in files.items():
            rows = f.get("rows") or []
            cols = f.get("cols") or []
            need = REQUIRED_COLS["pvm_cfd" if name == "pvm_cfd.csv" else "gfi" if name.startswith("GFI") else "pvm"]
            if name not in KDRIVE_FILES or not rows or not isinstance(cols, list) or not need <= set(cols):
                continue
            if any(not isinstance(r, list) or len(r) != len(cols) for r in rows):
                continue
            st["files"][name] = {"mtime": f.get("mtime"), "pushed": now, "cols": f.get("cols"), "rows": rows}
            got[name] = len(rows)
        if not got:
            return {"ok": False, "error": "no usable files (empty or missing required columns)"}
        st["pushed"] = now
        st["host"] = j.get("host")
        _save("nsea_kdrive.json", st)
        _CACHE["k"] = None
    return {"ok": True, "files": got, "pushed": now}


_CACHE = {"k": None, "kt": 0}


def _kfiles():
    if _CACHE["k"] is None:
        st = _load("nsea_kdrive.json", {"files": {}})
        out = {}
        for name, f in st.get("files", {}).items():
            cols = f.get("cols") or []
            out[name] = {"mtime": f.get("mtime"), "pushed": f.get("pushed"),
                         "rows": [dict(zip(cols, r)) for r in f.get("rows", [])]}
        _CACHE["k"] = {"files": out, "pushed": st.get("pushed")}
    return _CACHE["k"]


def _f(v):
    try:
        x = float(v)
        return x if x == x else None
    except (TypeError, ValueError):
        return None


# ---------- curves ----------

def _pvm(kf):
    """Newest PVM report (pm over am on the same date): {instrument: {month: value}}, meta, plus daily history."""
    best = None
    hist = {}
    for name in ("pvm_am_master.csv", "pvm_pm_master.csv"):
        f = kf.get(name)
        if not f:
            continue
        rank = 1 if "pm" in name else 0
        dates = {}
        for r in f["rows"]:
            dates.setdefault(r["date"], []).append(r)
            if rank == 1 and r["instrument"] == "BRT FUT":
                v = _f(r["value"])
                if v is not None:
                    hist.setdefault(r["date"], {})[ym(r["period"])] = v
        if dates:
            d = max(dates)
            if best is None or (d, rank) > (best[0], best[1]):
                best = (d, rank, name, dates[d], f["mtime"])
    if not best:
        return {}, None, hist
    cur = {}
    for r in best[3]:
        v = _f(r["value"])
        if v is not None:
            cur.setdefault(r["instrument"], {})[ym(r["period"])] = v
    return cur, {"file": best[2], "date": best[0], "mtime": best[4]}, hist


def _gfi(kf):
    """Freight: newest GFI print per route. {route: {"M": {m: {WSC, PMT}}, "Q": {...}, BAL, MTD, BITR, WSFR}}."""
    out, meta = {}, {}
    # GFI_josh quotes both WS and $/mt for every month and matches the desk TD7 composite;
    # GFI_xlsx fills months josh does not quote, or wins outright when its print is newer.
    for name in ("GFI_xlsx.csv", "GFI_josh.csv"):
        f = kf.get(name)
        if not f:
            continue
        fresh = set()
        last = {}
        for r in f["rows"]:
            k = r["instrument"]
            if r["date"] > last.get(k, ""):
                last[k] = r["date"]
        for r in f["rows"]:
            k = r["instrument"]
            if r["date"] != last.get(k):
                continue
            v = _f(r["value"])
            if v is None:
                continue
            prev = meta.get(k)
            if prev and prev["date"] > r["date"]:
                continue
            if prev and prev["date"] < r["date"]:
                out.pop(k, None)
            meta[k] = {"file": name, "date": r["date"], "mtime": f["mtime"]}
            pt = r["periodType"]
            key = (k, pt, ym(r["period"]))
            per = out.setdefault(k, {}).setdefault(pt, {})
            if key not in fresh:  # the later file replaces a month it also quotes
                per[key[2]] = {}
                fresh.add(key)
            per[key[2]][r["uom"]] = v
    return out, meta


def _cfd(kf):
    f = kf.get("pvm_cfd.csv")
    if not f:
        return {}, {}, None
    last = max((r["date"] for r in f["rows"]), default=None)
    m, bal = {}, {}
    for r in f["rows"]:
        if r["date"] != last:
            continue
        v = _f(r["value"])
        if v is None:
            continue
        if r["periodType"] == "M":
            m[ym(r["period"])] = v
        elif r["periodType"] == "Bal":
            bal[ym(r["period"])] = v
    return m, bal, {"file": "pvm_cfd.csv", "date": last, "mtime": f["mtime"]}


def _bbg(ts):
    """Bloomberg generics from the Price Monitor store: CLn, COn, FDBSMn -> exact months.
    The live quote of the last push wins over the newest dated row."""
    if not ts or not ts.get("values"):
        return {}, None
    vals, meta = ts["values"], ts.get("series") or {}
    out = {"CL": {}, "CO": {}, "DBF": {}}
    hist_day = max((max(c) for c in vals.values() if c), default=None)
    live_day = (ts.get("generated") or "")[:10] or None
    has_live = any(isinstance((m or {}).get("live"), (int, float)) for m in meta.values())
    day = max(d for d in (hist_day, live_day if has_live else None) if d) if (hist_day or has_live) else None
    if not day:
        return {}, None
    wti, brent = live_months("WTI", day), live_months("BRENT", day)
    for k in set(vals) | set(meta):
        base = k.split("|")[0].split("#")[0]
        lv = (meta.get(k) or {}).get("live")
        col = vals.get(k) or {}
        if isinstance(lv, (int, float)) and not isinstance(lv, bool) and live_day == day:
            v = lv
        elif col and max(col) == day:
            v = col[max(col)]
        else:
            continue
        if not isinstance(v, (int, float)):
            continue
        for pre, months, key in (("CL", wti, "CL"), ("CO", brent, "CO")):
            if base.startswith(pre) and base[len(pre):].isdigit():
                n = int(base[len(pre):])
                if 1 <= n <= len(months):
                    out[key][months[n - 1]] = v
        if base.startswith("FDBSM") and base[5:].isdigit():
            out["DBF"][add_m(ym(day), int(base[5:]))] = v
    return out, {"date": day, "generated": ts.get("generated"), "source": ts.get("source")}


def _anchor(bbg_months, pvm_months, today, sched):
    """Bloomberg where it quotes; beyond, the last Bloomberg month plus PVM spreads (anchor and roll)."""
    out = {}
    for m, v in pvm_months.items():
        if not expired(sched, m, today):
            out[m] = {"v": v, "src": "PVM"}
    if bbg_months:
        for m, v in bbg_months.items():
            if not expired(sched, m, today):
                out[m] = {"v": v, "src": "BBG"}
        last = max(bbg_months)
        if last in pvm_months:
            for m, v in pvm_months.items():
                if m > last and not expired(sched, m, today):
                    out[m] = {"v": round(bbg_months[last] + (v - pvm_months[last]), 4), "src": "BBG+PVM spread"}
    return out


# ---------- Platts ----------

_PLATTS = {"t": 0.0, "data": None, "err": None}
PLATTS_TTL = 300


def platts_data(get):
    now = time.time()
    if _PLATTS["data"] is not None and now - _PLATTS["t"] < PLATTS_TTL:
        return _PLATTS["data"], _PLATTS["err"]
    try:
        start = (date.today() - timedelta(days=75)).isoformat()
        sl = ",".join(f'"{s}"' for s in PLATTS)
        j = get("/market-data/v3/value/history/symbol",
                {"filter": f'symbol IN ({sl}) AND assessDate >= "{start}"', "pageSize": 10000})
        out = {}
        for r in j.get("results", []):
            pts = {}
            for x in r.get("data", []):
                b, v, d = x.get("bate"), x.get("value"), (x.get("assessDate") or "")[:10]
                if v is None or not d:
                    continue
                if b in ("c", "u") or (b not in ("h", "l") and d not in pts):
                    pts[d] = float(v)
            out[r["symbol"]] = dict(sorted(pts.items()))
        _PLATTS.update(t=now, data=out, err=None)
    except Exception as e:  # noqa: BLE001
        _PLATTS.update(t=now, err=str(e)[:200])
        if _PLATTS["data"] is None:
            _PLATTS["data"] = {}
    return _PLATTS["data"], _PLATTS["err"]


def _last(series):
    if not series:
        return None, None
    d = max(series)
    return d, series[d]


# ---------- marks ----------

def marks_read():
    st = _load("nsea_marks.json", None)
    if st is None:
        st = {"inputs": dict(DEFAULT_INPUTS),
              "marks": {k: {"v": v, "by": "seed: wtinsea board 8 Dec 2026", "at": "2026-12-08T12:16Z"}
                        for k, v in SEED_MARKS.items()},
              "log": []}
    for k, v in DEFAULT_INPUTS.items():
        st["inputs"].setdefault(k, v)
    return st


def marks_write(body, who="desk"):
    now = datetime.utcnow().isoformat(timespec="seconds") + "Z"
    with _LOCK:
        st = marks_read()
        for k, v in (body.get("inputs") or {}).items():
            if k in DEFAULT_INPUTS:
                if k == "legs":
                    if v in ("both", "same", "cross"):
                        st["inputs"][k] = v
                elif _f(v) is not None:
                    st["inputs"][k] = _f(v)
                st["log"].append({"at": now, "by": who, "key": "input:" + k, "v": v})
        for k, v in (body.get("marks") or {}).items():
            if not isinstance(k, str) or "|" not in k or len(k) > 40:
                continue
            if v is None or v == "":
                st["marks"].pop(k, None)
                st["log"].append({"at": now, "by": who, "key": k, "v": None})
            else:
                unit = v.get("u") if isinstance(v, dict) and v.get("u") in ("WSC", "PMT") else None
                x = _f(v.get("v") if isinstance(v, dict) else v)
                if x is None:
                    continue
                st["marks"][k] = {"v": x, "by": who, "at": now, **({"u": unit} if unit else {})}
                st["log"].append({"at": now, "by": who, "key": k, "v": x, **({"u": unit} if unit else {})})
        st["log"] = st["log"][-2000:]
        _save("nsea_marks.json", st)
    return st


# ---------- board payload ----------

def board(get_platts, ts_pricemon, today=None):
    today = today or date.today().isoformat()
    cur_m = ym(today)
    kd = _kfiles()
    kf = kd["files"]
    pvm, pvm_meta, brent_hist = _pvm(kf)
    gfi, gfi_meta = _gfi(kf)
    cfd_m, cfd_bal, cfd_meta = _cfd(kf)
    bbg, bbg_meta = _bbg(ts_pricemon)
    pl, pl_err = platts_data(get_platts) if get_platts else ({}, "no Platts client")

    # Bloomberg anchors only while it is at least as new as the PVM print it would override.
    use_bbg = bool(bbg_meta) and (not pvm_meta or bbg_meta["date"] >= pvm_meta["date"])
    bbg_dbf = (bbg.get("DBF") or {}) if bbg_meta and (not cfd_meta or bbg_meta["date"] >= (cfd_meta["date"] or "")) else {}
    cl = _anchor(bbg.get("CL") if use_bbg else {}, pvm.get("WTI FUT", {}), today, "WTI")
    co = _anchor(bbg.get("CO") if use_bbg else {}, pvm.get("BRT FUT", {}), today, "BRENT")

    months = [add_m(cur_m, k) for k in range(0, 15)]

    # DBF by Dated month
    dbf = {}
    for m in months:
        if m in bbg_dbf:
            dbf[m] = {"v": bbg_dbf[m], "src": "BBG DFL"}
        elif m in cfd_m:
            dbf[m] = {"v": cfd_m[m], "src": "PVM CFD"}
        elif m in pvm.get("DFL SWP/SWP", {}):
            dbf[m] = {"v": pvm["DFL SWP/SWP"][m], "src": "PVM DFL swap"}

    # Brent CMA by Dated month: real pricing-day weights; the current month counts priced-in days.
    cy = {}
    for m in months:
        w = CAL["cma_days"].get("BRENT", {}).get(m)
        a, b = co.get(add_m(m, 2)), co.get(add_m(m, 3))
        if m == cur_m:
            days = pricing_days(m)
            past = [d for d in days if d < today]
            front_now = next((co[x]["v"] for x in sorted(co) if x >= add_m(m, 1)), None)
            got, miss = [], []
            for d in past:
                h = brent_hist.get(d) or {}
                fm = next((x for x in sorted(h) if not expired("BRENT", x, d)), None)
                (got if fm else miss).append(h.get(fm) if fm else d)
            if front_now is not None and not miss and days:
                v = (sum(got) + (len(days) - len(past)) * front_now) / len(days)
                cy[m] = {"v": round(v, 4), "src": f"{len(past)} priced days (PVM pm) + {len(days) - len(past)} at front CO",
                         "priced": len(past), "total": len(days)}
            continue
        if w and a and b:
            cy[m] = {"v": round((w[0] * a["v"] + w[1] * b["v"]) / (w[0] + w[1]), 4),
                     "src": f"CO {add_m(m, 2)}×{w[0]} + {add_m(m, 3)}×{w[1]}"}

    def fr(route):
        g = gfi.get(route, {})
        o = {}
        for m in months:
            x = (g.get("M") or {}).get(m)
            src = "GFI M"
            if not x:
                q = add_m(m, -((int(m[5:7]) - 1) % 3))
                x = (g.get("Q") or {}).get(q)
                src = f"GFI Q {q}"
            if x:
                o[m] = {"wsc": x.get("WSC"), "pmt": x.get("PMT"), "src": src}
        bal = ((g.get("BAL") or {}).get(cur_m) or {})
        mtd = ((g.get("MTD") or {}).get(cur_m) or {}).get("WSC")
        mm = ((g.get("M") or {}).get(cur_m) or {}).get("WSC")
        balmo = None
        if bal:
            balmo = {"wsc": bal.get("WSC"), "pmt": bal.get("PMT"), "src": "GFI Balmo"}
        elif mtd is not None and mm is not None:
            days = pricing_days(cur_m, "ICE")
            n = len([d for d in days if d < (gfi_meta.get(route) or {}).get("date", today)]) or 0
            if 0 < n < len(days):
                balmo = {"wsc": round((mm * len(days) - mtd * n) / (len(days) - n), 2), "pmt": None,
                         "src": f"from GFI month {mm} and MTD {mtd} ({n}/{len(days)} days)"}
        flat = ((g.get("WSFR") or {}).get(cur_m) or {}).get("WSFR")
        bitr = ((g.get("BITR") or {}).get(cur_m) or {}).get("WSC")
        return o, balmo, flat, bitr

    td25, td25_bal, td25_flat, td25_bitr = fr("TD25")
    td7, td7_bal, td7_flat, td7_bitr = fr("TD7")

    def spot(route, bitr, sym_ws, sym_mt, tie_broker=True):
        gd = (gfi_meta.get(route) or {}).get("date")
        pd_, pv = _last(pl.get(sym_ws))
        cands = []
        if bitr is not None and gd:
            cands.append((gd, 1 if tie_broker else 0, {"wsc": bitr, "src": f"GFI BITR {gd}"}))
        if pv is not None:
            mt = (pl.get(sym_mt) or {}).get(pd_)
            cands.append((pd_, 0 if tie_broker else 1, {"wsc": pv, "pmt": mt, "src": f"Platts {sym_ws} {pd_}"}))
        return max(cands, key=lambda c: (c[0], c[1]))[2] if cands else None

    # MEH + docks from Platts: Mo01 = first month whose Argus trade month is open on the assessment date.
    meh, dock = {}, {1: {}, 2: {}, 3: {}}
    d1, v1 = _last(pl.get("AAYRH00"))
    if d1:
        mo1 = live_months("ARGUS", d1, 2)
        meh[mo1[0]] = {"v": v1, "src": f"Platts AAYRH00 {d1}"}
        d2, v2 = _last(pl.get("AAYYA00"))
        if d2:
            meh[live_months("ARGUS", d2, 2)[1]] = {"v": v2, "src": f"Platts AAYYA00 {d2}"}
        for n, sym in ((1, "ADECD00"), (2, "ADECG00"), (3, "ADECJ00")):
            dd, vv = _last(pl.get(sym))
            if dd:
                dock[n][live_months("ARGUS", dd, 1)[0]] = {"v": vv, "src": f"Platts {sym} {dd}"}

    refs = {}
    for sym in ("WMCRB00", "AWTID00", "AWTIB00", "PCAAS00"):
        d, v = _last(pl.get(sym))
        if d:
            refs[sym] = {"label": PLATTS[sym], "date": d, "v": v}

    st = marks_read()
    return {
        "today": today, "months": months,
        "curves": {"CL": cl, "CO": co, "DBF": dbf, "CY": cy, "MEH": meh,
                   "DOCK1": dock[1], "DOCK2": dock[2], "DOCK3": dock[3],
                   "TD25": td25, "TD7": td7},
        "balmo": {"TD25": td25_bal, "TD7": td7_bal,
                  "DBF": {"v": cfd_bal[cur_m], "src": "PVM CFD Balmo"} if cur_m in cfd_bal else None},
        "spot": {"TD25": spot("TD25", td25_bitr, "TDUCG00", "TDUCF00"),
                 "TD7": spot("TD7", td7_bitr, "PFAKD10", "TDACD00")},
        "flats_gfi": {"TD25": td25_flat, "TD7": td7_flat},
        "expiry": {s: {m: CAL["last_day"][s].get(m) for m in [add_m(cur_m, k) for k in range(-1, 18)]}
                   for s in ("WTI", "BRENT", "ARGUS")},
        "refs": refs,
        "inputs": st["inputs"], "marks": st["marks"],
        "sources": {
            "bloomberg": dict(bbg_meta, used=use_bbg) if bbg_meta else None, "pvm": pvm_meta, "pvm_cfd": cfd_meta, "gfi": gfi_meta,
            "kdrive_pushed": kd.get("pushed"),
            "kdrive_files": {n: {"mtime": f["mtime"], "pushed": f["pushed"], "rows": len(f["rows"])} for n, f in kf.items()},
            "platts": {"fetched": datetime.utcfromtimestamp(_PLATTS["t"]).isoformat() + "Z" if _PLATTS["t"] else None,
                       "error": pl_err, "latest": {s: _last(pl.get(s))[0] for s in PLATTS}},
        },
        "generated": datetime.utcnow().isoformat(timespec="seconds") + "Z",
    }
