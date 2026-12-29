import math
import httpx
from datetime import datetime
from typing import Any, Dict, List, Optional
from urllib.parse import quote_plus
from app.config import settings

MAX_PRACTICAL_ROAD_KM = 1500.0


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance between two coordinates in kilometers."""
    r = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = (
        math.sin(dphi / 2) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    )
    return 2 * r * math.asin(math.sqrt(a))


def is_india_country(country: Optional[str]) -> bool:
    """Checks whether a geocoded country name/code represents India."""
    if not country:
        return False
    norm = country.strip().lower()
    return norm in ("india", "in", "republic of india")


def is_domestic_india_route(
    origin_country: Optional[str],
    dest_country: Optional[str],
    straight_line_km: Optional[float] = None,
) -> bool:
    """Returns True only when both origin and destination are within India."""
    if origin_country and dest_country:
        return is_india_country(origin_country) and is_india_country(dest_country)
    # Fallback if geocoding missed country: only assume domestic if reasonably short
    if straight_line_km is not None and straight_line_km > 2500:
        return False
    return is_india_country(origin_country) and is_india_country(dest_country)


def estimate_round_trip_flight_per_person(
    distance_km: float,
    is_international: bool,
) -> Dict[str, Any]:
    """
    Distance/region tier ke basis par realistic round-trip economy flight fare (INR) per person return karta hai.
    """
    d = max(float(distance_km or 0), 100.0)

    if is_international:
        if d <= 1800:
            fare, duration = 18000, "2–3.5 hrs (each way)"
        elif d <= 3200:
            fare, duration = 28000, "3.5–5.5 hrs (each way)"
        elif d <= 5800:
            # India <-> East Asia (e.g., South Korea, Japan, Vietnam, Bali)
            fare, duration = 42500, "6–9 hrs (each way)"
        elif d <= 8500:
            # India <-> UK / Europe / Australia
            fare, duration = 68000, "9–12 hrs (each way)"
        else:
            # India <-> North / South America
            fare, duration = 105000, "14–19 hrs (each way)"
    else:
        if d <= 600:
            fare, duration = 6500, "1.5–2 hrs (each way)"
        elif d <= 1200:
            fare, duration = 9500, "2–2.5 hrs (each way)"
        elif d <= 2000:
            fare, duration = 12500, "2.5–3.5 hrs (each way)"
        else:
            fare, duration = 15500, "3.5–4.5 hrs (each way)"

    return {
        "fare_per_person_inr": fare,
        "duration": duration,
        "distance_km": round(d, 1),
    }


def get_road_route_summary(
    origin_lat: float,
    origin_lon: float,
    dest_lat: float,
    dest_lon: float,
    is_international: bool = False,
    max_road_km: float = MAX_PRACTICAL_ROAD_KM,
) -> Dict[str, Any]:
    """
    Exact road distance (km) aur driving duration nikalta hai.
    International routes, > max_road_km distance, ya ORS/OSRM failure par road_available=False return karta hai.
    """
    crow_km = round(haversine_km(origin_lat, origin_lon, dest_lat, dest_lon), 1)

    if is_international:
        return {
            "road_available": False,
            "is_international": True,
            "straight_line_km": crow_km,
            "reason": "International route — air travel required",
        }

    if crow_km > max_road_km:
        return {
            "road_available": False,
            "is_international": False,
            "straight_line_km": crow_km,
            "reason": f"Distance exceeds {int(max_road_km)} km practical road limit",
        }

    # 1. Try OpenRouteService (updated HeiGIT endpoint)
    if settings.ORS_API_KEY:
        ors_url = "https://api.heigit.org/openrouteservice/v2/directions/driving-car"
        headers = {
            "Authorization": settings.ORS_API_KEY,
            "Content-Type": "application/json",
        }
        body = {
            "coordinates": [
                [origin_lon, origin_lat],
                [dest_lon, dest_lat],
            ]
        }
        try:
            with httpx.Client(timeout=15.0) as client:
                res = client.post(ors_url, json=body, headers=headers)
                if res.status_code == 200:
                    summary = res.json()["routes"][0]["summary"]
                    dist_km = round(summary["distance"] / 1000, 1)
                    if dist_km > max_road_km:
                        return {
                            "road_available": False,
                            "is_international": False,
                            "straight_line_km": crow_km,
                            "reason": f"Road distance ({dist_km} km) exceeds {int(max_road_km)} km limit",
                        }
                    return {
                        "distance_km": dist_km,
                        "duration_hours": round(summary["duration"] / 3600, 2),
                        "provider": "openrouteservice",
                        "road_available": True,
                        "is_international": False,
                    }
        except Exception:
            pass

    # 2. Reliable Free Fallback: OSRM (No API key required)
    osrm_url = (
        f"https://router.project-osrm.org/route/v1/driving/"
        f"{origin_lon},{origin_lat};{dest_lon},{dest_lat}?overview=false"
    )
    try:
        with httpx.Client(timeout=15.0) as client:
            res = client.get(osrm_url)
            res.raise_for_status()
            route = res.json()["routes"][0]
            dist_km = round(route["distance"] / 1000, 1)
            if dist_km > max_road_km:
                return {
                    "road_available": False,
                    "is_international": False,
                    "straight_line_km": crow_km,
                    "reason": f"Road distance ({dist_km} km) exceeds {int(max_road_km)} km limit",
                }
            return {
                "distance_km": dist_km,
                "duration_hours": round(route["duration"] / 3600, 2),
                "provider": "osrm",
                "road_available": True,
                "is_international": False,
            }
    except Exception as e:
        return {
            "road_available": False,
            "is_international": False,
            "straight_line_km": crow_km,
            "error": str(e),
        }


def build_transport_booking_links(
    origin: str,
    destination: str,
    start_date: str,
    is_international: bool = False,
) -> dict:
    """
    Origin, destination aur start_date ke saath context-aware booking links generate karta hai.
    Indian domestic links sirf domestic India trips ke liye return hote hain.
    """
    o = quote_plus(origin.strip())
    d = quote_plus(destination.strip())

    # Date formatting for different platforms
    try:
        dt = datetime.strptime(start_date.strip(), "%Y-%m-%d")
        date_iso = dt.strftime("%Y-%m-%d")       # 2027-03-05
        date_dmy = dt.strftime("%d-%m-%Y")       # 05-03-2027
        date_dmony = dt.strftime("%d-%b-%Y")     # 05-Mar-2027
    except Exception:
        date_iso = start_date.strip()
        date_dmy = start_date.strip()
        date_dmony = start_date.strip()

    if is_international:
        return {
            "flights_google_url": (
                f"https://www.google.com/travel/flights?q=Flights+from+{o}+to+{d}+on+{date_iso}"
            ),
            "hotels_google_url": (
                f"https://www.google.com/travel/hotels/{d}?q=hotels+in+{d}&dates={date_iso}"
            ),
            "local_transit_url": (
                f"https://www.google.com/maps/search/?api=1&query=public+transit+in+{d}"
            ),
            "route_maps_url": (
                f"https://www.google.com/maps/dir/?api=1&origin={o}&destination={d}&travelmode=transit"
            ),
        }

    return {
        "trains_confirmtkt_url": (
            f"https://www.confirmtkt.com/rbooking-d/trains/from/{o}/to/{d}/{date_dmy}"
        ),
        "trains_irctc_url": "https://www.irctc.co.in/nget/train-search",
        "buses_redbus_url": (
            f"https://www.redbus.in/bus-tickets/{origin.strip().lower().replace(' ', '-')}"
            f"-to-{destination.strip().lower().replace(' ', '-')}?onward={date_dmony}"
        ),
        "buses_abhibus_url": (
            f"https://www.abhibus.com/bus-tickets/"
            f"{origin.strip().lower().replace(' ', '-')}-to-"
            f"{destination.strip().lower().replace(' ', '-')}/{date_dmy}"
        ),
        "flights_google_url": (
            f"https://www.google.com/travel/flights?q=Flights+from+{o}+to+{d}+on+{date_iso}"
        ),
        "hotels_google_url": (
            f"https://www.google.com/travel/hotels/{d}?q=hotels+in+{d}&dates={date_iso}"
        ),
        "route_maps_url": (
            f"https://www.google.com/maps/dir/?api=1&origin={o}&destination={d}&travelmode=driving"
        ),
    }


def search_transport_options(origin: str, destination: str) -> List[Dict[str, Any]]:
    """
    Tavily Search se train, bus, flight timings aur approx fare (INR) ka context nikalta hai.
    """
    if not settings.TAVILY_API_KEY:
        return []

    url = "https://api.tavily.com/search"
    payload = {
        "api_key": settings.TAVILY_API_KEY,
        "query": f"how to reach {destination} from {origin} flight train bus fare INR timings",
        "search_depth": "basic",
        "max_results": 5,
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
                    "snippet": r.get("content", "")[:280],
                }
                for r in results
            ]
    except Exception as e:
        print(f"[transport_tool] Tavily error: {e}")
        return []