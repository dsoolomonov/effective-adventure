import io
from datetime import datetime

import openpyxl
import pytest

from app import cot_strategy as cs


def _book(drop=None):
    wb = openpyxl.Workbook()
    wb.active.title = "READ"
    r = wb["READ"]
    r.append(["Momentum beta by speed tier: test (8 December 2026)"])
    r.append(["WHAT IT SHOWS US"])
    r.append(["Its selling at 85.63 and its buying at 93.50 and 96.55."])
    b = wb.create_sheet("BETA")
    b.append(["Lookback, days", "Speed tier", "Brent beta", "WTI beta", None, "Speed tier"])
    b.append([5, "Very fast (1-2w)", -15.6, -4.7, None, "Explained out of sample, 2023 to 2026", 0.624, 0.336])
    f = wb.create_sheet("FIT")
    f.append(["Week to", "Brent reported", "Brent model", "Brent difference", "WTI reported", "WTI model", "WTI difference",
              None, "Check", "Brent", "WTI"])
    f.append([datetime(2026, 12, 1), 56.31, 31.68, 24.6, 0.05, 12.96, -12.9, None, "Correlation, since the war began", 0.62, -0.01])
    d = wb.create_sheet("DRIVERS")
    d.append(["Brent, week to", "Very fast (1-2w)", "Fast (1w-1m)", "Medium (1-6m)", "Slow (6-12m)", "Model total", "Reported"])
    d.append([datetime(2026, 12, 1), -9.61, 8.16, 22.82, 10.32, 31.69, 56.31])
    d.append(["Model estimate, week to 8 Dec", 17.3, -2.3, -21.3, -9.6, -15.9, "out 11 Dec"])
    s = wb.create_sheet("SIGNALS")
    s.append(["Signal by lookback"])
    s.append(["Flip price for the front contract. Brent February 89.73 and WTI January 81.53 at the time of the pull."])
    s.append(["Lookback, days", "Speed tier", "Brent signal 1 Dec", "Brent signal 8 Dec", "Brent change", "Brent flip price",
              "WTI signal 1 Dec", "WTI signal 8 Dec", "WTI change", "WTI flip price"])
    s.append([5, "Very fast (1-2w)", 0.71, -0.51, -1.22, 90.72, 0.71, -0.54, -1.25, 82.54])
    if drop:
        del wb[drop]
    bio = io.BytesIO()
    wb.save(bio)
    return bio.getvalue()


def test_parse_workbook():
    d = cs.parse(_book(), "x.xlsx")
    assert d["asof"] == "8 December 2026"
    assert d["beta"][0] == {"lb": 5, "tier": "Very fast (1-2w)", "brent": -15.6, "wti": -4.7}
    assert d["fit_stats"]["oos"]["brent"] == 0.624
    assert d["check"]["corr_war"]["wti"] == -0.01
    assert d["drivers"]["brent"]["estimate"]["model"] == -15.9
    assert d["signals"][0]["bflip"] == 90.72 and d["signals"][0]["wflip"] == 82.54
    assert d["pull"]["brent"] == {"month": "February", "price": 89.73}
    assert d["vendor"] == {"sell": [85.63], "buy": [93.5, 96.55]}


def test_parse_rejects_missing_sheet():
    with pytest.raises(ValueError):
        cs.parse(_book(drop="SIGNALS"))
