"""Live end-to-end smoke test for a running Twiggy Genie instance.

Usage (from repo root, using the backend venv):
    backend\\.venv\\Scripts\\python.exe scripts/smoke.py http://127.0.0.1:8000
    backend\\.venv\\Scripts\\python.exe scripts/smoke.py https://<service>.onrender.com --chat

Covers: health + UI, eval token, signup/login/401s, multi-restaurant cart lifecycle,
preview/place/cancel/track, cross-user isolation, /mcp and /mcp/ with bearer auth
(8 tools, cross-surface cart consistency), and optionally one live chat turn.
"""
import asyncio
import sys
import time

import httpx

BASE = (sys.argv[1] if len(sys.argv) > 1 and not sys.argv[1].startswith("--") else "http://127.0.0.1:8000").rstrip("/")
RUN_CHAT = "--chat" in sys.argv
FAILS = []


def check(name, cond, detail=""):
    print(f"[{'PASS' if cond else 'FAIL'}] {name}" + (f" — {detail}" if detail else ""), flush=True)
    if not cond:
        FAILS.append(name)


def describe_exc(e):
    """Unwrap ExceptionGroup/__cause__ chains so transport errors are readable."""
    parts, cur = [], e
    for _ in range(5):
        parts.append(f"{type(cur).__name__}: {cur}")
        nxt = cur.exceptions[0] if getattr(cur, "exceptions", None) else getattr(cur, "__cause__", None)
        if not nxt or nxt is cur:
            break
        cur = nxt
    return " | ".join(parts)[:300]


def main():
    c = httpx.Client(timeout=60)
    stamp = int(time.time())

    # 1. health + SPA served
    r = c.get(BASE + "/health")
    check("health", r.status_code == 200 and r.json().get("status") == "ok", str(r.json()))
    r = c.get(BASE + "/")
    check("UI index.html", r.status_code == 200 and "<div id=\"root\">" in r.text and "Twiggy Genie" in r.text)
    r = c.get(BASE + "/api/definitely-not-a-route")
    check("unknown API path is 404 (not SPA)", r.status_code == 404)

    # 2. eval token contract
    r = c.post(BASE + "/api/eval/token", json={"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 600})
    ev = r.json()
    check("POST /api/eval/token", r.status_code == 200 and ev.get("token") and ev.get("user_id", "").startswith("EVAL_"), str(ev.get("user_id")))

    # 3. signup / login / bad credentials / no-auth
    email = f"smoke.{stamp}@example.com"
    pw = "SmokePass123"
    payload = {"email": email, "password": pw, "name": "Smoke User", "city": "Bengaluru",
               "address": "1 Test Street", "diet": "veg", "allergens": ["peanut"], "budget": 600}
    r = c.post(BASE + "/api/auth/signup", json=payload)
    check("signup", r.status_code == 200 and r.json().get("token"), str(r.status_code))
    H = {"Authorization": f"Bearer {r.json()['token']}"}
    r = c.post(BASE + "/api/auth/login", json={"email": email, "password": pw})
    check("login", r.status_code == 200 and r.json().get("token"), str(r.status_code))
    H = {"Authorization": f"Bearer {r.json()['token']}"}
    r = c.post(BASE + "/api/auth/login", json={"email": email, "password": "wrong-password"})
    check("wrong password 401", r.status_code == 401, str(r.status_code))
    r = c.get(BASE + "/api/cart")
    check("no-auth /api/cart 401", r.status_code == 401, str(r.status_code))
    r = c.get(BASE + "/api/auth/me", headers=H)
    check("/api/auth/me hides password_hash", r.status_code == 200 and "password_hash" not in r.json())

    # 4. pick two open restaurants with affordable dishes
    rests = c.get(BASE + "/api/restaurants", headers=H).json()
    picked = []
    for rest in [x for x in rests if x.get("is_open")]:
        menu = c.get(BASE + f"/api/restaurants/{rest['id']}/menu", headers=H).json()
        if menu.get("dishes") and menu["dishes"][0]["price"] * 2 + 30 <= 600:
            picked.append((rest, menu["dishes"][0]))
        if len(picked) == 2:
            break
    check("two open restaurants with dishes", len(picked) == 2, str([(p[0]["id"], p[1]["id"]) for p in picked]))
    (r1, d1), (r2, d2) = picked
    rid1, rid2 = r1["id"], r2["id"]

    # 5. add one dish from each restaurant -> two separate carts
    for d in (d1, d2):
        r = c.post(BASE + "/api/cart/add", headers=H, json={"dish_id": d["id"], "quantity": 1})
        check(f"add {d['id']}", r.status_code == 200, str(r.status_code))
    cart = c.get(BASE + "/api/cart", headers=H).json()
    check("cart holds both restaurants", sorted(x["restaurant"]["id"] for x in cart["carts"]) == sorted([rid1, rid2]),
          str([x["restaurant"]["id"] for x in cart["carts"]]))
    check("legacy cart keys still present", all(k in cart for k in ("items", "subtotal", "delivery_fee", "total_amount")))
    check("each cart pays ₹30 delivery", all(x["delivery_fee"] == 30 for x in cart["carts"]))

    # 6. set quantity / back
    r = c.post(BASE + "/api/cart/item", headers=H, json={"dish_id": d1["id"], "quantity": 2})
    qty = [i["quantity"] for cc in r.json()["carts"] for i in cc["items"] if i["dish_id"] == d1["id"]]
    check("set quantity 2", r.status_code == 200 and qty == [2], str(qty))
    r = c.post(BASE + "/api/cart/item", headers=H, json={"dish_id": d1["id"], "quantity": 1})
    check("set quantity 1", r.status_code == 200)

    # 7. preview rules
    r = c.post(BASE + "/api/order/preview", headers=H, json={})
    detail = r.json().get("detail", "") if r.headers.get("content-type", "").startswith("application/json") else r.text
    check("preview without restaurant_id -> 400 naming both", r.status_code == 400 and r1["name"] in detail and r2["name"] in detail, detail[:90])
    r = c.post(BASE + "/api/order/preview", headers=H, json={"restaurant_id": rid1})
    pv = r.json()
    check("preview with restaurant_id -> confirmation_id", r.status_code == 200 and str(pv.get("confirmation_id", "")).startswith("CONF_") and pv.get("expires_in_seconds") == 600)
    conf1 = pv["confirmation_id"]
    r = c.post(BASE + "/api/order/preview", headers=H, json={"restaurant_id": rid2})
    conf2 = r.json().get("confirmation_id")
    check("second preview (other restaurant)", r.status_code == 200 and bool(conf2))

    # 8. another user cannot spend this confirmation / read this order
    tok3 = c.post(BASE + "/api/eval/token", json={"diet": "veg", "allergens": [], "city": "Bengaluru", "budget": 500}).json()["token"]
    H3 = {"Authorization": f"Bearer {tok3}"}
    r = c.post(BASE + "/api/order/place", headers=H3, json={"confirmation_id": conf1})
    check("other user cannot use confirmation", r.status_code == 400, str(r.status_code))

    # 9. place -> PLACED, only that restaurant's cart cleared, replay rejected
    r = c.post(BASE + "/api/order/place", headers=H, json={"confirmation_id": conf1})
    order = r.json()
    check("place order", r.status_code == 200 and order.get("status") == "PLACED" and str(order.get("order_id", "")).startswith("ORD_"), str(order.get("order_id")))
    order_id = order["order_id"]
    r = c.post(BASE + "/api/order/place", headers=H, json={"confirmation_id": conf1})
    check("replay confirmation -> 400", r.status_code == 400, str(r.json().get("detail"))[:60])
    cart = c.get(BASE + "/api/cart", headers=H).json()
    check("only placed restaurant's cart cleared", [x["restaurant"]["id"] for x in cart["carts"]] == [rid2],
          str([x["restaurant"]["id"] for x in cart["carts"]]))

    # 10. track / cross-user 404 / cancel
    r = c.get(BASE + f"/api/orders/{order_id}", headers=H)
    check("track order", r.status_code == 200 and r.json().get("status") in ("PLACED", "ACCEPTED"), str(r.json().get("status")))
    r = c.get(BASE + f"/api/orders/{order_id}", headers=H3)
    check("cross-user track -> 404", r.status_code == 404, str(r.status_code))
    r = c.post(BASE + f"/api/orders/{order_id}/cancel", headers=H)
    check("cancel order", r.status_code == 200 and r.json().get("status") == "CANCELLED", str(r.json().get("status")))
    r = c.post(BASE + f"/api/orders/{order_id}/cancel", headers=H)
    check("cancel again -> 400", r.status_code == 400, str(r.json().get("detail"))[:60])

    # 11. clear remaining cart for one restaurant
    r = c.request("DELETE", BASE + "/api/cart", headers=H, params={"restaurant_id": rid2})
    check("clear one restaurant cart", r.status_code == 200 and c.get(BASE + "/api/cart", headers=H).json()["carts"] == [])

    # 12. MCP transport: no redirects, auth enforced, both paths work, 8 tools, shared cart
    r = c.post(BASE + "/mcp", json={}, follow_redirects=False)
    check("POST /mcp no token -> 401 (no redirect)", r.status_code == 401 and "location" not in r.headers, f"{r.status_code} loc={r.headers.get('location')}")
    r = c.post(BASE + "/mcp", json={}, headers={"Authorization": "Bearer bad"})
    check("POST /mcp bad token -> 401", r.status_code == 401, str(r.status_code))
    r = c.post(BASE + "/mcp/", json={}, headers={"Authorization": "Bearer bad"})
    check("POST /mcp/ bad token -> 401", r.status_code == 401, str(r.status_code))

    async def mcp_check(path):
        from mcp import ClientSession
        from mcp.client.streamable_http import streamable_http_client, create_mcp_http_client
        async with create_mcp_http_client(headers={"Authorization": f"Bearer {tok3}"}) as hc:
            async with streamable_http_client(BASE + path, http_client=hc) as streams:
                async with ClientSession(streams[0], streams[1]) as s:
                    await s.initialize()
                    tools = await s.list_tools()
                    names = sorted(t.name for t in tools.tools)
                    res = await s.call_tool("view_cart", {})
                    ok_cart = not res.is_error and "total_amount" in res.content[0].text
                    res2 = await s.call_tool("search_restaurants", {"cuisine": "Chinese"})
                    ok_search = not res2.is_error and '"name"' in res2.content[0].text and '"cuisine"' in res2.content[0].text
                    return names, ok_cart, ok_search

    for path in ("/mcp", "/mcp/"):
        try:
            names, ok_cart, ok_search = asyncio.run(mcp_check(path))
            check(f"MCP {path} 8 contract tools", len(names) == 8 and names == sorted(
                ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"]),
                f"{len(names)}: {names}")
            check(f"MCP {path} view_cart + search_restaurants", ok_cart and ok_search)
        except BaseException as e:  # noqa: BLE001 - report the transport error, don't crash the suite
            check(f"MCP {path} client session", False, describe_exc(e))

    # 13. MCP add_to_cart is visible through REST (one shared commerce engine)
    async def mcp_add():
        from mcp import ClientSession
        from mcp.client.streamable_http import streamable_http_client, create_mcp_http_client
        async with create_mcp_http_client(headers={"Authorization": f"Bearer {H3['Authorization'].split(' ', 1)[1]}"}) as hc:
            async with streamable_http_client(BASE + "/mcp", http_client=hc) as streams:
                async with ClientSession(streams[0], streams[1]) as s:
                    await s.initialize()
                    res = await s.call_tool("add_to_cart", {"dish_id": picked[0][1]["id"], "quantity": 1})
                    return res.is_error, res.content[0].text[:120]
    try:
        is_err, text = asyncio.run(mcp_add())
        rest_cart = c.get(BASE + "/api/cart", headers=H3).json()
        check("MCP add_to_cart visible in REST cart", not is_err and len(rest_cart.get("items", [])) == 1, text.replace("\n", " "))
    except BaseException as e:  # noqa: BLE001
        check("MCP add_to_cart visible in REST cart", False, describe_exc(e))

    # 14. optional live chat turn (uses an LLM call)
    if RUN_CHAT:
        r = c.post(BASE + "/api/chat", headers=H3, json={"message": "Clear my cart", "history": []})
        body = r.json() if r.status_code == 200 else {}
        tools = [t.get("tool") for t in body.get("tool_trace", [])]
        check("chat turn calls clear_cart tool", r.status_code == 200 and "clear_cart" in tools, f"status={r.status_code} tools={tools}")
        check("chat reply + fresh empty cart", bool(body.get("reply")) and body.get("cart", {}).get("carts") == [])
        check("chat returns token usage", bool(body.get("llm_calls")))

    print(f"\n{'ALL PASSED' if not FAILS else 'FAILED: ' + ', '.join(FAILS)}")
    sys.exit(1 if FAILS else 0)


if __name__ == "__main__":
    main()

