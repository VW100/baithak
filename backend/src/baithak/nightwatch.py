"""Night Watch on AWS: EventBridge Scheduler runs a check every hour on the
wedding night; if the forecast moved enough to hurt someone, the event is
updated, a minimal-move re-seat starts in Step Functions and the host gets an
SNS email."""
from __future__ import annotations

import datetime as dt
import json
import os
import re
from typing import Any

import boto3

from . import jobs, store, watch
from . import weather as W

EMAIL_RX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _forecast(ev: dict) -> list[dict]:
    loc = ev["venue"].get("location")
    w = ev.get("weather") or {}
    if not loc or not w.get("date"):
        raise ValueError("This event has no venue location or date for a forecast.")
    return W.fetch_night(loc["lat"], loc["lon"], w["date"])


def forecast_view(ev: dict) -> dict[str, Any]:
    w = ev.get("weather") or {}
    out = {"location": ev["venue"].get("location"), "date": w.get("date"), "startHour": w.get("startHour", 19),
           "endHour": w.get("endHour", 23), "planned": watch.planned_conditions(ev)}
    try:
        hours = _forecast(ev)
        out.update({"hours": hours, "fog": W.fog_warning(hours, out["endHour"])})
    except Exception as e:  # noqa: BLE001
        out.update({"hours": w.get("hours", []), "fog": w.get("fog"), "error": f"Live forecast unavailable ({type(e).__name__})"})
    return out


def plan_for_hour(ev: dict, hour: int) -> dict:
    ev2 = watch.plan_for(ev, _forecast(ev), hour)
    ev2["version"] = ev["version"] + 1
    store.save_event(ev2, ev["version"])
    return ev2


def drill(hours: list[dict], hour: int, what_if: dict[str, Any]) -> tuple[list[dict], str]:
    """'What if' the night goes differently from the forecast: colder, or the wind swings round."""
    out = [dict(h) for h in hours]
    h = W.at_hour(out, hour)
    if not h:
        raise ValueError(f"No forecast for {W.hour_label(hour)}")
    parts = []
    if what_if.get("deltaC") is not None:
        d = float(what_if["deltaC"])
        if not -10 <= d <= 10:
            raise ValueError("deltaC must be between -10 and 10")
        h["feelsC"] = round(h["feelsC"] + d, 1)
        h["tempC"] = round(h["tempC"] + d, 1)
        parts.append(f"{abs(d):g}°C {'colder' if d < 0 else 'warmer'} than forecast")
    if what_if.get("windFromDeg") is not None:
        deg = float(what_if["windFromDeg"]) % 360
        kmh = float(what_if.get("windKmh", max(h["windKmh"], 6)))
        if not 0 <= kmh <= 60:
            raise ValueError("windKmh must be 0..60")
        h["windFromDeg"], h["windKmh"] = int(deg), round(kmh, 1)
        parts.append(f"wind {W.compass(deg)} at {kmh:g} km/h")
    if not parts:
        raise ValueError("Say what to change: deltaC and/or windFromDeg")
    return out, "Drill (" + ", ".join(parts) + ")"


def run(eid: str, hour: int | None, source: str, what_if: dict[str, Any] | None = None,
        dry_run: bool = False) -> dict[str, Any]:
    got = store.get_event(eid)
    if not got:
        raise ValueError("No such event")
    ev, latest = got
    plan = store.get_plan(eid, latest)
    hours = _forecast(ev)
    if hour is None:
        hour = watch.night_hour() + 1   # look an hour ahead so people move before they feel it
    label = None
    real_hours = hours
    if what_if:
        hours, label = drill(hours, hour, what_if)
        source = "what-if drill"
    res = watch.check(ev, hours, hour, plan["assignment"] if plan else None)
    if label and res.get("event"):
        # a drill changes what the plan assumes, never the stored forecast
        res["event"]["weather"]["hours"] = real_hours
        res["event"]["weather"]["fog"] = W.fog_warning(real_hours, res["event"]["weather"].get("endHour", 23))
        if res["event"]["weather"].get("planned"):
            res["event"]["weather"]["planned"]["drill"] = label  # so the UI can say the plan is for a drill
    if dry_run:  # just say who would be affected; change nothing
        res.pop("event", None)
        res["dryRun"] = True
        if label:
            res["drill"] = label
        return res
    if label:
        res["drill"] = label
        for k in ("summary", "text"):
            if res.get(k):
                res[k] = f"{label}: {res[k]}"
    job = None
    if res["changed"]:
        ev2 = res.pop("event")
        ev2["version"] = ev["version"] + 1
        store.save_event(ev2, ev["version"])
        try:
            job = jobs.start(eid, latest, res["summary"])
        except Exception:
            # put the old conditions back, so the next hourly check still sees the change and retries
            ev["version"] = ev2["version"] + 1
            store.save_event(ev, ev2["version"])
            raise
        _notify(ev2, res)
    else:
        res.pop("event", None)
    st = store.get_watch(eid)
    st.setdefault("log", []).append(watch.log_entry(res, source, job))
    store.put_watch(eid, st)
    res.update({"jobId": job, "log": st["log"]})
    return res


def _notify(ev: dict, res: dict) -> None:
    topic = os.environ.get("ALERTS_TOPIC_ARN")
    if not topic:
        return
    lines = [res["summary"], ""] + [f"- {x['text']}" for x in res.get("impact", [])]
    if res.get("fog"):
        lines += ["", res["fog"]["text"]]
    app = os.environ.get("APP_URL")
    if app:
        lines += ["", f"Open the plan: {app}/#/e/{ev['id']}"]
    try:
        boto3.client("sns").publish(
            TopicArn=topic, Subject=f"Baithak Night Watch: {ev['name']}"[:99], Message="\n".join(lines),
            MessageAttributes={"eventId": {"DataType": "String", "StringValue": ev["id"]}})
    except Exception as e:  # noqa: BLE001 - an alert failing must never block the re-seat
        print("sns publish failed", repr(e))


def _window(ev: dict) -> tuple[dt.datetime, dt.datetime]:
    w = ev.get("weather") or {}
    day = dt.date.fromisoformat(w["date"])
    start = dt.datetime.combine(day, dt.time(max(0, w.get("startHour", 19) - 2)), watch.IST)
    end = dt.datetime.combine(day + dt.timedelta(days=1), dt.time(2), watch.IST)
    return start, end


def toggle(eid: str, enabled: bool, email: str | None) -> dict[str, Any]:
    got = store.get_event(eid)
    if not got:
        raise ValueError("No such event")
    ev, _ = got
    st = store.get_watch(eid)
    sched = boto3.client("scheduler")
    name = f"baithak-watch-{eid}"
    if not enabled:
        try:
            sched.delete_schedule(Name=name)
        except sched.exceptions.ResourceNotFoundException:
            pass
        st.update({"enabled": False, "schedule": None})
        store.put_watch(eid, st)
        return st
    if email:
        email = email.strip()
        if not EMAIL_RX.match(email) or len(email) > 120:
            raise ValueError("That email doesn't look right.")
    start, end = _window(ev)
    now = dt.datetime.now(watch.IST)
    if end <= now:
        raise ValueError("The wedding night has already passed. Use 'Run a check' to replay any hour.")
    spec = dict(
        Name=name, ScheduleExpression="rate(1 hour)", ScheduleExpressionTimezone="Asia/Kolkata",
        StartDate=max(start, now + dt.timedelta(minutes=2)), EndDate=end, FlexibleTimeWindow={"Mode": "OFF"},
        Target={"Arn": os.environ["WATCH_FN_ARN"], "RoleArn": os.environ["SCHEDULER_ROLE_ARN"],
                "Input": json.dumps({"eventId": eid}), "RetryPolicy": {"MaximumRetryAttempts": 2}},
        ActionAfterCompletion="DELETE", Description=f"Baithak Night Watch for {ev['name']}"[:500])
    try:
        sched.create_schedule(**spec)
    except sched.exceptions.ConflictException:
        sched.update_schedule(**spec)
    st.update({"enabled": True, "schedule": {"name": name, "from": spec["StartDate"].isoformat(timespec="minutes"),
                                             "to": end.isoformat(timespec="minutes"), "every": "1 hour"}})
    if email:
        boto3.client("sns").subscribe(
            TopicArn=os.environ["ALERTS_TOPIC_ARN"], Protocol="email", Endpoint=email,
            Attributes={"FilterPolicy": json.dumps({"eventId": [eid]})})
        user, _, domain = email.partition("@")
        st["alertsTo"] = f"{user[:2]}***@{domain}"
        st["alertsNote"] = "Check your inbox and confirm the AWS subscription email to start getting alerts."
    store.put_watch(eid, st)
    return st


def public_state(st: dict) -> dict:
    return {k: st.get(k) for k in ("enabled", "schedule", "alertsTo", "alertsNote", "log")}
