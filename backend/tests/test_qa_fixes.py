"""Fixes from the judge's-eye QA pass."""
import math

from baithak import changes, heaters, layout, nova, sample, scoring, service


def ev():
    e = sample.sample_event()
    e.update({"id": "ev_test0002", "version": 1})
    return e


def first_names(e):
    out = {}
    for g in e["guests"]:
        if g.get("rsvp", "yes") == "yes":
            out.setdefault(nova._first_name(g["name"]), []).append(g)
    return out


def test_shared_first_name_asks_which_one(monkeypatch):
    e = ev()
    shared = next(n for n, gs in first_names(e).items() if len({g["household"] for g in gs}) > 1 and len(n) >= 3)
    monkeypatch.setattr(nova, "_call_tool", lambda *a, **k: (_ for _ in ()).throw(AssertionError("no model call")))
    out = nova.parse_rule(e, f"Keep {shared.capitalize()} near the stage")
    assert out["rule"] is None and "Which one" in out["interpretation"] and len(out["options"]) >= 2
    assert all(o["text"] != f"Keep {shared.capitalize()} near the stage" for o in out["options"])


def test_same_family_and_gate_get_straight_answers(monkeypatch):
    e = ev()
    fam = {}
    for g in e["guests"]:
        fam.setdefault(g["household"], []).append(g)
    a, b = next(v for v in fam.values() if len(v) >= 2)[:2]
    monkeypatch.setattr(nova, "_call_tool", lambda *a_, **k: {"type": "apart", "a": [a["id"]], "b": [b["id"]], "text": "x"})
    out = nova.parse_rule(e, f"Seat {a['name']} and {b['name']} at different tables")
    assert out["rule"] is None and "same family" in out["interpretation"]
    g = e["guests"][0]
    monkeypatch.setattr(nova, "_call_tool", lambda *a_, **k: {"type": "near", "who": [g["id"]], "feature": "ramp", "text": "x"})
    out = nova.parse_rule(e, f"Put {g['name']} next to the side gate")
    assert out["rule"] is None and "gate" in out["interpretation"]


def test_named_people_beat_a_wrong_guess(monkeypatch):
    e = ev()
    uniq = [gs[0] for n, gs in first_names(e).items() if len(gs) == 1 and len(n) >= 4]
    p, q = next((x, y) for x in uniq for y in uniq if x["household"] != y["household"])
    wrong = next(g for g in e["guests"] if g["household"] not in (p["household"], q["household"]))
    monkeypatch.setattr(nova, "_call_tool", lambda *a_, **k: {"type": "apart", "a": [p["id"]], "b": [wrong["id"]], "text": "x"})
    out = nova.parse_rule(e, f"Keep {p['name'].split()[0]} and {q['name'].split()[0]} apart")
    assert out["rule"]["a"] == [p["id"]] and out["rule"]["b"] == [q["id"]] and out["affects"]["b"] == [q["name"]]


def test_summary_overclaims_are_caught():
    cards = [{"key": "wishes", "what": "Seating wishes granted", "value": 8, "of": 9},
             {"key": "warm", "what": "Elders & infants cozy", "value": 64, "of": 76}]
    assert nova.overclaims("All seating wishes were granted.", cards)
    assert nova.overclaims("Everyone is comfortably seated and warm.", cards)
    assert not nova.overclaims("8 of 9 seating wishes were granted; 64 of 76 elders are cozy.", cards)
    s = nova.factual_summary({"scorecards": cards, "wishesNotGranted": [{"rule": "Cousins near the DJ"}]})
    assert "8 of 9" in s and "Cousins near the DJ" in s and "All" not in s


def test_photo_tables_never_overlap():
    raw = {"widthM": 50, "heightM": 36, "tables": [{"x": 0.1 + 0.02 * i, "y": 0.5, "label": str(i + 1)} for i in range(6)]
           + [{"x": 0.5, "y": 0.9, "label": "7"}],
           "features": [{"type": "washroom", "x": 0.5, "y": 0.92, "w": 0.14, "h": 0.1}]}
    v = layout.build_venue(raw, "test")
    ts = v["tables"]
    assert min(math.hypot(a["x"] - b["x"], a["y"] - b["y"]) for i, a in enumerate(ts) for b in ts[i + 1:]) >= 5.4
    w = next(f for f in v["features"] if f["type"] == "washroom")
    for t in ts:  # chairs clear of the washroom box
        assert not (w["x"] - 2.6 < t["x"] < w["x"] + w["w"] + 2.6 and w["y"] - 2.6 < t["y"] < w["y"] + w["h"] + 2.6)


def test_heaters_never_stand_among_chairs():
    v = sample.sample_venue()
    for x, y in heaters.candidates(v):
        assert min(math.hypot(x - t["x"], y - t["y"]) for t in v["tables"]) >= 3.2


def test_plain_words_still_cold_and_not_coming():
    e = ev()
    g = e["guests"][5]
    new, summary = changes.apply_change(e, {"update": {"match": g["id"], "addNeeds": ["cold_sensitive", "smoke_sensitive"]}})
    assert "_" not in summary and "warm seat" in summary
    t0 = e["venue"]["tables"][0]["id"]
    assign = {x["id"]: t0 for x in e["guests"][:10]}
    ev_ = scoring.evaluate(e, assign)
    cold = service.still_cold(e, ev_, assign)
    assert all(c["feelsC"] < 17 for c in cold)
    e["guests"][7]["rsvp"] = "no"
    plan = {"assignment": {x["id"]: t0 for x in e["guests"] if x.get("rsvp", "yes") == "yes"}}
    out = service.seat_lookup(e, plan, e["guests"][7]["name"])
    if not out["matches"]:
        assert out["notComing"][0]["name"] == e["guests"][7]["name"]
