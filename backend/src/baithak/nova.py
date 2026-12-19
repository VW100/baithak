"""Amazon Nova (via Amazon Bedrock Converse) for the language parts:

* plain-words seating wishes  -> structured, solver-ready rules
* a messy WhatsApp guest list -> households + guests
* a short, warm host summary of a finished plan

Structured outputs use forced tool calls with a JSON schema, so the model
cannot drift into prose. All guest IDs it returns are re-validated here.
"""
from __future__ import annotations

import json
import os
import re
from typing import Any

import boto3
from botocore.config import Config

MODEL_ID = os.environ.get("NOVA_MODEL_ID", "global.amazon.nova-2-lite-v1:0")
_client = None


def client():
    global _client
    if _client is None:
        _client = boto3.client("bedrock-runtime", config=Config(read_timeout=60, retries={"max_attempts": 3}))
    return _client


def _call_tool(system: str, user: str | list, tool_name: str, schema: dict, max_tokens: int = 1500) -> dict:
    tool = {"toolSpec": {"name": tool_name, "description": f"Return the {tool_name} result.",
                         "inputSchema": {"json": schema}}}
    content = [{"text": user}] if isinstance(user, str) else user
    kwargs = dict(
        modelId=MODEL_ID,
        system=[{"text": system}],
        messages=[{"role": "user", "content": content}],
        inferenceConfig={"maxTokens": max_tokens, "temperature": 0},
    )
    last_err = None
    for choice in ({"tool": {"name": tool_name}}, {"any": {}}, None):
        try:
            tc = {"tools": [tool]}
            if choice:
                tc["toolChoice"] = choice
            r = client().converse(toolConfig=tc, **kwargs)
            for block in r["output"]["message"]["content"]:
                if "toolUse" in block:
                    return block["toolUse"]["input"]
            text = "".join(b.get("text", "") for b in r["output"]["message"]["content"])
            m = re.search(r"\{.*\}", text, re.S)
            if m:
                return json.loads(m.group(0))
        except client().exceptions.ValidationException as e:  # toolChoice variant unsupported
            last_err = e
            continue
    raise RuntimeError(f"Nova returned no structured output ({last_err})")


# --- plain words -> rule ------------------------------------------------------

RULE_SCHEMA = {
    "type": "object",
    "properties": {
        "type": {"type": "string", "enum": ["apart", "together", "near", "far", "pin", "none"]},
        "a": {"type": "array", "items": {"type": "string"}, "description": "guest ids, side A of an 'apart' rule"},
        "b": {"type": "array", "items": {"type": "string"}, "description": "guest ids, side B of an 'apart' rule"},
        "who": {"type": "array", "items": {"type": "string"}, "description": "guest ids for together/near/far/pin"},
        "feature": {"type": "string", "enum": ["stage", "washroom", "buffet", "dj", "ramp", "heater", ""]},
        "table": {"type": "string", "description": "table id like T07 for pin rules, else empty"},
        "minMeters": {"type": "number"},
        "hard": {"type": "boolean"},
        "text": {"type": "string", "description": "short imperative restatement, e.g. 'Keep Bunty away from Pinky'"},
        "reason": {"type": "string"},
        "interpretation": {"type": "string", "description": "one sentence: who you matched and what the rule does"},
        "unresolved": {"type": "array", "items": {"type": "string"}, "description": "names you could not match"},
    },
    "required": ["type", "text", "interpretation", "hard"],
}

RULE_SYSTEM = """You turn a wedding host's plain-language seating wish into ONE structured rule for a seating solver.
Rule types:
- apart: people in `a` must sit at least minMeters away from people in `b` (feuds, exes). Default minMeters 12; "far apart"/"opposite ends" = 20; "not the same table" = 4.
- together: everyone in `who` at the same table (friend groups, siblings).
- near / far: everyone in `who` near / far from a venue feature (stage, washroom, buffet, dj, ramp, heater).
- pin: everyone in `who` at a specific table (`table`, e.g. T07; table "7" = T07).
- none: the wish is not about seating, or nobody matches.
Hard = must never be broken (feuds, safety, pins). Soft = nice to have ("preferably", "if possible", friend groups).
Match people using the guest directory: names, nicknames in quotes, and relations (e.g. "Pappu chacha" = Rajesh 'Pappu' Sharma, Bride's Chacha; "the groom's nani" = Groom's Nani). Indian kinship words: chacha/chachi, mama/mami, bua/phupha, mausi/mausa, nana/nani, dada/dadi, bhabhi, jiju.
"X's family" or "the X family" = include every member of that household. Use ONLY ids from the directory. Never invent ids. Put anyone you cannot match in `unresolved`."""


def guest_directory(event: dict) -> str:
    hh = {h["id"]: h["label"] for h in event.get("households", [])}
    lines = []
    for g in event["guests"]:
        if g.get("rsvp", "yes") != "yes":
            continue
        lines.append(f"{g['id']}|{g['name']}|{g.get('relation', '')}|{g['side']}|{hh.get(g['household'], '')}")
    return "\n".join(lines)


RULE_STOP = {"keep", "put", "seat", "sit", "and", "the", "with", "from", "near", "far", "apart", "away", "next",
             "close", "together", "table", "tables", "different", "same", "side", "both", "their", "them", "family",
             "please", "make", "sure", "should", "must", "not", "all", "his", "her", "our", "for", "from", "who"}
GATE_WORDS = re.compile(r"\b(gate|entrance|entry|door|parking|exit|road|kitchen)\b", re.I)


def _first_name(name: str) -> str:
    words = re.sub(r"^(baby|bauji|dr|mr|mrs|smt|shri|master)\.?\s+", "", name.strip(), flags=re.I).split()
    return words[0].lower().strip("'") if words else ""


def _attending(event: dict) -> list[dict]:
    return [g for g in event["guests"] if g.get("rsvp", "yes") == "yes"]


def _ambiguous_name(event: dict, text: str) -> tuple[str, list[dict]] | None:
    """A first name in the wish that several guests from different families share, with nothing to tell them apart."""
    said = {w.lower() for w in re.findall(r"[A-Za-z]+", text)}
    for w in re.findall(r"[A-Za-z]{3,}", text):
        if w.lower() in RULE_STOP:
            continue
        hits = [g for g in _attending(event) if _first_name(g["name"]) == w.lower()]
        if len({g["household"] for g in hits}) < 2:
            continue
        narrowed = [g for g in hits
                    if (set(re.findall(r"[a-z]+", f"{g['name']} {g.get('relation', '')}".lower())) - {w.lower()}) & said]
        if len({g["household"] for g in narrowed}) == 1:
            continue
        return w, (narrowed or hits)[:6]
    return None


def _named(event: dict, text: str) -> list[dict]:
    """Guests the host named unambiguously: their full name, or a first name only one guest has."""
    low = text.lower()
    full = [g for g in _attending(event) if g["name"].lower() in low]
    firsts: dict[str, list[dict]] = {}
    for g in _attending(event):
        firsts.setdefault(_first_name(g["name"]), []).append(g)
    out = list(full)
    for w in re.findall(r"[A-Za-z]{3,}", text):
        hit = firsts.get(w.lower(), [])
        if len(hit) == 1 and hit[0] not in out and w.lower() not in RULE_STOP:
            out.append(hit[0])
    return out


def _names(event: dict, ids: list[str], cap: int = 8) -> list[str]:
    by = {g["id"]: g["name"] for g in event["guests"]}
    names = [by[i] for i in ids if i in by]
    return names[:cap] + ([f"+{len(names) - cap} more"] if len(names) > cap else [])


def parse_rule(event: dict, text: str) -> dict[str, Any]:
    amb = _ambiguous_name(event, text)
    if amb:
        word, cands = amb
        opts = []
        for g in cands:
            toks = "|".join(re.escape(t) for t in re.findall(r"[A-Za-z]+", g["name"]) if t.lower() != word.lower())
            rx = re.compile(rf"\b{re.escape(word)}\b(\s+({toks})\b)*" if toks else rf"\b{re.escape(word)}\b", re.I)
            opts.append({"label": f"{g['name']}" + (f" · {g['relation']}" if g.get("relation") else ""),
                         "text": rx.sub(g["name"], text, count=1)})
        n = sum(1 for g in _attending(event) if _first_name(g["name"]) == word.lower())
        return {"rule": None, "interpretation": f"There are {n} guests called {word.capitalize()}. Which one?",
                "unresolved": [word], "options": opts}
    tables = ", ".join(f"{t['id']}=table {t['label']}" for t in event["venue"]["tables"][:60])
    user = (f"Guest directory (id|name|relation|side|family):\n{guest_directory(event)}\n\nTables: {tables}\n\n"
            f"Host's wish: \"{text.strip()}\"")
    out = _call_tool(RULE_SYSTEM, user, "emit_rule", RULE_SCHEMA)
    gids = {g["id"] for g in event["guests"]}
    hh_of = {g["id"]: g["household"] for g in event["guests"]}
    rtype = out.get("type", "none")
    if rtype == "none":
        return {"rule": None, "interpretation": out.get("interpretation", "That doesn't look like a seating wish."),
                "unresolved": out.get("unresolved", [])}
    rule: dict[str, Any] = {"type": rtype, "hard": bool(out.get("hard", rtype in ("apart", "pin"))),
                            "text": out.get("text") or text.strip(), "fromAI": True}
    if out.get("reason"):
        rule["reason"] = out["reason"]
    named = _named(event, text)
    if rtype == "apart":
        rule["a"] = [g for g in out.get("a", []) if g in gids]
        rule["b"] = [g for g in out.get("b", []) if g in gids]
        rule["minMeters"] = float(out.get("minMeters") or 12)
        if len(named) == 2:
            p, q = named
            if p["household"] == q["household"]:
                return {"rule": None, "unresolved": [],
                        "interpretation": f"{p['name']} and {q['name']} are in the same family, and Baithak always "
                                          "seats a family together, so they can't be split across tables."}
            if {p["id"], q["id"]} - set(rule["a"] + rule["b"]):  # the names typed beat the model's guess
                rule["a"], rule["b"] = [p["id"]], [q["id"]]
        if not rule["a"] or not rule["b"] or set(map(hh_of.get, rule["a"])) & set(map(hh_of.get, rule["b"])):
            return {"rule": None, "interpretation": "I couldn't tell the two sides apart. Try naming both people.",
                    "unresolved": out.get("unresolved", [])}
    else:
        rule["who"] = [g for g in out.get("who", []) if g in gids]
        if not rule["who"]:
            return {"rule": None, "interpretation": "I couldn't find those guests in the list.",
                    "unresolved": out.get("unresolved", [])}
        if rtype in ("near", "far"):
            if GATE_WORDS.search(text) and not re.search(r"\bramp\b", text, re.I):
                return {"rule": None, "unresolved": [],
                        "interpretation": "I can seat people near or away from the stage, buffet, washrooms, DJ, "
                                          "entrance ramp or a heater, but not a gate. Gates are draughty, so Baithak "
                                          "already keeps elders and babies away from them."}
            if not out.get("feature"):
                return {"rule": None, "unresolved": [],
                        "interpretation": "Near or away from what? The stage, buffet, washrooms, DJ, ramp or a heater."}
            rule["feature"] = out["feature"]
        if rtype == "pin":
            t = (out.get("table") or "").upper()
            if re.fullmatch(r"\d+", t):
                t = f"T{int(t):02d}"
            if t not in {x["id"] for x in event["venue"]["tables"]}:
                return {"rule": None, "interpretation": "Which table number?", "unresolved": []}
            rule["table"] = t
    by_hh: dict[str, int] = {}
    for g in event["guests"]:
        by_hh[g["household"]] = by_hh.get(g["household"], 0) + 1
    if rtype == "apart":
        affects = {"a": _names(event, rule["a"]), "b": _names(event, rule["b"])}
    else:
        affects = {"who": _names(event, rule["who"])}
    fams = {hh_of[g] for g in rule.get("a", []) + rule.get("b", []) + rule.get("who", [])}
    if any(by_hh.get(h, 1) > 1 for h in fams):
        affects["note"] = "Families sit together, so their families move with them."
    return {"rule": rule, "interpretation": out.get("interpretation", ""), "unresolved": out.get("unresolved", []),
            "affects": affects}


# --- messy list -> guests -------------------------------------------------------

GUESTS_SCHEMA = {
    "type": "object",
    "properties": {
        "families": {"type": "array", "items": {"type": "object", "properties": {
            "label": {"type": "string"},
            "side": {"type": "string", "enum": ["bride", "groom", "both"]},
            "members": {"type": "array", "items": {"type": "object", "properties": {
                "name": {"type": "string"},
                "age": {"type": "string", "enum": ["elder", "adult", "teen", "child", "infant"]},
                "needs": {"type": "array", "items": {"type": "string", "enum": [
                    "wheelchair", "walker", "hearing", "smoke_sensitive", "cold_sensitive"]}},
                "relation": {"type": "string"},
                "diet": {"type": "string", "enum": ["veg", "jain", "nonveg", ""]},
            }, "required": ["name", "age"]}},
        }, "required": ["label", "side", "members"]}},
        "notes": {"type": "string"},
    },
    "required": ["families"],
}

GUESTS_SYSTEM = """You convert a messy Indian wedding guest list (WhatsApp forwards, Hinglish, "+2", "family of 4", "with kids") into families and members.
- One family = people who will sit together. "Sharma ji + 3" -> Sharma ji plus 3 placeholder members named like "Sharma ji's guest 1".
- Age: dadi/nani/dada/nana/bauji/amma/elderly/70+ -> elder; baby/infant/months old -> infant; kids under 12 -> child; 13-19 -> teen; else adult.
- Needs: wheelchair, walker/stick, hearing aid/"can't hear well", asthma/breathing -> smoke_sensitive, "feels cold"/arthritis/recent illness -> cold_sensitive.
- side: who invited them (ladkiwale/bride side -> bride, ladkewale/groom side -> groom), else both.
Keep names as written. In notes, mention anything ambiguous in one or two short sentences."""


def parse_guests(text: str) -> dict[str, Any]:
    out = _call_tool(GUESTS_SYSTEM, f"Guest list:\n{text.strip()[:12000]}", "emit_guests", GUESTS_SCHEMA,
                     max_tokens=6000)
    households, guests = [], []
    for i, f in enumerate(out.get("families", []), start=1):
        hid = f"H{i:03d}"
        side = f.get("side", "both") if f.get("side") in ("bride", "groom", "both") else "both"
        households.append({"id": hid, "label": f.get("label") or f"Family {i}", "side": side})
        for m in f.get("members", []):
            guests.append({"id": f"G{len(guests) + 1:03d}", "name": m.get("name", "Guest"), "household": hid,
                           "side": side, "age": m.get("age", "adult"), "needs": m.get("needs", []),
                           "relation": m.get("relation", ""), "rsvp": "yes",
                           **({"diet": m["diet"]} if m.get("diet") in ("veg", "jain", "nonveg") else {})})
    return {"households": households, "guests": guests, "notes": out.get("notes", "")}


# --- plan -> host summary -----------------------------------------------------------

SUMMARY_SYSTEM = """You are Baithak, a calm, warm wedding-seating assistant. Write a host summary of a seating plan in 3 short sentences (max 75 words), Indian-English, lightly affectionate. Plain prose only: no title, no markdown, no emojis, no bullet points.
Lead with the outcome, then the one or two most human details (who is warm, which feud is kept apart and how far), then any compromise honestly. If a late change was handled, say what moved. Use only facts given.
Comfort words: feels-like below 14C is chilly, 14-17C is fine, 17C and above is cozy. Never call a chilly table cozy.
Be exact with numbers: never say "all", "every", "everyone" or "no one" unless the count equals the total; otherwise give the count (for example "57 of 76 elders and infants are at cozy tables, the rest at fine ones"). If any seating wish was not granted, say which one. Do not invent table numbers. Don't describe the outside temperature as pleasant or "just right": below 17C outside, the heaters are what keep people warm."""


def host_summary(facts: dict[str, Any]) -> str:
    """Nova writes it; then every "all"/"everyone" claim is checked against the scorecards.
    One retry with the problem spelled out, else a plain factual summary."""
    note = ""
    for _ in range(2):
        r = client().converse(
            modelId=MODEL_ID,
            system=[{"text": SUMMARY_SYSTEM}],
            messages=[{"role": "user", "content": [{"text": json.dumps(facts, ensure_ascii=False) + note}]}],
            inferenceConfig={"maxTokens": 300, "temperature": 0.3},
        )
        text = plain_text("".join(b.get("text", "") for b in r["output"]["message"]["content"]).strip())
        wrong = overclaims(text, facts.get("scorecards", []))
        if not wrong:
            return text
        note = ("\n\nYour last draft was wrong: " + "; ".join(wrong)
                + ". Give the exact counts instead of saying all/every/everyone.")
    return factual_summary(facts)


# words that make a claim universal, and which scorecard each topic is checked against
_UNIVERSAL = re.compile(r"\b(all|every|everyone|everybody|each|no one|nobody|none|fully|entirely)\b", re.I)
_TOPICS = [
    ("wishes", re.compile(r"\bwish|request|preference", re.I)),
    ("warm", re.compile(r"\belder|infant|bab(y|ies)|grandparent|dadi|nani|warm|cozy|cosy|comfortabl", re.I)),
    ("feuds", re.compile(r"\bfeud|apart|rival|quarrel", re.I)),
    ("wheelchair", re.compile(r"\bwheelchair", re.I)),
    ("smoke", re.compile(r"\bsmoke|asthma", re.I)),
    ("hearing", re.compile(r"\bhearing|\bDJ\b", re.I)),
    ("seated", re.compile(r"\bseated|has a seat|have a seat|seats? for", re.I)),
]


def overclaims(text: str, cards: list[dict]) -> list[str]:
    short = {c.get("key") or c.get("what"): c for c in cards}
    out = []
    for sentence in re.split(r"(?<=[.!?])\s+", text):
        if not _UNIVERSAL.search(sentence):
            continue
        for key, rx in _TOPICS:
            c = short.get(key)
            if c and rx.search(sentence) and c["value"] < c["of"]:
                out.append(f"'{sentence.strip()[:80]}' but only {c['value']} of {c['of']} ({c['what']})")
                break
        else:
            if re.search(r"\beveryone|everybody|all (the )?guests", sentence, re.I) and \
                    any(c["value"] < c["of"] for c in cards if c.get("key") in ("warm", "wishes", "feuds", "smoke")):
                out.append(f"'{sentence.strip()[:80]}' overstates it")
    return out


def factual_summary(facts: dict[str, Any]) -> str:
    cards = {c.get("key"): c for c in facts.get("scorecards", [])}
    parts = []
    s = cards.get("seated")
    if s:
        parts.append(f"{s['value']} of {s['of']} guests have a seat." if s["value"] < s["of"]
                     else f"All {s['of']} guests have a seat.")
    w = cards.get("warm")
    if w and w["of"]:
        parts.append(f"{w['value']} of {w['of']} elders and babies are at cozy tables"
                     + (f"; the others are at fine tables, so keep a shawl ready." if w["value"] < w["of"] else "."))
    f = cards.get("feuds")
    if f and f["of"]:
        parts.append(f"{f['value']} of {f['of']} feuds are kept apart.")
    miss = facts.get("wishesNotGranted") or []
    k = cards.get("wishes")
    if k and k["of"]:
        parts.append(f"{k['value']} of {k['of']} seating wishes granted"
                     + (f" (not yet: {miss[0]['rule']})." if miss else "."))
    if facts.get("lateChange"):
        parts.append(f"Late change handled: {facts['lateChange']}; {facts.get('guestsMoved', 0)} guests moved.")
    return " ".join(parts)


def plain_text(text: str) -> str:
    """Nova sometimes answers in markdown; the UI shows plain prose."""
    lines = [ln for ln in text.splitlines() if not re.match(r"^\s*#{1,6}\s", ln)]
    text = " ".join(ln.strip() for ln in lines if ln.strip())
    text = re.sub(r"\*\*(.+?)\*\*|__(.+?)__", lambda m: m.group(1) or m.group(2), text)
    return re.sub(r"^\s*[-*]\s+", "", text).strip()


# --- WhatsApp RSVP inbox --------------------------------------------------------------

INBOX_SCHEMA = {
    "type": "object",
    "properties": {
        "changes": {"type": "array", "items": {"type": "object", "properties": {
            "kind": {"type": "string", "enum": ["cancel", "needs", "join_family", "new_family", "not_seating"]},
            "from": {"type": "string", "description": "who sent the message, as shown"},
            "evidence": {"type": "string", "description": "the sender's whole message, word for word"},
            "guestIds": {"type": "array", "items": {"type": "string"},
                         "description": "cancel/needs: the directory ids of the guests this is about"},
            "addNeeds": {"type": "array", "items": {"type": "string", "enum": [
                "wheelchair", "walker", "hearing", "smoke_sensitive", "cold_sensitive"]}},
            "familyId": {"type": "string", "description": "join_family: household id (H...) the new people join"},
            "familyLabel": {"type": "string", "description": "new_family: a short label like 'Gupta family (Kanpur)'"},
            "side": {"type": "string", "enum": ["bride", "groom", "both"]},
            "people": {"type": "array", "items": {"type": "object", "properties": {
                "name": {"type": "string"},
                "age": {"type": "string", "enum": ["elder", "adult", "teen", "child", "infant"]},
                "needs": {"type": "array", "items": {"type": "string", "enum": [
                    "wheelchair", "walker", "hearing", "smoke_sensitive", "cold_sensitive"]}},
                "relation": {"type": "string"},
            }, "required": ["name", "age"]}},
            "confidence": {"type": "number"},
        }, "required": ["kind", "evidence"]}},
    },
    "required": ["changes"],
}

INBOX_SYSTEM = """You read RSVP messages from an Indian wedding's family WhatsApp group (text, or a screenshot of the chat) and turn each one into a seating change for the host to approve.
Kinds:
- cancel: someone on the guest list is not coming ("nahi aa paayenge", "can't make it"). guestIds = who.
- needs: someone's needs changed: wheelchair / walker (knee, ankle, "chalne mein dikkat"), hearing, smoke_sensitive (asthma, cough, "dhuan"), cold_sensitive ("thand lag gayi", fever, just recovered). guestIds + addNeeds.
- For any new person, also fill their `needs` from the words used ("chalne mein dikkat"/stick/knee = walker, "wheelchair pe" = wheelchair, "kam sunai deta" = hearing, asthma/khaansi = smoke_sensitive, "thand"/fever = cold_sensitive) and a `relation` (e.g. "Dinesh Joshi's mother").
- join_family: new people coming WITH an existing family ("Dinesh ki mummy bhi aayengi", "+2 with us"). familyId = that family's household id; people = the new people (invent a sensible name like "Dinesh's mother" if none is given; age from words like mummy/dadi = elder, baby = infant).
- new_family: a family not on the list at all is coming. familyLabel, side, people.
- not_seating: anything else (questions about timing, venue, gifts, greetings). Still list it so the host sees it was read.
Match people with the guest directory using names, nicknames and relations (bua, mausi, chacha, mama, nani, dadi, bhabhi...). The sender is often the person themselves or a parent. Use ONLY ids from the directory. One change per message unless a message clearly contains two. `evidence` is the sender's whole message, copied word for word."""


def parse_inbox(event: dict, text: str | None, image: bytes | None, image_format: str | None) -> dict[str, Any]:
    hh = "\n".join(f"{h['id']}|{h['label']}|{h.get('side', '')}" for h in event.get("households", []))
    intro = (f"Guest directory (id|name|relation|side|family):\n{guest_directory(event)}\n\n"
             f"Families (id|label|side):\n{hh}\n\n")
    content: list = [{"text": intro + ("Messages:\n" + text.strip()[:6000] if text else
                                       "The messages are in this screenshot of the group chat:")}]
    if image:
        content.append({"image": {"format": image_format or "png", "source": {"bytes": image}}})
    out = _call_tool(INBOX_SYSTEM, content, "emit_changes", INBOX_SCHEMA, max_tokens=3000)
    guests = {g["id"]: g for g in event["guests"]}
    households = {h["id"]: h for h in event.get("households", [])}
    proposals = []
    for i, ch in enumerate(out.get("changes", []), start=1):
        kind = ch.get("kind")
        ids = [g for g in ch.get("guestIds", []) if g in guests]
        base = {"id": f"P{i}", "kind": kind, "from": ch.get("from", ""), "evidence": ch.get("evidence", ""),
                "confidence": ch.get("confidence")}
        if kind == "cancel" and ids:
            for gid in ids:
                g = guests[gid]
                proposals.append({**base, "id": f"P{i}-{gid}", "title": f"{g['name']} can't come",
                                  "detail": g.get("relation", ""), "change": {"remove": {"match": gid}}})
        elif kind == "needs" and ids and (ch.get("addNeeds") or needs_from_words(ch.get("evidence", ""))):
            ch["addNeeds"] = sorted(set(ch.get("addNeeds") or []) | set(needs_from_words(ch.get("evidence", ""))))
            for gid in ids:
                g = guests[gid]
                nice = ", ".join(n.replace("_", " ") for n in ch["addNeeds"])
                proposals.append({**base, "id": f"P{i}-{gid}", "title": f"{g['name']}: now needs {nice}",
                                  "detail": g.get("relation", ""),
                                  "change": {"update": {"match": gid, "addNeeds": ch["addNeeds"]}}})
        elif kind == "join_family" and ch.get("familyId") in households and ch.get("people"):
            fam = households[ch["familyId"]]
            people = [_person(x) for x in ch["people"]][:10]
            if len(people) == 1:
                people[0]["needs"] = sorted(set(people[0]["needs"]) | set(needs_from_words(ch.get("evidence", ""))))
            proposals.append({**base, "title": f"+{len(people)} with {fam['label']}",
                              "detail": ", ".join(x["name"] + (f" ({', '.join(n.replace('_', ' ') for n in x['needs'])})"
                                                               if x["needs"] else "") for x in people),
                              "change": {"addTo": {"household": fam["id"], "guests": people}}})
        elif kind == "new_family" and ch.get("people"):
            people = [_person(x) for x in ch["people"]][:12]
            label = ch.get("familyLabel") or f"{people[0]['name']}'s family"
            proposals.append({**base, "title": f"New: {label} (+{len(people)})",
                              "detail": ", ".join(x["name"] for x in people),
                              "change": {"add": {"household": {"label": label, "side": ch.get("side", "both")},
                                                 "guests": people}}})
        else:
            proposals.append({**base, "kind": "not_seating", "title": "No seating change",
                              "detail": "Read, nothing to move.", "change": None})
    actionable = [p for p in proposals if p["change"]]
    return {"proposals": proposals,
            "summary": f"{len(actionable)} seating change{'s' if len(actionable) != 1 else ''} found in "
                       f"{len(out.get('changes', []))} message{'s' if len(out.get('changes', [])) != 1 else ''}."}


NEED_WORDS = {
    "walker": ("chalne mein", "chal nahi", "chalna mushkil", "stick", "lathi", "knee", "ghutn", "walker"),
    "wheelchair": ("wheelchair", "wheel chair", "wheel-chair"),
    "smoke_sensitive": ("asthma", "dhuan", "dhuen", "dhuaan", "khaansi", "khansi", "cough", "smoke", "saans"),
    "cold_sensitive": ("thand lag", "fever", "bukhar", "cold ho", "sardi"),
    "hearing": ("sunai", "hearing aid", "kam sun", "behra"),
}


def needs_from_words(text: str) -> list[str]:
    """Hinglish safety net: the words people actually use for each need."""
    t = (text or "").lower()
    return [need for need, words in NEED_WORDS.items() if any(w in t for w in words)]


def _person(x: dict) -> dict:
    ok_needs = {"wheelchair", "walker", "hearing", "smoke_sensitive", "cold_sensitive"}
    age = x.get("age") if x.get("age") in ("elder", "adult", "teen", "child", "infant") else "adult"
    return {"name": (x.get("name") or "Guest")[:60], "age": age,
            "needs": [n for n in x.get("needs", []) if n in ok_needs], "relation": (x.get("relation") or "")[:60]}


# --- venue layout from a photo or sketch ------------------------------------------------

VENUE_SCHEMA = {
    "type": "object",
    "properties": {
        "widthM": {"type": "number", "description": "lawn width in metres if written on the sketch, else your best estimate"},
        "heightM": {"type": "number", "description": "lawn depth in metres if written, else your best estimate"},
        "seatsPerTable": {"type": "integer", "description": "if the sketch says e.g. '10 seater', else 10"},
        "tables": {"type": "array", "items": {"type": "object", "properties": {
            "label": {"type": "string"}, "x": {"type": "number"}, "y": {"type": "number"},
        }, "required": ["x", "y"]}},
        "features": {"type": "array", "items": {"type": "object", "properties": {
            "type": {"type": "string", "enum": ["stage", "dj", "buffet", "washroom", "aisle", "gate", "heater", "angithi", "ramp"]},
            "label": {"type": "string"},
            "x": {"type": "number"}, "y": {"type": "number"}, "w": {"type": "number"}, "h": {"type": "number"},
        }, "required": ["type", "x", "y"]}},
        "notes": {"type": "string"},
    },
    "required": ["tables", "features"],
}

VENUE_SYSTEM = """You read a photo of a hand-drawn or printed wedding lawn layout (the kind a tent house or decorator sketches) and return it as data.
Coordinates: use the LAWN BOUNDARY rectangle as the frame. x = 0 at its left edge, 1 at its right edge; y = 0 at its top edge, 1 at its bottom edge. Give the CENTRE of each round table. For rectangular things (stage, DJ, buffet, toilets/washroom, paved path/aisle) give x, y of their CENTRE and w, h (their width and height) as fractions of the lawn. Gates: list EVERY opening, meaning labelled gates ('MAIN GATE', 'side gate', 'entry'), gaps drawn in the boundary line, and sides written as open (like 'open field' or 'khet'), each as the point on the boundary where it is. Put an open side at the middle of that side. The main gate is often marked with an arrow: give its exact place along the edge, not the nearest corner. Use the label as written. Heaters (sun marks, 'H', 'heater') and angithi/bonfire are points.
List EVERY table you can see (count carefully, row by row) with its written number as label. Read the lawn size from dimension labels like '56 m' if present."""


def parse_venue(image: bytes, image_format: str, model_id: str | None = None) -> dict[str, Any]:
    global MODEL_ID
    old = MODEL_ID
    if model_id:
        MODEL_ID = model_id
    try:
        return _call_tool(VENUE_SYSTEM, [{"text": "Here is the layout. Return every table and feature."},
                                         {"image": {"format": image_format, "source": {"bytes": image}}}],
                          "emit_venue", VENUE_SCHEMA, max_tokens=6000)
    finally:
        MODEL_ID = old
