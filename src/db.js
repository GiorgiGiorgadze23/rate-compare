import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export const DATA_DIR = process.env.DATA_DIR || path.resolve("data");
fs.mkdirSync(DATA_DIR, { recursive: true });

export const db = new Database(path.join(DATA_DIR, "rates.db"));
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY, at TEXT NOT NULL, source TEXT NOT NULL,
  ok INTEGER NOT NULL, note TEXT, seed INTEGER DEFAULT 0
);
-- source: nbg | kursi | bloomberg | official
-- channel: i (internet) | m (mobile) | f (branch) | * (single rate)
-- client_type: individual | legal | *
CREATE TABLE IF NOT EXISTS quotes (
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  at TEXT NOT NULL, source TEXT NOT NULL, bank TEXT NOT NULL, slug TEXT NOT NULL,
  currency TEXT NOT NULL, channel TEXT NOT NULL, client_type TEXT NOT NULL,
  buy REAL, sell REAL
);
CREATE INDEX IF NOT EXISTS q_hist ON quotes(currency, at);
CREATE INDEX IF NOT EXISTS q_run ON quotes(run_id);
`);

const insRun = db.prepare("INSERT INTO runs(at, source, ok, note, seed) VALUES (?,?,?,?,?)");
const insQ = db.prepare(`INSERT INTO quotes(run_id, at, source, bank, slug, currency, channel, client_type, buy, sell)
  VALUES (@run_id,@at,@source,@bank,@slug,@currency,@channel,@client_type,@buy,@sell)`);

/** Store one source's successful pull (or a failure note) atomically. */
export const saveRun = db.transaction((source, at, quotes, { ok = true, note = null, seed = false } = {}) => {
  const run_id = insRun.run(at, source, ok ? 1 : 0, note, seed ? 1 : 0).lastInsertRowid;
  for (const q of quotes) insQ.run({ run_id, at, source, ...q });
  return run_id;
});

/** Latest successful run per source, with its quotes, and the latest attempt per source. */
export function latest() {
  const sources = {};
  const rows = [];
  for (const { source } of db.prepare("SELECT DISTINCT source FROM runs").all()) {
    const good = db.prepare("SELECT * FROM runs WHERE source=? AND ok=1 ORDER BY id DESC LIMIT 1").get(source);
    const last = db.prepare("SELECT * FROM runs WHERE source=? ORDER BY id DESC LIMIT 1").get(source);
    sources[source] = { at: good?.at || null, ok: !!last?.ok, lastTry: last?.at, note: last?.ok ? null : last?.note, seed: !!good?.seed };
    if (good) rows.push(...db.prepare("SELECT bank, slug, currency, channel, client_type, buy, sell FROM quotes WHERE run_id=?").all(good.id));
  }
  return { sources, rows };
}

/** Time series for one currency since `sinceIso`, filtered to a channel and client type. */
export function history(currency, channel, clientType, sinceIso) {
  return db.prepare(`SELECT at, source, slug, bank, buy, sell FROM quotes
     WHERE currency=? AND at>=? AND (channel=? OR channel='*') AND (client_type=? OR client_type='*')
     ORDER BY at`).all(currency, sinceIso, channel, clientType);
}

export function prune(days = 120) {
  const cutoff = new Date(Date.now() - days * 864e5).toISOString();
  db.prepare("DELETE FROM quotes WHERE at < ?").run(cutoff);
  db.prepare("DELETE FROM runs WHERE at < ?").run(cutoff);
}

export const isEmpty = () => !db.prepare("SELECT 1 FROM runs LIMIT 1").get();
