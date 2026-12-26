// The order and the time of messages. Both come from inside the messages, so the server has no say in them.
//
// `n`: one more than the highest its writer had seen in that conversation. An answer always goes after what it answers, and
// nobody's clock matters. `k`: how many its writer had written there, this one included. If one is skipped, a message is missing.
// `at`: the writer's clock.

const AHEAD = 60_000;      // clocks are never exactly the same

// The messages of one box, in order. Each one gets `when`, the time to show, and `missing` if one before it did not come.
// `whole`: these are all, from the first one. `after`: the time of whatever goes above.
export function arrange(messages, { whole = false, after = 0, now = Date.now() } = {}) {
  // One that does not open cannot say its place: it goes where the server put it.
  let last = 0;
  const placed = [...messages].sort((a, b) => a.seq - b.seq).map((m) => { if (m.n) last = m.n; return m.n ? { ...m, place: m.n } : { ...m, place: last + 0.5 }; });
  placed.sort((a, b) => a.place - b.place || (a.at && b.at ? a.at - b.at || (a.id < b.id ? -1 : 1) : a.seq - b.seq));

  const count = new Map();
  let sure = whole;
  return placed.map(({ place, ...m }) => {
    // Nobody sees a time that has not come, or one earlier than the message above. That is all a wrong clock can do.
    after = m.when = m.at && m.at <= now + AHEAD ? Math.max(m.at, after) : after || (m.at ? now : 0);
    if (!m.k) { sure = false; count.clear(); return m; }      // it may be the one that would be missing
    const before = count.get(m.from) ?? (sure ? 0 : null);
    if (before !== null && m.k > before + 1) m.missing = true;
    count.set(m.from, Math.max(before ?? 0, m.k));
    return m;
  });
}
// The place of the next message `from` writes, after these.
export function next(messages, from, at = Date.now()) {
  const top = (list, what) => list.reduce((most, m) => Math.max(most, m[what] ?? 0), 0);
  return { at, n: Math.min(top(messages, 'n'), 2 ** 50) + 1, k: Math.min(top(messages.filter((m) => m.from === from), 'k'), 2 ** 50) + 1 };
}
