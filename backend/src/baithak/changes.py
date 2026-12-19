"""Last-minute RSVP changes: add a family, update someone's needs, drop a guest."""
from __future__ import annotations

import copy
from typing import Any


def _next_id(prefix: str, existing: list[str]) -> str:
    n = max([int(e[len(prefix):]) for e in existing if e.startswith(prefix) and e[len(prefix):].isdigit()] + [0])
    return f"{prefix}{n + 1:03d}"


NEED_WORDS = {"wheelchair": "a wheelchair", "walker": "a walker", "hearing": "help hearing",
              "smoke_sensitive": "to stay away from smoke", "cold_sensitive": "a warm seat"}


def needs_text(needs: list[str]) -> str:
    words = [NEED_WORDS.get(n, n.replace("_", " ")) for n in needs]
    return " and ".join([", ".join(words[:-1]), words[-1]] if len(words) > 1 else words) or "nothing special"


def find_guest(event: dict, match: str) -> dict | None:
    """Exact id or name first; a partial name only if it points at exactly one guest."""
    m = str(match or "").strip().lower()
    if len(m) < 2:
        return None
    for g in event["guests"]:
        if g["id"].lower() == m or g["name"].lower() == m:
            return g
    hits = [g for g in event["guests"] if m in g["name"].lower()]
    if len(hits) > 1:
        raise ValueError(f"{match!r} matches {len(hits)} guests ({', '.join(g['name'] for g in hits[:3])}...); "
                         "use the full name")
    return hits[0] if hits else None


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
    if "addTo" in change:
        add = change["addTo"]
        hh = next((h for h in ev["households"] if h["id"] == add.get("household")), None)
        if not hh:
            raise ValueError(f"No family {add.get('household')!r}")
        names = []
        for g in add["guests"]:
            gid = _next_id("G", [x["id"] for x in ev["guests"]])
            ev["guests"].append({"id": gid, "name": g["name"], "household": hh["id"], "side": hh["side"],
                                 "age": g.get("age", "adult"), "needs": list(g.get("needs", [])),
                                 "relation": g.get("relation", ""), "rsvp": "yes", "late": True})
            names.append(g["name"])
        return ev, f"{', '.join(names)} joining {hh['label']}"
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
        return ev, f"{g['name']} now needs {needs_text(g['needs'])}"
    if "remove" in change:
        g = find_guest(ev, change["remove"]["match"])
        if not g:
            raise ValueError(f"No guest matching {change['remove']['match']!r}")
        g["rsvp"] = "no"
        return ev, f"{g['name']} can't make it"
    raise ValueError("Unknown change")


def apply_many(event: dict, items: list[dict[str, Any]]) -> tuple[dict, str]:
    """Apply several changes in order; the summary lists them all."""
    if not items:
        raise ValueError("No changes to apply")
    if len(items) > 25:
        raise ValueError("Up to 25 changes at a time")
    ev, parts = event, []
    for ch in items:
        ev, summary = apply_change(ev, ch)
        parts.append(summary)
    return ev, "; ".join(parts)
