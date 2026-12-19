"""Venue micro-climate model.

A winter-night lawn is not uniformly cold: patio heaters and coal angithis
radiate warmth, open gates funnel icy draughts, angithi smoke drifts with the
wind and the DJ console is loud. We model each of those as a smooth field over
the lawn and sample it at every table, so the solver can reason about
"feels-like" temperature instead of a vague "near the heater" tag.
"""
from __future__ import annotations

import math
from typing import Any

BASE_WARMTH = 0.30          # sheltered lawn with no heat source
FEELS_SPAN_C = 15.0         # warmth 0 -> ambient, warmth 1 -> ambient + 15C
COZY_C = 17.0               # >= cozy
CHILLY_C = 14.0             # < chilly
SMOKE_LIMIT = 0.25          # smoke-sensitive guests must stay below this
NOISE_LIMIT = 0.45          # hearing-aid users are kept below this

RECT_TYPES = {"stage", "buffet", "washroom", "dj", "aisle", "ramp"}


def _dist_point_rect(px: float, py: float, f: dict) -> float:
    x0, y0 = f["x"], f["y"]
    x1, y1 = x0 + f.get("w", 0), y0 + f.get("h", 0)
    dx = max(x0 - px, 0.0, px - x1)
    dy = max(y0 - py, 0.0, py - y1)
    return math.hypot(dx, dy)


def feature_distance(px: float, py: float, f: dict) -> float:
    if f["type"] in RECT_TYPES:
        return _dist_point_rect(px, py, f)
    return math.hypot(px - f["x"], py - f["y"])


def _wind_offset(venue: dict) -> tuple[float, float]:
    """Smoke centre shifts downwind. fromDeg is meteorological (0 = from north).

    Lawn coordinates: +x east, +y south (screen space), so a wind *from* the
    north-west pushes smoke towards the south-east (+x, +y).
    """
    wind = venue.get("wind") or {}
    kmh = float(wind.get("kmh", 0))
    if kmh <= 0:
        return 0.0, 0.0
    rad = math.radians(float(wind.get("fromDeg", 0)))
    # direction the wind blows *towards*
    tx, ty_north = -math.sin(rad), -math.cos(rad)
    if kmh < 1.0:  # calm: smoke rises more or less straight up
        return 0.0, 0.0
    shift = min(5.0, 1.5 + 0.4 * kmh)
    return tx * shift, -ty_north * shift


def sample_point(venue: dict, px: float, py: float) -> dict[str, float]:
    heat_keep = 1.0
    draught = 0.0
    smoke = 0.0
    noise = 0.0
    wx, wy = _wind_offset(venue)
    for f in venue.get("features", []):
        t = f["type"]
        if t in ("heater", "angithi"):
            d = math.hypot(px - f["x"], py - f["y"])
            r = float(f.get("radius", 7))
            h = float(f.get("strength", 0.5)) * math.exp(-((d / (0.55 * r)) ** 2))
            heat_keep *= 1.0 - min(h, 0.95)
            if t == "angithi":
                sr = float(f.get("smokeRadius", 6))
                ds = math.hypot(px - (f["x"] + wx), py - (f["y"] + wy))
                smoke = max(smoke, math.exp(-((ds / (0.6 * sr)) ** 2)))
        elif t == "gate":
            d = math.hypot(px - f["x"], py - f["y"])
            r = float(f.get("radius", 12))
            draught += float(f.get("strength", 0.4)) * math.exp(-((d / (0.6 * r)) ** 2))
        elif t == "dj":
            d = _dist_point_rect(px, py, f)
            r = float(f.get("noiseRadius", 12))
            noise = max(noise, math.exp(-((d / (0.6 * r)) ** 2)))
    heat = 1.0 - heat_keep
    warmth = BASE_WARMTH + heat * (1 - BASE_WARMTH) - draught
    warmth = max(0.0, min(1.0, warmth))
    return {"warmth": warmth, "draught": min(1.0, draught), "smoke": smoke, "noise": noise}


def feels_like(venue: dict, warmth: float) -> float:
    return round(float(venue.get("ambientC", 9)) + warmth * FEELS_SPAN_C, 1)


def comfort_band(feels_c: float) -> str:
    if feels_c >= COZY_C:
        return "cozy"
    if feels_c >= CHILLY_C:
        return "okay"
    return "chilly"


def _nearest(venue: dict, px: float, py: float, types: tuple[str, ...]) -> tuple[float, str | None]:
    best, best_id = float("inf"), None
    for f in venue.get("features", []):
        if f["type"] in types:
            d = feature_distance(px, py, f)
            if d < best:
                best, best_id = d, f["id"]
    return (round(best, 1) if best != float("inf") else 999.0), best_id


def table_metrics(venue: dict) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for t in venue["tables"]:
        s = sample_point(venue, t["x"], t["y"])
        fc = feels_like(venue, s["warmth"])
        heat_d, heat_id = _nearest(venue, t["x"], t["y"], ("heater", "angithi"))
        gate_d, gate_id = _nearest(venue, t["x"], t["y"], ("gate",))
        out[t["id"]] = {
            "warmth": round(s["warmth"], 3),
            "feelsC": fc,
            "band": comfort_band(fc),
            "draught": round(s["draught"], 3),
            "smoke": round(s["smoke"], 3),
            "noise": round(s["noise"], 3),
            "nearestHeat": {"id": heat_id, "m": heat_d},
            "nearestGate": {"id": gate_id, "m": gate_d},
            "dist": {
                k: _nearest(venue, t["x"], t["y"], (k,))[0]
                for k in ("stage", "buffet", "washroom", "dj", "ramp")
            },
        }
    return out


def heat_grid(venue: dict, step: float = 1.0) -> dict[str, Any]:
    """Coarse feels-like grid for the frontend heat-map (row-major, y then x)."""
    w, h = venue["width"], venue["height"]
    step = max(step, math.ceil(math.sqrt(w * h / 12000)))  # at most ~12k cells, however big the lawn
    nx, ny = int(w / step) + 1, int(h / step) + 1
    vals: list[float] = []
    smoke: list[int] = []
    for j in range(ny):
        for i in range(nx):
            s = sample_point(venue, i * step, j * step)
            vals.append(feels_like(venue, s["warmth"]))
            smoke.append(1 if s["smoke"] >= SMOKE_LIMIT else 0)
    return {"step": step, "nx": nx, "ny": ny, "feelsC": vals, "smoke": smoke}


def table_distances(venue: dict) -> dict[tuple[str, str], float]:
    tabs = venue["tables"]
    out = {}
    for a in tabs:
        for b in tabs:
            out[(a["id"], b["id"])] = math.hypot(a["x"] - b["x"], a["y"] - b["y"])
    return out
