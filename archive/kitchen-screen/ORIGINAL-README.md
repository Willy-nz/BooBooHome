# BooBooHome

The family's home screen: a shared calendar, photos and music, as a web page for the kitchen wall and phones.

- **Calendar:** lives in [Tohyee](https://github.com/Willy-nz/Tohyee-ERP) (Shared calendar). This page and Tohyee read and change the same one, so there's nothing to sync. If Tohyee can't be reached, the last copy shows, look only.
- **Business counts:** jobs due, orders to send and kits out. Never customers' names or money.
- **Photos:** pick photos on a phone. They're kept on the home server and shown on the wide screen when nobody's touched it for 3 minutes.
- **Music:** Plex music on Sonos speakers, in one room or several together.

## Set up on the home server

Needs [Node.js](https://nodejs.org) 20 or newer, and a Tohyee version with **Shared calendar**.

1. In Tohyee: Shared calendar › Screens. Name it, press **Make a key** and copy it.
2. In the `app` folder run `npm run setup`, paste the key, choose a house code, and link Plex at plex.tv/link.
3. Run `npm start`. It's on port 8099.
4. Windows: allow Node.js through the firewall on **private** networks only. The kitchen screen and the Sonos speakers need to reach this computer.

Then open:

- **Kitchen screen:** `http://<home server's address>:8099` in the screen's browser, on the home Wi-Fi.
- **Phones, anywhere:** with Tailscale on the server and the phones, run `tailscale serve --bg --https=8443 8099` on the server, then open `https://<server>.<tailnet>.ts.net:8443`. This is private to your Tailscale. Don't use `funnel` for this port: that would put it on the internet.

Each phone and screen asks for the house code once.

## What's kept where

Everything is in the `data` folder, which isn't put on GitHub: settings (`config.json`, with the Tohyee key and Plex sign-in, so keep it private), `photos`, and the last copy of the calendar. **Back up `data/photos` somewhere else.** Removing a photo moves it to `data/photos/removed`.

## Not tried yet

Sonos and Plex are tested only against pretend ones (`npm test`), and set-up hasn't been run on Windows or on a photo frame. Speakers are found by themselves; if they aren't, give set-up their addresses.
