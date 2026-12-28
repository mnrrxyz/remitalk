// The order and the time of messages. They come from inside the messages, and nobody's clock matters for the order.
//
// `n`: one more than the highest its writer had seen in that conversation. An answer always goes after what it answers.
// `k`: how many its writer had written there, this one included. If one is skipped, a message is missing. `at`: the writer's clock.
//
// One that says it goes before something its own writer had already sent goes last instead, like the new message it is. Otherwise
// people could slip messages in among their own old ones. It gives the server a say in the order in which one person's messages
// arrived, and if it lies about that, `k` shows that one is missing. What cannot be known is whether someone had seen the last
// answers when they wrote.

const AHEAD = 60_000;      // clocks are never exactly the same
const ENDLESS = 2 ** 50;      // no conversation gets this far: a place like this would keep a message below all that comes after

// The messages of one box, in order. Each one gets `when`, the time to show, and `missing` if one before it did not come.
// `whole`: these are all, from the first one. `after`: the time of whatever goes above.
export function arrange(messages, { whole = false, after = 0, now = Date.now() } = {}) {
  const tops = new Map();      // of each writer, the place of their last one
  let last = 0;
  const kept = new Set();
  // A retry can end up stored twice if the server lies about having had it: the first one counts.
  const once = (m) => !m.once || !kept.has(`${m.from}|${m.once}`) && !!kept.add(`${m.from}|${m.once}`);
  const placed = [...messages].sort((a, b) => a.seq - b.seq).filter(once).map((m) => {
    const fits = m.n < ENDLESS && m.n > (tops.get(m.from) ?? 0);
    const place = fits ? m.n : last;
    tops.set(m.from, place);
    last = Math.max(last, place);
    return { ...m, place, late: fits ? 0 : m.seq };
  });
  placed.sort((a, b) => a.place - b.place || a.late - b.late || a.at - b.at || (a.id < b.id ? -1 : 1));

  const count = new Map();
  return placed.map(({ place, late, ...m }) => {
    // Nobody sees a time that has not come, or one earlier than the message above. That is all a wrong clock can do.
    after = m.when = m.at <= now + AHEAD ? Math.max(m.at, after) : after || now;
    const before = count.get(m.from) ?? (whole ? 0 : null);
    if (before !== null && m.k > before + 1) m.missing = true;
    count.set(m.from, Math.max(before ?? 0, m.k));
    return m;
  });
}
// A reaction is a message that names another one, and is seen on that one and not among them. What counts is the last one of each
// person about each message, and only if it is one of these: otherwise someone could put any words there. Taking it back is another
// one, with none. `lost`: a message is missing at the end, before something that is not seen. `latest`: the last reaction, if nothing
// was said after it.
export const REACTIONS = ['😹', '🤍', '👍', '😮', '🔥', '🪲'];
// What one app tells another, and is not for reading: see groups.js.
const QUIET = ['invite', 'quiet'];
export function gather(all) {
  const [said, about] = [new Map(), new Map()];
  let [lost, latest] = [false, null];
  for (const m of all) {
    if (QUIET.includes(m.content?.type)) { lost ||= !!m.missing; continue; }
    if (m.content?.type === 'react') {
      lost ||= !!m.missing;
      const { to, emoji } = m.content;
      if (!to) continue;
      if (!about.has(to)) about.set(to, new Map());
      latest = REACTIONS.includes(emoji) ? { from: m.from, emoji, when: m.when, to } : latest?.to === to && latest.from === m.from ? null : latest;
      about.get(to).set(m.from, emoji);
      continue;
    }
    said.set(m.id, lost ? { ...m, missing: true } : m);
    lost = false;
    latest = null;
  }
  for (const [id, by] of about) {
    const m = said.get(id);
    const reactions = [...by].filter(([, emoji]) => REACTIONS.includes(emoji)).map(([from, emoji]) => ({ from, emoji }));
    if (m && !m.deleted && reactions.length) m.reactions = reactions;
  }
  const to = latest && said.get(latest.to);
  return { all: [...said.values()], lost, latest: to?.reactions ? { ...latest, to } : null };
}
// The place of the next message `from` writes, after these.
export function next(messages, from, at = Date.now()) {
  const top = (list, what) => list.reduce((most, m) => Math.max(most, m[what] ?? 0), 0);
  return { at, n: top(messages.filter((m) => m.n < ENDLESS), 'n') + 1, k: Math.min(top(messages.filter((m) => m.from === from), 'k'), 2 ** 50) + 1 };
}
