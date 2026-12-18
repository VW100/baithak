"""Most-constrained-first greedy seating (pure Python, no OR-Tools).

Used as the CP-SAT warm start and by the heater planner to estimate a layout quickly.
"""
from __future__ import annotations

from . import model as M
from .weights import W_CHILL, W_COZY, W_HEARING, W_KIDS_FIRE, W_NEAR


def greedy(c: M.Compiled) -> dict[str, str]:
    """Most-constrained-first greedy seating that respects every hard rule."""
    free = {t["id"]: t["seats"] for t in c.tables}
    wslots = {t["id"]: t.get("wheelchairSlots", 0) for t in c.tables}
    apart: dict[str, list[tuple[str, float]]] = {}
    group_of: dict[str, str] = {}
    for r in c.rules:
        if r["type"] == "apart" and r.get("hard", True):
            for a in M.units_for(c, r.get("a", [])):
                for b in M.units_for(c, r.get("b", [])):
                    if a != b:
                        apart.setdefault(a, []).append((b, float(r.get("minMeters", 10))))
                        apart.setdefault(b, []).append((a, float(r.get("minMeters", 10))))
        elif r["type"] == "together":
            for uid in M.units_for(c, r.get("who", [])):
                group_of.setdefault(uid, r["id"])
    near: dict[str, list[tuple[str, int]]] = {}
    for r in c.rules:
        if r["type"] in ("near", "far"):
            for uid in M.units_for(c, r.get("who", [])):
                near.setdefault(uid, []).append((r["feature"], 1 if r["type"] == "near" else -1))
    placed: dict[str, str] = {}
    group_tables: dict[str, set[str]] = {}

    def value(u: M.Unit, t: str) -> float:
        met = c.metrics[t]
        v = u.cold_weight * 100 * met["warmth"] - W_HEARING * u.hearing * 100 * met["noise"] \
            - W_KIDS_FIRE * u.kids * 100 * c.fire[t]
        if met["band"] == "chilly":
            v -= W_CHILL * u.vulnerable
        elif met["band"] == "cozy":
            v += W_COZY * u.vulnerable
        for feat, sign in near.get(u.id, []):
            v += sign * W_NEAR * u.size * 100 * M.feature_proximity(c, t, feat)
        g = group_of.get(u.id)
        if g and t in group_tables.get(g, set()):
            v += 5000
        return v

    def fits(u: M.Unit, t: str, extra: dict[str, str]) -> bool:
        if t not in u.allowed:
            return False
        return not any(c.dist[(t, (placed.get(o) or extra.get(o)))] < mm
                       for o, mm in apart.get(u.id, []) if o in placed or o in extra)

    def place(u: M.Unit, t: str) -> None:
        placed[u.id] = t
        free[t] -= u.size
        wslots[t] -= u.wheelchairs
        if u.id in group_of:
            group_tables.setdefault(group_of[u.id], set()).add(t)

    # Friend groups that fit on one table go down as a block first, so the hint
    # already has them together (moving them one at a time is hard for the search).
    blocks: dict[str, list[M.Unit]] = {}
    for uid, g in group_of.items():
        blocks.setdefault(g, []).append(c.umap[uid])
    for g, members in sorted(blocks.items(), key=lambda kv: -sum(u.size for u in kv[1])):
        size = sum(u.size for u in members)
        wc = sum(u.wheelchairs for u in members)
        if any(u.id in placed for u in members) or size > max(t["seats"] for t in c.tables):
            continue
        cands = [t["id"] for t in c.tables if free[t["id"]] >= size and wslots[t["id"]] >= wc
                 and all(fits(u, t["id"], {}) for u in members)]
        if cands:
            # friend groups rarely need the cozy tables; leave those for elders and babies
            vuln = sum(u.vulnerable for u in members)
            best = max(cands, key=lambda t: (c.metrics[t]["band"] != "chilly",
                                             vuln > 0 or c.metrics[t]["band"] != "cozy",
                                             sum(value(u, t) for u in members)))
            for u in members:
                place(u, best)

    order = sorted(c.units, key=lambda u: (len(u.allowed), -(100 * u.vulnerable + u.cold_weight), -u.size))
    for u in order:
        if u.id in placed:
            continue
        for t in sorted(u.allowed, key=lambda t: -value(u, t)):
            if free[t] < u.size or wslots[t] < u.wheelchairs or not fits(u, t, {}):
                continue
            place(u, t)
            break
    return placed
