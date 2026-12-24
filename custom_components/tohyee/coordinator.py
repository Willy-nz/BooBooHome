"""Asks Tohyee every minute."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta
import logging
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ConfigEntryAuthFailed
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.update_coordinator import (
    CoordinatorEntity,
    DataUpdateCoordinator,
    UpdateFailed,
)
from homeassistant.util import dt as dt_util

from .api import TohyeeAuthError, TohyeeClient, TohyeeError
from .const import DAYS_AHEAD, DOMAIN, UPDATE_EVERY

type TohyeeConfigEntry = ConfigEntry[TohyeeCoordinator]


@dataclass
class TohyeeData:
    """What Tohyee said last."""

    calendar: dict[str, Any]
    summary: dict[str, Any]


class TohyeeCoordinator(DataUpdateCoordinator[TohyeeData]):
    """The next two months of the calendar, and the counts."""

    config_entry: TohyeeConfigEntry

    def __init__(
        self, hass: HomeAssistant, entry: TohyeeConfigEntry, client: TohyeeClient
    ) -> None:
        """Set how often to ask."""
        super().__init__(
            hass,
            logging.getLogger(__name__),
            config_entry=entry,
            name=DOMAIN,
            update_interval=UPDATE_EVERY,
        )
        self.client = client

    async def _async_update_data(self) -> TohyeeData:
        today = dt_util.now().date()
        try:
            return TohyeeData(
                await self.client.calendar(
                    today.isoformat(), (today + timedelta(days=DAYS_AHEAD)).isoformat()
                ),
                await self.client.summary(),
            )
        except TohyeeAuthError as error:
            raise ConfigEntryAuthFailed(str(error)) from error
        except TohyeeError as error:
            raise UpdateFailed(str(error)) from error


class TohyeeEntity(CoordinatorEntity[TohyeeCoordinator]):
    """Something on the Tohyee device."""

    _attr_has_entity_name = True

    def __init__(self, coordinator: TohyeeCoordinator, key: str) -> None:
        """Give it an id that lasts."""
        super().__init__(coordinator)
        entry = coordinator.config_entry
        self._attr_unique_id = f"{entry.entry_id}_{key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, entry.entry_id)},
            name="Tohyee",
            entry_type=DeviceEntryType.SERVICE,
        )
