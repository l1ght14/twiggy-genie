import json
import os
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

import bcrypt
import jwt
from fastapi import Header, HTTPException

from db import get_conn
from guardrails import normalize_allergens, normalize_diet

JWT_SECRET = os.getenv("JWT_SECRET", "dev-secret-change-me")
JWT_ALGO = "HS256"

# Default city centers matching the 6 cities in restaurants.json
CITY_COORDS = {
    "bengaluru": ("Bengaluru", 12.9716, 77.5946),
    "bangalore": ("Bengaluru", 12.9716, 77.5946),
    "mumbai": ("Mumbai", 19.0760, 72.8777),
    "delhi": ("Delhi", 28.6139, 77.2090),
    "hyderabad": ("Hyderabad", 17.3850, 78.4867),
    "chennai": ("Chennai", 13.0827, 80.2707),
    "pune": ("Pune", 18.5204, 73.8567),
}


def resolve_city(city: str) -> tuple[str, float, float]:
    key = (city or "Bengaluru").strip().lower()
    return CITY_COORDS.get(key, ("Bengaluru", 12.9716, 77.5946))


def hash_password(password: str) -> str:
    pw_bytes = password.encode("utf-8")[:72]
    return bcrypt.hashpw(pw_bytes, bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    pw_bytes = password.encode("utf-8")[:72]
    return bcrypt.checkpw(pw_bytes, password_hash.encode("utf-8"))


def create_token(user_id: str) -> str:
    payload = {
        "sub": user_id,
        "exp": datetime.now(timezone.utc) + timedelta(days=7),
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGO)


def decode_token(token: str) -> str:
    try:
        payload = jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGO])
        user_id = payload.get("sub")
        if not user_id:
            raise HTTPException(status_code=401, detail="Invalid token payload")
        return user_id
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="Invalid or expired token")


def get_user_by_id(user_id: str) -> Optional[dict]:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM users WHERE id = %s", (user_id,))
            return cur.fetchone()


def get_user_from_bearer(authorization: Optional[str]) -> dict:
    """Validate 'Authorization: Bearer <token>' and return the user row."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Missing Bearer token")
    token = authorization.split(" ", 1)[1].strip()
    user_id = decode_token(token)
    user = get_user_by_id(user_id)
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    return user


def require_user(authorization: Optional[str] = Header(default=None)) -> dict:
    return get_user_from_bearer(authorization)


def signup_user(
    email: str,
    password: str,
    name: str,
    city: str,
    address: str,
    diet: str,
    allergens: list[str],
    budget: int = 500,
) -> dict:
    canonical_city, lat, lng = resolve_city(city)
    clean_diet = normalize_diet(diet)
    clean_allergens = normalize_allergens(allergens)
    user_id = f"U_{uuid.uuid4().hex[:10]}"
    pw_hash = hash_password(password)

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM users WHERE email = %s", (email.lower(),))
            if cur.fetchone():
                raise HTTPException(status_code=400, detail="Email already registered")

            cur.execute(
                """
                INSERT INTO users
                    (id, email, password_hash, name, city, address, lat, lng, diet, allergens, budget, is_eval_user)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, FALSE)
                RETURNING id, email, name, city, address, lat, lng, diet, allergens, budget
                """,
                (
                    user_id, email.lower(), pw_hash, name, canonical_city,
                    address, lat, lng, clean_diet, json.dumps(clean_allergens), budget,
                ),
            )
            user = cur.fetchone()
        conn.commit()

    return {"token": create_token(user_id), "user": user}


def login_user(email: str, password: str) -> dict:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM users WHERE email = %s", (email.lower(),))
            user = cur.fetchone()

    if not user or not verify_password(password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password")

    user_safe = {k: v for k, v in user.items() if k != "password_hash"}
    return {"token": create_token(user["id"]), "user": user_safe}


def create_eval_user(diet: str, allergens: list[str], city: str, budget: int = 500) -> dict:
    """Create a fresh isolated user for POST /api/eval/token and return its Bearer token."""
    canonical_city, lat, lng = resolve_city(city)
    clean_diet = normalize_diet(diet)
    clean_allergens = normalize_allergens(allergens)
    user_id = f"EVAL_{uuid.uuid4().hex[:10]}"
    email = f"{user_id.lower()}@eval.twiggy.local"
    pw_hash = hash_password(uuid.uuid4().hex)

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO users
                    (id, email, password_hash, name, city, address, lat, lng, diet, allergens, budget, is_eval_user)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, %s, TRUE)
                RETURNING id, city, diet, allergens, budget
                """,
                (
                    user_id, email, pw_hash, "Eval Tester", canonical_city,
                    f"Central {canonical_city}", lat, lng, clean_diet,
                    json.dumps(clean_allergens), budget,
                ),
            )
            user = cur.fetchone()
        conn.commit()

    return {"token": create_token(user_id), "user_id": user_id, "profile": user}