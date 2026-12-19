"""DynamoDB persistence (single table).

PK=EVENT#<id>  SK=META          -> event document (+ version, latestPlan, planCounter)
PK=EVENT#<id>  SK=PLAN#000001   -> plan document
PK=EVENT#<id>  SK=DRAFT#<job>   -> raw solver output waiting to be scored (short-lived)

Documents are stored as JSON strings: no Decimal juggling, and a 400-guest
event is ~70 KB, comfortably inside DynamoDB's 400 KB item limit.
"""
from __future__ import annotations

import json
import os
import time
from typing import Any

import boto3
from boto3.dynamodb.conditions import Key

_table = None


def table():
    global _table
    if _table is None:
        _table = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])
    return _table


def _pk(eid: str) -> str:
    return f"EVENT#{eid}"


def put_event(ev: dict[str, Any], host_key: str | None = None) -> None:
    item = {"PK": _pk(ev["id"]), "SK": "META", "doc": json.dumps(ev, ensure_ascii=False),
            "version": ev["version"], "latestPlan": 0, "planCounter": 0, "updatedAt": int(time.time())}
    if host_key:
        item["hostKey"] = host_key  # kept outside the event document, so no view ever returns it
    table().put_item(Item=item)


def get_host_key(eid: str) -> str | None:
    it = table().get_item(Key={"PK": _pk(eid), "SK": "META"}, ProjectionExpression="hostKey").get("Item")
    return (it or {}).get("hostKey")


def get_event(eid: str) -> tuple[dict[str, Any], int] | None:
    it = table().get_item(Key={"PK": _pk(eid), "SK": "META"}, ConsistentRead=True).get("Item")
    if not it:
        return None
    return json.loads(it["doc"]), int(it.get("latestPlan", 0))


def save_event(ev: dict[str, Any], expected_version: int) -> None:
    """Optimistic concurrency: only write if nobody else bumped the version."""
    table().update_item(
        Key={"PK": _pk(ev["id"]), "SK": "META"},
        UpdateExpression="SET doc = :d, version = :v, updatedAt = :t",
        ConditionExpression="version = :ev",
        ExpressionAttributeValues={":d": json.dumps(ev, ensure_ascii=False), ":v": ev["version"],
                                   ":t": int(time.time()), ":ev": expected_version},
    )


def next_plan_version(eid: str) -> int:
    r = table().update_item(
        Key={"PK": _pk(eid), "SK": "META"}, UpdateExpression="ADD planCounter :one",
        ExpressionAttributeValues={":one": 1}, ReturnValues="UPDATED_NEW")
    return int(r["Attributes"]["planCounter"])


def put_plan(eid: str, plan: dict[str, Any]) -> None:
    table().put_item(Item={"PK": _pk(eid), "SK": f"PLAN#{plan['version']:06d}",
                           "doc": json.dumps(plan, ensure_ascii=False), "createdAt": int(time.time())})


def get_plan(eid: str, version: int) -> dict[str, Any] | None:
    if not version:
        return None
    it = table().get_item(Key={"PK": _pk(eid), "SK": f"PLAN#{version:06d}"}).get("Item")
    return json.loads(it["doc"]) if it else None


def set_latest_plan(eid: str, version: int) -> bool:
    """Point the event at a plan, unless a newer plan is already live. Returns False if it was."""
    try:
        table().update_item(Key={"PK": _pk(eid), "SK": "META"}, UpdateExpression="SET latestPlan = :v",
                            ConditionExpression="attribute_not_exists(latestPlan) OR latestPlan < :v",
                            ExpressionAttributeValues={":v": version})
        return True
    except table().meta.client.exceptions.ConditionalCheckFailedException:
        return False


def _query_all(**kw) -> list[dict[str, Any]]:
    items, start = [], None
    while True:
        r = table().query(**kw, **({"ExclusiveStartKey": start} if start else {}))
        items += r.get("Items", [])
        start = r.get("LastEvaluatedKey")
        if not start:
            return items


def list_plan_versions(eid: str) -> list[int]:
    r = table().query(KeyConditionExpression=Key("PK").eq(_pk(eid)) & Key("SK").begins_with("PLAN#"),
                      ProjectionExpression="SK")
    return [int(i["SK"][5:]) for i in r.get("Items", [])]


def put_draft(eid: str, job: str, data: dict[str, Any]) -> None:
    table().put_item(Item={"PK": _pk(eid), "SK": f"DRAFT#{job}", "doc": json.dumps(data, ensure_ascii=False),
                           "ttl": int(time.time()) + 86400})


def get_draft(eid: str, job: str) -> dict[str, Any] | None:
    it = table().get_item(Key={"PK": _pk(eid), "SK": f"DRAFT#{job}"}).get("Item")
    return json.loads(it["doc"]) if it else None


# --- Night Watch state (separate item so log entries don't bump the event version) ---

def get_watch(eid: str) -> dict[str, Any]:
    it = table().get_item(Key={"PK": _pk(eid), "SK": "WATCH"}).get("Item")
    return json.loads(it["doc"]) if it else {"enabled": False, "log": []}


def put_watch(eid: str, state: dict[str, Any]) -> None:
    state["log"] = state.get("log", [])[-30:]
    table().put_item(Item={"PK": _pk(eid), "SK": "WATCH", "doc": json.dumps(state, ensure_ascii=False)})


# --- Escort / help requests on the night ----------------------------------------------------

def put_help(eid: str, req: dict[str, Any]) -> None:
    table().put_item(Item={"PK": _pk(eid), "SK": f"HELP#{req['id']}", "doc": json.dumps(req, ensure_ascii=False),
                           "ttl": int(time.time()) + 14 * 86400})


def list_help(eid: str) -> list[dict[str, Any]]:
    items = _query_all(KeyConditionExpression=Key("PK").eq(_pk(eid)) & Key("SK").begins_with("HELP#"))
    return sorted((json.loads(i["doc"]) for i in items), key=lambda x: (x.get("createdAt", ""), x["id"]))


def get_help(eid: str, rid: str) -> dict[str, Any] | None:
    it = table().get_item(Key={"PK": _pk(eid), "SK": f"HELP#{rid}"}).get("Item")
    return json.loads(it["doc"]) if it else None


def list_plans(eid: str) -> list[dict[str, Any]]:
    items = _query_all(KeyConditionExpression=Key("PK").eq(_pk(eid)) & Key("SK").begins_with("PLAN#"))
    return [json.loads(i["doc"]) for i in items]
