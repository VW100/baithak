"""Step Functions task Lambda: the CP-SAT optimiser (ships OR-Tools).

The pipeline runs three of these in parallel (a Step Functions Map state),
each with a different seed / warm-start strategy, and keeps the best plan.
"""
from __future__ import annotations

import os
from typing import Any

from baithak import solver, store

FRESH_SECONDS = float(os.environ.get("FRESH_SECONDS", "20"))
REPAIR_SECONDS = float(os.environ.get("REPAIR_SECONDS", "8"))


def handler(event: dict, context: Any) -> dict:
    eid, job, mode = event["eventId"], event["jobId"], event.get("mode", "fresh")
    seed = int(event.get("seed", 7))
    strategy = event.get("strategy", "warm")
    ev, _ = store.get_event(eid)
    baseline = None
    if mode == "repair" and event.get("baselineVersion"):
        prev = store.get_plan(eid, int(event["baselineVersion"]))
        baseline = prev["assignment"] if prev else None
    res = solver.solve(ev, baseline=baseline, time_limit=REPAIR_SECONDS if baseline else FRESH_SECONDS,
                       workers=int(os.environ.get("SOLVER_WORKERS", "4")), seed=seed,
                       warm_start=strategy != "cold")
    out = {"seed": seed, "strategy": strategy, "status": res["status"], "objective": res.get("objective"),
           "conflicts": res.get("conflicts", [])}
    if "assignment" not in res:
        return {**out, "ok": False}
    store.put_draft(eid, f"{job}#{seed}", res)
    return {**out, "ok": True, "conflicts": []}
