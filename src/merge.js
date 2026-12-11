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
// keep the NBG channel rates and drop the single all-channels rate.
export function dropDuplicates(rows) {
  const perChannel = new Set(rows.filter((r) => r.channel !== "*").map((r) => `${r.slug}|${r.currency}`));
  return rows.filter((r) => r.channel !== "*" || !perChannel.has(`${r.slug}|${r.currency}`));
}
