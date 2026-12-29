from langgraph.graph import StateGraph, END
from app.agent.state import TripState
from app.agent.nodes import (
    intake_node,
    weather_node,
    hotels_node,
    transport_node,
    budget_verifier_node,
    itinerary_writer_node,
)


def should_retry_budget(state: TripState) -> str:
    """
    Agar budget exceed ho aur retry_count < 2 ho, toh budget optimize karne ke liye
    hotels/transport dobara fetch karo. Warna final itinerary likho.
    """
    if not state.get("budget_ok", True) and state.get("retry_count", 0) < 2:
        return "retry_budget"
    return "proceed"


def build_goplan_graph():
    workflow = StateGraph(TripState)

    # 1. Add all 6 nodes (names must NOT collide with TripState keys)
    workflow.add_node("intake_agent", intake_node)
    workflow.add_node("weather_agent", weather_node)
    workflow.add_node("hotels_agent", hotels_node)
    workflow.add_node("transport_agent", transport_node)
    workflow.add_node("budget_verifier", budget_verifier_node)
    workflow.add_node("itinerary_writer", itinerary_writer_node)

    # 2. Define execution flow
    workflow.set_entry_point("intake_agent")
    workflow.add_edge("intake_agent", "weather_agent")
    workflow.add_edge("weather_agent", "hotels_agent")
    workflow.add_edge("hotels_agent", "transport_agent")
    workflow.add_edge("transport_agent", "budget_verifier")

    # 3. Conditional Self-Correction Loop (Budget Verifier)
    workflow.add_conditional_edges(
        "budget_verifier",
        should_retry_budget,
        {
            "retry_budget": "hotels_agent",  # Saste hotels + re-verify budget
            "proceed": "itinerary_writer",   # Final itinerary generate karo
        },
    )

    workflow.add_edge("itinerary_writer", END)

    return workflow.compile()


# Compiled graph instance (FastAPI routes se import karne ke liye)
goplan_graph = build_goplan_graph()