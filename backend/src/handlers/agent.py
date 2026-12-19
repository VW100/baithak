"""Ask Baithak: a Strands Agents agent (Amazon Nova on Bedrock) that can look up
guests and tables, explain the plan, record last-minute RSVP changes, add
seating rules from plain words, and kick off a minimal-disruption re-seat."""
from __future__ import annotations

import base64
import json
import os
import re
import secrets
from datetime import datetime
from typing import Any

import boto3
from strands import Agent, tool
from strands.models import BedrockModel

from baithak import changes, escort, heaters, nightwatch, nova, store
from baithak import weather as W
from baithak.nova import plain_text

SM_ARN = os.environ.get("STATE_MACHINE_ARN", "")
MODEL_ID = os.environ.get("NOVA_MODEL_ID", "global.amazon.nova-2-lite-v1:0")
sfn = boto3.client("stepfunctions")

CTX: dict[str, Any] = {}

SYSTEM = """You are "Baithak", the seating assistant for an Indian winter wedding. The host is busy and stressed: answer in 1-3 short sentences, warm and practical, Indian-English, no markdown headings, no emojis.
Always use tools to look things up; never guess a table number. Tables are numbered (table 7 = T07).
Only say what the tools returned. Never invent reasons, stories or details about guests (no "stuck in traffic"): if someone has no seat, just say so and offer to re-seat.
If a guest already uses a wheelchair or walker, don't say "if needed". After recording a change, name the guest and say exactly what was recorded.
When the host reports a late change (someone cancelled, someone now needs a wheelchair, has asthma...) call record_rsvp_change, then call reseat_guests so the plan is repaired with the fewest moves.
When the host states a seating wish (keep X and Y apart, put Z near the stage...) call add_seating_rule, then reseat_guests.
After starting a re-seat, tell the host it is running and that only the families who must move will move.
For weather, cold or fog questions use weather_tonight; if they worry it is getting colder, run check_night for the next hour that matters (check_night re-seats by itself when needed, so do not call reseat_guests after it). For heaters use heater_advice. For "anyone waiting at the gate / needs help" use who_needs_help."""


def _guests() -> dict[str, dict]:
    return {g["id"]: g for g in CTX["event"]["guests"] if g.get("rsvp", "yes") == "yes"}


def _match(name: str) -> list[dict]:
    q = name.strip().lower()
    gs = list(_guests().values())
    exact = [g for g in gs if g["name"].lower() == q]
    if exact:
        return exact
    words = [w for w in re.split(r"[\s']+", q) if len(w) > 1]
    scored = []
    for g in gs:
        hay = f"{g['name']} {g.get('relation', '')}".lower()
        s = sum(w in hay for w in words)
        if s:
            scored.append((s, g))
    scored.sort(key=lambda x: -x[0])
    if not scored:
        return []
    best = scored[0][0]
    return [g for s, g in scored if s == best][:6]


def _table_label(tid: str) -> str:
    return next((t["label"] for t in CTX["event"]["venue"]["tables"] if t["id"] == tid), tid)


@tool
def find_guest(name: str) -> str:
    """Find where a guest is seated and why. Accepts a name, nickname or relation (e.g. "Dadi", "Pappu chacha", "groom's nani").

    Args:
        name: the guest's name, nickname or relation
    """
    plan = CTX.get("plan")
    hits = _match(name)
    if not hits:
        return "No guest matches that name."
    out = []
    for g in hits:
        if not plan or g["id"] not in plan["assignment"]:
            out.append({"name": g["name"], "relation": g.get("relation"), "table": None})
            continue
        tid = plan["assignment"][g["id"]]
        t = plan["evaluation"]["tables"][tid]
        unit = plan["unitOfGuest"].get(g["id"])
        out.append({"name": g["name"], "relation": g.get("relation"), "table": _table_label(tid),
                    "feelsC": t["feelsC"], "comfort": t["band"],
                    "why": plan["evaluation"]["reasons"].get(unit, [])[:4]})
    return json.dumps(out, ensure_ascii=False)


@tool
def table_details(table_number: str) -> str:
    """Who sits at a table and how warm it is.

    Args:
        table_number: the table number, e.g. "7"
    """
    plan = CTX.get("plan")
    if not plan:
        return "There is no seating plan yet."
    num = re.sub(r"\D", "", table_number)
    tid = f"T{int(num):02d}" if num else table_number
    t = plan["evaluation"]["tables"].get(tid)
    if not t:
        return f"There is no table {table_number}."
    gs = _guests()
    return json.dumps({"table": _table_label(tid), "feelsC": t["feelsC"], "comfort": t["band"],
                       "inAngithiSmoke": t["smoke"], "seated": t["used"], "seats": t["seats"],
                       "guests": [f"{gs[g]['name']} ({gs[g].get('relation', '')})" for g in t["guests"] if g in gs]},
                      ensure_ascii=False)


@tool
def plan_overview() -> str:
    """Overall plan quality: score, scorecards, which rules hold, and the host summary."""
    plan = CTX.get("plan")
    if not plan:
        return "There is no seating plan yet. Suggest pressing 'Seat everyone'."
    e = plan["evaluation"]
    rules = {r["id"]: r["text"] for r in CTX["event"]["rules"]}
    return json.dumps({"score": e["score"], "cards": [f"{c['label']}: {c['value']}/{c['total']}" for c in e["cards"]],
                       "rules": [f"{'OK' if o['ok'] else 'BROKEN'}: {rules.get(rid, rid)} ({o['detail']})"
                                 for rid, o in e["rules"].items() if not o.get("na")],
                       "summary": plan.get("narrative")}, ensure_ascii=False)


@tool
def who_is_cold() -> str:
    """List elders and infants who are at chilly tables (feels-like under 14C)."""
    plan = CTX.get("plan")
    if not plan:
        return "There is no seating plan yet."
    gs = _guests()
    tabs = plan["evaluation"]["tables"]
    cold = [{"name": gs[g]["name"], "table": _table_label(t), "feelsC": tabs[t]["feelsC"]}
            for g, t in plan["assignment"].items()
            if g in gs and gs[g]["age"] in ("elder", "infant") and tabs[t]["band"] == "chilly"]
    return json.dumps(cold[:15], ensure_ascii=False) if cold else "Nobody vulnerable is at a chilly table."


def _save(new_ev: dict) -> None:
    ev = CTX["event"]
    new_ev["version"] = ev["version"] + 1
    store.save_event(new_ev, ev["version"])
    CTX["event"] = new_ev


@tool
def record_rsvp_change(kind: str, guest_name: str, needs: list[str] | None = None) -> str:
    """Record a last-minute change for one guest.

    Args:
        kind: "cancel" (guest is not coming) or "needs" (guest has new needs)
        guest_name: the guest's name or nickname
        needs: for kind="needs": any of wheelchair, walker, hearing, smoke_sensitive, cold_sensitive
    """
    hits = _match(guest_name)
    if len(hits) != 1:
        return f"Found {len(hits)} guests matching '{guest_name}': " + ", ".join(h["name"] for h in hits) + \
            ". Ask the host which one."
    g = hits[0]
    if kind == "cancel":
        new_ev, summary = changes.apply_change(CTX["event"], {"remove": {"match": g["id"]}})
    else:
        valid = [n for n in (needs or []) if n in ("wheelchair", "walker", "hearing", "smoke_sensitive",
                                                   "cold_sensitive")]
        if not valid:
            return "Which need? wheelchair, walker, hearing, smoke_sensitive or cold_sensitive."
        new_ev, summary = changes.apply_change(CTX["event"], {"update": {"match": g["id"], "addNeeds": valid}})
    _save(new_ev)
    CTX["summary"] = summary
    CTX["actions"].append({"type": "rsvp", "detail": summary})
    return summary


@tool
def add_seating_rule(wish: str) -> str:
    """Turn a plain-language seating wish into a rule and save it (e.g. "keep Bunty away from Pinky").

    Args:
        wish: the host's wish in their own words
    """
    out = nova.parse_rule(CTX["event"], wish)
    if not out["rule"]:
        return "Could not make a rule: " + out["interpretation"]
    ev = json.loads(json.dumps(CTX["event"]))
    nums = [int(r["id"][1:]) for r in ev["rules"] if re.fullmatch(r"R\d+", r.get("id", ""))]
    out["rule"]["id"] = f"R{max(nums + [0]) + 1}"
    ev["rules"].append(out["rule"])
    _save(ev)
    CTX["summary"] = CTX.get("summary") or f"New rule: {out['rule']['text']}"
    CTX["actions"].append({"type": "rule", "detail": out["rule"]["text"]})
    return "Saved rule: " + out["interpretation"]


@tool
def reseat_guests() -> str:
    """Start re-seating. Repairs the current plan with the fewest possible moves (or seats everyone if no plan yet)."""
    if CTX.get("jobId"):
        return "A re-seat is already running."
    eid = CTX["event"]["id"]
    latest = CTX.get("latest", 0)
    mode = "repair" if latest else "fresh"
    job = f"job-{datetime.utcnow():%H%M%S}-{secrets.token_hex(4)}"
    sfn.start_execution(stateMachineArn=SM_ARN, name=job, input=json.dumps({
        "eventId": eid, "jobId": job, "mode": mode, "baselineVersion": latest if mode == "repair" else 0,
        "changeSummary": CTX.get("summary")}))
    CTX["jobId"] = job
    CTX["actions"].append({"type": "reseat", "detail": "Re-seating with minimal moves" if latest else "Seating everyone"})
    return f"Started ({mode})."


@tool
def weather_tonight() -> str:
    """Tonight's forecast at the venue hour by hour (feels-like temperature, wind, fog) and what the plan assumes."""
    w = CTX["event"].get("weather") or {}
    if not w.get("hours"):
        return "No forecast for this wedding (no venue location or date)."
    hours = [f"{W.hour_label(h['hour'])}: feels {h['feelsC']}C, wind {W.wind_label(h['windFromDeg'], h['windKmh'])}"
             + (f", fog {h['visibilityM']} m" if (h["visibilityM"] if h.get("visibilityM") is not None else 9999) < 1000 else "")
             for h in w["hours"] if 17 <= h["hour"] <= 26]
    planned = w.get("planned") or {}
    return json.dumps({"planAssumes": f"{W.hour_label(planned.get('hour', 21))}, feels {planned.get('ambientC')}C",
                       "hours": hours, "fog": (w.get("fog") or {}).get("text")}, ensure_ascii=False)


@tool
def check_night(hour: int) -> str:
    """Run the Night Watch check for an hour tonight (21 = 9 pm, 23 = 11 pm, 24 = midnight).
    If it got colder or the smoke moved onto someone, it re-seats only the people affected.

    Args:
        hour: the hour to check on the night clock (19..26)
    """
    if CTX.get("jobId"):
        return "A re-seat is already running."
    res = nightwatch.run(CTX["event"]["id"], int(hour), "Ask Baithak")
    if res.get("changed"):
        CTX["event"], CTX["latest"] = store.get_event(CTX["event"]["id"])  # it saved a new version
    if res.get("jobId"):
        CTX["jobId"] = res["jobId"]
        CTX["actions"].append({"type": "night-watch", "detail": res.get("summary", "")[:120]})
    return json.dumps({"changed": res["changed"], "summary": res.get("summary") or res.get("text"),
                       "affected": [x["text"] for x in res.get("impact", [])],
                       "fog": (res.get("fog") or {}).get("text")}, ensure_ascii=False)


@tool
def heater_advice(price_per_heater: int = 2000) -> str:
    """How many patio heaters to rent and whether the current ones are enough for the coldest hour.

    Args:
        price_per_heater: the tent house's quote in rupees per heater per night
    """
    plan = heaters.plan(CTX["event"], float(price_per_heater), 12)
    rec = plan["options"][plan["recommended"]]
    return json.dumps({"advice": plan["note"], "recommended": rec["n"], "current": plan["current"]["n"],
                       "currentChillyGuests": plan["current"]["chillyGuests"], "saving": plan["saving"]},
                      ensure_ascii=False)


@tool
def who_needs_help() -> str:
    """Escort requests from guests at the gate (wheelchair, walker, elders) and who is expected to need help."""
    q = escort.queue(CTX["event"], CTX.get("plan"))
    open_ = [f"{r['name']} ({r['label']}) to table {(r.get('table') or {}).get('label', '?')}"
             for r in q["requests"] if r["status"] != "done"][:8]
    return json.dumps({"waiting": open_, "counts": q["counts"], "expectedNeedingHelp": len(q["expected"])},
                      ensure_ascii=False)


def handler(event: dict, context: Any) -> dict:
    try:
        eid = event.get("pathParameters", {}).get("id", "")
        raw = event.get("body") or "{}"
        if event.get("isBase64Encoded"):
            raw = base64.b64decode(raw).decode()
        body = json.loads(raw)
        msg = (body.get("message") or "").strip()[:800]
        if not msg:
            return _resp(400, {"error": "Say something"})
        got = store.get_event(eid)
        if not got:
            return _resp(404, {"error": "No such event"})
        key = store.get_host_key(eid)
        sent = str((event.get("headers") or {}).get("x-host-key", ""))
        if key is None or not secrets.compare_digest(sent, key):
            return _resp(403, {"error": "Only the planner who created this wedding can ask Baithak to change it."})
        ev, latest = got
        CTX.clear()
        CTX.update({"event": ev, "latest": latest, "plan": store.get_plan(eid, latest), "actions": []})
        history = []
        for h in (body.get("history") or [])[-8:]:
            if h.get("role") in ("user", "assistant") and h.get("text"):
                history.append({"role": h["role"], "content": [{"text": str(h["text"])[:1500]}]})
        while history and history[0]["role"] != "user":
            history.pop(0)
        model = BedrockModel(model_id=MODEL_ID, temperature=0.2, max_tokens=700)
        agent = Agent(model=model, system_prompt=SYSTEM, messages=history, callback_handler=None,
                      tools=[find_guest, table_details, plan_overview, who_is_cold, record_rsvp_change,
                             add_seating_rule, reseat_guests, weather_tonight, check_night, heater_advice,
                             who_needs_help])
        result = agent(msg)
        reply = str(result).strip()
        reply = plain_text(re.sub(r"<thinking>.*?</thinking>", "", reply, flags=re.S))
        return _resp(200, {"reply": reply, "actions": CTX["actions"], "jobId": CTX.get("jobId")})
    except Exception as e:  # noqa: BLE001
        print("agent error", repr(e))
        return _resp(500, {"error": "Baithak couldn't answer that right now."})


def _resp(status: int, body: Any) -> dict:
    return {"statusCode": status, "headers": {"content-type": "application/json"},
            "body": json.dumps(body, ensure_ascii=False)}
