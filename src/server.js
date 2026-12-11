import express from "express";
import cron from "node-cron";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DATA_DIR, latest, history, isEmpty, saveRun } from "./db.js";
import { bankBySlug } from "./banks.js";
import { refresh, CURRENCIES } from "./refresh.js";
import { dropDuplicates } from "./merge.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PORT = Number(process.env.PORT || 3000);
const CRON = process.env.REFRESH_CRON || "*/30 * * * *"; // every 30 minutes
const SCRAPE = process.env.SCRAPE !== "0";
const log = (...a) => console.log(new Date().toISOString(), "[server]", ...a);

// First start: load the hand-checked snapshot so the page is never empty.
if (isEmpty()) {
  const seed = JSON.parse(fs.readFileSync(path.join(ROOT, "seed/seed.json"), "utf8"));
  for (const [source, quotes] of Object.entries(seed.runs)) saveRun(source, seed.at, quotes, { seed: true });
  log("seeded database from seed/seed.json");
}

const app = express();
app.disable("x-powered-by");
app.use(express.static(path.join(ROOT, "public"), { maxAge: "5m" }));

// Latest rates from every source. ?type=individual|legal
app.get("/api/rates", (req, res) => {
  const type = req.query.type === "legal" ? "legal" : "individual";
  const { sources, rows } = latest();
  const pick = (src) => rows.filter((r) => r.client_type === type || r.client_type === "*").filter(src);
  const official = Object.fromEntries(rows.filter((r) => r.slug === "nbg").map((r) => [r.currency, r.buy]));
  const bloomberg = Object.fromEntries(rows.filter((r) => r.slug === "bloomberg").map((r) => [r.currency, [r.buy, r.sell]]));
  const types = [...new Set(rows.map((r) => r.client_type).filter((t) => t !== "*"))];
  res.set("Cache-Control", "no-store").json({
    type, types, currencies: CURRENCIES, sources, official, bloomberg,
    rates: dropDuplicates(pick((r) => r.slug !== "nbg" && r.slug !== "bloomberg")),
  });
});

// History: ?currency=USD&channel=i&type=individual&days=7
app.get("/api/history", (req, res) => {
  const currency = String(req.query.currency || "USD").toUpperCase().slice(0, 3);
  const channel = ["i", "m", "f"].includes(req.query.channel) ? req.query.channel : "i";
  const type = req.query.type === "legal" ? "legal" : "individual";
  const days = Math.min(120, Math.max(1, Number(req.query.days) || 7));
  const since = new Date(Date.now() - days * 864e5).toISOString();
  const series = {};
  for (const r of history(currency, channel, type, since)) {
    (series[r.slug] ||= { slug: r.slug, bank: r.bank, points: [] }).points.push([r.at, r.buy, r.sell]);
  }
  res.set("Cache-Control", "no-store").json({ currency, channel, type, days, series: Object.values(series) });
});

// Bank logo: fetched once from the bank's own site icon, then served from disk.
const LOGO_DIR = path.join(DATA_DIR, "logos");
fs.mkdirSync(LOGO_DIR, { recursive: true });
app.get("/api/logo/:slug", async (req, res) => {
  const bank = bankBySlug(req.params.slug);
  if (!bank?.domain) return res.status(404).end();
  const file = path.join(LOGO_DIR, bank.slug + ".png");
  try {
    if (!fs.existsSync(file)) {
      const r = await fetch(`https://www.google.com/s2/favicons?domain=${bank.domain}&sz=128`);
      if (!r.ok) return res.status(404).end();
      fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    }
    res.set("Cache-Control", "public, max-age=604800").type("png").sendFile(file);
  } catch {
    res.status(404).end();
  }
});

app.get("/api/health", (_req, res) => res.json({ ok: true, sources: latest().sources }));

app.listen(PORT, () => log(`listening on :${PORT}`));

if (SCRAPE) {
  cron.schedule(CRON, () => refresh().catch((e) => log("refresh error", e.message)), { timezone: "Asia/Tbilisi" });
  // Refresh right away if the newest NBG data is older than 30 minutes.
  const at = latest().sources.nbg?.at;
  if (!at || Date.now() - Date.parse(at) > 30 * 60e3) refresh().catch((e) => log("refresh error", e.message));
  log(`refresh scheduled: "${CRON}"`);
}
