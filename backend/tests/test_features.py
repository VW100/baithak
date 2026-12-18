"""Offline tests for Night Watch, the heater planner, sketch import and RSVP changes."""
import random
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from baithak import changes, heaters, layout, sample, solver, watch  # noqa: E402
from baithak.nova import needs_from_words  # noqa: E402


def night(feels_by_hour, wind_by_hour=None):
    wind_by_hour = wind_by_hour or {}
    return [{"time": f"2026-12-23T{h % 24:02d}:00", "hour": h, "tempC": f + 1, "feelsC": f,
             "windKmh": wind_by_hour.get(h, (2.0, 100))[0], "windFromDeg": wind_by_hour.get(h, (2.0, 100))[1],
             "visibilityM": 60 if h >= 23 else 3000} for h, f in feels_by_hour.items()]


@pytest.fixture(scope="module")
def planned():
    ev = sample.sample_event()
    hours = night({19: 14.6, 20: 13.1, 21: 11.5, 22: 9.8, 23: 3.5, 24: 3.3})  # 23: brutal, so someone is always hit
    ev = watch.plan_for(ev, hours, 21)
    plan = solver.solve(ev, time_limit=8, workers=4)
    return ev, hours, plan["assignment"]


def test_watch_holds_when_nothing_much_changes(planned):
    ev, hours, assignment = planned
    res = watch.check(ev, hours, 22, assignment)
    assert res["changed"] is False
    assert "holds" in res["text"]


def test_watch_reseats_when_elders_lose_their_cozy_table(planned):
    ev, hours, assignment = planned
    res = watch.check(ev, hours, 23, assignment)
    assert res["reasons"][0]["kind"] == "colder"
    assert res["changed"] and res["impact"]
    assert res["event"]["venue"]["ambientC"] == 3.5
    assert res["fog"]["visibilityM"] == 60


def test_watch_ignores_cold_that_hurts_nobody(planned):
    ev, hours, _ = planned
    nobody = {}  # no one seated yet -> nothing to protect
    res = watch.check(ev, hours, 23, nobody)
    assert res["changed"] is False


def test_heater_plan_finds_a_layout_with_nobody_chilly():
    ev = sample.sample_event()
    ev["venue"]["ambientC"] = 8.6
    plan = heaters.plan(ev, price=2000, max_heaters=12)
    best = plan["options"][plan["recommended"]]
    assert best["chillyGuests"] == min(o["chillyGuests"] for o in plan["options"])
    assert best["vulnerableCozy"] == best["vulnerableTotal"]
    aisle = next(f for f in ev["venue"]["features"] if f["type"] == "aisle")
    for p in best["positions"]:   # never in the wheelchair aisle
        assert not (aisle["x"] <= p["x"] <= aisle["x"] + aisle["w"] and aisle["y"] <= p["y"] <= aisle["y"] + aisle["h"])


def test_sketch_reading_is_cleaned_into_a_grid():
    rnd = random.Random(3)
    cols, rows = [4.5, 10.5, 16.5, 22.5, 33.5, 39.5, 45.5], [9, 14.5, 20, 25.5, 31, 36.5]
    raw = {"widthM": 56, "heightM": 40, "tables": [
        {"label": str(i), "x": (x + rnd.uniform(-0.8, 0.8)) / 56, "y": (y + rnd.uniform(-0.8, 0.8)) / 40}
        for i, (x, y) in enumerate(((x, y) for y in rows for x in cols), start=1)],
        "features": [{"type": "stage", "x": 0.5, "y": 0.075, "w": 0.28, "h": 0.1},
                     {"type": "aisle", "x": 0.5, "y": 0.58, "w": 0.07, "h": 0.85},
                     {"type": "gate", "x": 0.52, "y": 0.97}]}
    v = layout.build_venue(raw, "Test lawn")
    assert len(v["tables"]) == 42
    assert len({t["x"] for t in v["tables"]}) == 7 and len({t["y"] for t in v["tables"]}) == 6
    gate = next(f for f in v["features"] if f["type"] == "gate")
    assert gate["y"] == 40  # snapped onto the boundary
    assert sum(t["accessible"] for t in v["tables"]) == 12  # the two columns beside the path
    assert sum(t["vip"] for t in v["tables"]) == 2


def test_batch_rsvp_changes():
    ev = sample.sample_event()
    rekha = next(h for h in ev["households"] if h["label"].startswith("Rekha Bua"))
    ev2, summary = changes.apply_many(ev, [
        {"addTo": {"household": rekha["id"], "guests": [{"name": "Dinesh's mother", "age": "elder", "needs": ["walker"]}]}},
        {"remove": {"match": "Kunal Mathur"}},
        {"update": {"match": "Pinky Sharma", "addNeeds": ["smoke_sensitive"]}},
    ])
    assert "joining Rekha Bua" in summary and "can't make it" in summary
    new = [g for g in ev2["guests"] if g["name"] == "Dinesh's mother"][0]
    assert new["household"] == rekha["id"] and new["late"]
    assert next(g for g in ev2["guests"] if g["name"] == "Kunal Mathur")["rsvp"] == "no"


@pytest.mark.parametrize("text,need", [
    ("unko chalne mein thodi dikkat hai", "walker"),
    ("khaansi hai, angithi ke dhuen se door rakhna", "smoke_sensitive"),
    ("Pinky ko thand lag gayi hai", "cold_sensitive"),
    ("Nani ko kam sunai deta hai", "hearing"),
])
def test_hinglish_need_words(text, need):
    assert need in needs_from_words(text)
