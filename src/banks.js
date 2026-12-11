// Bank names as NBG prints them → short display name, stable slug and website (for the logo).
// Exchange points (not banks) are listed in EXCHANGES and marked kind "exchange".
const BANKS = [
  ["ჰეშ ბანკი", "hashbank", "hashbank.ge", ["Hash Bank", "HashBank"]],
  ["ტერაბანკი", "terabank", "terabank.ge", ["Terabank", "Tera Bank"]],
  ["სილქ ბანკი", "silkbank", "silkbank.ge", ["Silk Bank", "Silkbank"]],
  ["კრედო ბანკი", "credo", "credobank.ge", ["Credo Bank"]],
  ["ზირაათბანკი", "ziraat", "ziraatbank.ge", ["Ziraatbank", "Ziraat Bank"]],
  ["ხალიკ ბანკი", "halyk", "halykbank.ge", ["ხალიკ ბანკი საქართველო", "Halyk Bank Georgia", "Halyk Bank"]],
  ["იშ ბანკი", "isbank", "isbank.ge", ["Is Bank", "Isbank", "Isbank Georgia"]],
  ["ქართუ ბანკი", "cartu", "cartubank.ge", ["Cartu Bank"]],
  ["პაშა ბანკი", "pasha", "pashabank.ge", ["პაშა ბანკი საქართველო", "Pasha Bank Georgia", "Pasha Bank"]],
  ["თიბისი ბანკი", "tbc", "tbcbank.ge", ["TBC Bank"]],
  ["ლიბერთი ბანკი", "liberty", "libertybank.ge", ["Liberty Bank"]],
  ["ბაზისბანკი", "basis", "bb.ge", ["Basisbank", "Basis Bank"]],
  ["საქართველოს ბანკი", "bog", "bankofgeorgia.ge", ["Bank of Georgia"]],
  ["პროკრედიტ ბანკი", "procredit", "procreditbank.ge", ["Procredit bank", "ProCredit Bank"]],
  ["მიკრობანკი კრისტალი", "crystal", "crystal.ge", ["Microbank Crystal", "Crystal"]],
  ["რიკო ექსპრესი", "rico", "rico.ge", ["Rico Express", "Rico"]],
];
const EXCHANGES = [
  ["Kursi.ge", "kursi", "kursi.ge"],
  ["GoaCredit", "goacredit", "goacredit.ge", ["გოაკრედიტი"]],
  ["GiroCredit", "girocredit", "girocredit.ge", ["გიროკრედიტი"]],
  ["Valuto", "valuto", "valuto.ge", ["ვალუტო"]],
];

// NBG sometimes prints names in English (e.g. on the first, unfiltered table), so both are listed.
const norm = (s) => s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
const byName = new Map();
const bySlug = new Map();
for (const [kind, list] of [["bank", BANKS], ["exchange", EXCHANGES]]) for (const [name, slug, domain, aliases = []] of list) {
  const b = { name, slug, domain, kind };
  bySlug.set(slug, b);
  for (const n of [name, ...aliases]) byName.set(norm(n), b);
}

export function bankFor(rawName) {
  const name = rawName.trim();
  if (byName.has(norm(name))) return byName.get(norm(name));
  // Unknown bank (NBG added one): keep its name, derive a slug.
  const slug = "b-" + [...name].map((c) => c.codePointAt(0).toString(36)).join("").slice(0, 24);
  const b = { name, slug, domain: null };
  byName.set(norm(name), b);
  bySlug.set(slug, b);
  return b;
}

export const bankBySlug = (slug) => bySlug.get(slug) || null;
export const kindOf = (slug) => bySlug.get(slug)?.kind || "bank";
