from typing import List
from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from app.core.auth import get_current_user
from app.core.database import supabase
from app.schemas import TripCreateRequest, TripResponse, GenerateTripRequest
from app.agent.graph import goplan_graph

app = FastAPI(
    title="GoPlan API",
    description="Multi-Agent AI Tour Planner Backend",
    version="1.0.0",
)

# CORS setup taaki Next.js frontend (localhost:3000) backend ko call kar sake
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "https://goplan-lac.vercel.app"
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
def root():
    return {"message": "Welcome to GoPlan API"}


@app.get("/health")
def health_check():
    """Server aur Supabase database status check karne ke liye."""
    try:
        supabase.table("trips").select("id").limit(1).execute()
        return {"status": "ok", "database": "connected"}
    except Exception as e:
        return {"status": "error", "database": str(e)}


@app.get("/api/me")
def get_me(current_user: dict = Depends(get_current_user)):
    """Protected route test: valid Bearer JWT token ke bina 401 dega."""
    return {"user": current_user}


@app.post(
    "/api/trips",
    response_model=TripResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_trip(
    payload: TripCreateRequest,
    current_user: dict = Depends(get_current_user),
):
    """Logged-in user ke liye ek nayi trip save karta hai."""
    data = {
        "user_id": current_user["user_id"],
        "origin": payload.origin,
        "destination": payload.destination,
        "start_date": payload.start_date.isoformat(),
        "days": payload.days,
        "budget_inr": payload.budget_inr,
        "travelers": payload.travelers,
        "preferences": payload.preferences or {},
    }
    try:
        res = supabase.table("trips").insert(data).execute()
        if not res.data:
            raise HTTPException(
                status_code=500, detail="Trip could not be saved."
            )
        return res.data[0]
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/api/trips", response_model=List[TripResponse])
def list_trips(current_user: dict = Depends(get_current_user)):
    """Sirf logged-in user ki saari saved trips return karta hai."""
    try:
        res = (
            supabase.table("trips")
            .select("*")
            .eq("user_id", current_user["user_id"])
            .order("created_at", desc=True)
            .execute()
        )
        return res.data or []
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/api/trips/generate")
def generate_trip(
    payload: GenerateTripRequest,
    user: dict = Depends(get_current_user),
):
    """Multi-agent LangGraph pipeline chala kar complete trip plan generate & Supabase mein save karta hai."""
    user_id = user.get("user_id") or user.get("sub")
    initial_state = {
        "origin": payload.origin,
        "destination": payload.destination,
        "start_date": payload.start_date,
        "days": payload.days,
        "budget_inr": payload.budget_inr,
        "travelers": payload.travelers,
        "preferences": {
            "style": payload.style,
            "interests": payload.interests,
        },
        "logs": [],
    }

    result = goplan_graph.invoke(initial_state)

    trip_id = None
    try:
        # 1. Save trip
        trip_res = (
            supabase.table("trips")
            .insert(
                {
                    "user_id": user_id,
                    "origin": payload.origin,
                    "destination": payload.destination,
                    "start_date": payload.start_date,
                    "days": payload.days,
                    "budget_inr": payload.budget_inr,
                    "travelers": payload.travelers,
                    "preferences": {
                        "style": payload.style,
                        "interests": payload.interests,
                    },
                }
            )
            .execute()
        )
        if trip_res.data:
            trip_id = trip_res.data[0]["id"]

            # 2. Save itinerary + hotels_json + transport_options_json
            supabase.table("itineraries").insert(
                {
                    "trip_id": trip_id,
                    "itinerary_json": result.get("final_itinerary") or {},
                    "weather_json": result.get("weather_data") or {},
                    "packing_list": result.get("packing_list") or [],
                    "cost_breakdown": result.get("estimated_cost_breakdown") or {},
                    "total_cost_inr": result.get("total_estimated_cost_inr") or 0,
                    "hotels_json": result.get("hotels") or [],
                    "transport_options_json": {
                        "road_route": result.get("road_route") or {},
                        "links": result.get("transport_links") or {},
                    },
                }
            ).execute()

            # 3. Save agent logs
            for log_msg in result.get("logs", []):
                supabase.table("agent_logs").insert(
                    {
                        "trip_id": trip_id,
                        "node_name": log_msg.split("]")[0].replace("[", "") if "]" in log_msg else "agent",
                        "message": log_msg,
                    }
                ).execute()
    except Exception as e:
        print(f"[generate_trip] Supabase save warning: {e}")

    return {
        "trip_id": trip_id,
        "user_id": user_id,
        "origin": payload.origin,
        "destination": payload.destination,
        "budget_inr": payload.budget_inr,
        "total_estimated_cost_inr": result.get("total_estimated_cost_inr"),
        "budget_ok": bool(result.get("budget_ok")),
        "is_under_budget": bool(result.get("budget_ok")),
        "is_international": bool(result.get("is_international")),
        "estimated_cost_breakdown": result.get("estimated_cost_breakdown"),
        "weather": result.get("weather_data"),
        "packing_list": result.get("packing_list"),
        "hotels": result.get("hotels"),
        "road_route": result.get("road_route"),
        "transport_links": result.get("transport_links"),
        "itinerary": result.get("final_itinerary"),
        "logs": result.get("logs"),
    }

@app.get("/api/trips/history")
def get_trip_history(current_user: dict = Depends(get_current_user)):
    """Logged-in user ki saari saved trips + full itineraries latest-first return karta hai."""
    user_id = current_user.get("user_id") or current_user.get("sub")
    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid user token")

    try:
        trips_res = (
            supabase.table("trips")
            .select("*")
            .eq("user_id", user_id)
            .order("created_at", desc=True)
            .execute()
        )
        trips = trips_res.data or []
        if not trips:
            return {"trips": []}

        trip_ids = [t["id"] for t in trips if t.get("id")]
        itin_res = (
            supabase.table("itineraries")
            .select("*")
            .in_("trip_id", trip_ids)
            .execute()
        )
        itin_map = {item["trip_id"]: item for item in (itin_res.data or [])}

        history = []
        for t in trips:
            itin = itin_map.get(t["id"])
            if not itin:
                continue  # skip incomplete trips without generated itinerary

            transport_opts = itin.get("transport_options_json") or {}
            total_cost = itin.get("total_cost_inr") or 0
            budget = t.get("budget_inr") or 0

            history.append(
                {
                    "trip_id": t["id"],
                    "user_id": user_id,
                    "origin": t.get("origin"),
                    "destination": t.get("destination"),
                    "start_date": t.get("start_date"),
                    "days": t.get("days"),
                    "travelers": t.get("travelers"),
                    "preferences": t.get("preferences") or {},
                    "created_at": t.get("created_at"),
                    "budget_inr": budget,
                    "total_estimated_cost_inr": total_cost,
                    "budget_ok": total_cost <= budget,
                    "is_under_budget": total_cost <= budget,
                    "is_international": bool(
                        (transport_opts.get("road_route") or {}).get("is_international", False)
                    ),
                    "estimated_cost_breakdown": itin.get("cost_breakdown") or {},
                    "weather": itin.get("weather_json") or {},
                    "packing_list": itin.get("packing_list") or [],
                    "hotels": itin.get("hotels_json") or [],
                    "road_route": transport_opts.get("road_route") or {},
                    "transport_links": transport_opts.get("links") or {},
                    "itinerary": itin.get("itinerary_json") or {},
                    "logs": [],
                }
            )

        return {"trips": history}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to load history: {e}")

@app.delete("/api/trips/{trip_id}")
def delete_trip(trip_id: str, current_user: dict = Depends(get_current_user)):
    """Logged-in user ki specific saved trip Supabase se delete karta hai."""
    user_id = current_user.get("user_id") or current_user.get("sub")
    if not user_id:
        raise HTTPException(status_code=401, detail="Invalid user token")

    try:
        # Cascade agar DB mein set nahi hai toh child tables pehle clean kar do
        supabase.table("agent_logs").delete().eq("trip_id", trip_id).execute()
        supabase.table("itineraries").delete().eq("trip_id", trip_id).execute()
        res = (
            supabase.table("trips")
            .delete()
            .eq("id", trip_id)
            .eq("user_id", user_id)
            .execute()
        )
        return {"deleted": True, "trip_id": trip_id, "count": len(res.data or [])}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to delete trip: {e}")