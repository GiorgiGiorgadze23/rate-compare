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
