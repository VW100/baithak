"""Scores any seating plan (solver output or a host's manual drag-and-drop)
and explains, family by family, *why* they sit where they sit.

Pure Python on purpose: the API Lambda uses it without shipping OR-Tools.
"""
from __future__ import annotations

import math
from typing import Any

from . import model as M
from . import venue as V


def _rule_outcomes(c: M.Compiled, seat: dict[str, str]) -> dict[str, dict]:
    out: dict[str, dict] = {}
    for r in c.rules:
        rid = r["id"]
        if r["type"] == "apart":
            ta = {seat[g] for g in r.get("a", []) if g in seat}
            tb = {seat[g] for g in r.get("b", []) if g in seat}
            if not ta or not tb:
                out[rid] = {"ok": True, "detail": "Not both attending", "na": True}
                continue
            d = min(c.dist[(a, b)] for a in ta for b in tb)
            ok = d >= float(r.get("minMeters", 10))
            out[rid] = {"ok": ok, "meters": round(d, 1),
                        "detail": f"{round(d)} m apart (needed {r.get('minMeters', 10)} m)"}
        elif r["type"] == "together":
            who = [g for g in r.get("who", []) if g in seat]
            if len(who) < 2:
                out[rid] = {"ok": True, "detail": "Fewer than two attending", "na": True}
                continue
            tabs = {seat[g] for g in who}
            seats = max(t["seats"] for t in c.tables)
            ideal = math.ceil(len(who) / seats)
            out[rid] = {"ok": len(tabs) <= ideal, "tables": sorted(tabs, key=_tnum),
                        "detail": f"{len(who)} people across {len(tabs)} table(s)"
                                  + ("" if len(tabs) <= ideal else f" (best possible {ideal})")}
        elif r["type"] in ("near", "far"):
            who = [g for g in r.get("who", []) if g in seat]
            if not who:
                out[rid] = {"ok": True, "detail": "Not attending", "na": True}
                continue
            f = r["feature"]
            ds = [c.metrics[seat[g]]["nearestHeat"]["m"] if f == "heater" else c.metrics[seat[g]]["dist"].get(f, 999)
                  for g in who]
            avg = sum(ds) / len(ds)
            ok = avg <= 14 if r["type"] == "near" else avg >= 14
            out[rid] = {"ok": ok, "meters": round(avg, 1), "detail": f"about {round(avg)} m from the {f}"}
        elif r["type"] == "pin":
            who = [g for g in r.get("who", []) if g in seat]
            ok = all(seat[g] == r["table"] for g in who)
            out[rid] = {"ok": ok, "detail": f"at table {c.tmap[r['table']]['label']}" if ok else "moved off the pinned table"}
    return out


def _tnum(tid: str) -> int:
    digits = "".join(ch for ch in tid if ch.isdigit())
    return int(digits) if digits else 0


def evaluate(event: dict, assignment: dict[str, str]) -> dict[str, Any]:
    c = M.compile_event(event)
    seat = {g: t for g, t in assignment.items() if g in c.guests and t in c.tmap}
    total = len(c.guests)

    # --- hard checks ---------------------------------------------------------
    violations: list[dict] = []
    load: dict[str, int] = {}
    wc_load: dict[str, int] = {}
    for g, t in seat.items():
        load[t] = load.get(t, 0) + 1
        if "wheelchair" in c.guests[g].get("needs", []):
            wc_load[t] = wc_load.get(t, 0) + 1
    for t in c.tables:
        if load.get(t["id"], 0) > t["seats"]:
            violations.append({"kind": "capacity", "table": t["id"],
                               "text": f"Table {t['label']} has {load[t['id']]} people for {t['seats']} seats"})
        if c.policies.get("wheelchairAccess", True) and wc_load.get(t["id"], 0) > t.get("wheelchairSlots", 0):
            violations.append({"kind": "wheelchair", "table": t["id"],
                               "text": f"Table {t['label']} can't take {wc_load[t['id']]} wheelchair(s)"})
    for u in c.units:
        tabs = {seat.get(g) for g in u.guests} - {None}
        if len(tabs) > 1:
            violations.append({"kind": "split", "unit": u.id, "text": f"{u.label} is split across tables"})
        if c.policies.get("smokeFree", True) and u.smoke_sensitive:
            for g in u.guests:
                if g in seat and "smoke_sensitive" in c.guests[g].get("needs", []) \
                        and c.metrics[seat[g]]["smoke"] >= V.SMOKE_LIMIT:
                    violations.append({"kind": "smoke", "guest": g,
                                       "text": f"{c.guests[g]['name']} (asthma) is in angithi smoke"})
    outcomes = _rule_outcomes(c, seat)
    for r in c.rules:
        o = outcomes.get(r["id"])
        if o and r.get("hard", r["type"] in ("apart", "pin")) and r["type"] in ("apart", "pin") and not o["ok"]:
            violations.append({"kind": "rule", "rule": r["id"], "text": f"Broken: {r['text']} ({o['detail']})"})

    # --- comfort cards ---------------------------------------------------------
    vulnerable = [g for g in seat if M.is_cold_vulnerable(c.guests[g])]
    vuln_cozy = [g for g in vulnerable if c.metrics[seat[g]]["feelsC"] >= V.COZY_C]
    wc = [g for g in seat if "wheelchair" in c.guests[g].get("needs", [])]
    wc_ok = [g for g in wc if c.tmap[seat[g]].get("wheelchairSlots", 0) > 0]
    smoke = [g for g in seat if "smoke_sensitive" in c.guests[g].get("needs", [])]
    smoke_ok = [g for g in smoke if c.metrics[seat[g]]["smoke"] < V.SMOKE_LIMIT]
    hearing = [g for g in seat if "hearing" in c.guests[g].get("needs", [])]
    hearing_ok = [g for g in hearing if c.metrics[seat[g]]["noise"] < V.NOISE_LIMIT]
    feuds = [r for r in c.rules if r["type"] == "apart" and not outcomes.get(r["id"], {}).get("na")]
    feuds_ok = [r for r in feuds if outcomes[r["id"]]["ok"]]
    wishes = [r for r in c.rules if r["type"] in ("together", "near", "far", "pin")
              and not outcomes.get(r["id"], {}).get("na")]
    wishes_ok = [r for r in wishes if outcomes[r["id"]]["ok"]]
    used = sorted({t for t in seat.values()}, key=_tnum)
    harmony = 0
    for t in used:
        sides = {c.guests[g]["side"] for g, tt in seat.items() if tt == t} - {"both"}
        harmony += len(sides) <= 1
    avg_feels_v = sum(c.metrics[seat[g]]["feelsC"] for g in vulnerable) / max(1, len(vulnerable))
    avg_feels_all = sum(c.metrics[t]["feelsC"] for t in seat.values()) / max(1, len(seat))

    cards = [
        {"key": "seated", "label": "Guests seated", "value": len(seat), "total": total},
        {"key": "warm", "label": "Elders, babies & cold-sensitive guests cozy (≥17°C)", "value": len(vuln_cozy),
         "total": len(vulnerable), "extra": f"avg feels-like {avg_feels_v:.1f}°C vs {avg_feels_all:.1f}°C overall"},
        {"key": "feuds", "label": "Feuds kept apart", "value": len(feuds_ok), "total": len(feuds)},
        {"key": "wheelchair", "label": "Wheelchair users on the paved aisle", "value": len(wc_ok), "total": len(wc)},
        {"key": "smoke", "label": "Asthmatic guests out of angithi smoke", "value": len(smoke_ok), "total": len(smoke)},
        {"key": "hearing", "label": "Hearing-aid users away from the DJ", "value": len(hearing_ok), "total": len(hearing)},
        {"key": "wishes", "label": "Seating wishes granted", "value": len(wishes_ok), "total": len(wishes)},
        {"key": "harmony", "label": "Tables in use that are all one side", "value": harmony, "total": len(used)},
    ]
    weights = {"seated": 3, "warm": 3, "feuds": 3, "wheelchair": 3, "smoke": 2, "hearing": 1, "wishes": 2,
               "harmony": 1}
    num = sum(weights[k["key"]] * (k["value"] / k["total"] if k["total"] else 1) for k in cards)
    score = round(100 * num / sum(weights.values()))

    tables = {}
    for t in c.tables:
        occ = [g for g in seat if seat[g] == t["id"]]
        m = c.metrics[t["id"]]
        tables[t["id"]] = {"guests": occ, "used": len(occ), "seats": t["seats"], "feelsC": m["feelsC"],
                           "band": m["band"], "smoke": m["smoke"] >= V.SMOKE_LIMIT,
                           "sides": sorted({c.guests[g]["side"] for g in occ})}

    return {
        "score": score,
        "cards": cards,
        "violations": violations,
        "rules": outcomes,
        "tables": tables,
        "reasons": reasons(c, seat, outcomes),
        "unseated": [g for g in c.guests if g not in seat],
    }


def reasons(c: M.Compiled, seat: dict[str, str], outcomes: dict[str, dict]) -> dict[str, list[str]]:
    feat_label = {f["id"]: f.get("label", f["id"]) for f in c.venue["features"]}
    out: dict[str, list[str]] = {}
    for u in c.units:
        tid = next((seat[g] for g in u.guests if g in seat), None)
        if tid is None:
            continue
        t, m = c.tmap[tid], c.metrics[tid]
        rs = []
        heat = m["nearestHeat"]
        warm_bit = f"Table {t['label']} feels like {m['feelsC']}°C"
        if heat["id"]:
            warm_bit += f", {round(heat['m'])} m from {feat_label[heat['id']]}"
        if u.vulnerable:
            who = [c.guests[g]["name"].split(" ")[0] for g in u.guests if M.is_cold_vulnerable(c.guests[g])]
            warm_bit += f". Picked to keep {', '.join(who)} warm"
        rs.append(warm_bit + ".")
        if m["nearestGate"]["m"] < 12:
            rs.append(f"Only {round(m['nearestGate']['m'])} m from the {feat_label[m['nearestGate']['id']].lower()}: "
                      "expect a draught.")
        if u.wheelchairs:
            rs.append("On the paved aisle with a wheelchair spot, step-free from the entrance ramp.")
        if u.smoke_sensitive:
            rs.append("Upwind of the angithis, so no coal smoke for asthmatic guests.")
        if u.hearing:
            rs.append(f"{round(m['dist']['dj'])} m from the DJ: quiet enough for hearing aids.")
        if u.kids and c.fire[tid] > 0.3:
            rs.append("Note: close to an angithi, so keep an eye on the kids.")
        for r in c.rules:
            o = outcomes.get(r["id"], {})
            involved = set(u.guests) & set(r.get("who", []) + r.get("a", []) + r.get("b", []))
            if not involved or o.get("na"):
                continue
            mark = "✓" if o.get("ok") else "✗"
            rs.append(f"{mark} {r['text']}: {o.get('detail', '')}.")
        out[u.id] = rs
    return out
