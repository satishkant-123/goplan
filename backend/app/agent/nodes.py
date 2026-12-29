import json
import re
import time
from typing import Any, Dict, List, Optional
from google import genai
from google.genai import types

from app.config import settings
from app.agent.state import TripState
from app.tools.weather_tool import fetch_weather_forecast, get_coordinates
from app.tools.hotel_tool import fetch_nearby_hotels, search_hotel_price_context
from app.tools.transport_tool import (
    get_road_route_summary,
    build_transport_booking_links,
    search_transport_options,
    haversine_km,
    normalize_country,
    normalize_style,
    is_international_route,
    is_domestic_india_route,
    estimate_round_trip_flight_per_person,
    DOMESTIC_FLIGHT_MIN_KM,
)

# Per-person baseline ground rates in INR: (stay_per_night, food_per_day, local_travel_per_day)
GROUND_RATES_PER_PERSON_INR: Dict[tuple[str, str], tuple[int, int, int]] = {
    ("domestic", "budget"): (1200, 600, 450),
    ("domestic", "mid-range"): (2500, 1100, 800),
    ("domestic", "luxury"): (6000, 2200, 1600),
    ("international", "budget"): (3200, 1400, 800),
    ("international", "mid-range"): (6500, 2600, 1500),
    ("international", "luxury"): (14000, 5000, 3000),
}

SURFACE_STYLE_MULTIPLIERS: Dict[str, float] = {
    "budget": 1.0,
    "mid-range": 1.35,
    "luxury": 1.85,
}

client = genai.Client(api_key=settings.GEMINI_API_KEY)

# Fast-to-strong active model candidates from your Gemini API account
MODEL_CANDIDATES = [
    "gemini-flash-lite-latest",
    "gemini-3.5-flash-lite",
    "gemini-3.8-flash",
    "gemini-3.5-flash",
    "gemini-flash-latest",
]

# Approximate per-person market rates in INR for common activities
ACTIVITY_COSTS_PER_PERSON_INR = {
    "paragliding": 2800,
    "river rafting": 1200,
    "rafting": 1200,
    "bungee": 3500,
    "bungee jumping": 3500,
    "scuba": 3500,
    "snorkeling": 1500,
    "skiing": 2500,
    "snowboarding": 3000,
    "hot air balloon": 4500,
    "zipline": 1200,
    "zip lining": 1200,
    "kayaking": 800,
    "parasailing": 1500,
    "jet ski": 1000,
    "trekking": 1000,
    "camping": 1500,
    "safari": 2000,
    "boating": 500,
    "scooty": 500,
    "bike rental": 800,
}


def _estimate_activities_cost(interests: List[str], travelers: int) -> tuple[int, List[str]]:
    """Interests list se paid/adventure activities detect karke total approx cost (INR) return karta hai."""
    matched_cost = 0
    matched_activities: List[str] = []
    seen = set()

    for raw in interests or []:
        text = raw.lower().strip()
        for keyword, cost_per_person in ACTIVITY_COSTS_PER_PERSON_INR.items():
            if keyword in text and keyword not in seen:
                if keyword == "rafting" and "river rafting" in seen:
                    continue
                if keyword == "bungee" and "bungee jumping" in seen:
                    continue
                seen.add(keyword)
                matched_cost += cost_per_person * travelers
                matched_activities.append(f"{keyword.title()} (~₹{cost_per_person}/person)")

    return matched_cost, matched_activities


def _call_gemini_json(prompt: str, max_retries: int = 0) -> Dict[str, Any]:
    """Fast auto-fallback Gemini JSON caller: error/busy hone par bina delay ke next model try karta hai."""
    last_error = None

    for model_name in MODEL_CANDIDATES:
        for attempt in range(max_retries + 1):
            try:
                res = client.models.generate_content(
                    model=model_name,
                    contents=prompt,
                    config=types.GenerateContentConfig(
                        response_mime_type="application/json",
                        temperature=0.3,
                    ),
                )
                text = (res.text or "{}").strip()
                text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.IGNORECASE).strip()

                try:
                    return json.loads(text)
                except json.JSONDecodeError:
                    match = re.search(r"\{.*\}", text, re.DOTALL)
                    if match:
                        cleaned = re.sub(r",\s*([}\]])", r"\1", match.group(0))
                        return json.loads(cleaned)
                    raise
            except Exception as e:
                last_error = e
                err_str = str(e)
                print(f"[Gemini] {model_name} failed (attempt {attempt + 1}): {err_str[:120]}")
                if any(code in err_str for code in ("404", "NOT_FOUND", "429", "RESOURCE_EXHAUSTED")):
                    break  # immediately try next model
                time.sleep(0.5)

    print(f"[Gemini] All models failed ({last_error}). Using deterministic fallback.")
    return {}


def _is_intercity_flight_stop(
    stop: Dict[str, Any],
    origin: str,
    destination: str,
    is_first_or_last_day: bool,
    one_way_flight_per_person: int,
) -> bool:
    """
    Detects outbound/return intercity or international flight stops so they are
    classified under Transport rather than Activities. Excludes cheap local airport cabs/transfers.
    """
    text = f"{stop.get('place', '')} {stop.get('activity', '')} {stop.get('travel_from_prev', '')}".lower()
    cost = int(stop.get("approx_cost_inr") or 0)
    origin_l = (origin or "").strip().lower()
    dest_l = (destination or "").strip().lower()

    is_local_transfer = bool(
        re.search(r"\b(cab|taxi|uber|ola|auto|rickshaw|shuttle|metro|subway|train to airport|airport express|transfer to hotel|transfer to airport)\b", text)
    )
    has_explicit_flight = bool(
        re.search(r"\b(flight|airline|airfare|boarding|fly to|fly back|outbound flight|return flight|international flight|domestic flight)\b", text)
    )
    is_return_leg = is_first_or_last_day and (
        (origin_l and f"return to {origin_l}" in text)
        or (origin_l and f"depart for {origin_l}" in text)
        or (origin_l and f"back to {origin_l}" in text)
        or (origin_l and f"to {origin_l}" in text and "departure" in text)
        or (dest_l and f"arrive in {dest_l}" in text and has_explicit_flight)
    )

    if is_local_transfer and not has_explicit_flight and cost < max(one_way_flight_per_person * 0.5, 5000):
        return False
    if has_explicit_flight and is_local_transfer and cost < max(one_way_flight_per_person * 0.4, 4000):
        return False
    if has_explicit_flight or is_return_leg:
        return True
    # Catch high-cost unnamed return/departure legs on Day 1 or Day N
    if (
        is_first_or_last_day
        and one_way_flight_per_person > 0
        and cost >= one_way_flight_per_person * 0.7
        and re.search(r"\b(airport|departure|return|terminal|immigration|check-in for)\b", text)
    ):
        return True
    return False


# ---------------------------------------------------------
# NODE 1: Supervisor / Intake Node
# ---------------------------------------------------------
def intake_node(state: TripState) -> Dict[str, Any]:
    logs = list(state.get("logs", []))
    logs.append(
        f"[Intake] Starting plan: {state['origin']} -> {state['destination']} "
        f"({state['days']} days, {state['travelers']} travelers, ₹{state['budget_inr']})"
    )

    origin_coords = None
    dest_coords = None
    origin_country = None
    origin_country_code = None
    dest_country = None
    dest_country_code = None
    try:
        o = get_coordinates(state["origin"])
        origin_coords = {"lat": o["latitude"], "lon": o["longitude"]}
        origin_country_code, origin_country = normalize_country(
            o.get("country"), o.get("country_code")
        )
        logs.append(
            f"[Intake] Origin resolved: {o.get('display_name', o.get('name'))} "
            f"({o['latitude']:.4f}, {o['longitude']:.4f}) [{origin_country}, {origin_country_code}]"
        )
    except Exception as e:
        logs.append(f"[Intake] Origin coords warning: {e}")

    try:
        d = get_coordinates(state["destination"])
        dest_coords = {"lat": d["latitude"], "lon": d["longitude"]}
        dest_country_code, dest_country = normalize_country(
            d.get("country"), d.get("country_code")
        )
        logs.append(
            f"[Intake] Destination resolved: {d.get('display_name', d.get('name'))} "
            f"({d['latitude']:.4f}, {d['longitude']:.4f}) [{dest_country}, {dest_country_code}]"
        )
    except Exception as e:
        logs.append(f"[Intake] Destination coords warning: {e}")

    return {
        "origin_coords": origin_coords,
        "dest_coords": dest_coords,
        "origin_country": origin_country or None,
        "origin_country_code": origin_country_code or None,
        "dest_country": dest_country or None,
        "dest_country_code": dest_country_code or None,
        "retry_count": state.get("retry_count", 0),
        "budget_feedback": state.get("budget_feedback", ""),
        "logs": logs,
    }


# ---------------------------------------------------------
# NODE 2: Weather & Packing Agent (Open-Meteo + Gemini)
# ---------------------------------------------------------
def weather_node(state: TripState) -> Dict[str, Any]:
    logs = list(state.get("logs", []))
    weather = fetch_weather_forecast(
        state["destination"], state["start_date"], state["days"]
    )

    prompt = f"""
    Given this weather forecast for {state['destination']} ({state['days']} days):
    {json.dumps(weather.get('daily_forecast', []))}
    Return JSON with key "packing_list": a concise list of 6-8 practical packing items for Indian travelers.
    """
    ai_data = _call_gemini_json(prompt)
    packing_list = ai_data.get(
        "packing_list",
        [
            "Comfortable walking shoes",
            "Light jacket or windcheater",
            "Power bank & charging cables",
            "Reusable water bottle",
            "Sunglasses & sunscreen",
            "Basic first-aid & personal medicines",
            "Valid Govt ID & booking copies",
        ],
    )

    logs.append(f"[Weather] Fetched forecast & {len(packing_list)} packing items.")
    return {
        "weather_data": weather,
        "packing_list": packing_list,
        "logs": logs,
    }


# ---------------------------------------------------------
# NODE 3: Hotels Finder Agent (Overpass + Tavily)
# ---------------------------------------------------------
def hotels_node(state: TripState) -> Dict[str, Any]:
    logs = list(state.get("logs", []))
    dest_coords = state.get("dest_coords") or {"lat": 32.219, "lon": 76.323}
    style = state.get("preferences", {}).get("style", "budget")

    if state.get("retry_count", 0) > 0:
        style = "budget hostel homestay"

    hotels = fetch_nearby_hotels(
        state["destination"],
        dest_coords["lat"],
        dest_coords["lon"],
        radius_meters=5000,
        limit=6,
    )
    price_context = search_hotel_price_context(state["destination"], budget_style=style)

    logs.append(f"[Hotels] Found {len(hotels)} nearby stays (style: {style}).")
    return {
        "hotels": hotels,
        "hotel_price_context": price_context,
        "logs": logs,
    }


# ---------------------------------------------------------
# NODE 4: Transport & Route Agent (Universal Geography + Distance Flight Pricing)
# ---------------------------------------------------------
def transport_node(state: TripState) -> Dict[str, Any]:
    logs = list(state.get("logs", []))
    o = state.get("origin_coords")
    d = state.get("dest_coords")
    travelers = max(state.get("travelers", 1), 1)
    style = normalize_style(state.get("preferences", {}).get("style"))

    origin_country = state.get("origin_country")
    origin_country_code = state.get("origin_country_code")
    dest_country = state.get("dest_country") or (state.get("weather_data") or {}).get("country")
    dest_country_code = state.get("dest_country_code") or (state.get("weather_data") or {}).get("country_code")

    straight_line_km: Optional[float] = None
    if o and d:
        straight_line_km = round(haversine_km(o["lat"], o["lon"], d["lat"], d["lon"]), 1)

    is_international = is_international_route(
        origin_country,
        dest_country,
        origin_country_code=origin_country_code,
        dest_country_code=dest_country_code,
        straight_line_km=straight_line_km,
    )
    is_domestic_india = is_domestic_india_route(
        origin_country,
        dest_country,
        straight_line_km=straight_line_km,
        origin_country_code=origin_country_code,
        dest_country_code=dest_country_code,
    )

    road_route: Dict[str, Any] = {
        "road_available": False,
        "is_international": is_international,
        "straight_line_km": straight_line_km,
        "error": "Coordinates missing",
    }
    if o and d:
        road_route = get_road_route_summary(
            o["lat"],
            o["lon"],
            d["lat"],
            d["lon"],
            is_international=is_international,
        )

    road_available = bool(road_route.get("road_available", False))
    road_route["road_available"] = road_available
    road_route["is_international"] = is_international

    flight_tier = estimate_round_trip_flight_per_person(
        straight_line_km if straight_line_km is not None else 0.0,
        is_international=is_international,
        style=style,
    )
    group_flight_total = flight_tier["fare_per_person_inr"] * travelers
    flight_estimate = {
        **flight_tier,
        "group_total_inr": group_flight_total,
        "group_round_trip_inr": group_flight_total,
        "travelers": travelers,
        "is_international": is_international,
    }

    links = build_transport_booking_links(
        state["origin"],
        state["destination"],
        state["start_date"],
        is_international=is_international,
        is_domestic_india=is_domestic_india,
    )
    context = search_transport_options(state["origin"], state["destination"])

    if road_available:
        logs.append(
            f"[Transport] Domestic road route ({straight_line_km} km straight-line): "
            f"{road_route.get('distance_km')} km via {road_route.get('provider')}."
        )
    else:
        logs.append(
            f"[Transport] Road unavailable (international={is_international}, "
            f"straight_line_km={straight_line_km}, reason={road_route.get('reason') or road_route.get('error')}). "
            f"Primary mode: Flight (₹{flight_estimate['fare_per_person_inr']}/person [{style}], "
            f"₹{group_flight_total} round-trip group total)."
        )

    return {
        "road_route": road_route,
        "road_available": road_available,
        "is_international": is_international,
        "is_domestic_india": is_domestic_india,
        "straight_line_km": straight_line_km,
        "flight_estimate": flight_estimate,
        "transport_links": links,
        "transport_context": context,
        "logs": logs,
    }


# ---------------------------------------------------------
# NODE 5: Deterministic Budget Verifier Loop (Python)
# ---------------------------------------------------------
def budget_verifier_node(state: TripState) -> Dict[str, Any]:
    logs = list(state.get("logs", []))
    days = max(state["days"], 1)
    travelers = max(state["travelers"], 1)
    budget = state["budget_inr"]
    retry = state.get("retry_count", 0)
    interests = state.get("preferences", {}).get("interests", [])
    canon_style = normalize_style(state.get("preferences", {}).get("style"))
    is_international = bool(state.get("is_international", False))
    road_available = bool(state.get("road_available", False))
    straight_line_km = float(state.get("straight_line_km") or 0.0)
    flight_estimate = state.get("flight_estimate") or {}

    scope = "international" if is_international else "domestic"
    base_stay_pp, base_food_pp, base_local_pp = GROUND_RATES_PER_PERSON_INR[
        (scope, canon_style)
    ]

    # On budget retry, gently step down ground stays/dining only — never cut flight fares
    ground_factor = 0.85 if retry > 0 else 1.0
    stay_per_person_night = int(round((base_stay_pp * ground_factor) / 50.0) * 50)
    food_per_person_day = int(round((base_food_pp * ground_factor) / 50.0) * 50)
    local_travel_per_person_day = int(round((base_local_pp * ground_factor) / 50.0) * 50)

    # Immutable primary transport cost computed in Python
    if is_international or not road_available:
        transport_total = int(
            flight_estimate.get("group_total_inr")
            or flight_estimate.get("group_round_trip_inr")
            or 0
        )
    elif canon_style == "luxury" and straight_line_km >= DOMESTIC_FLIGHT_MIN_KM:
        transport_total = int(
            flight_estimate.get("group_total_inr")
            or flight_estimate.get("group_round_trip_inr")
            or 0
        )
    else:
        # Distance-based domestic surface round-trip (Train / AC Bus) per person
        surface_mult = SURFACE_STYLE_MULTIPLIERS[canon_style]
        surface_base_pp = max(1200.0, straight_line_km * 4.0)
        surface_pp = int(round((surface_base_pp * surface_mult) / 100.0) * 100)
        transport_total = surface_pp * travelers

    activities_total, matched_activities = _estimate_activities_cost(interests, travelers)

    breakdown = {
        "stay_inr": stay_per_person_night * max(days - 1, 1) * travelers,
        "transport_inr": transport_total,
        "food_inr": food_per_person_day * days * travelers,
        "local_travel_inr": local_travel_per_person_day * days * travelers,
        "activities_inr": activities_total,
    }
    total = sum(breakdown.values())
    budget_ok = total <= budget

    activities_note = (
        f" Includes requested activities: {', '.join(matched_activities)}."
        if matched_activities
        else ""
    )

    if budget_ok:
        feedback = f"Budget OK: ₹{total} <= ₹{budget}.{activities_note}"
        logs.append(f"[BudgetVerifier] PASS — {feedback}")
    else:
        diff = total - budget
        switch_note = (
            "Trimmed ground stay/dining estimates while keeping realistic round-trip flights intact."
            if is_international or not road_available
            else "Switched to more economical stays, transit, and dining."
        )
        feedback = (
            f"Over budget by ₹{diff} (Estimated ₹{total} vs Budget ₹{budget}). "
            f"{switch_note}{activities_note}"
        )
        retry += 1
        logs.append(f"[BudgetVerifier] FAIL (Attempt {retry}/2) — {feedback}")

    return {
        "estimated_cost_breakdown": breakdown,
        "total_estimated_cost_inr": total,
        "budget_ok": budget_ok,
        "retry_count": retry,
        "budget_feedback": feedback,
        "logs": logs,
    }


# ---------------------------------------------------------
# NODE 6: Final Itinerary Writer Agent (Gemini + Fallback)
# ---------------------------------------------------------
def itinerary_writer_node(state: TripState) -> Dict[str, Any]:
    logs = list(state.get("logs", []))
    interests = state.get("preferences", {}).get("interests", [])
    canon_style = normalize_style(state.get("preferences", {}).get("style"))
    travelers = max(state.get("travelers", 1), 1)
    days_count = max(state.get("days", 1), 1)
    is_international = bool(state.get("is_international", False))
    road_available = bool(state.get("road_available", False))
    straight_line_km = float(state.get("straight_line_km") or 0.0)
    flight_estimate = state.get("flight_estimate") or {}
    flight_per_person = int(flight_estimate.get("fare_per_person_inr") or 0)
    flight_group_total = int(
        flight_estimate.get("group_total_inr")
        or flight_estimate.get("group_round_trip_inr")
        or (flight_per_person * travelers)
    )
    flight_duration = flight_estimate.get("duration") or "6–9 hrs (each way)"
    use_flight_only = is_international or not road_available

    # Single source of truth for transport_inr (immutable for flight routes)
    verified_transport_total = (
        flight_group_total
        if use_flight_only
        else int((state.get("estimated_cost_breakdown") or {}).get("transport_inr") or 0)
    )

    mode_instruction = (
        f"IMPORTANT: This is a {'long-distance/international' if is_international else 'long-distance (>1500 km)'} route where road travel is NOT available. "
        f"ONLY include 'Flight' in `transport_comparison` with `approx_fare_inr`: {verified_transport_total} (round-trip group total for {travelers} travelers, {canon_style} style) and `duration`: '{flight_duration}'. "
        f"Do NOT include Train, Bus, or Road/Rental options, and NEVER write 'Not recommended' rows."
        if use_flight_only
        else "Include realistic domestic options (Flight | Train | Bus | Road/Rental) in `transport_comparison`."
    )

    prompt = f"""
    You are GoPlan's expert AI tour planner. Create a detailed, practical {state['days']}-day {canon_style} itinerary
    from {state['origin']} to {state['destination']} starting {state['start_date']} for {state['travelers']} travelers.

    Budget: ₹{state['budget_inr']}
    Verified Cost Breakdown (INR, TOTAL for all {state['travelers']} travelers): {json.dumps(state.get('estimated_cost_breakdown', {}))}
    Budget Note: {state.get('budget_feedback', '')}
    Preferences: {json.dumps(state.get('preferences', {}))}
    Requested Interests & Activities: {json.dumps(interests)}
    Road Route Summary: {json.dumps(state.get('road_route', {}))}
    Round-Trip Flight Estimate (group total for {travelers} travelers, {canon_style}): ₹{flight_group_total}
    Weather Forecast: {json.dumps((state.get('weather_data') or {}).get('daily_forecast', []))}
    Nearby Hotels: {json.dumps([h['name'] for h in state.get('hotels', [])[:5]])}

    Return STRICT JSON with this structure:
    {{
      "trip_title": "string",
      "summary": "string",
      "transport_comparison": [
        {{
          "mode": "Flight",
          "approx_fare_inr": 0,
          "duration": "string",
          "best_for": "string"
        }}
      ],
      "days": [
        {{
          "day_number": 1,
          "title": "string",
          "estimated_day_cost_inr": 0,
          "cost_breakdown": {{
            "stay_inr": 0,
            "food_inr": 0,
            "local_travel_inr": 0,
            "activities_inr": 0
          }},
          "stops": [
            {{
              "time": "10:00 AM - 12:30 PM",
              "place": "Exact spot name",
              "activity": "One concise sentence on what to do here",
              "travel_from_prev": "Start point / 15 min cab (~₹150)",
              "approx_cost_inr": 0
            }}
          ],
          "rain_backup": "string"
        }}
      ]
    }}

    Rules:
    - {mode_instruction}
    - Include 3 to 4 realistic, geographically clustered stops per day (no zigzagging).
    - All costs (`approx_cost_inr`, `cost_breakdown`, `estimated_day_cost_inr`) MUST strictly be the TOTAL for all {state['travelers']} travelers (not per person).
    - Do NOT include outbound or return flight airfare inside `cost_breakdown.activities_inr` or `stay_inr` — flights are tracked strictly under top-level Transport (₹{verified_transport_total} round-trip total). You may list Day 1 arrival/outbound flight and Day {state['days']} return flight stops with `approx_cost_inr: 0` or note the fare in the activity description.
    - If the user's interests include paid or adventure activities (such as paragliding, river rafting, bungee jumping, trekking, scuba, camping, zipline, scooty rental, etc.), schedule them as explicit timed stops with realistic market rates multiplied by {state['travelers']} travelers, and include that amount in that day's `cost_breakdown.activities_inr`.
    - WEATHER-AWARE SCHEDULING: Check `rain_probability_pct` in the Weather Forecast. Do NOT schedule outdoor adventure activities on any day where `rain_probability_pct > 50`—move them to a clearer day (<= 50% rain chance) and provide a practical indoor `rain_backup` for the rainy day.
    - Make sure `estimated_day_cost_inr` equals the sum of `stay_inr + food_inr + local_travel_inr + activities_inr`.
    - Include realistic local travel time/mode in `travel_from_prev`.
    - Ensure `days` contains exactly {state['days']} items.
    """

    final_itinerary = _call_gemini_json(prompt)

    # Zero-crash deterministic fallback if all Gemini models fail
    if not final_itinerary or not final_itinerary.get("days"):
        logs.append("[ItineraryWriter] Using deterministic fallback itinerary (Gemini unavailable).")
        cb_total = state.get("estimated_cost_breakdown", {})
        per_day_stay = int((cb_total.get("stay_inr", 0)) / max(days_count - 1, 1))
        per_day_food = int((cb_total.get("food_inr", 0)) / days_count)
        per_day_local = int((cb_total.get("local_travel_inr", 0)) / days_count)
        per_day_act = int((cb_total.get("activities_inr", 0)) / days_count)

        hotel_name = (state.get("hotels") or [{}])[0].get(
            "name", f"Central Stay in {state['destination']}"
        )
        fallback_days = []
        for d in range(1, days_count + 1):
            stay_cost = per_day_stay if d < days_count else 0
            day_total = stay_cost + per_day_food + per_day_local + per_day_act
            stops = []
            if d == 1 and use_flight_only:
                stops.append(
                    {
                        "time": "08:00 AM - 02:00 PM",
                        "place": f"Outbound Flight: {state['origin']} → {state['destination']}",
                        "activity": f"Round-trip {canon_style} airfare tracked under Transport (₹{verified_transport_total:,} group total).",
                        "travel_from_prev": f"Airport departure from {state['origin']}",
                        "approx_cost_inr": 0,
                    }
                )
            stops.extend(
                [
                    {
                        "time": "09:30 AM - 12:30 PM",
                        "place": f"{state['destination']} Main Sightseeing Area",
                        "activity": f"Morning exploration and scenic viewpoints around {state['destination']}.",
                        "travel_from_prev": f"From {hotel_name} / 15 min local transit",
                        "approx_cost_inr": per_day_act,
                    },
                    {
                        "time": "01:00 PM - 02:30 PM",
                        "place": f"Popular Local Cafe in {state['destination']}",
                        "activity": "Lunch and local cuisine break.",
                        "travel_from_prev": "10 min walk / local transit",
                        "approx_cost_inr": per_day_food,
                    },
                    {
                        "time": "04:00 PM - 06:30 PM",
                        "place": hotel_name if d == 1 else f"{state['destination']} Market & Sunset Point",
                        "activity": "Check-in and relax." if d == 1 else "Evening stroll, local market, and sunset views.",
                        "travel_from_prev": "15 min local cab/transit",
                        "approx_cost_inr": stay_cost if d == 1 else 0,
                    },
                ]
            )
            if d == days_count and use_flight_only:
                stops.append(
                    {
                        "time": "06:00 PM - 11:30 PM",
                        "place": f"Return Flight: {state['destination']} → {state['origin']}",
                        "activity": "Return flight included in top-level round-trip Transport cost.",
                        "travel_from_prev": "Local transit to airport",
                        "approx_cost_inr": 0,
                    }
                )
            fallback_days.append(
                {
                    "day_number": d,
                    "title": f"Explore {state['destination']} — Day {d}",
                    "estimated_day_cost_inr": day_total,
                    "cost_breakdown": {
                        "stay_inr": stay_cost,
                        "food_inr": per_day_food,
                        "local_travel_inr": per_day_local,
                        "activities_inr": per_day_act,
                    },
                    "stops": stops,
                    "rain_backup": f"Visit indoor cafes, local museum, or shopping arcade in {state['destination']}.",
                }
            )

        if use_flight_only:
            fallback_comparison = [
                {
                    "mode": "Flight",
                    "approx_fare_inr": verified_transport_total,
                    "duration": flight_duration,
                    "best_for": f"Round-trip {canon_style} air travel (all travelers)",
                }
            ]
        else:
            surface_dist = (state.get("road_route") or {}).get("distance_km") or straight_line_km
            train_pp = int(round(max(1200.0, surface_dist * 3.5) / 100.0) * 100)
            bus_pp = int(round(max(900.0, surface_dist * 2.8) / 100.0) * 100)
            road_group = int(round(max(2000.0, surface_dist * 12.0) / 100.0) * 100)
            road_hrs = (state.get("road_route") or {}).get("duration_hours")
            fallback_comparison = [
                {
                    "mode": "Flight",
                    "approx_fare_inr": flight_group_total,
                    "duration": flight_duration,
                    "best_for": "Fastest travel option",
                },
                {
                    "mode": "Train",
                    "approx_fare_inr": train_pp * travelers,
                    "duration": "Varies by train",
                    "best_for": "Budget & comfort",
                },
                {
                    "mode": "Bus",
                    "approx_fare_inr": bus_pp * travelers,
                    "duration": "Overnight direct",
                    "best_for": "Economical road option",
                },
                {
                    "mode": "Road/Rental",
                    "approx_fare_inr": road_group,
                    "duration": f"{road_hrs} hrs" if road_hrs else "By road",
                    "best_for": "Flexible group road trip",
                },
            ]

        final_itinerary = {
            "trip_title": f"{state['origin']} to {state['destination']} ({days_count}-Day Plan)",
            "summary": f"A balanced {days_count}-day {canon_style} itinerary for {travelers} travelers.",
            "transport_comparison": fallback_comparison,
            "days": fallback_days,
        }

    # 1. Sanitize transport_comparison strictly (never show Road/Train/Bus or "Not recommended" when unavailable)
    raw_comparison = final_itinerary.get("transport_comparison") or []
    filtered_comparison = [
        opt
        for opt in raw_comparison
        if "not recommended" not in str(opt.get("best_for", "")).lower()
        and "not applicable" not in str(opt.get("best_for", "")).lower()
        and "not recommended" not in str(opt.get("duration", "")).lower()
        and "not applicable" not in str(opt.get("duration", "")).lower()
    ]

    if use_flight_only:
        flight_only_opts = [
            opt
            for opt in filtered_comparison
            if "flight" in str(opt.get("mode", "")).lower()
            or "air" in str(opt.get("mode", "")).lower()
        ]
        if flight_only_opts:
            primary_opt = dict(flight_only_opts[0])
            primary_opt["mode"] = "Flight"
            primary_opt["approx_fare_inr"] = verified_transport_total
            if not primary_opt.get("duration"):
                primary_opt["duration"] = flight_duration
            primary_opt["best_for"] = (
                primary_opt.get("best_for")
                or f"Round-trip {canon_style} air travel (all travelers)"
            )
            final_itinerary["transport_comparison"] = [primary_opt]
        else:
            final_itinerary["transport_comparison"] = [
                {
                    "mode": "Flight",
                    "approx_fare_inr": verified_transport_total,
                    "duration": flight_duration,
                    "best_for": f"Round-trip {canon_style} air travel (all travelers)",
                }
            ]
    elif not road_available:
        final_itinerary["transport_comparison"] = [
            opt
            for opt in filtered_comparison
            if not any(
                bad in str(opt.get("mode", "")).lower()
                for bad in ("road", "rental", "car", "drive")
            )
        ]
    else:
        final_itinerary["transport_comparison"] = filtered_comparison

    # 2. Deterministic Python math reconciliation (flights strictly under Transport, never Activities)
    days_list = final_itinerary.get("days", [])
    one_way_flight_pp = int(flight_per_person / 2) if flight_per_person > 0 else 0
    total_stay = 0
    total_food = 0
    total_local = 0
    total_activities = 0

    for idx, day in enumerate(days_list):
        is_first_or_last = idx == 0 or idx == len(days_list) - 1
        cb = day.setdefault("cost_breakdown", {})
        stay = max(int(cb.get("stay_inr") or 0), 0)
        food = max(int(cb.get("food_inr") or 0), 0)
        local = max(int(cb.get("local_travel_inr") or 0), 0)
        activities = max(int(cb.get("activities_inr") or 0), 0)

        flight_stops_cost = 0
        non_flight_stops_sum = 0
        for s in day.get("stops", []):
            stop_cost = max(int(s.get("approx_cost_inr") or 0), 0)
            if _is_intercity_flight_stop(
                s,
                state["origin"],
                state["destination"],
                is_first_or_last,
                one_way_flight_pp,
            ):
                flight_stops_cost += stop_cost
            else:
                non_flight_stops_sum += stop_cost

        # Strip any intercity/international flight costs mistakenly placed into activities_inr
        if flight_stops_cost > 0 and activities >= flight_stops_cost:
            activities -= flight_stops_cost
        elif flight_stops_cost > 0 and activities > non_flight_stops_sum:
            activities = max(non_flight_stops_sum - food, 0) if non_flight_stops_sum > food else 0

        # Ensure paid non-flight stops aren't undercounted in activities_inr
        if non_flight_stops_sum > (activities + food + stay):
            activities = max(activities, non_flight_stops_sum - food - stay)

        cb["stay_inr"] = stay
        cb["food_inr"] = food
        cb["local_travel_inr"] = local
        cb["activities_inr"] = activities
        day["estimated_day_cost_inr"] = stay + food + local + activities

        total_stay += stay
        total_food += food
        total_local += local
        total_activities += activities

    # 3. Single source of truth top-level cost summary (flights counted strictly ONCE)
    final_breakdown = {
        "stay_inr": total_stay,
        "transport_inr": verified_transport_total,
        "food_inr": total_food,
        "local_travel_inr": total_local,
        "activities_inr": total_activities,
    }
    final_total = sum(final_breakdown.values())
    final_budget_ok = final_total <= state["budget_inr"]

    logs.append(
        f"[ItineraryWriter] Generated {len(days_list)}-day {canon_style} itinerary. "
        f"Reconciled total: ₹{final_total} (Transport: ₹{verified_transport_total}, "
        f"Budget OK: {final_budget_ok})."
    )

    return {
        "final_itinerary": final_itinerary,
        "estimated_cost_breakdown": final_breakdown,
        "total_estimated_cost_inr": final_total,
        "budget_ok": final_budget_ok,
        "logs": logs,
    }