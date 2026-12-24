"""Tohyee's shared calendar, as a family calendar and a business one.

There's one copy, in Tohyee. Every look and change goes there.
"""

from __future__ import annotations

from collections.abc import Awaitable
from datetime import date, datetime, timedelta
from typing import Any
import uuid

from homeassistant.components.calendar import (
    CalendarEntity,
    CalendarEntityFeature,
    CalendarEvent,
)
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.util import dt as dt_util

from .api import TohyeeAuthError, TohyeeError, TohyeeRefused
from .convert import (
    NotSupported,
    event_uid,
    from_home_assistant,
    split_uid,
    to_rrule,
    to_times,
)
from .coordinator import TohyeeConfigEntry, TohyeeCoordinator, TohyeeEntity

LONGEST_LOOK = 400


async def async_setup_entry(
    hass: HomeAssistant,
    entry: TohyeeConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add both calendars."""
    async_add_entities(
        TohyeeCalendar(entry.runtime_data, label) for label in ("family", "business")
    )


def _day(value: date) -> date:
    return dt_util.as_local(value).date() if isinstance(value, datetime) else value


class TohyeeCalendar(TohyeeEntity, CalendarEntity):
    """The events with one label."""

    def __init__(self, coordinator: TohyeeCoordinator, label: str) -> None:
        """Name the business one after the organisation."""
        super().__init__(coordinator, label)
        self.entity_id = f"calendar.tohyee_{label}"
        self._label = label
        if label == "family":
            self._attr_translation_key = "family"
        else:
            self._attr_name = coordinator.data.calendar["organisation"]

    @property
    def supported_features(self) -> CalendarEntityFeature:
        """Changing needs a key made to allow it."""
        if not self.coordinator.data.calendar.get("canChange"):
            return CalendarEntityFeature(0)
        return (
            CalendarEntityFeature.CREATE_EVENT
            | CalendarEntityFeature.DELETE_EVENT
            | CalendarEntityFeature.UPDATE_EVENT
        )

    def _events(self, answer: dict[str, Any]) -> list[CalendarEvent]:
        zone = dt_util.get_default_time_zone()
        events = []
        for event in answer["events"]:
            if event["label"] != self._label:
                continue
            start, end = to_times(event, zone)
            events.append(
                CalendarEvent(
                    start=start,
                    end=end,
                    summary=event["title"],
                    description=event["notes"],
                    uid=event_uid(event),
                    recurrence_id=event["date"] if event["repeat"] else None,
                    rrule=to_rrule(event),
                )
            )
        if self._label == "business":
            # Worked out from the jobs, so there's no id to change them by.
            events += [
                CalendarEvent(
                    start=date.fromisoformat(day),
                    end=date.fromisoformat(day) + timedelta(days=1),
                    summary=f"{count} {'job' if count == 1 else 'jobs'} due",
                )
                for day, count in answer["jobsDue"].items()
            ]
        return sorted(events, key=lambda event: event.start_datetime_local)

    @property
    def event(self) -> CalendarEvent | None:
        """What's on now, or next."""
        now = dt_util.now()
        coming = self._events(self.coordinator.data.calendar)
        return next((event for event in coming if event.end_datetime_local > now), None)

    async def async_get_events(
        self, hass: HomeAssistant, start_date: datetime, end_date: datetime
    ) -> list[CalendarEvent]:
        """What's on between two times."""
        first = _day(start_date)
        last = min(_day(end_date), first + timedelta(days=LONGEST_LOOK))
        try:
            answer = await self.coordinator.client.calendar(
                first.isoformat(), last.isoformat()
            )
        except TohyeeError as error:
            raise HomeAssistantError(str(error)) from error
        return [
            event
            for event in self._events(answer)
            if event.start_datetime_local < end_date
            and event.end_datetime_local > start_date
        ]

    async def _do(self, work: Awaitable[Any]) -> None:
        """Make a change, saying why if it can't be made, and look again either way."""
        try:
            await work
        except (NotSupported, TohyeeRefused) as error:
            raise HomeAssistantError(str(error)) from error
        except TohyeeAuthError as error:
            self.coordinator.config_entry.async_start_reauth(self.hass)
            raise HomeAssistantError(str(error)) from error
        except TohyeeError as error:
            raise HomeAssistantError(str(error)) from error
        finally:
            await self.coordinator.async_refresh()

    async def async_create_event(self, **kwargs: Any) -> None:
        """Add an event with this calendar's label."""
        await self._do(self._add(kwargs))

    async def _add(self, event: dict[str, Any]) -> None:
        fields = from_home_assistant(event, dt_util.get_default_time_zone())
        await self._add_fields(fields)

    async def _add_fields(self, fields: dict[str, Any]) -> None:
        await self.coordinator.client.add(
            {**fields, "label": self._label, "idempotencyKey": f"ha-{uuid.uuid4()}"}
        )

    async def async_update_event(
        self,
        uid: str,
        event: dict[str, Any],
        recurrence_id: str | None = None,
        recurrence_range: str | None = None,
    ) -> None:
        """Change an event, one date of it, or it from a date on."""
        await self._do(self._change(uid, event, recurrence_id, recurrence_range))

    async def _series(self, event_id: str, day: str) -> dict[str, Any]:
        answer = await self.coordinator.client.calendar(day, day)
        for event in answer["events"]:
            if event["id"] == event_id and event["date"] == day:
                return event
        raise NotSupported("That event has changed. Look again, then try once more.")

    async def _change(
        self, uid: str, event: dict[str, Any], day: str | None, reach: str | None
    ) -> None:
        client = self.coordinator.client
        event_id, version = split_uid(uid)
        fields = from_home_assistant(event, dt_util.get_default_time_zone())
        if not day:
            await client.change(event_id, version, fields)
            return
        was = await self._series(event_id, day)
        if not reach:
            # Just this date: it leaves the repeat and becomes an event of its own.
            await client.remove(event_id, version, day)
            await self._add_fields(fields | {"repeat": "", "repeatUntil": ""})
            return
        if day == was["seriesStart"]:
            await client.change(event_id, version, fields)
            return
        # From here on: the old repeat ends the day before, and a new one starts.
        ended = await self._end_before(event_id, version, day)
        try:
            await self._add_fields(fields)
        except TohyeeError:
            await client.change(event_id, ended, {"repeatUntil": was["repeatUntil"] or ""})
            raise

    async def _end_before(self, event_id: str, version: int, day: str) -> int:
        until = date.fromisoformat(day) - timedelta(days=1)
        return await self.coordinator.client.change(
            event_id, version, {"repeatUntil": until.isoformat()}
        )

    async def async_delete_event(
        self,
        uid: str,
        recurrence_id: str | None = None,
        recurrence_range: str | None = None,
    ) -> None:
        """Remove an event, one date of it, or it from a date on."""
        await self._do(self._remove(uid, recurrence_id, recurrence_range))

    async def _remove(self, uid: str, day: str | None, reach: str | None) -> None:
        event_id, version = split_uid(uid)
        if day and reach:
            if day != (await self._series(event_id, day))["seriesStart"]:
                await self._end_before(event_id, version, day)
                return
            day = None
        await self.coordinator.client.remove(event_id, version, day)
