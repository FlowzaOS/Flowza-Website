// Flowza FiveM-Link-Server: jeder Link kann pro IP-Adresse nur einmal geholt werden.
// Keine Abhängigkeiten, Node 18 oder neuer.
const http = require("http"), crypto = require("crypto"), fs = require("fs");

const PORT   = process.env.PORT || 3000;
const SALT   = process.env.IP_SALT || "bitte-aendern";      // damit IPs nur als Hash gespeichert werden
const ORIGIN = process.env.ALLOWED_ORIGIN || "*";            // z.B. https://deine-seite.de

// Hier stehen die Links. Die Seite bekommt sie erst nach dem Klick.
// once:false = darf jeder beliebig oft klicken (z.B. fürs Testen oder für PayPal).
const PLANS = {
  fmd: { url: process.env.FREE_URL   || "",                                              once: true }, // 1 Day (Free)
  fml: { url: process.env.PAYPAL_URL || "https://www.paypal.com/paypalme/ChingKilli/30EUR", once: true }, // Lifetime 30 €
};

// ---- Speicher: Upstash Redis (dauerhaft) oder Datei (geht bei Render Free bei Neustart verloren) ----
const R_URL = process.env.UPSTASH_REDIS_REST_URL, R_TOK = process.env.UPSTASH_REDIS_REST_TOKEN;
const FILE = process.env.DATA_FILE || "./used.json";
let mem = {}; try { mem = JSON.parse(fs.readFileSync(FILE, "utf8")); } catch {}
const redis = async cmd => (await (await fetch(R_URL, { method: "POST", headers: { Authorization: "Bearer " + R_TOK }, body: JSON.stringify(cmd) })).json()).result;
const has   = async k => R_URL ? (await redis(["EXISTS", k])) === 1 : !!mem[k];
const claim = async k => {            // true = erster Klick, false = schon benutzt
  if (R_URL) return (await redis(["SET", k, "1", "NX"])) === "OK";
  if (mem[k]) return false;
  mem[k] = Date.now(); fs.writeFile(FILE, JSON.stringify(mem), () => {}); return true;
};

const ipOf = req => (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket.remoteAddress || "?";
const keyOf = (plan, req) => plan + ":" + crypto.createHash("sha256").update(SALT + ipOf(req)).digest("hex");

function send(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json", "Access-Control-Allow-Origin": ORIGIN,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type", "Cache-Control": "no-store" });
  res.end(obj === null ? "" : JSON.stringify(obj));
}

http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, "http://x");
    if (req.method === "OPTIONS") return send(res, 204, null);

    if (req.method === "GET" && u.pathname === "/status") {
      const p = PLANS[u.searchParams.get("plan")];
      if (!p) return send(res, 404, { error: "plan" });
      return send(res, 200, { used: p.once ? await has(keyOf(u.searchParams.get("plan"), req)) : false });
    }

    if (req.method === "POST" && u.pathname === "/claim") {
      let body = ""; for await (const c of req) { body += c; if (body.length > 1024) return send(res, 413, {}); }
      const plan = (JSON.parse(body || "{}")).plan, p = PLANS[plan];
      if (!p) return send(res, 404, { error: "plan" });
      if (!p.url) return send(res, 503, { error: "no-link" });
      if (p.once && !(await claim(keyOf(plan, req)))) return send(res, 409, { used: true });
      return send(res, 200, { url: p.url, once: p.once });
    }

    send(res, 200, { ok: true, name: "flowza-fivem" });
  } catch (e) { console.error(e); send(res, 500, { error: "server" }); }
}).listen(PORT, () => console.log("läuft auf Port " + PORT));
