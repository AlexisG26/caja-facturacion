// D1 simulada con node:sqlite + R2 en memoria + servidor HTTP local para el Worker
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import worker from '../api/src/worker.js';

export function makeEnv(extra = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../api/schema.sql', import.meta.url), 'utf8'));
  const stmt = (sql) => {
    let args = [];
    const s = {
      bind: (...a) => { args = a; return s; },
      first: async () => db.prepare(sql).get(...args) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...args), success: true }),
      run: async () => { const r = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(r.changes) } }; },
    };
    return s;
  };
  const store = new Map();
  const FILES = {
    put: async (k, buf, o) => { store.set(k, { buf: Buffer.from(buf), meta: o?.httpMetadata || {} }); },
    get: async (k) => { const o = store.get(k); return o ? { body: o.buf, httpMetadata: o.meta } : null; },
    delete: async (k) => { store.delete(k); },
    _store: store,
  };
  return { DB: { prepare: stmt, _db: db }, FILES, TOKEN_SECRET: 'x'.repeat(48), SETUP_KEY: 'clave-setup-prueba', ALLOWED_ORIGIN: 'http://localhost:8080', ...extra };
}

export function serve(env, port) {
  const srv = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const b = Buffer.concat(chunks);
    const headers = new Headers(); for (const [k, v] of Object.entries(req.headers)) headers.set(k, Array.isArray(v) ? v.join(',') : v);
    if (!headers.has('cf-connecting-ip')) headers.set('cf-connecting-ip', req.socket.remoteAddress);
    const r = await worker.fetch(new Request('http://localhost:' + port + req.url, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : b }), env);
    const out = Buffer.from(await r.arrayBuffer());
    const h = {}; r.headers.forEach((v, k) => { h[k] = v; });
    res.writeHead(r.status, h); res.end(out);
  });
  return new Promise((ok) => srv.listen(port, () => ok(srv)));
}
