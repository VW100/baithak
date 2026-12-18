"""CP-SAT seating model.

Decision: x[u,t] = 1 if unit (family) u sits at table t.

Hard:  every family seated exactly once, table seats, wheelchair spots,
       smoke-free seats for asthmatic guests, pins, and "keep apart" rules
       expressed as forbidden (table, table) pairs closer than N metres.
Soft:  warmth for elders/infants (weighted feels-like), quiet for hearing-aid
       users, kids away from open fire, "together"/"near" wishes, bride/groom
       side harmony, and -- in repair mode -- a large reward for leaving every
       already-seated family exactly where it was.

If the request is impossible, a second pass puts every hard rule behind an
assumption literal and asks CP-SAT for an infeasible subset, so the host is
told *which* of their rules collide instead of "no solution".
"""
from __future__ import annotations

import time
from typing import Any

from ortools.sat.python import cp_model

from . import model as M
from .greedy import greedy

from .weights import (W_CHILL, W_COZY, W_COZY_REPAIR, W_HEARING, W_KIDS_FIRE, W_NEAR, W_SIDE,  # noqa: E402
                      W_SOFT_APART, W_STAY, W_TOGETHER)


def _close_pairs(c: M.Compiled, ta: list[str], tb: list[str], min_m: float) -> list[tuple[str, str]]:
    return [(a, b) for a in ta for b in tb if c.dist[(a, b)] < min_m]


def _build(c: M.Compiled, baseline: dict[str, str] | None, diagnose: bool, warm_start: bool = True):
    m = cp_model.CpModel()
    x: dict[tuple[str, str], Any] = {}
    lits: dict[str, Any] = {}          # assumption literal -> meaning (diagnose mode)
    meaning: dict[str, str] = {}

    def lit(key: str, text: str):
        if key not in lits:
            lits[key] = m.NewBoolVar(key)
            meaning[key] = text
        return lits[key]

    table_ids = [t["id"] for t in c.tables]
    for u in c.units:
        domain = table_ids if diagnose else u.allowed
        for t in domain:
            x[u.id, t] = m.NewBoolVar(f"x_{u.id}_{t}")
        m.AddExactlyOne(x[u.id, t] for t in domain)
        if diagnose:
            for t, why in u.reasons_blocked.items():
                if why == "table too small for the family":
                    m.Add(x[u.id, t] == 0)
                elif why == "no wheelchair access":
                    m.Add(x[u.id, t] == 0).OnlyEnforceIf(
                        lit("policy:wheelchair", "Wheelchair users only at aisle tables with a wheelchair spot"))
                elif why == "angithi smoke":
                    m.Add(x[u.id, t] == 0).OnlyEnforceIf(
                        lit("policy:smoke", "Asthmatic guests kept out of angithi smoke"))
                elif why == "pinned elsewhere":
                    for r in c.rules:
                        if r["type"] == "pin" and set(r.get("who", [])) & set(u.guests):
                            m.Add(x[u.id, t] == 0).OnlyEnforceIf(lit(f"rule:{r['id']}", r["text"]))

    def xv(u: str, t: str):
        return x.get((u, t))

    cap_lit = lit("capacity", "Table seat limits") if diagnose else None
    for t in c.tables:
        tid = t["id"]
        terms = [(u.size, xv(u.id, tid)) for u in c.units if xv(u.id, tid) is not None]
        if terms:
            ct = m.Add(sum(s * v for s, v in terms) <= t["seats"])
            if cap_lit is not None:
                ct.OnlyEnforceIf(cap_lit)
        wterms = [(u.wheelchairs, xv(u.id, tid)) for u in c.units if u.wheelchairs and xv(u.id, tid) is not None]
        if wterms and c.policies.get("wheelchairAccess", True):
            ct = m.Add(sum(s * v for s, v in wterms) <= t.get("wheelchairSlots", 0))
            if diagnose:
                ct.OnlyEnforceIf(lit("policy:wheelchair", "Wheelchair users only at aisle tables with a wheelchair spot"))

    obj = []

    # --- keep-apart -------------------------------------------------------
    for r in c.rules:
        if r["type"] != "apart":
            continue
        ua, ub = M.units_for(c, r.get("a", [])), M.units_for(c, r.get("b", []))
        min_m = float(r.get("minMeters", 10))
        hard = r.get("hard", True)
        viol = None if hard else m.NewBoolVar(f"v_{r['id']}")
        for a in ua:
            for b in ub:
                if a == b:
                    continue
                ta = [t for t in table_ids if xv(a, t) is not None]
                tb = [t for t in table_ids if xv(b, t) is not None]
                for t1, t2 in _close_pairs(c, ta, tb, min_m):
                    if hard:
                        ct = m.Add(x[a, t1] + x[b, t2] <= 1)
                        if diagnose:
                            ct.OnlyEnforceIf(lit(f"rule:{r['id']}", r["text"]))
                    else:
                        m.Add(x[a, t1] + x[b, t2] <= 1 + viol)
        if viol is not None:
            obj.append(-W_SOFT_APART * viol)

    # --- comfort (only in the real solve; diagnosis needs no objective) ----
    if not diagnose:
        pol = c.policies
        for u in c.units:
            for t in u.allowed:
                met = c.metrics[t]
                coef = 0
                if pol.get("keepWarm", True):
                    coef += u.cold_weight * round(100 * met["warmth"])
                    if met["band"] == "chilly":
                        coef -= W_CHILL * u.vulnerable
                    elif met["band"] == "cozy":
                        coef += (W_COZY_REPAIR if baseline else W_COZY) * u.vulnerable
                if pol.get("quietForHearing", True) and u.hearing:
                    coef -= W_HEARING * u.hearing * round(100 * met["noise"])
                if pol.get("kidsAwayFromFire", True) and u.kids:
                    coef -= W_KIDS_FIRE * u.kids * round(100 * c.fire[t])
                if coef:
                    obj.append(coef * x[u.id, t])

        for r in c.rules:
            if r["type"] in ("near", "far"):
                sign = 1 if r["type"] == "near" else -1
                weight = W_NEAR * (3 if r.get("hard") else 1)
                for uid in M.units_for(c, r.get("who", [])):
                    u = c.umap[uid]
                    for t in u.allowed:
                        p = round(100 * M.feature_proximity(c, t, r["feature"]))
                        if p:
                            obj.append(sign * weight * u.size * p * x[uid, t])
            elif r["type"] == "together":
                uids = M.units_for(c, r.get("who", []))
                if len(uids) < 2:
                    continue
                for t in table_ids:
                    present = [x[uid, t] for uid in uids if (uid, t) in x]
                    if not present:
                        continue
                    y = m.NewBoolVar(f"y_{r['id']}_{t}")
                    for v in present:
                        m.AddImplication(v, y)
                    obj.append(-W_TOGETHER * (3 if r.get("hard") else 1) * y)
            elif r["type"] == "pin" and not r.get("hard", True):
                for uid in M.units_for(c, r.get("who", [])):
                    if (uid, r["table"]) in x:
                        obj.append(800 * x[uid, r["table"]])

        if pol.get("sideHarmony", True):
            for t in table_ids:
                for side in ("bride", "groom"):
                    present = [x[u.id, t] for u in c.units if u.side == side and (u.id, t) in x]
                    if not present:
                        continue
                    z = m.NewBoolVar(f"z_{side}_{t}")
                    for v in present:
                        m.AddImplication(v, z)
                    obj.append(-W_SIDE * z)

        if baseline:
            for u in c.units:
                prev = {baseline.get(g) for g in u.guests} - {None}
                if len(prev) == 1:
                    t = prev.pop()
                    if (u.id, t) in x:
                        obj.append(W_STAY * u.size * x[u.id, t])
                        m.AddHint(x[u.id, t], 1)
        elif warm_start:
            # Warm start: a greedy plan gives CP-SAT a good incumbent in milliseconds,
            # so the search spends its time improving instead of finding a first plan.
            placed = greedy(c)
            for (uid, t), var in x.items():
                if uid in placed:
                    m.AddHint(var, 1 if placed[uid] == t else 0)

        m.Maximize(sum(obj))
    return m, x, lits, meaning


def solve(event: dict, baseline: dict[str, str] | None = None, time_limit: float = 12.0,
          workers: int = 8, seed: int = 7, warm_start: bool = True) -> dict[str, Any]:
    t0 = time.time()
    c = M.compile_event(event)
    pre = c.problems + M.capacity_checks(c)
    if pre:
        return {"status": "INFEASIBLE", "conflicts": pre, "solveMs": int(1000 * (time.time() - t0)),
                "stage": "precheck"}

    m, x, _, _ = _build(c, baseline, diagnose=False, warm_start=warm_start)
    s = cp_model.CpSolver()
    s.parameters.max_time_in_seconds = time_limit
    s.parameters.num_workers = workers
    s.parameters.random_seed = seed
    st = s.Solve(m)
    status = s.StatusName(st)
    if st not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        conflicts = diagnose(c, baseline) if st == cp_model.INFEASIBLE else []
        return {"status": status, "conflicts": conflicts or [{"kind": "unknown",
                "text": "The solver ran out of time before finding any valid plan."}],
                "solveMs": int(1000 * (time.time() - t0)), "stage": "solve"}

    assignment: dict[str, str] = {}
    for u in c.units:
        for t in u.allowed:
            if s.Value(x[u.id, t]):
                for g in u.guests:
                    assignment[g] = t
                break
    obj, bound = s.ObjectiveValue(), s.BestObjectiveBound()
    gap = 0.0 if st == cp_model.OPTIMAL else abs(bound - obj) / max(1.0, abs(bound)) * 100
    moves = []
    if baseline:
        for g, t in assignment.items():
            if g in baseline and baseline[g] != t:
                moves.append({"guest": g, "from": baseline[g], "to": t})
    return {
        "status": status,
        "assignment": assignment,
        "objective": obj,
        "bound": bound,
        "gapPct": round(gap, 2),
        "moves": moves,
        "newlySeated": [g for g in assignment if baseline is not None and g not in baseline],
        "solveMs": int(1000 * (time.time() - t0)),
        "stats": {"families": len(c.units), "tables": len(c.tables), "variables": len(x),
                  "constraints": len(m.Proto().constraints)},
    }


def diagnose(c: M.Compiled, baseline: dict[str, str] | None = None) -> list[dict]:
    m, _, lits, meaning = _build(c, baseline, diagnose=True)
    keys = list(lits)
    m.AddAssumptions([lits[k] for k in keys])
    s = cp_model.CpSolver()
    s.parameters.max_time_in_seconds = 10
    s.parameters.num_workers = 1
    st = s.Solve(m)
    if st != cp_model.INFEASIBLE:
        return [{"kind": "unknown", "text": "Couldn't isolate the clash; try relaxing a rule."}]
    core = s.SufficientAssumptionsForInfeasibility()
    idx_to_key = {lits[k].Index(): k for k in keys}
    clash = [idx_to_key[i] for i in core if i in idx_to_key]
    return [{"kind": "clash", "keys": clash,
             "text": "These can't all be true at once: " + "; ".join(f"“{meaning[k]}”" for k in clash)}]
