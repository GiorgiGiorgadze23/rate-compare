import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeSource } from "../src/merge.js";

const q = (currency, client_type, buy, extra = {}) => ({ bank: "B", slug: "b", currency, channel: "i", client_type, buy, sell: buy + 0.01, ...extra });

test("a failed NBG table keeps its last good quotes", () => {
  const prev = { at: "T1", ok: true, quotes: [q("USD", "individual", 2.58, { at: "T1" }), q("EUR", "individual", 2.8, { at: "T1" })] };
  const r = { ok: true, done: ["EUR/individual"], note: "USD/individual: timeout", quotes: [q("EUR", "individual", 2.81)] };
  const m = mergeSource(prev, r, "T2");
  const usd = m.quotes.find((x) => x.currency === "USD"), eur = m.quotes.find((x) => x.currency === "EUR");
  assert.equal(usd.buy, 2.58); assert.equal(usd.at, "T1"); // kept, with its own time
  assert.equal(eur.buy, 2.81); assert.equal(eur.at, "T2");
  assert.equal(m.quotes.length, 2);
});

test("a source that failed entirely keeps everything and is marked failed", () => {
  const prev = { at: "T1", ok: true, quotes: [q("USD", "*", 2.58)] };
  const m = mergeSource(prev, { ok: false, quotes: [], note: "x" }, "T2");
  assert.equal(m.ok, false); assert.equal(m.lastTry, "T2"); assert.equal(m.quotes.length, 1);
});

test("a bank with NBG channel rates is not listed again from its own site", async () => {
  const { dropDuplicates } = await import("../src/merge.js");
  const rows = [
    ...["i", "m", "f"].map((channel) => ({ slug: "rico", currency: "USD", channel, client_type: "individual", buy: 2.585, sell: 2.589 })),
    { slug: "rico", currency: "USD", channel: "*", client_type: "*", buy: 2.585, sell: 2.589 },
    { slug: "rico", currency: "EUR", channel: "f", client_type: "individual", buy: 2.79, sell: 2.81 },
    { slug: "rico", currency: "EUR", channel: "*", client_type: "*", buy: 2.79, sell: 2.80 },
    { slug: "rico", currency: "CHF", channel: "*", buy: 2.97, sell: 3.01 },
  ];
  const out = dropDuplicates(rows);
  assert.equal(out.length, 6); // USD: NBG covers all channels → site row dropped; EUR: only branch → site row kept
  assert.ok(out.some((r) => r.currency === "CHF" && r.channel === "*")); // only the site has CHF: kept
});
