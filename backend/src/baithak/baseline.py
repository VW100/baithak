"""What a family would do by hand, so the plan can show what Baithak changed.

The usual paper chart: go down the guest list family by family and fill the
tables front to back, moving to the next table when a family doesn't fit.
Nobody checks heaters, gates, smoke, ramps or who isn't talking to whom.
"""
from __future__ import annotations

from typing import Any

from . import model as M
from . import scoring


def hand_made(event: dict) -> dict[str, str]:
    c = M.compile_event(event)
    free = {t["id"]: t["seats"] for t in c.tables}
    order = [t["id"] for t in sorted(c.tables, key=lambda t: (t["y"], t["x"]))]
    seat: dict[str, str] = {}
    i = 0
    for u in c.units:  # units come out in guest-list order
        for j in list(range(i, len(order))) + list(range(0, i)):
            t = order[j]
            if free[t] >= u.size:
                free[t] -= u.size
                for g in u.guests:
                    seat[g] = t
                i = j
                break
    return seat


def _counts(event: dict, ev_: dict[str, Any], seat: dict[str, str]) -> dict[str, int]:
    guests = {g["id"]: g for g in event["guests"] if g.get("rsvp", "yes") == "yes"}
    tables = ev_["tables"]
    rules = {r["id"]: r for r in event.get("rules", [])}
    aisle = {t["id"] for t in event["venue"]["tables"] if t.get("wheelchairSlots", 0) > 0}
    vuln = [g for g in seat if M.is_cold_vulnerable(guests[g])]
    return {
        "notCozy": sum(1 for g in vuln if tables[seat[g]]["feelsC"] < 17),
        "chilly": sum(1 for g in vuln if tables[seat[g]]["band"] == "chilly"),
        "feuds": sum(1 for rid, o in ev_["rules"].items()
                     if rid in rules and rules[rid]["type"] == "apart" and not o.get("na") and not o["ok"]),
        "wheelchair": sum(1 for g in seat if "wheelchair" in guests[g].get("needs", []) and seat[g] not in aisle),
        "smoke": sum(1 for v in ev_["violations"] if v["kind"] == "smoke"),
    }


def compare(event: dict, plan_eval: dict[str, Any], plan_seat: dict[str, str]) -> dict[str, Any]:
    """Side-by-side numbers: a hand-made chart vs this plan (only the rows where they differ)."""
    seat = hand_made(event)
    base_eval = scoring.evaluate(event, seat)
    a, b = _counts(event, base_eval, seat), _counts(event, plan_eval, plan_seat)
    rows = [
        ("notCozy", "Elders & babies without a cozy seat"),
        ("feuds", "Feuds seated too close"),
        ("wheelchair", "Wheelchair users off the paved aisle"),
        ("smoke", "Asthmatic guests in angithi smoke"),
        ("chilly", "Elders & babies at a chilly table"),
    ]
    return {"label": "A hand-made chart (families in list order, front tables first)",
            "score": base_eval["score"],
            "rows": [{"key": k, "label": lab, "handMade": a[k], "baithak": b[k]} for k, lab in rows if a[k] != b[k]]}
