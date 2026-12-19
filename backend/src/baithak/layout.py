"""Turns Nova's reading of a layout sketch into a clean, solver-ready venue.

Vision models place things roughly right; this pass makes the result usable:
tables snap to the rows/columns they clearly belong to, overlaps are merged,
rectangles get sensible sizes, gates sit on the boundary, and tables next
to the paved path (or the main gate) become the wheelchair-accessible ones.
"""
from __future__ import annotations

import math
from statistics import median
from typing import Any

RECT_DEFAULTS = {"stage": (14, 4), "dj": (6, 3.5), "buffet": (4.5, 20), "washroom": (7, 4), "aisle": (4, 30),
                 "ramp": (5, 2.5)}
POINT_DEFAULTS = {
    "gate": {"radius": 14, "strength": 0.4},
    "heater": {"radius": 11, "strength": 0.75},
    "angithi": {"radius": 11, "strength": 0.85, "smokeRadius": 8},
}
LABELS = {"stage": "Stage", "dj": "DJ console", "buffet": "Buffet", "washroom": "Washrooms", "aisle": "Paved path",
          "ramp": "Entrance ramp", "gate": "Gate", "heater": "Patio heater", "angithi": "Angithi (coal bonfire)"}


def _clusters(values: list[float], gap: float) -> list[float]:
    vs = sorted(values)
    groups: list[list[float]] = [[vs[0]]] if vs else []
    for v in vs[1:]:
        if v - groups[-1][-1] <= gap:
            groups[-1].append(v)
        else:
            groups.append([v])
    return [median(g) for g in groups]


def _snap(v: float, centres: list[float], tol: float) -> float:
    best = min(centres, key=lambda c: abs(c - v)) if centres else v
    return round(best if abs(best - v) <= tol else v, 1)


def build_venue(raw: dict[str, Any], name: str, width: float | None = None, height: float | None = None) -> dict[str, Any]:
    W = float(width or raw.get("widthM") or 50)
    H = float(height or raw.get("heightM") or 36)
    W, H = max(15.0, min(W, 300.0)), max(10.0, min(H, 300.0))
    seats = int(raw.get("seatsPerTable") or 10)
    seats = max(4, min(seats, 16))

    pts = [(max(0.02, min(0.98, float(t["x"]))) * W, max(0.02, min(0.98, float(t["y"]))) * H, str(t.get("label") or ""))
           for t in raw.get("tables", []) if isinstance(t.get("x"), (int, float)) and isinstance(t.get("y"), (int, float))]
    if pts:
        cols = _clusters([p[0] for p in pts], 2.4)
        rows = _clusters([p[1] for p in pts], 2.4)
        pts = [(_snap(x, cols, 2.4), _snap(y, rows, 2.4), lab) for x, y, lab in pts]
    tables: list[dict] = []
    for x, y, lab in sorted(pts, key=lambda p: (round(p[1]), p[0])):
        if any(math.hypot(x - t["x"], y - t["y"]) < 2.6 for t in tables):
            continue  # the same table read twice
        tables.append({"x": x, "y": y, "label": lab})
    used = set()
    for i, t in enumerate(tables, start=1):
        lab = t["label"] if t["label"].isdigit() and t["label"] not in used else str(i)
        used.add(lab)
        t.update({"id": f"T{i:02d}", "label": lab, "seats": seats, "accessible": False, "wheelchairSlots": 0, "vip": False})

    features: list[dict] = []
    counts: dict[str, int] = {}
    for f in raw.get("features", []):
        typ = f.get("type")
        if typ not in LABELS or not isinstance(f.get("x"), (int, float)) or not isinstance(f.get("y"), (int, float)):
            continue
        counts[typ] = counts.get(typ, 0) + 1
        fid = f"{typ[:2].upper()}{counts[typ]}"
        label = (f.get("label") or LABELS[typ]).strip()[:40]
        cx, cy = float(f["x"]) * W, float(f["y"]) * H
        if typ in RECT_DEFAULTS:
            dw, dh = RECT_DEFAULTS[typ]
            w = float(f["w"]) * W if isinstance(f.get("w"), (int, float)) and f["w"] > 0 else dw
            h = float(f["h"]) * H if isinstance(f.get("h"), (int, float)) and f["h"] > 0 else dh
            w, h = min(w, W), min(h, H)
            x0, y0 = max(0.0, min(W - w, cx - w / 2)), max(0.0, min(H - h, cy - h / 2))
            features.append({"id": fid, "type": typ, "label": label, "x": round(x0, 1), "y": round(y0, 1),
                             "w": round(w, 1), "h": round(h, 1), **({"noiseRadius": 13} if typ == "dj" else {})})
        else:
            if typ == "gate":  # gates live on the boundary
                d = {"l": cx, "r": W - cx, "t": cy, "b": H - cy}
                side = min(d, key=d.get)
                cx, cy = {"l": (0, cy), "r": (W, cy), "t": (cx, 0), "b": (cx, H)}[side]
            features.append({"id": fid, "type": typ, "label": f"{label} {counts[typ]}" if typ == "heater" else label,
                             "x": round(cx, 1), "y": round(cy, 1), **POINT_DEFAULTS[typ]})

    # tables can't sit on the stage/buffet/toilets, or so close that the chairs overlap
    rects = [f for f in features if f["type"] in ("stage", "dj", "buffet", "washroom")]
    _settle(tables, rects, W, H)
    if not any(f["type"] == "gate" for f in features):
        features.append({"id": "GA1", "type": "gate", "label": "Main gate", "x": round(W / 2, 1), "y": H,
                         **POINT_DEFAULTS["gate"]})

    # wheelchair access: tables beside the paved path, else the ones nearest the main gate
    aisle = [f for f in features if f["type"] == "aisle"]
    if aisle:
        a = aisle[0]
        near = [t for t in tables if a["x"] - 5.5 <= t["x"] <= a["x"] + a["w"] + 5.5]
    else:
        gates = [f for f in features if f["type"] == "gate"] or [{"x": W / 2, "y": H}]
        g = max(gates, key=lambda f: f["y"])
        near = sorted(tables, key=lambda t: math.hypot(t["x"] - g["x"], t["y"] - g["y"]))[:max(4, len(tables) // 6)]
    for t in near:
        t.update({"accessible": True, "wheelchairSlots": 2})
    stage = next((f for f in features if f["type"] == "stage"), None)
    if stage and tables:
        sx, sy = stage["x"] + stage["w"] / 2, stage["y"] + stage["h"]
        for t in sorted(tables, key=lambda t: math.hypot(t["x"] - sx, t["y"] - sy))[:2]:
            t["vip"] = True
    return {"name": name, "ambientC": 8, "wind": {"fromDeg": 315, "kmh": 6, "label": "light north-westerly"},
            "width": round(W, 1), "height": round(H, 1), "tables": tables, "features": features}



MIN_GAP = 5.6    # table centres closer than this put chairs on top of each other
RECT_GAP = 2.9   # table centre to the edge of a stage/buffet/toilet box, so the chairs stay clear
EDGE_GAP = 2.0   # table centre to the lawn boundary


def _settle(tables: list[dict], rects: list[dict], W: float, H: float, rounds: int = 400) -> None:
    """Move tables the least amount so that chairs don't overlap each other, the boxes, or the boundary."""
    lo_x, hi_x, lo_y, hi_y = EDGE_GAP, max(EDGE_GAP, W - EDGE_GAP), EDGE_GAP, max(EDGE_GAP, H - EDGE_GAP)
    for t in tables:
        t["x"], t["y"] = float(t["x"]), float(t["y"])
    for _ in range(rounds):
        worst = 0.0
        for i, a in enumerate(tables):
            for b in tables[i + 1:]:
                dx, dy = b["x"] - a["x"], b["y"] - a["y"]
                d = math.hypot(dx, dy)
                if d >= MIN_GAP:
                    continue
                if d < 1e-6:
                    dx, dy, d = 1.0, 0.0, 1.0
                push = (MIN_GAP - d) / 2 + 0.02
                for t, sgn in ((a, -1), (b, 1)):
                    t["x"] += sgn * dx / d * push
                    t["y"] += sgn * dy / d * push
                worst = max(worst, MIN_GAP - d)
        for t in tables:
            for f in rects:
                x0, y0 = f["x"] - RECT_GAP, f["y"] - RECT_GAP
                x1, y1 = f["x"] + f["w"] + RECT_GAP, f["y"] + f["h"] + RECT_GAP
                if x0 < t["x"] < x1 and y0 < t["y"] < y1:
                    exits = [(t["x"] - x0, (x0 - 0.02, t["y"])), (x1 - t["x"], (x1 + 0.02, t["y"])),
                             (t["y"] - y0, (t["x"], y0 - 0.02)), (y1 - t["y"], (t["x"], y1 + 0.02))]
                    exits = [e for e in exits if lo_x <= e[1][0] <= hi_x and lo_y <= e[1][1] <= hi_y] or exits
                    dist, (nx, ny) = min(exits, key=lambda e: e[0])
                    t["x"], t["y"] = nx, ny
                    worst = max(worst, dist)
            t["x"] = min(hi_x, max(lo_x, t["x"]))
            t["y"] = min(hi_y, max(lo_y, t["y"]))
        if worst < 0.03:
            break
    for t in tables:
        t["x"], t["y"] = round(t["x"], 1), round(t["y"], 1)
