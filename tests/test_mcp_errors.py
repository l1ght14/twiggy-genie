import sys
from pathlib import Path

import pytest
from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "backend"))

from mcp.server.mcpserver.exceptions import ToolError

from mcp_server import _friendly_errors


def test_friendly_errors_passes_through_result():
    @_friendly_errors
    def ok(a: int, b: int = 2) -> int:
        return a + b

    assert ok(1) == 3
    assert ok(1, b=5) == 6


def test_friendly_errors_surfaces_http_exception_detail():
    @_friendly_errors
    def blocked():
        raise HTTPException(status_code=400, detail="Cannot add dish: contains egg allergen")

    with pytest.raises(ToolError, match="contains egg allergen"):
        blocked()


def test_friendly_errors_surfaces_value_error():
    @_friendly_errors
    def blocked():
        raise ValueError("Unauthorized: missing valid Bearer token on /mcp")

    with pytest.raises(ToolError, match="Unauthorized"):
        blocked()
