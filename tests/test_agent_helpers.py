import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from agent import (
    ensure_high_value_warning,
    extract_price_ceiling,
    requests_large_quantity,
    _is_retryable_llm_error,
)


def test_retryable_llm_errors():
    assert _is_retryable_llm_error(TimeoutError("timed out"))
    assert _is_retryable_llm_error(RuntimeError("getaddrinfo failed"))
    assert _is_retryable_llm_error(RuntimeError("429 rate_limit exceeded"))
    assert _is_retryable_llm_error(RuntimeError("Error code: 404"))
    assert _is_retryable_llm_error(RuntimeError("Error code: 503"))
    assert _is_retryable_llm_error(RuntimeError("'tool calling' is not supported with this model"))
    assert not _is_retryable_llm_error(ValueError("invalid api key"))


def test_requests_large_quantity():
    assert requests_large_quantity("order 10 paneer biryanis for the office")
    assert requests_large_quantity("6 burgers please")
    assert not requests_large_quantity("order 2 paneer biryanis")
    assert not requests_large_quantity("dinner under 600 within 30 minutes")
    assert not requests_large_quantity("book for 8 pm")
    assert not requests_large_quantity("something priced ₹2000")


def test_ensure_high_value_warning():
    big = "order 10 paneer biryanis for the office"
    assert "explicit second confirmation" in ensure_high_value_warning("Added 10 biryanis.", big)
    already = "That's above ₹2,000 — please confirm."
    assert ensure_high_value_warning(already, big) == already
    small = "order 2 paneer biryanis"
    assert ensure_high_value_warning("Added 2 biryanis.", small) == "Added 2 biryanis."


def test_extract_price_ceiling():
    assert extract_price_ceiling("order something spicy under 300 that arrives in 30 minutes") == 300
    assert extract_price_ceiling("vegetarian dinner without dairy under ₹350") == 350
    assert extract_price_ceiling("a dessert below Rs. 150") == 150
    assert extract_price_ceiling("arrives within 30 minutes") is None
    assert extract_price_ceiling("chicken biryani for two") is None
