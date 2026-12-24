"""Tohyee's counts: no customers, orders or money."""

from __future__ import annotations

from homeassistant.components.sensor import SensorEntity, SensorStateClass
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from .coordinator import TohyeeConfigEntry, TohyeeCoordinator, TohyeeEntity

# Each count, where it is in Workshop's part of the answer, and its icon.
WORKSHOP = {
    "jobs_open": ("open", "mdi:hammer-wrench"),
    "jobs_due_today": ("dueToday", "mdi:calendar-today"),
    "jobs_late": ("late", "mdi:clock-alert-outline"),
    "kits_out": ("kitsOut", "mdi:paw"),
    "jobs_away": ("awayAtSuppliers", "mdi:truck-outline"),
    "jobs_finished": ("finishedThisWeek", "mdi:check-circle-outline"),
}


async def async_setup_entry(
    hass: HomeAssistant,
    entry: TohyeeConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """Add the counts; Workshop's only if the organisation uses it."""
    coordinator = entry.runtime_data
    sensors = [TohyeeCount(coordinator, "orders_to_send", None, "mdi:package-variant")]
    if coordinator.data.summary.get("workshop"):
        sensors += [
            TohyeeCount(coordinator, key, field, icon)
            for key, (field, icon) in WORKSHOP.items()
        ]
    async_add_entities(sensors)


class TohyeeCount(TohyeeEntity, SensorEntity):
    """One count."""

    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(
        self, coordinator: TohyeeCoordinator, key: str, field: str | None, icon: str
    ) -> None:
        """Say which."""
        super().__init__(coordinator, key)
        self.entity_id = f"sensor.tohyee_{key}"
        self._attr_translation_key = key
        self._attr_icon = icon
        self._field = field

    @property
    def native_value(self) -> int | None:
        """The count now."""
        summary = self.coordinator.data.summary
        if self._field is None:
            return summary.get("ordersToSend")
        return (summary.get("workshop") or {}).get(self._field)
