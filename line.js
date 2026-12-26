// One line to the server: questions, their answers, and what the server says by itself.
export class Line {
  // heard(event): what the server says by itself. down(line): it closed, whoever closed it.
  constructor(address, { heard, down }) {
    this.asked = new Map();
    this.count = 0;
    this.up = new Promise((ready, fail) => {
      this.socket = new WebSocket(address);
      this.socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.hello) return ready(message);
        if (message.event) return heard(message);
        const { ok, fail: no } = this.asked.get(message.n) ?? {};
        this.asked.delete(message.n);
        if (message.error) no?.(Object.assign(new Error(message.error), { code: message.code })); else ok?.(message.ok);
      };
      this.socket.onclose = () => {
        this.closed = true;
        for (const { fail: no } of [{ fail }, ...this.asked.values()]) no(new Error('No connection.'));
        this.asked.clear();
        down(this);
      };
    });
    this.up.catch(() => {});
  }
  async ask(what, data = {}) {
    await this.up;
    if (this.closed) throw new Error('No connection.');
    return new Promise((ok, fail) => {
      const n = ++this.count;
      this.asked.set(n, { ok, fail });
      this.socket.send(JSON.stringify({ n, ask: what, ...data }));
    });
  }
  close() { this.socket.close(); }
}
