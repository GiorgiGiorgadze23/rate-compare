// One full refresh: NBG official API, NBG commercial tables, kursi.ge, Bloomberg (via Liberty).
// Run by the server every 30 minutes; can also be run by hand: `npm run refresh`.
import { pathToFileURL } from "node:url";
import { saveRun, prune } from "./db.js";
import { bankFor } from "./banks.js";
import { launch, fetchOfficial, scrapeNbg, scrapeKursi, scrapeBloomberg } from "./scrape.js";

export const CURRENCIES = (process.env.CURRENCIES || "USD,EUR,GBP,RUB,TRY,CHF").split(",").map((s) => s.trim().toUpperCase());
export const CLIENT_TYPES = (process.env.CLIENT_TYPES || "individual,legal").split(",").map((s) => s.trim());

let running = null;
const log = (...a) => console.log(new Date().toISOString(), "[refresh]", ...a);

async function attempt(label, fn, tries = 2) {
  let err;
  for (let k = 0; k < tries; k++) {
    try { return await fn(); } catch (e) { err = e; log(`${label} failed (try ${k + 1}): ${e.message}`); }
  }
  throw err;
}

export function refresh() {
  if (running) return running; // never overlap two runs
  running = doRefresh().finally(() => { running = null; });
  return running;
}

async function doRefresh() {
  const at = new Date().toISOString();
  const summary = {};

  // 1. Official rates — plain JSON API, also used to verify the scraped tables.
  let official = null;
  try {
    official = (await attempt("official", fetchOfficial)).rates;
    const quotes = Object.entries(official).filter(([c]) => CURRENCIES.includes(c))
      .map(([currency, r]) => ({ bank: "ეროვნული ბანკი", slug: "nbg", currency, channel: "*", client_type: "*", buy: r, sell: r }));
    saveRun("official", at, quotes);
    summary.official = quotes.length;
  } catch (e) {
    saveRun("official", at, [], { ok: false, note: e.message });
  }

  const browser = await launch();
  try {
    // 2. NBG commercial tables: every currency × client type.
    const quotes = [];
    const failed = [];
    for (const type of CLIENT_TYPES) {
      for (const currency of CURRENCIES) {
        try {
          const t = await attempt(`nbg ${currency}/${type}`, () => scrapeNbg(browser, currency, type, official));
          for (const row of t.rows) {
            const b = bankFor(row.bank);
            for (const [channel, q] of Object.entries(row.quotes)) {
              if (q) quotes.push({ bank: b.name, slug: b.slug, currency, channel, client_type: type, buy: q[0], sell: q[1] });
            }
          }
        } catch (e) {
          failed.push(`${currency}/${type}: ${e.message}`);
        }
      }
    }
    saveRun("nbg", at, quotes, { ok: quotes.length > 0, note: failed.join("; ") || null });
    summary.nbg = { quotes: quotes.length, failed };

    // 3. Kursi.ge's own board (one rate for everyone, online).
    try {
      const k = await attempt("kursi", () => scrapeKursi(browser));
      const kq = Object.entries(k).map(([currency, [buy, sell]]) => ({ bank: "Kursi.ge", slug: "kursi", currency, channel: "*", client_type: "*", buy, sell }));
      saveRun("kursi", at, kq);
      summary.kursi = kq.length;
    } catch (e) {
      saveRun("kursi", at, [], { ok: false, note: e.message });
    }

    // 4. Bloomberg USD/GEL as published on libertybank.ge (bloomberg.com blocks automated reading).
    try {
      const bl = await attempt("bloomberg", () => scrapeBloomberg(browser));
      const bq = Object.entries(bl).map(([currency, [buy, sell]]) => ({ bank: "Bloomberg", slug: "bloomberg", currency, channel: "*", client_type: "*", buy, sell }));
      saveRun("bloomberg", at, bq);
      summary.bloomberg = bq.length;
    } catch (e) {
      saveRun("bloomberg", at, [], { ok: false, note: e.message });
    }
  } finally {
    await browser.close();
  }
  prune();
  log("done", JSON.stringify(summary));
  return summary;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  refresh().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
}
