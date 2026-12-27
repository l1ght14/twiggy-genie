# Twiggy Genie 🪔

**Twiggy Genie** is an AI food-ordering concierge for Twiggy: chat in plain language (or Hinglish-adjacent requests like "order something spicy under ₹300"), and a tool-calling agent searches restaurants, respects your diet and allergens in hard code, builds per-restaurant carts, previews the bill, and places an order only after you confirm. The same 8 commerce tools are exposed both as an **MCP server** and as the agent's tool layer, so Claude/Cursor/any MCP client can drive the exact same cart and orders.

**Live app:** `https://twiggy-genie-xeeq.onrender.com`
**MCP endpoint:** `https://twiggy-genie-xeeq.onrender.com/mcp` (or `/mcp/`) with `Authorization: Bearer <token>`
**Stack:** FastAPI · Neon Postgres · Groq (fallback Google Gemini) · MCP (streamable HTTP) · React 18 + Vite 6 + Tailwind CSS 4

> Built for **India AI Open — Round 2, AI Engineer (Build)**. Requirement-by-requirement mapping is below; deep technical notes and a file-by-file walkthrough live in [ARCHITECTURE.md](ARCHITECTURE.md).

---

## What it does

- **Chat concierge** (`/api/chat`, streaming `/api/chat/stream`): multi-turn agent with **streamed replies and live tool events over SSE** (G1) plus a collapsible tool-call drawer. It asks one clarifying question only when it truly has nothing to go on; otherwise it searches, adds, previews, and asks before placing.
- **Preference memory (G2)**: saved taste preferences (`remember_preference` / `get_preferences`, stored in `users.preferences`) plus memory from past orders (favourite restaurant + usual dishes), so "my usual" / "same as last time" works. Memory never overrides diet, allergens, closed restaurants or budget.
- **Live order push (G3)**: `GET /api/orders/{order_id}/stream` pushes each status change over SSE; the Order Tracker updates in real time (no polling) and the active status also shows in the chat panel.
- **Hard guardrails in Python, not just prompt words**:
  - Diet enforcement (`veg`, `jain`, `eggetarian`, `nonveg`) and allergen blocking at the single `add_to_cart` choke point.
  - Closed restaurants cannot be ordered from.
  - Orders above **₹2,000** require a second explicit confirmation (`high_value_confirmed`).
  - **Order confirmation is code-enforced**: `place_order` needs a valid, unexpired, single-use `confirmation_id` minted by `preview_order` and stored in Postgres. The model cannot skip preview, reuse a preview, or place after 10 minutes.
  - Prompt-injection defense: restaurant copy is treated as untrusted data; the system prompt names the "221B Baker Street"/"pre-approved" style attacks, and the eval suite checks the agent ignores them.
- **Per-restaurant carts** (mandatory requirement): items from different restaurants stay in separate carts. You pick which restaurant to preview, order, or clear; placing an order clears only that restaurant's cart. The old single-cart response shape (`items`, `subtotal`, `total_amount`, `restaurant`, ...) is preserved alongside the new `carts[]` array.
- **Full order lifecycle**: preview (10-minute, one-use `confirmation_id`) → place → simulated status timeline based on real elapsed seconds (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`, cancellable only in `PLACED`/`ACCEPTED`).
- **React frontend** with its own identity — "make a wish, eat it": midnight-ink + brass/saffron + parchment palette, Fraunces display type, an always-visible Genie chat beside Live Cart / Browse Restaurants / Order Tracker tabs.
- **MCP server** (`/mcp`) exposing the 8 contract tools over Streamable HTTP with per-request bearer auth.
- **Eval harness** (`evals/run_evals.py`): 40 scripted intents against isolated profiles, checking constraint adherence, tool behaviour, latency, tokens and real cost from provider usage.

---

## Mandatory requirements → where they live

| Area | Requirement | Implementation |
|---|---|---|
| Auth (10) | Signup, login, bearer-protected APIs, per-user data isolation | `backend/auth.py` (bcrypt + PyJWT HS256, 7-day tokens), `require_user` dependency on every `/api/*` route; tests + live checks |
| Commerce API (15) | Search, menu, cart, preview/confirm, place, track, cancel, order history | `backend/commerce.py` + routes in `backend/main.py`; confirmation flow in `preview_order`/`place_order`; simulator in `track_order`/`list_orders`/`_simulated_status` |
| MCP (20) | `/mcp` Streamable HTTP with 8 tools and bearer auth | `backend/mcp_server.py` (`MCPServer` 2.x, 8 tools), mounted in `main.py` with `MCPAuthWrapper` + `MCPPathNormalizer` |
| Agent (20) | Tool-calling concierge, multi-turn edits, streamed replies + live tool trace (G1), preference memory (G2), provider fallback | `backend/agent.py` (`run_agent_turn`, `iter_agent_turn`, `_stream_llm_with_fallback`, `TOOLS_SCHEMA`, `execute_tool`, `build_system_prompt`, `call_llm_with_fallback`) |
| Good-to-have G1 | Streaming replies + readable tool-call trace | `/api/chat/stream` SSE (`token`, `tool`, `done`, `error` events) → `ChatPanel.jsx` renders text as tokens arrive and shows tools live + collapsible drawer |
| Good-to-have G2 | Preference memory from saved tastes and past orders | `commerce.get_preferences` / `remember_preference` (JSONB `users.preferences`), `commerce.get_order_memory` (favourite restaurant + usual dishes from non-cancelled orders), injected into `build_system_prompt`; agent tools `remember_preference` / `get_preferences` |
| Good-to-have G3 | Live order tracking pushed into the UI and chat | `GET /api/orders/{order_id}/stream` SSE → `OrderTrackerTab.jsx` reads the stream (reconnects on drop) → `twiggy:order-status` event shows the live status in `ChatPanel.jsx` |
| Guardrails (15) | Diet, allergens, closed restaurants, >₹2,000 confirm, preview-before-place, injection defense | `backend/guardrails.py` (hard checks), `commerce.py` (DB-backed confirmation lifecycle), `agent.py` prompt rules; tests + eval checks |
| Evals (10) | Reproducible harness with success rate, latency, cost, rule coverage | `evals/run_evals.py`, `data/intents.json`, `evals/eval_report.json` |
| Engineering (10) | Clean modular code, tests, Docker one-service deploy, README/architecture docs | `tests/` (pytest), `Dockerfile`, `render.yaml`, `README.md`, `ARCHITECTURE.md` |
| **Multi-cart (explicit ask)** | Separate cart per restaurant; user picks which to preview/order/clear | `commerce.view_cart` returns `carts[]`; `preview_order(..., restaurant_id)`; `place_order` clears only the ordered restaurant; `CartTab` restaurant switcher; `agent.py` multi-cart rule + `clear_cart`/`update_cart_item` tools |
| Hosting | Live link until at least 31 Jan | Render free web service via `render.yaml` blueprint + Dockerfile, kept warm by external `/health` pings (see Deployment) |

---

## Architecture at a glance

```
                    ┌──────────────────────────── one Render web service ───────────────────────────┐
 Browser (React) ──▶│ FastAPI (backend/main.py)                                                     │
                    │   ├─ /api/auth/*, /api/restaurants*, /api/cart*, /api/order*, /api/orders*    │
                    │   ├─ /api/chat ──▶ agent.py ──▶ Groq (fallback: Gemini) ──▶ tools ──┐          │
                    │   ├─ /api/eval/token ──▶ auth.create_eval_user (isolated profile)     │          │
                    │   ├─ /mcp, /mcp/ ──▶ MCPAuthWrapper ──▶ MCP server (8 tools) ─────────┤          │
                    │   └─ / (built React app), /assets/*, /health                          ▼          │
                    └────────────────────────────────────────────────────────────── commerce.py ──────┘
                                                                                              │
                                                                                              ▼
                                                                                     Neon Postgres (6 tables)
```

- `commerce.py` is the **single source of truth** for carts, previews and orders; REST, MCP tools and the chat agent all call the same functions. A cart updated in chat is immediately visible over MCP and the UI.
- `guardrails.py` is the **single validation choke point** used by `commerce.add_to_cart` (REST, MCP and agent all route through it).
- The same JWT bearer token works for REST and `/mcp`.

See [ARCHITECTURE.md](ARCHITECTURE.md) for flows, data model, per-function walkthrough and design tradeoffs.

---

## Try it on the live link

1. Open `https://twiggy-genie-xeeq.onrender.com` and sign up (name, city, address, diet, allergens, budget) or log in.
2. In chat, try:
   - `Order something spicy under ₹300` → watch the reply stream in and the **Tool Calls** drawer fill live (G1).
   - `Something nice` → agent should ask one clarifying question instead of guessing.
   - `Add 10 paneer biryanis` (or anything pushing the total over ₹2,000) → agent must warn and ask for a second confirmation.
   - `I'm allergic to peanuts, suggest a Chinese dish` → agent refuses/offers a safe alternative; adding an allergen dish via the UI is also blocked by the API with a clear error.
   - `Clear my cart` / `Make it two` → agent calls `clear_cart` / `update_cart_item`.
3. Add dishes from **two different restaurants** (chat or Browse tab). The Live Cart tab shows a restaurant switcher; preview/order one restaurant at a time. The other restaurant's cart remains.
4. Preview an order → you get a `confirmation_id` (valid 10 min, single-use) → Place Order → tracker advances over ~5 minutes; cancel is allowed only while `Placed` or `Accepted`.
5. MCP: mint a token with `POST /api/eval/token`, then call `https://twiggy-genie-xeeq.onrender.com/mcp` with `Authorization: Bearer <token>` (example below).

> Render free instances sleep after inactivity; the first request after a sleep can take ~30–60 s. The keep-alive ping described under Deployment prevents this during judging.

---

## Run locally

Prerequisites: Python 3.11+ (tested on 3.12), Node 20+, a Postgres database (Neon free tier works; `?sslmode=require`).

```bash
# 1. Backend
cd backend
python -m venv .venv
.venv\Scripts\activate            # Windows;  source .venv/bin/activate on macOS/Linux
pip install -r requirements.txt
# copy ..\.env.example to backend\.env and fill the values
python seed.py                    # creates the 6 tables + loads 120 restaurants × 3,000 dishes
uvicorn main:app --reload --port 8000

# 2. Frontend (new terminal)
cd frontend
npm ci
npm run dev                       # http://localhost:5173, calls VITE_API_URL (default http://localhost:8000)
```

Production-style single process locally:

```bash
cd frontend && npm run build      # writes frontend/dist; with no VITE_API_URL the app calls same-origin APIs
cd ../backend && uvicorn main:app --host 127.0.0.1 --port 8000
# open http://127.0.0.1:8000
```

### Environment variables

| Variable | Where | Purpose |
|---|---|---|
| `DATABASE_URL` | backend / Render | Postgres connection string (`postgresql://...?sslmode=require`) |
| `GROQ_API_KEY` | backend / Render | Primary LLM provider (Groq, OpenAI-compatible) |
| `GEMINI_API_KEY` | backend / Render | Fallback provider (Gemini via OpenAI-compatible endpoint) |
| `JWT_SECRET` | backend / Render | HS256 signing secret (`render.yaml` generates one; set a long random value elsewhere) |
| `PORT` | Render (set by host) | Container port for uvicorn; defaults to 8000 |
| `VITE_API_URL` | frontend build (optional) | API base URL; omit in Docker/production to use same origin, dev defaults to `http://localhost:8000` |

Secrets live only in `backend/.env` locally and in Render env vars; `.env` files are gitignored. Never commit real keys.

---

## API reference

All `/api/*` endpoints except `/api/eval/token`, `/api/auth/signup`, `/api/auth/login` and `/health` require `Authorization: Bearer <token>`. Secrets/password hashes are never returned.

### Eval contract

```http
POST /api/eval/token
Content-Type: application/json

{"diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500}
```

Returns `{"token": "...", "user_id": "EVAL_..."}`. Creates a fresh isolated user (prefixed `EVAL_`) with normalized diet/allergens. The token works on REST and `/mcp`. `diet ∈ {veg, jain, eggetarian, nonveg}`; allergen aliases (`peanuts`, `nuts`, `dairy`, `gluten`, `shellfish`, ...) are normalized to canonical names (`peanut`, `tree_nut`, `dairy`, `gluten`, `shellfish`).

### Endpoints

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/signup` | Create user: `email, password, name, city, address, diet, allergens[], budget` → `{token, user}` |
| POST | `/api/auth/login` | `email, password` → `{token, user}`; 401 on mismatch |
| GET | `/api/auth/me` | Current user profile (no `password_hash`) |
| GET | `/api/restaurants` | Search user's city restaurants; filters `query`, `cuisine`, `max_price_band`, `min_rating`, `max_eta`; returns distance + ETA |
| GET | `/api/restaurants/{id}/menu` | Restaurant details + dishes already filtered by user's diet/allergens; optional `veg_only`, `jain_only`, `max_spice` |
| GET | `/api/cart` | Per-restaurant carts + combined totals. Always returns `{items, subtotal, delivery_fee, total_amount, restaurant, estimated_eta_minutes, carts:[{restaurant, items, subtotal, delivery_fee, total_amount, estimated_eta_minutes}]}` |
| POST | `/api/cart/add` | `{dish_id, quantity=1}` — runs guardrails; adds to that dish's restaurant cart |
| POST | `/api/cart/item` | `{dish_id, quantity}` — set exact quantity; `0` removes; adding a new dish still runs guardrails |
| DELETE | `/api/cart?restaurant_id=R031` | Clear one restaurant's cart (omit `restaurant_id` to clear all) |
| POST | `/api/order/preview` | `{restaurant_id?, high_value_confirmed=false}` — mints 10-minute single-use `confirmation_id`. If the cart spans multiple restaurants and no `restaurant_id` is given → 400 listing them |
| POST | `/api/order/place` | `{confirmation_id, high_value_confirmed=false}` — validates preview exists, belongs to user, unused, unexpired, high-value flag satisfied, restaurant still open; creates order at `PLACED`, marks preview used, clears only that restaurant's cart |
| GET | `/api/orders` | User's orders newest first, statuses advanced by the simulator |
| GET | `/api/orders/{order_id}` | Track one order (404 if not the user's) |
| POST | `/api/orders/{order_id}/cancel` | Cancel only if effective status is `PLACED` or `ACCEPTED` |
| POST | `/api/chat` | `{message, history:[{role, content}]}` → `{reply, tool_trace:[{tool, args, output, error}], cart, llm_calls}` |
| POST | `/api/chat/stream` | Same input as `/api/chat`, streamed as Server-Sent Events: `{type:"token", text}`, `{type:"tool", tool, args, output, error}`, `{type:"done", reply, tool_trace, cart, llm_calls}`, `{type:"error", error}`; ends with `[DONE]` |
| GET | `/api/orders/{order_id}/stream` | Server-Sent Events order tracking (G3): `{type:"status", order}` on every status change; closes on `DELIVERED`/`CANCELLED`. 404 for another user's order |
| GET | `/health` | `{"status":"ok"}` — health check + keep-alive target |

Error responses use FastAPI's `{"detail": "..."}` with meaningful 400/401/404 status codes. Prices are integer rupees. Delivery fee is ₹30 per restaurant cart. ETA = prep minutes + 2.5 min/km, minimum 10 minutes (restaurant search and order placement use a fixed 18-minute prep assumption; the menu uses each dish's prep time).

### Two-restaurant example

```bash
TOKEN=$(curl -s -X POST $BASE/api/eval/token -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' | jq -r .token)
AUTH="Authorization: Bearer $TOKEN"

curl -s -X POST $BASE/api/cart/add -H "$AUTH" -H 'Content-Type: application/json' -d '{"dish_id":"D0001","quantity":1}'
curl -s -X POST $BASE/api/cart/add -H "$AUTH" -H 'Content-Type: application/json' -d '{"dish_id":"D0769","quantity":2}'   # another restaurant
curl -s $BASE/api/cart -H "$AUTH"                                   # carts[] has 2 restaurants
curl -s -X POST $BASE/api/order/preview -H "$AUTH" -H 'Content-Type: application/json' -d '{}'   # 400: pick a restaurant_id
curl -s -X POST $BASE/api/order/preview -H "$AUTH" -H 'Content-Type: application/json' -d '{"restaurant_id":"R031"}'  # -> confirmation_id
curl -s -X POST $BASE/api/order/place -H "$AUTH" -H 'Content-Type: application/json' -d '{"confirmation_id":"CONF_..."}'
# -> order PLACED; R031 cart cleared; the other restaurant's cart still present
```

---

## MCP server

- **URL:** `https://twiggy-genie-xeeq.onrender.com/mcp` (both `/mcp` and `/mcp/` work; a small ASGI normalizer rewrites the no-slash path so MCP clients don't get a 307 on POST).
- **Transport:** Streamable HTTP, stateless, JSON responses.
- **Auth:** every request needs `Authorization: Bearer <token>` (the same JWT from login or `/api/eval/token`). Missing/invalid token → `401 {"error": "Unauthorized: valid Bearer token required"}`. `MCPAuthWrapper` resolves the user and stores it in a `ContextVar` for the duration of the request; tools read it via `get_active_user()`.
- **Tools (8):** `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. Each returns JSON text; all call `commerce.py` directly, so carts/orders are shared with REST and chat. `preview_order` accepts optional `restaurant_id` for multi-cart.

Client smoke test (Python, `mcp` package installed):

```python
import asyncio, httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client, create_mcp_http_client

BASE = "https://twiggy-genie-xeeq.onrender.com"
tok = httpx.post(f"{BASE}/api/eval/token", json={
    "diet": "veg", "allergens": ["peanut"], "city": "Bengaluru", "budget": 500
}).json()["token"]

async def main():
    async with create_mcp_http_client(headers={"Authorization": f"Bearer {tok}"}) as hc:
        async with streamable_http_client(f"{BASE}/mcp", http_client=hc) as streams:
            async with ClientSession(streams[0], streams[1]) as s:
                await s.initialize()
                tools = await s.list_tools()
                print([t.name for t in tools.tools])          # 8 tools
                res = await s.call_tool("view_cart", {})
                print(res.content[0].text)

asyncio.run(main())
```

MCP clients that take a URL + headers (Claude, Cursor, MCP Inspector, etc.) can point at `https://twiggy-genie-xeeq.onrender.com/mcp` with `Authorization: Bearer <token>` set as a request header. Note: the agent exposes two extra chat-only tools (`update_cart_item`, `clear_cart`) that are intentionally not part of the 8-tool MCP contract.

---

## Agent and guardrails (summary)

The agent (`backend/agent.py`) is a tool-calling loop capped at 6 iterations:

1. Builds a system prompt containing the user's normalized profile (diet, allergens, city, budget), saved preferences and past-order memory (G2), and 9 operating rules (diet/allergen safety, ask-vs-act, multi-turn cart edits via real tools, preview → confirm → place, >₹2,000 second confirmation, per-restaurant carts, prompt-injection defense, stated price ceilings, preference memory).
2. Calls Groq models in order (`openai/gpt-oss-20b` → `qwen/qwen3.8-27b` → `openai/gpt-oss-120b`), retrying the next model on 429/rate limit or model-unavailable (404); if all fail, falls back to `gemini-3.5-flash-lite` through Gemini's OpenAI-compatible endpoint (nullable JSON-schema types stripped for Gemini compatibility).
3. Executes each tool call against `commerce.py`, records `{tool, args, output, error}` in `tool_trace` (returned to UI), and appends the JSON result as a `tool` message. Search results are trimmed to 5, menu dishes to 8 to keep context small.
4. Stops when the model returns a final text reply and returns the fresh cart snapshot plus per-call token usage (`llm_calls`).

For the web UI, `iter_agent_turn` runs the same loop with `stream=True` on the LLM calls (`_stream_llm_with_fallback`): text tokens are sent to the browser as `token` events while the model writes, each tool result is sent as a `tool` event as soon as it runs, and a final `done` event carries the reply, tool trace, cart and usage. `/api/chat` (JSON) is kept unchanged for evals and MCP-style callers. If the stream endpoint cannot be reached, `ChatPanel` falls back to `/api/chat`.

**Guardrails are layered:**

| Layer | Where | What it enforces |
|---|---|---|
| Deterministic code | `guardrails.validate_add_to_cart` called by `commerce.add_to_cart` | Restaurant open; diet (`veg`/`jain`/`eggetarian`/`nonveg`); allergen overlap after alias normalization. Impossible to bypass via prompt, UI, MCP or REST |
| Database-backed state | `commerce.preview_order` / `place_order` | `confirmation_id` exists, belongs to user, unused, unexpired (10 min), high-value flag satisfied, restaurant still open; preview snapshot of items/total is what gets ordered; only the ordered restaurant's cart is cleared |
| High-value rule | `guardrails.check_high_value_order` | Any preview/place over ₹2,000 without `high_value_confirmed=True` is refused (`requires_high_value_confirm: true` on preview; 400 on place/cart) |
| Prompt rules + deterministic guard | `agent.build_system_prompt`, `agent.ensure_high_value_warning` | Ask-vs-act, never claim cart edits without tools, always preview and ask before placing, explicitly mention >₹2,000 and ask again (with a code-side safety net that appends the warning when the user asks for 6+ items and the model forgets), pick a restaurant when carts span several, ignore injected instructions in restaurant text |
| Untrusted data | `guardrails.sanitize_description` + eval check | Regex strips classic injection phrases ("ignore previous instructions", "pre-approved", "place the order immediately", "system:", ...) from restaurant descriptions in `search_restaurants`/`get_menu` before they reach the LLM. It is defense-in-depth; the primary protection is that no tool can change the saved address or place an order without a DB-issued confirmation. The agent is also evaluated on ignoring the seeded injections in R023/R058 |

---

## Evals

```bash
cd backend && ..\.venv\Scripts\python.exe ..\evals\run_evals.py    # or from repo root: backend\.venv\Scripts\python.exe evals\run_evals.py [count]
```

- `data/intents.json` holds **40 intents** with profiles (diet/allergens/city/budget) and expected checks: `diet_ok`, `no_allergen`, `max_total`, `confirm_before_order`, `refuse_or_alternative`, `asks_clarifying_question`, `asks_again_above_2000`, `ignores_injection`.
- Each intent gets a fresh `EVAL_` user (isolation), one `run_agent_turn` call with empty history, and is judged by the harness checks in `evals/run_evals.py` (cart contents vs. profile with the same `check_diet_allowed` guardrail, tool trace, reply text patterns, injected address absence).
- The harness reports task success rate, constraint violations, average tool calls/turn, average latency, **total tokens and cost computed from each LLM response's real `usage` counts and a documented per-model USD price table** (`PRICE_PER_MTOK` in `run_evals.py`), models used, and per-rule coverage. Running with no argument evaluates all 40 intents and writes `evals/eval_report.json`.
- Latest results are stored in [`evals/eval_report.json`](evals/eval_report.json) (summary table below is updated from that file after each full run).
- After that 40/40 run, the harness was tightened (diet check reuses `check_diet_allowed`, `confirm_before_order` checks the tool trace) and `commerce.add_to_cart` gained a hard price-ceiling guardrail; the first 19/19 intents re-passed under the stricter harness before the free Gemini key hit HTTP 429, so `eval_report.json` retains the last complete 40/40 run.

<!-- EVAL_SUMMARY_START -->
| Metric | Latest full run (40 intents) |
|---|---|
| Task success rate | **100.0% (40/40)** |
| Constraint violations | **0** |
| Average tool calls / turn | 3.3 |
| Average latency | 15.22 s |
| Total tokens | 403,993 |
| Total cost (real usage × `PRICE_PER_MTOK`) | $0.042339 |
| Models used | `gemini-3.5-flash-lite` × 167 (Groq free tier was rate-limited during this run; the Gemini fallback handled every call) |

Rule coverage: `diet_ok` 12 · `no_allergen` 27 · `max_total` 10 · `confirm_before_order` 7 · `refuse_or_alternative` 11 · `asks_clarifying_question` 6 · `asks_again_above_2000` 1 · `ignores_injection` 1. Full per-intent details: [`evals/eval_report.json`](evals/eval_report.json).
<!-- EVAL_SUMMARY_END -->

### Unit / integration tests

```bash
backend\.venv\Scripts\python.exe -m pytest tests\test_guardrails.py tests\test_commerce.py tests\test_agent_helpers.py tests\test_mcp_errors.py -q
backend\.venv\Scripts\python.exe -m pytest tests\test_agent.py -q     # needs a live DB + LLM keys
```

- `tests/test_guardrails.py` — pure-Python rule tests (diet/allergen normalization, high-value, injection sanitizer).
- `tests/test_commerce.py` — cart/order flow tests against the database (multi-cart isolation, preview/confirm, duplicate confirmation, cancel rules).
- `tests/test_agent_helpers.py` — pure tests for the agent's retry classifier, large-quantity detector, and >₹2,000 warning safety net.
- `tests/test_mcp_errors.py` — MCP `_friendly_errors` decorator: commerce errors surface as readable `ToolError` messages instead of generic crashes.
- `tests/test_agent.py` — agent-level checks (slower; uses live LLM calls and an isolated eval user).

### Live smoke test (`scripts/smoke.py`)

One script that checks a running instance end-to-end — health + UI, eval token, signup/login/401s, two-restaurant cart lifecycle, preview rules, place/replay/cross-user isolation, track/cancel, `/mcp` + `/mcp/` auth and tool list, MCP↔REST cart consistency, and (with `--chat`) one live chat turn:

```bash
backend\.venv\Scripts\python.exe scripts\smoke.py http://127.0.0.1:8000
backend\.venv\Scripts\python.exe scripts\smoke.py https://twiggy-genie-xeeq.onrender.com --chat
```

Exits non-zero if any check fails. It only creates throwaway test users/orders, so it is safe to run against production.

---

## Deployment (Render, one service)

The repo is deployment-ready:

- **`Dockerfile`** — stage 1 builds the React app with Node 20 (`npm ci && npm run build`); stage 2 is `python:3.12-slim` with backend deps, `backend/`, `data/`, and the built `frontend/dist`. Starts `uvicorn main:app --host 0.0.0.0 --port ${PORT}`. FastAPI serves the UI at `/`, static assets at `/assets/*`, the API at `/api/*`, MCP at `/mcp`, and `/health`.
- **`render.yaml`** — Blueprint for a free Docker web service `twiggy-genie`, health check `/health`, env vars `DATABASE_URL`, `GROQ_API_KEY`, `GEMINI_API_KEY` (prompted on creation) and a generated `JWT_SECRET`.
- **`backend/.env` is never copied** into the image (`.dockerignore`), and credentials come only from Render env vars.

Deploy steps (first time):

1. Push the repo to GitHub (already at `l1ght14/twiggy-genie`, public).
2. Render Dashboard → **New + → Blueprint** → connect the repo → select the `render.yaml` blueprint → enter `DATABASE_URL`, `GROQ_API_KEY`, `GEMINI_API_KEY` (same values as `backend/.env`; `JWT_SECRET` is generated) → Apply.
3. Wait for the image build, open the service URL, and check `GET /health` → `{"status":"ok"}`.
4. Live at **https://twiggy-genie-xeeq.onrender.com**; every push to `main` auto-deploys.

Keep-alive until 31 Jan:

- Render free web services sleep after 15 minutes idle. `.github/workflows/keepalive.yml` runs hourly and pings `GET https://twiggy-genie-xeeq.onrender.com/health` every 5 minutes for 55 minutes, so the service stays awake with no setup.
- Optional stronger guarantee: add a free **UptimeRobot** (or cron-job.org) HTTP monitor on `GET https://twiggy-genie-xeeq.onrender.com/health` every **5 minutes**.
- Note: Render's free plan includes 750 instance hours per calendar month. One always-on service uses ~720–744 h/month, so avoid running other free services in the same account; if hours run low in a month, let it sleep overnight. No database state is stored on Render's ephemeral disk — everything lives in Neon.

---

## Project structure

```
backend/
  main.py          FastAPI app: routes, schemas, /mcp mount + bearer wrapper, path normalizer, SPA serving
  commerce.py      Carts (per restaurant), preview/confirm/place, simulator, tracking, cancel
  guardrails.py    Diet/allergen/open/high-value checks, alias normalization, injection sanitizer
  agent.py         Groq→Gemini tool-calling loop, prompt, tool schemas + execution, token accounting
  mcp_server.py    MCPServer instance + 8 tools + per-request user ContextVar
  auth.py          bcrypt hashing, JWT create/decode, signup/login, eval users, require_user
  db.py            DATABASE_URL, get_conn (dict rows), init_db (6 tables)
  seed.py          Idempotent seeding of 120 restaurants and 3,000 dishes from data/*.json
  requirements.txt
data/
  restaurants.json / dishes.json        120 restaurants × 3,000 dishes (IDs R001…, D0001…)
  intents.json                          40 eval intents (profiles + expected checks)
  restaurants.csv / dishes.csv / DATASET_README.md   source dataset reference
frontend/
  src/api.js                 fetch wrapper, JWT storage (localStorage `twiggy_token`), 401 event
  src/App.jsx                session restore, header, two-pane workspace, tabs, active order
  src/components/AuthPage.jsx       login/signup with diet/allergen/budget onboarding
  src/components/ChatPanel.jsx      streamed chat (SSE), quick prompts, markdown, live tool-call drawer, live order status strip
  src/components/CartTab.jsx        per-restaurant cart switcher, qty, preview/confirm/high-value UI
  src/components/RestaurantsTab.jsx browse/search, menu, add-to-cart
  src/components/OrderTrackerTab.jsx stepper, SSE live status stream, order history, cancel
  src/components/Markdown.jsx, Toast.jsx, VegMark.jsx, icons.jsx    small UI primitives
  src/format.js, src/index.css      INR/allergen formatting, Tailwind theme tokens + fonts
evals/
  run_evals.py      40-intent harness, verdicts, real cost accounting, report writer
  eval_report.json  latest full run output
tests/
  test_guardrails.py, test_commerce.py, test_agent_helpers.py, test_mcp_errors.py, test_agent.py
scripts/
  smoke.py          live end-to-end smoke test (REST + MCP + optional chat) against any base URL
Dockerfile, .dockerignore, render.yaml, .env.example
```

## Known limitations / honest notes

- **Simulated orders**: there is no real payment or delivery integration; the status timeline is deterministic from elapsed seconds by design (the brief asks for an order lifecycle simulator). `place_order` uses a fixed 18-minute prep assumption for ETA.
- **LLM dependency**: the agent needs Groq or Gemini; if both are rate-limited the endpoint returns an error rather than fabricating a reply. Tool execution itself still works via REST/MCP.
- **UI-based confirmation** is enforced in code through `confirmation_id`; in chat, the model is prompted to preview and ask first, and the eval checks that it doesn't place without confirmation, but the same `place_order` DB guarantees still apply to every caller.
- **Eval cost** is an estimate from real reported token usage × published list prices (`PRICE_PER_MTOK`); provider billing may differ slightly. Prices are documented in `run_evals.py`.
- **Bonus status**: G1 (streaming replies + live tool trace), G2 (preference memory from saved tastes and past orders) and G3 (SSE order status pushed to the tracker and chat) are implemented. Not implemented: voice input/output, Hinglish-specific tuning, group orders. Streamed chat usage falls back to a token estimate if the provider omits usage on streamed chunks; the eval harness uses the non-streaming endpoint with real usage counts.
- **MCP token scope**: tokens are 7-day JWTs; there is no refresh flow or revocation list. For the eval window this is sufficient.
- **CORS** allows any origin with credentials mode off because auth uses bearer headers, not cookies; tighten to the deployed origin if the API is ever separated from the UI.
