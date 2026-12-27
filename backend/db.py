import os
from pathlib import Path
from dotenv import load_dotenv
import psycopg
from psycopg.rows import dict_row

# Load environment variables from backend/.env
ENV_PATH = Path(__file__).resolve().parent / ".env"
load_dotenv(dotenv_path=ENV_PATH)

DATABASE_URL = os.getenv("DATABASE_URL")
if not DATABASE_URL:
    raise RuntimeError("DATABASE_URL is missing in backend/.env")


def get_conn():
    """Open a Postgres connection where each row comes back as a Python dict."""
    return psycopg.connect(DATABASE_URL, row_factory=dict_row)


def init_db():
    """Create all 6 tables if they don't exist yet."""
    schema_sql = """
    CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        name TEXT NOT NULL,
        city TEXT NOT NULL,
        address TEXT NOT NULL,
        lat DOUBLE PRECISION NOT NULL,
        lng DOUBLE PRECISION NOT NULL,
        diet TEXT NOT NULL,              -- veg | jain | eggetarian | nonveg
        allergens JSONB NOT NULL DEFAULT '[]'::jsonb,
        budget INTEGER NOT NULL DEFAULT 500,
        is_eval_user BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS restaurants (
        id TEXT PRIMARY KEY,             -- e.g. R001
        name TEXT NOT NULL,
        city TEXT NOT NULL,
        cuisine TEXT NOT NULL,
        description TEXT NOT NULL,
        lat DOUBLE PRECISION NOT NULL,
        lng DOUBLE PRECISION NOT NULL,
        rating DOUBLE PRECISION NOT NULL,
        open_hours TEXT NOT NULL,
        is_open BOOLEAN NOT NULL,
        price_band INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dishes (
        id TEXT PRIMARY KEY,             -- e.g. D0001
        restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        veg_type TEXT NOT NULL,          -- veg | egg | nonveg
        jain_friendly BOOLEAN NOT NULL,
        spice_level INTEGER NOT NULL,    -- 0 to 5
        allergens JSONB NOT NULL DEFAULT '[]'::jsonb,
        price INTEGER NOT NULL,
        prep_minutes INTEGER NOT NULL,
        rating DOUBLE PRECISION NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cart_items (
        id SERIAL PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        dish_id TEXT NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
        quantity INTEGER NOT NULL CHECK (quantity > 0),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (user_id, dish_id)
    );

    CREATE TABLE IF NOT EXISTS order_previews (
        confirmation_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
        items_json JSONB NOT NULL,
        total_amount INTEGER NOT NULL,
        requires_high_value_confirm BOOLEAN NOT NULL DEFAULT FALSE,
        expires_at TIMESTAMPTZ NOT NULL,
        used BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
        items_json JSONB NOT NULL,
        total_amount INTEGER NOT NULL,
        delivery_address TEXT NOT NULL,
        status TEXT NOT NULL,            -- PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED | CANCELLED
        eta_minutes INTEGER NOT NULL,
        confirmation_id TEXT UNIQUE NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    """
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(schema_sql)
            # Idempotent add-on for preference memory (G2) on existing databases.
            cur.execute("ALTER TABLE users ADD COLUMN IF NOT EXISTS preferences JSONB NOT NULL DEFAULT '{}'::jsonb")
        conn.commit()