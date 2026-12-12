import express from "express";
import fs from "node:fs";
import path from "node:path";

const app = express();
app.use(express.json({ limit: "1mb" }));

const PORT = process.env.PORT || 3000;
const VERIFY_TOKEN = process.env.WHATSAPP_VERIFY_TOKEN || "umair-wa-verify-9f31";
const API_SECRET = process.env.WHATSAPP_API_SECRET || "umair-bridge-secret-4417";
const TOKEN = process.env.WHATSAPP_TOKEN || "";
const PHONE_NUMBER_ID = process.env.PHONE_NUMBER_ID || "1458187570719069";
const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), "data");
const STORE = path.join(DATA_DIR, "messages.jsonl");

fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(STORE)) fs.writeFileSync(STORE, "");

function appendMessage(rec) {
  fs.appendFileSync(STORE, JSON.stringify(rec) + "\n");
}

function readMessages() {
  const raw = fs.readFileSync(STORE, "utf8");
  const out = [];
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    try { out.push(JSON.parse(line)); } catch { /* skip bad line */ }
  }
  return out;
}

function checkSecret(req, res) {
  if (req.get("x-api-secret") !== API_SECRET) {
    res.status(401).json({ error: "unauthorized" });
    return false;
  }
  return true;
}

app.get("/health", (req, res) => {
  res.json({ ok: true, service: "whatsapp-bridge" });
});

app.get("/webhook", (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  if (mode === "subscribe" && token === VERIFY_TOKEN) {
    return res.status(200).type("text/plain").send(String(challenge));
  }
  return res.sendStatus(403);
});

app.post("/webhook", (req, res) => {
  try {
    const entries = req.body && Array.isArray(req.body.entry) ? req.body.entry : [];
    for (const entry of entries) {
      const changes = Array.isArray(entry.changes) ? entry.changes : [];
      for (const change of changes) {
        const value = change && change.value ? change.value : {};
        const contacts = Array.isArray(value.contacts) ? value.contacts : [];
        const messages = Array.isArray(value.messages) ? value.messages : [];
        for (const m of messages) {
          const contact = contacts.find((c) => c.wa_id === m.from) || {};
          const text =
            (m.text && m.text.body) ||
            (m.button && m.button.text) ||
            (m.interactive && m.interactive.button_reply && m.interactive.button_reply.title) ||
            "";
          appendMessage({
            received_at: new Date().toISOString(),
            id: m.id || null,
            from: m.from || null,
            wa_id: contact.wa_id || m.from || null,
            name: (contact.profile && contact.profile.name) || null,
            type: m.type || "unknown",
            text,
            timestamp: m.timestamp ? Number(m.timestamp) : null,
          });
        }
      }
    }
  } catch (err) {
    console.error("webhook parse error", err);
  }
  res.sendStatus(200);
});

app.get("/messages", (req, res) => {
  if (!checkSecret(req, res)) return;
  let rows = readMessages();
  const since = req.query.since;
  if (since) {
    const n = Number(since);
    const cutoff = Number.isFinite(n) && String(since).length < 20 ? new Date(n * 1000) : new Date(String(since));
    if (!Number.isNaN(cutoff.getTime())) rows = rows.filter((r) => new Date(r.received_at) > cutoff);
  }
  res.json(rows);
});

app.post("/send", async (req, res) => {
  if (!checkSecret(req, res)) return;
  const { to, text } = req.body || {};
  if (!to || !text) return res.status(400).json({ error: "to and text are required" });
  if (!TOKEN) return res.status(500).json({ error: "WHATSAPP_TOKEN is not set" });
  try {
    const r = await fetch(`https://graph.facebook.com/v25.0/${PHONE_NUMBER_ID}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", to, type: "text", text: { body: text } }),
    });
    const data = await r.json();
    res.status(r.ok ? 200 : 400).json(data);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.listen(PORT, () => console.log(`whatsapp-bridge listening on ${PORT}`));
