import test from "node:test";
import assert from "node:assert/strict";
import worker, { validateAlert, bestFor, isHit, checkAlerts } from "../cloudflare/worker.js";

const latest = {
  rates: [
    { bank: "A", currency: "USD", channel: "i", buy: 2.58, sell: 2.60 },
    { bank: "B", currency: "USD", channel: "f", buy: 2.59, sell: 2.57 },   // branch only: ignored
    { bank: "C", currency: "USD", channel: "*", buy: 2.585, sell: 2.59 },  // exchanger: counted
    { bank: "D", currency: "EUR", channel: "i", buy: 2.75, sell: 2.80 },
  ],
};

function kv() {
  const m = new Map();
  return {
    m,
    async get(k) { return m.has(k) ? m.get(k).v : null; },
    async put(k, v, o = {}) { m.set(k, { v, md: o.metadata }); },
    async delete(k) { m.delete(k); },
    async list({ prefix }) { return { keys: [...m].filter(([k]) => k.startsWith(prefix)).map(([name, x]) => ({ name, metadata: x.md })), list_complete: true }; },
  };
}

function mailbox() {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://api.resend.com/emails");
    sent.push(JSON.parse(init.body));
    return new Response("{}", { status: 200 });
  };
  return sent;
}

test("validateAlert", () => {
  assert.deepEqual(validateAlert({ email: " A@B.ge ", dir: "buy", cur: "usd", val: "2.571234" }).alert,
    { email: "a@b.ge", dir: "buy", cur: "USD", val: 2.5712 });
  assert.ok(validateAlert({ email: "nope", dir: "buy", cur: "USD", val: 2 }).error);
  assert.ok(validateAlert({ email: "a@b.ge", dir: "x", cur: "USD", val: 2 }).error);
  assert.ok(validateAlert({ email: "a@b.ge", dir: "buy", cur: "XYZ", val: 2 }).error);
  assert.ok(validateAlert({ email: "a@b.ge", dir: "buy", cur: "USD", val: -1 }).error);
});

test("bestFor uses internet banking and exchangers, like the page", () => {
  assert.deepEqual(bestFor(latest, { dir: "buy", cur: "USD" }), { bank: "C", rate: 2.59 });
  assert.deepEqual(bestFor(latest, { dir: "sell", cur: "USD" }), { bank: "C", rate: 2.585 });
  assert.equal(bestFor(latest, { dir: "buy", cur: "GBP" }), null);
  assert.equal(isHit({ dir: "buy", val: 2.59 }, { rate: 2.59 }), true);
  assert.equal(isHit({ dir: "buy", val: 2.58 }, { rate: 2.59 }), false);
  assert.equal(isHit({ dir: "sell", val: 2.58 }, { rate: 2.585 }), true);
});

test("subscribe → confirm → alert fires once by email", async () => {
  const env = { ALERTS: kv(), RESEND_KEY: "k", MAIL_FROM: "x <a@x.ge>", SITE_URL: "https://site.ge" };
  const sent = mailbox();
  const post = body => worker.fetch(new Request("https://w.dev/alerts", { method: "POST", body: JSON.stringify(body) }), env);

  let r = await post({ email: "me@x.ge", dir: "buy", cur: "USD", val: 2.595 });
  assert.equal(r.status, 200);
  assert.equal(sent.length, 1);
  const link = sent[0].text.match(/https:\/\/w\.dev\/alerts\/confirm\?t=[0-9a-f]{32}/)[0];

  r = await worker.fetch(new Request(link), env);
  assert.match(await r.text(), /ჩართულია/);
  assert.equal([...env.ALERTS.m.keys()].filter(k => k.startsWith("alert:")).length, 1);
  r = await worker.fetch(new Request(link), env);                     // a used link does not add a second alert
  assert.match(await r.text(), /ვადაგასულია/);

  let res = await checkAlerts(env, latest);
  assert.deepEqual(res, { alerts: 1, sent: 1 });
  assert.equal(sent[1].to[0], "me@x.ge");
  assert.match(sent[1].subject, /USD/);
  res = await checkAlerts(env, latest);                                // one-shot
  assert.deepEqual(res, { alerts: 0, sent: 0 });
});

test("alert not reached is kept; off link removes it; limits apply", async () => {
  const env = { ALERTS: kv(), RESEND_KEY: "k", MAIL_FROM: "x <a@x.ge>" };
  const sent = mailbox();
  const post = body => worker.fetch(new Request("https://w.dev/alerts", { method: "POST", body: JSON.stringify(body) }), env);
  await post({ email: "me@x.ge", dir: "buy", cur: "USD", val: 2.5 });
  const link = sent[0].text.match(/https:\/\/w\.dev\/alerts\/confirm\?t=[0-9a-f]{32}/)[0];
  const html = await (await worker.fetch(new Request(link), env)).text();
  assert.deepEqual(await checkAlerts(env, latest), { alerts: 1, sent: 0 });
  const off = html.match(/https:\/\/w\.dev\/alerts\/off\?id=[0-9a-f]{32}&amp;k=[0-9a-f]{32}/)[0].replace("&amp;", "&");
  await worker.fetch(new Request(off.replace(/k=[0-9a-f]+/, "k=" + "0".repeat(32))), env);   // wrong key: kept
  assert.deepEqual(await checkAlerts(env, latest), { alerts: 1, sent: 0 });
  await worker.fetch(new Request(off), env);
  assert.deepEqual(await checkAlerts(env, latest), { alerts: 0, sent: 0 });

  assert.equal((await post({ email: "bad", dir: "buy", cur: "USD", val: 2 })).status, 400);
  for (let i = 0; i < 20; i++) await post({ email: "bad", dir: "buy", cur: "USD", val: 2 });
  assert.equal((await post({ email: "me@x.ge", dir: "buy", cur: "USD", val: 2 })).status, 429);
});
