"""HTTP API (API Gateway HTTP API -> this Lambda). See docs/API.md."""
from __future__ import annotations

import base64
import json
import os
import re
import secrets
from datetime import datetime
from typing import Any

import boto3
from botocore.exceptions import ClientError

from baithak import changes, escort, heaters, layout, nightwatch, nova, scoring, service, store

sfn = boto3.client("stepfunctions")
SM_ARN = os.environ.get("STATE_MACHINE_ARN", "")
MAX_TEXT = 4000


class HttpError(Exception):
    def __init__(self, status: int, msg: str):
        super().__init__(msg)
        self.status, self.msg = status, msg


def resp(status: int, body: Any) -> dict:
    return {"statusCode": status, "headers": {"content-type": "application/json"},
            "body": json.dumps(body, ensure_ascii=False, default=str)}


def _body(event: dict) -> dict:
    raw = event.get("body") or "{}"
    if event.get("isBase64Encoded"):
        raw = base64.b64decode(raw).decode()
    try:
        b = json.loads(raw)
    except json.JSONDecodeError:
        raise HttpError(400, "Body must be JSON")
    if not isinstance(b, dict):
        raise HttpError(400, "Body must be a JSON object")
    return b


def _load(eid: str) -> tuple[dict, int]:
    got = store.get_event(eid)
    if not got:
        raise HttpError(404, "No such event")
    return got


HOST_ONLY = {"update_event", "solve", "save_plan", "weather_plan", "watch", "watch_check", "heaters_apply",
             "inbox", "plan_restore"}


def _require_host(event: dict, eid: str) -> None:
    """Changing a wedding needs the key its creator got. The guests' find-my-seat link doesn't carry it."""
    key = store.get_host_key(eid)
    sent = (event.get("headers") or {}).get("x-host-key", "")
    if key is None or not secrets.compare_digest(str(sent), key):  # older weddings have no key: read-only
        raise HttpError(403, "Only the planner who created this wedding can change it. "
                             "Open the demo wedding from the home page to get your own copy.")


def _view(eid: str) -> dict:
    ev, latest = _load(eid)
    v = service.view(ev, store.get_plan(eid, latest))
    v["watch"] = nightwatch.public_state(store.get_watch(eid))
    return v


ROUTES: list[tuple[str, re.Pattern, str]] = [
    ("POST", re.compile(r"^/events$"), "create_event"),
    ("GET", re.compile(r"^/events/(ev_[0-9a-f]{8})$"), "get_event"),
    ("PUT", re.compile(r"^/events/(ev_[0-9a-f]{8})$"), "update_event"),
    ("POST", re.compile(r"^/events/(ev_[0-9a-f]{8})/solve$"), "solve"),
    ("POST", re.compile(r"^/events/(ev_[0-9a-f]{8})/check$"), "check"),
    ("PUT", re.compile(r"^/events/(ev_[0-9a-f]{8})/plan$"), "save_plan"),
    ("GET", re.compile(r"^/events/(ev_[0-9a-f]{8})/seat$"), "seat"),
    ("GET", re.compile(r"^/jobs/(job-[0-9a-z-]{6,40})$"), "job"),
    ("POST", re.compile(r"^/ai/rule$"), "ai_rule"),
    ("POST", re.compile(r"^/ai/guests$"), "ai_guests"),
    ("GET", re.compile(r"^/events/(ev_[0-9a-f]{8})/weather$"), "weather"),
    ("POST", re.compile(r"^/events/(ev_[0-9a-f]{8})/weather/plan$"), "weather_plan"),
    ("POST", re.compile(r"^/events/(ev_[0-9a-f]{8})/watch$"), "watch"),
    ("POST", re.compile(r"^/events/(ev_[0-9a-f]{8})/watch/check$"), "watch_check"),
    ("POST", re.compile(r"^/events/(ev_[0-9a-f]{8})/heaters/plan$"), "heaters_plan"),
    ("POST", re.compile(r"^/events/(ev_[0-9a-f]{8})/heaters/apply$"), "heaters_apply"),
    ("POST", re.compile(r"^/events/(ev_[0-9a-f]{8})/inbox$"), "inbox"),
    ("POST", re.compile(r"^/ai/venue$"), "ai_venue"),
    ("POST", re.compile(r"^/events/(ev_[0-9a-f]{8})/help$"), "help_request"),
    ("GET", re.compile(r"^/events/(ev_[0-9a-f]{8})/help$"), "help_queue"),
    ("POST", re.compile(r"^/events/(ev_[0-9a-f]{8})/help/([0-9a-f]{10})$"), "help_update"),
    ("GET", re.compile(r"^/events/(ev_[0-9a-f]{8})/plans$"), "plans"),
    ("POST", re.compile(r"^/events/(ev_[0-9a-f]{8})/plans/(\d{1,5})/restore$"), "plan_restore"),
    ("POST", re.compile(r"^/events/(ev_[0-9a-f]{8})/say$"), "say"),
    ("GET", re.compile(r"^/health$"), "health"),
]


def handler(event: dict, context: Any) -> dict:
    method = event.get("requestContext", {}).get("http", {}).get("method", "GET")
    path = event.get("rawPath", "/")
    if method == "OPTIONS":  # CORS preflight; API Gateway adds the CORS headers
        return {"statusCode": 204, "body": ""}
    try:
        for m, rx, name in ROUTES:
            mt = rx.match(path)
            if m == method and mt:
                if name in HOST_ONLY:
                    _require_host(event, mt.group(1))
                return globals()["r_" + name](event, *mt.groups())
        raise HttpError(404, f"No route for {method} {path}")
    except HttpError as e:
        return resp(e.status, {"error": e.msg})
    except service.BadRequest as e:
        return resp(400, {"error": str(e)})
    except ClientError as e:
        code = e.response.get("Error", {}).get("Code", "")
        if code == "ConditionalCheckFailedException":
            return resp(409, {"error": "Someone else changed this event. Reload and try again."})
        print("ClientError", repr(e))
        return resp(502, {"error": f"AWS error: {code}"})
    except Exception as e:  # noqa: BLE001
        print("Unhandled", repr(e))
        return resp(500, {"error": "Something went wrong on our side."})


# --- routes -----------------------------------------------------------------------------

def r_health(event):
    return resp(200, {"ok": True})


def r_create_event(event):
    b = _body(event)
    if b.get("sample"):
        ev = service.event_from_sample()
    elif b.get("fromPhoto"):
        ev = service.event_from_venue(b)
    else:
        ev = service.event_from_body(b)
    key = secrets.token_urlsafe(24)
    store.put_event(ev, key)
    return resp(201, {"id": ev["id"], "hostKey": key})


def r_get_event(event, eid):
    return resp(200, _view(eid))


def r_update_event(event, eid):
    b = _body(event)
    ev, _ = _load(eid)
    before = ev["version"]
    for k in ("name", "subtitle", "guests", "households", "rules", "policies"):
        if k in b:
            ev[k] = b[k]
    for i, r in enumerate(ev["rules"]):
        r.setdefault("id", f"R{i + 1}")
    service.validate_event(ev)
    ev["version"] = before + 1
    store.save_event(ev, before)
    return resp(200, _view(eid))


def r_solve(event, eid):
    b = _body(event)
    ev, latest = _load(eid)
    mode = b.get("mode", "fresh")
    summary = None
    if b.get("change") or b.get("changes"):
        try:
            if b.get("changes"):
                new_ev, summary = changes.apply_many(ev, b["changes"])
            else:
                new_ev, summary = changes.apply_change(ev, b["change"])
            service.validate_event(new_ev)
        except service.BadRequest as e:
            raise HttpError(400, f"Couldn't apply that change: {e}")
        except (ValueError, KeyError, TypeError, AttributeError) as e:
            raise HttpError(400, f"Couldn't apply that change: {e}")
        new_ev["version"] = ev["version"] + 1
        store.save_event(new_ev, ev["version"])
        old_ev, ev = ev, new_ev
        mode = "repair"
    else:
        old_ev = None
    if mode == "repair" and not latest:
        mode = "fresh"
    job = f"job-{datetime.utcnow():%H%M%S}-{secrets.token_hex(4)}"
    try:
        sfn.start_execution(stateMachineArn=SM_ARN, name=job, input=json.dumps({
            "eventId": eid, "jobId": job, "mode": mode, "baselineVersion": latest if mode == "repair" else 0,
            "changeSummary": summary,
        }))
    except Exception:
        if old_ev:  # the re-seat never started: take the change back so a retry doesn't apply it twice
            old_ev["version"] = ev["version"] + 1
            store.save_event(old_ev, ev["version"])
        raise
    return resp(202, {"jobId": job})


STEP_NAMES = ["Check feasibility", "Optimise seating", "Score & explain", "Write host summary", "Publish plan"]


def r_job(event, job):
    arn = SM_ARN.replace(":stateMachine:", ":execution:") + ":" + job
    try:
        d = sfn.describe_execution(executionArn=arn)
    except sfn.exceptions.ExecutionDoesNotExist:
        raise HttpError(404, "No such job")
    hist = sfn.get_execution_history(executionArn=arn, maxResults=200)["events"]
    steps = {n: {"name": n, "status": "pending"} for n in STEP_NAMES}
    entered: dict[str, Any] = {}
    current = None
    for h in hist:
        t = h["type"]
        if t.endswith("StateEntered"):
            name = h["stateEnteredEventDetails"]["name"]
            if name in steps:
                steps[name]["status"] = "running"
                entered[name] = h["timestamp"]
                current = name
        elif t.endswith("StateExited"):
            name = h["stateExitedEventDetails"]["name"]
            if name in steps:
                steps[name]["status"] = "done"
                if name in entered:
                    steps[name]["ms"] = int((h["timestamp"] - entered[name]).total_seconds() * 1000)
    out: dict[str, Any] = {"status": d["status"], "steps": list(steps.values())}
    if d["status"] == "SUCCEEDED":
        o = json.loads(d.get("output") or "{}")
        if o.get("outcome") == "conflicts":
            out["status"] = "FAILED"
            out["conflicts"] = o.get("conflicts") or []
            for s in out["steps"]:
                if s["status"] == "pending":
                    s["status"] = "skipped"
        else:
            out["planVersion"] = o.get("planVersion")
            if (o.get("narrate") or {}).get("Error"):
                steps["Write host summary"]["status"] = "skipped"
    elif d["status"] in ("FAILED", "TIMED_OUT", "ABORTED"):
        out["status"] = "FAILED"
        out["error"] = "The seating pipeline failed. Please try again."
        if current:
            steps[current]["status"] = "failed"
    return resp(200, out)


def r_check(event, eid):
    b = _body(event)
    ev, _ = _load(eid)
    return resp(200, scoring.evaluate(ev, b.get("assignment") or {}))


def r_save_plan(event, eid):
    b = _body(event)
    ev, _ = _load(eid)
    raw = b.get("assignment") or {}
    if not isinstance(raw, dict):
        raise HttpError(400, "assignment must map guest ids to table ids")
    guests = {g["id"] for g in ev["guests"] if g.get("rsvp", "yes") == "yes"}
    tables = {t["id"] for t in ev["venue"]["tables"]}
    assignment = {g: t for g, t in raw.items() if g in guests and t in tables}  # drop cancelled guests / old tables
    if not assignment:
        raise HttpError(400, "That plan doesn't seat anyone, so there is nothing to save.")
    v = store.next_plan_version(eid)
    plan = service.make_plan(ev, {"assignment": assignment, "status": "MANUAL"},
                             version=v, mode="manual", change_summary="Hand-edited by the host")
    store.put_plan(eid, plan)
    store.set_latest_plan(eid, v)
    return resp(200, plan)


def r_seat(event, eid):
    q = (event.get("queryStringParameters") or {}).get("q", "")
    ev, latest = _load(eid)
    return resp(200, service.seat_lookup(ev, store.get_plan(eid, latest), q[:60]))


def r_ai_rule(event):
    b = _body(event)
    text = (b.get("text") or "").strip()
    if not text or len(text) > 500:
        raise HttpError(400, "Describe the wish in up to 500 characters")
    eid = str(b.get("eventId", ""))
    ev, _ = _load(eid)
    _require_host(event, eid)
    out = nova.parse_rule(ev, text)
    if out["rule"]:
        nums = [int(r["id"][1:]) for r in ev["rules"] if re.fullmatch(r"R\d+", r.get("id", ""))]
        out["rule"]["id"] = f"R{max(nums + [0]) + 1}"
    return resp(200, out)


def r_ai_guests(event):
    b = _body(event)
    text = (b.get("text") or "").strip()
    if not text or len(text) > 12000:
        raise HttpError(400, "Paste up to 12,000 characters")
    return resp(200, nova.parse_guests(text))


# --- Night Watch -------------------------------------------------------------------------

def _hour(b: dict) -> int | None:
    h = b.get("hour")
    if h is None:
        return None
    if not isinstance(h, int) or not 12 <= h <= 30:
        raise HttpError(400, "hour must be 12..30 (1 am = 25)")
    return h


def r_weather(event, eid):
    ev, _ = _load(eid)
    out = nightwatch.forecast_view(ev)
    out["watch"] = nightwatch.public_state(store.get_watch(eid))
    return resp(200, out)


def r_weather_plan(event, eid):
    ev, _ = _load(eid)
    hour = _hour(_body(event))
    if hour is None:
        raise HttpError(400, "Which hour should the plan assume?")
    try:
        nightwatch.plan_for_hour(ev, hour)
    except ValueError as e:
        raise HttpError(400, str(e))
    return resp(200, _view(eid))


def r_watch(event, eid):
    b = _body(event)
    try:
        st = nightwatch.toggle(eid, bool(b.get("enabled")), b.get("email"))
    except ValueError as e:
        raise HttpError(400, str(e))
    return resp(200, nightwatch.public_state(st))


def r_watch_check(event, eid):
    b = _body(event)
    _load(eid)
    try:
        what_if = b.get("whatIf")
        if what_if is not None and not isinstance(what_if, dict):
            raise HttpError(400, "whatIf must be an object")
        res = nightwatch.run(eid, _hour(b), "manual check", what_if or None, dry_run=bool(b.get("dryRun")))
    except ValueError as e:
        raise HttpError(400, str(e))
    return resp(200, res)


# --- Heater planner --------------------------------------------------------------------------

def r_heaters_plan(event, eid):
    b = _body(event)
    ev, _ = _load(eid)
    price = b.get("pricePerHeater", 2000)
    if not isinstance(price, (int, float)) or not 0 <= price <= 100000:
        raise HttpError(400, "pricePerHeater must be a number of rupees")
    max_n = b.get("maxHeaters", heaters.MAX_HEATERS)
    if not isinstance(max_n, int) or not 1 <= max_n <= 20:
        raise HttpError(400, "maxHeaters must be 1..20")
    margin = b.get("marginC", heaters.DEFAULT_MARGIN_C)
    if not isinstance(margin, (int, float)) or not 0 <= margin <= 6:
        raise HttpError(400, "marginC must be 0..6")
    return resp(200, heaters.plan(ev, float(price), max_n, float(margin)))


def r_heaters_apply(event, eid):
    b = _body(event)
    ev, _ = _load(eid)
    pos = b.get("positions")
    if not isinstance(pos, list) or not all(isinstance(p, dict) and "x" in p and "y" in p for p in pos):
        raise HttpError(400, "positions must be a list of {x, y}")
    try:
        ev2 = heaters.apply(ev, pos)
        service.validate_venue(ev2["venue"])
    except (ValueError, TypeError) as e:
        raise HttpError(400, str(e))
    ev2["version"] = ev["version"] + 1
    store.save_event(ev2, ev["version"])
    return resp(200, _view(eid))


# --- WhatsApp RSVP inbox -------------------------------------------------------------------

IMAGE_FORMATS = {"png", "jpeg", "jpg", "webp", "gif"}


def r_inbox(event, eid):
    b = _body(event)
    ev, _ = _load(eid)
    text = (b.get("text") or "").strip()
    img = b.get("image") or None
    data = fmt = None
    if img:
        fmt = str(img.get("format", "")).lower().replace("jpg", "jpeg")
        if fmt not in IMAGE_FORMATS:
            raise HttpError(400, "Screenshot must be PNG, JPEG, WebP or GIF")
        try:
            data = base64.b64decode(img.get("data", ""), validate=True)
        except Exception:
            raise HttpError(400, "Screenshot data isn't valid base64")
        if len(data) > 3_800_000:
            raise HttpError(413, "Screenshot is too large; please use one under 3.5 MB")
    if not text and not data:
        raise HttpError(400, "Paste some messages or add a screenshot")
    if len(text) > 6000:
        raise HttpError(400, "Paste up to 6,000 characters at a time")
    return resp(200, nova.parse_inbox(ev, text or None, data, fmt))


# --- Venue from a photo ----------------------------------------------------------------------

def r_ai_venue(event):
    b = _body(event)
    img = b.get("image") or {}
    fmt = str(img.get("format", "")).lower().replace("jpg", "jpeg")
    if fmt not in IMAGE_FORMATS:
        raise HttpError(400, "Send a PNG or JPEG photo of the layout")
    try:
        data = base64.b64decode(img.get("data", ""), validate=True)
    except Exception:
        raise HttpError(400, "Photo data isn't valid base64")
    if len(data) > 3_800_000:
        raise HttpError(413, "Photo is too large; please use one under 3.5 MB")
    w, h = b.get("widthM"), b.get("heightM")
    for v in (w, h):
        if v is not None and (not isinstance(v, (int, float)) or not 10 <= v <= 300):
            raise HttpError(400, "Lawn size must be 10 to 300 metres")
    raw = nova.parse_venue(data, fmt)
    venue = layout.build_venue(raw, (b.get("name") or "Our venue")[:60], w, h)
    seats = sum(t["seats"] for t in venue["tables"])
    kinds = {}
    for f in venue["features"]:
        kinds[f["type"]] = kinds.get(f["type"], 0) + 1
    return resp(200, {"venue": venue, "derived": service.derived({"venue": venue}),
                      "stats": {"tables": len(venue["tables"]), "seats": seats, "features": kinds,
                                "accessibleTables": sum(1 for t in venue["tables"] if t["accessible"])},
                      "notes": raw.get("notes", "")})


# --- Escort help on the night --------------------------------------------------------------

def r_help_request(event, eid):
    b = _body(event)
    ev, latest = _load(eid)
    try:
        req = escort.request(ev, store.get_plan(eid, latest), str(b.get("guestId", "")), str(b.get("kind", "other")),
                             str(b.get("note", "")))
    except ValueError as e:
        raise HttpError(400, str(e))
    return resp(201, req)


def r_help_queue(event, eid):
    ev, latest = _load(eid)
    return resp(200, escort.queue(ev, store.get_plan(eid, latest)))


def r_help_update(event, eid, rid):
    b = _body(event)
    _load(eid)
    try:
        return resp(200, escort.update(eid, rid, str(b.get("status", "")), str(b.get("by", ""))))
    except ValueError as e:
        raise HttpError(400, str(e))


# --- Plan history / undo --------------------------------------------------------------------

def r_plans(event, eid):
    _, latest = _load(eid)
    out = []
    for p in sorted(store.list_plans(eid), key=lambda p: -p["version"]):
        out.append({"version": p["version"], "createdAt": p["createdAt"], "mode": p["mode"],
                    "changeSummary": p.get("changeSummary"), "status": p.get("status"),
                    "score": p["evaluation"]["score"], "moves": len(p.get("moves", [])),
                    "newlySeated": len(p.get("newlySeated", [])), "eventVersion": p.get("eventVersion"),
                    "current": p["version"] == latest})
    return resp(200, {"plans": out})


def r_plan_restore(event, eid, version):
    ev, latest = _load(eid)
    old = store.get_plan(eid, int(version))
    if not old:
        raise HttpError(404, "No such plan version")
    cond = old.get("conditions")
    if cond and (cond.get("ambientC") != ev["venue"].get("ambientC") or cond.get("wind") != ev["venue"].get("wind")):
        before = ev["version"]
        ev = json.loads(json.dumps(ev))
        ev["venue"]["ambientC"], ev["venue"]["wind"] = cond["ambientC"], cond["wind"]
        if cond.get("planned"):
            ev.setdefault("weather", {})["planned"] = cond["planned"]
        ev["version"] = before + 1
        store.save_event(ev, before)
    guests = {g["id"] for g in ev["guests"] if g.get("rsvp", "yes") == "yes"}
    tables = {t["id"] for t in ev["venue"]["tables"]}
    assignment = {g: t for g, t in old["assignment"].items() if g in guests and t in tables}
    v = store.next_plan_version(eid)
    plan = service.make_plan(ev, {"assignment": assignment, "status": "RESTORED"}, version=v, mode="manual",
                             change_summary=f"Restored plan v{old['version']}")
    store.put_plan(eid, plan)
    store.set_latest_plan(eid, v)
    return resp(200, _view(eid))


# --- "Sunaiye": read a guest's table aloud (Amazon Polly, Hindi or English) ------------------

polly = boto3.client("polly")
SAY_BAND = {
    "hi": {"cozy": "वहाँ हीटर के पास, गरम जगह है।", "okay": "वहाँ ठीक-ठाक गरमाहट है, शॉल साथ रखिए।",
           "chilly": "वहाँ थोड़ी ठंड है, शॉल ओढ़ कर बैठिए।"},
    "en": {"cozy": "It's a warm spot, close to a heater.", "okay": "It's comfortable there; keep a shawl handy.",
           "chilly": "It's a little cold there, so keep your shawl on."},
}


def r_say(event, eid):
    b = _body(event)
    lang = "hi" if b.get("lang", "hi") == "hi" else "en"
    ev, latest = _load(eid)
    plan = store.get_plan(eid, latest)
    g = next((x for x in ev["guests"] if x["id"] == b.get("guestId") and x.get("rsvp", "yes") == "yes"), None)
    if not g or not plan or g["id"] not in plan["assignment"]:
        raise HttpError(404, "Guest or seat not found")
    tid = plan["assignment"][g["id"]]
    label = next((t["label"] for t in ev["venue"]["tables"] if t["id"] == tid), None)
    if label is None or tid not in plan["evaluation"]["tables"]:
        raise HttpError(404, "Guest or seat not found")
    band = plan["evaluation"]["tables"][tid]["band"]
    first = re.sub(r"^(Baby|Bauji)\s+", "", g["name"]).split(" ")[0].strip("'")
    if lang == "hi":
        text = f"{first} जी, नमस्ते! आपकी टेबल नंबर {label} है। {SAY_BAND['hi'][band]}"
    else:
        text = f"Namaste {first} ji! Your table is number {label}. {SAY_BAND['en'][band]}"
    for engine in ("generative", "neural"):
        try:
            r = polly.synthesize_speech(Engine=engine, VoiceId="Kajal", LanguageCode="hi-IN" if lang == "hi" else "en-IN",
                                        OutputFormat="mp3", SampleRate="24000", Text=text)
            audio = r["AudioStream"].read()
            return resp(200, {"text": text, "voice": f"Kajal ({engine})", "audio": base64.b64encode(audio).decode()})
        except ClientError as e:
            last = e
    raise HttpError(502, f"Couldn't make the audio ({last.response['Error']['Code']})")
