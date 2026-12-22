import json
from pathlib import Path
from db import get_conn, init_db

DATA_DIR = Path(__file__).resolve().parent.parent / "data"


def seed():
    # 1. Create tables first
    init_db()

    # 2. Load JSON files from /data
    with open(DATA_DIR / "restaurants.json", "r", encoding="utf-8") as f:
        restaurants = json.load(f)

    with open(DATA_DIR / "dishes.json", "r", encoding="utf-8") as f:
        dishes = json.load(f)

    with get_conn() as conn:
        with conn.cursor() as cur:
            # Insert restaurants (ON CONFLICT updates if re-run, keeps exact IDs)
            rest_rows = [
                (
                    r["id"], r["name"], r["city"], r["cuisine"],
                    r["description"], r["lat"], r["lng"], r["rating"],
                    r["open_hours"], r["is_open"], r["price_band"],
                )
                for r in restaurants
            ]
            cur.executemany(
                """
                INSERT INTO restaurants
                    (id, name, city, cuisine, description, lat, lng, rating, open_hours, is_open, price_band)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
                ON CONFLICT (id) DO NOTHING
                """,
                rest_rows,
            )

            # Insert dishes (3,000 rows in one fast batch)
            dish_rows = [
                (
                    d["id"], d["restaurant_id"], d["name"], d["veg_type"],
                    d["jain_friendly"], d["spice_level"], json.dumps(d["allergens"]),
                    d["price"], d["prep_minutes"], d["rating"],
                )
                for d in dishes
            ]
            cur.executemany(
                """
                INSERT INTO dishes
                    (id, restaurant_id, name, veg_type, jain_friendly, spice_level, allergens, price, prep_minutes, rating)
                VALUES (%s, %s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s)
                ON CONFLICT (id) DO NOTHING
                """,
                dish_rows,
            )

            # Verify counts from Postgres
            cur.execute("SELECT COUNT(*) AS cnt FROM restaurants")
            rest_count = cur.fetchone()["cnt"]
            cur.execute("SELECT COUNT(*) AS cnt FROM dishes")
            dish_count = cur.fetchone()["cnt"]

        conn.commit()

    print(f"Seed complete! Restaurants: {rest_count}, Dishes: {dish_count}")


if __name__ == "__main__":
    seed()