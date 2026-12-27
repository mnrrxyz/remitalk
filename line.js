// One line to the server: questions, their answers, and what the server says by itself.
const LONG = new Set(['login', 'people', 'listen', 'read', 'put', 'take']);

export class Line {
  // A phone that changes networks can leave a line half open: it never opens, or never answers, and nothing says so. After this long
  // it is given up, as if it had fallen. `long` is for what brings a lot, or waits for RemiliaNET.
  static patience = { open: 10_000, answer: 15_000, long: 60_000 };
  // heard(event): what the server says by itself. down(line): it closed, whoever closed it.
  constructor(address, { heard, down }) {
    this.asked = new Map();
    this.count = 0;
    this.up = new Promise((ready, fail) => {
      this.socket = new WebSocket(address);
      this.late = this.wait('open');
      this.fail = fail;
      this.down = down;
      this.socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (this.closed) return;
        if (message.hello) { clearTimeout(this.late); return ready(message); }
        if (message.event) return heard(message);
        const { ok, fail: no, late } = this.asked.get(message.n) ?? {};
        clearTimeout(late);
        this.asked.delete(message.n);
        if (message.error) no?.(Object.assign(new Error(message.error), { code: message.code })); else ok?.(message.ok);
      };
      this.socket.onclose = () => this.over();
    });
    this.up.catch(() => {});
  }
  wait(what) { return setTimeout(() => this.close(), Line.patience[what]); }
  over() {
    if (this.closed) return;
    this.closed = true;
    for (const { fail, late } of [this, ...this.asked.values()]) { clearTimeout(late); fail(new Error('No connection.')); }
    this.asked.clear();
    this.down(this);
  }
  async ask(what, data = {}) {
    await this.up;
    if (this.closed) throw new Error('No connection.');
    return new Promise((ok, fail) => {
      const n = ++this.count;
      this.asked.set(n, { ok, fail, late: this.wait(LONG.has(what) ? 'long' : 'answer') });
      this.socket.send(JSON.stringify({ n, ask: what, ...data }));
    });
  }
  // Without waiting for the other end, which may not be there.
  close() { this.socket.close(); this.over(); }
}
