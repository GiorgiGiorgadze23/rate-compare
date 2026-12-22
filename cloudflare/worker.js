// Cloudflare Worker for rate-compare.
//  1. Every 30 minutes it starts the GitHub refresh (GitHub's own schedule is unreliable for this repo).
//  2. Email alerts: people ask to be told when a rate reaches their limit; every 30 minutes the Worker
//     checks the latest published rates and emails those whose limit was reached (once, then the alert ends).
//
// Setup (Cloudflare dashboard → Workers & Pages → this Worker): see cloudflare/README.md.
//   Secret   GITHUB_TOKEN   fine-grained token, only this repo, "Actions: Read and write"
//   Secret   RESEND_KEY     API key from resend.com (sending domain verified there)
//   Variable MAIL_FROM      e.g.  საუკეთესო კურსი <alerts@your-domain.ge>
//   Variable SITE_URL       e.g.  https://your-domain.ge   (no trailing slash)
//   KV       ALERTS         a KV namespace bound under this name
//   Cron     */30 * * * *
//
// Opening the Worker's URL shows the last refresh run and the last cron result (handy to check it is alive).

const REPO = "GiorgiGiorgadze23/rate-compare";
const WORKFLOW = "refresh.yml";
export const CURRENCIES = ["USD", "EUR", "GBP", "RUB", "TRY", "CHF"];
const MAX_PER_EMAIL = 5;
const PENDING_TTL = 24 * 3600;           // a confirmation link works for 24 hours
const IP_LIMIT = 20;                     // requests per IP per hour

/* ---------- pure helpers (unit-tested in tests/worker.test.js) ---------- */

export function validateAlert(b) {
  const email = String(b?.email || "").trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return { error: "ელფოსტის მისამართი არასწორია" };
  const dir = b?.dir === "sell" ? "sell" : b?.dir === "buy" ? "buy" : null;
  if (!dir) return { error: "მიმართულება არასწორია" };
  const cur = String(b?.cur || "").toUpperCase();
  if (!CURRENCIES.includes(cur)) return { error: "ვალუტა არასწორია" };
  const val = Number(b?.val);
  if (!(val > 0 && val < 1000)) return { error: "კურსი არასწორია" };
  return { alert: { email, dir, cur, val: Math.round(val * 10000) / 10000 } };
}

// Same rule as the page: internet-banking rates plus exchangers' single rate ("*").
// Buying a currency → you pay the bank's "sell" rate, lower is better; selling → its "buy" rate, higher is better.
export function bestFor(latest, a) {
  const key = a.dir === "buy" ? "sell" : "buy";
  const rows = (latest?.rates || []).filter(r => r.currency === a.cur && (r.channel === "i" || r.channel === "*") && r[key] > 0);
  if (!rows.length) return null;
  rows.sort((x, y) => (a.dir === "buy" ? x[key] - y[key] : y[key] - x[key]));
  return { bank: rows[0].bank, rate: rows[0][key] };
}

export function isHit(a, best) {
  return !!best && (a.dir === "buy" ? best.rate <= a.val : best.rate >= a.val);
}

const fr = n => Number(n).toFixed(4);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const dirWord = a => (a.dir === "buy" ? "ყიდვა" : "გაყიდვა");
const cond = a => `${a.dir === "buy" ? "≤" : "≥"} ${fr(a.val)} ₾`;

export function hitEmail(a, best, site) {
  const subject = `${a.cur}: კურსმა თქვენს ზღვარს მიაღწია — ${fr(best.rate)} ₾`;
  const text = `${dirWord(a)} ${a.cur}, თქვენი ზღვარი ${cond(a)}.\n` +
    `ახლა საუკეთესოა ${best.bank}: ${fr(best.rate)} ₾.\n\n` +
    `ყველა კურსი: ${site}/\n\nეს შეტყობინება ერთჯერადი იყო. ახალი ზღვრის დასაყენებლად: ${site}/#alerts`;
  const html = `<p><b>${dirWord(a)} ${esc(a.cur)}</b>, თქვენი ზღვარი ${esc(cond(a))}.</p>` +
    `<p>ახლა საუკეთესოა <b>${esc(best.bank)}</b>: <b>${fr(best.rate)} ₾</b>.</p>` +
    `<p><a href="${esc(site)}/">ყველა კურსის ნახვა</a></p>` +
    `<p style="color:#666;font-size:13px">ეს შეტყობინება ერთჯერადი იყო. ახალი ზღვრის დასაყენებლად: <a href="${esc(site)}/#alerts">${esc(site)}/#alerts</a></p>`;
  return { subject, text, html };
}

export function confirmEmail(a, link) {
  const subject = `დაადასტურეთ შეტყობინება: ${dirWord(a)} ${a.cur} ${cond(a)}`;
  const text = `ვიღაცამ (ალბათ თქვენ) მოითხოვა შეტყობინება: ${dirWord(a)} ${a.cur}, როცა კურსი ${cond(a)}.\n\n` +
    `დასადასტურებლად გახსენით: ${link}\n\nთუ ეს თქვენ არ ყოფილხართ, უბრალოდ ნუ დააჭერთ — არაფერი გამოგეგზავნებათ.`;
  const html = `<p>ვიღაცამ (ალბათ თქვენ) მოითხოვა შეტყობინება: <b>${dirWord(a)} ${esc(a.cur)}</b>, როცა კურსი ${esc(cond(a))}.</p>` +
    `<p><a href="${esc(link)}" style="display:inline-block;padding:10px 18px;background:#0f1012;color:#fff;border-radius:10px;text-decoration:none">დადასტურება</a></p>` +
    `<p style="color:#666;font-size:13px">თუ ეს თქვენ არ ყოფილხართ, უბრალოდ ნუ დააჭერთ — არაფერი გამოგეგზავნებათ.</p>`;
  return { subject, text, html };
}

/* ---------- plumbing ---------- */

const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type" };
const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json; charset=utf-8", ...CORS } });
const page = (title, body, site) => new Response(
  `<!doctype html><html lang="ka"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>` +
  `<body style="font-family:system-ui,sans-serif;max-width:520px;margin:12vh auto;padding:0 20px;line-height:1.5"><h1 style="font-size:22px">${esc(title)}</h1><p>${body}</p>` +
  `<p><a href="${esc(site)}/">← საიტზე დაბრუნება</a></p></body></html>`,
  { headers: { "content-type": "text/html; charset=utf-8" } });
const token = () => [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, "0")).join("");
const site = env => (env.SITE_URL || "https://giorgigiorgadze23.github.io/rate-compare").replace(/\/$/, "");

async function sendMail(env, to, m) {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject: m.subject, html: m.html, text: m.text }),
  });
  if (!r.ok) throw new Error(`Resend answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
}

async function triggerRefresh(env) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      accept: "application/vnd.github+json",
      "user-agent": "rate-compare-cron",
      "x-github-api-version": "2022-11-28",
    },
    body: JSON.stringify({ ref: "main" }),
  });
  if (r.status !== 204) throw new Error(`GitHub answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
}

// All active alerts live in KV metadata, so one list call reads them all (no per-alert reads).
async function listAlerts(env) {
  const out = [];
  let cursor;
  do {
    const page = await env.ALERTS.list({ prefix: "alert:", cursor });
    for (const k of page.keys) if (k.metadata) out.push({ key: k.name, ...k.metadata });
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  return out;
}

export async function checkAlerts(env, latest) {
  const alerts = await listAlerts(env);
  let sent = 0;
  for (const a of alerts) {
    const best = bestFor(latest, a);
    if (!isHit(a, best)) continue;
    await sendMail(env, a.email, hitEmail(a, best, site(env)));
    await env.ALERTS.delete(a.key);            // one-shot: the alert ends once it has been sent
    sent++;
  }
  return { alerts: alerts.length, sent };
}

async function overIpLimit(env, req) {
  const ip = req.headers.get("cf-connecting-ip") || "?";
  const k = `ip:${ip}:${Math.floor(Date.now() / 3600e3)}`;
  const n = Number(await env.ALERTS.get(k)) || 0;
  if (n >= IP_LIMIT) return true;
  await env.ALERTS.put(k, String(n + 1), { expirationTtl: 7200 });
  return false;
}

async function subscribe(req, env, url) {
  if (await overIpLimit(env, req)) return json({ error: "ძალიან ბევრი მოთხოვნა. სცადეთ ერთ საათში." }, 429);
  let body;
  try { body = await req.json(); } catch { return json({ error: "მოთხოვნა არასწორია" }, 400); }
  const v = validateAlert(body);
  if (v.error) return json({ error: v.error }, 400);
  const mine = (await listAlerts(env)).filter(x => x.email === v.alert.email);
  if (mine.length >= MAX_PER_EMAIL) return json({ error: `ერთ მისამართზე მაქსიმუმ ${MAX_PER_EMAIL} შეტყობინებაა.` }, 400);
  const t = token();
  await env.ALERTS.put(`pending:${t}`, JSON.stringify(v.alert), { expirationTtl: PENDING_TTL });
  await sendMail(env, v.alert.email, confirmEmail(v.alert, `${url.origin}/alerts/confirm?t=${t}`));
  return json({ ok: true });
}

async function confirm(env, url) {
  const t = url.searchParams.get("t") || "";
  const raw = /^[0-9a-f]{32}$/.test(t) ? await env.ALERTS.get(`pending:${t}`) : null;
  if (!raw) return page("ბმული ვადაგასულია", "დადასტურების ბმული 24 საათი მოქმედებს. შეტყობინება საიტიდან თავიდან დააყენეთ.", site(env));
  const a = JSON.parse(raw);
  const id = token(), k = token();
  await env.ALERTS.put(`alert:${id}`, "", { metadata: { ...a, k, at: new Date().toISOString() } });
  await env.ALERTS.delete(`pending:${t}`);
  const off = `${url.origin}/alerts/off?id=${id}&k=${k}`;
  return page("შეტყობინება ჩართულია",
    `როცა ${esc(a.cur)}-ის ${a.dir === "buy" ? "ყიდვის" : "გაყიდვის"} კურსი ${esc(cond(a))} იქნება, ${esc(a.email)}-ზე მოგწერთ. ` +
    `შეტყობინება ერთჯერადია. <a href="${esc(off)}">გამორთვა</a>`, site(env));
}

async function off(env, url) {
  const id = url.searchParams.get("id") || "", k = url.searchParams.get("k") || "";
  if (/^[0-9a-f]{32}$/.test(id)) {
    const page1 = await env.ALERTS.list({ prefix: `alert:${id}` });
    const hit = page1.keys.find(x => x.name === `alert:${id}` && x.metadata?.k === k);
    if (hit) await env.ALERTS.delete(hit.name);
  }
  return page("შეტყობინება გამორთულია", "ამ შეტყობინებაზე წერილს აღარ მიიღებთ.", site(env));
}

async function status(env) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/runs?per_page=1`, {
    headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: "application/vnd.github+json", "user-agent": "rate-compare-cron" },
  });
  const j = await r.json().catch(() => ({}));
  const run = j.workflow_runs?.[0];
  const cron = env.ALERTS ? await env.ALERTS.get("status:cron") : null;
  return new Response(
    (run ? `last run: ${run.created_at} (${run.event}, ${run.status} ${run.conclusion || ""})` : `no runs (GitHub ${r.status})`) +
    `\nlast cron: ${cron || "—"}`,
    { headers: { "content-type": "text/plain; charset=utf-8" } });
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil((async () => {
      const notes = [];
      try { await triggerRefresh(env); notes.push("refresh started"); }
      catch (e) { notes.push(`refresh FAILED: ${e.message}`); console.error(e); }
      if (env.ALERTS && env.RESEND_KEY) {
        try {
          const latest = await (await fetch(`${site(env)}/data/latest-individual.json`, { cf: { cacheTtl: 0 } })).json();
          const r = await checkAlerts(env, latest);
          notes.push(`alerts ${r.alerts}, sent ${r.sent}`);
        } catch (e) { notes.push(`alerts FAILED: ${e.message}`); console.error(e); }
      }
      if (env.ALERTS) await env.ALERTS.put("status:cron", `${new Date().toISOString()} · ${notes.join(" · ")}`);
    })());
  },
  async fetch(req, env) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    try {
      if (url.pathname === "/alerts" && req.method === "POST") return await subscribe(req, env, url);
      if (url.pathname === "/alerts/confirm") return await confirm(env, url);
      if (url.pathname === "/alerts/off") return await off(env, url);
      return await status(env);
    } catch (e) {
      console.error(e);
      return url.pathname === "/alerts" ? json({ error: "დროებითი შეცდომა. სცადეთ მოგვიანებით." }, 500) : new Response("error", { status: 500 });
    }
  },
};
