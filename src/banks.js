// Bank names as NBG prints them → short display name, stable slug and website (for the logo).
const BANKS = [
  ["ჰეშ ბანკი", "hashbank", "hashbank.ge"],
  ["ტერაბანკი", "terabank", "terabank.ge"],
  ["სილქ ბანკი", "silkbank", "silkbank.ge"],
  ["კრედო ბანკი", "credo", "credobank.ge"],
  ["ზირაათბანკი", "ziraat", "ziraatbank.ge"],
  ["ხალიკ ბანკი", "halyk", "halykbank.ge", ["ხალიკ ბანკი საქართველო"]],
  ["იშ ბანკი", "isbank", "isbank.ge"],
  ["ქართუ ბანკი", "cartu", "cartubank.ge"],
  ["პაშა ბანკი", "pasha", "pashabank.ge", ["პაშა ბანკი საქართველო"]],
  ["თიბისი ბანკი", "tbc", "tbcbank.ge"],
  ["ლიბერთი ბანკი", "liberty", "libertybank.ge"],
  ["ბაზისბანკი", "basis", "bb.ge"],
  ["საქართველოს ბანკი", "bog", "bankofgeorgia.ge"],
  ["პროკრედიტ ბანკი", "procredit", "procreditbank.ge"],
  ["მიკრობანკი კრისტალი", "crystal", "crystal.ge"],
  ["Kursi.ge", "kursi", "kursi.ge"],
];

const byName = new Map();
const bySlug = new Map();
for (const [name, slug, domain, aliases = []] of BANKS) {
  const b = { name, slug, domain };
  bySlug.set(slug, b);
  for (const n of [name, ...aliases]) byName.set(n, b);
}

export function bankFor(rawName) {
  const name = rawName.trim();
  if (byName.has(name)) return byName.get(name);
  // Unknown bank (NBG added one): keep its name, derive a slug.
  const slug = "b-" + [...name].map((c) => c.codePointAt(0).toString(36)).join("").slice(0, 24);
  const b = { name, slug, domain: null };
  byName.set(name, b);
  bySlug.set(slug, b);
  return b;
}

export const bankBySlug = (slug) => bySlug.get(slug) || null;
