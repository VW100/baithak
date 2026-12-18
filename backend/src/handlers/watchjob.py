"""EventBridge Scheduler target: the hourly Night Watch check on the wedding night."""
from __future__ import annotations

from typing import Any

from baithak import nightwatch


def handler(event: dict, context: Any) -> dict:
    res = nightwatch.run(event["eventId"], None, "hourly schedule")
    print({"eventId": event["eventId"], "hour": res["hour"], "changed": res["changed"], "jobId": res.get("jobId")})
    return {"changed": res["changed"], "jobId": res.get("jobId"), "hour": res["hour"]}
