"""Cuts the screen recordings together and lays the narration on top.

Inputs: the walkthrough recording + its scene marks, the phone clip, the AWS
console clip, still images in assets/, and one audio file per scene
(narration/<id>.mp3 or .m4a/.wav: drop your own voice recordings there to
replace the default ones).

usage: python build_video.py --main main.webm --marks marks.json --phone phone.webm
         --console console.webm --audio tmp --out out/baithak-demo.mp4 [--ffmpeg path]
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
from pathlib import Path

HERE = Path(__file__).resolve().parent
ASSETS = HERE / "assets"
DOCS = HERE.parent / "docs"
MAIN_SCENES = ["s1", "s2", "s3", "s4a", "s4b", "s5", "s6"]
GAP = 0.25  # narration starts a beat after the scene cut


def find_audio(folder: Path, sid: str) -> Path:
    for ext in (".m4a", ".wav", ".mp3", ".aac", ".ogg"):
        p = folder / f"{sid}{ext}"
        if p.exists():
            return p
    raise FileNotFoundError(f"no narration for {sid} in {folder}")


def duration(ffmpeg: str, path: Path) -> float:
    o = subprocess.run([ffmpeg, "-i", str(path)], capture_output=True, text=True).stderr
    h, m, s = re.search(r"Duration: (\d+):(\d+):([\d.]+)", o).groups()
    return int(h) * 3600 + int(m) * 60 + float(s)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--main", required=True)
    ap.add_argument("--marks", required=True)
    ap.add_argument("--phone", required=True)
    ap.add_argument("--console", required=True)
    ap.add_argument("--audio", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--ffmpeg", default="ffmpeg")
    ap.add_argument("--console-page", default="8.0,11.0", help="start,end of the execution page shot")
    ap.add_argument("--console-ddb", default="29.0,33.0", help="start,end of the DynamoDB shot")
    a = ap.parse_args()

    marks = json.load(open(a.marks, encoding="utf-8"))["marks"]
    audio_dir = Path(a.audio)
    clips = {sid: find_audio(audio_dir, sid) for sid in MAIN_SCENES + ["s7", "s8"]}
    dur = {sid: duration(a.ffmpeg, p) for sid, p in clips.items()}

    m_start = marks["s1"] - 0.2
    m_end = marks["end"]
    main_len = m_end - m_start
    phone_len = dur["s7"] + 1.3
    cp0, cp1 = map(float, a.console_page.split(","))
    cd0, cd1 = map(float, a.console_ddb.split(","))
    arch_len, page_len, graph_len, ddb_len = 5.0, cp1 - cp0, 4.5, cd1 - cd0
    end_len = max(5.0, dur["s8"] + 1.4 - (arch_len + page_len + graph_len + ddb_len))
    total = main_len + phone_len + arch_len + page_len + graph_len + ddb_len + end_len

    starts = {sid: marks[sid] - m_start + GAP for sid in MAIN_SCENES}
    starts["s7"] = main_len + 0.4
    starts["s8"] = main_len + phone_len + 0.3

    F = 30
    inputs = ["-i", a.main, "-i", a.phone, "-i", a.console,
              "-loop", "1", "-framerate", str(F), "-t", f"{phone_len:.3f}", "-i", str(ASSETS / "phone_overlay.png"),
              "-i", str(DOCS / "architecture.png"),
              "-i", str(ASSETS / "console_graph.png"),
              "-loop", "1", "-framerate", str(F), "-t", f"{end_len:.3f}", "-i", str(ASSETS / "endcard.png")]
    order = MAIN_SCENES + ["s7", "s8"]
    for sid in order:
        inputs += ["-i", str(clips[sid])]

    zf = lambda secs, amount: (f"scale=3840:2160,zoompan=z='1+{amount}*on/{int(secs * F)}':"
                               f"x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={int(secs * F)}:s=1920x1080:fps={F}")
    v = [
        f"[0:v]trim=start={m_start:.3f}:end={m_end:.3f},setpts=PTS-STARTPTS,fps={F},scale=1920:1080,setsar=1,format=yuv420p[v0]",
        f"[1:v]trim=start=0.8:duration={phone_len:.3f},setpts=PTS-STARTPTS,fps={F},scale=462:1000[ph]",
        f"color=c=0x0b1020:s=1920x1080:d={phone_len:.3f}:r={F}[pbg]",
        "[pbg][ph]overlay=1180:40[p1]",
        "[p1][3:v]overlay=0:0:shortest=1,setsar=1,format=yuv420p[v1]",
        f"[4:v]{zf(arch_len, 0.06)},setsar=1,format=yuv420p[v2]",
        "[2:v]split=2[c1][c2]",
        f"[c1]trim=start={cp0}:end={cp1},setpts=PTS-STARTPTS,fps={F},setsar=1,format=yuv420p[v3]",
        f"[5:v]{zf(graph_len, 0.10)},setsar=1,format=yuv420p[v4]",
        f"[c2]trim=start={cd0}:end={cd1},setpts=PTS-STARTPTS,fps={F},setsar=1,format=yuv420p[v5]",
        f"[6:v]fps={F},setsar=1,format=yuv420p,fade=t=out:st={end_len - 1.0:.3f}:d=1.0[v6]",
        "[v0][v1][v2][v3][v4][v5][v6]concat=n=7:v=1:a=0,fade=t=in:st=0:d=0.6[v]",
    ]
    amix = []
    for i, sid in enumerate(order):
        ms = int(starts[sid] * 1000)
        v.append(f"[{7 + i}:a]aresample=48000,aformat=channel_layouts=stereo,adelay={ms}|{ms}[a{i}]")
        amix.append(f"[a{i}]")
    v.append("".join(amix) + f"amix=inputs={len(order)}:normalize=0:dropout_transition=0,"
             f"atrim=0:{total:.3f},afade=t=out:st={total - 1.2:.3f}:d=1.2[a]")
    cmd = [a.ffmpeg, "-y", "-loglevel", "error", *inputs, "-filter_complex", ";".join(v), "-map", "[v]", "-map", "[a]",
           "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-r", str(F),
           "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", a.out]
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(cmd, check=True)
    print(f"wrote {a.out}: {total:.1f}s; scene starts:", {k: round(s, 1) for k, s in starts.items()})
    over = {sid: round(dur[sid] - (marks.get(f"{sid}_end", 0) - marks[sid]), 1) for sid in MAIN_SCENES}
    print("narration longer than scene (s):", {k: x for k, x in over.items() if x > 0} or "none")


if __name__ == "__main__":
    main()
