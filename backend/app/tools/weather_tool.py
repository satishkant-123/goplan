import httpx
from typing import Dict, Any, List


def get_coordinates(city_name: str) -> Dict[str, Any]:
    url = "https://geocoding-api.open-meteo.com/v1/search"
    params = {
        "name": city_name,
        "count": 10,
        "language": "en",
        "format": "json",
    }
    with httpx.Client(timeout=10.0) as client:
        res = client.get(url, params=params)
        res.raise_for_status()
        results = res.json().get("results", [])

    if not results:
        raise ValueError(f"City not found: {city_name}")

    # Prefer Indian results and pick the most populous/prominent match
    india_results = [r for r in results if r.get("country") == "India"]
    candidates = india_results if india_results else results
    best = max(candidates, key=lambda r: r.get("population") or 0)
    return best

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
        "country": coords["country"],
        "coordinates": {
            "lat": coords["latitude"],
            "lon": coords["longitude"],
        },
        "daily_forecast": forecast_list,
    }