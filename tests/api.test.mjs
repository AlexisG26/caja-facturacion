import worker from '../api/src/worker.js';
import { makeEnv } from './sim.mjs';
let pass = 0, fail = 0; const out = [];
const t = (name, cond, extra = '') => { if (cond) { pass++; out.push('✓ ' + name); } else { fail++; out.push('✗ ' + name + ' ' + extra); } };
const env = makeEnv();
const call = async (method, path, { body, token, headers = {}, ip = '1.1.1.1', raw } = {}) => {
  const h = new Headers({ 'CF-Connecting-IP': ip, ...headers });
  if (token) h.set('Authorization', 'Bearer ' + token);
  let b = raw; if (body !== undefined) { b = JSON.stringify(body); h.set('Content-Type', 'application/json'); }
  const r = await worker.fetch(new Request('http://api.test' + path, { method, headers: h, body: b }), env);
  let j = null; const txt = await r.text(); try { j = JSON.parse(txt); } catch { j = txt; }
  return { s: r.status, j, h: r.headers };
};

let r = await call('GET', '/api/health'); t('health responde ok', r.s === 200 && r.j.ok);
r = await call('POST', '/api/setup', { body: { nombre: 'Alexis', pin: '111111' }, headers: { 'X-Setup-Key': 'mala' } }); t('setup con clave mala → 403', r.s === 403);
r = await call('POST', '/api/setup', { body: { nombre: 'Alexis', pin: '123' }, headers: { 'X-Setup-Key': 'clave-setup-prueba' } }); t('setup con PIN corto → 400', r.s === 400);
r = await call('POST', '/api/setup', { body: { nombre: 'Alexis', pin: '111111' }, headers: { 'X-Setup-Key': 'clave-setup-prueba' } }); t('setup primera vez → 201 dueño', r.s === 201 && r.j.usuario.rol === 'dueno');
r = await call('POST', '/api/setup', { body: { nombre: 'Otro', pin: '222222' }, headers: { 'X-Setup-Key': 'clave-setup-prueba' } }); t('setup segunda vez → 409', r.s === 409);
r = await call('POST', '/api/login', { body: { pin: '999999' } }); t('login PIN incorrecto → 401', r.s === 401);
r = await call('POST', '/api/login', { body: { pin: '111111' } }); t('login correcto → token y rol dueño', r.s === 200 && r.j.token && r.j.usuario.rol === 'dueno' && r.j.exp > Date.now() + 11 * 3600e3);
const T = r.j.token;
r = await call('GET', '/api/docs/productos', { token: T + 'x' }); t('token alterado → 401', r.s === 401);
r = await call('GET', '/api/docs/productos'); t('sin token → 401', r.s === 401);
// bloqueo
for (let i = 0; i < 8; i++) await call('POST', '/api/login', { body: { pin: '000000' }, ip: '9.9.9.9' });
r = await call('POST', '/api/login', { body: { pin: '111111' }, ip: '9.9.9.9' }); t('8 fallos bloquean la IP (aun con PIN correcto) → 429', r.s === 429);
r = await call('POST', '/api/login', { body: { pin: '111111' }, ip: '8.8.8.8' }); t('otra IP no queda bloqueada', r.s === 200);
// usuarios
r = await call('POST', '/api/users', { token: T, body: { nombre: 'Vendedora 1', rol: 'vendedor', pin: '111111' } }); t('PIN repetido → 409', r.s === 409);
r = await call('POST', '/api/users', { token: T, body: { nombre: 'Vendedora 1', rol: 'vendedor', pin: '12345' } }); t('PIN de 5 dígitos → 400', r.s === 400);
r = await call('POST', '/api/users', { token: T, body: { nombre: 'Vendedora 1', rol: 'vendedor', pin: '222222' } }); t('crear vendedor → 201', r.s === 201); const VID = r.j.usuario.id;
r = await call('POST', '/api/login', { body: { pin: '222222' } }); const TV = r.j.token; t('vendedor inicia sesión', r.s === 200 && r.j.usuario.rol === 'vendedor');
r = await call('GET', '/api/users', { token: TV }); t('vendedor no ve usuarios → 403', r.s === 403);
r = await call('GET', '/api/users', { token: T }); t('dueño lista usuarios (sin hashes)', r.s === 200 && r.j.users.length === 2 && !('pin_hash' in r.j.users[0]));
r = await call('DELETE', '/api/users/' + (await call('GET', '/api/me', { token: T })).j.usuario.id, { token: T }); t('dueño no puede desactivarse a sí mismo → 400', r.s === 400);
// CRUD y permisos
r = await call('PUT', '/api/docs/productos/p1', { token: T, body: { data: { n: 'Café', p: 35 } } }); t('dueño guarda producto', r.s === 200);
r = await call('PUT', '/api/docs/productos/p1', { token: TV, body: { data: { n: 'Café', p: 1 } } }); t('vendedor NO cambia precios → 403', r.s === 403);
r = await call('PUT', '/api/docs/config/main', { token: TV, body: { data: { nombre: 'x' } } }); t('vendedor NO cambia ajustes → 403', r.s === 403);
r = await call('GET', '/api/docs/movs', { token: TV }); t('vendedor NO ve movimientos de inventario → 403', r.s === 403);
r = await call('PUT', `/api/docs/ventas/2026-11-29_${VID}`, { token: TV, body: { data: { items: [{ num: '000-001-01-00000001', total: 35 }] } } }); t('vendedor guarda SU venta', r.s === 200);
r = await call('PUT', '/api/docs/ventas/2026-11-29_otro', { token: TV, body: { data: { items: [] } } }); t('vendedor NO escribe ventas ajenas → 403', r.s === 403);
r = await call('PUT', '/api/docs/vendedores/' + VID, { token: T, body: { data: { n: 'Vendedora 1', pe: '001', sig: 1, act: true } } }); t('dueño crea la caja del vendedor', r.s === 200);
r = await call('PUT', '/api/docs/vendedores/' + VID, { token: TV, body: { data: { n: 'Vendedora 1', pe: '001', sig: 2, act: true } } }); t('vendedor avanza su correlativo', r.s === 200);
r = await call('PUT', '/api/docs/vendedores/' + VID, { token: TV, body: { data: { n: 'Vendedora 1', pe: '009', sig: 3, act: true } } }); t('vendedor NO cambia su punto de emisión → 403', r.s === 403);
r = await call('PUT', '/api/docs/vendedores/' + VID, { token: TV, body: { data: { n: 'Vendedora 1', pe: '001', sig: 1, act: true } } }); t('vendedor NO retrocede el correlativo → 403', r.s === 403);
r = await call('PUT', '/api/docs/productos/../x', { token: T, body: { data: {} } }); t('id no válido → 400', r.s === 400 || r.s === 404);
r = await call('PUT', '/api/docs/hackeo/x', { token: T, body: { data: {} } }); t('colección fuera de lista blanca → 404', r.s === 404);
r = await call('PUT', '/api/docs/productos/grande', { token: T, raw: JSON.stringify({ data: { x: 'a'.repeat(600000) } }), headers: { 'Content-Type': 'application/json' } }); t('documento > 512 KB → 413', r.s === 413);
const before = Date.now() - 1;
r = await call('GET', '/api/docs/productos/p1', { token: TV }); t('leer un documento', r.s === 200 && r.j.data.n === 'Café');
r = await call('DELETE', '/api/docs/productos/p1', { token: TV }); t('vendedor NO borra → 403', r.s === 403);
r = await call('DELETE', '/api/docs/productos/p1', { token: T }); t('dueño borra (lógico)', r.s === 200);
r = await call('GET', '/api/docs/productos/p1', { token: T }); t('borrado ya no se lee → 404', r.s === 404);
r = await call('GET', '/api/docs/productos?since=' + (before - 1000), { token: T }); t('lectura incremental trae el borrado marcado', r.s === 200 && r.j.docs.some((d) => d.id === 'p1' && d.deleted));
const row = env.DB._db.prepare("SELECT deleted FROM docs WHERE col='productos' AND id='p1'").get(); t('la fila sigue en D1 con deleted=1', row && row.deleted === 1);
r = await call('GET', '/api/docs/productos?since=' + (Date.now() + 5000), { token: T }); t('since en el futuro → lista vacía', r.j.docs.length === 0);
// archivos
r = await call('POST', '/api/files', { token: TV, raw: new Uint8Array([1, 2, 3, 4]), headers: { 'X-File-Name': 'foto prueba.jpg', 'Content-Type': 'image/jpeg' } }); t('subir archivo → 201', r.s === 201 && /^\d{4}-\d{2}\/[0-9a-f]{16}-foto_prueba\.jpg$/.test(r.j.key)); const K = r.j.key;
r = await call('GET', '/api/files/' + K + '?t=' + encodeURIComponent(TV)); t('bajar archivo con ?t=', r.s === 200 && r.h.get('content-type') === 'image/jpeg');
r = await call('GET', '/api/files/' + K); t('bajar archivo sin token → 401', r.s === 401);
r = await call('POST', '/api/files', { token: T, raw: new Uint8Array(10 * 1024 * 1024 + 1), headers: { 'X-File-Name': 'g.bin' } }); t('archivo > 10 MB → 413', r.s === 413);
r = await call('DELETE', '/api/files/' + K, { token: TV }); t('vendedor NO borra archivos → 403', r.s === 403);
r = await call('DELETE', '/api/files/' + K, { token: T }); t('dueño borra archivo', r.s === 200 && !env.FILES._store.has(K));
// imagen desde internet (servidor local de prueba)
{ const http = await import('node:http'); const png = (await import('node:fs')).readFileSync(new URL('../icons/favicon-32.png', import.meta.url));
  const srv = http.createServer((q, s) => { if (q.url === '/foto.png') { s.writeHead(200, { 'Content-Type': 'image/png' }); s.end(png); } else { s.writeHead(200, { 'Content-Type': 'text/html' }); s.end('<html></html>'); } });
  await new Promise((ok) => srv.listen(8799, ok));
  r = await call('GET', '/api/img?u=' + encodeURIComponent('http://localhost:8799/foto.png'), { token: TV }); t('vendedor no descarga imágenes → 403', r.s === 403);
  r = await call('GET', '/api/img?u=' + encodeURIComponent('ftp://x/y.png'), { token: T }); t('enlace que no es http → 400', r.s === 400);
  r = await call('GET', '/api/img?u=' + encodeURIComponent('http://localhost:8799/pagina'), { token: T }); t('enlace que no es imagen → 415 con explicación', r.s === 415 && /Copiar dirección de imagen/.test(r.j.error));
  const ri = await worker.fetch(new Request('http://api.test/api/img?u=' + encodeURIComponent('http://localhost:8799/foto.png'), { headers: { Authorization: 'Bearer ' + T } }), env);
  t('dueño descarga una imagen de internet', ri.status === 200 && ri.headers.get('content-type') === 'image/png' && (await ri.arrayBuffer()).byteLength === png.length);
  srv.close(); }
// bitácora
r = await call('POST', '/api/logs', { token: TV, body: { accion: 'cierre', detalle: 'prueba' } }); t('app registra evento', r.s === 200);
r = await call('GET', '/api/logs', { token: TV }); t('vendedor NO ve la bitácora → 403', r.s === 403);
r = await call('GET', '/api/logs', { token: T }); t('dueño ve la bitácora con escrituras resumidas', r.s === 200 && r.j.logs.some((l) => l.accion === 'guardar' && l.col === 'ventas' && /facturas/.test(l.detalle)) && r.j.logs.some((l) => l.accion === 'app:cierre'));
// desactivar
r = await call('DELETE', '/api/users/' + VID, { token: T }); t('dueño desactiva vendedor', r.s === 200);
r = await call('GET', '/api/docs/productos', { token: TV }); t('token de usuario desactivado → 401', r.s === 401);
// CORS
let c = await worker.fetch(new Request('http://api.test/api/health', { method: 'OPTIONS', headers: { Origin: 'http://localhost:8080', 'Access-Control-Request-Method': 'PUT' } }), env);
t('CORS preflight de origen permitido → 204 con encabezados', c.status === 204 && c.headers.get('access-control-allow-origin') === 'http://localhost:8080');
c = await worker.fetch(new Request('http://api.test/api/health', { method: 'OPTIONS', headers: { Origin: 'https://malo.com' } }), env); t('CORS preflight de origen ajeno → 403', c.status === 403);
c = await worker.fetch(new Request('http://api.test/api/health', { headers: { Origin: 'https://malo.com' } }), env); t('origen ajeno no recibe Allow-Origin', !c.headers.get('access-control-allow-origin'));
// error interno sin detalles
const envBad = makeEnv(); envBad.DB = { prepare: () => { throw new Error('secreto interno'); } };
const ce = console.error; console.error = () => {};
c = await worker.fetch(new Request('http://api.test/api/login', { method: 'POST', body: '{"pin":"111111"}' }), envBad); const tx = await c.text(); console.error = ce;
t('error interno → 500 en español sin detalles', c.status === 500 && /servidor/.test(tx) && !/secreto/.test(tx));
console.log(out.join('\n')); console.log(`\n${pass} pruebas pasaron, ${fail} fallaron`); process.exit(fail ? 1 : 0);
