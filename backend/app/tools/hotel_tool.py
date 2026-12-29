import httpx
from urllib.parse import quote_plus
from typing import Dict, Any, List
from app.config import settings


def _build_hotel_links(name: str, city: str, lat: float, lon: float) -> Dict[str, str]:
    """Hotel ke liye direct Google Maps aur Booking.com search redirect links banata hai."""
    query = quote_plus(f"{name} {city}")
    return {
        "map_url": f"https://www.google.com/maps/search/?api=1&query={lat},{lon}",
        "booking_url": f"https://www.booking.com/searchresults.html?ss={query}",
        "google_search_url": f"https://www.google.com/search?q={query}+price+booking",
    }


def fetch_nearby_hotels(
    city_name: str,
    lat: float,
    lon: float,
    radius_meters: int = 5000,
    limit: int = 8,
) -> List[Dict[str, Any]]:
    """
    OpenStreetMap Overpass API mirrors se destination ke aas-paas ke real hotels/hostels nikalta hai.
    """
    overpass_mirrors = [
        "https://overpass-api.de/api/interpreter",
        "https://lz4.overpass-api.de/api/interpreter",
        "https://overpass.kumi.systems/api/interpreter",
    ]
    headers = {
        "User-Agent": "GoPlanTourPlanner/1.0 (https://github.com/satishkant-123/goplan)",
        "Accept": "*/*",
    }
    query = f"""
    [out:json][timeout:15];
    (
      node["tourism"~"hotel|hostel|guest_house|motel"](around:{radius_meters},{lat},{lon});
      way["tourism"~"hotel|hostel|guest_house|motel"](around:{radius_meters},{lat},{lon});
    );
    out center {limit * 2};
    """

    hotels: List[Dict[str, Any]] = []
    seen_names = set()

    for overpass_url in overpass_mirrors:
        try:
            with httpx.Client(timeout=20.0, headers=headers) as client:
                res = client.get(overpass_url, params={"data": query})
                res.raise_for_status()
                elements = res.json().get("elements", [])

            for el in elements:
                tags = el.get("tags", {})
                name = tags.get("name")
                if not name or name.lower() in seen_names:
                    continue

                h_lat = el.get("lat") or el.get("center", {}).get("lat")
                h_lon = el.get("lon") or el.get("center", {}).get("lon")
                if not h_lat or not h_lon:
                    continue

                seen_names.add(name.lower())
                hotel_type = tags.get("tourism", "hotel").replace("_", " ").title()
                links = _build_hotel_links(name, city_name, h_lat, h_lon)

                hotels.append(
                    {
                        "name": name,
                        "type": hotel_type,
                        "coordinates": {"lat": h_lat, "lon": h_lon},
                        "website": tags.get("website") or tags.get("contact:website"),
                        "phone": tags.get("phone") or tags.get("contact:phone"),
                        "map_url": links["map_url"],
                        "booking_url": links["booking_url"],
                        "google_search_url": links["google_search_url"],
                    }
                )
                if len(hotels) >= limit:
                    break

            if hotels:
                return hotels

        except Exception as e:
            print(f"[hotel_tool] Mirror failed ({overpass_url}): {e}")

    return hotels

def search_hotel_price_context(city_name: str, budget_style: str = "budget") -> List[Dict[str, Any]]:
    """
    Tavily Search se city ke approx hotel price range (INR) aur popular stays fetch karta hai.
    """
    if not settings.TAVILY_API_KEY:
        return []

    url = "https://api.tavily.com/search"
    payload = {
        "api_key": settings.TAVILY_API_KEY,
        "query": f"best {budget_style} hotels and hostels in {city_name} India price per night INR",
        "search_depth": "basic",
        "max_results": 4,
    }

    try:
        with httpx.Client(timeout=15.0) as client:
            res = client.post(url, json=payload)
            res.raise_for_status()
            results = res.json().get("results", [])
            return [
                {
                    "title": r.get("title"),
                    "url": r.get("url"),
                    "snippet": r.get("content", "")[:250],
                }
                for r in results
            ]
    except Exception as e:
        print(f"[hotel_tool] Tavily error: {e}")
        return []