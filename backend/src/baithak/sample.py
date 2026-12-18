"""The demo wedding: Ananya weds Kabir, a 400-guest December night on a Jaipur lawn.

Everything here is fictional and deterministic (seeded), so a demo always
starts from the same, reproducible state.
"""
from __future__ import annotations

import random
from typing import Any

SEED = 2212


def sample_venue() -> dict[str, Any]:
    cols = [6, 13, 20, 27, 39, 46, 53]
    rows = [10, 16, 22, 28, 34, 40]
    tables = []
    n = 0
    for y in rows:
        for x in cols:
            n += 1
            aisle = x in (27, 39)
            vip = y == 10 and aisle
            tables.append({
                "id": f"T{n:02d}",
                "label": str(n),
                "x": x,
                "y": y,
                "seats": 12 if vip else 10,
                "accessible": aisle,
                "wheelchairSlots": 2 if aisle else 0,
                "vip": vip,
            })
    features = [
        {"id": "STAGE", "type": "stage", "label": "Stage", "x": 25, "y": 1, "w": 16, "h": 5},
        {"id": "DJ", "type": "dj", "label": "DJ console", "x": 2, "y": 2, "w": 7, "h": 4, "noiseRadius": 13},
        {"id": "BUFFET", "type": "buffet", "label": "Buffet & chaat counters", "x": 60, "y": 8, "w": 5, "h": 28},
        {"id": "WC", "type": "washroom", "label": "Washrooms", "x": 1, "y": 41, "w": 7, "h": 4},
        {"id": "AISLE", "type": "aisle", "label": "Paved aisle (wheelchair friendly)", "x": 30, "y": 7, "w": 6, "h": 36},
        {"id": "RAMP", "type": "ramp", "label": "Entrance ramp", "x": 30, "y": 43, "w": 6, "h": 3},
        {"id": "G1", "type": "gate", "label": "Main gate", "x": 33, "y": 46, "radius": 13, "strength": 0.33},
        {"id": "G2", "type": "gate", "label": "Side gate (open field)", "x": 0, "y": 26, "radius": 18, "strength": 0.45},
        {"id": "G3", "type": "gate", "label": "Service gate (kitchen)", "x": 66, "y": 42, "radius": 12, "strength": 0.34},
        {"id": "H1", "type": "heater", "label": "Patio heater 1", "x": 9.5, "y": 13, "radius": 11, "strength": 0.75},
        {"id": "H2", "type": "heater", "label": "Patio heater 2", "x": 23.5, "y": 13, "radius": 11, "strength": 0.75},
        {"id": "H3", "type": "heater", "label": "Patio heater 3", "x": 42.5, "y": 13, "radius": 11, "strength": 0.75},
        {"id": "H4", "type": "heater", "label": "Patio heater 4", "x": 56.5, "y": 19, "radius": 11, "strength": 0.75},
        {"id": "H5", "type": "heater", "label": "Patio heater 5", "x": 16.5, "y": 25, "radius": 11, "strength": 0.72},
        {"id": "H6", "type": "heater", "label": "Patio heater 6", "x": 42.5, "y": 25, "radius": 11, "strength": 0.75},
        {"id": "H7", "type": "heater", "label": "Patio heater 7", "x": 33, "y": 31, "radius": 11, "strength": 0.72},
        {"id": "H8", "type": "heater", "label": "Stage-side heater", "x": 33, "y": 8, "radius": 10, "strength": 0.6},
        {"id": "H9", "type": "heater", "label": "Washroom-path heater", "x": 9.5, "y": 37, "radius": 10, "strength": 0.7},
        {"id": "A1", "type": "angithi", "label": "Angithi (coal bonfire) 1", "x": 23.5, "y": 31, "radius": 11,
         "strength": 0.85, "smokeRadius": 8},
        {"id": "A2", "type": "angithi", "label": "Angithi (coal bonfire) 2", "x": 49.5, "y": 37, "radius": 10,
         "strength": 0.8, "smokeRadius": 7},
    ]
    return {
        "name": "Phulkari Lawns, Amritsar",
        "ambientC": 8,
        "nightOf": "2026-12-23",
        "location": {"lat": 31.63, "lon": 74.87, "place": "Amritsar, Punjab"},
        "wind": {"fromDeg": 315, "kmh": 8, "label": "light north-westerly"},
        "width": 66,
        "height": 46,
        "tables": tables,
        "features": features,
    }


# --- people -----------------------------------------------------------------

BRIDE_SURNAMES = ["Sharma", "Mathur", "Joshi", "Agarwal", "Saxena", "Bhargava", "Purohit", "Goyal", "Khandelwal"]
GROOM_SURNAMES = ["Verma", "Srivastava", "Tandon", "Kapoor", "Malhotra", "Khanna", "Mehta", "Bajpai", "Chopra"]
FRIEND_SURNAMES = ["Iyer", "Reddy", "Banerjee", "Das", "Nair", "Fernandes", "Siddiqui", "Gill", "Rathore",
                   "Kulkarni", "Menon", "Bose", "Khan", "D'Souza", "Pillai", "Chatterjee", "Ahuja", "Sethi"]

ELDER_M = ["Ramesh", "Suresh", "Om Prakash", "Shyam Sundar", "Krishan Lal", "Hari Narayan", "Jagdish",
           "Madan Mohan", "Bhagwan Das", "Satish", "Kailash", "Brij Mohan"]
ELDER_F = ["Kamla", "Shanti", "Savitri", "Pushpa", "Vimla", "Sushila", "Usha", "Lakshmi", "Saroj",
           "Krishna", "Shakuntala", "Prem Lata"]
ADULT_M = ["Rajesh", "Vinod", "Sanjay", "Amit", "Rahul", "Vikas", "Anil", "Manoj", "Deepak", "Nitin",
           "Gaurav", "Rohit", "Varun", "Saurabh", "Ankit", "Pankaj", "Ashish", "Mohit", "Karan", "Siddharth"]
ADULT_F = ["Sunita", "Anita", "Neha", "Pooja", "Priya", "Kavita", "Meena", "Shalini", "Swati", "Ritu",
           "Nidhi", "Shweta", "Megha", "Payal", "Divya", "Aarti", "Sonal", "Komal", "Jyoti", "Ruchi"]
TEEN = ["Aarav", "Vihaan", "Ishaan", "Aditya", "Reyansh", "Ananya", "Diya", "Myra", "Ira", "Saanvi",
        "Kiara", "Advait", "Navya", "Tara", "Yash", "Aanya"]
CHILD = ["Kiaan", "Ayaan", "Vivaan", "Shaurya", "Pari", "Anvi", "Avni", "Mishka", "Riaan", "Zoya",
         "Prisha", "Atharv", "Kavya", "Dhruv"]
INFANT = ["Baby Aadhya", "Baby Rudra", "Baby Inaaya", "Baby Vedant", "Baby Siya", "Baby Ahaan"]


class _Builder:
    def __init__(self) -> None:
        self.rng = random.Random(SEED)
        self.guests: list[dict[str, Any]] = []
        self.households: list[dict[str, Any]] = []

    def household(self, label: str, side: str, members: list[tuple]) -> list[str]:
        hid = f"H{len(self.households) + 1:03d}"
        self.households.append({"id": hid, "label": label, "side": side})
        ids = []
        for m in members:
            name, age, relation = m[0], m[1], m[2]
            needs = list(m[3]) if len(m) > 3 else []
            gid = f"G{len(self.guests) + 1:03d}"
            self.guests.append({
                "id": gid, "name": name, "household": hid, "side": side,
                "age": age, "needs": needs, "relation": relation, "rsvp": "yes",
            })
            ids.append(gid)
        return ids

    def elder_needs(self) -> list[str]:
        r = self.rng
        needs = []
        x = r.random()
        if x < 0.10:
            needs.append("wheelchair")
        elif x < 0.25:
            needs.append("walker")
        if r.random() < 0.22:
            needs.append("hearing")
        if r.random() < 0.10:
            needs.append("smoke_sensitive")
        return needs

    def generic(self, side: str, surnames: list[str], kind: str) -> None:
        r = self.rng
        sur = r.choice(surnames)
        rel = {"bride": "bride's", "groom": "groom's", "both": "couple's"}[side]
        if kind == "joint":
            em, ef = r.choice(ELDER_M), r.choice(ELDER_F)
            am, af = r.choice(ADULT_M), r.choice(ADULT_F)
            members = [
                (f"{em} {sur}", "elder", f"{rel} relative (elder)", self.elder_needs()),
                (f"{ef} {sur}", "elder", f"{rel} relative (elder)", self.elder_needs()),
                (f"{am} {sur}", "adult", f"{rel} relative"),
                (f"{af} {sur}", "adult", f"{rel} relative"),
            ]
            for _ in range(r.choice([0, 1, 2])):
                members.append((f"{r.choice(CHILD)} {sur}", "child", f"{rel} relative (kid)"))
            if r.random() < 0.18:
                members.append((f"{r.choice(INFANT)} {sur}", "infant", f"{rel} relative (infant)"))
            label = f"{sur} joint family"
        elif kind == "nuclear":
            am, af = r.choice(ADULT_M), r.choice(ADULT_F)
            members = [(f"{am} {sur}", "adult", f"{rel} relative"), (f"{af} {sur}", "adult", f"{rel} relative")]
            if r.random() < 0.04:
                members[1] = (members[1][0], "adult", members[1][2], ["smoke_sensitive"])
            for _ in range(r.choice([0, 1, 1, 2])):
                if r.random() < 0.5:
                    members.append((f"{r.choice(TEEN)} {sur}", "teen", f"{rel} relative (teen)"))
                else:
                    members.append((f"{r.choice(CHILD)} {sur}", "child", f"{rel} relative (kid)"))
            if r.random() < 0.12:
                members.append((f"{r.choice(INFANT)} {sur}", "infant", f"{rel} relative (infant)"))
            label = f"{am} {sur}'s family"
        elif kind == "elders":
            em, ef = r.choice(ELDER_M), r.choice(ELDER_F)
            members = [
                (f"{em} {sur}", "elder", f"{rel} relative (elder)", self.elder_needs()),
                (f"{ef} {sur}", "elder", f"{rel} relative (elder)", self.elder_needs()),
            ]
            label = f"{em} & {ef} {sur}"
        elif kind == "couple":
            am, af = r.choice(ADULT_M), r.choice(ADULT_F)
            role = r.choice(["family friend", "neighbour", "colleague of the father", "family friend"])
            members = [(f"{am} {sur}", "adult", f"{rel} {role}"), (f"{af} {sur}", "adult", f"{rel} {role}")]
            label = f"{am} & {af} {sur}"
        else:  # single
            n = r.choice(ADULT_M + ADULT_F)
            members = [(f"{n} {sur}", "adult", f"{rel} friend")]
            label = f"{n} {sur}"
        self.household(label, side, members)


def sample_event() -> dict[str, Any]:
    b = _Builder()
    H = b.household
    # --- the people the demo story is about ---------------------------------
    bride_parents = H("Bride's parents", "bride", [
        ("Mahesh Sharma", "adult", "Bride's father"),
        ("Sunita Sharma", "adult", "Bride's mother"),
        ("Arjun Sharma", "adult", "Bride's brother"),
    ])
    dadi = H("Dadi & Dadaji (bride's grandparents)", "bride", [
        ("Kamla Devi Sharma", "elder", "Bride's Dadi", ["wheelchair"]),
        ("Girdhari Lal Sharma", "elder", "Bride's Dadaji", ["hearing", "walker"]),
    ])
    pappu = H("Pappu Chacha's family", "bride", [
        ("Rajesh 'Pappu' Sharma", "adult", "Bride's Chacha"),
        ("Meena Sharma", "adult", "Bride's Chachi"),
        ("Bunty Sharma", "teen", "Bride's cousin"),
        ("Pinky Sharma", "child", "Bride's cousin"),
    ])
    tinku = H("Tinku Mama's family", "bride", [
        ("Vinod 'Tinku' Mathur", "adult", "Bride's Mama"),
        ("Seema Mathur", "adult", "Bride's Mami"),
        ("Kunal Mathur", "adult", "Bride's cousin"),
        ("Riya Mathur", "teen", "Bride's cousin"),
    ])
    rekha = H("Rekha Bua's family", "bride", [
        ("Rekha Joshi", "adult", "Bride's Bua"),
        ("Dinesh Joshi", "adult", "Bride's Phupha"),
    ])
    neelam = H("Neelam Mausi's family", "bride", [
        ("Neelam Saxena", "adult", "Bride's Mausi"),
        ("Alok Saxena", "adult", "Bride's Mausa"),
        ("Tara Saxena", "teen", "Bride's cousin"),
    ])
    groom_parents = H("Groom's parents", "groom", [
        ("Prakash Verma", "adult", "Groom's father"),
        ("Anita Verma", "adult", "Groom's mother"),
        ("Ishaan Verma", "adult", "Groom's brother"),
    ])
    nani = H("Groom's Nani & Mama's family", "groom", [
        ("Savitri Srivastava", "elder", "Groom's Nani", ["smoke_sensitive"]),
        ("Alok Srivastava", "adult", "Groom's Mama"),
        ("Ritu Srivastava", "adult", "Groom's Mami"),
        ("Baby Kiaan Srivastava", "infant", "Groom's cousin (4 months)"),
    ])
    mehta = H("Mehta ji & Mrs. Mehta", "groom", [
        ("Suresh Mehta", "adult", "Groom's father's friend"),
        ("Usha Mehta", "adult", "Groom's father's friend"),
    ])
    khanna = H("Khanna ji & Mrs. Khanna", "groom", [
        ("Anil Khanna", "adult", "Groom's father's friend"),
        ("Pooja Khanna", "adult", "Groom's father's friend"),
    ])
    tandon = H("Tandon uncle's family", "groom", [
        ("Sanjay Tandon", "adult", "Groom's uncle"),
        ("Kavita Tandon", "adult", "Groom's aunt"),
    ])
    joshi_uncle = H("Joshi uncle's family", "bride", [
        ("Deepak Joshi", "adult", "Bride's uncle"),
        ("Shalini Joshi", "adult", "Bride's aunt"),
    ])
    gang = []
    for n in ["Rohan Kapoor", "Aditya Reddy", "Faizan Siddiqui", "Harpreet Gill", "Sameer Iyer",
              "Neil Fernandes", "Arnab Banerjee", "Vikram Rathore"]:
        gang += H(n, "groom", [(n, "adult", "Groom's hostel friend (IIT Kanpur '22)")])
    office = []
    for n in ["Ishita Nair", "Megha Kulkarni", "Payal Ahuja", "Sneha Menon", "Divya Pillai", "Karan Sethi",
              "Zoya Khan"]:
        office += H(n, "bride", [(n, "adult", "Bride's office team")])
    kitty = []
    for a, c in [("Nidhi", "Goyal"), ("Shweta", "Agarwal"), ("Aarti", "Khandelwal"), ("Komal", "Bhargava")]:
        kitty += H(f"{a} {c} & family", "bride", [
            (f"{a} {c}", "adult", "Mrs. Sharma's kitty party"),
            (f"{b.rng.choice(ADULT_M)} {c}", "adult", "Kitty party +1"),
        ])
    for a, c in [("Jyoti", "Purohit"), ("Ruchi", "Saxena")]:
        kitty += H(f"{a} {c}", "bride", [(f"{a} {c}", "adult", "Mrs. Sharma's kitty party")])
    cousins = []
    for n, side in [("Yash Sharma", "bride"), ("Navya Mathur", "bride"), ("Advait Joshi", "bride"),
                    ("Saanvi Agarwal", "bride"), ("Reyansh Verma", "groom"), ("Myra Kapoor", "groom"),
                    ("Aanya Tandon", "groom"), ("Vivaan Malhotra", "groom")]:
        cousins += H(n, side, [(n, "teen", "Cousins' gang")])

    # --- everyone else ----------------------------------------------------------
    r = b.rng
    kinds = ["joint"] * 3 + ["nuclear"] * 7 + ["elders"] * 2 + ["couple"] * 5 + ["single"] * 2
    while len(b.guests) < 400:
        side = r.choice(["bride", "bride", "groom", "groom", "both"])
        sur = {"bride": BRIDE_SURNAMES, "groom": GROOM_SURNAMES, "both": FRIEND_SURNAMES}[side]
        b.generic(side, sur, r.choice(kinds))
        if len(b.guests) > 400:  # trim the last household to land on exactly 400
            extra = len(b.guests) - 400
            hid = b.guests[-1]["household"]
            b.guests = b.guests[:-extra]
            if not any(g["household"] == hid for g in b.guests):
                b.households = [h for h in b.households if h["id"] != hid]

    add_diets(b.guests, b.households)
    rules = [
        {"id": "R1", "type": "apart", "a": pappu[:1], "b": tinku[:1], "minMeters": 18, "hard": True,
         "text": "Keep Pappu Chacha and Tinku Mama far apart",
         "reason": "Property dispute over the Ajmer haveli, since 2011"},
        {"id": "R2", "type": "apart", "a": rekha[:1], "b": neelam[:1], "minMeters": 12, "hard": True,
         "text": "Rekha Bua and Neelam Mausi should not see each other",
         "reason": "The great Diwali rangoli contest of 2018"},
        {"id": "R3", "type": "apart", "a": mehta[:1], "b": khanna[:1], "minMeters": 12, "hard": True,
         "text": "Mehta ji and Khanna ji at different ends",
         "reason": "Housing-society election, 2019. Still not talking."},
        {"id": "R4", "type": "apart", "a": gang[:1], "b": office[:1], "minMeters": 10, "hard": True,
         "text": "Rohan and Ishita at different tables, not even neighbours",
         "reason": "Broke up last year. Both RSVP'd yes."},
        {"id": "R5", "type": "apart", "a": tandon[:1], "b": joshi_uncle[:1], "minMeters": 8, "hard": False,
         "text": "Preferably keep Tandon uncle away from Joshi uncle",
         "reason": "Argued about IPL at the roka"},
        {"id": "R6", "type": "together", "who": gang, "hard": False,
         "text": "Groom's hostel gang sits together"},
        {"id": "R7", "type": "together", "who": office, "hard": False,
         "text": "Bride's office team together"},
        {"id": "R8", "type": "together", "who": kitty, "hard": False,
         "text": "Mrs. Sharma's kitty party aunties together"},
        {"id": "R9", "type": "together", "who": cousins, "hard": False,
         "text": "Cousins' gang together"},
        {"id": "R10", "type": "near", "who": cousins, "feature": "dj", "hard": False,
         "text": "Cousins want to be near the DJ"},
        {"id": "R11", "type": "near", "who": nani[:1], "feature": "washroom", "hard": False,
         "text": "Groom's Nani close to the washrooms"},
        {"id": "R12", "type": "near", "who": dadi, "feature": "stage", "hard": False,
         "text": "Dadi & Dadaji near the stage to see the couple"},
        {"id": "R13", "type": "pin", "who": bride_parents, "table": "T04", "hard": True,
         "text": "Bride's parents at the front VIP table"},
        {"id": "R14", "type": "pin", "who": groom_parents, "table": "T05", "hard": True,
         "text": "Groom's parents at the other front VIP table"},
    ]
    return {
        "name": "Ananya weds Kabir",
        "subtitle": "Reception · 23 Dec 2026 · 7 pm onwards",
        "venue": sample_venue(),
        "households": b.households,
        "guests": b.guests,
        "rules": rules,
        "policies": default_policies(),
        "weather": {"date": "2026-12-23", "startHour": 19, "endHour": 23, "planHour": 21},
    }


def default_policies() -> dict[str, Any]:
    """Built-in, always-on care rules (each can be toggled in the UI)."""
    return {
        "wheelchairAccess": True,     # wheelchair users only at aisle tables with a wheelchair slot
        "smokeFree": True,            # smoke-sensitive guests never in an angithi's smoke plume
        "keepWarm": True,             # elders, infants, cold-sensitive guests go where it's warm
        "quietForHearing": True,      # hearing-aid users away from the DJ
        "kidsAwayFromFire": True,     # tables with kids kept away from open angithis
        "sideHarmony": True,          # prefer tables that are all bride-side or all groom-side
    }


def rsvp_scenarios(event: dict) -> list[dict[str, Any]]:
    """Canned last-minute changes the demo can fire (the 'hard part' of the brief)."""
    return [
        {"id": "late-guptas", "title": "Gupta family (+6) just confirmed",
         "detail": "Groom's father's cousin, coming from Kanpur. Includes Bauji (88, wheelchair) and a 6-month-old.",
         "add": {"household": {"label": "Gupta family (Kanpur)", "side": "groom"}, "guests": [
             {"name": "Bauji Ram Avtar Gupta", "age": "elder", "needs": ["wheelchair", "hearing"],
              "relation": "Groom's grand-uncle"},
             {"name": "Manoj Gupta", "age": "adult", "needs": [], "relation": "Groom's father's cousin"},
             {"name": "Rekha Gupta", "age": "adult", "needs": [], "relation": "Groom's aunt"},
             {"name": "Shaurya Gupta", "age": "child", "needs": [], "relation": "Groom's cousin"},
             {"name": "Prisha Gupta", "age": "child", "needs": [], "relation": "Groom's cousin"},
             {"name": "Baby Ahaan Gupta", "age": "infant", "needs": [], "relation": "Groom's cousin (6 months)"},
         ]}},
        {"id": "mausi-ankle", "title": "Neelam Mausi sprained her ankle at the sangeet",
         "detail": "She now needs a wheelchair-friendly table.",
         "update": {"match": "Neelam Saxena", "addNeeds": ["wheelchair"]}},
        {"id": "bunty-out", "title": "Bunty has exams, can't come",
         "detail": "One seat frees up at Pappu Chacha's table.",
         "remove": {"match": "Bunty Sharma"}},
    ]


def add_diets(guests: list[dict], households: list[dict]) -> None:
    """Veg / Jain / non-veg, mostly by family (its own seed, so the guest list itself never changes)."""
    r = random.Random(SEED + 1)
    base = {}
    for h in households:
        x = r.random()
        base[h["id"]] = "jain" if x < 0.08 else "veg" if x < 0.58 else "nonveg"
    for g in guests:
        d = base.get(g["household"], "veg")
        if g["age"] == "elder" and d == "nonveg" and r.random() < 0.5:
            d = "veg"
        elif d != "jain" and r.random() < 0.08:
            d = "nonveg" if d == "veg" else "veg"
        g["diet"] = "baby" if g["age"] == "infant" else d
