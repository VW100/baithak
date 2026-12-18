"""Narration with Amazon Polly (Arjun, Indian English, generative engine).

Each scene's text becomes SSML: sentences get their own <s> (natural pauses),
acronyms are spelled the way an Indian engineer would say them, and long
lists get a breath. Writes <out>/<id>.mp3 and <out>/durations.json.

usage: python tts.py [--out tmp2] [--only s6,s9] [--voice Arjun] [--aws <path to aws cli>]
"""
from __future__ import annotations

import argparse
import html
import json
import re
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
SAY = {  # spoken forms
    "CP-SAT": "C P SAT", "SNS": "S N S", "DynamoDB": "Dynamo D B", "API Gateway": "A P I Gateway",
    "AWS": "A W S", "QR": "Q R",
}


def ssml(text: str) -> str:
    sentences = re.split(r"(?<=[.?!])\s+", text.strip())
    out = []
    for s in sentences:
        s = html.escape(s, quote=False)
        for word, spoken in SAY.items():
            s = re.sub(rf"\b{re.escape(word)}\b", f'<sub alias="{spoken}">{word}</sub>', s)
        s = s.replace(": ", ':<break time="200ms"/> ')
        out.append(f"<s>{s}</s>")
    return "<speak><p>" + "".join(out) + "</p></speak>"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(HERE / "tmp2"))
    ap.add_argument("--only", default="")
    ap.add_argument("--voice", default="Arjun")
    ap.add_argument("--aws", default="aws")
    ap.add_argument("--profile", default="winterhacks")
    ap.add_argument("--region", default="ap-southeast-2")
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    ffmpeg = subprocess.run([str(HERE / ".venv/Scripts/python.exe"), "-c",
                             "import imageio_ffmpeg;print(imageio_ffmpeg.get_ffmpeg_exe())"],
                            capture_output=True, text=True).stdout.strip()
    only = {x for x in a.only.split(",") if x}
    dur_path = out / "durations.json"
    durations = json.loads(dur_path.read_text()) if dur_path.exists() else {}
    for scene in json.loads((HERE / "script.json").read_text(encoding="utf-8")):
        sid = scene["id"]
        if only and sid not in only:
            continue
        (out / f"{sid}.ssml").write_text(ssml(scene["text"]), encoding="utf-8")
        subprocess.run([a.aws, "polly", "synthesize-speech", "--engine", "generative", "--voice-id", a.voice,
                        "--language-code", "en-IN", "--text-type", "ssml", "--output-format", "mp3",
                        "--sample-rate", "24000", "--text", f"file://{out / f'{sid}.ssml'}", str(out / f"{sid}.mp3"),
                        "--profile", a.profile, "--region", a.region], check=True, capture_output=True)
        probe = subprocess.run([ffmpeg, "-i", str(out / f"{sid}.mp3")], capture_output=True, text=True).stderr
        m, s = re.search(r"Duration: \d+:(\d+):([\d.]+)", probe).groups()
        durations[sid] = round(int(m) * 60 + float(s), 2)
    dur_path.write_text(json.dumps(durations))
    print(durations, "total", round(sum(durations.values()), 1))


if __name__ == "__main__":
    main()
