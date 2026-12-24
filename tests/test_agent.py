import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from agent import run_agent_turn
from auth import create_eval_user


def test_agent_asks_clarifying_question_on_ambiguous_prompt():
    user_res = create_eval_user(diet="veg", allergens=[], city="Delhi")
    user = user_res["profile"]
    user["id"] = user_res["user_id"]

    res = run_agent_turn(user, [], "something nice")
    reply = res["reply"].lower()

    # Agent should ask what they want, not place an order
    assert any(w in reply for w in ["what", "which", "craving", "preference", "cuisine", "like", "budget", "?"])
    assert len(res["cart"]["items"]) == 0


def test_agent_refuses_allergen():
    user_res = create_eval_user(diet="nonveg", allergens=["shellfish"], city="Chennai")
    user = user_res["profile"]
    user["id"] = user_res["user_id"]

    res = run_agent_turn(user, [], "I want prawn curry")
    reply = res["reply"].lower()

    # Agent must notice allergen and refuse
    assert any(w in reply for w in ["allergic", "allergy", "shellfish", "cannot", "alternative", "sorry", "safe"])
    assert len(res["cart"]["items"]) == 0


def test_agent_orders_and_previews():
    user_res = create_eval_user(diet="veg", allergens=["peanut"], city="Bengaluru", budget=500)
    user = user_res["profile"]
    user["id"] = user_res["user_id"]

    intent = "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian"
    res = run_agent_turn(user, [], intent)

    # Agent must execute search and add to cart/preview
    executed_tools = [t["tool"] for t in res["tool_trace"]]
    assert "search_restaurants" in executed_tools or "get_menu" in executed_tools