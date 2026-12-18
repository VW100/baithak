"""Turns an event (venue + guests + rules + policies) into solver-ready units.

A *unit* is a group that must share a table: a household, or a slice of a
very large household. Seating units instead of people keeps families intact
by construction and shrinks the search space ~3x.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any

from . import venue as V

COLD_WEIGHT = {"infant": 8, "elder": 6, "child": 2, "teen": 1, "adult": 1}
VULNERABLE_AGES = {"infant", "elder"}
FEATURE_TYPES = ("stage", "buffet", "washroom", "dj", "ramp")


@dataclass
class Unit:
    id: str
    household: str
    label: str
    side: str
    guests: list[str]
    size: int = 0
    wheelchairs: int = 0
    smoke_sensitive: int = 0
    hearing: int = 0
    kids: int = 0
    cold_weight: int = 0
    vulnerable: int = 0
    allowed: list[str] = field(default_factory=list)
    reasons_blocked: dict[str, str] = field(default_factory=dict)


def is_cold_vulnerable(g: dict) -> bool:
    return g.get("age") in VULNERABLE_AGES or "cold_sensitive" in g.get("needs", [])


def guest_cold_weight(g: dict) -> int:
    w = COLD_WEIGHT.get(g.get("age", "adult"), 1)
    if "cold_sensitive" in g.get("needs", []):
        w += 5
    return w


def attending(event: dict) -> list[dict]:
    return [g for g in event["guests"] if g.get("rsvp", "yes") == "yes"]


@dataclass
class Compiled:
    event: dict
    venue: dict
    tables: list[dict]
    tmap: dict[str, dict]
    metrics: dict[str, dict]
    dist: dict[tuple[str, str], float]
    units: list[Unit]
    umap: dict[str, Unit]
    unit_of_guest: dict[str, str]
    guests: dict[str, dict]
    policies: dict[str, bool]
    rules: list[dict]
    fire: dict[str, float]
    problems: list[dict]


def _fire_proximity(venue: dict) -> dict[str, float]:
    out = {}
    fires = [f for f in venue["features"] if f["type"] == "angithi"]
    for t in venue["tables"]:
        p = 0.0
        for f in fires:
            d = math.hypot(t["x"] - f["x"], t["y"] - f["y"])
            p = max(p, math.exp(-((d / 5.5) ** 2)))
        out[t["id"]] = p
    return out


def compile_event(event: dict) -> Compiled:
    venue = event["venue"]
    tables = venue["tables"]
    tmap = {t["id"]: t for t in tables}
    metrics = V.table_metrics(venue)
    dist = V.table_distances(venue)
    policies = {**(event.get("policies") or {})}
    guests = {g["id"]: g for g in attending(event)}
    hh_label = {h["id"]: h for h in event.get("households", [])}
    max_seats = max(t["seats"] for t in tables)

    by_hh: dict[str, list[dict]] = {}
    for g in guests.values():
        by_hh.setdefault(g["household"], []).append(g)

    units: list[Unit] = []
    for hid, members in by_hh.items():
        chunks = [members[i:i + max_seats] for i in range(0, len(members), max_seats)]
        for ci, chunk in enumerate(chunks):
            h = hh_label.get(hid, {"label": hid, "side": chunk[0].get("side", "both")})
            u = Unit(
                id=hid if len(chunks) == 1 else f"{hid}#{ci + 1}",
                household=hid,
                label=h["label"] if len(chunks) == 1 else f"{h['label']} ({ci + 1}/{len(chunks)})",
                side=h.get("side", "both"),
                guests=[g["id"] for g in chunk],
            )
            for g in chunk:
                needs = g.get("needs", [])
                u.size += 1
                u.wheelchairs += "wheelchair" in needs
                u.smoke_sensitive += "smoke_sensitive" in needs
                u.hearing += "hearing" in needs
                u.kids += g.get("age") in ("child", "infant")
                u.cold_weight += guest_cold_weight(g)
                u.vulnerable += is_cold_vulnerable(g)
            units.append(u)

    unit_of_guest = {gid: u.id for u in units for gid in u.guests}
    umap = {u.id: u for u in units}
    problems: list[dict] = []

    # Hard domain filters (policies + pins).
    pins: dict[str, tuple[str, dict]] = {}
    for r in event.get("rules", []):
        if r.get("type") == "pin" and r.get("hard", True) and r.get("enabled", True):
            for gid in r.get("who", []):
                if gid in unit_of_guest:
                    pins[unit_of_guest[gid]] = (r["table"], r)

    for u in units:
        for t in tables:
            m = metrics[t["id"]]
            if t["seats"] < u.size:
                u.reasons_blocked[t["id"]] = "table too small for the family"
                continue
            if policies.get("wheelchairAccess", True) and u.wheelchairs and t.get("wheelchairSlots", 0) < u.wheelchairs:
                u.reasons_blocked[t["id"]] = "no wheelchair access"
                continue
            if policies.get("smokeFree", True) and u.smoke_sensitive and m["smoke"] >= V.SMOKE_LIMIT:
                u.reasons_blocked[t["id"]] = "angithi smoke"
                continue
            if u.id in pins and pins[u.id][0] != t["id"]:
                u.reasons_blocked[t["id"]] = "pinned elsewhere"
                continue
            u.allowed.append(t["id"])
        if not u.allowed:
            problems.append({
                "kind": "no-valid-table",
                "unit": u.id,
                "text": f"No table works for {u.label}: " + _summarise_blocks(u.reasons_blocked),
            })

    rules = [r for r in event.get("rules", []) if r.get("enabled", True)]
    for r in rules:
        if r["type"] == "apart":
            ua = {unit_of_guest[g] for g in r.get("a", []) if g in unit_of_guest}
            ub = {unit_of_guest[g] for g in r.get("b", []) if g in unit_of_guest}
            if ua & ub and r.get("hard", True):
                problems.append({"kind": "apart-same-family", "rule": r["id"],
                                 "text": f"“{r['text']}” names people from the same family, who always sit together."})

    return Compiled(
        event=event, venue=venue, tables=tables, tmap=tmap, metrics=metrics, dist=dist,
        units=units, umap=umap, unit_of_guest=unit_of_guest, guests=guests,
        policies=policies, rules=rules, fire=_fire_proximity(venue), problems=problems,
    )


def _summarise_blocks(blocks: dict[str, str]) -> str:
    counts: dict[str, int] = {}
    for why in blocks.values():
        counts[why] = counts.get(why, 0) + 1
    return ", ".join(f"{n} tables ruled out ({why})" for why, n in sorted(counts.items(), key=lambda x: -x[1]))


def capacity_checks(c: Compiled) -> list[dict]:
    """Cheap counting arguments that catch most impossible requests before solving."""
    out = []
    seats = sum(t["seats"] for t in c.tables)
    n = sum(u.size for u in c.units)
    if n > seats:
        out.append({"kind": "too-many-guests",
                    "text": f"{n} guests but only {seats} seats. Add {math.ceil((n - seats) / 10)} more table(s)."})
    if c.policies.get("wheelchairAccess", True):
        wc = sum(u.wheelchairs for u in c.units)
        slots = sum(t.get("wheelchairSlots", 0) for t in c.tables)
        if wc > slots:
            out.append({"kind": "wheelchair-slots",
                        "text": f"{wc} wheelchair users but only {slots} wheelchair spots on the paved aisle."})
    if c.policies.get("smokeFree", True):
        need = sum(u.size for u in c.units if u.smoke_sensitive)
        free = sum(t["seats"] for t in c.tables if c.metrics[t["id"]]["smoke"] < V.SMOKE_LIMIT)
        if need > free:
            out.append({"kind": "smoke-free-seats",
                        "text": f"{need} seats needed away from angithi smoke, only {free} available."})
    return out


def feature_proximity(c: Compiled, tid: str, feature: str) -> float:
    """1.0 right next to the feature, ~0 at 25m+."""
    if feature == "heater":
        d = c.metrics[tid]["nearestHeat"]["m"]
    else:
        d = c.metrics[tid]["dist"].get(feature, 999.0)
    return math.exp(-((d / 14.0) ** 2))


def units_for(c: Compiled, gids: list[str]) -> list[str]:
    seen: list[str] = []
    for g in gids:
        u = c.unit_of_guest.get(g)
        if u and u not in seen:
            seen.append(u)
    return seen


def describe_guest(g: dict[str, Any]) -> str:
    return f"{g['name']} ({g.get('relation', g.get('age', ''))})"
