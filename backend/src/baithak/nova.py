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


def _call_tool(system: str, user: str, tool_name: str, schema: dict, max_tokens: int = 1500) -> dict:
    tool = {"toolSpec": {"name": tool_name, "description": f"Return the {tool_name} result.",
                         "inputSchema": {"json": schema}}}
    kwargs = dict(
        modelId=MODEL_ID,
        system=[{"text": system}],
        messages=[{"role": "user", "content": [{"text": user}]}],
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


def parse_rule(event: dict, text: str) -> dict[str, Any]:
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
    if rtype == "apart":
        rule["a"] = [g for g in out.get("a", []) if g in gids]
        rule["b"] = [g for g in out.get("b", []) if g in gids]
        rule["minMeters"] = float(out.get("minMeters") or 12)
        if not rule["a"] or not rule["b"] or set(map(hh_of.get, rule["a"])) & set(map(hh_of.get, rule["b"])):
            return {"rule": None, "interpretation": "I couldn't tell the two sides apart. Try naming both people.",
                    "unresolved": out.get("unresolved", [])}
    else:
        rule["who"] = [g for g in out.get("who", []) if g in gids]
        if not rule["who"]:
            return {"rule": None, "interpretation": "I couldn't find those guests in the list.",
                    "unresolved": out.get("unresolved", [])}
        if rtype in ("near", "far"):
            rule["feature"] = out.get("feature") or "stage"
        if rtype == "pin":
            t = (out.get("table") or "").upper()
            if re.fullmatch(r"\d+", t):
                t = f"T{int(t):02d}"
            if t not in {x["id"] for x in event["venue"]["tables"]}:
                return {"rule": None, "interpretation": "Which table number?", "unresolved": []}
            rule["table"] = t
    return {"rule": rule, "interpretation": out.get("interpretation", ""), "unresolved": out.get("unresolved", [])}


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
                           "relation": m.get("relation", ""), "rsvp": "yes"})
    return {"households": households, "guests": guests, "notes": out.get("notes", "")}


# --- plan -> host summary -----------------------------------------------------------

SUMMARY_SYSTEM = """You are Baithak, a calm, warm wedding-seating assistant. Write a host summary of a seating plan in 3 short sentences (max 75 words), Indian-English, lightly affectionate. Plain prose only: no title, no markdown, no emojis, no bullet points.
Lead with the outcome, then the one or two most human details (who is warm, which feud is kept apart and how far), then any compromise honestly. If a late change was handled, say what moved. Use only facts given.
Comfort words: feels-like below 14C is chilly, 14-17C is fine, 17C and above is cozy. Never call a chilly table cozy.
Be exact with numbers: never say "all" or "every" unless the count equals the total; otherwise give the count (for example "57 of 76 elders and infants are at cozy tables, the rest at fine ones"). Do not invent table numbers."""


def host_summary(facts: dict[str, Any]) -> str:
    r = client().converse(
        modelId=MODEL_ID,
        system=[{"text": SUMMARY_SYSTEM}],
        messages=[{"role": "user", "content": [{"text": json.dumps(facts, ensure_ascii=False)}]}],
        inferenceConfig={"maxTokens": 300, "temperature": 0.4},
    )
    text = "".join(b.get("text", "") for b in r["output"]["message"]["content"]).strip()
    return plain_text(text)


def plain_text(text: str) -> str:
    """Nova sometimes answers in markdown; the UI shows plain prose."""
    lines = [ln for ln in text.splitlines() if not re.match(r"^\s*#{1,6}\s", ln)]
    text = " ".join(ln.strip() for ln in lines if ln.strip())
    text = re.sub(r"\*\*(.+?)\*\*|__(.+?)__", lambda m: m.group(1) or m.group(2), text)
    return re.sub(r"^\s*[-*]\s+", "", text).strip()
