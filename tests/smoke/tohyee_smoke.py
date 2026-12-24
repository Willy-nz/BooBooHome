"""Drives a fresh, running Home Assistant and checks it reads and changes Tohyee's calendar.

Runs inside the container (it needs only aiohttp). With no --tohyee, a small
pretend Tohyee is used. It sets up the first account, so never point it at a
Home Assistant anyone uses.
"""

import argparse
import asyncio
from datetime import date, datetime, time, timedelta
import json
import secrets
from zoneinfo import ZoneInfo

from aiohttp import ClientSession, web

DAY = timedelta(days=1)


def pretend_tohyee(key):
    events, state = {}, {"next": 1}

    def series(event, first, last):
        start = date.fromisoformat(event["date"])
        length = date.fromisoformat(event["endDate"]) - start
        until = date.fromisoformat(event["repeatUntil"]) if event["repeatUntil"] else last
        while start <= min(last, until):
            if start + length >= first and start.isoformat() not in event["skips"]:
                yield {**event, "date": start.isoformat(), "endDate": (start + length).isoformat(), "seriesStart": event["date"], **{k: event[k] or None for k in ("startTime", "endTime", "notes", "repeat", "repeatUntil")}}
            if not event["repeat"]:
                return
            start += 7 * DAY

    @web.middleware
    async def check(request, handler):
        if request.headers.get("Authorization") != f"Bearer {key}":
            return web.json_response({"error": "No key"}, status=401)
        return await handler(request)

    async def calendar(request):
        first, last = (date.fromisoformat(request.query[k]) for k in ("from", "to"))
        found = [shown for event in events.values() for shown in series(event, first, last)]
        return web.json_response({"organisation": "Sample Studio", "canChange": True, "events": found, "jobsDue": {first.isoformat(): 2}})

    async def add(request):
        body = await request.json()
        event = {"id": str(state["next"]), "version": 1, "skips": [], **{k: body.get(k, "") for k in ("title", "label", "date", "endDate", "startTime", "endTime", "notes", "repeat", "repeatUntil")}}
        state["next"] += 1
        events[event["id"]] = event
        return web.json_response({"event": event}, status=201)

    async def change(request):
        body = await request.json()
        event = events[request.match_info["id"]]
        if event["version"] != body.pop("version"):
            return web.json_response({"error": "Someone changed this event since you opened it."}, status=409)
        event.update(body)
        event["version"] += 1
        return web.json_response({"event": event})

    async def remove(request):
        event = events[request.match_info["id"]]
        if request.query.get("onDate"):
            event["skips"].append(request.query["onDate"])
            event["version"] += 1
        else:
            del events[event["id"]]
        return web.json_response({"removed": True})

    async def summary(request):
        return web.json_response({"organisation": "Sample Studio", "ordersToSend": 2, "workshop": {"open": 3, "dueToday": 1, "late": 0, "kitsOut": 4, "awayAtSuppliers": 0, "finishedThisWeek": 5}})

    app = web.Application(middlewares=[check])
    root = "/api/screens/v1"
    app.add_routes([web.get(f"{root}/calendar", calendar), web.post(f"{root}/calendar", add), web.patch(root + "/calendar/{id}", change), web.delete(root + "/calendar/{id}", remove), web.get(f"{root}/summary", summary)])
    return app


async def main(args):
    key = args.key or f"tohyee_screen_{'k' * 43}"
    address = args.tohyee
    if not address:
        runner = web.AppRunner(pretend_tohyee(key))
        await runner.setup()
        await web.TCPSite(runner, "127.0.0.1", 8799).start()
        address = "http://127.0.0.1:8799"
    base, client_id = args.home, f"{args.home}/"
    async with ClientSession() as session:
        made = await (await session.post(f"{base}/api/onboarding/users", json={"client_id": client_id, "name": "Test", "username": "test", "password": args.password, "language": "en"})).json()
        token = await (await session.post(f"{base}/auth/token", data={"grant_type": "authorization_code", "code": made["auth_code"], "client_id": client_id})).json()
        headers = {"Authorization": f"Bearer {token['access_token']}"}
        for step, body in (("core_config", {}), ("analytics", {}), ("integration", {"client_id": client_id, "redirect_uri": f"{base}/?auth_callback=1"})):
            await session.post(f"{base}/api/onboarding/{step}", json=body, headers=headers)

        async def flow(data):
            started = await (await session.post(f"{base}/api/config/config_entries/flow", json={"handler": "tohyee"}, headers=headers)).json()
            return await (await session.post(f"{base}/api/config/config_entries/flow/{started['flow_id']}", json=data, headers=headers)).json()

        wrong = await flow({"url": address, "screen_key": f"tohyee_screen_{'x' * 43}"})
        assert wrong["errors"] == {"screen_key": "invalid_auth"}, wrong
        assert (await flow({"url": "http://192.168.1.9", "screen_key": key}))["errors"] == {"url": "address"}
        entry = await flow({"url": address, "screen_key": key})
        assert entry["type"] == "create_entry", entry
        assert (await flow({"url": address, "screen_key": key}))["reason"] == "already_configured"

        socket = await session.ws_connect(f"{base}/api/websocket")
        await socket.receive_json()
        await socket.send_json({"type": "auth", "access_token": token["access_token"]})
        await socket.receive_json()
        count = 0

        async def ask(**message):
            nonlocal count
            count += 1
            await socket.send_json({"id": count, **message})
            return await socket.receive_json()

        async def ok(**message):
            answer = await ask(**message)
            assert answer["success"], answer

        for _ in range(40):
            states = {s["entity_id"]: s["state"] for s in await (await session.get(f"{base}/api/states", headers=headers)).json()}
            if "calendar.tohyee_family" in states and "sensor.tohyee_orders_to_send" in states:
                break
            await asyncio.sleep(0.5)
        print("counts:", {k: v for k, v in states.items() if k.startswith("sensor.tohyee")})
        assert states["sensor.tohyee_orders_to_send"].isdigit()

        family, business = "calendar.tohyee_family", "calendar.tohyee_business"
        monday = date.today() + (14 - date.today().weekday()) * DAY

        def at(day, clock="00:00"):
            return datetime.combine(day, time.fromisoformat(clock), ZoneInfo("Pacific/Auckland")).isoformat()

        async def shown(calendar, title):
            answer = await (await session.get(f"{base}/api/calendars/{calendar}", params={"start": at(monday), "end": at(monday + 28 * DAY)}, headers=headers)).json()
            return [e for e in answer if e["summary"] == title]

        def start_of(event):
            return (event["start"].get("date") or event["start"]["dateTime"])[:16]

        def whole(title, day, **more):
            return {"summary": title, "dtstart": day.isoformat(), "dtend": (day + DAY).isoformat(), **more}

        # Add, change, and refuse a change made to an old copy.
        await ok(type="calendar/event/create", entity_id=family, event={"summary": "Swimming", "dtstart": at(monday, "15:30"), "dtend": at(monday, "16:00")})
        [swim] = await shown(family, "Swimming")
        assert start_of(swim) == f"{monday}T15:30", swim
        assert not await shown(business, "Swimming")
        await ok(type="calendar/event/update", entity_id=family, uid=swim["uid"], event=whole("Swimming sports", monday))
        [sports] = await shown(family, "Swimming sports")
        stale = await ask(type="calendar/event/update", entity_id=family, uid=swim["uid"], event=whole("Old copy", monday))
        assert not stale["success"] and "Someone changed" in stale["error"]["message"], stale
        await ok(type="calendar/event/delete", entity_id=family, uid=sports["uid"])
        assert not await shown(family, "Swimming sports")

        # Repeats: one date changed, from a date on changed, from a date on removed.
        async def bins(title="Bins"):
            return await shown(business, title)

        await ok(type="calendar/event/create", entity_id=business, event=whole("Bins", monday, rrule="FREQ=WEEKLY"))
        four = await bins()
        days = [(monday + 7 * n * DAY).isoformat() for n in range(4)]
        assert [start_of(e) for e in four] == days, four
        await ok(type="calendar/event/update", entity_id=business, uid=four[1]["uid"], recurrence_id=four[1]["recurrence_id"], event=whole("Bins late", monday + 8 * DAY))
        assert [start_of(e) for e in await bins()] == [days[0], days[2], days[3]]
        assert [start_of(e) for e in await bins("Bins late")] == [(monday + 8 * DAY).isoformat()]
        third = (await bins())[1]
        await ok(type="calendar/event/update", entity_id=business, uid=third["uid"], recurrence_id=third["recurrence_id"], recurrence_range="THISANDFUTURE", event=whole("Recycling", monday + 14 * DAY, rrule="FREQ=WEEKLY"))
        assert [start_of(e) for e in await bins()] == [days[0]]
        recycling = await bins("Recycling")
        assert [start_of(e) for e in recycling] == days[2:]
        await ok(type="calendar/event/delete", entity_id=business, uid=recycling[1]["uid"], recurrence_id=recycling[1]["recurrence_id"], recurrence_range="THISANDFUTURE")
        assert [start_of(e) for e in await bins("Recycling")] == [days[2]]
        daily = await ask(type="calendar/event/create", entity_id=family, event=whole("Daily", monday, rrule="FREQ=DAILY"))
        assert not daily["success"] and "Tohyee repeats" in daily["error"]["message"], daily

        # The Kitchen dashboard loads.
        board = await ask(type="lovelace/config", url_path="kitchen-screen")
        assert board["success"] and board["result"]["views"], board
        await socket.close()
        print("ok")
        if args.save:
            with open(args.save, "w", encoding="utf-8") as handle:
                json.dump(token, handle)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--home", default="http://127.0.0.1:8123")
    parser.add_argument("--tohyee")
    parser.add_argument("--key")
    parser.add_argument("--save")
    parser.add_argument("--password", default=secrets.token_urlsafe(16))
    asyncio.run(main(parser.parse_args()))
