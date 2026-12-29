import math
import httpx
from typing import Dict, Any, List


_OPEN_METEO_FEATURE_BONUS: Dict[str, float] = {
    "PPLC": 1000.0,   # National capital
    "PCLI": 900.0,    # Independent political entity / country
    "PCLS": 850.0,
    "PCLD": 800.0,
    "PPLA": 600.0,    # First-order admin seat / major city
    "ADM1": 350.0,    # State / province
    "PPLA2": 220.0,
    "PPLA3": 120.0,
}

_NOMINATIM_PREFERRED_TYPES = {
    "city": 3.0,
    "country": 3.0,
    "state": 2.2,
    "administrative": 2.0,
    "municipality": 1.6,
    "town": 1.2,
    "island": 1.0,
}

_NOMINATIM_PENALIZED_TYPES = {
    "village": -1.5,
    "hamlet": -2.0,
    "suburb": -1.8,
    "neighbourhood": -2.0,
    "locality": -1.5,
    "isolated_dwelling": -2.5,
}


def _score_open_meteo_candidate(item: Dict[str, Any], query: str) -> float:
    name = str(item.get("name") or "").strip().lower()
    q = query.strip().lower()
    feature_code = str(item.get("feature_code") or "").upper()
    population = float(item.get("population") or 0)

    exact_bonus = 500.0 if name == q else (200.0 if name.startswith(q) else 0.0)
    feature_bonus = _OPEN_METEO_FEATURE_BONUS.get(feature_code, 0.0)
    pop_score = math.log10(max(population, 0.0) + 1.0) * 180.0
    # Slight bonus for having an explicit population figure (> 0)
    has_pop_bonus = 120.0 if population > 0 else 0.0

    return exact_bonus + feature_bonus + pop_score + has_pop_bonus


def _geocode_nominatim(city_name: str) -> Dict[str, Any]:
    url = "https://nominatim.openstreetmap.org/search"
    params = {
        "q": city_name,
        "format": "jsonv2",
        "addressdetails": 1,
        "accept-language": "en",
        "limit": 5,
    }
    headers = {
        "User-Agent": "GoPlanTourPlanner/1.0 (https://github.com/satishkant-123/goplan)",
    }
    with httpx.Client(timeout=12.0, headers=headers) as client:
        res = client.get(url, params=params)
        res.raise_for_status()
        items = res.json() or []

    if not items:
        raise ValueError(f"City not found: {city_name}")

    def score_item(it: Dict[str, Any]) -> float:
        imp = float(it.get("importance") or 0.0) * 10.0
        place_type = str(it.get("type") or it.get("addresstype") or "").lower()
        type_adj = _NOMINATIM_PREFERRED_TYPES.get(
            place_type, _NOMINATIM_PENALIZED_TYPES.get(place_type, 0.0)
        )
        return imp + type_adj

    best = max(items, key=score_item)
    addr = best.get("address") or {}
    cc = str(addr.get("country_code") or "").upper()
    country = addr.get("country") or ""
    display = best.get("display_name") or city_name
    return {
        "name": best.get("name") or addr.get("city") or addr.get("town") or city_name,
        "display_name": display,
        "latitude": float(best["lat"]),
        "longitude": float(best["lon"]),
        "country": country,
        "country_code": cc,
        "admin1": addr.get("state") or "",
        "provider": "nominatim",
    }


_PROMINENT_FEATURE_CODES = {"PPLC", "PCLI", "PCLS", "PCLD", "PPLA", "ADM1"}


def get_coordinates(city_name: str) -> Dict[str, Any]:
    """
    Universal prominence-ranked geocoder (no India bias, no hardcoded cities):
    1. Open-Meteo geocoding (count=10, ranked by feature type + population + exact match).
       Accepted immediately if the best match is a prominent city/capital/country or has pop >= 25,000.
    2. Nominatim fallback (limit=5, accept-language=en, addressdetails=1, ranked by importance + place type)
       when Open-Meteo fails OR only returns obscure/unpopulated villages (e.g. alternate spellings like Dharamshala/Dharmsala).
    """
    q = city_name.strip()
    url = "https://geocoding-api.open-meteo.com/v1/search"
    params = {
        "name": q,
        "count": 10,
        "language": "en",
        "format": "json",
    }
    om_best = None
    try:
        with httpx.Client(timeout=10.0) as client:
            res = client.get(url, params=params)
            res.raise_for_status()
            results = res.json().get("results", [])

        if results:
            best = max(results, key=lambda r: _score_open_meteo_candidate(r, q))
            parts = [best.get("name"), best.get("admin1"), best.get("country")]
            best["display_name"] = ", ".join(p for p in parts if p)
            best["country_code"] = str(best.get("country_code") or "").upper()
            best["provider"] = "open-meteo"
            om_best = best

            feature_code = str(best.get("feature_code") or "").upper()
            pop = float(best.get("population") or 0)
            if feature_code in _PROMINENT_FEATURE_CODES or pop >= 25000:
                return best
    except Exception:
        pass

    # Fallback / disambiguation: Nominatim ranks by true global OSM importance & handles alternate spellings
    try:
        return _geocode_nominatim(q)
    except Exception:
        if om_best is not None:
            return om_best
        raise

def fetch_weather_forecast(
    city_name: str, start_date: str, days: int
) -> Dict[str, Any]:
    """
    Destination ke liye daily weather forecast (max/min temp, rain chance) nikalta hai.
    start_date format: 'YYYY-MM-DD'
    """
    coords = get_coordinates(city_name)

    url = "https://api.open-meteo.com/v1/forecast"
    params = {
        "latitude": coords["latitude"],
        "longitude": coords["longitude"],
        "daily": "temperature_2m_max,temperature_2m_min,precipitation_probability_max,weathercode",
        "timezone": "auto",
        "forecast_days": min(max(days, 1), 16),  # Open-Meteo free max 16 days
    }

    try:
        with httpx.Client(timeout=15.0) as client:
            res = client.get(url, params=params)
            res.raise_for_status()
            data = res.json()
    except Exception as e:
        return {
            "city": coords["name"],
            "country": coords.get("country", ""),
            "country_code": coords.get("country_code", ""),
            "coordinates": {
                "lat": coords["latitude"],
                "lon": coords["longitude"],
            },
            "error": str(e),
            "daily_forecast": [],
        }

    daily = data.get("daily", {})
    dates = daily.get("time", [])
    max_temps = daily.get("temperature_2m_max", [])
    min_temps = daily.get("temperature_2m_min", [])
    rain_probs = daily.get("precipitation_probability_max", [])

    forecast_list: List[Dict[str, Any]] = []
    for i in range(min(days, len(dates))):
        forecast_list.append(
            {
                "date": dates[i],
                "temp_max_c": max_temps[i] if i < len(max_temps) else None,
                "temp_min_c": min_temps[i] if i < len(min_temps) else None,
                "rain_probability_pct": rain_probs[i] if i < len(rain_probs) else 0,
            }
        )

    return {
        "city": coords["name"],
        "country": coords.get("country", ""),
        "country_code": coords.get("country_code", ""),
        "coordinates": {
            "lat": coords["latitude"],
            "lon": coords["longitude"],
        },
        "daily_forecast": forecast_list,
    }