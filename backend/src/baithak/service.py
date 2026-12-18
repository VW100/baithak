"""Glue between the engine and the API: event/plan documents and API views."""
from __future__ import annotations

import datetime as dt
import secrets
from typing import Any

from . import model as M
from . import sample, scoring, watch, weather
from . import venue as V


def now_iso() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def new_event_id() -> str:
    return "ev_" + secrets.token_hex(4)


def event_from_sample(with_forecast: bool = True) -> dict[str, Any]:
    ev = sample.sample_event()
    ev.update({"id": new_event_id(), "version": 1, "createdAt": now_iso(), "isSample": True})
    if with_forecast:
        ev = with_weather(ev)
    return ev


def with_weather(ev: dict[str, Any]) -> dict[str, Any]:
    """Plan for the real forecast at the dinner hour; keep the defaults if the forecast is unavailable."""
    w = ev.get("weather") or {}
    loc = ev["venue"].get("location")
    if not loc or not w.get("date"):
        return ev
    try:
        hours = weather.fetch_night(loc["lat"], loc["lon"], w["date"])
        ev = watch.plan_for(ev, hours, w.get("planHour", 21))
        ev["weather"]["fetchedAt"] = now_iso()
    except Exception as e:  # noqa: BLE001 - offline / API down: the venue defaults still work
        ev.setdefault("weather", {})["error"] = f"Forecast unavailable ({type(e).__name__})"
    return ev


def event_from_body(body: dict[str, Any]) -> dict[str, Any]:
    ev = {
        "name": body.get("name") or "Our winter wedding",
        "subtitle": body.get("subtitle", ""),
        "venue": body.get("venue") or sample.sample_venue(),
        "households": body.get("households", []),
        "guests": body.get("guests", []),
        "rules": body.get("rules", []),
        "policies": {**sample.default_policies(), **(body.get("policies") or {})},
    }
    validate_event(ev)
    ev.update({"id": new_event_id(), "version": 1, "createdAt": now_iso(), "isSample": False})
    return ev


class BadRequest(ValueError):
    pass


def validate_event(ev: dict[str, Any]) -> None:
    hids = {h["id"] for h in ev["households"]}
    tids = {t["id"] for t in ev["venue"]["tables"]}
    gids = set()
    if len(ev["guests"]) > 1500:
        raise BadRequest("Up to 1500 guests per event")
    for g in ev["guests"]:
        for k in ("id", "name", "household"):
            if not g.get(k):
                raise BadRequest(f"Guest missing {k}")
        if g["household"] not in hids:
            raise BadRequest(f"Guest {g['id']} has unknown household {g['household']}")
        g.setdefault("side", "both")
        g.setdefault("age", "adult")
        g.setdefault("needs", [])
        g.setdefault("relation", "")
        g.setdefault("rsvp", "yes")
        gids.add(g["id"])
    for r in ev["rules"]:
        if r.get("type") not in ("apart", "together", "near", "far", "pin"):
            raise BadRequest(f"Unknown rule type {r.get('type')}")
        for k in ("a", "b", "who"):
            r[k] = [x for x in r.get(k, []) if x in gids] if k in r else r.get(k)
            if r[k] is None:
                del r[k]
        if r["type"] == "pin" and r.get("table") not in tids:
            raise BadRequest(f"Rule {r.get('id')} pins to unknown table")


def derived(ev: dict[str, Any]) -> dict[str, Any]:
    return {"tableMetrics": V.table_metrics(ev["venue"]), "heatGrid": V.heat_grid(ev["venue"])}


def make_plan(ev: dict[str, Any], result: dict[str, Any], *, version: int, mode: str,
              change_summary: str | None) -> dict[str, Any]:
    c = M.compile_event(ev)
    return {
        "version": version,
        "createdAt": now_iso(),
        "mode": mode,
        "eventVersion": ev["version"],
        "changeSummary": change_summary,
        "status": result.get("status", "MANUAL"),
        "assignment": result["assignment"],
        "unitOfGuest": c.unit_of_guest,
        "moves": result.get("moves", []),
        "newlySeated": result.get("newlySeated", []),
        "gapPct": result.get("gapPct", 0.0),
        "solveMs": result.get("solveMs", 0),
        "stats": result.get("stats", {}),
        "evaluation": scoring.evaluate(ev, result["assignment"]),
        "narrative": None,
    }


def public_event(ev: dict[str, Any]) -> dict[str, Any]:
    keys = ("id", "name", "subtitle", "venue", "households", "guests", "rules", "policies", "version", "isSample",
            "weather")
    return {k: ev.get(k) for k in keys}


def view(ev: dict[str, Any], plan: dict[str, Any] | None, dv: dict[str, Any] | None = None) -> dict[str, Any]:
    return {
        "event": public_event(ev),
        "derived": dv or derived(ev),
        "plan": plan,
        "scenarios": sample.rsvp_scenarios(ev) if ev.get("isSample") else [],
    }


def seat_lookup(ev: dict[str, Any], plan: dict[str, Any] | None, q: str) -> dict[str, Any]:
    q = (q or "").strip().lower()
    venue = ev["venue"]
    out = {"event": {"name": ev["name"], "subtitle": ev.get("subtitle", "")},
           "venue": {k: venue[k] for k in ("name", "width", "height", "tables", "features")}, "matches": []}
    if len(q) < 2 or not plan:
        return out
    tmap = {t["id"]: t for t in venue["tables"]}
    metrics = V.table_metrics(venue)
    guests = {g["id"]: g for g in ev["guests"] if g.get("rsvp", "yes") == "yes"}
    by_table: dict[str, list[str]] = {}
    for gid, tid in plan["assignment"].items():
        by_table.setdefault(tid, []).append(gid)
    for gid, g in guests.items():
        if q in g["name"].lower() and gid in plan["assignment"]:
            tid = plan["assignment"][gid]
            t = tmap[tid]
            out["matches"].append({
                "guestId": gid, "name": g["name"], "relation": g.get("relation", ""),
                "table": {"id": tid, "label": t["label"], "x": t["x"], "y": t["y"]},
                "feelsC": metrics[tid]["feelsC"], "band": metrics[tid]["band"],
                "tablemates": [guests[o]["name"] for o in by_table.get(tid, []) if o != gid and o in guests][:11],
            })
            if len(out["matches"]) >= 8:
                break
    return out


def event_from_venue(body: dict[str, Any]) -> dict[str, Any]:
    """A new wedding on a venue read from a photo, with the demo guest list (or the host's own)."""
    venue = body["venue"]
    if not venue.get("tables"):
        raise BadRequest("The venue has no tables")
    ev = sample.sample_event()
    ev["venue"] = venue
    ev["name"] = (body.get("name") or "Our winter wedding")[:80]
    date = body.get("date") or ev["weather"]["date"]
    ev["subtitle"] = f"Reception · {date} · 7 pm onwards"
    ev["weather"] = {"date": date, "startHour": 19, "endHour": 23, "planHour": 21}
    if body.get("guests") and body.get("households"):
        ev["guests"], ev["households"], ev["rules"] = body["guests"], body["households"], body.get("rules", [])
    else:
        # the demo families come along; their two VIP pins move to this venue's front tables
        vip = [t["id"] for t in venue["tables"] if t.get("vip")] or [t["id"] for t in venue["tables"][:2]]
        pins = [r for r in ev["rules"] if r["type"] == "pin"]
        for r, tid in zip(pins, vip + vip):
            r["table"] = tid
    if body.get("place"):
        try:
            loc = weather.geocode(str(body["place"])[:80])
            if loc:
                ev["venue"]["location"] = loc
        except Exception:  # noqa: BLE001 - no forecast is fine, the venue still works
            pass
    validate_event(ev)
    ev.update({"id": new_event_id(), "version": 1, "createdAt": now_iso(), "isSample": False})
    return with_weather(ev) if ev["venue"].get("location") else ev
