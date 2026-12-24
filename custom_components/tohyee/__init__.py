"""Tohyee's shared calendar and Workshop counts, in Home Assistant."""

from __future__ import annotations

from homeassistant.const import CONF_URL, Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .api import TohyeeClient
from .const import CONF_KEY
from .coordinator import TohyeeConfigEntry, TohyeeCoordinator

PLATFORMS = [Platform.CALENDAR, Platform.SENSOR]


async def async_setup_entry(hass: HomeAssistant, entry: TohyeeConfigEntry) -> bool:
    """Connect to Tohyee."""
    client = TohyeeClient(
        async_get_clientsession(hass), entry.data[CONF_URL], entry.data[CONF_KEY]
    )
    coordinator = TohyeeCoordinator(hass, entry, client)
    await coordinator.async_config_entry_first_refresh()
    entry.runtime_data = coordinator
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: TohyeeConfigEntry) -> bool:
    """Disconnect."""
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
