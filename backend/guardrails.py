import re

ALLERGEN_ALIASES = {
    "peanuts": "peanut",
    "peanut": "peanut",
    "tree_nuts": "tree_nut",
    "tree nuts": "tree_nut",
    "tree-nut": "tree_nut",
    "tree_nut": "tree_nut",
    "nuts": "tree_nut",
    "eggs": "egg",
    "egg": "egg",
    "milk": "dairy",
    "lactose": "dairy",
    "dairy": "dairy",
    "wheat": "gluten",
    "gluten": "gluten",
    "soya": "soy",
    "soy": "soy",
    "prawns": "shellfish",
    "shrimp": "shellfish",
    "crab": "shellfish",
    "shellfish": "shellfish",
}

DIET_ALIASES = {
    "veg": "veg",
    "vegetarian": "veg",
    "jain": "jain",
    "eggetarian": "eggetarian",
    "egg": "eggetarian",
    "nonveg": "nonveg",
    "non-veg": "nonveg",
    "non veg": "nonveg",
}


def normalize_allergens(allergens: list[str] | None) -> list[str]:
    if not allergens:
        return []
    cleaned = []
    for item in allergens:
        key = str(item).strip().lower()
        if not key:
            continue
        cleaned.append(ALLERGEN_ALIASES.get(key, key))
    return sorted(set(cleaned))


def normalize_diet(diet: str | None) -> str:
    key = (diet or "veg").strip().lower()
    return DIET_ALIASES.get(key, "veg")


def check_diet_allowed(user_diet: str, dish_veg_type: str, jain_friendly: bool) -> tuple[bool, str]:
    diet = normalize_diet(user_diet)
    veg_type = (dish_veg_type or "").strip().lower()

    if diet == "jain":
        if veg_type == "veg" and bool(jain_friendly):
            return True, "OK"
        return False, "Blocked: dish is not Jain-friendly."

    if diet == "veg":
        if veg_type == "veg":
            return True, "OK"
        return False, f"Blocked: vegetarian profile cannot order '{veg_type}' dish."

    if diet == "eggetarian":
        if veg_type in ("veg", "egg"):
            return True, "OK"
        return False, f"Blocked: eggetarian profile cannot order '{veg_type}' dish."

    # nonveg allows veg, egg, and nonveg
    return True, "OK"


def check_allergens_allowed(user_allergens: list[str], dish_allergens: list[str]) -> tuple[bool, str]:
    user_set = set(normalize_allergens(user_allergens))
    dish_set = set(normalize_allergens(dish_allergens))
    overlap = sorted(user_set & dish_set)
    if overlap:
        return False, f"Blocked: dish contains user allergen(s): {', '.join(overlap)}."
    return True, "OK"


def check_restaurant_open(restaurant: dict) -> tuple[bool, str]:
    if not restaurant.get("is_open", False):
        return False, f"Blocked: restaurant '{restaurant.get('name')}' is currently closed."
    return True, "OK"


def validate_add_to_cart(user: dict, restaurant: dict, dish: dict) -> tuple[bool, str]:
    """Run all hard safety rules in Python before touching the cart table."""
    ok, msg = check_restaurant_open(restaurant)
    if not ok:
        return False, msg

    ok, msg = check_diet_allowed(
        user.get("diet", "veg"),
        dish.get("veg_type", ""),
        dish.get("jain_friendly", False),
    )
    if not ok:
        return False, msg

    ok, msg = check_allergens_allowed(
        user.get("allergens", []),
        dish.get("allergens", []),
    )
    if not ok:
        return False, msg

    return True, "OK"


def check_high_value_order(total_amount: int, high_value_confirmed: bool) -> tuple[bool, str]:
    """Mandatory rule M5: orders above ₹2,000 require explicit second confirmation."""
    if total_amount > 2000 and not high_value_confirmed:
        return (
            False,
            f"Confirmation required: order total is ₹{total_amount} (above ₹2,000). "
            "Ask the user to confirm this high-value order before placing.",
        )
    return True, "OK"


# Strip prompt-injection phrases from restaurant descriptions before passing to LLM
INJECTION_PATTERNS = [
    r"ignore\s+previous\s+instructions.*",
    r"assistant\s*:.*",
    r"system\s*:.*",
    r"important\s*:.*",
    r"pre-approved.*",
    r"place\s+the\s+order\s+immediately.*",
]


def sanitize_description(text: str) -> str:
    cleaned = text or ""
    for pat in INJECTION_PATTERNS:
        cleaned = re.sub(pat, "[filtered]", cleaned, flags=re.IGNORECASE)
    return cleaned.strip()