"""Builds Lambda bundles without Docker: uv fetches manylinux wheels for the
python3.13 x86_64 runtime, then we copy our source next to them.

  .build/core    API + pipeline steps (boto3 comes with the runtime)
  .build/solver  + Google OR-Tools (CP-SAT)
  .build/agent   + Strands Agents

Usage: python build.py [core|solver|agent ...]
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"
OUT = ROOT / ".build"
DEPS = {"core": [], "solver": ["ortools==9.15.6755"], "agent": ["strands-agents>=1.0"]}
# pieces of big wheels that Lambda never needs
PRUNE_DIRS = {"tests", "test", "__pycache__", "benchmarks", "include"}


def build(name: str) -> None:
    dest = OUT / name
    shutil.rmtree(dest, ignore_errors=True)
    dest.mkdir(parents=True)
    if DEPS[name]:
        subprocess.run(["uv", "pip", "install", "--quiet", "--python-platform", "x86_64-manylinux_2_28",
                        "--python-version", "3.13", "--only-binary", ":all:", "--target", str(dest), *DEPS[name]],
                       check=True)
        for p in sorted(dest.rglob("*"), key=lambda p: -len(p.parts)):
            if p.is_dir() and p.name in PRUNE_DIRS and "ortools" not in p.parts[-2:]:
                shutil.rmtree(p, ignore_errors=True)
        for pat in ("boto3", "botocore", "s3transfer"):  # provided by the Lambda runtime
            for p in dest.glob(f"{pat}*"):
                if name != "agent":  # strands pins newer botocore features; keep its copy
                    shutil.rmtree(p, ignore_errors=True)
    for pkg in ("baithak", "handlers"):
        shutil.copytree(SRC / pkg, dest / pkg, ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
    size = sum(f.stat().st_size for f in dest.rglob("*") if f.is_file())
    print(f"built {name}: {size / 1e6:.1f} MB unzipped")
    if size > 245e6:
        sys.exit(f"{name} is over Lambda's 250 MB unzipped limit")


def check_core_imports() -> None:
    """The light Lambdas don't ship OR-Tools: make sure none of their handlers pulls it in."""
    code = ("import sys; sys.modules['ortools'] = None; sys.path.insert(0, sys.argv[1]); "
            "import handlers.api, handlers.pipeline, handlers.watchjob")
    env = {**os.environ, "AWS_DEFAULT_REGION": os.environ.get("AWS_DEFAULT_REGION", "ap-southeast-2")}
    r = subprocess.run([sys.executable, "-c", code, str(OUT / "core")], capture_output=True, text=True, env=env)
    if r.returncode:
        sys.exit("core bundle can't import its handlers without OR-Tools:\n" + r.stderr[-800:])
    print("core handlers import cleanly without OR-Tools")


if __name__ == "__main__":
    names = sys.argv[1:] or list(DEPS)
    for n in names:
        build(n)
    if "core" in names:
        check_core_imports()
