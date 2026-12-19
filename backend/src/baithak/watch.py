"""Night Watch: on the wedding night, look an hour ahead and re-seat only if the
weather has moved away from what the plan assumed (colder, or the wind -- and
with it the angithi smoke -- has swung round)."""
from __future__ import annotations

import copy
import datetime as dt
from typing import Any

from . import model as M
from . import venue as V
from . import weather as W

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))


def night_hour(now: dt.datetime | None = None) -> int:
    """Current local hour on the 'night clock' (1 am = 25)."""
    now = now or dt.datetime.now(IST)
    return now.hour + 24 if now.hour < 12 else now.hour


def planned_conditions(ev: dict) -> dict:
    w = ev.get("weather") or {}
    if w.get("planned"):
        return w["planned"]
    v = ev["venue"]
    wind = v.get("wind") or {"fromDeg": 0, "kmh": 0}
    return {"hour": w.get("planHour", 21), "ambientC": v.get("ambientC", 8),
            "wind": {"fromDeg": wind.get("fromDeg", 0), "kmh": wind.get("kmh", 0),
                     "label": W.wind_label(wind.get("fromDeg", 0), wind.get("kmh", 0))}}


def plan_for(ev: dict, hours: list[dict], hour: int) -> dict:
    """Event copy whose venue assumes the forecast at `hour` (no version bump)."""
    h = W.at_hour(hours, hour)
    if not h:
        raise ValueError(f"No forecast for {W.hour_label(hour)}")
    cond = W.conditions(h)
    ev2 = copy.deepcopy(ev)
    ev2["venue"] = W.apply_to_venue(ev2["venue"], cond)
    ev2.setdefault("weather", {})["planned"] = cond
    ev2["weather"]["hours"] = hours
    ev2["weather"]["fog"] = W.fog_warning(hours, ev2["weather"].get("endHour", 23))
    return ev2


def impact(ev: dict, new_venue: dict, assignment: dict[str, str]) -> list[dict[str, Any]]:
    """Who, concretely, would be worse off if we kept the current seating."""
    before, after = V.table_metrics(ev["venue"]), V.table_metrics(new_venue)
    label = {t["id"]: t["label"] for t in ev["venue"]["tables"]}
    cold: dict[str, list[str]] = {}
    smoke: dict[str, list[str]] = {}
    for g in ev["guests"]:
        t = assignment.get(g["id"])
        if not t or g.get("rsvp", "yes") != "yes":
            continue
        # elders and babies were promised a cozy table; flag it as soon as theirs stops being one
        if M.is_cold_vulnerable(g) and after[t]["feelsC"] < V.COZY_C <= before[t]["feelsC"]:
            cold.setdefault(t, []).append(g["name"])
        if "smoke_sensitive" in g.get("needs", []) and after[t]["smoke"] >= V.SMOKE_LIMIT > before[t]["smoke"]:
            smoke.setdefault(t, []).append(g["name"])
    out = []
    for t, names in sorted(cold.items()):
        out.append({"kind": "cold", "table": t, "guests": names,
                    "text": f"Table {label[t]} drops from {before[t]['feelsC']}°C to {after[t]['feelsC']}°C: "
                            f"{_names(names)} would feel the cold."})
    for t, names in sorted(smoke.items()):
        out.append({"kind": "smoke", "table": t, "guests": names,
                    "text": f"Angithi smoke reaches table {label[t]}: {_names(names)} (asthma)."})
    return out


def _names(names: list[str]) -> str:
    return ", ".join(names[:3]) + (f" and {len(names) - 3} more" if len(names) > 3 else "")


def check(ev: dict, hours: list[dict], hour: int, assignment: dict[str, str] | None = None) -> dict[str, Any]:
    """Compare the plan's assumptions with the forecast at `hour`.

    With a seating `assignment`, only re-seat if a real guest is affected
    (an elder or baby whose table turns chilly, or an asthmatic guest the smoke now reaches).
    """
    planned = planned_conditions(ev)
    h = W.at_hour(hours, hour)
    if not h:
        return {"changed": False, "reasons": [], "impact": [], "hour": hour,
                "text": f"No forecast for {W.hour_label(hour)} yet."}
    now = W.conditions(h)
    reasons = W.compare(planned, now)
    fog = W.fog_warning(hours, (ev.get("weather") or {}).get("endHour", 23))
    ev2 = plan_for(ev, hours, hour)
    hits = impact(ev, ev2["venue"], assignment) if assignment else []
    changed = bool(reasons) and (bool(hits) or assignment is None)
    out: dict[str, Any] = {"changed": changed, "reasons": reasons, "impact": hits, "hour": hour,
                           "conditions": now, "planned": planned, "fog": fog}
    when = W.hour_label(hour)
    if changed:
        out["event"] = ev2
        n = sum(len(x["guests"]) for x in hits)
        out["summary"] = (f"{when} check: " + " ".join(r["text"] for r in reasons)
                          + (f" {n} guest{'s' if n != 1 else ''} affected, trying to re-seat them." if hits else ""))
    elif reasons:
        out["text"] = (f"{when}: " + " ".join(r["text"] for r in reasons)
                       + " Nobody vulnerable is affected, so the plan stays.")
    else:
        out["text"] = f"{when}: feels like {now['ambientC']}°C, wind {now['wind']['label']}. The plan still holds."
    return out


def log_entry(result: dict, source: str, job: str | None) -> dict:
    return {
        "at": dt.datetime.now(IST).isoformat(timespec="minutes"), "source": source, "hour": result["hour"],
        "changed": result["changed"], "jobId": job,
        "text": result.get("summary") or result.get("text", ""),
    }
