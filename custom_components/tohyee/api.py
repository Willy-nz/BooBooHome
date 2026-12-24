"""Tohyee's calendar screen addresses."""

from __future__ import annotations

import asyncio
from http import HTTPStatus
from typing import Any

from aiohttp import ClientError, ClientSession, ClientTimeout


class TohyeeError(Exception):
    """Tohyee can't be reached, or answered with something unexpected."""


class TohyeeAuthError(TohyeeError):
    """The screen's key was refused."""


class TohyeeRefused(TohyeeError):
    """Tohyee said no, and why."""


class TohyeeClient:
    """Reads and changes one organisation's shared calendar, with a screen's key."""

    def __init__(self, session: ClientSession, address: str, key: str) -> None:
        """Remember where and with what key."""
        self._session = session
        self._base = f"{address}/api/screens/v1"
        self._headers = {"Authorization": f"Bearer {key}"}

    async def _ask(self, method: str, path: str, **options: Any) -> dict[str, Any]:
        try:
            async with self._session.request(
                method,
                self._base + path,
                headers=self._headers,
                timeout=ClientTimeout(total=15),
                allow_redirects=False,
                **options,
            ) as response:
                answer = await response.json()
                status = response.status
        except (ClientError, asyncio.TimeoutError, ValueError) as error:
            raise TohyeeError("Tohyee can't be reached right now.") from error
        if not isinstance(answer, dict):
            raise TohyeeError("Tohyee gave an unexpected answer.")
        if status == HTTPStatus.UNAUTHORIZED:
            raise TohyeeAuthError("Tohyee didn't accept this screen's key.")
        if status >= HTTPStatus.INTERNAL_SERVER_ERROR or 300 <= status < 400:
            raise TohyeeError("Tohyee can't be reached right now.")
        if status >= HTTPStatus.BAD_REQUEST:
            raise TohyeeRefused(str(answer.get("error", "Tohyee couldn't do that.")))
        return answer

    async def calendar(self, first: str, last: str) -> dict[str, Any]:
        """Events and how many jobs are due, for these days."""
        return await self._ask("GET", "/calendar", params={"from": first, "to": last})

    async def summary(self) -> dict[str, Any]:
        """The counts."""
        return await self._ask("GET", "/summary")

    async def add(self, event: dict[str, Any]) -> None:
        """Add an event."""
        await self._ask("POST", "/calendar", json=event)

    async def change(self, event_id: str, version: int, changes: dict[str, Any]) -> int:
        """Change an event, every date of it. Gives its new version."""
        answer = await self._ask(
            "PATCH", f"/calendar/{event_id}", json={**changes, "version": version}
        )
        return answer["event"]["version"]

    async def remove(self, event_id: str, version: int, day: str | None = None) -> None:
        """Remove an event, or one date of a repeat."""
        params = {"version": str(version)} | ({"onDate": day} if day else {})
        await self._ask("DELETE", f"/calendar/{event_id}", params=params)
