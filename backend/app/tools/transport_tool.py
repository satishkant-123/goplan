import math
import httpx
from datetime import datetime
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import quote_plus
from app.config import settings

MAX_PRACTICAL_ROAD_KM = 1500.0
DOMESTIC_FLIGHT_MIN_KM = 350.0

COUNTRY_ALIASES: Dict[str, Tuple[str, str]] = {
    "india": ("IN", "India"),
    "in": ("IN", "India"),
    "republic of india": ("IN", "India"),
    "uae": ("AE", "United Arab Emirates"),
    "u.a.e.": ("AE", "United Arab Emirates"),
    "united arab emirates": ("AE", "United Arab Emirates"),
    "ae": ("AE", "United Arab Emirates"),
    "uk": ("GB", "United Kingdom"),
    "u.k.": ("GB", "United Kingdom"),
    "united kingdom": ("GB", "United Kingdom"),
    "great britain": ("GB", "United Kingdom"),
    "england": ("GB", "United Kingdom"),
    "scotland": ("GB", "United Kingdom"),
    "wales": ("GB", "United Kingdom"),
    "gb": ("GB", "United Kingdom"),
    "usa": ("US", "United States"),
    "u.s.a.": ("US", "United States"),
    "us": ("US", "United States"),
    "u.s.": ("US", "United States"),
    "united states": ("US", "United States"),
    "united states of america": ("US", "United States"),
    "south korea": ("KR", "South Korea"),
    "republic of korea": ("KR", "South Korea"),
    "korea": ("KR", "South Korea"),
    "kr": ("KR", "South Korea"),
    "japan": ("JP", "Japan"),
    "jp": ("JP", "Japan"),
    "france": ("FR", "France"),
    "fr": ("FR", "France"),
    "germany": ("DE", "Germany"),
    "de": ("DE", "Germany"),
    "italy": ("IT", "Italy"),
    "it": ("IT", "Italy"),
    "spain": ("ES", "Spain"),
    "es": ("ES", "Spain"),
    "switzerland": ("CH", "Switzerland"),
    "ch": ("CH", "Switzerland"),
    "netherlands": ("NL", "Netherlands"),
    "nl": ("NL", "Netherlands"),
    "thailand": ("TH", "Thailand"),
    "th": ("TH", "Thailand"),
    "singapore": ("SG", "Singapore"),
    "sg": ("SG", "Singapore"),
    "indonesia": ("ID", "Indonesia"),
    "id": ("ID", "Indonesia"),
    "vietnam": ("VN", "Vietnam"),
    "vn": ("VN", "Vietnam"),
    "malaysia": ("MY", "Malaysia"),
    "my": ("MY", "Malaysia"),
    "nepal": ("NP", "Nepal"),
    "np": ("NP", "Nepal"),
    "sri lanka": ("LK", "Sri Lanka"),
    "lk": ("LK", "Sri Lanka"),
    "maldives": ("MV", "Maldives"),
    "mv": ("MV", "Maldives"),
    "australia": ("AU", "Australia"),
    "au": ("AU", "Australia"),
    "canada": ("CA", "Canada"),
    "ca": ("CA", "Canada"),
    "russia": ("RU", "Russia"),
    "russian federation": ("RU", "Russia"),
    "ru": ("RU", "Russia"),
}

FLIGHT_STYLE_MULTIPLIERS: Dict[str, float] = {
    "budget": 1.0,
    "mid-range": 1.25,
    "luxury": 1.8,
}


def _round_nearest_500(amount: float) -> int:
    return int(round(amount / 500.0) * 500)


def normalize_style(style: Optional[str]) -> str:
    """Normalizes free-form travel style labels to 'budget' | 'mid-range' | 'luxury'."""
    s = (style or "budget").strip().lower()
    if s in ("luxury", "premium", "high-end", "high end", "first class"):
        return "luxury"
    if s in ("moderate", "mid", "mid-range", "midrange", "mid range", "comfort", "standard"):
        return "mid-range"
    return "budget"


def normalize_country(
    country: Optional[str],
    country_code: Optional[str] = None,
) -> Tuple[str, str]:
    """
    Returns (canonical_code_or_key, canonical_display_name).
    Never silently defaults an unknown destination to India.
    """
    if country_code and len(country_code.strip()) == 2:
        code = country_code.strip().upper()
        # Lookup canonical name from aliases if available
        for alias_code, alias_name in COUNTRY_ALIASES.values():
            if alias_code == code:
                return (code, alias_name)
        return (code, (country or code).strip())

    if country:
        norm = country.strip().lower()
        if norm in COUNTRY_ALIASES:
            return COUNTRY_ALIASES[norm]
        return (norm.upper(), country.strip())

    return ("", "")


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


def is_india_country(country: Optional[str], country_code: Optional[str] = None) -> bool:
    """Checks whether a geocoded country name/code represents India."""
    code, _ = normalize_country(country, country_code)
    return code == "IN"


def is_international_route(
    origin_country: Optional[str],
    dest_country: Optional[str],
    origin_country_code: Optional[str] = None,
    dest_country_code: Optional[str] = None,
    straight_line_km: Optional[float] = None,
) -> bool:
    """
    Strictly returns origin_country != dest_country using canonical ISO-2 / alias matching.
    Never silently assumes an unknown destination is domestic.
    """
    o_code, _ = normalize_country(origin_country, origin_country_code)
    d_code, _ = normalize_country(dest_country, dest_country_code)
    if o_code and d_code:
        return o_code != d_code
    if straight_line_km is not None and straight_line_km > MAX_PRACTICAL_ROAD_KM:
        return True
    return True


def is_domestic_india_route(
    origin_country: Optional[str],
    dest_country: Optional[str],
    straight_line_km: Optional[float] = None,
    origin_country_code: Optional[str] = None,
    dest_country_code: Optional[str] = None,
) -> bool:
    """Returns True strictly when both origin and destination are verified to be in India."""
    o_code, _ = normalize_country(origin_country, origin_country_code)
    d_code, _ = normalize_country(dest_country, dest_country_code)
    return o_code == "IN" and d_code == "IN"


def _estimate_flight_duration(distance_km: float) -> str:
    """Approximates one-way flight duration string from Haversine distance."""
    hours = max(distance_km / 750.0 + 1.0, 1.2)
    low = max(1, int(math.floor(hours * 2) / 2))
    high = low + (1 if hours < 5 else 2)
    if hours < 3:
        return f"{round(hours, 1)}–{round(hours + 0.5, 1)} hrs (each way)"
    return f"{low}–{high} hrs (each way)"


def estimate_round_trip_flight_per_person(
    distance_km: float,
    is_international: bool,
    style: str = "budget",
) -> Dict[str, Any]:
    """
    Universal continuous Haversine distance-based round-trip economy flight formula (INR/person),
    scaled by travel style multiplier and rounded to nearest ₹500.
    """
    d = max(float(distance_km or 0), 100.0)
    canon_style = normalize_style(style)
    multiplier = FLIGHT_STYLE_MULTIPLIERS[canon_style]

    if is_international:
        base_raw = max(18000.0, 12000.0 + 7.0 * d)
    elif d >= DOMESTIC_FLIGHT_MIN_KM:
        base_raw = max(6000.0, 4000.0 + 4.5 * d)
    else:
        base_raw = 6000.0

    base_pp = _round_nearest_500(base_raw)
    fare_pp = _round_nearest_500(base_pp * multiplier)

    return {
        "fare_per_person_inr": fare_pp,
        "base_economy_per_person_inr": base_pp,
        "style": canon_style,
        "style_multiplier": multiplier,
        "duration": _estimate_flight_duration(d),
        "distance_km": round(d, 1),
        "straight_line_km": round(d, 1),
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
    International routes, > max_road_km distance, ya ORS/OSRM failure par road_available=False return karta hai
    aur koi fake distance_km / duration_hours nahi banata.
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
                        "straight_line_km": crow_km,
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
                "straight_line_km": crow_km,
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
    is_domestic_india: Optional[bool] = None,
) -> dict:
    """
    Context-aware booking links:
    - Indian domestic links (IRCTC, Confirmtkt, RedBus, AbhiBus) SIRF domestic India routes ke liye.
    - Baaki sab international / non-India routes ke liye sirf Flights, Hotels, Local Transit, aur Route Maps.
    """
    o = quote_plus(origin.strip())
    d = quote_plus(destination.strip())

    try:
        dt = datetime.strptime(start_date.strip(), "%Y-%m-%d")
        date_iso = dt.strftime("%Y-%m-%d")
        date_dmy = dt.strftime("%d-%m-%Y")
        date_dmony = dt.strftime("%d-%b-%Y")
    except Exception:
        date_iso = start_date.strip()
        date_dmy = start_date.strip()
        date_dmony = start_date.strip()

    show_india_links = (
        bool(is_domestic_india)
        if is_domestic_india is not None
        else (not is_international)
    )

    if is_international or not show_india_links:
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