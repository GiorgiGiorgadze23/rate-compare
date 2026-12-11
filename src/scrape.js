// Browser side: open each source in headless Chromium and hand its visible text to the parsers.
import { chromium } from "playwright";
import { parseNbgText, parseKursiText, parseBloombergText, parseRateText } from "./parse.js";

export const NBG_URL = "https://nbg.gov.ge/currency-rates";
export const NBG_OFFICIAL_API = "https://nbg.gov.ge/gw/api/ct/monetarypolicy/currencies/ka/json";
export const KURSI_URL = "https://kursi.ge/ka";
export const LIBERTY_URL = "https://libertybank.ge/ka/";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch() {
  return chromium.launch({ headless: true, args: ["--no-sandbox"] });
}

// One shared context per browser: cached scripts make every later page load much faster.
const contexts = new WeakMap();
export async function newPage(browser) {
  if (!contexts.has(browser)) contexts.set(browser, await browser.newContext({ locale: "ka-GE", timezoneId: "Asia/Tbilisi", viewport: { width: 1366, height: 900 } }));
  const page = await contexts.get(browser).newPage();
  page.setDefaultTimeout(45000);
  return page;
}

// Click the element whose own text is exactly `text`, preferring visible ones.
// Same approach that was verified by hand on nbg.gov.ge.
async function clickText(page, text) {
  const ok = await page.evaluate((t) => {
    const leaves = [...document.querySelectorAll("span,div,li,button,p,a,label")]
      .filter((e) => e.children.length === 0 && e.textContent.trim() === t);
    const el = leaves.find((e) => e.offsetParent !== null) || leaves[0];
    if (!el) return false;
    (el.closest("button,label") || el).click();
    return true;
  }, text);
  if (!ok) throw new Error(`NBG: control "${text}" not found`);
  await sleep(500);
}

const tableText = (page) => page.evaluate(() => document.body.innerText);

/** Official NBG rates straight from the NBG JSON API (no browser needed). Per 1 unit. */
export async function fetchOfficial() {
  const res = await fetch(NBG_OFFICIAL_API, { headers: { accept: "application/json" } });
  if (!res.ok) throw new Error("NBG official API " + res.status);
  const [day] = await res.json();
  const out = {};
  for (const c of day.currencies) out[c.code] = c.rate / c.quantity;
  return { date: day.date, rates: out };
}

/**
 * One NBG table: a currency for one client type.
 * clientType: "individual" (ფიზიკური პირი, the page default) or "legal" (იურიდიული პირი).
 */
export async function scrapeNbg(browser, currency, clientType, officialRates) {
  const page = await newPage(browser);
  try {
    // NBG can be slow from abroad: start as soon as the response arrives, then wait for the table itself.
    await page.goto(NBG_URL, { waitUntil: "commit", timeout: 60000 });
    await page.getByText(/ეროვნული ბანკის ოფიციალური კურსი|official exchange rate/i).first().waitFor({ timeout: 75000 });
    for (let t = 0; t < 30; t++) { // wait until bank rows are drawn
      try { parseNbgText(await tableText(page)); break; } catch { await sleep(500); }
    }

    if (clientType === "legal") {
      await clickText(page, "ფიზიკური პირი");
      await clickText(page, "იურიდიული პირი");
    }
    if (currency === "USD" || currency === "EUR") {
      await clickText(page, currency);
    } else {
      await clickText(page, "სხვა");
      await clickText(page, currency);
    }
    if (currency !== "USD" || clientType !== "individual") await clickText(page, "გაფილტვრა");

    // Wait until the redrawn table parses AND its official rate matches the NBG API for this
    // currency — otherwise the filter has not switched yet and we'd store another currency's rates.
    const expect = officialRates?.[currency];
    let lastErr = new Error("NBG: table did not load");
    for (let t = 0; t < 40; t++) {
      await sleep(500);
      try {
        const p = parseNbgText(await tableText(page));
        if (!expect || Math.abs(p.official.rate - expect) / expect <= 0.002) return p;
        lastErr = new Error(`NBG: table shows official ${p.official.rate}, expected ${currency} ${expect}`);
      } catch (e) { lastErr = e; }
    }
    const txt = await tableText(page);
    const i = txt.search(/ეროვნული ბანკის ოფიციალური კურსი|official exchange rate/i);
    lastErr.message += ` | page: ${JSON.stringify(txt.slice(Math.max(0, i), Math.max(0, i) + 260))}`;
    throw lastErr;
  } finally {
    await page.close();
  }
}

export async function scrapeKursi(browser) {
  const page = await newPage(browser);
  try {
    await page.goto(KURSI_URL, { waitUntil: "domcontentloaded" });
    for (let t = 0; t < 20; t++) {
      const txt = await page.evaluate(() => document.body.innerText);
      try { return parseKursiText(txt); } catch { await sleep(500); }
    }
    return parseKursiText(await page.evaluate(() => document.body.innerText));
  } finally {
    await page.close();
  }
}

export async function scrapeBloomberg(browser) {
  const page = await newPage(browser);
  try {
    await page.goto(LIBERTY_URL, { waitUntil: "domcontentloaded" });
    for (let t = 0; t < 20; t++) {
      try { return parseBloombergText(await page.evaluate(() => document.body.innerText)); } catch { await sleep(500); }
    }
    return parseBloombergText(await page.evaluate(() => document.body.innerText));
  } finally {
    await page.close();
  }
}

/** Exchange point site with a plain HTML table: rows of currency code + buy + sell. */
export async function scrapeRateTable(browser, url) {
  const page = await newPage(browser);
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
    for (let t = 0; t < 20; t++) {
      const rows = await page.evaluate(() => {
        const num = (s) => /^\d+([.,]\d+)?$/.test(s) ? Number(s.replace(",", ".")) : null;
        const out = [];
        for (const tr of document.querySelectorAll("tr")) {
          const cells = [...tr.cells].map((c) => c.innerText.trim());
          const code = (cells.join(" ").match(/\b([A-Z]{3})\b/) || [])[1];
          const nums = cells.map(num).filter((v) => v !== null);
          if (code && nums.length >= 2) out.push([code, nums[0], nums[1]]);
        }
        return out;
      });
      if (rows.length) return rows;
      const fromText = parseRateText(await page.evaluate(() => document.body.innerText)); // boards built from divs
      if (fromText.length) return fromText;
      await sleep(500);
    }
    throw new Error("rate table not found");
  } finally {
    await page.close();
  }
}
