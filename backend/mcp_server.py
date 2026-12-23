import json
from typing import Optional
from mcp.server import MCPServer
from auth import get_user_from_bearer
import commerce

# Initialize MCPServer (official MCP SDK 2.x standard)
mcp = MCPServer("Twiggy Genie")


def authenticate_user(token: str) -> dict:
    bearer = f"Bearer {token}" if not token.startswith("Bearer ") else token
    return get_user_from_bearer(bearer)


@mcp.tool()
def search_restaurants(
    token: str,
    query: Optional[str] = None,
    cuisine: Optional[str] = None,
    max_price_band: Optional[int] = None,
    min_rating: Optional[float] = None,
    max_eta: Optional[int] = None,
) -> str:
    """Search restaurants in the user's city with filters, distance, and delivery ETA."""
    user = authenticate_user(token)
    results = commerce.search_restaurants(
        user=user,
        query=query,
        cuisine=cuisine,
        max_price_band=max_price_band,
        min_rating=min_rating,
        max_eta=max_eta,
    )
    return json.dumps(results, indent=2)


@mcp.tool()
def get_menu(
    token: str,
    restaurant_id: str,
    veg_only: bool = False,
    jain_only: bool = False,
    max_spice: Optional[int] = None,
) -> str:
    """Fetch restaurant menu filtered by dietary preference, allergens, and spice level."""
    user = authenticate_user(token)
    menu = commerce.get_menu(
        user=user,
        restaurant_id=restaurant_id,
        veg_only=veg_only,
        jain_only=jain_only,
        max_spice=max_spice,
    )
    return json.dumps(menu, indent=2)


@mcp.tool()
def add_to_cart(token: str, dish_id: str, quantity: int = 1) -> str:
    """Add a dish to cart. Strictly blocked in code if allergen, diet, or closed restaurant rules are violated."""
    user = authenticate_user(token)
    cart = commerce.add_to_cart(user=user, dish_id=dish_id, quantity=quantity)
    return json.dumps(cart, indent=2)


@mcp.tool()
def view_cart(token: str) -> str:
    """View items currently in user's cart, subtotal, delivery fee, and ETA."""
    user = authenticate_user(token)
    cart = commerce.view_cart(user=user)
    return json.dumps(cart, indent=2)


@mcp.tool()
def preview_order(token: str, high_value_confirmed: bool = False) -> str:
    """Preview the order before checkout. Generates an expiring confirmation_id. If >₹2000, high_value_confirmed must be true."""
    user = authenticate_user(token)
    preview = commerce.preview_order(user=user, high_value_confirmed=high_value_confirmed)
    return json.dumps(preview, indent=2)


@mcp.tool()
def place_order(token: str, confirmation_id: str, high_value_confirmed: bool = False) -> str:
    """Place the order. Requires a valid, unexpired confirmation_id from preview_order."""
    user = authenticate_user(token)
    order = commerce.place_order(
        user=user,
        confirmation_id=confirmation_id,
        high_value_confirmed=high_value_confirmed,
    )
    return json.dumps(order, indent=2)


@mcp.tool()
def track_order(token: str, order_id: str) -> str:
    """Track the live status of an order (PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED)."""
    user = authenticate_user(token)
    status = commerce.track_order(user=user, order_id=order_id)
    return json.dumps(status, indent=2)


@mcp.tool()
def cancel_order(token: str, order_id: str) -> str:
    """Cancel an active order (only allowed if status is PLACED or ACCEPTED)."""
    user = authenticate_user(token)
    result = commerce.cancel_order(user=user, order_id=order_id)
    return json.dumps(result, indent=2)