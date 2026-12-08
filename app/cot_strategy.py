"""COT strategy: momentum beta by speed tier (after Bouchouev), from the desk workbook.

The workbook (sheets READ, BETA, FIT, DRIVERS, SIGNALS) is the model output; this
module only parses and stores it. Upload a new copy to refresh the tab.
"""
import io
import json
import tempfile
import os
import re
from datetime import datetime, date

_DIR = os.path.dirname(os.path.abspath(__file__))
SEED = os.path.join(_DIR, "cot_strategy_seed.json")
NAME = "cot_strategy.json"
SHEETS = ("READ", "BETA", "FIT", "DRIVERS", "SIGNALS")


def _data_dir():
    return "/data" if os.path.isdir("/data") and os.access("/data", os.W_OK) else _DIR


def _num(v):
    return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def _day(v):
    if isinstance(v, (datetime, date)):
        return v.strftime("%Y-%m-%d")
    return None


def _rows(ws):
    out = []
    for r in ws.iter_rows(values_only=True):
        r = list(r)
        while r and r[-1] is None:
            r.pop()
        out.append(r)
    return out


def _find(rows, label, col=0):
    for i, r in enumerate(rows):
        if len(r) > col and isinstance(r[col], str) and r[col].strip().lower().startswith(label.lower()):
            return i
    return -1


def _drivers(rows, start):
    weeks, i = [], start + 1
    while i < len(rows) and rows[i] and _day(rows[i][0]):
        r = rows[i] + [None] * 7
        weeks.append({"week": _day(r[0]), "vf": _num(r[1]), "f": _num(r[2]), "m": _num(r[3]),
                      "s": _num(r[4]), "model": _num(r[5]), "reported": _num(r[6])})
        i += 1
    out = {"weeks": weeks}
    for j in range(i, min(i + 4, len(rows))):
        r = (rows[j] or []) + [None] * 7
        lab = str(r[0] or "").lower()
        vals = {"vf": _num(r[1]), "f": _num(r[2]), "m": _num(r[3]), "s": _num(r[4])}
        if lab.startswith("five weeks"):
            out["five"] = {**vals, "model": _num(r[5]), "reported": _num(r[6])}
        elif lab.startswith("share"):
            out["share"] = vals
        elif lab.startswith("model estimate"):
            m = re.search(r"week to (.+)$", str(r[0]))
            out["estimate"] = {**vals, "model": _num(r[5]), "label": m.group(1).strip() if m else None,
                               "reported": r[6] if isinstance(r[6], str) else _num(r[6])}
    return out


def parse(content: bytes, filename: str = ""):
    import openpyxl
    wb = openpyxl.load_workbook(io.BytesIO(content), data_only=True, read_only=True)
    missing = [s for s in SHEETS if s not in wb.sheetnames]
    if missing:
        raise ValueError(f"workbook is missing sheets: {', '.join(missing)}")
    R = {s: _rows(wb[s]) for s in SHEETS}
    wb.close()

    read = [str(r[0]) for r in R["READ"] if r and isinstance(r[0], str)]
    title = read[0] if read else ""
    m = re.search(r"\(([^)]*\d{4})\)\s*$", title)
    asof = m.group(1) if m else None
    sections, cur = [], None
    for line in read[1:]:
        if line.startswith("This document was prepared"):
            continue
        if line.isupper():
            cur = {"title": line.title(), "lines": []}
            sections.append(cur)
        elif cur is not None:
            cur["lines"].append(line)

    b = R["BETA"]
    h = _find(b, "Lookback")
    beta = []
    for r in b[h + 1:]:
        r = r + [None] * 4
        if isinstance(r[0], (int, float)):
            beta.append({"lb": int(r[0]), "tier": r[1], "brent": _num(r[2]), "wti": _num(r[3])})
    fit_stats = {}
    for r in b:
        r = r + [None] * 8
        lab = str(r[5] or "").lower()
        if lab.startswith("explained out of sample"):
            fit_stats["oos"] = {"brent": _num(r[6]), "wti": _num(r[7])}
        elif lab.startswith("explained in sample"):
            fit_stats["ins"] = {"brent": _num(r[6]), "wti": _num(r[7])}

    f = R["FIT"]
    fit = []
    for r in f[_find(f, "Week to") + 1:]:
        r = r + [None] * 11
        if _day(r[0]):
            fit.append({"week": _day(r[0]), "b_rep": _num(r[1]), "b_mod": _num(r[2]),
                        "w_rep": _num(r[4]), "w_mod": _num(r[5])})
    check = {}
    for r in f:
        r = r + [None] * 11
        lab = str(r[8] or "").lower()
        key = "corr_all" if lab.startswith("correlation, whole") else "corr_war" if lab.startswith("correlation, since") \
            else "miss" if lab.startswith("typical miss") else None
        if key:
            check[key] = {"brent": _num(r[9]), "wti": _num(r[10])}

    d = R["DRIVERS"]
    drivers = {"brent": _drivers(d, _find(d, "Brent, week to")), "wti": _drivers(d, _find(d, "WTI, week to"))}

    s = R["SIGNALS"]
    hs = _find(s, "Lookback")
    hdr = s[hs]
    dates = [re.sub(r"^Brent signal\s*", "", str(x)) for x in hdr[2:4]]
    signals = []
    for r in s[hs + 1:]:
        r = r + [None] * 10
        if isinstance(r[0], (int, float)):
            signals.append({"lb": int(r[0]), "tier": r[1], "b0": _num(r[2]), "b1": _num(r[3]), "bflip": _num(r[5]),
                            "w0": _num(r[6]), "w1": _num(r[7]), "wflip": _num(r[9])})
    note = " ".join(str(r[0]) for r in s[:3] if r and isinstance(r[0], str))
    pm = re.search(r"Brent (\w+) (\d+(?:\.\d+)?) and WTI (\w+) (\d+(?:\.\d+)?)", note)
    pull = {"brent": {"month": pm.group(1), "price": float(pm.group(2))},
            "wti": {"month": pm.group(3), "price": float(pm.group(4))}} if pm else {}
    vm = re.search(r"selling at (\d+(?:\.\d+)?) and its buying at (\d+(?:\.\d+)?) and (\d+(?:\.\d+)?)", " ".join(read))
    vendor = {"sell": [float(vm.group(1))], "buy": [float(vm.group(2)), float(vm.group(3))]} if vm else None

    if not beta or not fit or not signals:
        raise ValueError("no beta / fit / signal rows found")
    return {"title": title, "asof": asof, "filename": filename, "uploaded": datetime.utcnow().isoformat(timespec="seconds") + "Z",
            "read": sections, "beta": beta, "fit_stats": fit_stats, "fit": fit, "check": check,
            "drivers": drivers, "signal_dates": dates, "signals": signals, "pull": pull, "vendor": vendor}


def load():
    for p in (os.path.join(_data_dir(), NAME), SEED):
        if os.path.exists(p):
            with open(p) as fh:
                return json.load(fh)
    return None


def save(obj):
    p = os.path.join(_data_dir(), NAME)
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(p), prefix=NAME, suffix=".tmp")
    try:
        with os.fdopen(fd, "w") as fh:
            json.dump(obj, fh)
        os.replace(tmp, p)
    except BaseException:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise
