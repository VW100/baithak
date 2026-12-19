"""Bad input is refused up front instead of breaking the event later."""
import copy
import time

import pytest

from baithak import changes, sample, service, venue as V, weather


def ev():
    e = sample.sample_event()
    e.update({"id": "ev_test0001", "version": 1})
    return e


def test_duplicate_guest_ids_rejected():
    e = ev()
    e["guests"][1]["id"] = e["guests"][0]["id"]
    with pytest.raises(service.BadRequest, match="share the id"):
        service.validate_event(e)


def test_near_rule_needs_a_feature_and_rules_get_ids():
    e = ev()
    e["rules"].append({"type": "near", "who": [e["guests"][0]["id"]]})
    with pytest.raises(service.BadRequest, match="feature"):
        service.validate_event(e)
    e["rules"][-1]["feature"] = "stage"
    service.validate_event(e)
    ids = [r["id"] for r in e["rules"]]
    assert len(ids) == len(set(ids)) and all(ids) and e["rules"][-1]["text"]


def test_features_get_ids_and_seats_must_be_whole():
    e = ev()
    e["venue"]["features"].append({"type": "gate", "x": 0, "y": 5})
    service.validate_venue(e["venue"])
    assert e["venue"]["features"][-1]["id"]
    V.table_metrics(e["venue"])  # used to KeyError on 'id'
    e["venue"]["tables"][0]["seats"] = 10.5
    with pytest.raises(service.BadRequest, match="whole"):
        service.validate_venue(e["venue"])


def test_guest_name_must_be_text():
    e = ev()
    new, _ = changes.apply_change(e, {"add": {"household": {"label": "X"}, "guests": [{"name": 5}]}})
    with pytest.raises(service.BadRequest):
        service.validate_event(new)


def test_find_guest_never_guesses():
    e = ev()
    assert changes.find_guest(e, " ") is None
    with pytest.raises(ValueError, match="full name"):
        changes.find_guest(e, "Sharma")
    g = e["guests"][3]
    assert changes.find_guest(e, g["name"]) is g and changes.find_guest(e, g["id"]) is g


def test_heat_grid_is_bounded_on_a_huge_lawn():
    v = copy.deepcopy(ev()["venue"])
    v["width"] = v["height"] = 400
    t = time.time()
    g = V.heat_grid(v)
    assert g["nx"] * g["ny"] <= 14000 and time.time() - t < 10


def test_zero_visibility_is_fog():
    hours = [{"hour": h, "visibilityM": 0 if h == 23 else 9000, "tempC": 8, "feelsC": 7, "windKmh": 2,
              "windDir": 0} for h in range(17, 27)]
    assert weather.fog_warning(hours, 23) is not None
