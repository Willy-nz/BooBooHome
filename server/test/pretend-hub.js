"use strict";
const crypto = require("node:crypto");
const sha = (name, ...parts) => crypto.createHash(name).update(Buffer.concat(parts.map((p) => Buffer.from(p)))).digest();

/** A Tapo H110 stand-in: the same sign-in (KLAP) and the same answers, with heat pumps that remember what they were told. */
function pretendHub({ email = "me@example.com", password = "Tapo-pass-1", address = "192.168.1.50" } = {}) {
  const login = sha("sha256", sha("sha1", email), sha("sha1", password));
  const hub = { address, down: false, closed: false, model: "H110", mac: "AA-BB-CC-00-11-22", told: [], signIns: 0, calls: 0, updates: true, pumps: [{ device_id: "pump1", nickname: "Lounge", ac_status: "P0_M1_T21_S0_D0" }, { device_id: "pump2", nickname: "Bedroom", ac_status: "" }] };
  const sessions = new Map();
  function work({ method, params = {} }) {
    if (method === "get_device_info") return { model: hub.model, mac: hub.mac, device_id: "hub-1", nickname: Buffer.from("Tapo Hub").toString("base64") };
    if (method === "get_child_device_list") {
      const all = [{ device_id: "tv", category: "subg.ir", model: "TV", nickname: "VFY=" }, ...hub.pumps.map((p) => ({ category: "subg.ir", model: "AC", ...p, nickname: Buffer.from(p.nickname).toString("base64") }))];
      const from = params.start_index || 0;
      return { child_device_list: all.slice(from, from + 2), start_index: from, sum: all.length };
    }
    if (method === "control_child") {
      const inner = params.requestData;
      const pump = hub.pumps.find((p) => p.device_id === params.device_id);
      const responses = inner.params.requests.map((r) => {
        if (!pump || r.method !== "sendIrCmdByStatus" || hub.refuse) return { method: r.method, error_code: -1001 };
        const s = r.params;
        hub.told.push({ id: pump.device_id, ...s });
        if (hub.updates) pump.ac_status = `P${+s.on}_M${s.mode}_T${s.temp}_S${s.wind_speed}_D${s.wind_direct}`;
        return { method: r.method, result: {}, error_code: 0 };
      });
      return { responseData: { method: "multipleRequest", result: { responses }, error_code: 0 } };
    }
    return null;
  }
  /** Answers one request. Gives { status, cookies, body }. */
  hub.answer = (path, body, cookie = "") => {
    hub.calls += 1;
    if (hub.closed) return { status: 403 };
    const id = (/TP_SESSIONID=(\w+)/.exec(cookie) || [])[1];
    if (path === "/app/handshake1") {
      const theirs = Buffer.from(body);
      const mine = crypto.randomBytes(16);
      const name = crypto.randomBytes(8).toString("hex").toUpperCase();
      sessions.set(name, { theirs, mine });
      return { status: 200, cookies: [`TP_SESSIONID=${name};TIMEOUT=86400`], body: Buffer.concat([mine, sha("sha256", theirs, mine, login)]) };
    }
    const s = sessions.get(id);
    if (!s) return { status: 403 };
    if (path === "/app/handshake2") {
      if (!sha("sha256", s.mine, s.theirs, login).equals(Buffer.from(body))) return { status: 403 };
      const iv = sha("sha256", "iv", s.theirs, s.mine, login);
      Object.assign(s, { key: sha("sha256", "lsk", s.theirs, s.mine, login).subarray(0, 16), iv: iv.subarray(0, 12), seq: iv.readInt32BE(28), sign: sha("sha256", "ldk", s.theirs, s.mine, login).subarray(0, 28) });
      hub.signIns += 1;
      return { status: 200, body: Buffer.alloc(0) };
    }
    const u = new URL(path, "http://hub");
    const seq = Buffer.alloc(4);
    const n = Number(u.searchParams.get("seq"));
    seq.writeInt32BE(n);
    const data = Buffer.from(body);
    if (!s.key || n !== ((s.seq + 1) | 0) || !sha("sha256", s.sign, seq, data.subarray(32)).equals(data.subarray(0, 32))) return { status: 403 };
    s.seq = n;
    const iv = Buffer.concat([s.iv, seq]);
    const d = crypto.createDecipheriv("aes-128-cbc", s.key, iv);
    const asked = JSON.parse(Buffer.concat([d.update(data.subarray(32)), d.final()]).toString());
    const one = (q) => { const result = work(q); return result ? { result, error_code: 0 } : { error_code: -1002 }; };
    const said = asked.method === "multipleRequest" ? { result: { responses: asked.params.requests.map((q) => ({ method: q.method, ...one(q) })) }, error_code: 0 } : one(asked);
    const c = crypto.createCipheriv("aes-128-cbc", s.key, iv);
    const hidden = Buffer.concat([c.update(JSON.stringify(said)), c.final()]);
    return { status: 200, body: Buffer.concat([sha("sha256", s.sign, seq, hidden), hidden]) };
  };
  hub.fetch = async (url, options = {}) => {
    const u = new URL(url);
    if (hub.down || u.host !== hub.address) throw new TypeError("fetch failed");
    const r = hub.answer(u.pathname + u.search, options.body, (options.headers || {}).cookie);
    const headers = new Headers();
    for (const c of r.cookies || []) headers.append("set-cookie", c);
    return new Response(r.body || null, { status: r.status, headers });
  };
  hub.forget = () => sessions.clear();
  return hub;
}
module.exports = { pretendHub };
