"""Writes the s5 (Night Watch drill) narration from the drill the recording actually ran."""
import json, re, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
d = json.load(open(sys.argv[1], encoding="utf-8"))
words = dict(enumerate("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split()))
hour = {23: "eleven", 24: "midnight", 25: "one", 26: "two"}.get(d["hour"], str(d["hour"]))
people = [n for it in d["impact"] for n in it.get("guests", [])]
def spoken(n: str) -> str:
    if n.startswith("Baby"):
        return re.sub(r"^Baby\s+(\S+).*", r"baby \1", n)
    if "'s " in n:          # "Dinesh's mother" stays as it is
        return n
    return n.split()[0] + " ji"


nice = [spoken(n) for n in people]
if not nice:
    who = "Nobody vulnerable would lose a cozy table, so the plan simply holds"
elif d.get("stillCold"):
    # say what the result card on screen says: how many moved, and who is still cold
    sc = d["stillCold"]
    flagged = sc[0].split()[0] if len(sc) == 1 else f"{words.get(len(sc), str(len(sc)))} guests"
    moved = d.get("moved") or 0
    then = (f"{words.get(moved, str(moved)).capitalize()} people move, {flagged} is flagged for a shawl" if moved
            else f"No warmer seat is free, so {flagged} is flagged for a shawl")
    who = f"{words.get(len(nice), str(len(nice)))} guests who feel the cold most would lose a cozy table. {then}"
elif len(nice) <= 2:
    who = f"{' and '.join(nice)} would lose {'a' if len(nice) == 1 else 'their'} cozy table, so just {'they move' if len(nice) > 1 else 'that family moves'}"
else:
    who = f"{words.get(len(nice), str(len(nice)))} guests who feel the cold most would lose a cozy table, so just their families move"
who = who[0].upper() + who[1:]
text = ("On the night, Night Watch checks the forecast hourly with EventBridge Scheduler. "
        f"A drill: {words.get(-d['deltaC'], str(-d['deltaC']))} degrees colder at {hour}. {who}, "
        "and the host gets an SNS email.")
segs = json.load(open(HERE / "script.json", encoding="utf-8"))
for sg in segs:
    if sg["id"] == "s5":
        sg["text"] = text
json.dump(segs, open(HERE / "script.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(text)
