import copy
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src"))

from baithak import changes, sample, scoring, solver, venue  # noqa: E402
from baithak.nova import plain_text  # noqa: E402


@pytest.fixture(scope="module")
def event():
    return sample.sample_event()


@pytest.fixture(scope="module")
def plan(event):
    return solver.solve(event, time_limit=8, workers=4)


def test_venue_has_warm_and_cold_tables(event):
    m = venue.table_metrics(event["venue"])
    bands = {x["band"] for x in m.values()}
    assert bands == {"cozy", "okay", "chilly"}
    assert any(x["smoke"] >= venue.SMOKE_LIMIT for x in m.values())


def test_fresh_plan_breaks_no_hard_rule(event, plan):
    assert plan["status"] in ("OPTIMAL", "FEASIBLE")
    ev = scoring.evaluate(event, plan["assignment"])
    assert ev["violations"] == []
    assert len(plan["assignment"]) == 400
    cards = {c["key"]: c for c in ev["cards"]}
    for key in ("feuds", "wheelchair", "smoke"):
        assert cards[key]["value"] == cards[key]["total"], key


def test_no_elder_or_infant_left_in_the_cold(event, plan):
    ev = scoring.evaluate(event, plan["assignment"])
    guests = {g["id"]: g for g in event["guests"]}
    cold = [g for g, t in plan["assignment"].items()
            if guests[g]["age"] in ("elder", "infant") and ev["tables"][t]["band"] == "chilly"]
    assert cold == []


def test_late_family_repair_moves_few_guests(event, plan):
    late = sample.rsvp_scenarios(event)[0]
    ev2, _ = changes.apply_change(event, late)
    res = solver.solve(ev2, baseline=plan["assignment"], time_limit=8, workers=4)
    assert len(res["newlySeated"]) == 6
    assert len(res["moves"]) <= 12
    assert scoring.evaluate(ev2, res["assignment"])["violations"] == []


def test_dropout_moves_nobody(event, plan):
    ev2, _ = changes.apply_change(event, {"remove": {"match": "Bunty Sharma"}})
    res = solver.solve(ev2, baseline=plan["assignment"], time_limit=5, workers=4)
    assert res["moves"] == []


def test_clashing_rules_are_named(event):
    bad = copy.deepcopy(event)
    bad["rules"] += [
        {"id": "R98", "type": "pin", "who": ["G006"], "table": "T12", "hard": True, "text": "Pappu at 12"},
        {"id": "R99", "type": "pin", "who": ["G010"], "table": "T13", "hard": True, "text": "Tinku at 13"},
    ]
    res = solver.solve(bad, time_limit=5, workers=2)
    assert res["status"] == "INFEASIBLE"
    keys = set(res["conflicts"][0]["keys"])
    assert {"rule:R98", "rule:R99", "rule:R1"} <= keys


def test_too_many_guests_is_caught_before_solving(event):
    big = copy.deepcopy(event)
    big["venue"]["tables"] = big["venue"]["tables"][:20]
    big["rules"] = [r for r in big["rules"] if r["type"] != "pin"]
    res = solver.solve(big, time_limit=2)
    assert res["stage"] == "precheck"
    assert any(c["kind"] == "too-many-guests" for c in res["conflicts"])


def test_plain_text_strips_markdown():
    assert plain_text("### Title\n\nAll **400** guests seated.") == "All 400 guests seated."
