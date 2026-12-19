"""Escort help on the night: a guest asks for help from the find-my-seat page,
volunteers at the gate see a live queue with the table and the way there."""
from __future__ import annotations

import datetime as dt
import os
import secrets
from typing import Any

import boto3

from . import store
from .watch import IST

KINDS = {"wheelchair": "Wheelchair escort", "walker": "Arm to lean on", "elder": "Help for an elder",
         "other": "Needs a hand"}
STATUSES = ("open", "on_the_way", "done")


def request(ev: dict, plan: dict | None, guest_id: str, kind: str, note: str = "") -> dict[str, Any]:
    g = next((x for x in ev["guests"] if x["id"] == guest_id and x.get("rsvp", "yes") == "yes"), None)
    if not g:
        raise ValueError("Guest not found")
    if kind not in KINDS:
        raise ValueError("Unknown kind of help")
    open_for_guest = [r for r in store.list_help(ev["id"]) if r["guestId"] == guest_id and r["status"] != "done"]
    if open_for_guest:
        return open_for_guest[0]
    tid = (plan or {}).get("assignment", {}).get(guest_id)
    t = next((x for x in ev["venue"]["tables"] if x["id"] == tid), None)
    now = dt.datetime.now(IST)
    req = {"id": f"{now:%H%M%S}{secrets.token_hex(2)}", "guestId": guest_id, "name": g["name"],
           "relation": g.get("relation", ""), "needs": g.get("needs", []), "kind": kind, "label": KINDS[kind],
           "note": (note or "")[:140], "table": {"id": tid, "label": t["label"], "x": t["x"], "y": t["y"]} if t else None,
           "status": "open", "createdAt": now.isoformat(timespec="seconds"), "updatedAt": None, "by": None}
    store.put_help(ev["id"], req)
    _notify(ev, req)
    return req


def update(eid: str, rid: str, status: str, by: str = "") -> dict[str, Any]:
    if status not in STATUSES:
        raise ValueError("Unknown status")
    req = store.get_help(eid, rid)
    if not req:
        raise ValueError("No such request")
    req.update({"status": status, "by": (by or req.get("by") or "")[:40],
                "updatedAt": dt.datetime.now(IST).isoformat(timespec="seconds")})
    store.put_help(eid, req)
    return req


def queue(ev: dict, plan: dict | None) -> dict[str, Any]:
    """Open requests first (oldest first), plus who is likely to need help when they arrive."""
    reqs = store.list_help(ev["id"])
    order = {"open": 0, "on_the_way": 1, "done": 2}
    reqs.sort(key=lambda r: (order[r["status"]], r.get("createdAt", ""), r["id"]))
    assignment = (plan or {}).get("assignment", {})
    tables = {t["id"]: t for t in ev["venue"]["tables"]}
    expected = []
    for g in ev["guests"]:
        if g.get("rsvp", "yes") != "yes":
            continue
        needs = set(g.get("needs", []))
        if needs & {"wheelchair", "walker"}:
            t = tables.get(assignment.get(g["id"], ""))
            expected.append({"guestId": g["id"], "name": g["name"], "relation": g.get("relation", ""),
                             "needs": sorted(needs & {"wheelchair", "walker", "hearing"}),
                             "table": {"id": t["id"], "label": t["label"]} if t else None})
    expected.sort(key=lambda e: (e["table"] or {}).get("label", "999").zfill(3))
    return {"requests": reqs, "expected": expected,
            "counts": {s: sum(1 for r in reqs if r["status"] == s) for s in STATUSES}}


def _notify(ev: dict, req: dict) -> None:
    topic = os.environ.get("ALERTS_TOPIC_ARN")
    if not topic:
        return
    where = f"table {req['table']['label']}" if req["table"] else "their table"
    try:
        boto3.client("sns").publish(
            TopicArn=topic, Subject=f"Baithak: {req['label']} for {req['name']}"[:99],
            Message=f"{req['name']} ({req['relation']}) asked for help: {req['label']} to {where}. {req['note']}".strip(),
            MessageAttributes={"eventId": {"DataType": "String", "StringValue": ev["id"]}})
    except Exception as e:  # noqa: BLE001
        print("sns publish failed", repr(e))
