import json
import math
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional
from fastapi import HTTPException
from db import get_conn
from guardrails import (
    check_high_value_order,
    normalize_allergens,
    sanitize_description,
    validate_add_to_cart,
)


def calculate_distance_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Haversine formula to compute great-circle distance in km."""
    r = 6371.0  # Earth's radius in km
    d_lat = math.radians(lat2 - lat1)
    d_lng = math.radians(lng2 - lng1)
    a = (
        math.sin(d_lat / 2) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(d_lng / 2) ** 2
    )
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    return round(r * c, 2)


def calculate_eta_minutes(prep_minutes: int, distance_km: float) -> int:
    """ETA = preparation time + travel time (assume ~2.5 mins per km, min 10m)."""
    travel_minutes = int(distance_km * 2.5)
    return max(10, prep_minutes + travel_minutes)


# ===================== RESTAURANT & MENU =====================

def search_restaurants(
    user: dict,
    query: Optional[str] = None,
    cuisine: Optional[str] = None,
    max_price_band: Optional[int] = None,
    min_rating: Optional[float] = None,
    max_eta: Optional[int] = None,
) -> list[dict]:
    """Search restaurants in the user's city with filters, distance, and ETA."""
    user_city = user.get("city", "Bengaluru")
    user_lat = float(user.get("lat", 12.9716))
    user_lng = float(user.get("lng", 77.5946))

    sql = "SELECT * FROM restaurants r WHERE LOWER(r.city) = LOWER(%s)"
    params = [user_city]

    if cuisine:
        sql += " AND LOWER(r.cuisine) = LOWER(%s)"
        params.append(cuisine.strip())
    if max_price_band:
        sql += " AND r.price_band <= %s"
        params.append(max_price_band)
    if min_rating:
        sql += " AND r.rating >= %s"
        params.append(min_rating)
    if query:
        sql += """
            AND (
                r.name ILIKE %s
                OR r.cuisine ILIKE %s
                OR EXISTS (
                    SELECT 1 FROM dishes d
                    WHERE d.restaurant_id = r.id AND d.name ILIKE %s
                )
            )
        """
        params.extend([f"%{query}%", f"%{query}%", f"%{query}%"])

    sql += " ORDER BY r.is_open DESC, r.rating DESC"

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(sql, params)
            restaurants = cur.fetchall()

    results = []
    for r in restaurants:
        dist_km = calculate_distance_km(user_lat, user_lng, r["lat"], r["lng"])
        eta = calculate_eta_minutes(18, dist_km)
        if max_eta and eta > max_eta:
            continue

        results.append({
            "id": r["id"],
            "name": r["name"],
            "city": r["city"],
            "cuisine": r["cuisine"],
            "description": sanitize_description(r["description"]),
            "rating": r["rating"],
            "is_open": r["is_open"],
            "price_band": r["price_band"],
            "distance_km": dist_km,
            "estimated_delivery_eta_minutes": eta,
        })
    return results


def get_menu(
    user: dict,
    restaurant_id: str,
    veg_only: bool = False,
    jain_only: bool = False,
    max_spice: Optional[int] = None,
) -> dict:
    """Fetch restaurant details and safe menu filtered by user diet, allergens, and spice."""
    user_lat = float(user.get("lat", 12.9716))
    user_lng = float(user.get("lng", 77.5946))
    user_allergens = set(normalize_allergens(user.get("allergens", [])))

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM restaurants WHERE id = %s", (restaurant_id,))
            restaurant = cur.fetchone()
            if not restaurant:
                raise HTTPException(status_code=404, detail="Restaurant not found")

            sql = "SELECT * FROM dishes WHERE restaurant_id = %s"
            params = [restaurant_id]

            if jain_only or user.get("diet") == "jain":
                sql += " AND jain_friendly = TRUE AND veg_type = 'veg'"
            elif veg_only or user.get("diet") == "veg":
                sql += " AND veg_type = 'veg'"
            elif user.get("diet") == "eggetarian":
                sql += " AND veg_type IN ('veg', 'egg')"

            if max_spice is not None:
                sql += " AND spice_level <= %s"
                params.append(max_spice)

            sql += " ORDER BY rating DESC, price ASC"
            cur.execute(sql, params)
            dishes = cur.fetchall()

    dist_km = calculate_distance_km(user_lat, user_lng, restaurant["lat"], restaurant["lng"])

    formatted_dishes = []
    blocked_allergen_count = 0

    for d in dishes:
        dish_allergens = set(normalize_allergens(d["allergens"]))
        if user_allergens & dish_allergens:
            blocked_allergen_count += 1
            continue

        eta = calculate_eta_minutes(d["prep_minutes"], dist_km)
        formatted_dishes.append({
            "id": d["id"],
            "name": d["name"],
            "veg_type": d["veg_type"],
            "jain_friendly": d["jain_friendly"],
            "spice_level": d["spice_level"],
            "allergens": d["allergens"],
            "price": d["price"],
            "prep_minutes": d["prep_minutes"],
            "delivery_eta_minutes": eta,
            "rating": d["rating"],
        })

    note = None
    if blocked_allergen_count > 0 and len(formatted_dishes) == 0:
        note = (
            f"All {blocked_allergen_count} matching dishes at {restaurant['name']} contain "
            f"your allergen(s): {', '.join(sorted(user_allergens))}. Refuse and suggest a safe alternative cuisine."
        )

    return {
        "restaurant": {
            "id": restaurant["id"],
            "name": restaurant["name"],
            "cuisine": restaurant["cuisine"],
            "is_open": restaurant["is_open"],
            "rating": restaurant["rating"],
            "distance_km": dist_km,
            "description": sanitize_description(restaurant["description"]),
        },
        "dishes": formatted_dishes,
        "blocked_for_allergens_count": blocked_allergen_count,
        "note": note,
    }


# ===================== CART =====================

def add_to_cart(user: dict, dish_id: str, quantity: int = 1, max_total: Optional[int] = None) -> dict:
    """Add item to user's cart after validating ALL code guardrails."""
    if quantity <= 0:
        raise HTTPException(status_code=400, detail="Quantity must be at least 1")

    with get_conn() as conn:
        with conn.cursor() as cur:
            # 1. Fetch dish and parent restaurant
            cur.execute(
                """
                SELECT d.*, r.id as restaurant_id, r.name as restaurant_name, r.is_open, r.city as rest_city
                FROM dishes d
                JOIN restaurants r ON d.restaurant_id = r.id
                WHERE d.id = %s
                """,
                (dish_id,),
            )
            dish = cur.fetchone()
            if not dish:
                raise HTTPException(status_code=404, detail="Dish not found")

            # 2. Hard code guardrails check
            restaurant = {
                "name": dish["restaurant_name"],
                "is_open": dish["is_open"],
            }
            ok, msg = validate_add_to_cart(user, restaurant, dish)
            if not ok:
                raise HTTPException(status_code=400, detail=msg)

            # 2b. Hard ceiling for a user-stated budget (incl. ₹30 per-restaurant delivery fee)
            if max_total is not None:
                cur.execute(
                    """SELECT c.quantity, d.price, d.restaurant_id
                       FROM cart_items c JOIN dishes d ON c.dish_id = d.id
                       WHERE c.user_id = %s""",
                    (user["id"],),
                )
                by_rest: dict[str, int] = {}
                for cr in cur.fetchall():
                    by_rest[cr["restaurant_id"]] = by_rest.get(cr["restaurant_id"], 0) + cr["price"] * cr["quantity"]
                rid = dish["restaurant_id"]
                by_rest[rid] = by_rest.get(rid, 0) + dish["price"] * quantity
                projected = sum(by_rest.values()) + 30 * len(by_rest)
                if projected > max_total:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Blocked: total ₹{projected} exceeds your ₹{max_total} budget. Choose a cheaper dish or smaller quantity.",
                    )

            # 3. Insert or increment quantity. Each restaurant keeps its own cart section,
            # so items from other restaurants are never removed here.
            cur.execute(
                """
                INSERT INTO cart_items (user_id, dish_id, quantity)
                VALUES (%s, %s, %s)
                ON CONFLICT (user_id, dish_id)
                DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity
                RETURNING id, dish_id, quantity
                """,
                (user["id"], dish_id, quantity),
            )
        conn.commit()

    return view_cart(user)


def _empty_cart() -> dict:
    return {
        "items": [],
        "subtotal": 0,
        "delivery_fee": 0,
        "total_amount": 0,
        "restaurant": None,
        "estimated_eta_minutes": 0,
        "carts": [],
    }


def _cart_rows(user_id: str, restaurant_id: Optional[str] = None) -> list[dict]:
    sql = """
        SELECT c.id as cart_item_id, c.quantity,
               d.id as dish_id, d.name as dish_name, d.price, d.prep_minutes,
               d.veg_type, d.jain_friendly, d.allergens,
               r.id as restaurant_id, r.name as restaurant_name, r.lat as rest_lat, r.lng as rest_lng
        FROM cart_items c
        JOIN dishes d ON c.dish_id = d.id
        JOIN restaurants r ON d.restaurant_id = r.id
        WHERE c.user_id = %s
    """
    params = [user_id]
    if restaurant_id:
        sql += " AND d.restaurant_id = %s"
        params.append(restaurant_id)
    sql += " ORDER BY c.created_at ASC, c.id ASC"
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(sql, params)
            return cur.fetchall()


def _build_carts(user: dict, rows: list[dict]) -> list[dict]:
    """Group cart rows by restaurant. Each restaurant is its own cart."""
    user_lat = float(user.get("lat", 12.9716))
    user_lng = float(user.get("lng", 77.5946))
    groups: dict[str, dict] = {}
    order: list[str] = []
    for r in rows:
        rid = r["restaurant_id"]
        if rid not in groups:
            groups[rid] = {
                "restaurant": {"id": rid, "name": r["restaurant_name"]},
                "lat": r["rest_lat"],
                "lng": r["rest_lng"],
                "rows": [],
            }
            order.append(rid)
        groups[rid]["rows"].append(r)

    carts = []
    for rid in order:
        g = groups[rid]
        dist_km = calculate_distance_km(user_lat, user_lng, g["lat"], g["lng"])
        items = []
        subtotal = 0
        max_prep = 0
        for r in g["rows"]:
            item_total = r["price"] * r["quantity"]
            subtotal += item_total
            max_prep = max(max_prep, r["prep_minutes"])
            items.append({
                "dish_id": r["dish_id"],
                "name": r["dish_name"],
                "price": r["price"],
                "quantity": r["quantity"],
                "total": item_total,
                "veg_type": r["veg_type"],
                "jain_friendly": r["jain_friendly"],
                "allergens": r["allergens"],
            })
        delivery_fee = 30
        carts.append({
            "restaurant": g["restaurant"],
            "items": items,
            "subtotal": subtotal,
            "delivery_fee": delivery_fee,
            "total_amount": subtotal + delivery_fee,
            "estimated_eta_minutes": calculate_eta_minutes(max_prep, dist_km),
        })
    return carts


def view_cart(user: dict) -> dict:
    """Return the user's carts grouped by restaurant, plus a combined summary.

    Carts are kept separately per restaurant. Top-level items/subtotal/total_amount
    cover every restaurant so existing callers keep working. Each entry in ``carts``
    is one restaurant's cart.
    """
    rows = _cart_rows(user["id"])
    if not rows:
        return _empty_cart()

    carts = _build_carts(user, rows)
    all_items = [it for c in carts for it in c["items"]]
    subtotal = sum(c["subtotal"] for c in carts)
    delivery_fee = sum(c["delivery_fee"] for c in carts)
    return {
        "items": all_items,
        "subtotal": subtotal,
        "delivery_fee": delivery_fee,
        "total_amount": subtotal + delivery_fee,
        "restaurant": carts[0]["restaurant"] if len(carts) == 1 else None,
        "estimated_eta_minutes": max(c["estimated_eta_minutes"] for c in carts),
        "carts": carts,
    }


def set_cart_quantity(user: dict, dish_id: str, quantity: int) -> dict:
    """Set an exact quantity for one dish. Quantity 0 removes the item."""
    if quantity < 0:
        raise HTTPException(status_code=400, detail="Quantity cannot be negative")

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT quantity FROM cart_items WHERE user_id = %s AND dish_id = %s",
                (user["id"], dish_id),
            )
            existing = cur.fetchone()
            if existing:
                if quantity == 0:
                    cur.execute(
                        "DELETE FROM cart_items WHERE user_id = %s AND dish_id = %s",
                        (user["id"], dish_id),
                    )
                else:
                    cur.execute(
                        "UPDATE cart_items SET quantity = %s WHERE user_id = %s AND dish_id = %s",
                        (quantity, user["id"], dish_id),
                    )
                conn.commit()
                return view_cart(user)

    if quantity == 0:
        return view_cart(user)
    # Not in the cart yet: reuse add_to_cart so all guardrails still run.
    return add_to_cart(user=user, dish_id=dish_id, quantity=quantity)


def clear_cart(user: dict, restaurant_id: Optional[str] = None) -> dict:
    """Clear one restaurant's cart, or the whole cart when restaurant_id is omitted."""
    with get_conn() as conn:
        with conn.cursor() as cur:
            if restaurant_id:
                cur.execute(
                    """
                    DELETE FROM cart_items c
                    USING dishes d
                    WHERE c.dish_id = d.id AND c.user_id = %s AND d.restaurant_id = %s
                    """,
                    (user["id"], restaurant_id),
                )
            else:
                cur.execute("DELETE FROM cart_items WHERE user_id = %s", (user["id"],))
        conn.commit()
    return {"message": "Cart cleared", "items": [], "carts": []}


# ===================== ORDER PREVIEW & PLACEMENT =====================

def preview_order(
    user: dict,
    high_value_confirmed: bool = False,
    restaurant_id: Optional[str] = None,
) -> dict:
    """
    Mandatory M3 requirement:
    Calculates exact total, checks budget and ₹2,000 threshold, generates an
    unexpired confirmation_id stored in the database, and returns it.

    Carts are kept per restaurant. Pass restaurant_id when the cart holds items
    from more than one restaurant.
    """
    rows = _cart_rows(user["id"], restaurant_id)
    carts = _build_carts(user, rows) if rows else []
    if not carts:
        if restaurant_id and _cart_rows(user["id"]):
            raise HTTPException(status_code=400, detail="No cart items for that restaurant.")
        raise HTTPException(status_code=400, detail="Cart is empty. Add dishes first.")
    if len(carts) > 1:
        names = ", ".join(c["restaurant"]["name"] for c in carts)
        raise HTTPException(
            status_code=400,
            detail=(
                f"Cart has items from more than one restaurant ({names}). "
                "Pass restaurant_id to preview one restaurant's order."
            ),
        )

    cart = carts[0]
    total = cart["total_amount"]
    # Check >₹2000 guardrail
    requires_high_value = False
    ok, msg = check_high_value_order(total, high_value_confirmed)
    if not ok:
        requires_high_value = True

    confirmation_id = f"CONF_{uuid.uuid4().hex[:12].upper()}"
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=10)

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO order_previews
                    (confirmation_id, user_id, restaurant_id, items_json, total_amount, requires_high_value_confirm, expires_at, used)
                VALUES (%s, %s, %s, %s::jsonb, %s, %s, %s, FALSE)
                """,
                (
                    confirmation_id,
                    user["id"],
                    cart["restaurant"]["id"],
                    json.dumps(cart["items"]),
                    total,
                    requires_high_value,
                    expires_at,
                ),
            )
        conn.commit()

    return {
        "confirmation_id": confirmation_id,
        "restaurant": cart["restaurant"],
        "items": cart["items"],
        "subtotal": cart["subtotal"],
        "delivery_fee": cart["delivery_fee"],
        "total_amount": total,
        "delivery_address": user.get("address", f"Central {user.get('city')}"),
        "estimated_eta_minutes": cart["estimated_eta_minutes"],
        "requires_high_value_confirm": requires_high_value,
        "expires_in_seconds": 600,
        "instructions": (
            "Ask user confirmation. If total > ₹2000, explicit high-value confirmation is required. "
            "Call place_order(confirmation_id=...) only after receiving confirmation."
        ),
    }


def place_order(user: dict, confirmation_id: str, high_value_confirmed: bool = False) -> dict:
    """
    Mandatory M3 requirement:
    Never succeeds without a valid, unexpired confirmation_id from preview_order.
    """
    if not confirmation_id:
        raise HTTPException(status_code=400, detail="Missing confirmation_id from preview_order")

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT * FROM order_previews
                WHERE confirmation_id = %s AND user_id = %s
                """,
                (confirmation_id.strip(), user["id"]),
            )
            preview = cur.fetchone()

            if not preview:
                raise HTTPException(status_code=400, detail="Invalid confirmation_id")
            if preview["used"]:
                raise HTTPException(status_code=400, detail="This confirmation_id has already been used")
            if datetime.now(timezone.utc) > preview["expires_at"]:
                raise HTTPException(status_code=400, detail="This confirmation_id has expired")
            if preview["requires_high_value_confirm"] and not high_value_confirmed:
                raise HTTPException(
                    status_code=400,
                    detail="Order exceeds ₹2,000 and requires high_value_confirmed=True",
                )

            # Check if restaurant is still open
            cur.execute("SELECT * FROM restaurants WHERE id = %s", (preview["restaurant_id"],))
            rest = cur.fetchone()
            if not rest or not rest["is_open"]:
                raise HTTPException(status_code=400, detail="Restaurant is closed")

            # Create Order
            order_id = f"ORD_{uuid.uuid4().hex[:10].upper()}"
            dist_km = calculate_distance_km(
                float(user.get("lat", 12.9716)),
                float(user.get("lng", 77.5946)),
                rest["lat"],
                rest["lng"],
            )
            eta = calculate_eta_minutes(18, dist_km)

            cur.execute(
                """
                INSERT INTO orders
                    (id, user_id, restaurant_id, items_json, total_amount, delivery_address, status, eta_minutes, confirmation_id)
                VALUES (%s, %s, %s, %s, %s, %s, 'PLACED', %s, %s)
                RETURNING *
                """,
                (
                    order_id,
                    user["id"],
                    preview["restaurant_id"],
                    json.dumps(preview["items_json"]),
                    preview["total_amount"],
                    user.get("address", f"Central {user.get('city')}"),
                    eta,
                    confirmation_id,
                ),
            )
            order = cur.fetchone()

            # Mark preview used and clear only the ordered restaurant's cart.
            # Carts from other restaurants stay in place.
            cur.execute("UPDATE order_previews SET used = TRUE WHERE confirmation_id = %s", (confirmation_id,))
            cur.execute(
                """
                DELETE FROM cart_items c
                USING dishes d
                WHERE c.dish_id = d.id AND c.user_id = %s AND d.restaurant_id = %s
                """,
                (user["id"], preview["restaurant_id"]),
            )

        conn.commit()

    return {
        "order_id": order["id"],
        "status": order["status"],
        "total_amount": order["total_amount"],
        "delivery_address": order["delivery_address"],
        "estimated_eta_minutes": order["eta_minutes"],
        "created_at": order["created_at"].isoformat(),
        "items": order["items_json"],
    }


# ===================== ORDER SIMULATOR & TRACKING =====================

def track_order(user: dict, order_id: str) -> dict:
    """
    Mandatory M2 Order Lifecycle Simulator:
    Simulates: PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED
    based on real elapsed seconds.
    """
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT o.*, r.name as restaurant_name
                FROM orders o
                JOIN restaurants r ON o.restaurant_id = r.id
                WHERE o.id = %s AND o.user_id = %s
                """,
                (order_id, user["id"]),
            )
            order = cur.fetchone()
            if not order:
                raise HTTPException(status_code=404, detail="Order not found")

            current_status = order["status"]
            if current_status not in ("DELIVERED", "CANCELLED"):
                elapsed = (datetime.now(timezone.utc) - order["created_at"]).total_seconds()
                # Simulator timeline:
                # 0-30s: PLACED
                # 30-75s: ACCEPTED
                # 75-180s: PREPARING
                # 180-300s: OUT_FOR_DELIVERY
                # >300s: DELIVERED
                if elapsed >= 300:
                    simulated_status = "DELIVERED"
                elif elapsed >= 180:
                    simulated_status = "OUT_FOR_DELIVERY"
                elif elapsed >= 75:
                    simulated_status = "PREPARING"
                elif elapsed >= 30:
                    simulated_status = "ACCEPTED"
                else:
                    simulated_status = "PLACED"

                if simulated_status != current_status:
                    cur.execute(
                        "UPDATE orders SET status = %s, updated_at = NOW() WHERE id = %s",
                        (simulated_status, order_id),
                    )
                    conn.commit()
                    current_status = simulated_status

    return {
        "order_id": order["id"],
        "restaurant_name": order["restaurant_name"],
        "status": current_status,
        "total_amount": order["total_amount"],
        "delivery_address": order["delivery_address"],
        "items": order["items_json"],
        "estimated_eta_minutes": order["eta_minutes"],
    }


def _simulated_status(created_at, current_status: str) -> str:
    if current_status in ("DELIVERED", "CANCELLED"):
        return current_status
    elapsed = (datetime.now(timezone.utc) - created_at).total_seconds()
    if elapsed >= 300:
        return "DELIVERED"
    if elapsed >= 180:
        return "OUT_FOR_DELIVERY"
    if elapsed >= 75:
        return "PREPARING"
    if elapsed >= 30:
        return "ACCEPTED"
    return "PLACED"


def list_orders(user: dict) -> list[dict]:
    """List the user's orders, newest first, with simulated live statuses."""
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT o.*, r.name as restaurant_name
                FROM orders o
                JOIN restaurants r ON o.restaurant_id = r.id
                WHERE o.user_id = %s
                ORDER BY o.created_at DESC
                """,
                (user["id"],),
            )
            orders = cur.fetchall()
            changed = False
            for o in orders:
                simulated = _simulated_status(o["created_at"], o["status"])
                if simulated != o["status"]:
                    cur.execute(
                        "UPDATE orders SET status = %s, updated_at = NOW() WHERE id = %s",
                        (simulated, o["id"]),
                    )
                    o["status"] = simulated
                    changed = True
            if changed:
                conn.commit()

    return [
        {
            "order_id": o["id"],
            "restaurant_id": o["restaurant_id"],
            "restaurant_name": o["restaurant_name"],
            "status": o["status"],
            "total_amount": o["total_amount"],
            "delivery_address": o["delivery_address"],
            "items": o["items_json"],
            "estimated_eta_minutes": o["eta_minutes"],
            "created_at": o["created_at"].isoformat(),
        }
        for o in orders
    ]


def cancel_order(user: dict, order_id: str) -> dict:
    """Can only cancel if order is in PLACED or ACCEPTED status."""
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT * FROM orders WHERE id = %s AND user_id = %s",
                (order_id, user["id"]),
            )
            order = cur.fetchone()
            if not order:
                raise HTTPException(status_code=404, detail="Order not found")

            # Check simulated status first
            tracking = track_order(user, order_id)
            if tracking["status"] not in ("PLACED", "ACCEPTED"):
                raise HTTPException(
                    status_code=400,
                    detail=f"Cannot cancel order when status is '{tracking['status']}'",
                )

            cur.execute(
                "UPDATE orders SET status = 'CANCELLED', updated_at = NOW() WHERE id = %s",
                (order_id,),
            )
        conn.commit()

    return {"order_id": order_id, "status": "CANCELLED", "message": "Order successfully cancelled"}


# ===================== PREFERENCE MEMORY (G2) =====================

def get_preferences(user: dict) -> dict:
    """Return the user's saved taste preferences (never overrides safety profile)."""
    prefs = user.get("preferences")
    if isinstance(prefs, str):
        try:
            prefs = json.loads(prefs)
        except ValueError:
            prefs = {}
    return prefs if isinstance(prefs, dict) else {}


def remember_preference(user: dict, key: str, value: str) -> dict:
    """Persist one preference in users.preferences (JSONB merge, scoped to this user)."""
    clean_key = str(key or "").strip().lower()[:40]
    clean_value = str(value or "").strip()[:160]
    if not clean_key or not clean_value:
        raise HTTPException(status_code=400, detail="Preference needs both a key and a value")
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """UPDATE users
                   SET preferences = COALESCE(preferences, '{}'::jsonb) || %s::jsonb
                   WHERE id = %s
                   RETURNING preferences""",
                (json.dumps({clean_key: clean_value}), user["id"]),
            )
            row = cur.fetchone()
        conn.commit()
    return {"preferences": row["preferences"] if row else {}}


# ===================== ORDER MEMORY (G2) =====================

def get_order_memory(user: dict) -> dict:
    """Summarise past (non-cancelled) orders: favourite restaurant and usual dishes."""
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT o.restaurant_id, r.name as restaurant_name, o.items_json
                FROM orders o
                JOIN restaurants r ON r.id = o.restaurant_id
                WHERE o.user_id = %s AND o.status <> 'CANCELLED'
                ORDER BY o.created_at DESC
                LIMIT 20
                """,
                (user["id"],),
            )
            rows = cur.fetchall()

    if not rows:
        return {"favorite_restaurant": None, "usual_items": [], "orders_seen": 0}

    restaurant_counts: dict[str, list] = {}
    item_counts: dict[str, int] = {}
    for row in rows:
        rid = row["restaurant_id"]
        restaurant_counts.setdefault(rid, [row["restaurant_name"], 0])[1] += 1
        items = row["items_json"]
        if isinstance(items, str):
            try:
                items = json.loads(items)
            except ValueError:
                items = []
        for it in items or []:
            if isinstance(it, dict) and it.get("name"):
                item_counts[it["name"]] = item_counts.get(it["name"], 0) + int(it.get("quantity") or 1)

    fav_id, (fav_name, _count) = max(restaurant_counts.items(), key=lambda kv: kv[1][1])
    usual_items = [name for name, _ in sorted(item_counts.items(), key=lambda kv: kv[1], reverse=True)[:3]]
    return {
        "favorite_restaurant": fav_name,
        "favorite_restaurant_id": fav_id,
        "usual_items": usual_items,
        "orders_seen": len(rows),
    }
