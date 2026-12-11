import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { parseNbgText, parseKursiText, parseBloombergText } from "../src/parse.js";
import { bankFor } from "../src/banks.js";

const fx = (n) => fs.readFileSync(new URL(`./fixtures/${n}`, import.meta.url), "utf8");

test("NBG table: official rate, channel order, rows", () => {
  const t = parseNbgText(fx("nbg-usd.txt"));
  assert.equal(t.official.rate, 2.5902);
  assert.deepEqual(t.channels, ["i", "f", "m"]);
  assert.equal(t.rows.length, 4);
  assert.deepEqual(t.rows[0], { bank: "ჰეშ ბანკი", quotes: { i: [2.589, 2.592], f: [2.589, 2.592], m: [2.589, 2.592] } });
  assert.deepEqual(t.rows[2].quotes.f, [2.537, 2.637]); // Liberty branch differs from online
  assert.equal(t.rows[3].quotes.i, null); // "—" means no rate
});

test("NBG table: per-unit normalisation for quantity 100", () => {
  const txt = fx("nbg-usd.txt").replace("1 აშშ დოლარი 2.5902", "100 რუსული რუბლი 3.1157");
  const t = parseNbgText(txt);
  assert.ok(Math.abs(t.official.rate - 0.031157) < 1e-9);
  assert.ok(Math.abs(t.rows[0].quotes.i[0] - 0.02589) < 1e-9);
});

test("NBG bank names map to short names and slugs", () => {
  assert.equal(bankFor("ხალიკ ბანკი საქართველო").slug, "halyk");
  assert.equal(bankFor("ხალიკ ბანკი საქართველო").name, "ხალიკ ბანკი");
  assert.ok(bankFor("ახალი ბანკი").slug.startsWith("b-"));
});

test("kursi.ge board", () => {
  assert.deepEqual(parseKursiText(fx("kursi.txt")), { USD: [2.5882, 2.5942], EUR: [2.81, 2.825], RUB: [0.0306, 0.0323] });
});

test("Bloomberg block on Liberty", () => {
  assert.deepEqual(parseBloombergText("ბლა\nBloomberg\nUSD\nყიდვა\n2.5720\nგაყიდვა\n2.6020"), { USD: [2.572, 2.602] });
});

test("parsers fail loudly on unexpected pages", () => {
  assert.throws(() => parseNbgText("404"));
  assert.throws(() => parseKursiText("NaN NaN"));
});

test("English bank names from NBG map to the same banks", () => {
  for (const [en, slug] of [["Hash Bank", "hashbank"], ["TBC Bank", "tbc"], ["Bank of Georgia", "bog"], ["Halyk Bank Georgia", "halyk"], ["Procredit bank", "procredit"], ["  cartu   bank ", "cartu"]]) {
    assert.equal(bankFor(en).slug, slug, en);
  }
  assert.equal(bankFor("Hash Bank").name, "ჰეშ ბანკი");
});

test("exchange tables: units inferred, wrong rows dropped", async () => {
  const { normaliseTable } = await import("../src/parse.js");
  const official = { USD: 2.5898, GBP: 3.3489, RUB: 0.031157, TRY: 0.0506 };
  const rows = [["USD", 2.585, 2.589], ["GBP", 3.08, 3.13], ["RUB", 2.93, 3.0], ["TRY", 0.0495, 0.052], ["AMD", 6.9, 7.1], ["USD", 9, 9]];
  const { rates, dropped } = normaliseTable(rows, official, ["USD", "GBP", "RUB", "TRY"]);
  assert.deepEqual(rates.USD, [2.585, 2.589]);
  assert.ok(Math.abs(rates.RUB[0] - 0.0293) < 1e-9); // per 100 → per 1
  assert.equal(rates.GBP, undefined); // 8% off the official rate: a site error
  assert.deepEqual(dropped, ["GBP 3.08/3.13"]);
});

test("exchange points are their own kind", async () => {
  const { kindOf } = await import("../src/banks.js");
  assert.equal(kindOf("kursi"), "exchange"); assert.equal(kindOf("girocredit"), "exchange"); assert.equal(kindOf("tbc"), "bank");
});

test("rate boards without a table: rico.ge and valuto.ge layouts", async () => {
  const { parseRateText, normaliseTable } = await import("../src/parse.js");
  const rico = parseRateText(fx("rico.txt"));
  assert.deepEqual(rico[0], ["USD", 2.585, 2.589]);
  assert.ok(Math.abs(rico.find((r) => r[0] === "RUB")[1] - 0.0291) < 1e-9); // unit 100 printed → per 1
  assert.ok(!rico.some((r) => r[0] === "EUR" && r[1] < 2)); // the USD-EUR cross row is not read as EUR
  const val = parseRateText(fx("valuto.txt"));
  assert.deepEqual(val.find((r) => r[0] === "USD"), ["USD", 2.585, 2.589]); // not the official 2.5880
  assert.deepEqual(val.find((r) => r[0] === "RUB"), ["RUB", 0.0256, 0.0314]); // RUR → RUB
  const { rates } = normaliseTable(val, { USD: 2.588, GBP: 3.3732, RUB: 0.0314 }, ["USD", "GBP", "RUB"]);
  assert.ok(rates.RUB && rates.GBP && rates.USD);
});

test("NBG table with English headers (as served on some loads)", () => {
  const en = fx("nbg-usd.txt").replace(/^ინტერნეტ ბანკი$/m, "Internet bank").replace(/^ფილიალი \(უნაღდო\)$/m, "Branch (non-cash)")
    .replace(/^მობაილ ბანკი$/m, "Mobile bank").replace(/^ყიდვა$/gm, "Buy").replace(/^გაყიდვა$/gm, "Sell").replace(/^ბანკი$/m, "Bank");
  const t = parseNbgText(en);
  assert.deepEqual(t.channels, ["i", "f", "m"]);
  assert.equal(t.rows.length, 4);
  const full = en.replace("ეროვნული ბანკის ოფიციალური კურსი", "Official exchange rate of the National Bank").replace("კალკულატორზე გადასვლა", "Go to calculator");
  assert.equal(parseNbgText(full).rows.length, 4);
});
