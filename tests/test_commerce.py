import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from fastapi.testclient import TestClient
from fastapi import HTTPException
import pytest
import commerce
from main import app
from db import init_db

client = TestClient(app)


def test_eval_token_and_commerce_flow():
    init_db()

    # 1. Test POST /api/eval/token contract
    res = client.post(
        "/api/eval/token",
        json={
            "diet": "veg",
            "allergens": ["peanut"],
            "city": "Bengaluru",
            "budget": 500,
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert "token" in data
    token = data["token"]
    headers = {"Authorization": f"Bearer {token}"}

    # 2. Search restaurants in Bengaluru
    res = client.get("/api/restaurants", headers=headers)
    assert res.status_code == 200
    restaurants = res.json()
    assert len(restaurants) > 0
    first_open_rest = next(r for r in restaurants if r["is_open"])
    rest_id = first_open_rest["id"]

    # 3. Get menu (filtered for veg)
    res = client.get(f"/api/restaurants/{rest_id}/menu", headers=headers)
    assert res.status_code == 200
    menu = res.json()
    assert len(menu["dishes"]) > 0

    # Pick a safe veg dish without peanut
    safe_dish = next(
        d for d in menu["dishes"]
        if d["veg_type"] == "veg" and "peanut" not in d["allergens"]
    )

    # 4. Add to cart
    res = client.post(
        "/api/cart/add",
        headers=headers,
        json={"dish_id": safe_dish["id"], "quantity": 1},
    )
    assert res.status_code == 200
    cart = res.json()
    assert len(cart["items"]) == 1
    assert cart["items"][0]["dish_id"] == safe_dish["id"]

    # 5. Preview Order (Generates confirmation_id)
    res = client.post("/api/order/preview", headers=headers, json={"high_value_confirmed": False})
    assert res.status_code == 200
    preview = res.json()
    assert "confirmation_id" in preview
    conf_id = preview["confirmation_id"]

    # 6. Place order with invalid confirmation_id (Should FAIL)
    res = client.post("/api/order/place", headers=headers, json={"confirmation_id": "FAKE_TOKEN"})
    assert res.status_code == 400

    # 7. Place order with valid confirmation_id (Should SUCCEED)
    res = client.post("/api/order/place", headers=headers, json={"confirmation_id": conf_id})
    assert res.status_code == 200
    order = res.json()
    assert order["status"] == "PLACED"
    order_id = order["order_id"]

    # 8. Track Order
    res = client.get(f"/api/orders/{order_id}", headers=headers)
    assert res.status_code == 200
    tracking = res.json()
    assert tracking["order_id"] == order_id
    assert tracking["status"] in ("PLACED", "ACCEPTED")

    # 9. Cancel Order
    res = client.post(f"/api/orders/{order_id}/cancel", headers=headers)
    assert res.status_code == 200
    assert res.json()["status"] == "CANCELLED"


def test_add_to_cart_enforces_stated_price_ceiling():
    init_db()
    token = client.post(
        "/api/eval/token",
        json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 500},
    ).json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    from auth import get_user_from_bearer  # noqa: PLC0415

    user = get_user_from_bearer(headers["Authorization"])
    rest_id = next(r["id"] for r in client.get("/api/restaurants", headers=headers).json() if r["is_open"])
    dish = client.get(f"/api/restaurants/{rest_id}/menu", headers=headers).json()["dishes"][0]
    with pytest.raises(HTTPException) as exc:
        commerce.add_to_cart(user=user, dish_id=dish["id"], quantity=1, max_total=1)
    assert "exceeds your" in str(exc.value.detail)