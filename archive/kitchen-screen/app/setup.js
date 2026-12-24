"use strict";
const crypto = require("node:crypto");
const readline = require("node:readline/promises");
const config = require("./config");

/** Signs in to Plex with a short code typed at plex.tv/link, so no password or token is ever typed here. */
async function signInToPlex(ask) {
  const headers = { accept: "application/json", "x-plex-product": "BooBooHome", "x-plex-client-identifier": crypto.randomUUID() };
  const made = await fetch("https://plex.tv/api/v2/pins", { method: "POST", headers });
  if (!made.ok) throw new Error("Plex didn't give a code. Try again later.");
  const pin = await made.json();
  console.log(`\nOn your phone or computer, go to https://plex.tv/link and type: ${pin.code}`);
  await ask.question("Press Enter once Plex says it's linked. ");
  const checked = await (await fetch(`https://plex.tv/api/v2/pins/${pin.id}`, { headers })).json();
  if (!checked.authToken) throw new Error("Plex hasn't linked that code. Run set-up again.");
  return checked.authToken;
}

(async () => {
  const was = config.load() || {};
  const ask = readline.createInterface({ input: process.stdin, output: process.stdout });
  const question = async (words, now) => (await ask.question(`${words}${now ? ` [${now}]` : ""}: `)).trim();
  try {
    console.log("BooBooHome set-up. Make the key in Tohyee first: Shared calendar > Screens.\nPress Enter to keep what's in [brackets].\n");
    const input = {
      tohyeeUrl: (await question("Tohyee's address", was.tohyeeUrl || "http://localhost:3000")) || was.tohyeeUrl || "http://localhost:3000",
      tohyeeKey: await question("Screen key", was.tohyeeKey && "keep"),
      houseCode: await question("House code, typed once on each phone and screen", was.codeHash && "keep"),
    };
    if (/^y/i.test(await question(was.plexToken ? "Sign in to Plex again? y/n" : "Connect Plex for music? y/n"))) input.plexToken = await signInToPlex(ask);
    const sonos = await question("Sonos addresses, only if they aren't found by themselves", (was.sonos || []).join(", "));
    if (sonos) input.sonos = sonos.split(/[\s,]+/).filter(Boolean);
    config.save(input, was);
    console.log("\nSaved. Now run: npm start");
  } catch (error) {
    console.error(`\n${error.message}`);
    process.exitCode = 1;
  } finally {
    ask.close();
  }
})();
