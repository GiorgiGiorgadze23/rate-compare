// Static mode for GitHub Pages: read all sources and write plain JSON files that the page loads.
//   STATIC_DIR/state.json                       last good quotes + status per source
//   STATIC_DIR/latest-individual.json, -legal   same shape as GET /api/rates
//   STATIC_DIR/history/USD-individual-i.json    change points only: {series:{slug:{bank,pts:[[iso,buy,sell]]}}}
//   STATIC_DIR/logos/<slug>.png                 bank logos, fetched once
// Run: STATIC_DIR=site-data node src/static.js   (SKIP_SCRAPE=1 only rebuilds files from state/seed)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { collect, CURRENCIES, CLIENT_TYPES } from "./refresh.js";
import { bankBySlug } from "./banks.js";
import { mergeSource } from "./merge.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIR = path.resolve(process.env.STATIC_DIR || "site-data");
const KEEP_DAYS = 35;
const CHANNELS = ["i", "m", "f"];
const TYPES = CLIENT_TYPES;

const read = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")); } catch { return d; } };
const write = (f, v) => { const p = path.join(DIR, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(v)); };

async function main() {
  fs.mkdirSync(DIR, { recursive: true });
  let state = read("state.json", null);

  // First run: start from the hand-checked seed snapshot.
  if (!state) {
    const seed = JSON.parse(fs.readFileSync(path.join(ROOT, "seed/seed.json"), "utf8"));
    state = { sources: {} };
    for (const [src, quotes] of Object.entries(seed.runs)) state.sources[src] = { at: seed.at, lastTry: seed.at, ok: true, note: null, seed: true, quotes: quotes.map((q) => ({ ...q, at: seed.at })) };
    appendHistory(seed.at, Object.values(state.sources).flatMap((s) => s.quotes));
  }

  if (process.env.SKIP_SCRAPE !== "1") {
    const { at, results } = await collect();
    const fresh = [];
    for (const [src, r] of Object.entries(results)) {
      state.sources[src] = mergeSource(state.sources[src], r, at);
      if (r.ok) fresh.push(...r.quotes);
    }
    appendHistory(at, fresh);
  }

  // Drop client types we no longer read (e.g. legal entities), so they are not kept forever.
  for (const s of Object.values(state.sources)) s.quotes = (s.quotes || []).filter((q) => q.client_type === "*" || TYPES.includes(q.client_type));
  write("state.json", state);
  // Remove history files of client types we no longer read.
  const hdir = path.join(DIR, "history");
  for (const f of fs.existsSync(hdir) ? fs.readdirSync(hdir) : []) {
    const type = f.split("-")[1];
    if (!TYPES.includes(type)) fs.rmSync(path.join(hdir, f));
  }
  writeLatest(state);
  await fetchLogos(state);
  console.log("static files written to", DIR);
}

function writeLatest(state) {
  const rows = Object.values(state.sources).flatMap((s) => s.quotes || []);
  const sources = Object.fromEntries(Object.entries(state.sources).map(([k, s]) => [k, { at: s.at || null, ok: s.ok, lastTry: s.lastTry, note: s.ok ? null : s.note, seed: !!s.seed }]));
  const official = Object.fromEntries(rows.filter((r) => r.slug === "nbg").map((r) => [r.currency, r.buy]));
  const bloomberg = Object.fromEntries(rows.filter((r) => r.slug === "bloomberg").map((r) => [r.currency, [r.buy, r.sell]]));
  const types = [...new Set(rows.map((r) => r.client_type).filter((t) => t !== "*"))];
  for (const type of TYPES) {
    write(`latest-${type}.json`, {
      type, types, currencies: CURRENCIES, sources, official, bloomberg,
      rates: rows.filter((r) => (r.client_type === type || r.client_type === "*") && r.slug !== "nbg" && r.slug !== "bloomberg"),
    });
  }
}

// Store a point only when a rate changes: rates stay flat for hours, so files stay small.
function appendHistory(at, quotes) {
  const cutoff = new Date(Date.now() - KEEP_DAYS * 864e5).toISOString();
  for (const currency of new Set(quotes.map((q) => q.currency))) {
    for (const type of TYPES) for (const ch of CHANNELS) {
      const qs = quotes.filter((q) => q.currency === currency && (q.client_type === type || q.client_type === "*") && (q.channel === ch || q.channel === "*"));
      if (!qs.some((q) => q.client_type === type)) continue; // no bank data for this type yet
      const f = `history/${currency}-${type}-${ch}.json`;
      const h = read(f, { series: {} });
      for (const q of qs) {
        const s = (h.series[q.slug] ||= { bank: q.bank, pts: [] });
        const last = s.pts[s.pts.length - 1];
        if (!last || last[1] !== q.buy || last[2] !== q.sell) s.pts.push([at, q.buy, q.sell]);
        s.seen = at;
      }
      for (const s of Object.values(h.series)) {
        const old = s.pts.filter((p) => p[0] < cutoff);
        if (old.length > 1) s.pts = [old[old.length - 1], ...s.pts.filter((p) => p[0] >= cutoff)];
      }
      h.updated = at;
      write(f, h);
    }
  }
}

async function fetchLogos(state) {
  const slugs = new Set(Object.values(state.sources).flatMap((s) => (s.quotes || []).map((q) => q.slug)));
  for (const slug of slugs) {
    const b = bankBySlug(slug);
    const f = path.join(DIR, "logos", slug + ".png");
    if (!b?.domain || fs.existsSync(f)) continue;
    try {
      const r = await fetch(`https://www.google.com/s2/favicons?domain=${b.domain}&sz=128`);
      if (!r.ok) continue;
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
    } catch (e) { console.log("logo", slug, e.message); }
  }
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
