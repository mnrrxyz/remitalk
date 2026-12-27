// Gives the hub what Cloudflare would: SQLite and WebSockets, on this computer. Only for development.
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Hub, LONGEST } from './hub.js';

export function makeSql(file = ':memory:') {
  const db = new DatabaseSync(file);
  return { db, exec: (query, ...given) => { const values = given.map((v) => (v instanceof ArrayBuffer ? new Uint8Array(v) : v)); return (/^\s*(SELECT|(DELETE|UPDATE|INSERT).*RETURNING)/is.test(query) ? db.prepare(query).all(...values) : (db.prepare(query).run(...values), [])); } };
}

export function attach(server, { sql, env, origins }) {
  const hub = new Hub({ sql, env });
  server.on('upgrade', (req, stream) => {
    if (new URL(req.url, 'http://x').pathname !== '/socket' || !origins(req.headers.origin)) return stream.destroy();
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    stream.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const frame = (op, data) => {
      const n = data.length;
      const head = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | op, 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
      if (!stream.destroyed) stream.write(Buffer.concat([head, data]));
    };
    const socket = { send: (text) => frame(1, Buffer.from(text)), close: () => { frame(8, Buffer.alloc(0)); stream.end(); } };
    let buffer = Buffer.alloc(0);
    let pieces = [];      // browsers send what is long in several
    let queue = Promise.resolve();
    hub.open(socket);
    stream.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      for (;;) {
        if (buffer.length < 6) return;
        let [size, at] = [buffer[1] & 127, 2];
        if (size === 126) { size = buffer.readUInt16BE(2); at = 4; } else if (size === 127) { if (buffer.length < 10) return; size = Number(buffer.readBigUInt64BE(2)); at = 10; }
        if (size > LONGEST || !(buffer[1] & 128)) return stream.destroy();   // too big or unmasked
        if (buffer.length < at + 4 + size) return;
        const mask = buffer.subarray(at, at + 4);
        const data = Buffer.from(buffer.subarray(at + 4, at + 4 + size).map((byte, i) => byte ^ mask[i & 3]));
        const [op, last] = [buffer[0] & 15, buffer[0] & 128];
        buffer = buffer.subarray(at + 4 + size);
        if (op < 2) {
          pieces.push(data);
          if (pieces.reduce((sum, p) => sum + p.length, 0) > LONGEST) return stream.destroy();
          if (!last) continue;
          const text = Buffer.concat(pieces).toString();
          pieces = [];
          queue = queue.then(() => hub.receive(socket, text));   // one at a time, in order
        }
        else if (op === 9) frame(10, data);
        else if (op === 8) return socket.close();
      }
    });
    stream.on('close', () => hub.closed(socket));
    stream.on('error', () => stream.destroy());
  });
  return hub;
}
