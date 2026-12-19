"""Wedding-night weather: the real forecast for the venue, and the checks that
decide whether the seating needs to change as the night goes on.

Data: Open-Meteo (free, no key). We use the *apparent* temperature (it already
includes wind chill and humidity) as the lawn's ambient, and the 10 m wind for
which way the angithi smoke drifts.
"""
from __future__ import annotations

import datetime as dt
import json
import urllib.parse
import urllib.request
from typing import Any

API = "https://api.open-meteo.com/v1/forecast"
FIELDS = "temperature_2m,apparent_temperature,wind_speed_10m,wind_direction_10m,visibility"
TEMP_DROP_C = 2.0          # re-check the plan if it will feel this much colder than planned
WIND_VEER_DEG = 45.0       # ... or the wind swings this far (smoke changes direction)
MIN_WIND_KMH = 1.0         # below this the smoke just rises
FOG_M = 500                # visibility below this = fog warning for the drive home
POINTS = ["northerly", "north-easterly", "easterly", "south-easterly", "southerly", "south-westerly",
          "westerly", "north-westerly"]


def compass(from_deg: float) -> str:
    return POINTS[int(((from_deg % 360) + 22.5) // 45) % 8]


def wind_label(from_deg: float, kmh: float) -> str:
    if kmh < MIN_WIND_KMH:
        return "calm"
    strength = "light" if kmh < 6 else "moderate" if kmh < 15 else "strong"
    return f"{strength} {compass(from_deg)}"


def _get(url: str) -> dict:
    req = urllib.request.Request(url, headers={"user-agent": "baithak-seating/1.0"})
    with urllib.request.urlopen(req, timeout=8) as r:
        return json.loads(r.read())


def fetch_night(lat: float, lon: float, date: str, from_hour: int = 17, to_hour: int = 26) -> list[dict[str, Any]]:
    """Hourly conditions from `from_hour` on `date` to `to_hour` (26 = 2 am next day), local time."""
    d0 = dt.date.fromisoformat(date)
    q = urllib.parse.urlencode({
        "latitude": lat, "longitude": lon, "hourly": FIELDS, "timezone": "auto",
        "start_date": d0.isoformat(), "end_date": (d0 + dt.timedelta(days=1)).isoformat()})
    h = _get(f"{API}?{q}")["hourly"]
    out = []
    for i, t in enumerate(h["time"]):
        day_offset = (dt.date.fromisoformat(t[:10]) - d0).days
        hour = int(t[11:13]) + 24 * day_offset
        if from_hour <= hour <= to_hour and h["apparent_temperature"][i] is not None:
            out.append({
                "time": t, "hour": hour,
                "tempC": round(h["temperature_2m"][i], 1),
                "feelsC": round(h["apparent_temperature"][i], 1),
                "windKmh": round(h["wind_speed_10m"][i], 1),
                "windFromDeg": int(h["wind_direction_10m"][i]),
                "visibilityM": int(h["visibility"][i]) if h["visibility"][i] is not None else None,
            })
    return out


def at_hour(hours: list[dict], hour: int) -> dict | None:
    return next((h for h in hours if h["hour"] == hour), None)


def conditions(h: dict) -> dict[str, Any]:
    """Forecast hour -> what the venue model needs."""
    return {
        "hour": h["hour"], "time": h["time"], "ambientC": h["feelsC"],
        "wind": {"fromDeg": h["windFromDeg"], "kmh": h["windKmh"], "label": wind_label(h["windFromDeg"], h["windKmh"])},
        "visibilityM": h.get("visibilityM"),
    }


def apply_to_venue(venue: dict, cond: dict) -> dict:
    v = dict(venue)
    v["ambientC"] = cond["ambientC"]
    v["wind"] = dict(cond["wind"])
    return v


def angle_between(a: float, b: float) -> float:
    d = abs((a - b) % 360)
    return min(d, 360 - d)


def compare(planned: dict, now: dict) -> list[dict[str, Any]]:
    """Reasons (if any) why a plan made for `planned` no longer fits `now`."""
    reasons = []
    drop = planned["ambientC"] - now["ambientC"]
    if drop >= TEMP_DROP_C:
        reasons.append({"kind": "colder", "text": f"It will feel {drop:.1f}°C colder than planned "
                                                  f"({now['ambientC']}°C outside by {hour_label(now['hour'])})."})
    pw, nw = planned["wind"], now["wind"]
    if nw["kmh"] >= MIN_WIND_KMH and (pw["kmh"] < MIN_WIND_KMH or angle_between(pw["fromDeg"], nw["fromDeg"]) >= WIND_VEER_DEG):
        reasons.append({"kind": "wind", "text": f"The wind turns {compass(nw['fromDeg'])} ({nw['kmh']} km/h), "
                                                f"so angithi smoke will drift somewhere new."})
    return reasons


def fog_warning(hours: list[dict], end_hour: int) -> dict | None:
    foggy = [h for h in hours if h["hour"] <= end_hour + 2 and (h.get('visibilityM') if h.get('visibilityM') is not None else 10_000) < FOG_M]
    if not foggy:
        return None
    first = foggy[0]
    return {"hour": first["hour"], "visibilityM": first["visibilityM"],
            "text": f"Fog from about {hour_label(first['hour'])} (visibility {first['visibilityM']} m). "
                    "Guests driving home late should leave early or stay over."}


def hour_label(hour: int) -> str:
    h = hour % 24
    return f"{(h % 12) or 12} {'am' if h < 12 else 'pm'}"


def coldest(hours: list[dict], start: int, end: int) -> dict | None:
    window = [h for h in hours if start <= h["hour"] <= end]
    return min(window, key=lambda h: h["feelsC"]) if window else None


def geocode(place: str) -> dict[str, Any] | None:
    """Town/city name -> {lat, lon, place} (Open-Meteo geocoding, India first)."""
    q = urllib.parse.urlencode({"name": place.split(",")[0].strip(), "count": 5, "language": "en", "format": "json"})
    res = _get(f"https://geocoding-api.open-meteo.com/v1/search?{q}").get("results") or []
    res.sort(key=lambda r: (r.get("country_code") != "IN", -(r.get("population") or 0)))
    if not res:
        return None
    r = res[0]
    return {"lat": round(r["latitude"], 3), "lon": round(r["longitude"], 3),
            "place": ", ".join(x for x in (r.get("name"), r.get("admin1")) if x)}
