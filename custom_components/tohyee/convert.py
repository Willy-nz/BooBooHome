"""Between Tohyee's calendar events and Home Assistant's.

Nothing here imports Home Assistant, so it can be tested on its own.
Tohyee keeps a day and a clock time; Home Assistant's own time zone is used.
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta, tzinfo
import re
from typing import Any
from urllib.parse import urlsplit

KEY = re.compile(r"tohyee_screen_[A-Za-z0-9_-]{43}")
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1", "host.docker.internal"}
RULES = {
    "weekly": ("WEEKLY", 1),
    "fortnightly": ("WEEKLY", 2),
    "four_weekly": ("WEEKLY", 4),
    "monthly": ("MONTHLY", 1),
    "yearly": ("YEARLY", 1),
}
WEEKDAYS = ("MO", "TU", "WE", "TH", "FR", "SA", "SU")


class NotSupported(ValueError):
    """Tohyee's calendar can't hold this."""


def clean_address(text: str) -> str:
    """Tohyee's address without a path. The key must never cross a network unencrypted."""
    parts = urlsplit(text.strip())
    if not parts.hostname or parts.username or parts.password:
        raise ValueError("address")
    if parts.scheme != "https" and not (
        parts.scheme == "http" and parts.hostname in LOCAL_HOSTS
    ):
        raise ValueError("address")
    return f"{parts.scheme}://{parts.netloc}"


def event_uid(event: dict[str, Any]) -> str:
    """The id with the version that was shown, so an out-of-date change is refused."""
    return f"{event['id']}.{event['version']}"


def split_uid(uid: str) -> tuple[str, int]:
    """The id and version from event_uid."""
    found = re.fullmatch(r"(\d{1,18})\.(\d{1,9})", uid)
    if not found:
        raise NotSupported("That event is changed in Tohyee, not here.")
    return found[1], int(found[2])


def to_times(event: dict[str, Any], zone: tzinfo) -> tuple[date, date]:
    """Start and end as Home Assistant wants them: a whole day's end is the day after."""
    first = date.fromisoformat(event["date"])
    last = date.fromisoformat(event["endDate"])
    if not event["startTime"]:
        return first, last + timedelta(days=1)
    start = datetime.combine(first, time.fromisoformat(event["startTime"]), zone)
    if event["endTime"]:
        return start, datetime.combine(last, time.fromisoformat(event["endTime"]), zone)
    # Tohyee allows a start with no end; Home Assistant needs one.
    return start, datetime.combine(last, start.time(), zone) + timedelta(hours=1)


def to_rrule(event: dict[str, Any]) -> str | None:
    """A repeat in calendar words."""
    if not event["repeat"]:
        return None
    frequency, interval = RULES[event["repeat"]]
    until = event["repeatUntil"]
    return f"FREQ={frequency};INTERVAL={interval}" + (
        f";UNTIL={until.replace('-', '')}" if until else ""
    )


def from_rrule(rule: str | None, start: date) -> dict[str, str]:
    """A repeat in Tohyee's words, or a refusal for one it doesn't have."""
    if not rule:
        return {"repeat": "", "repeatUntil": ""}
    parts = dict(
        part.split("=", 1)
        for part in rule.upper().removeprefix("RRULE:").split(";")
        if "=" in part
    )
    wanted = (parts.pop("FREQ", ""), int(parts.pop("INTERVAL", "1")))
    repeat = next((name for name, rule in RULES.items() if rule == wanted), None)
    until = parts.pop("UNTIL", "")[:8]
    parts.pop("WKST", None)
    # These only repeat what the first day already says.
    if parts.get("BYDAY") == WEEKDAYS[start.weekday()] and wanted[0] == "WEEKLY":
        del parts["BYDAY"]
    if parts.get("BYMONTHDAY") == str(start.day) and wanted[0] != "WEEKLY":
        del parts["BYMONTHDAY"]
    if parts.get("BYMONTH") == str(start.month) and wanted[0] == "YEARLY":
        del parts["BYMONTH"]
    if repeat is None or parts:
        raise NotSupported(
            "Tohyee repeats every week, 2 weeks, 4 weeks, month or year, "
            "with an end date if you want one."
        )
    return {
        "repeat": repeat,
        "repeatUntil": f"{until[:4]}-{until[4:6]}-{until[6:]}" if until else "",
    }


def _notes(event: dict[str, Any]) -> str:
    """Tohyee has no place for a location, so it goes in the notes."""
    location = event.get("location")
    return "\n".join(
        filter(None, [event.get("description"), f"Where: {location}" if location else None])
    )


def from_home_assistant(event: dict[str, Any], zone: tzinfo) -> dict[str, Any]:
    """What Tohyee is sent for an event made or changed in Home Assistant."""
    start, end = event["dtstart"], event["dtend"]
    fields: dict[str, Any] = {
        "title": event["summary"],
        "notes": _notes(event),
        "startTime": "",
        "endTime": "",
    }
    if isinstance(start, datetime):
        start, end = start.astimezone(zone), end.astimezone(zone)
        if end.time() == time(0) and end.date() > start.date():
            end -= timedelta(minutes=1)  # Ending at midnight isn't on the next day.
        fields["startTime"] = start.strftime("%H:%M")
        if end > start:
            fields["endTime"] = end.strftime("%H:%M")
        first, last = start.date(), end.date()
    else:
        first, last = start, end - timedelta(days=1)
    fields["date"] = first.isoformat()
    fields["endDate"] = last.isoformat()
    return fields | from_rrule(event.get("rrule"), first)
