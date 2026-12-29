import json
import re
import time
from typing import Any, Dict, List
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
)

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
    try:
        o = get_coordinates(state["origin"])
        origin_coords = {"lat": o["latitude"], "lon": o["longitude"]}
    except Exception as e:
        logs.append(f"[Intake] Origin coords warning: {e}")

    try:
        d = get_coordinates(state["destination"])
        dest_coords = {"lat": d["latitude"], "lon": d["longitude"]}
    except Exception as e:
        logs.append(f"[Intake] Destination coords warning: {e}")

    return {
        "origin_coords": origin_coords,
        "dest_coords": dest_coords,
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
# NODE 4: Transport & Route Agent (ORS/OSRM + Tavily)
# ---------------------------------------------------------
def transport_node(state: TripState) -> Dict[str, Any]:
    logs = list(state.get("logs", []))
    o = state.get("origin_coords")
    d = state.get("dest_coords")

    road_route = {"error": "Coordinates missing"}
    if o and d:
        road_route = get_road_route_summary(o["lat"], o["lon"], d["lat"], d["lon"])

    links = build_transport_booking_links(
        state["origin"], state["destination"], state["start_date"]
    )
    context = search_transport_options(state["origin"], state["destination"])

    logs.append(
        f"[Transport] Road route: {road_route.get('distance_km', 'N/A')} km "
        f"via {road_route.get('provider', 'N/A')}. Generated booking links."
    )
    return {
        "road_route": road_route,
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

    stay_per_person_night = 1200 if retry == 0 else 650
    transport_round_trip_per_person = 3500 if retry == 0 else 1600
    food_per_person_day = 600 if retry == 0 else 350
    local_travel_per_person_day = 500 if retry == 0 else 250

    activities_total, matched_activities = _estimate_activities_cost(interests, travelers)

    breakdown = {
        "stay_inr": stay_per_person_night * max(days - 1, 1) * travelers,
        "transport_inr": transport_round_trip_per_person * travelers,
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
        feedback = (
            f"Over budget by ₹{diff} (Estimated ₹{total} vs Budget ₹{budget}). "
            f"Switched to budget hostels, trains/buses, and economical dining.{activities_note}"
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

    prompt = f"""
    You are GoPlan's expert AI tour planner. Create a detailed, practical {state['days']}-day itinerary
    from {state['origin']} to {state['destination']} starting {state['start_date']} for {state['travelers']} travelers.

    Budget: ₹{state['budget_inr']}
    Verified Cost Breakdown (INR, TOTAL for all {state['travelers']} travelers): {json.dumps(state.get('estimated_cost_breakdown', {}))}
    Budget Note: {state.get('budget_feedback', '')}
    Preferences: {json.dumps(state.get('preferences', {}))}
    Requested Interests & Activities: {json.dumps(interests)}
    Road Route Summary: {json.dumps(state.get('road_route', {}))}
    Weather Forecast: {json.dumps((state.get('weather_data') or {}).get('daily_forecast', []))}
    Nearby Hotels: {json.dumps([h['name'] for h in state.get('hotels', [])[:5]])}

    Return STRICT JSON with this structure:
    {{
      "trip_title": "string",
      "summary": "string",
      "transport_comparison": [
        {{
          "mode": "Flight | Train | Bus | Road/Rental",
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
    - Include 3 to 4 realistic, geographically clustered stops per day (no zigzagging).
    - All costs (`approx_cost_inr`, `cost_breakdown`, `estimated_day_cost_inr`) MUST strictly be the TOTAL for all {state['travelers']} travelers (not per person).
    - NEVER set `approx_cost_inr` to 0 for intercity travel or return journey stops (like "Return to {state['origin']}" or "Departure Bus Boarding"); always assign the realistic total group fare for {state['travelers']} travelers.
    - If the user's interests include paid or adventure activities (such as paragliding, river rafting, bungee jumping, trekking, scuba, camping, zipline, scooty rental, etc.), schedule them as explicit timed stops with realistic India market rates multiplied by {state['travelers']} travelers, and include that amount in that day's `cost_breakdown.activities_inr`.
    - WEATHER-AWARE SCHEDULING: Check `rain_probability_pct` in the Weather Forecast. Do NOT schedule outdoor adventure activities on any day where `rain_probability_pct > 50`—move them to a clearer day (<= 50% rain chance) and provide a practical indoor `rain_backup` for the rainy day.
    - Make sure `estimated_day_cost_inr` equals the sum of `stay_inr + food_inr + local_travel_inr + activities_inr`.
    - Include realistic local travel time/mode in `travel_from_prev`.
    - Ensure `days` contains exactly {state['days']} items.
    """

    final_itinerary = _call_gemini_json(prompt)

    # Zero-crash deterministic fallback if all Gemini models fail
    if not final_itinerary or not final_itinerary.get("days"):
        logs.append("[ItineraryWriter] Using deterministic fallback itinerary (Gemini unavailable).")
        days_count = max(state["days"], 1)
        travelers = max(state["travelers"], 1)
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
                    "stops": [
                        {
                            "time": "09:30 AM - 12:30 PM",
                            "place": f"{state['destination']} Main Sightseeing Area",
                            "activity": f"Morning exploration and scenic viewpoints around {state['destination']}.",
                            "travel_from_prev": f"From {hotel_name} / 15 min local cab",
                            "approx_cost_inr": per_day_act,
                        },
                        {
                            "time": "01:00 PM - 02:30 PM",
                            "place": f"Popular Local Cafe in {state['destination']}",
                            "activity": "Lunch and local cuisine break.",
                            "travel_from_prev": "10 min auto/walk",
                            "approx_cost_inr": per_day_food,
                        },
                        {
                            "time": "04:00 PM - 06:30 PM",
                            "place": hotel_name if d == 1 else f"{state['destination']} Market & Sunset Point",
                            "activity": "Check-in and relax." if d == 1 else "Evening stroll, local market, and sunset views.",
                            "travel_from_prev": "15 min local cab",
                            "approx_cost_inr": stay_cost if d == 1 else 0,
                        },
                    ],
                    "rain_backup": f"Visit indoor cafes, local museum, or shopping arcade in {state['destination']}.",
                }
            )

        final_itinerary = {
            "trip_title": f"{state['origin']} to {state['destination']} ({days_count}-Day Plan)",
            "summary": f"A balanced {days_count}-day itinerary for {travelers} travelers within your planned budget.",
            "transport_comparison": [
                {"mode": "Train", "approx_fare_inr": 1500 * travelers, "duration": "6–9 hrs", "best_for": "Budget & comfort"},
                {"mode": "Bus", "approx_fare_inr": 1200 * travelers, "duration": "7–10 hrs", "best_for": "Direct overnight travel"},
                {"mode": "Road/Rental", "approx_fare_inr": 3500, "duration": "6–8 hrs", "best_for": "Flexible group road trip"},
            ],
            "days": fallback_days,
        }

    # Deterministic Python math reconciliation
    for day in final_itinerary.get("days", []):
        cb = day.setdefault("cost_breakdown", {})
        stay = int(cb.get("stay_inr") or 0)
        food = int(cb.get("food_inr") or 0)
        local = int(cb.get("local_travel_inr") or 0)
        activities = int(cb.get("activities_inr") or 0)

        stops_sum = sum(int(s.get("approx_cost_inr") or 0) for s in day.get("stops", []))
        if stops_sum > (activities + food):
            activities = max(activities, stops_sum - food)
            cb["activities_inr"] = activities

        day["estimated_day_cost_inr"] = stay + food + local + activities

    logs.append(
        f"[ItineraryWriter] Generated {len(final_itinerary.get('days', []))}-day detailed itinerary with timed stops."
    )

    return {
        "final_itinerary": final_itinerary,
        "logs": logs,
    }