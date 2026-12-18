"""Writes the s6 (heater) narration from the heater plan the recording actually showed."""
import json, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
plan = json.load(open(sys.argv[1], encoding="utf-8"))
rec, cur = plan["options"][plan["recommended"]], plan["current"]
words = {0: "no", 1: "one", 2: "two", 3: "three", 4: "four", 5: "five", 6: "six", 7: "seven", 8: "eight", 9: "nine",
         10: "ten", 11: "eleven", 12: "twelve", 13: "thirteen", 14: "fourteen"}
w = lambda n: words.get(n, str(n))
lead = "Do we even have enough heaters?"
if rec["n"] < cur["n"]:
    saving = f"{plan['saving']:,}".replace(",", " ") if plan["saving"] < 1000 else f"{w(plan['saving'] // 1000)} thousand"
    body = (f" Sized for the coldest hour, {w(rec['n'])} in the right spots keep every elder and baby cozy and nobody chilly: "
            f"{w(cur['n'] - rec['n'])} fewer than the tent house's {w(cur['n'])}, and {saving} rupees saved.")
elif rec["n"] > cur["n"]:
    body = (f" The tent house's {w(cur['n'])} leave {cur['chillyGuests']} guests in the cold. "
            f"{w(rec['n']).capitalize()} in the right spots leave nobody chilly.")
else:
    body = f" The tent house's {w(cur['n'])} is the right number, but the planned spots spread the warmth better."
segs = json.load(open(HERE / "script.json", encoding="utf-8"))
for sg in segs:
    if sg["id"] == "s6":
        sg["text"] = lead + body
json.dump(segs, open(HERE / "script.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(lead + body)
