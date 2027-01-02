# BooBooHome's server

The program that runs on the Windows server and shows the family's calendar, photos and weather on the kitchen screen and on phones. Its code is in `server/`; the Windows installer is in `installer/windows/`.

## Install it

1. Download `BooBooHomeSetup-<version>.exe` from [Releases](https://github.com/Willy-nz/BooBooHome/releases/latest) on the server and run it. Windows may say it doesn't know the publisher (the installer isn't signed): choose **More info**, then **Run anyway**.
2. Keep "Make your login now" ticked. It asks for a name, username and password, then links your authenticator app. Save the ten backup codes.
3. **Phones:** on the server, double-click the BooBooHome icon by the clock, open **Phones** and choose **Turn on phone access**. It uses the Tailscale that's already on the server and shows your address, such as `https://home-pc.tail1234.ts.net:8443`. Phones don't need Tailscale. Open the address on your phone, sign in, and add it to the home screen.
4. **Someone else's phone:** on the server, open the BooBooHome window, then **Logins**, then **Add someone**, and scan the code with their phone. An admin can also do it from BooBooHome: More, then Logins.
5. **The kitchen screen:** in BooBooHome, More, then Kitchen screen. Open the address it shows in the screen's web browser, and type the code from the screen into your phone.
6. **Tohyee's calendar:** in Tohyee, Shared calendar, then Screens, make a "Look and change" key. In BooBooHome, More, then Tohyee calendar, paste it in.
   **Tohyee's reports:** make and share a report in Tohyee's Analytics as usual. In BooBooHome, More, then Tohyee reports, press Link, sign in to Tohyee once, and tick what to show. It needs a Tohyee that lets other apps read reports, with its https address on. Dollar amounts stay off the kitchen screen, and off logins that aren't admins, unless an admin turns them on.
7. **Your own house on Home:** More, then House pictures, then choose the file with the drawings. They stay on the server and only show to people signed in and the kitchen screen; without them Home shows a plain sky. Tap one there to swap just that picture. Snow, and rain, storms and snow at night, borrow the nearest picture until they have their own.
   **Heat pumps:** needs a TP-Link Tapo H110 infrared hub in the same room as the heat pump. In the Tapo app, add the hub, add the heat pump as an air conditioner and turn it on and off once, then turn on Me, Third-Party Services, Third-Party Compatibility. In BooBooHome, More, then Tapo hub, and sign in with the Tapo login. Each heat pump can follow the weather: how cold or hot it is outside, what to heat or cool to, and between which times.
   **Eufy cameras:** best with a second Eufy account that the home is shared with, so your own phones are left alone. In BooBooHome, More, then Eufy cameras, and sign in with it. Eufy may ask for letters from a picture or a code it emails.
8. **The fridge:** in the kitchen menu, or Meals then Fridge on a phone. Put things in by typing them, or tick them off the groceries and press "Put it in the fridge". A date from the pack is used when there's one; otherwise it's a careful guess and says so.
   **Photos:** on a phone, press Take photos for your AI, say what they're of, then ask your AI to look at your fridge photos. It works out what's there, about how old it is and how fresh it looks. It can't smell or see germs, so past its time still means out, however good it looks.
   **Your AI and the fridge:** More, then Your AI and the fridge. An AI app can only connect on port 443, which is Tohyee's here, so it goes through Tohyee: turn this on, and if Tohyee isn't linked yet, paste the key in Tohyee under Work photos. It can see and change the fridge and groceries, and see meals. Nothing else.

**To update:** press **Update now**, either in the server's window (Updates) on the kitchen screen's Home page when there's a new version, or on your phone under More, then About the server (admin logins only). It backs up first, is away for a minute or two, and puts the old version back if the new one doesn't start. Running a newer installer over the top works too. (Version 0.2.0 has no button: run the installer once to get past it.)

## The window on the server

BooBooHome starts with the computer. Its icon sits by the clock once someone signs in to Windows; double-click it for the window, made to match Tohyee's: Home (what needs attention, and phones, screen, backup and Tohyee at a glance), Phones, Kitchen screen, Updates, Backups, Logins and Settings. Closing the window leaves everything running. It needs no sign-in, so it only shows what's fine for anyone sitting at the server to see. Logins is the exception: Windows asks for an administrator's permission before it shows or changes them.

## Good to know

- **Two addresses.** Port 8099 answers only on the server itself; Tailscale passes phones to it over https, on its own port 8443, so Tohyee's address (443) is untouched. Port 8098 is for the kitchen screen: home network only, plain http, and nobody can sign in through it. If turning Tohyee's phone access off ever resets all of Tailscale's addresses, turn BooBooHome's back on from its icon.
- **At night** the kitchen screen dims from 11 pm, and from midnight to 6 am it's nearly black, in the night colours. Touch it to see it properly; it dims again after 30 seconds. A web page can't turn down the light behind the screen, so turn that down in the screen's own settings if it still glows.
- **On the kitchen screen's Home** there's one line for music (Spotify, iHeartRadio, Plex) and one for the server (what's running, CPU and RAM). To take either off, or move it, press Change.
- **What the screen can do.** Anyone standing at it can see and change the calendar, lists and meals, see the frame's photos, and watch any cameras that are linked. It can't reach logins or settings. Unlink it under More, then Kitchen screen.
- **Give the server a fixed address** in the router (a DHCP reservation), or the screen loses it when the address changes.
- **Updates come from this repository's releases.** The server checks each download is complete and matches the release, but it trusts whatever is released here. So anyone who got into the GitHub account could send it a bad update: keep two-step sign-in on for that account.
- **If a set-up or update goes wrong,** the details are in `%ProgramData%\BooBooHome\setup-logs`.
- **Locked out?** Backup codes work in place of the 6-digit code. Or, at the server, open the window from the icon by the clock, then **Logins**, and press **Reset password and codes** beside the name.
- **Data** is in `%ProgramData%\BooBooHome\data`, which only administrators and the service can open. The database is copied to `data\backups` every day and kept for 14 days. That copy is on the same disk and leaves out photos, so keep the originals, and copy the whole `data` folder somewhere else now and then. `secret.key` is part of it: without it the saved Tohyee key and the authenticator links can't be read.
- **What leaves the house:** the town's position goes to Open-Meteo for the weather (rounded to about a kilometre), and the server asks GitHub every six hours whether there's a new version. A recipe link you paste is opened by the server, once. With Eufy cameras linked, the server signs in to Eufy, and Eufy and Google (which carries its alerts) see that, as they do with the Eufy app. Nothing else does. Phone traffic goes through Tailscale, encrypted to the server.

## Not checked yet

- The photo frame itself, its browser and its touch.
- A real Tailscale: the build machine doesn't have one. The commands follow the ones Tohyee uses.
- A real Tohyee: the link is tested against a stand-in written from Tohyee's code.
- A real Tapo hub: the link is tested against a stand-in that python-kasa, the library most people use for Tapo devices, accepts. Some Tapo firmware is reported to refuse other apps even with Third-Party Compatibility on.
- Real Eufy cameras: sign-in, pictures, live video and the doorbell are tested against a stand-in shaped like the library. The library is unofficial, and Eufy can change things and break it. Live video on the photo frame depends on the camera: its browser may not play H.265.

## Working on it

```sh
cd server
npm ci
npm test
npm start     # http://localhost:8099; the first-login link is written to server/data/setup-link.txt
```

Node.js 24.5 or later (the Eufy library needs it; the installer brings its own). `public/app.js` keeps to ES2017 and the CSS avoids flex `gap` and `inset`, because the photo frame's browser may be old; a test checks this. To release, change the version in `server/package.json` and `server/package-lock.json`: once the build on `main` has installed and tested it on Windows, it's released.
