// The order and the time of messages. Both come from inside the messages, so the server has no say in them.
//
// `n`: one more than the highest its writer had seen in that conversation. An answer always goes after what it answers, and
// nobody's clock matters. `k`: how many its writer had written there, this one included. If one is skipped, a message is missing.
// `at`: the writer's clock.
//
// A writer could try to slip a new message in among their own old ones. So someone's messages go in the order of their `k`,
// whatever they say in `n`; and one with a `k` that was already there goes after all of theirs that had come. That also happens,
// with no harm, when someone writes from two devices at once. And if they left a `k` out to fill it in later, it shows that it
// arrived after the ones below. What cannot be known is whether they had seen the last answers.

const AHEAD = 60_000;      // clocks are never exactly the same

// The messages of one box, in order. Each one gets `when`, the time to show; `missing` if one before it did not come; and
// `behind` if it came after others by the same writer that go below it.
// `whole`: these are all, from the first one. `after`: the time of whatever goes above.
export function arrange(messages, { whole = false, after = 0, now = Date.now() } = {}) {
  const placed = [...messages].sort((a, b) => a.seq - b.seq).map((m) => ({ ...m, place: m.n, late: 0 }));
  for (const from of new Set(placed.map((m) => m.from))) {
    const theirs = placed.filter((m) => m.n && m.from === from);
    const taken = new Set();
    for (const m of theirs) { if (taken.has(m.k)) m.late = m.seq; taken.add(m.k); }
    let top = 0;
    for (const m of theirs.filter((x) => !x.late).sort((a, b) => a.k - b.k)) { if (m.place <= top) Object.assign(m, { place: top, late: m.seq }); top = m.place; }
    for (const m of theirs) if (m.late) m.place = Math.max(m.place, ...theirs.filter((x) => x.seq < m.seq).map((x) => x.place));
  }
  // One that does not open cannot say its place: it goes where the server put it.
  let last = 0;
  for (const m of placed) if (m.n) last = m.place; else m.place = last + 0.5;
  placed.sort((a, b) => a.place - b.place || a.late - b.late || (a.at && b.at ? a.at - b.at || (a.id < b.id ? -1 : 1) : a.seq - b.seq));
  const first = new Map();      // of each writer, the one that came first among those below
  for (const m of placed.filter((x) => x.n).reverse()) { if (first.get(m.from) < m.seq) m.behind = true; first.set(m.from, Math.min(first.get(m.from) ?? Infinity, m.seq)); }

  const count = new Map();
  let sure = whole;
  return placed.map(({ place, late, ...m }) => {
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
