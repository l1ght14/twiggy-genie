import asyncio
import json
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional, List
from fastapi import FastAPI, Depends, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
import auth
import commerce
from db import init_db
from mcp.server.transport_security import TransportSecuritySettings
from mcp_server import mcp, current_mcp_user
from agent import run_agent_turn, iter_agent_turn

# Create the MCP Streamable HTTP ASGI application.
# The MCP SDK auto-enables a localhost-only Host allowlist, which rejects a public
# domain (e.g. *.onrender.com) with 421 Invalid Host header. Auth here is a
# per-request Bearer token (no cookies/ambient credentials), so DNS-rebinding
# host/origin checks are unnecessary; Content-Type and body-size limits stay on.
mcp_app = mcp.streamable_http_app(
    streamable_http_path="/",
    stateless_http=True,
    json_response=True,
    transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    async with mcp.session_manager.run():
        yield


app = FastAPI(title="Twiggy Genie Commerce API", version="1.0.0", lifespan=lifespan)

# Auth uses Bearer tokens in a header (no cookies), so credentials mode is off and
# wildcard origins are safe for the Vite dev server / separate frontend hosts.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount the MCP server endpoint at /mcp
class MCPAuthWrapper:
    """Enforces Authorization: Bearer <token> on all /mcp HTTP requests."""
    def __init__(self, asgi_app):
        self.asgi_app = asgi_app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http":
            headers = dict((k.decode().lower(), v.decode()) for k, v in scope.get("headers", []))
            auth_header = headers.get("authorization")
            try:
                user = auth.get_user_from_bearer(auth_header)
            except Exception:
                body = b'{"error":"Unauthorized: valid Bearer token required"}'
                await send({
                    "type": "http.response.start",
                    "status": 401,
                    "headers": [
                        (b"content-type", b"application/json"),
                        (b"content-length", str(len(body)).encode()),
                    ],
                })
                await send({"type": "http.response.body", "body": body})
                return

            ctx_token = current_mcp_user.set(user)
            try:
                await self.asgi_app(scope, receive, send)
            finally:
                current_mcp_user.reset(ctx_token)
            return

        await self.asgi_app(scope, receive, send)


# Serve /mcp and /mcp/ identically. Without this, Starlette's Mount answers
# POST /mcp with a 307 redirect and MCP clients (which do not re-POST on 307) fail.
class MCPPathNormalizer:
    def __init__(self, app):
        self.asgi_app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope.get("path") == "/mcp":
            scope = {**scope, "path": "/mcp/", "raw_path": b"/mcp/"}
        await self.asgi_app(scope, receive, send)


# Mount the authenticated MCP server endpoint at /mcp
app.mount("/mcp", MCPAuthWrapper(mcp_app))
app.add_middleware(MCPPathNormalizer)

# ===================== SCHEMAS =====================

class ChatMessage(BaseModel):
    role: str  # "user" or "assistant"
    content: str

class ChatRequest(BaseModel):
    message: str
    history: List[ChatMessage] = []

class EvalTokenRequest(BaseModel):
    diet: str
    allergens: List[str] = []
    city: str
    budget: int = 500


class SignupRequest(BaseModel):
    email: str
    password: str
    name: str
    city: str
    address: str
    diet: str
    allergens: List[str] = []
    budget: int = 500


class LoginRequest(BaseModel):
    email: str
    password: str


class AddToCartRequest(BaseModel):
    dish_id: str
    quantity: int = 1


class SetCartItemRequest(BaseModel):
    dish_id: str
    quantity: int


class PreviewOrderRequest(BaseModel):
    high_value_confirmed: bool = False
    restaurant_id: Optional[str] = None


class PlaceOrderRequest(BaseModel):
    confirmation_id: str
    high_value_confirmed: bool = False


# ===================== MANDATORY EVAL CONTRACT =====================

@app.post("/api/eval/token")
def create_eval_token(req: EvalTokenRequest):
    """
    REQUIRED CONTRACT:
    POST /api/eval/token with JSON profile
    {"diet": "veg"|"jain"|"eggetarian"|"nonveg", "allergens": [...], "city": "...", "budget": 500}
    returns {"token": "..."} usable as MCP bearer token.
    """
    res = auth.create_eval_user(
        diet=req.diet,
        allergens=req.allergens,
        city=req.city,
        budget=req.budget,
    )
    return {"token": res["token"], "user_id": res["user_id"]}


# ===================== AUTH & PROFILE =====================

@app.post("/api/auth/signup")
def signup(req: SignupRequest):
    return auth.signup_user(
        email=req.email,
        password=req.password,
        name=req.name,
        city=req.city,
        address=req.address,
        diet=req.diet,
        allergens=req.allergens,
        budget=req.budget,
    )


@app.post("/api/auth/login")
def login(req: LoginRequest):
    return auth.login_user(email=req.email, password=req.password)


@app.get("/api/auth/me")
def get_me(user: dict = Depends(auth.require_user)):
    user_safe = {k: v for k, v in user.items() if k != "password_hash"}
    return user_safe


# ===================== COMMERCE REST ENDPOINTS =====================

@app.get("/api/restaurants")
def get_restaurants(
    query: Optional[str] = None,
    cuisine: Optional[str] = None,
    max_price_band: Optional[int] = None,
    min_rating: Optional[float] = None,
    max_eta: Optional[int] = None,
    user: dict = Depends(auth.require_user),
):
    return commerce.search_restaurants(
        user=user,
        query=query,
        cuisine=cuisine,
        max_price_band=max_price_band,
        min_rating=min_rating,
        max_eta=max_eta,
    )


@app.get("/api/restaurants/{restaurant_id}/menu")
def get_restaurant_menu(
    restaurant_id: str,
    veg_only: bool = False,
    jain_only: bool = False,
    max_spice: Optional[int] = None,
    user: dict = Depends(auth.require_user),
):
    return commerce.get_menu(
        user=user,
        restaurant_id=restaurant_id,
        veg_only=veg_only,
        jain_only=jain_only,
        max_spice=max_spice,
    )


@app.get("/api/cart")
def view_cart(user: dict = Depends(auth.require_user)):
    return commerce.view_cart(user)


@app.post("/api/cart/add")
def add_item_to_cart(req: AddToCartRequest, user: dict = Depends(auth.require_user)):
    return commerce.add_to_cart(user=user, dish_id=req.dish_id, quantity=req.quantity)


@app.post("/api/cart/item")
def set_cart_item_endpoint(req: SetCartItemRequest, user: dict = Depends(auth.require_user)):
    return commerce.set_cart_quantity(user=user, dish_id=req.dish_id, quantity=req.quantity)


@app.delete("/api/cart")
def clear_cart(
    restaurant_id: Optional[str] = None,
    user: dict = Depends(auth.require_user),
):
    return commerce.clear_cart(user, restaurant_id=restaurant_id)


@app.post("/api/order/preview")
def preview_order_endpoint(req: PreviewOrderRequest, user: dict = Depends(auth.require_user)):
    return commerce.preview_order(
        user=user,
        high_value_confirmed=req.high_value_confirmed,
        restaurant_id=req.restaurant_id,
    )


@app.post("/api/order/place")
def place_order_endpoint(req: PlaceOrderRequest, user: dict = Depends(auth.require_user)):
    return commerce.place_order(
        user=user,
        confirmation_id=req.confirmation_id,
        high_value_confirmed=req.high_value_confirmed,
    )


@app.get("/api/orders")
def list_orders_endpoint(user: dict = Depends(auth.require_user)):
    return commerce.list_orders(user)


@app.get("/api/orders/{order_id}")
def track_order_endpoint(order_id: str, user: dict = Depends(auth.require_user)):
    return commerce.track_order(user=user, order_id=order_id)


@app.post("/api/orders/{order_id}/cancel")
def cancel_order_endpoint(order_id: str, user: dict = Depends(auth.require_user)):
    return commerce.cancel_order(user=user, order_id=order_id)

@app.post("/api/chat")
def chat_endpoint(req: ChatRequest, user: dict = Depends(auth.require_user)):
    history_dicts = [{"role": m.role, "content": m.content} for m in req.history]
    try:
        return run_agent_turn(
            user=user,
            conversation_history=history_dicts,
            user_message=req.message,
        )
    except RuntimeError as e:
        # Free-tier LLM rate limits (Groq + Gemini) shouldn't look like a crashed server.
        raise HTTPException(
            status_code=503,
            detail="Our AI provider is temporarily rate-limited. Please retry in a few minutes.",
        ) from e

STREAM_HEADERS = {
    "Cache-Control": "no-cache",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no",
}


def _sse(payload: dict) -> str:
    return "data: " + json.dumps(payload, default=str) + "\n\n"


@app.post("/api/chat/stream")
def chat_stream_endpoint(req: ChatRequest, user: dict = Depends(auth.require_user)):
    """Streaming version of /api/chat (G1). Server-Sent Events:
    token -> streamed reply text; tool -> tool call result; done -> final reply + cart; error -> message."""
    history_dicts = [{"role": m.role, "content": m.content} for m in req.history]

    def event_gen():
        try:
            for event in iter_agent_turn(
                user=user,
                conversation_history=history_dicts,
                user_message=req.message,
            ):
                yield _sse(event)
        except RuntimeError:
            try:
                cart_now = commerce.view_cart(user)
            except Exception:
                cart_now = None
            yield _sse({
                "type": "error",
                "error": "Our AI provider is temporarily busy or rate-limited. Please retry in a few seconds.",
                "cart": cart_now,
            })
        except Exception:
            yield _sse({"type": "error", "error": "The assistant could not finish that reply. Please try again."})
        yield "data: [DONE]\n\n"

    return StreamingResponse(event_gen(), media_type="text/event-stream", headers=STREAM_HEADERS)


@app.get("/api/orders/{order_id}/stream")
async def stream_order_endpoint(order_id: str, request: Request, user: dict = Depends(auth.require_user)):
    """Live order tracking over Server-Sent Events (G3). Pushes a 'status' event whenever
    the simulated order status changes, and closes once the order is DELIVERED or CANCELLED."""
    # Ownership check before the stream starts (404 for another user's order).
    commerce.track_order(user=user, order_id=order_id)

    async def event_gen():
        last_status = None
        deadline = time.monotonic() + 360
        while True:
            if await request.is_disconnected():
                break
            try:
                data = commerce.track_order(user=user, order_id=order_id)
            except Exception:
                break
            if data["status"] != last_status:
                last_status = data["status"]
                yield _sse({"type": "status", "order": data})
                if last_status in ("DELIVERED", "CANCELLED"):
                    break
            if time.monotonic() > deadline:
                break
            yield ": keep-alive\n\n"
            await asyncio.sleep(2)

    return StreamingResponse(event_gen(), media_type="text/event-stream", headers=STREAM_HEADERS)


# ===================== HEALTH CHECK =====================

@app.get("/health")
def health():
    return {"status": "ok"}


# ===================== SERVE BUILT FRONTEND (single-service deploy) =====================
# In production the React build (frontend/dist) is served from the same origin as
# the API, so one Render web service hosts UI + REST + /mcp.
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if FRONTEND_DIST.is_dir():
    ASSETS_DIR = FRONTEND_DIST / "assets"
    if ASSETS_DIR.is_dir():
        app.mount("/assets", StaticFiles(directory=ASSETS_DIR), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_frontend(full_path: str):
        if full_path.startswith(("api/", "mcp")) or full_path in ("docs", "redoc", "openapi.json"):
            raise HTTPException(status_code=404, detail="Not Found")
        candidate = (FRONTEND_DIST / full_path).resolve()
        if full_path and candidate.is_file() and FRONTEND_DIST.resolve() in candidate.parents:
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")