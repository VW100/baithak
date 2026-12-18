"""Writes frontend/public/mock/*.json: an offline copy of the API responses (dev + demo fallback)."""
import json, sys, pathlib
ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from baithak import service, solver, changes, sample  # noqa: E402

out = ROOT.parent / "frontend" / "public" / "mock"
out.mkdir(parents=True, exist_ok=True)
ev = service.event_from_sample()
ev["id"] = "ev_demo0001"
res = solver.solve(ev, time_limit=12)
plan = service.make_plan(ev, res, version=1, mode="fresh", change_summary=None)
plan["narrative"] = ("All 400 guests are seated with every feud kept apart. Dadi and Dadaji sit at the front "
                     "VIP table under the stage heater, the Gupta-proof spare seats are on the warm aisle, and the "
                     "hostel gang got the breezy table by the side gate (they will survive).")
json.dump(service.view(ev, plan), open(out / "event.json", "w", encoding="utf-8"), ensure_ascii=False)
# repaired plan after the Guptas arrive
sc = sample.rsvp_scenarios(ev)[0]
ev2, summ = changes.apply_change(ev, sc)
ev2["version"] = 2
res2 = solver.solve(ev2, baseline=plan["assignment"], time_limit=8)
plan2 = service.make_plan(ev2, res2, version=2, mode="repair", change_summary=summ)
json.dump(service.view(ev2, plan2), open(out / "event_after_guptas.json", "w", encoding="utf-8"), ensure_ascii=False)
json.dump(service.seat_lookup(ev, plan, "sharma"), open(out / "seat_sharma.json", "w", encoding="utf-8"), ensure_ascii=False)
print("wrote", [p.name for p in out.iterdir()], "score", plan["evaluation"]["score"], plan2["evaluation"]["score"], len(plan2["moves"]))
