"""Heater planner: how many patio heaters to rent, and where to put them.

Decorators usually place heaters by feel. We size them for the coldest hour
of the event (from the forecast), then add heaters one at a time where they
create the most *useful* cozy seats: seats for families with elders or
babies, with extra weight on aisle tables for wheelchair users. Each option
is checked by actually seating the guests (greedy seating) and counting how
many elders and babies end up somewhere cozy.

Heaters never go in the paved wheelchair aisle, on the stage or right next
to an angithi.
"""
from __future__ import annotations

import copy
import math
from typing import Any

from . import model as M
from . import venue as V
from .greedy import greedy

HEATER = {"radius": 11, "strength": 0.75}
MAX_HEATERS = 14


DEFAULT_MARGIN_C = 2.0   # forecasts days ahead move by a few degrees; size for a bit colder


def design_conditions(ev: dict, margin: float = DEFAULT_MARGIN_C) -> dict[str, Any]:
    """Size for the coldest forecast hour inside the event window, minus a safety margin
    (fallback: the venue's own ambient)."""
    w = ev.get("weather") or {}
    hours = [h for h in w.get("hours", []) if w.get("startHour", 19) <= h["hour"] <= w.get("endHour", 23)]
    if hours:
        h = min(hours, key=lambda x: x["feelsC"])
        return {"hour": h["hour"], "forecastC": h["feelsC"], "marginC": margin,
                "ambientC": round(h["feelsC"] - margin, 1), "source": "forecast"}
    amb = ev["venue"].get("ambientC", 8)
    return {"hour": None, "forecastC": amb, "marginC": 0.0, "ambientC": amb, "source": "venue"}


def _blocked(venue: dict, x: float, y: float) -> bool:
    if not (1.5 <= x <= venue["width"] - 1.5 and 1.5 <= y <= venue["height"] - 1.5):
        return True
    for f in venue["features"]:
        if f["type"] in ("stage", "buffet", "washroom", "dj", "aisle", "ramp"):
            if V.feature_distance(x, y, f) < 1.2:
                return True
        elif f["type"] == "angithi" and math.hypot(x - f["x"], y - f["y"]) < 4.0:
            return True
    for t in venue["tables"]:
        if math.hypot(x - t["x"], y - t["y"]) < 3.2:   # chairs reach ~2.65 m from a table's centre
            return True
    return False


def candidates(venue: dict) -> list[tuple[float, float]]:
    """Gaps between neighbouring tables: midpoints of close pairs and centres of table squares."""
    pts: list[tuple[float, float]] = []
    tabs = venue["tables"]
    for i, a in enumerate(tabs):
        for b in tabs[i + 1:]:
            d = math.hypot(a["x"] - b["x"], a["y"] - b["y"])
            if d <= 10.5:
                pts.append(((a["x"] + b["x"]) / 2, (a["y"] + b["y"]) / 2))
    for a in tabs:
        near = sorted(tabs, key=lambda b: math.hypot(a["x"] - b["x"], a["y"] - b["y"]))[1:4]
        if len(near) == 3:
            pts.append(((a["x"] + sum(b["x"] for b in near)) / 4, (a["y"] + sum(b["y"] for b in near)) / 4))
    out: list[tuple[float, float]] = []
    for x, y in pts:
        x, y = round(x * 2) / 2, round(y * 2) / 2
        if _blocked(venue, x, y) or any(math.hypot(x - u, y - v) < 2.5 for u, v in out):
            continue
        out.append((x, y))
    return out


def with_heaters(venue: dict, positions: list[tuple[float, float]], ambient: float | None = None) -> dict:
    v = copy.deepcopy(venue)
    v["features"] = [f for f in v["features"] if f["type"] != "heater"]
    for i, (x, y) in enumerate(positions, start=1):
        v["features"].append({"id": f"H{i}", "type": "heater", "label": f"Patio heater {i}", "x": x, "y": y, **HEATER})
    if ambient is not None:
        v["ambientC"] = ambient
    return v


def _demand(c: M.Compiled) -> tuple[int, int, int]:
    seats = sum(u.size for u in c.units if u.vulnerable)
    aisle = sum(u.size for u in c.units if u.vulnerable and u.wheelchairs)
    return seats, aisle, sum(u.size for u in c.units)


def _proxy(venue: dict, demand: tuple[int, int, int]) -> float:
    """Useful warm seats: cozy seats for families with elders/babies (aisle seats count extra),
    and at least 'okay' (>=14C) seats for everybody else."""
    m = V.table_metrics(venue)
    cozy = sum(t["seats"] for t in venue["tables"] if m[t["id"]]["band"] == "cozy")
    cozy_aisle = sum(t["seats"] for t in venue["tables"] if m[t["id"]]["band"] == "cozy" and t.get("wheelchairSlots"))
    ok = sum(t["seats"] for t in venue["tables"] if m[t["id"]]["band"] != "chilly")
    warmth = sum(m[t["id"]]["warmth"] for t in venue["tables"])
    seats, aisle, everyone = demand
    return 3 * min(cozy, seats * 1.15) + 4 * min(cozy_aisle, aisle * 1.3 + 10) + min(ok, everyone * 1.03) + 0.5 * warmth


def estimate(ev: dict, venue: dict) -> dict[str, Any]:
    """Seat everyone greedily on this layout and count elders/babies at cozy tables."""
    e2 = dict(ev)
    e2["venue"] = venue
    c = M.compile_event(e2)
    placed = greedy(c)
    vuln = [g for g in c.guests.values() if M.is_cold_vulnerable(g)]
    cozy = 0
    for g in vuln:
        t = placed.get(c.unit_of_guest[g["id"]])
        if t and c.metrics[t]["band"] == "cozy":
            cozy += 1
    chilly = sum(c.umap[u].size for u, t in placed.items() if c.metrics[t]["band"] == "chilly")
    return {"vulnerableCozy": cozy, "vulnerableTotal": len(vuln), "chillyGuests": chilly,
            "cozyTables": sum(1 for t in venue["tables"] if c.metrics[t["id"]]["band"] == "cozy"),
            "seated": sum(len(c.umap[u].guests) for u in placed)}


def plan(ev: dict, price: float = 2000.0, max_heaters: int = MAX_HEATERS,
         margin: float = DEFAULT_MARGIN_C) -> dict[str, Any]:
    design = design_conditions(ev, margin)
    base = with_heaters(ev["venue"], [], design["ambientC"])
    current_pos = [(f["x"], f["y"]) for f in ev["venue"]["features"] if f["type"] == "heater"]
    c0 = M.compile_event({**ev, "venue": base})
    demand = _demand(c0)
    cands = candidates(base)

    chosen: list[tuple[float, float]] = []
    order: list[tuple[float, float]] = []
    for _ in range(min(max_heaters, len(cands))):
        best, best_val = None, -1e9
        for p in cands:
            if p in chosen:
                continue
            val = _proxy(with_heaters(base, chosen + [p]), demand)
            if val > best_val:
                best, best_val = p, val
        chosen.append(best)
        order.append(best)

    options = []
    for n in range(0, len(order) + 1):
        venue_n = with_heaters(base, order[:n])
        est = estimate(ev, venue_n)
        options.append({"n": n, "positions": [{"x": x, "y": y} for x, y in order[:n]], "cost": round(n * price), **est})
    cur = {"n": len(current_pos), "positions": [{"x": x, "y": y} for x, y in current_pos],
           "cost": round(len(current_pos) * price), **estimate(ev, with_heaters(base, current_pos))}
    best_cozy = max(o["vulnerableCozy"] for o in options)
    target = max(best_cozy, cur["vulnerableCozy"])
    floor = min(o["chillyGuests"] for o in options)
    rec = next((o for o in options if o["vulnerableCozy"] >= target and o["chillyGuests"] <= floor), options[-1])
    rec = _polish(ev, base, rec, cands, demand, price)
    options[rec["n"]] = rec
    saving = cur["cost"] - rec["cost"]
    when = f"at {design['hour'] % 12 or 12} {'am' if design['hour'] % 24 < 12 else 'pm'}" if design["hour"] else "on the night"
    others = "everyone" if rec["chillyGuests"] == 0 else f"all but {rec['chillyGuests']} guests"
    if rec["n"] < cur["n"]:
        note = (f"{rec['n']} heaters in the right spots keep all {rec['vulnerableCozy']} elders and babies cozy and "
                f"{others} at 14°C or more {when}, even at {design['ambientC']}°C outside{_margin_note(design)}. "
                f"That's {cur['n'] - rec['n']} fewer than today.")
    elif rec["n"] > cur["n"]:
        note = (f"At {design['ambientC']}°C {when}, your {cur['n']} heaters leave {cur['chillyGuests']} guests at chilly tables"
                f" and {cur['vulnerableTotal'] - cur['vulnerableCozy']} elders or babies without a cozy seat. "
                f"{rec['n']} heaters in these spots fix that.")
    else:
        note = f"{cur['n']} heaters is the right number for {design['ambientC']}°C {when}; the suggested spots spread the warmth better."
    return {"design": design, "pricePerHeater": price, "current": cur, "options": options,
            "recommended": rec["n"], "saving": saving, "note": note,
            "candidates": [{"x": x, "y": y} for x, y in cands]}


def _margin_note(design: dict) -> str:
    return f" (forecast {design['forecastC']}°C minus a {design['marginC']:g}°C margin)" if design.get("marginC") else ""


def _polish(ev: dict, base: dict, opt: dict, cands: list, demand: tuple, price: float) -> dict:
    """One pass of swaps on the recommended layout: move a heater if that seats more elders cozily."""
    pos = [(p["x"], p["y"]) for p in opt["positions"]]
    best = opt
    for i in range(len(pos)):
        for p in cands:
            if p in pos:
                continue
            trial = pos[:i] + [p] + pos[i + 1:]
            if _proxy(with_heaters(base, trial), demand) < _proxy(with_heaters(base, pos), demand) - 1e-9:
                continue
            est = estimate(ev, with_heaters(base, trial))
            if est["vulnerableCozy"] > best["vulnerableCozy"] or (
                    est["vulnerableCozy"] == best["vulnerableCozy"] and est["cozyTables"] > best["cozyTables"]):
                pos = trial
                best = {"n": len(pos), "positions": [{"x": x, "y": y} for x, y in pos], "cost": round(len(pos) * price), **est}
    return best


def apply(ev: dict, positions: list[dict]) -> dict:
    """Event copy whose venue uses these heater positions (keeps the current ambient and wind)."""
    if len(positions) > 30:
        raise ValueError("That's a lot of heaters. Up to 30, please.")
    ev2 = copy.deepcopy(ev)
    pts = [(float(p["x"]), float(p["y"])) for p in positions]
    ev2["venue"] = with_heaters(ev["venue"], pts)
    ev2["venue"]["ambientC"] = ev["venue"].get("ambientC")
    return ev2
