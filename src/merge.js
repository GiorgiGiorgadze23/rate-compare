// Combine a fresh read of a source with what we had before.
// NBG is read table by table (currency × client type): a table that failed this time keeps
// its last good quotes, each with its own time, instead of disappearing.
export function mergeSource(prev = {}, r, at) {
  const stamped = r.quotes.map((q) => ({ ...q, at }));
  if (!r.ok) return { ...prev, lastTry: at, ok: false, note: r.note };
  if (!r.done) return { at, lastTry: at, ok: true, note: r.note, seed: false, quotes: stamped };
  const got = new Set(r.done);
  const kept = (prev.quotes || []).filter((q) => !got.has(`${q.currency}/${q.client_type}`)).map((q) => ({ ...q, at: q.at || prev.at }));
  return { at, lastTry: at, ok: true, note: r.note, seed: false, quotes: [...stamped, ...kept] };
}

// One bank, one currency, two sources (e.g. Rico Express: NBG's table and its own site):
// the site's single all-channels rate is only dropped when NBG covers every channel;
// otherwise the page shows NBG's rate where it has one and the site's rate elsewhere.
export function dropDuplicates(rows) {
  const chans = new Map();
  for (const r of rows) if (r.channel !== "*") { const k = `${r.slug}|${r.currency}|${r.client_type}`; (chans.get(k) || chans.set(k, new Set()).get(k)).add(r.channel); }
  const full = (r) => [...chans.entries()].some(([k, s]) => k.startsWith(`${r.slug}|${r.currency}|`) && s.size >= 3);
  return rows.filter((r) => r.channel !== "*" || !full(r));
}
