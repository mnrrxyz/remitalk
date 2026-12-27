// Which app this is, and which one the server has. There is no number to raise and no list of files to keep: it reads the page, what the
// page asks for, and what that asks for.
import { sha256 } from './bytes.js';

const asksFor = /(?:\bfrom |\bimport |\bsrc=|\bhref=)(["'])\.?(\/[\w./-]+\.(?:js|css))\1/g;

// With 'force-cache' it is what the browser had when it started. With 'no-cache' it is what the server has now, and the browser keeps it:
// it is what will run next. `whole`: all of it was published at once. For a while after publishing, some files may still be the old ones.
export async function versionOf(cache, get = (...a) => fetch(...a)) {
  const files = new Map();
  const times = [];
  async function read(path) {
    files.set(path, '');
    const answer = await get(path, { cache });
    if (!answer.ok) throw new Error(`${path} did not come.`);
    times.push(Date.parse(answer.headers.get('Last-Modified')));
    const text = await answer.text();
    files.set(path, text);
    const more = [];
    for (const [, , file] of text.matchAll(asksFor)) if (!files.has(file)) more.push(read(file));
    await Promise.all(more);
  }
  await read('/');
  return { version: await sha256(JSON.stringify([...files].sort())), whole: !(Math.max(...times) - Math.min(...times) > 60_000) };
}
