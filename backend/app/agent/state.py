from typing import Any, Dict, List, Optional, TypedDict


class TripState(TypedDict):
    # User input
    origin: str
    destination: str
    start_date: str  # YYYY-MM-DD
    days: int
    budget_inr: int
    travelers: int
    preferences: Dict[str, Any]

    # Coordinates & geography
    origin_coords: Optional[Dict[str, float]]
    dest_coords: Optional[Dict[str, float]]
    origin_country: Optional[str]
    origin_country_code: Optional[str]
    dest_country: Optional[str]
    dest_country_code: Optional[str]
    is_international: bool
    is_domestic_india: bool
    road_available: bool
    straight_line_km: Optional[float]
    flight_estimate: Optional[Dict[str, Any]]

    # Tool outputs
    weather_data: Optional[Dict[str, Any]]
    packing_list: List[str]
    hotels: List[Dict[str, Any]]
    hotel_price_context: List[Dict[str, Any]]
    road_route: Optional[Dict[str, Any]]
    transport_links: Optional[Dict[str, str]]
    transport_context: List[Dict[str, Any]]

    # Cost & self-correction loop
    estimated_cost_breakdown: Dict[str, int]
    total_estimated_cost_inr: int
    budget_ok: bool
    retry_count: int
    budget_feedback: str

    # Final output & logs
    final_itinerary: Optional[Dict[str, Any]]
    logs: List[str]