# Tohyee, music and the kitchen screen

## Connect Tohyee

Needs Tohyee 0.79.0 or newer.

1. In Tohyee: Shared calendar › Screens. Make a key.
2. In Home Assistant: Settings › Devices & services › Add integration › **Tohyee**.
3. Enter the https address you open Tohyee with, and the key.

You get a **Family** calendar, one named after the business, and counts such as orders to send and kits out.

- There's one copy of the calendar, in Tohyee. Home Assistant looks every minute, and every change goes straight there.
- Add events on Home Assistant's Calendar page. The calendar you pick decides the label.
- "2 jobs due" comes from Workshop and is changed there.
- Tohyee repeats every week, 2 weeks, 4 weeks, month or year. Others, such as daily, are refused with a message.
- An event with no end time shows as an hour long. Saving it here gives it that end.
- If someone changed an event after you opened it, your change is refused rather than overwriting theirs.
- The key reaches the calendar and counts only. Home Assistant keeps it in its private storage. Stop it in Tohyee at any time.

This isn't a shared sign-in: Home Assistant still has its own accounts.

## Music

Plex and Sonos are built into Home Assistant: add both under Settings › Devices & services. Then use Media in the sidebar, or Music on the Kitchen dashboard, and choose a speaker.

Sonos needs care in Docker. Speakers must reach Home Assistant on port 1400 for instant updates, and automatic finding doesn't cross Docker's default network. On Windows, a small Linux or Home Assistant OS virtual machine on the home network avoids both. This hasn't been tried on the real speakers.

## The wall screen

Open `/kitchen-screen/kitchen` in the screen's browser. Give the screen its own Home Assistant account that isn't an administrator. For weeks starting on Monday, set "First day of the week" in that account's profile.
