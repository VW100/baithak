"""Step Functions task Lambda: the CP-SAT optimiser (ships OR-Tools)."""
from __future__ import annotations

import os
from typing import Any

from baithak import solver, store

FRESH_SECONDS = float(os.environ.get("FRESH_SECONDS", "20"))
REPAIR_SECONDS = float(os.environ.get("REPAIR_SECONDS", "8"))


def handler(event: dict, context: Any) -> dict:
    eid, job, mode = event["eventId"], event["jobId"], event.get("mode", "fresh")
    ev, _ = store.get_event(eid)
    baseline = None
    if mode == "repair" and event.get("baselineVersion"):
        prev = store.get_plan(eid, int(event["baselineVersion"]))
        baseline = prev["assignment"] if prev else None
    res = solver.solve(ev, baseline=baseline, time_limit=REPAIR_SECONDS if baseline else FRESH_SECONDS,
                       workers=int(os.environ.get("SOLVER_WORKERS", "8")))
    if "assignment" not in res:
        return {"ok": False, "conflicts": res.get("conflicts", []), "status": res["status"]}
    store.put_draft(eid, job, res)
    return {"ok": True, "conflicts": [], "status": res["status"], "solveMs": res["solveMs"]}
