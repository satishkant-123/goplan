import httpx
from urllib.parse import quote_plus
from typing import Dict, Any, List
from app.config import settings
from datetime import datetime
from urllib.parse import quote_plus


def get_road_route_summary(
    origin_lat: float,
    origin_lon: float,
    dest_lat: float,
    dest_lon: float,
) -> Dict[str, Any]:
    """
    Exact road distance (km) aur driving duration nikalta hai.
    Pehle OpenRouteService (HeiGIT) try karta hai, fallback ke liye free OSRM use karta hai.
    """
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
                    return {
                        "distance_km": round(summary["distance"] / 1000, 1),
                        "duration_hours": round(summary["duration"] / 3600, 2),
                        "provider": "openrouteservice",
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
            return {
                "distance_km": round(route["distance"] / 1000, 1),
                "duration_hours": round(route["duration"] / 3600, 2),
                "provider": "osrm",
            }
    except Exception as e:
        return {"error": str(e)}


def build_transport_booking_links(origin: str, destination: str, start_date: str) -> dict:
    """
    Origin, destination aur start_date ke saath reliable booking links generate karta hai.
    start_date expected format: 'YYYY-MM-DD'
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