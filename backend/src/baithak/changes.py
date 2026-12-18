"""Last-minute RSVP changes: add a family, update someone's needs, drop a guest."""
from __future__ import annotations

import copy
from typing import Any


def _next_id(prefix: str, existing: list[str]) -> str:
    n = max([int(e[len(prefix):]) for e in existing if e.startswith(prefix) and e[len(prefix):].isdigit()] + [0])
    return f"{prefix}{n + 1:03d}"


def find_guest(event: dict, match: str) -> dict | None:
    m = match.strip().lower()
    for g in event["guests"]:
        if g["id"].lower() == m or g["name"].lower() == m:
            return g
    for g in event["guests"]:
        if m in g["name"].lower():
            return g
    return None


def apply_change(event: dict, change: dict[str, Any]) -> tuple[dict, str]:
    """Returns (new_event, human summary). Never mutates the input."""
    ev = copy.deepcopy(event)
    if "add" in change:
        add = change["add"]
        hid = _next_id("H", [h["id"] for h in ev["households"]])
        hh = {"id": hid, "label": add["household"]["label"], "side": add["household"].get("side", "both")}
        ev["households"].append(hh)
        for g in add["guests"]:
            gid = _next_id("G", [x["id"] for x in ev["guests"]])
            ev["guests"].append({"id": gid, "name": g["name"], "household": hid, "side": hh["side"],
                                 "age": g.get("age", "adult"), "needs": list(g.get("needs", [])),
                                 "relation": g.get("relation", ""), "rsvp": "yes", "late": True})
        return ev, f"Added {hh['label']} ({len(add['guests'])} guests)"
    if "update" in change:
        up = change["update"]
        g = find_guest(ev, up["match"])
        if not g:
            raise ValueError(f"No guest matching {up['match']!r}")
        for n in up.get("addNeeds", []):
            if n not in g["needs"]:
                g["needs"].append(n)
        for n in up.get("removeNeeds", []):
            if n in g["needs"]:
                g["needs"].remove(n)
        if "age" in up:
            g["age"] = up["age"]
        return ev, f"Updated {g['name']}: needs now {', '.join(g['needs']) or 'none'}"
    if "remove" in change:
        g = find_guest(ev, change["remove"]["match"])
        if not g:
            raise ValueError(f"No guest matching {change['remove']['match']!r}")
        g["rsvp"] = "no"
        return ev, f"{g['name']} can't make it"
    raise ValueError("Unknown change")
