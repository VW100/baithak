"""Step Functions task Lambda for the light steps: check, score, narrate."""
from __future__ import annotations

from typing import Any

from baithak import model as M
from baithak import nova, service, store


def handler(event: dict, context: Any) -> dict:
    action = event["action"]
    eid = event["eventId"]
    got = store.get_event(eid)
    if not got:
        raise ValueError(f"event {eid} not found")
    ev, _ = got
    if action == "check":
        c = M.compile_event(ev)
        conflicts = c.problems + M.capacity_checks(c)
        return {"ok": not conflicts, "conflicts": conflicts, "guests": len(c.guests), "families": len(c.units)}
    if action == "score":
        cands = event.get("candidates") or []
        good = [c for c in cands if c.get("ok")]
        if not good:
            conflicts = next((c["conflicts"] for c in cands if c.get("conflicts")), [])
            if not conflicts:  # every run errored (e.g. the account was busy): fail the job, the UI offers a retry
                raise RuntimeError("All solver runs failed; please try again")
            return {"ok": False, "planVersion": None, "score": None, "conflicts": conflicts}
        best = max(good, key=lambda c: c.get("objective") or 0)
        draft = store.get_draft(eid, f"{event['jobId']}#{best['seed']}")
        draft["portfolio"] = [{"seed": c["seed"], "strategy": c.get("strategy"), "status": c.get("status"),
                               "objective": c.get("objective")} for c in cands]
        v = store.next_plan_version(eid)
        plan = service.make_plan(ev, draft, version=v, mode=event.get("mode", "fresh"),
                                 change_summary=event.get("changeSummary"))
        plan["portfolio"] = draft["portfolio"]
        store.put_plan(eid, plan)
        return {"ok": True, "planVersion": v, "score": plan["evaluation"]["score"], "conflicts": []}
    if action == "narrate":
        v = int(event["planVersion"])
        plan = store.get_plan(eid, v)
        plan["narrative"] = nova.host_summary(_facts(ev, plan))
        store.put_plan(eid, plan)
        return {"ok": True}
    raise ValueError(f"unknown action {action}")


def _facts(ev: dict, plan: dict) -> dict:
    e = plan["evaluation"]
    guests = {g["id"]: g for g in ev["guests"]}
    rules = {r["id"]: r for r in ev["rules"]}
    feuds = [{"rule": rules[rid]["text"], "reason": rules[rid].get("reason", ""), "outcome": o["detail"]}
             for rid, o in e["rules"].items() if rid in rules and rules[rid]["type"] == "apart" and not o.get("na")]
    cold = [{"name": guests[g]["name"], "relation": guests[g].get("relation", ""),
             "feelsC": e["tables"][t]["feelsC"]}
            for g, t in plan["assignment"].items()
            if g in guests and guests[g]["age"] in ("elder", "infant") and e["tables"][t]["band"] == "chilly"]
    n_cold, cold = len(cold), cold[:4]
    vip = []
    for g in guests.values():
        if any(k in g.get("relation", "") for k in ("Dadi", "Nani", "Dadaji")) and g["id"] in plan["assignment"]:
            t = plan["assignment"][g["id"]]
            vip.append({"name": g["name"], "relation": g["relation"], "table": t.lstrip("T0"),
                        "feelsC": e["tables"][t]["feelsC"]})
    moved = {}
    for mv in plan.get("moves", []):
        hh = guests.get(mv["guest"], {}).get("household")
        moved.setdefault(hh, 0)
        moved[hh] += 1
    warm = next((c for c in e["cards"] if c["key"] == "warm"), None)
    feuds_ok = next((c for c in e["cards"] if c["key"] == "feuds"), None)
    return {
        "event": ev["name"], "guestsSeated": len(plan["assignment"]),
        "warmth": (f"{warm['value']} of {warm['total']} elders and infants are at cozy tables (17C+); "
                   f"{n_cold} at chilly tables; the rest at fine tables") if warm else None,
        "feudsKeptApart": f"{feuds_ok['value']} of {feuds_ok['total']}" if feuds_ok else None,
        "scorecards": [{"key": c["key"], "what": c["label"], "value": c["value"], "of": c["total"]} for c in e["cards"]],
        "wishesNotGranted": [{"rule": rules[rid]["text"], "outcome": o.get("detail", "")}
                             for rid, o in e["rules"].items() if rid in rules and rules[rid]["type"] != "apart"
                             and not o.get("na") and not o.get("ok", True)][:3],
        "feuds": feuds, "grandparents": vip[:4], "eldersStillChilly": cold,
        "lateChange": plan.get("changeSummary"), "guestsMoved": len(plan.get("moves", [])),
        "familiesMoved": len(moved), "newlySeated": len(plan.get("newlySeated", [])),
        "outsideFeelsC": f"{ev['venue'].get('ambientC')}C outside at the planned hour (cold without heaters)",
    }
