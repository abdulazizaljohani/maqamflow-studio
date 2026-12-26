/**
 * MaqamFlow Studio — Zero-Dependency Streaming Server (HTTP Static + Binary WebSocket Fallback)
 * Matches the WebTransport/HTTP3 fallback strategy (RFC-6455 binary frames carrying 200 ms MFST packets)
 * for iOS Safari & UDP-restricted Saudi telecom/corporate networks.
 *
 * Run:
 *   node server/stream-server.mjs
 */

import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 8080);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
  '.scl': 'text/plain; charset=utf-8',
};

function parseMfstHeader(buf) {
  if (buf.length < 20 || buf.subarray(0, 4).toString('ascii') !== 'MFST') return null;
  return {
    seq: buf.readUInt32LE(4),
    sampleIndex: Number(buf.readBigUInt64LE(8)),
    sampleRate: buf.readUInt32LE(16),
    samples: (buf.length - 20) / 4,
  };
}

function sendWsText(socket, obj) {
  const payload = Buffer.from(JSON.stringify(obj), 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  }
  socket.write(Buffer.concat([header, payload]));
}

export function createStreamServer(rootDir = ROOT_DIR) {
  const server = http.createServer((req, res) => {
    const reqUrl = (req.url || '/').split('?')[0];
    if (reqUrl === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, service: 'maqamflow-stream', transport: 'ws+static' }));
      return;
    }

    const rel = reqUrl === '/' ? '/index.html' : reqUrl;
    const safePath = path.normalize(path.join(rootDir, rel));
    if (!safePath.startsWith(rootDir) || !fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(safePath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(safePath).pipe(res);
  });

  // RFC-6455 Binary WebSocket upgrade handler at /ws/stream
  server.on('upgrade', (req, socket) => {
    if (!req.url || !req.url.startsWith('/ws/stream')) {
      socket.destroy();
      return;
    }
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }
    const accept = crypto
      .createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n',
      ].join('\r\n')
    );

    let chunkCount = 0;
    let totalSamples = 0;
    socket.on('data', (raw) => {
      // Basic single-frame binary/text decoder for 200ms streaming ack
      if (raw.length < 2) return;
      const opcode = raw[0] & 0x0f;
      if (opcode === 0x8) { socket.end(); return; }
      const masked = (raw[1] & 0x80) !== 0;
      let payloadLen = raw[1] & 0x7f;
      let off = 2;
      if (payloadLen === 126 && raw.length >= 4) { payloadLen = raw.readUInt16BE(2); off = 4; }
      else if (payloadLen === 127 && raw.length >= 10) { payloadLen = Number(raw.readBigUInt64BE(2)); off = 10; }
      const mask = masked ? raw.subarray(off, off + 4) : null;
      if (masked) off += 4;
      if (raw.length < off + payloadLen) return;
      const data = Buffer.from(raw.subarray(off, off + payloadLen));
      if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];

      if (opcode === 0x2) {
        const hdr = parseMfstHeader(data);
        chunkCount++;
        totalSamples += hdr ? hdr.samples : data.length / 4;
        sendWsText(socket, {
          type: 'ack',
          chunkCount,
          totalSamples,
          header: hdr,
        });
      } else if (opcode === 0x1) {
        sendWsText(socket, { type: 'control_ack', chunkCount, totalSamples });
      }
    });
  });

  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const srv = createStreamServer();
  const host = process.env.K_SERVICE ? '0.0.0.0' : '127.0.0.1';
  srv.listen(PORT, host, () => {
    console.log(`MaqamFlow Stream Server listening on http://localhost:${PORT} (WS: /ws/stream)`);
  });
}
