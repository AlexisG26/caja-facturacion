// Levanta la API simulada (8787) y el sitio estático (8080) y carga datos de prueba
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { makeEnv, serve } from './sim.mjs';
const ROOT = new URL('..', import.meta.url).pathname;
const env = makeEnv();
if (process.env.MOCK_AI) { env.ANTHROPIC_API_KEY = 'sk-prueba'; const of = globalThis.fetch;
  globalThis.fetch = async (u, o) => String(u).includes('api.anthropic.com') ? new Response(JSON.stringify({ content: [{ type: 'tool_use', name: 'registrar_productos', input: { productos: [{ nombre: 'Churros Diana Picantes 40 g', marca: 'Diana', categoria: 'Snacks', isv: 15, cantidad_en_foto: 3, caja: [150, 120, 700, 780], confianza: 'alta' }, { nombre: 'Coca-Cola lata 355 ml', categoria: 'Bebidas', isv: 15, caja: [0, 0, 1000, 1000], confianza: 'media', nota: 'Revise el tamaño' }, { nombre: 'Café', categoria: 'Bebidas', isv: 15, codigo_barras: '7421000000011', confianza: 'alta' }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } }) : of(u, o); }
await serve(env, 8787);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
http.createServer(async (req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html';
  const f = normalize(join(ROOT, p)); if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  try { const b = await readFile(f); res.writeHead(200, { 'Content-Type': MIME[extname(f)] || 'application/octet-stream' }); res.end(b); } catch { res.writeHead(404); res.end('no'); }
}).listen(8080);
const A = 'http://localhost:8787';
const j = async (m, p, b, h = {}) => { const r = await fetch(A + p, { method: m, headers: { 'Content-Type': 'application/json', ...h }, body: b ? JSON.stringify(b) : undefined }); return r.json(); };
await j('POST', '/api/setup', { nombre: 'Alexis Gutiérrez', pin: '111111' }, { 'X-Setup-Key': 'clave-setup-prueba' });
const T = (await j('POST', '/api/login', { pin: '111111' })).token; const H = { Authorization: 'Bearer ' + T };
const v = (await j('POST', '/api/users', { nombre: 'María López', rol: 'vendedor', pin: '222222' }, H)).usuario;
const put = (c, id, data) => j('PUT', `/api/docs/${c}/${id}`, { data }, H);
const now = Date.now();
await put('config', 'main', { nombre: 'Mini Súper La Esquina', est: '000', incl: true, permSinISV: true, permDesc: false, pie: 'Gracias por su compra', rtn: '05019000123456', cai: '' });
await put('vendedores', v.id, { n: 'María López', pe: '001', sig: 1, act: true });
const P = [['p1', 'Café', 35, 12, 'Bebidas', 'cafe', '#7a4b2a', 50, '7421000000011'], ['p2', 'Refresco', 25, 13, 'Bebidas', 'refresco', '#c8371e', 20, ''], ['p3', 'Churros Diana', 18, 11, 'Snacks', 'dulce', '#b07a12', 30, ''], ['p4', 'Agua', 20, 8, 'Bebidas', 'agua', '#3d4f7c', 40, '']];
let o = 1; for (const [id, n, p, c, cat, ico, col, sb, cod] of P) await put('productos', id, { n, p, c, cat, t: 15, ico, col, foto: '', inv: true, sb, sts: now - 60000, min: 8, var: false, act: true, o: o++, cod });
console.log('LISTO', v.id);
