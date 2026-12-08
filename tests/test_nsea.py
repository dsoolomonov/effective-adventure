import gzip
import json

from app import nsea


def test_expiry_masks_after_last_day_only():
    # WTI Jan-27 last trades 21 Dec 2026; the last day itself still counts.
    assert not nsea.expired("WTI", "2027-01", "2026-12-21")
    assert nsea.expired("WTI", "2027-01", "2026-12-22")
    assert nsea.live_months("BRENT", "2026-12-08", 2) == ["2027-02", "2027-03"]
    assert nsea.live_months("ARGUS", "2026-12-07", 2) == ["2027-01", "2027-02"]


def test_anchor_keeps_bloomberg_and_rolls_pvm_spreads():
    pvm = {"2026-12": 99.0, "2027-02": 90.0, "2027-03": 88.0, "2027-04": 86.5}
    out = nsea._anchor({"2027-02": 91.0, "2027-03": 89.0}, pvm, "2026-12-08", "BRENT")
    assert "2026-12" not in out  # expired Brent month is masked, not shown stale
    assert out["2027-02"] == {"v": 91.0, "src": "BBG"}
    assert out["2027-04"]["v"] == 87.5 and out["2027-04"]["src"] == "BBG+PVM spread"


def test_month_arithmetic_and_pricing_days():
    assert nsea.add_m("2026-12", 1) == "2027-01"
    assert nsea.add_m("2027-01", -1) == "2026-12"
    days = nsea.pricing_days("2026-12")
    assert "2026-12-25" not in days and all(d.startswith("2026-12") for d in days)


def test_kdrive_ingest_rejects_empty(tmp_path, monkeypatch):
    monkeypatch.setattr(nsea, "_data_dir", lambda: str(tmp_path))
    body = gzip.compress(json.dumps({"files": {"pvm_cfd.csv": {"mtime": "x", "cols": ["a"], "rows": []}}}).encode())
    assert nsea.kdrive_ingest(body, True)["ok"] is False
    assert not (tmp_path / "nsea_kdrive.json").exists()


def test_marks_clear_and_set(tmp_path, monkeypatch):
    monkeypatch.setattr(nsea, "_data_dir", lambda: str(tmp_path))
    st = nsea.marks_write({"marks": {"MEH|2027-03": 1.5, "CLCL|2026-12": None}, "inputs": {"tvm": "0.2", "legs": "bad"}})
    assert st["marks"]["MEH|2027-03"]["v"] == 1.5
    assert "CLCL|2026-12" not in st["marks"]
    assert st["inputs"]["tvm"] == 0.2 and st["inputs"]["legs"] == "both"
    assert st["marks"]["DOCK1|2027-02"]["v"] == 1.0  # seeded desk mark survives


def test_kdrive_ingest_rejects_missing_columns(tmp_path, monkeypatch):
    monkeypatch.setattr(nsea, "_data_dir", lambda: str(tmp_path))
    bad = {"files": {"GFI_xlsx.csv": {"mtime": "x", "cols": ["date", "value"], "rows": [["2026-12-07", "1"]]}}}
    assert nsea.kdrive_ingest(json.dumps(bad).encode(), False)["ok"] is False
    cols = ["date", "instrument", "period", "periodType", "uom", "value"]
    good = {"files": {"GFI_xlsx.csv": {"mtime": "x", "cols": cols, "rows": [["2026-12-07", "TD7", "2027-02-01", "M", "PMT", "23.6"]]}}}
    assert nsea.kdrive_ingest(json.dumps(good).encode(), False)["ok"] is True


def test_bbg_prefers_live_quote_of_last_push():
    ts = {"generated": "2026-12-08T10:00:00Z", "values": {"CL1": {"2026-12-07": 80.0}, "CO1": {"2026-12-07": 90.0}},
          "series": {"CL1": {"live": 81.5}, "CO1": {}}}
    out, meta = nsea._bbg(ts)
    assert meta["date"] == "2026-12-08"
    assert out["CL"] == {"2027-01": 81.5}
    assert out["CO"] == {}  # no live quote and no row for the push day: not passed off as current


def test_freight_mark_keeps_its_unit(tmp_path, monkeypatch):
    monkeypatch.setattr(nsea, "_data_dir", lambda: str(tmp_path))
    st = nsea.marks_write({"marks": {"TD7|2027-02": {"v": 23.6, "u": "PMT"}}})
    assert st["marks"]["TD7|2027-02"]["v"] == 23.6 and st["marks"]["TD7|2027-02"]["u"] == "PMT"
