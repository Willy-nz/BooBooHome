"""Connecting Tohyee from Home Assistant's own screens."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any

import voluptuous as vol

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult
from homeassistant.const import CONF_URL
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.selector import (
    TextSelector,
    TextSelectorConfig,
    TextSelectorType,
)

from .api import TohyeeAuthError, TohyeeClient, TohyeeError
from .const import CONF_KEY, DOMAIN
from .convert import KEY, clean_address

SECRET = TextSelector(TextSelectorConfig(type=TextSelectorType.PASSWORD))


class TohyeeConfigFlow(ConfigFlow, domain=DOMAIN):
    """Asks for Tohyee's address and a screen's key, and tries them."""

    async def _try(self, address: str, key: str) -> tuple[str | None, dict[str, str]]:
        """The organisation's name, or what's wrong."""
        if not KEY.fullmatch(key):
            return None, {CONF_KEY: "not_a_key"}
        client = TohyeeClient(async_get_clientsession(self.hass), address, key)
        try:
            return (await client.summary())["organisation"], {}
        except TohyeeAuthError:
            return None, {CONF_KEY: "invalid_auth"}
        except (TohyeeError, KeyError):
            return None, {"base": "cannot_connect"}

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """The first set-up."""
        errors: dict[str, str] = {}
        if user_input is not None:
            key = user_input[CONF_KEY].strip()
            try:
                address = clean_address(user_input[CONF_URL])
            except ValueError:
                errors[CONF_URL] = "address"
            else:
                name, errors = await self._try(address, key)
                if name is not None:
                    await self.async_set_unique_id(f"{address}|{name}")
                    self._abort_if_unique_id_configured()
                    return self.async_create_entry(
                        title=name, data={CONF_URL: address, CONF_KEY: key}
                    )
        return self.async_show_form(
            step_id="user",
            data_schema=vol.Schema(
                {
                    vol.Required(
                        CONF_URL, default=(user_input or {}).get(CONF_URL, vol.UNDEFINED)
                    ): str,
                    vol.Required(CONF_KEY): SECRET,
                }
            ),
            errors=errors,
        )

    async def async_step_reauth(self, entry_data: Mapping[str, Any]) -> ConfigFlowResult:
        """The key stopped working."""
        return await self.async_step_reauth_confirm()

    async def async_step_reauth_confirm(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Ask for a new key."""
        entry = self._get_reauth_entry()
        errors: dict[str, str] = {}
        if user_input is not None:
            key = user_input[CONF_KEY].strip()
            name, errors = await self._try(entry.data[CONF_URL], key)
            if name is not None:
                await self.async_set_unique_id(f"{entry.data[CONF_URL]}|{name}")
                self._abort_if_unique_id_mismatch(reason="another_organisation")
                return self.async_update_reload_and_abort(
                    entry, data_updates={CONF_KEY: key}
                )
        return self.async_show_form(
            step_id="reauth_confirm",
            data_schema=vol.Schema({vol.Required(CONF_KEY): SECRET}),
            errors=errors,
        )
