"""Cuts the v2 demo (script.json v2) together and lays the narration on top.

Scenes s1..s7 come from one desktop recording (marks.json says where each
starts and ends), s8 is two phones side by side (guest asks for an escort,
volunteer accepts), s9 is the AWS part (a seating run going green in the
Step Functions console, the CloudWatch dashboard, the architecture) and the
end card. Long silent waits inside a scene (a solve still running after the
narration ended) are played faster, up to 3x, only if the cut would otherwise
run past the 3-minute limit.

usage: python build_video2.py --main main.webm --marks marks.json --guest guest.webm --volunteer vol.webm
         --console-dir <record_console.mjs output> --audio narration_dir --say say.mp3 --out out.mp4 [--dry]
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
LIMIT = 179.0  # YouTube shows 2:59; the rule is 3 minutes at most
HOLD = 2.0  # seconds at the end of a scene that always play at normal speed
# YouTube chapters (each part is well over YouTube's 10-second minimum)
CHAPTERS = {"s1": "Winter weddings on open lawns", "s2": "The demo wedding, on a live forecast",
            "s3": "Seating 400 guests: Step Functions and CP-SAT", "s4": "WhatsApp RSVPs, read by Amazon Nova",
            "s5": "Night Watch: a colder-night drill", "s5b": "Control room: the whole night",
            "s6": "How many heaters?", "s7": "A lawn from a photo of the sketch",
            "s8": "At the gate: find my seat, ask for a hand", "s9": "Under the hood on AWS"}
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
    for a in ("--main", "--marks", "--guest", "--volunteer", "--console-dir", "--audio", "--out", "--say"):
        ap.add_argument(a, required=True)
    ap.add_argument("--ffmpeg", default="ffmpeg")
    ap.add_argument("--dry", action="store_true", help="print the cut and stop")
    ap.add_argument("--max-speed", type=float, default=3.0, help="fastest a silent wait may play")
    a = ap.parse_args()

    log = json.load(open(a.marks, encoding="utf-8"))
    marks, phones = log["marks"], log["phones"]
    clips = {sid: find_audio(Path(a.audio), sid) for sid in MAIN + ["s8a", "s8b", "s9a", "s9b", "s9c"]}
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
    # the AWS part: a seating run going green in the Step Functions console (time-lapse of
    # screenshots, s9a), the CloudWatch dashboard (s9b), the architecture diagram while s9c
    # names the services, then the end card for its last line
    cdir = Path(a.console_dir)
    cmarks = json.load(open(cdir / "marks.json", encoding="utf-8"))
    gframes, gtimes = sorted((cdir / "graph").glob("*.png")), cmarks["frames"]
    assert len(gframes) == len(gtimes), "graph frames and their times disagree"
    graph_len = max(5.0, dur["s9a"] + 0.8)
    dash_len = max(4.5, dur["s9b"] + 0.7)
    arch_len = max(5.0, dur["s9c"] - 3.0)
    aws_fixed = graph_len + dash_len + arch_len
    end_len = max(4.0, dur["s9c"] + 1.2 - arch_len)
    span = gtimes[-1] - gtimes[0] + 0.4
    glist = Path(a.out).with_suffix(".graph.txt")
    glist.parent.mkdir(parents=True, exist_ok=True)
    with open(glist, "w", encoding="utf-8") as fh:
        for i, f in enumerate(gframes):
            step = (gtimes[i + 1] - gtimes[i]) if i + 1 < len(gtimes) else 0.4
            fh.write(f"file '{f.resolve().as_posix()}'\nduration {step * graph_len / span:.4f}\n")
        fh.write(f"file '{gframes[-1].resolve().as_posix()}'\n")

    def total() -> float:
        return sum(s.get("out", s["end"] - s["start"]) for s in scenes) + phone_len + aws_fixed + end_len

    for s in scenes:
        s["out"] = s["end"] - s["start"]
    over = total() - LIMIT
    if over > 0:  # speed up the silent waits, longest first
        for s in sorted(scenes, key=lambda s: -(s["out"] - s["talk"])):
            # the wait after the narration, minus the last HOLD seconds, which play at normal
            # speed so the result the scene was waiting for (a card, a score) can be read
            tail = s["out"] - (s["talk"] + 1.0) - HOLD
            if tail <= 1.0 or over <= 0:
                continue
            # play it at up to --max-speed: a stretch of length L at speed k saves L*(1-1/k)
            k = min(a.max_speed, max(1.5, tail / max(0.1, tail - over)))
            L = min(tail, over * k / (k - 1))
            s["fast_from"], s["fast_to"], s["speed"] = s["end"] - HOLD - L, s["end"] - HOLD, k
            s["out"] -= L * (1 - 1 / k)
            over -= L * (1 - 1 / k)
    print("scene lengths:", {s["id"]: round(s["out"], 1) for s in scenes}, "total", round(total(), 1))
    print("silent tail left per scene:", {s["id"]: round(s["out"] - s["talk"] - 1.0, 1) for s in scenes},
          "| phones", round(phone_len, 1), "| aws", round(aws_fixed, 1), "+ end", round(end_len, 1))
    if a.dry:
        return

    inputs = ["-i", a.main, "-i", a.guest, "-i", a.volunteer, "-f", "concat", "-safe", "0", "-i", str(glist),
              "-loop", "1", "-framerate", str(F), "-t", f"{phone_len:.3f}", "-i", str(ASSETS / "phones_overlay.png"),
              "-i", str(DOCS / "architecture.png"), "-i", str(cdir / "dashboard.png"),
              "-loop", "1", "-framerate", str(F), "-t", f"{end_len:.3f}", "-i", str(ASSETS / "endcard.png")]
    order = MAIN + ["s8a", "say", "s8b", "s9a", "s9b", "s9c"]
    for sid in order:
        inputs += ["-i", str(clips[sid])]
    AUD0 = 8

    zf = lambda secs, amount: (f"scale=3840:-2,zoompan=z='1+{amount}*on/{int(secs * F)}':"
                               f"x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d={int(secs * F)}:s=1920x1080:fps={F}")
    n_parts = sum(3 if 'fast_from' in s else 1 for s in scenes)
    fl = [f"[0:v]split={n_parts}" + "".join(f"[m{i}]" for i in range(n_parts))]
    parts, k = [], 0
    for s in scenes:
        if "fast_from" in s:  # normal, fast, then the held ending at normal speed
            for t0, t1, sp in ((s["start"], s["fast_from"], 1.0), (s["fast_from"], s["fast_to"], s["speed"]),
                               (s["fast_to"], s["end"], 1.0)):
                fl.append(f"[m{k}]trim=start={t0:.3f}:end={t1:.3f},setpts=(PTS-STARTPTS)/{sp:.3f},fps={F}[p{k}]")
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
           # graph time-lapse: 1.6x closer, the camera following the run from the top steps to the bottom
           f"[3:v]fps={F},crop=1200:675:320:'min(405,405*t/{graph_len:.3f})',scale=1920:1080:flags=lanczos,"
           f"trim=duration={graph_len:.3f},setpts=PTS-STARTPTS,setsar=1,format=yuv420p[vg]",
           f"[6:v]{zf(dash_len, 0.07)},setsar=1,format=yuv420p[vd]",
           f"[5:v]{zf(arch_len, 0.06)},setsar=1,format=yuv420p[v2]",
           f"[7:v]fps={F},setsar=1,format=yuv420p,fade=t=out:st={end_len - 1.0:.3f}:d=1.0[v6]",
           "[v0][v1][vg][vd][v2][v6]concat=n=6:v=1:a=0,fade=t=in:st=0:d=0.6[v]"]
    # narration: each clip a beat after its scene starts
    t, starts = 0.0, {}
    for s in scenes:
        starts[s["id"]] = t + (0.5 if s["id"] == "s1" else 0.25)
        t += s["out"]
    starts["s8a"] = t + 0.4
    starts["say"] = t + say_at
    starts["s8b"] = t + s8b_at
    t_aws = t + phone_len
    starts["s9a"] = t_aws + 0.3
    starts["s9b"] = t_aws + graph_len + 0.25
    starts["s9c"] = t_aws + graph_len + dash_len + 0.3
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
    # chapters: where each part starts in the final cut
    at, marks_out = 0.0, []
    for s in scenes:
        marks_out.append((at, CHAPTERS[s["id"]]))
        at += s["out"]
    marks_out += [(at, CHAPTERS["s8"]), (at + phone_len, CHAPTERS["s9"])]
    lines = [f"{int(t // 60)}:{int(t % 60):02d} {name}" for t, name in marks_out]
    Path(a.out).with_suffix(".chapters.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("chapters:\n" + "\n".join(lines))
    late = {s["id"]: round(s["talk"] - s["out"], 1) for s in scenes if s["talk"] > s["out"]}
    print("narration longer than its scene:", late or "none")


if __name__ == "__main__":
    main()
