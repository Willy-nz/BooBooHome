"use strict";
const crypto = require("node:crypto");
const { Problem, sha256 } = require("./util");
const { tohyeeUrl } = require("./calendar");
const { viewTile, withoutMoney } = require("./report-view");

/*
 * Analytics reports from Tohyee. A parent signs in to Tohyee once, in their own browser, and picks which reports show here.
 * Tohyee gives BooBooHome a key that can only read the reports that login can open (its /api/office address), and only their
 * saved figures. The keys are kept encrypted and never leave the server; pages get figures already in words (report-view.js).
 */
const SIGN_IN_FOR = 10 * 60000;
const FRESH = 60000; // someone's looking: ask again after a minute
const QUIET = 15 * 60000; // nobody has asked: look this often while a page is open somewhere
const MAX_PICKS = 6;
const MAX_TILES = 24;
const AWAY = "Can't reach Tohyee just now. These are from the last time it answered.";
const SIGNED_OUT = "Tohyee has signed BooBooHome out of the reports. Link them again.";
const ID = /^[A-Za-z0-9_-]{1,80}$/;

function makeReports(store, { fetch, linkedUrl, onChange }) {
  const waiting = new Map(); // state hash -> { verifier, base, issuer, resource, clientId, redirect, until }
  let cache = store.setting("reports_cache") || {}; // pick key -> { at, name, page, organisation, tiles, elsewhere }
  let problem = null;
  let tried = 0;
  let running = null;
  let refreshing = null;
  const link = () => store.setting("reports"); // { base, clientId, resource, keys (sealed), signedOut }
  const picks = () => store.setting("reports_picks") || [];
  const keyOf = (p) => `${p.organisation}/${p.report}/${p.page}`;

  async function ask(url, options = {}) {
    let response;
    try {
      response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30000), ...options });
    } catch {
      throw new Problem(502, "Can't reach Tohyee just now. Try again in a minute.", "tohyee_away");
    }
    return { status: response.status, ok: response.ok, data: await response.json().catch(() => null) };
  }
  const form = (values) => ({ method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(values).toString() });
  function keep(l, answer) {
    if (typeof answer.access_token !== "string" || typeof answer.refresh_token !== "string") throw new Problem(502, "Tohyee sent something BooBooHome didn't understand.");
    const next = { ...l, signedOut: false, keys: store.seal(JSON.stringify({ access: answer.access_token, refresh: answer.refresh_token, until: Date.now() + (Number(answer.expires_in) || 600) * 1000 })) };
    store.setSetting("reports", next);
    return next;
  }
  function signedOut() {
    store.setSetting("reports", { ...link(), keys: null, signedOut: true });
    throw new Problem(502, SIGNED_OUT, "tohyee_signed_out");
  }
  /** A key that works now. Each renewal key works once, so only one renewal runs at a time. */
  async function key(not = null) {
    if (refreshing) await refreshing.catch(() => {});
    const l = link();
    if (!l || !l.keys) throw new Problem(502, SIGNED_OUT, "tohyee_signed_out");
    const now = JSON.parse(store.unseal(l.keys));
    if (now.access !== not && now.until > Date.now() + 30000) return now.access;
    refreshing = refreshing || (async () => {
      const r = await ask(`${l.base}/api/oauth/token`, form({ grant_type: "refresh_token", refresh_token: now.refresh, client_id: l.clientId, resource: l.resource }));
      if (!link() || link().clientId !== l.clientId) throw new Problem(409, "The link changed. Try again.");
      if (r.ok && r.data) return void keep(l, r.data);
      if (r.data && r.data.error === "invalid_grant") signedOut();
      throw new Problem(502, "Tohyee had a problem. Try again in a minute.");
    })().finally(() => (refreshing = null));
    await refreshing;
    return JSON.parse(store.unseal(link().keys)).access;
  }
  async function read(where, body) {
    const l = link();
    let access = await key();
    for (let again = false; ; again = true) {
      const r = await ask(`${l.base}/api/office${where}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${access}`, ...(body ? { "content-type": "application/json" } : {}) }, body: body && JSON.stringify(body) });
      if (r.ok && r.data) return r.data;
      if (r.status !== 401) throw new Problem(r.status === 404 ? 404 : r.status === 403 ? 403 : 502, r.status === 429 ? "Tohyee is busy. Try again in a minute." : "Tohyee couldn't show that.");
      if (again) return signedOut();
      access = await key(access);
    }
  }

  /** Reads one picked page of a report, and works out what to draw. */
  async function look(pick) {
    const org = encodeURIComponent(pick.organisation);
    const { dashboard } = await read(`/reports/${encodeURIComponent(pick.report)}?organisationId=${org}`);
    const settings = dashboard.settings || {};
    const first = settings.pages && settings.pages.length ? settings.pages[0].id : null;
    const known = new Set((settings.pages || []).map((p) => p.id));
    const pageOf = (tile) => (tile.page && known.has(tile.page) ? tile.page : first);
    const page = (settings.pages || []).find((p) => p.id === pick.page);
    const here = (dashboard.tiles || []).filter((tile) => tile.query && tile.visual !== "button" && tile.visual !== "text" && (!first || pageOf(tile) === (page ? pick.page : first)));
    const tiles = [];
    let elsewhere = Math.max(0, here.length - MAX_TILES);
    for (const tile of here.slice(0, MAX_TILES)) {
      let view = null;
      try {
        const answer = await read("/query", { organisationId: pick.organisation, dashboardId: pick.report, tileId: tile.id, filters: { from: settings.from || null, to: settings.to || null, values: {} } });
        view = viewTile(tile, answer, settings.preset);
      } catch (error) {
        if (!(error instanceof Problem) || error.code) throw error; // away or signed out: keep what's known
        view = { id: String(tile.id), title: String(tile.title || "").slice(0, 100), about: "", kind: "trouble" };
      }
      if (view) tiles.push(view);
      else elsewhere += 1;
    }
    return { at: Date.now(), name: String(dashboard.name).slice(0, 100), page: page && settings.pages.length > 1 ? String(page.name).slice(0, 40) : null, tiles, elsewhere };
  }
  async function refresh() {
    tried = Date.now();
    const next = {};
    let said = null;
    for (const pick of picks()) {
      const k = keyOf(pick);
      try {
        next[k] = await look(pick);
      } catch (error) {
        if (cache[k]) next[k] = cache[k];
        if (!(error instanceof Problem)) said = said || "Tohyee sent something BooBooHome didn't understand.";
        else if (error.code === "tohyee_signed_out") said = SIGNED_OUT;
        else if (error.status === 404 || error.status === 403) next[k] = { at: Date.now(), name: pick.name, page: null, tiles: [], elsewhere: 0, gone: true };
        else said = said || AWAY;
      }
    }
    const still = new Set(picks().map(keyOf)); // some may have been taken off meanwhile
    for (const k of Object.keys(next)) if (!still.has(k)) delete next[k];
    const plain = (all, trouble) => JSON.stringify([Object.entries(all).map(([k, v]) => [k, { ...v, at: 0 }]), trouble]);
    const same = plain(cache, problem) === plain(next, said);
    cache = next;
    problem = said;
    store.setSetting("reports_cache", cache);
    if (!same) onChange();
  }
  const refreshOnce = () => (running = running || refresh().finally(() => (running = null)));

  return {
    status: () => ({ linked: Boolean(link()), picked: picks().length, organisation: picks().length ? picks()[0].organisationName : null }),
    /** Starts signing in: the address to send this parent's browser to. */
    async start(origin, address) {
      const base = tohyeeUrl(address || linkedUrl() || "http://localhost:3000");
      const about = await ask(`${base}/.well-known/oauth-protected-resource/api/office`);
      if (about.status === 404) throw new Problem(502, "Tohyee's phone address (https) needs to be on for this. It's in Tohyee under Settings, Remote access.");
      const issuer = about.data && Array.isArray(about.data.authorization_servers) ? about.data.authorization_servers[0] : null;
      const resource = about.data && about.data.resource;
      let site;
      try { site = new URL(issuer); } catch { site = null; }
      if (!about.ok || !site || site.protocol !== "https:" || site.origin !== issuer || resource !== `${issuer}/api/office`) throw new Problem(502, "That address answered, but it isn't a Tohyee that can share reports. It may need updating first.");
      const redirect = `${origin}/api/reports/signed-in`;
      const made = await ask(`${base}/api/oauth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ client_name: "BooBooHome", redirect_uris: [redirect], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }) });
      if (!made.ok || !made.data || typeof made.data.client_id !== "string") throw new Problem(502, made.status === 429 ? "Tohyee is busy. Try again in a few minutes." : "Tohyee wouldn't start the sign-in. Try again in a minute.");
      const verifier = crypto.randomBytes(32).toString("base64url");
      const state = crypto.randomBytes(32).toString("base64url");
      for (const [k, v] of waiting) if (v.until < Date.now()) waiting.delete(k);
      if (waiting.size > 20) waiting.delete(waiting.keys().next().value);
      waiting.set(sha256(state), { verifier, base, issuer, resource, clientId: made.data.client_id, redirect, until: Date.now() + SIGN_IN_FOR });
      const go = new URL(`${issuer}/oauth/authorize`);
      for (const [k, v] of Object.entries({ response_type: "code", client_id: made.data.client_id, redirect_uri: redirect, code_challenge: crypto.createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", state, resource })) go.searchParams.set(k, v);
      return go.href;
    },
    /** Back from Tohyee. The state is the proof: only the parent who started it was given it, and it works once. */
    async finish(query) {
      const k = sha256(query.get("state") || "");
      const w = waiting.get(k);
      waiting.delete(k);
      if (!w || w.until < Date.now()) throw new Problem(400, "That sign-in has run out. Start again in BooBooHome.");
      if (query.get("error")) throw new Problem(400, "Nothing was linked. You can start again in BooBooHome.");
      if (query.get("iss") && query.get("iss") !== w.issuer) throw new Problem(400, "That didn't come from your Tohyee.");
      const r = await ask(`${w.base}/api/oauth/token`, form({ grant_type: "authorization_code", code: query.get("code") || "", client_id: w.clientId, redirect_uri: w.redirect, code_verifier: w.verifier, resource: w.resource }));
      if (!r.ok || !r.data) throw new Problem(502, "Tohyee didn't finish the sign-in. Start again in BooBooHome.");
      keep({ base: w.base, clientId: w.clientId, resource: w.resource }, r.data);
      problem = null;
      tried = 0;
      onChange();
      if (picks().length) refreshOnce();
    },
    async unlink() {
      const l = link();
      store.setSetting("reports", null);
      store.setSetting("reports_picks", null);
      store.setSetting("reports_cache", null);
      cache = {};
      problem = null;
      onChange();
      if (l && l.keys) await ask(`${l.base}/api/oauth/revoke`, form({ token: JSON.parse(store.unseal(l.keys)).refresh, client_id: l.clientId })).catch(() => {});
    },
    /** Every report this Tohyee login can open, to pick from. */
    async choices() {
      if (!link()) return { linked: false, tohyee: linkedUrl() };
      const answer = { linked: true, signedOut: Boolean(link().signedOut), money: store.setting("reports_money", false), picks: picks().map(keyOf), organisations: [] };
      if (answer.signedOut) return answer;
      const me = await read("/me");
      for (const o of me.organisations || []) {
        const list = await read(`/reports?organisationId=${encodeURIComponent(o.id)}`).catch((error) => { if (error.code) throw error; return { reports: [] }; });
        const reports = list.reports.map((r) => ({ name: r.name, pages: (r.pages || []).map((p) => ({ key: keyOf({ organisation: o.id, report: r.id, page: p.id }), name: p.name })) })).filter((r) => r.pages.length);
        if (reports.length) answer.organisations.push({ name: o.displayName, reports });
      }
      return answer;
    },
    async choose(input) {
      if (!link()) throw new Problem(400, "Link Tohyee's reports first.");
      if (!Array.isArray(input.picks) || input.picks.length > 200 || typeof input.money !== "boolean") throw new Problem(400, "Pick the reports again.");
      if (input.picks.length > MAX_PICKS) throw new Problem(400, `Pick up to ${MAX_PICKS}, so the page stays easy to read.`);
      const wanted = [...new Set(input.picks.map(String))];
      const { organisations } = await this.choices();
      const all = new Map(organisations.flatMap((o) => o.reports.flatMap((r) => r.pages.map((p) => [p.key, { organisationName: o.name, name: r.name }]))));
      const next = wanted.map((k) => {
        const [organisation, report, page] = k.split("/");
        if (!all.has(k) || ![organisation, report, page].every((x) => ID.test(x))) throw new Problem(404, "One of those reports has gone. Have another look.");
        return { organisation, report, page, ...all.get(k) };
      });
      store.setSetting("reports_picks", next);
      store.setSetting("reports_money", input.money);
      tried = 0;
      if (running) await running;
      await refreshOnce();
      onChange();
    },
    /** What to show. "money" is whether whoever's asking may see amounts of money. */
    async view(parent) {
      if (!link() || !picks().length) return { reports: [], problem: null, hidden: false };
      if (Date.now() - tried > FRESH) {
        const going = refreshOnce();
        if (picks().some((p) => !cache[keyOf(p)])) await going;
      } else if (running && picks().some((p) => !cache[keyOf(p)])) await running;
      const money = parent || store.setting("reports_money", false);
      let hidden = false;
      const reports = picks().filter((p) => cache[keyOf(p)]).map((p) => {
        const r = cache[keyOf(p)];
        const tiles = money ? r.tiles : r.tiles.map(withoutMoney).filter(Boolean);
        if (!money && JSON.stringify(tiles) !== JSON.stringify(r.tiles)) hidden = true;
        return { ...r, key: keyOf(p), tiles };
      });
      return { reports, problem, hidden };
    },
    poll: () => (link() && picks().length && Date.now() - tried > QUIET ? refreshOnce() : null),
  };
}

module.exports = { makeReports };
