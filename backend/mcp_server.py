import json
from contextvars import ContextVar
from functools import wraps
from typing import Optional
from fastapi import HTTPException
from mcp.server import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
import commerce

mcp = MCPServer("Twiggy Genie")


def _friendly_errors(fn):
    """Turn commerce HTTPExceptions/ValueErrors into ToolError so MCP clients see the real reason
    (e.g. 'Cannot add dish: contains egg allergen') instead of the SDK's generic crash text."""
    @wraps(fn)
    def wrapper(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except HTTPException as e:
            raise ToolError(str(e.detail)) from None
        except ValueError as e:
            raise ToolError(str(e)) from None
    return wrapper

# Stores the authenticated user for the current /mcp HTTP request
current_mcp_user: ContextVar[Optional[dict]] = ContextVar("current_mcp_user", default=None)


def get_active_user() -> dict:
    user = current_mcp_user.get()
    if not user:
        raise ValueError("Unauthorized: missing valid Bearer token on /mcp")
    return user


@mcp.tool()
@_friendly_errors
def search_restaurants(
    query: Optional[str] = None,
    cuisine: Optional[str] = None,
    max_price_band: Optional[int] = None,
    min_rating: Optional[float] = None,
    max_eta: Optional[int] = None,
) -> str:
    """Search restaurants in the user's city with filters, distance, and delivery ETA."""
    user = get_active_user()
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
@_friendly_errors
def get_menu(
    restaurant_id: str,
    veg_only: bool = False,
    jain_only: bool = False,
    max_spice: Optional[int] = None,
) -> str:
    """Fetch restaurant menu filtered by dietary preference, allergens, and spice level."""
    user = get_active_user()
    menu = commerce.get_menu(
        user=user,
        restaurant_id=restaurant_id,
        veg_only=veg_only,
        jain_only=jain_only,
        max_spice=max_spice,
    )
    return json.dumps(menu, indent=2)


@mcp.tool()
@_friendly_errors
def add_to_cart(dish_id: str, quantity: int = 1) -> str:
    """Add a dish to cart. Strictly blocked in code if allergen, diet, or closed restaurant rules are violated."""
    user = get_active_user()
    cart = commerce.add_to_cart(user=user, dish_id=dish_id, quantity=quantity)
    return json.dumps(cart, indent=2)


@mcp.tool()
@_friendly_errors
def view_cart() -> str:
    """View items currently in user's cart, subtotal, delivery fee, and ETA."""
    user = get_active_user()
    cart = commerce.view_cart(user=user)
    return json.dumps(cart, indent=2)


@mcp.tool()
@_friendly_errors
def preview_order(high_value_confirmed: bool = False, restaurant_id: Optional[str] = None) -> str:
    """Preview the order before checkout. Generates an expiring confirmation_id. If >₹2000, high_value_confirmed must be true. Pass restaurant_id when the cart holds items from more than one restaurant."""
    user = get_active_user()
    preview = commerce.preview_order(
        user=user,
        high_value_confirmed=high_value_confirmed,
        restaurant_id=restaurant_id,
    )
    return json.dumps(preview, indent=2)


@mcp.tool()
@_friendly_errors
def place_order(confirmation_id: str, high_value_confirmed: bool = False) -> str:
    """Place the order. Requires a valid, unexpired confirmation_id from preview_order."""
    user = get_active_user()
    order = commerce.place_order(
        user=user,
        confirmation_id=confirmation_id,
        high_value_confirmed=high_value_confirmed,
    )
    return json.dumps(order, indent=2)


@mcp.tool()
@_friendly_errors
def track_order(order_id: str) -> str:
    """Track the live status of an order (PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED)."""
    user = get_active_user()
    status = commerce.track_order(user=user, order_id=order_id)
    return json.dumps(status, indent=2)


@mcp.tool()
@_friendly_errors
def cancel_order(order_id: str) -> str:
    """Cancel an active order (only allowed if status is PLACED or ACCEPTED)."""
    user = get_active_user()
    result = commerce.cancel_order(user=user, order_id=order_id)
    return json.dumps(result, indent=2)