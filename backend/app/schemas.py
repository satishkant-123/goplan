from datetime import date
from typing import Any, Dict, Optional
from pydantic import BaseModel, Field


class TripCreateRequest(BaseModel):
    origin: str = Field(..., min_length=2, example="Delhi")
    destination: str = Field(..., min_length=2, example="Dharamshala")
    start_date: date = Field(..., example="2027-03-05")
    days: int = Field(..., ge=1, le=30, example=6)
    budget_inr: int = Field(..., gt=0, example=40000)
    travelers: int = Field(default=1, ge=1, le=20, example=4)
    preferences: Optional[Dict[str, Any]] = Field(
        default_factory=dict,
        example={"style": "budget", "interests": ["mountains", "paragliding"]},
    )


class TripResponse(BaseModel):
    id: str
    user_id: str
    origin: str
    destination: str
    start_date: date
    days: int
    budget_inr: int
    travelers: int
    preferences: Dict[str, Any]
    created_at: str

class GenerateTripRequest(BaseModel):
    origin: str
    destination: str
    start_date: str  # YYYY-MM-DD
    days: int = 3
    budget_inr: int = 20000
    travelers: int = 2
    style: str = "budget"
    interests: list[str] = []


class RoadRouteSummary(BaseModel):
    road_available: bool = False
    is_international: bool = False
    distance_km: Optional[float] = None
    duration_hours: Optional[float] = None
    provider: Optional[str] = None
    straight_line_km: Optional[float] = None
    reason: Optional[str] = None
    error: Optional[str] = None


class FlightEstimate(BaseModel):
    fare_per_person_inr: int = 0
    group_total_inr: int = 0
    group_round_trip_inr: int = 0
    style: str = "budget"
    style_multiplier: float = 1.0
    duration: str = ""
    straight_line_km: float = 0.0
    is_international: bool = False


class CostBreakdown(BaseModel):
    stay_inr: int = 0
    transport_inr: int = 0
    food_inr: int = 0
    local_travel_inr: int = 0
    activities_inr: int = 0
    