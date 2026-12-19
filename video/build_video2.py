"""Cuts the v2 demo (script.json v2) together and lays the narration on top.

Scenes s1..s7 come from one desktop recording (marks.json says where each
starts and ends), s8 is two phones side by side (guest asks for an escort,
volunteer accepts), s9 is the AWS part (architecture, console shots) and
the end card. Long silent waits inside a scene (a solve still running after
the narration ended) are played at 2x, only if the cut would otherwise run
past the 3-minute limit.

usage: python build_video2.py --main main.webm --marks marks.json --guest guest.webm --volunteer vol.webm
         --console console.webm --console-page a,b --console-ddb a,b --audio narration_dir --out out.mp4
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
MAIN = ["s1", "s2", "s3", "s4", "s5", "s5b", "s6", "s7"]
LIMIT = 178.0
F = 30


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
    for a in ("--main", "--marks", "--guest", "--volunteer", "--console", "--audio", "--out", "--say"):
        ap.add_argument(a, required=True)
    ap.add_argument("--ffmpeg", default="ffmpeg")
    ap.add_argument("--console-page", default="9.5,12.5")
    ap.add_argument("--console-ddb", default="30,34")
    a = ap.parse_args()

    log = json.load(open(a.marks, encoding="utf-8"))
    marks, phones = log["marks"], log["phones"]
    clips = {sid: find_audio(Path(a.audio), sid) for sid in MAIN + ["s8a", "s8b", "s9"]}
    clips["say"] = Path(a.say)
    dur = {sid: duration(a.ffmpeg, p) for sid, p in clips.items()}

    # main scenes: [start, end] in the recording, with an optional 2x tail
    scenes = []
    for sid in MAIN:
        st, en = marks[sid] - (0.2 if sid == "s1" else 0.0), marks[sid + "_end"]
        scenes.append({"id": sid, "start": st, "end": en, "talk": dur[sid]})
    # phone scene clock starts when both phone pages have loaded (phones['pageToT0'] into the recordings)
    skip = phones["pageToT0"]
    say_at = phones["say"] + 0.3
    s8b_at = say_at + dur["say"] + 0.4
    phone_len = min(max(phones["seconds"], s8b_at + dur["s8b"] + 1.0), 24.0)
    cp0, cp1 = map(float, a.console_page.split(","))
    cd0, cd1 = map(float, a.console_ddb.split(","))
    arch_len, graph_len = 5.0, 4.0
    aws_fixed = arch_len + graph_len + (cp1 - cp0) + (cd1 - cd0)
    end_len = max(4.5, dur["s9"] + 1.5 - aws_fixed)

    def total() -> float:
        return sum(s.get("out", s["end"] - s["start"]) for s in scenes) + phone_len + aws_fixed + end_len

    for s in scenes:
        s["out"] = s["end"] - s["start"]
    over = total() - LIMIT
    if over > 0:  # speed up the silent tails, longest first
        for s in sorted(scenes, key=lambda s: -(s["out"] - s["talk"])):
            tail = s["out"] - (s["talk"] + 1.0)
            if tail <= 1.0 or over <= 0:
                continue
            # play the silent tail at up to 3x: a tail of length L at speed k saves L*(1-1/k)
            k = min(3.0, max(1.5, tail / max(0.1, tail - over)))
            L = min(tail, over * k / (k - 1))
            s["fast_from"], s["speed"] = s["end"] - L, k
            s["out"] -= L * (1 - 1 / k)
            over -= L * (1 - 1 / k)
    print("scene lengths:", {s["id"]: round(s["out"], 1) for s in scenes}, "total", round(total(), 1))

    inputs = ["-i", a.main, "-i", a.guest, "-i", a.volunteer, "-i", a.console,
              "-loop", "1", "-framerate", str(F), "-t", f"{phone_len:.3f}", "-i", str(ASSETS / "phones_overlay.png"),
              "-i", str(DOCS / "architecture.png"), "-i", str(ASSETS / "console_graph.png"),
              "-loop", "1", "-framerate", str(F), "-t", f"{end_len:.3f}", "-i", str(ASSETS / "endcard.png")]
    order = MAIN + ["s8a", "say", "s8b", "s9"]
    for sid in order:
        inputs += ["-i", str(clips[sid])]
    AUD0 = 8

    zf = lambda secs, amount: (f"scale=3840:-2,zoompan=z='1+{amount}*on/{int(secs * F)}':"
                               f"x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={int(secs * F)}:s=1920x1080:fps={F}")
    fl = [f"[0:v]split={sum(2 if 'fast_from' in s else 1 for s in scenes)}" +
          "".join(f"[m{i}]" for i in range(sum(2 if 'fast_from' in s else 1 for s in scenes)))]
    parts, k = [], 0
    for s in scenes:
        if "fast_from" in s:
            fl.append(f"[m{k}]trim=start={s['start']:.3f}:end={s['fast_from']:.3f},setpts=PTS-STARTPTS,fps={F}[p{k}]")
            parts.append(f"[p{k}]"); k += 1
            fl.append(f"[m{k}]trim=start={s['fast_from']:.3f}:end={s['end']:.3f},setpts=(PTS-STARTPTS)/{s['speed']:.3f},fps={F}[p{k}]")
            parts.append(f"[p{k}]"); k += 1
        else:
            fl.append(f"[m{k}]trim=start={s['start']:.3f}:end={s['end']:.3f},setpts=PTS-STARTPTS,fps={F}[p{k}]")
            parts.append(f"[p{k}]"); k += 1
    fl.append("".join(parts) + f"concat=n={len(parts)}:v=1:a=0,scale=1920:1080,setsar=1,format=yuv420p[v0raw]")
    # scene captions: feature + AWS service, fading in a beat after each scene starts
    main_len = sum(s["out"] for s in scenes)
    cap_in, prev, t_cap = [], "v0raw", 0.0
    for s in scenes:
        cap = ASSETS / f"cap_{s['id']}.png"
        if cap.exists():
            st, en = t_cap + 1.2, t_cap + min(4.2 if s["id"] == "s5b" else 7.0, s["out"] - 0.6)
            cap_in.append((cap, st, en))
        t_cap += s["out"]
    cap_base = 8 + len(order)
    for k, (cap, st, en) in enumerate(cap_in):
        inputs += ["-loop", "1", "-framerate", str(F), "-t", f"{main_len:.3f}", "-i", str(cap)]
        fl.append(f"[{cap_base + k}:v]format=rgba,fade=t=in:st={st:.2f}:d=0.4:alpha=1,fade=t=out:st={en:.2f}:d=0.5:alpha=1[cap{k}]")
        nxt = "v0" if k == len(cap_in) - 1 else f"vc{k}"
        fl.append(f"[{prev}][cap{k}]overlay=x=(W-w)/2:y=H-h-28:enable='between(t,{st:.2f},{en + 0.5:.2f})'[{nxt}]")
        prev = nxt
    if not cap_in:
        fl.append("[v0raw]null[v0]")
    # two phones: guest left, volunteer right (each 780x1688 -> 440x952)
    fl += [f"[1:v]trim=start={skip:.3f}:duration={phone_len:.3f},setpts=PTS-STARTPTS,fps={F},scale=440:952[g]",
           f"[2:v]trim=start={skip:.3f}:duration={phone_len:.3f},setpts=PTS-STARTPTS,fps={F},scale=440:952[u]",
           f"color=c=0x0b1020:s=1920x1080:d={phone_len:.3f}:r={F}[pbg]",
           "[pbg][g]overlay=880:64[pg]", "[pg][u]overlay=1400:64[pu]",
           "[pu][4:v]overlay=0:0:shortest=1,setsar=1,format=yuv420p[v1]",
           f"[5:v]{zf(arch_len, 0.06)},setsar=1,format=yuv420p[v2]",
           "[3:v]split=2[c1][c2]",
           f"[c1]trim=start={cp0}:end={cp1},setpts=PTS-STARTPTS,fps={F},setsar=1,format=yuv420p[v3]",
           f"[6:v]{zf(graph_len, 0.10)},setsar=1,format=yuv420p[v4]",
           f"[c2]trim=start={cd0}:end={cd1},setpts=PTS-STARTPTS,fps={F},setsar=1,format=yuv420p[v5]",
           f"[7:v]fps={F},setsar=1,format=yuv420p,fade=t=out:st={end_len - 1.0:.3f}:d=1.0[v6]",
           "[v0][v1][v2][v4][v3][v5][v6]concat=n=7:v=1:a=0,fade=t=in:st=0:d=0.6[v]"]
    # narration: each clip a beat after its scene starts
    t, starts = 0.0, {}
    for s in scenes:
        starts[s["id"]] = t + (0.5 if s["id"] == "s1" else 0.25)
        t += s["out"]
    starts["s8a"] = t + 0.4
    starts["say"] = t + say_at
    starts["s8b"] = t + s8b_at
    starts["s9"] = t + phone_len + 0.3
    T = total()
    mix = []
    for i, sid in enumerate(order):
        ms = int(starts[sid] * 1000)
        fl.append(f"[{AUD0 + i}:a]aresample=48000,aformat=channel_layouts=stereo,adelay={ms}|{ms}[a{i}]")
        mix.append(f"[a{i}]")
    fl.append("".join(mix) + f"amix=inputs={len(order)}:normalize=0:dropout_transition=0,"
              f"atrim=0:{T:.3f},afade=t=out:st={T - 1.2:.3f}:d=1.2[a]")
    cmd = [a.ffmpeg, "-y", "-loglevel", "error", *inputs, "-filter_complex", ";".join(fl), "-map", "[v]", "-map", "[a]",
           "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-r", str(F),
           "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", a.out]
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(cmd, check=True)
    print(f"wrote {a.out}: {T:.1f}s; narration starts:", {k: round(v, 1) for k, v in starts.items()})
    late = {s["id"]: round(s["talk"] - s["out"], 1) for s in scenes if s["talk"] > s["out"]}
    print("narration longer than its scene:", late or "none")


if __name__ == "__main__":
    main()
