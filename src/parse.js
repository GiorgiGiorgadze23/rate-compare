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
  const sm = text.match(/ეროვნული ბანკის ოფიციალური კურსი|official exchange rate[^\n]*/i);
  const start = sm ? sm.index : -1;
  if (start < 0) throw new Error("NBG: rates block not found");
  const em = text.slice(start).search(/კალკულატორზე გადასვლა|go to (the )?calculator|data export|მონაცემების ექსპორტი/i);
  let end = em < 0 ? -1 : start + em;
  if (end < 0) end = text.length;
  const lines = text.slice(start, end).split("\n").map((l) => l.trim()).filter(Boolean).slice(1);

  const off = lines[0] && lines[0].match(/^(\d+)\s+(.+?)\s+(\d+(?:[.,]\d+)?)$/);
  if (!off) throw new Error("NBG: official rate line not understood: " + lines[0]);
  const quantity = Number(off[1]);
  const official = { quantity, label: off[2], rate: toNum(off[3]) / quantity };

  // Channel headers sit between "ბანკი" and the first bank row.
  const channels = [];
  let i = 1;
  if (/^(ბანკი|bank)$/i.test(lines[i])) i++;
  // NBG sometimes renders the headers in English (Internet bank / Branch / Mobile bank, Buy / Sell).
  const isHeaderNoise = (l) => /^(ყიდვა|გაყიდვა|buy|sell)$/i.test(l);
  while (i < lines.length && !NUM.test(lines[i + 1] || "") && !DASH.test(lines[i + 1] || "")) {
    const l = lines[i];
    if (!isHeaderNoise(l)) {
      if (/ინტერნეტ|internet/i.test(l)) channels.push("i");
      else if (/ფილიალ|branch/i.test(l)) channels.push("f");
      else if (/მობაილ|mobile/i.test(l)) channels.push("m");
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

/**
 * Rows read from an exchange point's rate table ([code, buy, sell]) → per-unit rates for our currencies.
 * Sites quote some currencies per 100 or 1000 units (RUB, AMD…): the unit is inferred from the official
 * NBG rate. Rates that cannot be right next to the official one are treated as a site error and dropped.
 */
export function normaliseTable(rows, official, currencies, maxDev = 0.05) {
  const out = {}, dropped = [];
  for (const [code, b, s] of rows) {
    if (!currencies.includes(code) || out[code] || !(b > 0) || !(s > 0)) continue;
    const off = official[code];
    if (!off) continue;
    const q = 10 ** Math.round(Math.log10(((b + s) / 2) / off)); // 1, 10, 100, 1000…
    const buy = b / q, sell = s / q;
    // Plausible: both within 25% of the official rate, and the buy/sell pair around it (5% slack,
    // cash RUB/TRY can sit a little off). GBP 3.08/3.13 against an official 3.35 fails both.
    const near = (v) => Math.abs(v - off) / off <= 0.25; // cash RUB can be bought ~20% under the official rate
    if (!near(buy) || !near(sell) || sell < buy || buy > off * (1 + maxDev) || sell < off * (1 - maxDev)) { dropped.push(`${code} ${b}/${s}`); continue; }
    out[code] = [buy, sell];
  }
  return { rates: out, dropped };
}

const CODE_ALIAS = { RUR: "RUB" };
/**
 * Rate boards built from blocks of text instead of a table. Two layouts are understood:
 *   rico.ge:   "USD" / "1" / "2.5850" / "2.5890"                 (code, unit, buy, sell)
 *   valuto.ge: "USD / ამერიკული დოლარი" / "2.5880" / "ოფიციალური კურსი" / "2.5850" / "ყიდვა" / "2.5890" / "გაყიდვა"
 * Returns rows [code, buy, sell] per ONE unit when the unit is printed (otherwise as printed).
 */
export function parseRateText(text) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const head = /^(?:(\d+)\s+)?([A-Z]{3})(?:\s*\/.*)?$/, isNum = (s) => /^\d+(?:[.,]\d+)?$/.test(s);
  const rows = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(head);
    if (!m) continue;
    const code = CODE_ALIAS[m[2]] || m[2];
    let unit = m[1] ? Number(m[1]) : null;
    const block = [];
    for (let j = i + 1; j < Math.min(lines.length, i + 9) && !head.test(lines[j]); j++) block.push(lines[j]);
    let buy, sell;
    const bi = block.indexOf("ყიდვა"), si = block.indexOf("გაყიდვა");
    if (bi > 0 && si > 0 && isNum(block[bi - 1]) && isNum(block[si - 1])) { buy = block[bi - 1]; sell = block[si - 1]; }
    else {
      const nums = [];
      for (const l of block) { if (isNum(l)) nums.push(l); else break; }
      if (nums.length >= 3 && /^(1|10|100|1000)$/.test(nums[0])) { unit = Number(nums[0]); [buy, sell] = [nums[1], nums[2]]; }
      else if (nums.length >= 2) [buy, sell] = nums;
    }
    if (buy === undefined) continue;
    const q = unit || 1, n = (s) => Number(String(s).replace(",", ".")) / q;
    rows.push([code, n(buy), n(sell)]);
  }
  return rows;
}
