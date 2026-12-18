"""Starting the seating pipeline (shared by the API, the agent and Night Watch)."""
from __future__ import annotations

import json
import os
import secrets
from datetime import datetime, timezone

import boto3

_sfn = None


def sfn():
    global _sfn
    if _sfn is None:
        _sfn = boto3.client("stepfunctions")
    return _sfn


def start(event_id: str, latest_plan: int, summary: str | None, mode: str = "repair") -> str:
    if mode == "repair" and not latest_plan:
        mode = "fresh"
    job = f"job-{datetime.now(timezone.utc):%H%M%S}-{secrets.token_hex(4)}"
    sfn().start_execution(stateMachineArn=os.environ["STATE_MACHINE_ARN"], name=job, input=json.dumps({
        "eventId": event_id, "jobId": job, "mode": mode,
        "baselineVersion": latest_plan if mode == "repair" else 0, "changeSummary": summary,
    }))
    return job
