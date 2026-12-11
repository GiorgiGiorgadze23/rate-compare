// One full refresh: NBG official API, NBG commercial tables, kursi.ge, Bloomberg (via Liberty).
// collect() only reads the sources; refresh() also stores the result in SQLite (server mode).
// Static mode (GitHub Pages) uses collect() from src/static.js instead.
import { pathToFileURL } from "node:url";
import { bankFor } from "./banks.js";
import { launch, fetchOfficial, scrapeNbg, scrapeKursi, scrapeBloomberg, scrapeRateTable } from "./scrape.js";
import { normaliseTable } from "./parse.js";

// Exchange points with a plain rate table on their site (one rate, for everyone).
export const EXCHANGE_SITES = [
  { slug: "goacredit", name: "GoaCredit", url: "https://goacredit.ge/" },
  { slug: "girocredit", name: "GiroCredit", url: "https://girocredit.ge/web/" },
  { slug: "valuto", name: "Valuto", url: "https://valuto.ge/valutis-konvertacia/" },
  // Rico Express is on the NBG list too, but publishes no rates there; its own site has them.
  { slug: "rico", name: "რიკო ექსპრესი", url: "https://www.rico.ge/" },
];

export const CURRENCIES = (process.env.CURRENCIES || "USD,EUR,GBP,RUB,TRY,CHF").split(",").map((s) => s.trim().toUpperCase());
// Individuals only; set CLIENT_TYPES="individual,legal" to add companies.
export const CLIENT_TYPES = (process.env.CLIENT_TYPES || "individual").split(",").map((s) => s.trim());

const log = (...a) => console.log(new Date().toISOString(), "[refresh]", ...a);

async function attempt(label, fn, tries = 2) {
  let err;
  for (let k = 0; k < tries; k++) {
    try { return await fn(); } catch (e) { err = e; log(`${label} failed (try ${k + 1}): ${e.message}`); }
  }
  throw err;
}

/** Read every source. Returns { at, results: { source: { ok, quotes, note } } }. Never throws for one source. */
export async function collect() {
  const at = new Date().toISOString();
  const results = {};
  const fail = (e) => ({ ok: false, quotes: [], note: e.message });

  // 1. Official rates — plain JSON API, also used to verify the scraped tables.
  let official = null;
  try {
    official = (await attempt("official", fetchOfficial)).rates;
    results.official = { ok: true, note: null, quotes: Object.entries(official).filter(([c]) => CURRENCIES.includes(c))
      .map(([currency, r]) => ({ bank: "ეროვნული ბანკი", slug: "nbg", currency, channel: "*", client_type: "*", buy: r, sell: r })) };
  } catch (e) { results.official = fail(e); }

  const browser = await launch();
  try {
    // 2. NBG commercial tables: every currency × client type.
    const quotes = [], failed = [], done = [];
    // Time budget for NBG, so a slow day cannot push the whole run past its limit (tables not read keep their last good rates).
    const deadline = Date.now() + Number(process.env.NBG_BUDGET_MIN || 9) * 60e3;
    for (const type of CLIENT_TYPES) {
      for (const currency of CURRENCIES) {
        if (Date.now() > deadline) { failed.push(`${currency}/${type}: skipped, NBG time budget used up`); continue; }
        try {
          const t = await attempt(`nbg ${currency}/${type}`, () => scrapeNbg(browser, currency, type, official));
          for (const row of t.rows) {
            const b = bankFor(row.bank);
            for (const [channel, q] of Object.entries(row.quotes)) {
              if (q) quotes.push({ bank: b.name, slug: b.slug, currency, channel, client_type: type, buy: q[0], sell: q[1] });
            }
          }
          done.push(`${currency}/${type}`);
        } catch (e) {
          failed.push(`${currency}/${type}: ${e.message}`);
          // NBG not answering at all: stop for this run (last good rates are kept) instead of
          // spending ~2 minutes on every remaining table.
          if (/Timeout/.test(e.message) && failed.filter((f) => /Timeout/.test(f)).length >= 2 && !done.length) break;
        }
      }
    }
    results.nbg = { ok: quotes.length > 0, quotes, done, note: failed.join("; ") || null };

    // 3. Kursi.ge's own board (one rate for everyone, online).
    try {
      const k = await attempt("kursi", () => scrapeKursi(browser));
      results.kursi = { ok: true, note: null, quotes: Object.entries(k).map(([currency, [buy, sell]]) =>
        ({ bank: "Kursi.ge", slug: "kursi", currency, channel: "*", client_type: "*", buy, sell })) };
    } catch (e) { results.kursi = fail(e); }

    // 3b. Other exchange points (rate tables on their sites).
    for (const x of EXCHANGE_SITES) {
      try {
        if (!official) throw new Error("no official rates to check units against");
        const rows = await attempt(x.slug, () => scrapeRateTable(browser, x.url));
        const { rates, dropped } = normaliseTable(rows, official, CURRENCIES);
        if (!Object.keys(rates).length) throw new Error("no usable rates" + (dropped.length ? `; dropped ${dropped.join(", ")}` : ""));
        results[x.slug] = { ok: true, note: dropped.length ? `dropped (far from official): ${dropped.join(", ")}` : null,
          quotes: Object.entries(rates).map(([currency, [buy, sell]]) => ({ bank: x.name, slug: x.slug, currency, channel: "*", client_type: "*", buy, sell })) };
      } catch (e) { results[x.slug] = fail(e); }
    }

    // 4. Bloomberg USD/GEL as published on libertybank.ge (bloomberg.com blocks automated reading).
    try {
      const bl = await attempt("bloomberg", () => scrapeBloomberg(browser));
      results.bloomberg = { ok: true, note: null, quotes: Object.entries(bl).map(([currency, [buy, sell]]) =>
        ({ bank: "Bloomberg", slug: "bloomberg", currency, channel: "*", client_type: "*", buy, sell })) };
    } catch (e) { results.bloomberg = fail(e); }
  } finally {
    await browser.close();
  }
  log("collected", JSON.stringify(Object.fromEntries(Object.entries(results).map(([k, v]) => [k, v.ok ? v.quotes.length : "FAILED: " + v.note]))));
  return { at, results };
}

let running = null;
export function refresh() {
  if (running) return running; // never overlap two runs
  running = (async () => {
    const { saveRun, prune, db } = await import("./db.js");
    const { at, results } = await collect();
    // A failed NBG table keeps its last good quotes instead of disappearing.
    const r = results.nbg;
    const prev = db.prepare("SELECT id FROM runs WHERE source='nbg' AND ok=1 ORDER BY id DESC LIMIT 1").get();
    if (r.ok && r.done && prev) {
      const got = new Set(r.done);
      r.quotes.push(...db.prepare("SELECT bank, slug, currency, channel, client_type, buy, sell FROM quotes WHERE run_id=?").all(prev.id)
        .filter((q) => !got.has(`${q.currency}/${q.client_type}`)));
    }
    for (const [source, r] of Object.entries(results)) saveRun(source, at, r.quotes, { ok: r.ok, note: r.note });
    prune();
  })().finally(() => { running = null; });
  return running;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  refresh().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
}
