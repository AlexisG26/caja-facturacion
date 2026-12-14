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
// ventas y depósitos
r = await call('PUT', '/api/docs/dias/2026-12-01', { token: T, body: { data: { fecha: '2026-12-01', efectivo: 100, gastos: [] } } }); t('dueño guarda un día de ventas y depósitos', r.s === 200);
r = await call('GET', '/api/docs/dias', { token: TV }); t('vendedor NO ve ventas y depósitos → 403', r.s === 403);
r = await call('PUT', '/api/docs/dias/2026-12-02', { token: TV, body: { data: { fecha: '2026-12-02', efectivo: 1 } } }); t('vendedor NO escribe ventas y depósitos → 403', r.s === 403);
r = await call('PUT', '/api/docs/dias/2026-12-01', { token: T, body: { data: { fecha: '2026-12-01', efectivo: 120, gastos: [], cerrado: true } } }); t('dueño verifica y cierra el día', r.s === 200);
r = await call('PUT', '/api/docs/dias/2026-12-01', { token: T, body: { data: { fecha: '2026-12-01', efectivo: 999, gastos: [] } } }); t('día cerrado NO se cambia ni por el dueño → 409', r.s === 409);
r = await call('DELETE', '/api/docs/dias/2026-12-01', { token: T }); t('día cerrado NO se borra → 409', r.s === 409);
r = await call('GET', '/api/docs/dias/2026-12-01', { token: T }); t('el día cerrado conserva su monto', r.s === 200 && r.j.data.efectivo === 120);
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
// reconocer producto por foto (IA simulada)
{ const img = 'data:image/jpeg;base64,' + 'A'.repeat(400);
  r = await call('POST', '/api/identificar', { token: T, body: { imagen: img } }); t('sin clave de IA → 503 en español', r.s === 503 && /no está activada/.test(r.j.error));
  env.ANTHROPIC_API_KEY = 'sk-prueba'; const of = globalThis.fetch; let sent = null;
  globalThis.fetch = async (u, o) => { if (String(u).includes('api.anthropic.com')) { sent = JSON.parse(o.body); return new Response(JSON.stringify({ content: [{ type: 'tool_use', name: 'registrar_productos', input: { productos: [{ nombre: 'Churros Diana Picantes 40 g', marca: 'Diana', categoria: 'Snacks', isv: 15, codigo_barras: '7421 001 234 567', cantidad_en_foto: 2, caja: [100, 200, 300, 400], confianza: 'alta', nota: '' }, { nombre: 'Coca-Cola lata 355 ml', categoria: 'Bebidas', isv: 15, confianza: 'media', caja: [500, 100, 2000, 300] }] } }] }), { status: 200, headers: { 'content-type': 'application/json' } }); } return of(u, o); };
  r = await call('POST', '/api/identificar', { token: TV, body: { imagen: img } }); t('vendedor no usa el reconocimiento → 403', r.s === 403);
  r = await call('POST', '/api/identificar', { token: T, body: { imagen: img, categorias: ['Bebidas', 'Snacks'] } });
  t('dueño reconoce varios productos en una foto', r.s === 200 && r.j.productos.length === 2 && r.j.productos[0].nombre === 'Churros Diana Picantes 40 g' && r.j.productos[0].codigo_barras === '7421001234567' && r.j.productos[0].cantidad === 2 && r.j.productos[1].caja[2] === 1000);
  t('la foto y las categorías se envían a la IA con la herramienta', sent && sent.messages[0].content[0].type === 'image' && /Snacks/.test(sent.messages[0].content[1].text) && sent.tool_choice.name === 'registrar_productos');
  globalThis.fetch = async (u, o) => String(u).includes('api.anthropic.com') ? new Response('{"error":"x"}', { status: 500 }) : of(u, o);
  const ce = console.error; console.error = () => {};
  r = await call('POST', '/api/identificar', { token: T, body: { imagen: img } }); console.error = ce; t('falla de la IA → 502 sin detalles internos', r.s === 502 && !/x"/.test(r.j.error));
  globalThis.fetch = of; delete env.ANTHROPIC_API_KEY;
  // Workers AI (gratis): primero formato image_url; si falla, campo image
  let calls = [];
  env.AI = { run: async (model, inp) => { calls.push(inp); if (Array.isArray(inp.messages[1].content)) throw new Error('formato no admitido');
    return { response: 'Aquí está: ```json\n{"productos":[{"nombre":"Galletas Pozuelo Chiky 6 pack","categoria":"Snacks","isv":15,"cantidad_en_foto":2,"caja":[10,20,500,600],"confianza":"alta"}]}\n```' }; } };
  r = await call('POST', '/api/identificar', { token: T, body: { imagen: 'data:image/jpeg;base64,' + Buffer.from('foto de prueba '.repeat(20)).toString('base64') } });
  t('Workers AI gratis reconoce (con respaldo de formato)', r.s === 200 && r.j.productos[0].nombre === 'Galletas Pozuelo Chiky 6 pack' && r.j.productos[0].cantidad === 2 && calls.length === 2 && Array.isArray(calls[1].image));
  env.AI = { run: async () => { throw new Error('3036: You have used up your daily free allocation of 10,000 neurons'); } };
  const ce2 = console.error; console.error = () => {};
  r = await call('POST', '/api/identificar', { token: T, body: { imagen: img } }); console.error = ce2; t('se acabó lo gratis del día → mensaje claro', r.s === 502 && /gratis de hoy/.test(r.j.error));
  delete env.AI;
  // código de barras en Open Food Facts
  globalThis.fetch = async (u, o) => String(u).includes('openfoodfacts.org') ? new Response(JSON.stringify(String(u).includes('7501055300075') ? { status: 1, product: { product_name: 'Coca-Cola', brands: 'Coca-Cola', quantity: '355 ml' } } : { status: 0 }), { headers: { 'content-type': 'application/json' } }) : of(u, o);
  r = await call('GET', '/api/codigo/7501055300075', { token: T }); t('código de barras encontrado en Open Food Facts', r.s === 200 && r.j.encontrado && r.j.nombre === 'Coca-Cola 355 ml');
  r = await call('GET', '/api/codigo/7421999999999', { token: T }); t('código desconocido → no encontrado', r.s === 200 && r.j.encontrado === false);
  r = await call('GET', '/api/codigo/7501055300075', { token: TV }); t('vendedor no consulta códigos → 403', r.s === 403);
  globalThis.fetch = of; }
// bitácora
r = await call('POST', '/api/logs', { token: TV, body: { accion: 'cierre', detalle: 'prueba' } }); t('app registra evento', r.s === 200);
r = await call('GET', '/api/logs', { token: TV }); t('vendedor NO ve la bitácora → 403', r.s === 403);
r = await call('GET', '/api/logs', { token: T }); t('dueño ve la bitácora con escrituras resumidas', r.s === 200 && r.j.logs.some((l) => l.accion === 'guardar' && l.col === 'ventas' && /facturas/.test(l.detalle)) && r.j.logs.some((l) => l.accion === 'app:cierre'));
// Face ID (passkeys) con una llave generada aquí
{ const ORI = 'http://localhost:8080'; const enc = new TextEncoder();
  const b64u = (b) => Buffer.from(b).toString('base64url');
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const spki = b64u(await crypto.subtle.exportKey('spki', kp.publicKey));
  const toDer = (raw) => { const enc1 = (x) => { let i = 0; while (i < x.length - 1 && x[i] === 0) i++; x = x.slice(i); if (x[0] & 0x80) x = Buffer.concat([Buffer.from([0]), x]); return Buffer.concat([Buffer.from([2, x.length]), x]); };
    const r = enc1(Buffer.from(raw.slice(0, 32))), s2 = enc1(Buffer.from(raw.slice(32))); return Buffer.concat([Buffer.from([0x30, r.length + s2.length]), r, s2]); };
  const authData = async (flags) => Buffer.concat([Buffer.from(await crypto.subtle.digest('SHA-256', enc.encode('localhost'))), Buffer.from([flags]), Buffer.from([0, 0, 0, 1])]);
  const sign = async (ad, cd) => { const h = Buffer.from(await crypto.subtle.digest('SHA-256', cd)); return toDer(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, Buffer.concat([ad, h])))); };
  r = await call('POST', '/api/passkey/register/options', { token: TV, body: {} }); t('pedir registro de Face ID', r.s === 200 && r.j.challenge);
  let cd = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: r.j.challenge, origin: ORI }));
  r = await call('POST', '/api/passkey/register', { token: TV, body: { id: 'cred-1', publicKey: spki, alg: -7, clientDataJSON: b64u(cd), nombre: 'iPhone' } }); t('activar Face ID', r.s === 201);
  r = await call('POST', '/api/passkey/register', { token: TV, body: { id: 'cred-2', publicKey: spki, alg: -7, clientDataJSON: b64u(cd), nombre: 'iPhone' } }); t('reto usado dos veces → 400', r.s === 400);
  const login = async (over = {}, flags = 0x05, ip) => { const o = await call('POST', '/api/passkey/login/options', { body: {}, ip });
    const c = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: o.j.challenge, origin: over.origin || ORI })); const ad = await authData(flags);
    return call('POST', '/api/passkey/login', { body: { id: over.id || 'cred-1', clientDataJSON: b64u(c), authenticatorData: b64u(ad), signature: b64u(over.badSig ? Buffer.alloc(70, 1) : await sign(ad, c)) }, ip }); };
  r = await login(); t('entrar con Face ID → token del vendedor', r.s === 200 && r.j.usuario.rol === 'vendedor' && r.j.token);
  const TF = r.j.token; r = await call('GET', '/api/docs/productos', { token: TF }); t('el token de Face ID sirve', r.s === 200);
  r = await login({ badSig: true }); t('firma falsa → 401', r.s === 401);
  r = await login({}, 0x01); t('sin verificación de usuario (Face ID) → 401', r.s === 401);
  r = await login({ origin: 'https://malo.com' }); t('origen ajeno → 403', r.s === 403);
  r = await login({ id: 'no-existe' }); t('llave desconocida → 401', r.s === 401);
  r = await call('GET', '/api/passkeys', { token: TV }); t('ver mis teléfonos con Face ID', r.s === 200 && r.j.passkeys.length === 1 && r.j.passkeys[0].ultimo_uso);
  r = await call('DELETE', '/api/passkeys/cred-1', { token: TV }); t('quitar Face ID', r.s === 200);
  r = await login(); t('Face ID quitado ya no entra', r.s === 401);
  r = await call('GET', '/api/logs', { token: T }); t('bitácora registra Face ID', r.j.logs.some((l) => l.accion === 'login_faceid') && r.j.logs.some((l) => l.accion === 'activar_faceid'));
}
// empresas separadas
{ r = await call('POST', '/api/users', { token: T, body: { nombre: 'Ana AAGG', rol: 'vendedor', pin: '333333', empresa: 'aagg' } }); t('crear usuario de AAGG', r.s === 201 && r.j.usuario.empresa === 'aagg'); const AID = r.j.usuario.id;
  r = await call('POST', '/api/users', { token: T, body: { nombre: 'X', rol: 'vendedor', pin: '444444', empresa: 'Mala Empresa' } }); t('empresa no válida → 400', r.s === 400);
  r = await call('POST', '/api/login', { body: { pin: '333333' } }); const TA = r.j.token; t('login trae la empresa del usuario', r.j.usuario.empresa === 'aagg');
  await call('PUT', '/api/docs/productos/aagg~p1', { token: T, body: { data: { n: 'Hospedaje 5to piso', p: 850 } } });
  await call('PUT', '/api/docs/config/aagg~main', { token: T, body: { data: { nombre: 'Distribuidora e Inversiones AAGG' } } });
  await call('PUT', '/api/docs/vendedores/aagg~' + AID, { token: T, body: { data: { n: 'Ana', pe: '002', sig: 50, act: true } } });
  r = await call('GET', '/api/docs/productos', { token: TA }); t('AAGG solo ve productos de AAGG', r.s === 200 && r.j.docs.length >= 1 && r.j.docs.every((d) => d.id.startsWith('aagg~')));
  r = await call('GET', '/api/docs/config', { token: TA }); t('AAGG no ve la configuración de la tienda', r.j.docs.every((d) => d.id.startsWith('aagg~')));
  r = await call('GET', '/api/docs/config/main', { token: TA }); t('AAGG no lee un documento de la tienda → 404', r.s === 404);
  r = await call('PUT', `/api/docs/ventas/aagg~2026-12-07_${AID}`, { token: TA, body: { data: { items: [{ num: '000-002-01-00000050', total: 977.5 }] } } }); t('AAGG guarda su venta', r.s === 200);
  r = await call('PUT', `/api/docs/ventas/2026-12-07_${AID}`, { token: TA, body: { data: { items: [] } } }); t('AAGG no escribe en la tienda → 403', r.s === 403);
  r = await call('PUT', '/api/docs/vendedores/aagg~' + AID, { token: TA, body: { data: { n: 'Ana', pe: '002', sig: 51, act: true } } }); t('AAGG avanza su correlativo', r.s === 200);
  await call('PUT', `/api/docs/ventas/aagg~2026-12-07_${AID}`, { token: TA, body: { data: { items: [{ id: 'sA1', num: '000-002-01-00000050', total: 977.5 }] } } });
  r = await call('PUT', '/api/docs/anulaciones/aagg~sA1', { token: TA, body: { data: { mot: 'x', fecha: '2026-12-07', vid: AID } } }); t('vendedor no anula sin reemplazo → 403', r.s === 403);
  r = await call('PUT', '/api/docs/anulaciones/aagg~sOTRA', { token: TA, body: { data: { mot: 'Corregida', sust: '000-002-01-00000051', fecha: '2026-12-07', vid: AID } } }); t('vendedor no anula facturas que no son suyas → 403', r.s === 403);
  r = await call('PUT', '/api/docs/anulaciones/aagg~sA1', { token: TA, body: { data: { mot: 'Corregida: reemplazada por 000-002-01-00000051', sust: '000-002-01-00000051', fecha: '2026-12-07', vid: AID } } }); t('vendedor corrige SU factura (anula al reemplazar)', r.s === 200);
  r = await call('PUT', '/api/docs/anulaciones/aagg~sA1', { token: TA, body: { data: { mot: 'otra', sust: 'x', fecha: '2026-12-07', vid: AID } } }); t('no se puede volver a tocar una anulación → 403', r.s === 403);
  r = await call('PUT', '/api/docs/clientes/aagg~c1', { token: TA, body: { data: { n: 'AMERICAN FOOD AND SNACKS DISTRIBUTORS S.A', rtn: '08019016873351' } } }); t('AAGG guarda clientes', r.s === 200);
  const TT = (await call('POST', '/api/login', { body: { pin: '111111' }, ip: '7.7.7.7' })).j.token;
  r = await call('POST', '/api/users', { token: TT, body: { nombre: 'Tienda 2', rol: 'vendedor', pin: '555555' } }); const TT2 = (await call('POST', '/api/login', { body: { pin: '555555' }, ip: '7.7.7.8' })).j.token;
  r = await call('GET', '/api/docs/ventas', { token: TT2 }); t('la tienda no ve ventas de AAGG', r.j.docs.every((d) => !d.id.includes('~')));
  r = await call('GET', '/api/docs/clientes', { token: TT2 }); t('la tienda no ve clientes de AAGG', r.j.docs.every((d) => !d.id.includes('~')));
  r = await call('GET', '/api/docs/ventas', { token: T }); t('el dueño ve las dos empresas', r.j.docs.some((d) => d.id.startsWith('aagg~')) && r.j.docs.some((d) => !d.id.includes('~')));
}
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
