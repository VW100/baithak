"""Glue between the engine and the API: event/plan documents and API views."""
from __future__ import annotations

import datetime as dt
import secrets
from typing import Any

from . import model as M
from . import baseline, sample, scoring, watch, weather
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


FEATURE_TYPES = {"stage", "dj", "buffet", "washroom", "aisle", "ramp", "gate", "heater", "angithi"}


def _num(v: Any, lo: float, hi: float, what: str) -> float:
    if not isinstance(v, (int, float)) or isinstance(v, bool) or not lo <= v <= hi:
        raise BadRequest(f"{what} must be a number between {lo} and {hi}")
    return float(v)


def _whole(v: Any, lo: int, hi: int, what: str) -> int:
    n = _num(v, lo, hi, what)
    if n != int(n):
        raise BadRequest(f"{what} must be a whole number")
    return int(n)


RULE_FEATURES = {"stage", "washroom", "buffet", "dj", "ramp", "heater"}
AGES = {"adult", "elder", "infant", "child", "teen"}


def validate_venue(v: dict[str, Any]) -> None:
    if not isinstance(v, dict):
        raise BadRequest("venue must be an object")
    W = _num(v.get("width"), 10, 400, "venue width")
    H = _num(v.get("height"), 10, 400, "venue height")
    _num(v.get("ambientC", 8), -20, 40, "ambientC")
    tables = v.get("tables")
    if not isinstance(tables, list) or not 1 <= len(tables) <= 300:
        raise BadRequest("venue needs 1 to 300 tables")
    ids = set()
    for t in tables:
        if not isinstance(t, dict) or not isinstance(t.get("id"), str) or t["id"] in ids:
            raise BadRequest("every table needs a unique id")
        ids.add(t["id"])
        _num(t.get("x"), 0, W, "table x")
        _num(t.get("y"), 0, H, "table y")
        t["seats"] = _whole(t.get("seats"), 1, 30, "table seats")
        t["wheelchairSlots"] = _whole(t.get("wheelchairSlots", 0), 0, 6, "wheelchair slots")
        t["label"] = str(t.get("label") or t["id"])[:8]
    feats = v.get("features", [])
    if not isinstance(feats, list) or len(feats) > 200:
        raise BadRequest("up to 200 venue features")
    fids: set[str] = set()
    for i, f in enumerate(feats):
        if not isinstance(f, dict) or f.get("type") not in FEATURE_TYPES:
            raise BadRequest("unknown venue feature type")
        if not isinstance(f.get("id"), str) or not f["id"] or f["id"] in fids:
            f["id"] = next(c for c in (f"{f['type']}{i + 1}", f"F{i + 1}", f"F{i + 1}x") if c not in fids)
        fids.add(f["id"])
        _num(f.get("x"), -5, W + 5, "feature x")
        _num(f.get("y"), -5, H + 5, "feature y")
        for k, hi in (("w", W), ("h", H), ("radius", 60), ("strength", 1.5), ("smokeRadius", 40), ("noiseRadius", 60)):
            if k in f:
                _num(f[k], 0, hi, f"feature {k}")
        f["label"] = str(f.get("label") or f["type"])[:60]


def validate_event(ev: dict[str, Any]) -> None:
    validate_venue(ev["venue"])
    for k in ("households", "guests", "rules"):
        if not isinstance(ev.get(k), list) or not all(isinstance(x, dict) for x in ev[k]):
            raise BadRequest(f"{k} must be a list of objects")
    hids: set[str] = set()
    for h in ev["households"]:
        if not isinstance(h.get("id"), str) or not h["id"] or h["id"] in hids:
            raise BadRequest("every family needs a unique id")
        hids.add(h["id"])
        h["label"] = str(h.get("label") or h["id"])[:80]
    tids = {t["id"] for t in ev["venue"]["tables"]}
    gids: set[str] = set()
    if len(ev["guests"]) > 1500:
        raise BadRequest("Up to 1500 guests per event")
    for g in ev["guests"]:
        for k in ("id", "name", "household"):
            if not isinstance(g.get(k), str) or not g[k].strip():
                raise BadRequest(f"Guest missing {k}")
        if g["id"] in gids:
            raise BadRequest(f"Two guests share the id {g['id']}")
        if g["household"] not in hids:
            raise BadRequest(f"Guest {g['id']} has unknown household {g['household']}")
        g["name"] = g["name"].strip()[:80]
        g.setdefault("side", "both")
        g.setdefault("age", "adult")
        if g["age"] not in AGES:
            raise BadRequest(f"Guest {g['id']} has an unknown age group")
        g.setdefault("needs", [])
        if not isinstance(g["needs"], list) or not all(isinstance(n, str) for n in g["needs"]):
            raise BadRequest(f"Guest {g['id']}: needs must be a list of words")
        g.setdefault("relation", "")
        g["relation"] = str(g["relation"])[:80]
        g.setdefault("rsvp", "yes")
        gids.add(g["id"])
    rids: set[str] = set()
    for i, r in enumerate(ev["rules"]):
        if r.get("type") not in ("apart", "together", "near", "far", "pin"):
            raise BadRequest(f"Unknown rule type {r.get('type')}")
        if not isinstance(r.get("id"), str) or not r["id"] or r["id"] in rids:
            r["id"] = next(c for c in (f"R{n}" for n in range(i + 1, i + 2000)) if c not in rids
                           and c not in {x.get("id") for x in ev["rules"]})
        rids.add(r["id"])
        r["text"] = str(r.get("text") or f"{r['type']} rule")[:200]
        if r["type"] in ("near", "far") and r.get("feature") not in RULE_FEATURES:
            raise BadRequest(f"Rule {r['id']}: near/far needs a feature ({', '.join(sorted(RULE_FEATURES))})")
        if "minMeters" in r:
            _num(r["minMeters"], 0, 100, "minMeters")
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
    evaluation = scoring.evaluate(ev, result["assignment"])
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
        "evaluation": evaluation,
        "vsHandMade": baseline.compare(ev, evaluation, result["assignment"]),
        "stillCold": still_cold(ev, evaluation, result["assignment"]),
        "narrative": None,
        # the weather this plan was made for, so an undo can bring it back too
        "conditions": {"ambientC": ev["venue"].get("ambientC"), "wind": ev["venue"].get("wind"),
                       "planned": (ev.get("weather") or {}).get("planned")},
    }


def still_cold(ev: dict[str, Any], evaluation: dict[str, Any], assignment: dict[str, str]) -> list[dict[str, Any]]:
    """Elders, babies and cold-sensitive guests whose table isn't cozy."""
    labels = {t["id"]: t["label"] for t in ev["venue"]["tables"]}
    out = []
    for g in ev["guests"]:
        t = assignment.get(g["id"])
        if g.get("rsvp", "yes") == "yes" and t in evaluation["tables"] and M.is_cold_vulnerable(g) \
                and evaluation["tables"][t]["band"] != "cozy":
            out.append({"guestId": g["id"], "name": g["name"], "table": labels.get(t, t),
                        "feelsC": evaluation["tables"][t]["feelsC"]})
    return sorted(out, key=lambda x: x["feelsC"])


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
    if not out["matches"]:
        out["notComing"] = [{"name": g["name"], "relation": g.get("relation", "")} for g in ev["guests"]
                            if g.get("rsvp", "yes") != "yes" and q in g["name"].lower()][:5]
    return out


def event_from_venue(body: dict[str, Any]) -> dict[str, Any]:
    """A new wedding on a venue read from a photo, with the demo guest list (or the host's own)."""
    venue = body.get("venue")
    validate_venue(venue)
    ev = sample.sample_event()
    ev["venue"] = venue
    ev["name"] = (body.get("name") or "Our winter wedding")[:80]
    date = str(body.get("date") or ev["weather"]["date"])
    try:
        nice = dt.date.fromisoformat(date).strftime("%d %b %Y").lstrip("0")
    except ValueError:
        raise BadRequest("date must look like 2026-12-26")
    ev["subtitle"] = f"Reception · {nice} · 7 pm onwards"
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
