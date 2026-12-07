// Pure parsers for the visible text of the source pages. Kept separate from the
// browser code so they can be tested against saved page text (tests/fixtures).

const NUM = /^\d+(?:[.,]\d+)?$/;
const DASH = /^[—–-]$/;
const toNum = (s) => Number(String(s).replace(",", "."));

/**
 * nbg.gov.ge/currency-rates — the block that starts at
 * "ეროვნული ბანკის ოფიციალური კურსი" and ends at "კალკულატორზე გადასვლა".
 * Returns { official: {quantity, rate, label}, channels: ["i","f","m"], rows: [{bank, quotes:{i:[buy,sell]|null,...}}] }
 * Rates are returned per ONE unit of currency (divided by the official quantity, e.g. 100 RUB).
 */
export function parseNbgText(text) {
  const start = text.indexOf("ეროვნული ბანკის ოფიციალური კურსი");
  if (start < 0) throw new Error("NBG: rates block not found");
  let end = text.indexOf("კალკულატორზე გადასვლა", start);
  if (end < 0) end = text.length;
  const lines = text.slice(start, end).split("\n").map((l) => l.trim()).filter(Boolean).slice(1);

  const off = lines[0] && lines[0].match(/^(\d+)\s+(.+?)\s+(\d+(?:[.,]\d+)?)$/);
  if (!off) throw new Error("NBG: official rate line not understood: " + lines[0]);
  const quantity = Number(off[1]);
  const official = { quantity, label: off[2], rate: toNum(off[3]) / quantity };

  // Channel headers sit between "ბანკი" and the first bank row.
  const channels = [];
  let i = 1;
  if (lines[i] === "ბანკი") i++;
  const isHeaderNoise = (l) => l === "ყიდვა" || l === "გაყიდვა";
  while (i < lines.length && !NUM.test(lines[i + 1] || "") && !DASH.test(lines[i + 1] || "")) {
    const l = lines[i];
    if (!isHeaderNoise(l)) {
      if (l.includes("ინტერნეტ")) channels.push("i");
      else if (l.includes("ფილიალ")) channels.push("f");
      else if (l.includes("მობაილ")) channels.push("m");
      else break; // first bank name with header-like look — stop
    }
    i++;
  }
  if (!channels.length) throw new Error("NBG: channel headers not found");

  const rows = [];
  while (i < lines.length) {
    const bank = lines[i++];
    if (NUM.test(bank) || DASH.test(bank)) continue;
    const vals = lines.slice(i, i + channels.length * 2);
    if (vals.length < channels.length * 2 || !vals.every((v) => NUM.test(v) || DASH.test(v))) break;
    i += channels.length * 2;
    const quotes = {};
    channels.forEach((ch, k) => {
      const b = vals[k * 2], s = vals[k * 2 + 1];
      quotes[ch] = NUM.test(b) && NUM.test(s) ? [toNum(b) / quantity, toNum(s) / quantity] : null;
    });
    rows.push({ bank, quotes });
  }
  if (!rows.length) throw new Error("NBG: no bank rows parsed");
  return { official, channels, rows };
}

const SYMBOLS = { "$": "USD", "€": "EUR", "£": "GBP", "¥": "CNY", "₽": "RUB", "₺": "TRY" };

/** kursi.ge — Kursi.ge's own board: "$ ₾ ყიდვა 2.5882 გაყიდვა 2.5942 € ₾ ..." */
export function parseKursiText(text) {
  const out = {};
  const re = /([$€£¥₽₺])\s*₾\s*ყიდვა\s*(\d+(?:[.,]\d+)?)\s*გაყიდვა\s*(\d+(?:[.,]\d+)?)/g;
  for (const m of text.matchAll(re)) out[SYMBOLS[m[1]]] = [toNum(m[2]), toNum(m[3])];
  if (!Object.keys(out).length) throw new Error("kursi.ge: rate board not found");
  return out;
}

/** libertybank.ge — the "Bloomberg" USD block: two numbers after the word Bloomberg. */
export function parseBloombergText(text) {
  const m = text.match(/Bloomberg[\s\S]{0,300}?(\d\.\d{3,4})[\s\S]{0,120}?(\d\.\d{3,4})/i);
  if (!m) throw new Error("Bloomberg block not found");
  const [a, b] = [toNum(m[1]), toNum(m[2])];
  return { USD: [Math.min(a, b), Math.max(a, b)] };
}
