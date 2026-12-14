// Caja y Facturación · API (Cloudflare Worker, módulo ES)
const ROLES = ['dueno', 'vendedor'];
// Empresas: los documentos de la empresa principal ("tienda") no llevan prefijo; los de otra empresa se guardan como "<empresa>~<id>".
const EMP_RE = /^[a-z0-9]{2,12}$/;
const empOfId = (id) => (id.includes('~') ? id.slice(0, id.indexOf('~')) : id.startsWith('_') ? '_' : 'tienda');
const baseId = (id) => (id.includes('~') ? id.slice(id.indexOf('~') + 1) : id);
const canSeeId = (u, id) => u.rol === 'dueno' || empOfId(id) === (u.empresa || 'tienda');
let empReady = false;
async function ensureEmp(env) {
  if (empReady) return;
  try { await env.DB.prepare("ALTER TABLE users ADD COLUMN empresa TEXT NOT NULL DEFAULT 'tienda'").run(); } catch (e) { /* ya existe */ }
  empReady = true;
}
const pubUser = (u) => ({ id: u.id, nombre: u.nombre, rol: u.rol, empresa: u.empresa || 'tienda' });
const COLS = ['config', 'productos', 'vendedores', 'ventas', 'anulaciones', 'cierres', 'movs', 'clientes', 'dias'];
const OWNER_ONLY = new Set(['movs', 'dias']);                              // solo el dueño lee y escribe
const OWNER_WRITE = new Set(['config', 'productos', 'anulaciones']); // el vendedor solo lee
const OWN_SUFFIX = new Set(['ventas', 'cierres']);                 // el vendedor escribe solo los suyos (id termina en _<suId>)
const ID_RE = /^[\w.~:@+-]{1,200}$/;
const MAX_DOC = 512 * 1024, MAX_FILE = 10 * 1024 * 1024;
const TOKEN_TTL = 12 * 3600 * 1000, LOCK_MS = 15 * 60 * 1000, MAX_FAILS = 8, PBKDF2_ITER = 100000;

const enc = new TextEncoder();
const b64u = (buf) => { let s = ''; const b = new Uint8Array(buf); for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64u = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; const bin = atob(s); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
const rand = (n) => { const u = new Uint8Array(n); crypto.getRandomValues(u); return u; };
function safeEq(a, b) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }

async function hashPin(pin, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const salt = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITER }, key, 256));
}
async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
async function makeToken(env, u) {
  const exp = Date.now() + TOKEN_TTL;
  const p = b64u(enc.encode(JSON.stringify({ uid: u.id, nombre: u.nombre, rol: u.rol, exp })));
  return { token: p + '.' + (await hmac(env.TOKEN_SECRET, p)), exp };
}
async function readToken(env, tok) {
  if (!tok || tok.indexOf('.') < 1) return null;
  const [p, s] = tok.split('.');
  if (!safeEq(s || '', await hmac(env.TOKEN_SECRET, p))) return null;
  let d; try { d = JSON.parse(new TextDecoder().decode(unb64u(p))); } catch { return null; }
  if (!d.exp || d.exp < Date.now()) return null;
  const u = await env.DB.prepare('SELECT id, nombre, rol, activo, empresa FROM users WHERE id = ?').bind(d.uid).first();
  if (!u || !u.activo) return null;
  return u;
}


// ---------- Face ID / huella (WebAuthn) ----------
let pkReady = false;
async function ensurePk(env) {
  if (pkReady) return;
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS passkeys (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, pubkey TEXT NOT NULL, alg INTEGER NOT NULL, nombre TEXT, creado INTEGER NOT NULL, ultimo_uso INTEGER)').run();
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_passkeys_user ON passkeys (user_id)').run();
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS challenges (ch TEXT PRIMARY KEY, at INTEGER NOT NULL, user_id TEXT, tipo TEXT NOT NULL)').run();
  pkReady = true;
}
const CH_TTL = 5 * 60 * 1000;
async function newChallenge(env, tipo, uid) {
  const ch = b64u(rand(32)), now = Date.now();
  await env.DB.prepare('DELETE FROM challenges WHERE at < ?').bind(now - CH_TTL).run();
  await env.DB.prepare('INSERT INTO challenges (ch, at, user_id, tipo) VALUES (?,?,?,?)').bind(ch, now, uid || null, tipo).run();
  return ch;
}
async function useChallenge(env, ch, tipo, uid) {
  const r = await env.DB.prepare('SELECT * FROM challenges WHERE ch = ?').bind(String(ch || '')).first();
  if (r) await env.DB.prepare('DELETE FROM challenges WHERE ch = ?').bind(r.ch).run();
  if (!r || r.tipo !== tipo || r.at < Date.now() - CH_TTL || (uid && r.user_id !== uid)) throw new HttpError(400, 'La verificación venció. Inténtalo de nuevo.');
}
function allowedOrigins(env) { return String(env.ALLOWED_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean); }
function parseClient(env, cdB64, tipo) {
  let cd; try { cd = JSON.parse(new TextDecoder().decode(unb64u(cdB64))); } catch { throw new HttpError(400, 'Respuesta de Face ID no válida.'); }
  if (cd.type !== tipo) throw new HttpError(400, 'Respuesta de Face ID no válida.');
  if (!allowedOrigins(env).includes(cd.origin)) throw new HttpError(403, 'Origen no permitido.');
  return cd;
}
function derToRaw(der) { // firma ECDSA DER → r||s (64 bytes)
  let i = 2; if (der[1] & 0x80) i = 2 + (der[1] & 0x7f);
  const read = () => { if (der[i++] !== 0x02) throw new Error('der'); const len = der[i++]; let v = der.slice(i, i + len); i += len; while (v.length > 32 && v[0] === 0) v = v.slice(1); const o = new Uint8Array(32); o.set(v, 32 - v.length); return o; };
  const r = read(), s2 = read(); const out = new Uint8Array(64); out.set(r, 0); out.set(s2, 32); return out;
}
async function verifyAssertion(pub, alg, authData, cdRaw, sig) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', cdRaw));
  const data = new Uint8Array(authData.length + hash.length); data.set(authData, 0); data.set(hash, authData.length);
  if (alg === -7) {
    const key = await crypto.subtle.importKey('spki', pub, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(sig), data);
  }
  if (alg === -257) {
    const key = await crypto.subtle.importKey('spki', pub, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig, data);
  }
  return false;
}
async function passkeyRoutes(req, env, seg, m, u) {
  await ensurePk(env);
  if (seg[1] === 'register' && seg[2] === 'options' && m === 'POST') {
    const { results } = await env.DB.prepare('SELECT id FROM passkeys WHERE user_id = ?').bind(u.id).all();
    return json({ challenge: await newChallenge(env, 'reg', u.id), user: { id: b64u(enc.encode(u.id)), name: u.nombre, displayName: u.nombre }, exclude: results.map((r) => r.id) });
  }
  if (seg[1] === 'register' && !seg[2] && m === 'POST') {
    const b = await body(req);
    const cd = parseClient(env, b.clientDataJSON, 'webauthn.create');
    await useChallenge(env, cd.challenge, 'reg', u.id);
    const alg = Number(b.alg);
    if (![-7, -257].includes(alg)) throw new HttpError(400, 'Este teléfono usa un tipo de llave que no se admite.');
    if (!ID_RE.test(String(b.id || '')) || !b.publicKey) throw new HttpError(400, 'Respuesta de Face ID no válida.');
    let pub; try { pub = unb64u(b.publicKey); await crypto.subtle.importKey('spki', pub, alg === -7 ? { name: 'ECDSA', namedCurve: 'P-256' } : { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']); } catch { throw new HttpError(400, 'La llave de Face ID no es válida.'); }
    const nombre = String(b.nombre || 'Teléfono').slice(0, 60);
    await env.DB.prepare('INSERT OR REPLACE INTO passkeys (id, user_id, pubkey, alg, nombre, creado) VALUES (?,?,?,?,?,?)').bind(b.id, u.id, b.publicKey, alg, nombre, Date.now()).run();
    await log(env, req, u, 'activar_faceid', 'passkeys', b.id, nombre);
    return json({ ok: true }, 201);
  }
  if (!seg[1] && m === 'GET') {
    const { results } = await env.DB.prepare('SELECT id, nombre, creado, ultimo_uso FROM passkeys WHERE user_id = ? ORDER BY creado').bind(u.id).all();
    return json({ passkeys: results });
  }
  if (seg[1] && !seg[2] && m === 'DELETE') {
    const r = await env.DB.prepare('SELECT user_id FROM passkeys WHERE id = ?').bind(seg[1]).first();
    if (!r) throw new HttpError(404, 'No existe.');
    if (r.user_id !== u.id && u.rol !== 'dueno') throw new HttpError(403, 'Solo puedes quitar tu propio Face ID.');
    await env.DB.prepare('DELETE FROM passkeys WHERE id = ?').bind(seg[1]).run();
    await log(env, req, u, 'quitar_faceid', 'passkeys', seg[1]);
    return json({ ok: true });
  }
  throw new HttpError(404, 'Ruta no encontrada.');
}
async function passkeyLogin(req, env, seg, m) {
  await ensurePk(env);
  const ip = ipOf(req), now = Date.now();
  const f = await env.DB.prepare('SELECT COUNT(*) AS n FROM login_fails WHERE ip = ? AND at > ?').bind(ip, now - LOCK_MS).first();
  if (f && f.n >= MAX_FAILS) throw new HttpError(429, 'Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.');
  if (seg[2] === 'options') return json({ challenge: await newChallenge(env, 'login', null) });
  const fail = async (msg) => { await env.DB.prepare('INSERT INTO login_fails (ip, at) VALUES (?, ?)').bind(ip, now).run(); await log(env, req, null, 'faceid_fallido'); throw new HttpError(401, msg); };
  const b = await body(req);
  const cd = parseClient(env, b.clientDataJSON, 'webauthn.get');
  await useChallenge(env, cd.challenge, 'login', null);
  const pk = await env.DB.prepare('SELECT * FROM passkeys WHERE id = ?').bind(String(b.id || '')).first();
  if (!pk) return fail('Este Face ID ya no está registrado. Entra con tu PIN y vuelve a activarlo.');
  let ad, sig; try { ad = unb64u(b.authenticatorData); sig = unb64u(b.signature); } catch { return fail('Respuesta de Face ID no válida.'); }
  const rpHash = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(new URL(cd.origin).hostname)));
  if (ad.length < 37 || !rpHash.every((x, i) => x === ad[i])) return fail('Respuesta de Face ID no válida.');
  const flags = ad[32];
  if (!(flags & 0x01) || !(flags & 0x04)) return fail('Face ID no confirmó tu identidad.');
  let ok = false; try { ok = await verifyAssertion(unb64u(pk.pubkey), pk.alg, ad, unb64u(b.clientDataJSON), sig); } catch (e) { console.error('passkey verify', e); }
  if (!ok) return fail('No se pudo verificar Face ID.');
  const u = await env.DB.prepare('SELECT * FROM users WHERE id = ? AND activo = 1').bind(pk.user_id).first();
  if (!u) return fail('Tu usuario está desactivado.');
  await env.DB.prepare('UPDATE passkeys SET ultimo_uso = ? WHERE id = ?').bind(now, pk.id).run();
  await env.DB.prepare('DELETE FROM login_fails WHERE ip = ?').bind(ip).run();
  const t = await makeToken(env, u);
  await log(env, req, u, 'login_faceid', 'passkeys', pk.id, pk.nombre);
  return json({ token: t.token, exp: t.exp, usuario: pubUser(u) });
}

// ---------- reconocimiento de productos ----------
const VISION_PROMPT = (cats) => `Foto para agregar productos al catálogo de una tienda (mini súper) en Honduras. Puede haber uno o varios productos distintos.${cats.length ? ' Categorías existentes: ' + cats.join(', ') + '.' : ''}
Lee las etiquetas. Por cada producto DISTINTO da:
- nombre: corto como se vende en tienda, marca + producto + variante + tamaño (ej. "Churros Diana Picantes 40 g", "Coca-Cola lata 355 ml"), máximo 45 caracteres; no inventes el tamaño si no se ve
- marca, presentacion (tamaño o contenido)
- categoria: una de las existentes si encaja; si no, una corta en español (Bebidas, Snacks, Abarrotes, Lácteos, Limpieza, Cuidado personal, Dulces, Licores…)
- isv: 18 cervezas, licores y cigarrillos; 0 canasta básica exenta (arroz, frijoles, maíz, harina, huevos, leche fluida, pan simple, frutas y verduras frescas); 15 el resto
- codigo_barras: solo dígitos si se leen completos, si no ""
- cantidad_en_foto: unidades iguales visibles
- caja: recuadro [x, y, ancho, alto] en escala 0-1000 de la imagen
- confianza: "alta", "media" o "baja"
- nota: algo que el dueño deba revisar, o ""`;
function normProducts(list) {
  const clean = (x, n) => String(x || '').replace(/\s+/g, ' ').trim().slice(0, n);
  return (Array.isArray(list) ? list : []).slice(0, 20).map((d) => {
    d = d || {};
    const box = Array.isArray(d.caja) && d.caja.length === 4 && d.caja.every((v) => Number.isFinite(Number(v))) ? d.caja.map((v) => Math.max(0, Math.min(1000, Math.round(Number(v))))) : null;
    return { nombre: clean(d.nombre, 60), marca: clean(d.marca, 40), presentacion: clean(d.presentacion, 30), categoria: clean(d.categoria, 30) || 'General',
      isv: [0, 15, 18].includes(Number(d.isv)) ? Number(d.isv) : 15, codigo_barras: String(d.codigo_barras || '').replace(/\D/g, '').slice(0, 20),
      cantidad: Math.max(1, Math.min(999, Math.round(Number(d.cantidad_en_foto ?? d.cantidad) || 1))), caja: box,
      confianza: ['alta', 'media', 'baja'].includes(d.confianza) ? d.confianza : 'media', nota: clean(d.nota, 100) };
  }).filter((p) => p.nombre);
}
function parseJsonLoose(x) {
  if (x && typeof x === 'object') return x;
  const s = String(x || ''); const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}
async function visionWorkersAI(env, dataUrl, cats) {
  const model = env.AI_VISION_MODEL || '@cf/meta/llama-4-scout-17b-16e-instruct';
  const sys = 'Eres un asistente que cataloga productos de tienda. Responde SOLO con JSON válido con la forma {"productos":[{"nombre":"","marca":"","presentacion":"","categoria":"","isv":15,"codigo_barras":"","cantidad_en_foto":1,"caja":[0,0,1000,1000],"confianza":"alta","nota":""}]}. Si no hay productos: {"productos":[]}.';
  const text = VISION_PROMPT(cats);
  let out;
  try {
    out = await env.AI.run(model, { messages: [{ role: 'system', content: sys }, { role: 'user', content: [{ type: 'text', text }, { type: 'image_url', image_url: { url: dataUrl } }] }], max_tokens: 1500, temperature: 0.1 });
  } catch (e) {
    console.error('workers-ai formato 1', e && e.message);
    const bin = atob(dataUrl.replace(/^data:[^,]+,/, '')); const bytes = new Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    out = await env.AI.run(model, { messages: [{ role: 'system', content: sys }, { role: 'user', content: text }], image: bytes, max_tokens: 1500, temperature: 0.1 });
  }
  const j = parseJsonLoose(out && (out.response ?? out.result?.response ?? out));
  if (!j) throw new Error('respuesta sin JSON');
  return Array.isArray(j) ? j : j.productos;
}

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });

function corsHeaders(env, req) {
  const origin = req.headers.get('Origin');
  const allowed = String(env.ALLOWED_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-File-Name, X-Setup-Key',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}
const ipOf = (req) => req.headers.get('CF-Connecting-IP') || req.headers.get('X-Forwarded-For') || 'local';

async function log(env, req, u, accion, col = null, docId = null, detalle = null) {
  try {
    await env.DB.prepare('INSERT INTO logs (at, user_id, user_nombre, accion, col, doc_id, detalle, ip) VALUES (?,?,?,?,?,?,?,?)')
      .bind(Date.now(), u ? u.id : null, u ? u.nombre : null, String(accion).slice(0, 80), col, docId, detalle ? String(detalle).slice(0, 500) : null, ipOf(req)).run();
  } catch (e) { console.error('log', e); }
}
async function body(req) { try { return await req.json(); } catch { throw new HttpError(400, 'El cuerpo de la petición no es válido.'); } }

function summary(col, data) {
  if (!data || typeof data !== 'object') return '';
  if (col === 'ventas' && Array.isArray(data.items)) { const s = data.items[data.items.length - 1]; return s ? `${data.items.length} facturas; última ${s.num || ''} L ${s.total ?? ''}` : '0 facturas'; }
  if (col === 'productos') return `${data.n ?? ''} · L ${data.p ?? ''}`;
  if (col === 'movs') return `${data.tipo ?? ''} ${data.q ?? ''} ${data.pn ?? ''}`;
  if (col === 'anulaciones') return `${data.num ?? ''} · ${data.mot ?? ''}`;
  if (col === 'cierres') return `contado ${data.cont ?? ''} · dif ${data.dif ?? ''}`;
  if (col === 'dias') return `efectivo ${data.efectivo ?? ''} · depósito ${data.deposito ?? ''}${data.cerrado ? ' · cerrado' : ''}`;
  return (data.n || data.nombre || '').toString().slice(0, 80);
}

// Ventas y depósitos: un día confirmado («cerrado») ya no se cambia ni se borra, ni siquiera el dueño.
async function checkLocked(env, col, id) {
  if (col !== 'dias') return;
  const r = await env.DB.prepare('SELECT data FROM docs WHERE col = ? AND id = ? AND deleted = 0').bind(col, id).first();
  let d = {}; try { d = JSON.parse(r ? r.data : '{}'); } catch {}
  if (d && d.cerrado) throw new HttpError(409, 'Este día ya fue verificado y cerrado: no se puede cambiar.');
}
function canRead(u, col) { return u.rol === 'dueno' || !OWNER_ONLY.has(col); }
async function checkWrite(env, u, col, fullId, data) {
  if (u.rol === 'dueno') return;
  if (!canSeeId(u, fullId)) throw new HttpError(403, 'Solo puedes guardar datos de tu empresa.');
  const id = baseId(fullId);
  if (col === 'anulaciones') {
    // El vendedor solo puede anular SU factura cuando la corrige (la reemplaza con otra nueva)
    if (!data || data.vid !== u.id || !data.sust || !data.fecha || !/^\d{4}-\d{2}-\d{2}$/.test(String(data.fecha))) throw new HttpError(403, 'Solo el dueño puede anular facturas.');
    const pre = fullId.includes('~') ? fullId.slice(0, fullId.indexOf('~') + 1) : '';
    const ya = await env.DB.prepare('SELECT 1 FROM docs WHERE col = ? AND id = ? AND deleted = 0').bind('anulaciones', fullId).first();
    if (ya) throw new HttpError(403, 'Esa factura ya estaba anulada.');
    const v = await env.DB.prepare('SELECT data FROM docs WHERE col = ? AND id = ? AND deleted = 0').bind('ventas', `${pre}${data.fecha}_${u.id}`).first();
    let items = []; try { items = JSON.parse(v ? v.data : '{}').items || []; } catch {}
    if (!items.some((x) => x && x.id === baseId(fullId))) throw new HttpError(403, 'Solo puedes corregir tus propias facturas.');
    return;
  }
  if (OWNER_ONLY.has(col) || OWNER_WRITE.has(col)) throw new HttpError(403, 'Solo el dueño puede modificar esto.');
  if (OWN_SUFFIX.has(col) && !id.endsWith('_' + u.id)) throw new HttpError(403, 'Solo puedes guardar tus propios registros.');
  if (col === 'vendedores') {
    if (id !== u.id) throw new HttpError(403, 'Solo puedes actualizar tu propia caja.');
    const row = await env.DB.prepare('SELECT data FROM docs WHERE col = ? AND id = ? AND deleted = 0').bind(col, fullId).first();
    if (!row) throw new HttpError(403, 'Tu caja no está configurada. Pide al dueño que la cree.');
    const old = JSON.parse(row.data); const a = { ...old }, b = { ...data }; delete a.sig; delete b.sig;
    if (JSON.stringify(Object.keys(a).sort().map((k) => [k, a[k]])) !== JSON.stringify(Object.keys(b).sort().map((k) => [k, b[k]])) || !(Number(data.sig) >= Number(old.sig || 1)))
      throw new HttpError(403, 'Solo el dueño puede cambiar los datos de la caja.');
  }
}

async function route(req, env) {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/\/+$/, '').split('/').filter(Boolean); // ['api', ...]
  if (parts[0] !== 'api') throw new HttpError(404, 'Ruta no encontrada.');
  const m = req.method, seg = parts.slice(1);
  await ensureEmp(env);

  if (seg[0] === 'health' && m === 'GET') {
    let db = 'ok'; try { await env.DB.prepare('SELECT 1').first(); } catch (e) { console.error(e); db = 'error'; }
    return json({ ok: db === 'ok', servicio: 'caja-facturacion-api', db, hora: Date.now() });
  }

  if (seg[0] === 'setup' && m === 'POST') {
    const key = req.headers.get('X-Setup-Key') || '';
    if (!env.SETUP_KEY || !safeEq(key, env.SETUP_KEY)) throw new HttpError(403, 'Clave de configuración incorrecta.');
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
    if (n && n.n > 0) throw new HttpError(409, 'El sistema ya fue configurado.');
    const b = await body(req);
    const nombre = String(b.nombre || '').trim(), pin = String(b.pin || '');
    if (!nombre) throw new HttpError(400, 'Escribe el nombre del dueño.');
    if (!/^\d{6,12}$/.test(pin)) throw new HttpError(400, 'El PIN debe tener de 6 a 12 dígitos.');
    const u = await createUser(env, nombre, 'dueno', pin);
    await log(env, req, u, 'setup', null, null, 'Dueño creado');
    return json({ ok: true, usuario: pubUser(u) }, 201);
  }

  if (seg[0] === 'login' && m === 'POST') {
    const ip = ipOf(req), now = Date.now();
    const f = await env.DB.prepare('SELECT COUNT(*) AS n FROM login_fails WHERE ip = ? AND at > ?').bind(ip, now - LOCK_MS).first();
    if (f && f.n >= MAX_FAILS) throw new HttpError(429, 'Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.');
    const b = await body(req); const pin = String(b.pin || '');
    let found = null;
    if (/^\d{4,12}$/.test(pin)) {
      const { results } = await env.DB.prepare('SELECT * FROM users WHERE activo = 1').all();
      for (const u of results) if (safeEq(await hashPin(pin, u.salt), u.pin_hash)) { found = u; break; }
    }
    if (!found) {
      await env.DB.prepare('INSERT INTO login_fails (ip, at) VALUES (?, ?)').bind(ip, now).run();
      await env.DB.prepare('DELETE FROM login_fails WHERE at < ?').bind(now - 24 * 3600 * 1000).run();
      await log(env, req, null, 'login_fallido');
      throw new HttpError(401, 'PIN incorrecto.');
    }
    await env.DB.prepare('DELETE FROM login_fails WHERE ip = ?').bind(ip).run();
    const t = await makeToken(env, found);
    await log(env, req, found, 'login');
    return json({ token: t.token, exp: t.exp, usuario: pubUser(found) });
  }

  if (seg[0] === 'passkey' && seg[1] === 'login' && m === 'POST') return passkeyLogin(req, env, seg, m);

  // ---- todo lo demás requiere sesión
  let tok = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!tok && seg[0] === 'files' && m === 'GET') tok = url.searchParams.get('t') || '';
  const u = await readToken(env, tok);
  if (!u) throw new HttpError(401, 'Tu sesión venció. Vuelve a entrar con tu PIN.');
  const owner = () => { if (u.rol !== 'dueno') throw new HttpError(403, 'Solo el dueño puede hacer esto.'); };

  if (seg[0] === 'passkey' || seg[0] === 'passkeys') return passkeyRoutes(req, env, seg, m, u);
  if (seg[0] === 'me' && m === 'GET') return json({ usuario: pubUser(u) });

  if (seg[0] === 'codigo' && seg[1] && m === 'GET') {
    // Busca un código de barras en Open Food Facts (gratis, sin clave)
    owner();
    const code = String(seg[1]).replace(/\D/g, '');
    if (code.length < 6 || code.length > 14) throw new HttpError(400, 'Código no válido.');
    let r; try { r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?fields=product_name,product_name_es,generic_name_es,brands,quantity,categories`, { headers: { 'User-Agent': 'CajaFacturacion/1.0 (corporaciongutierrez.com)' } }); } catch (e) { console.error('off', e); return json({ encontrado: false }); }
    if (!r.ok) return json({ encontrado: false });
    let j; try { j = await r.json(); } catch { return json({ encontrado: false }); }
    const p = j && j.status === 1 && j.product;
    if (!p) return json({ encontrado: false });
    const name = String(p.product_name_es || p.product_name || p.generic_name_es || '').trim();
    const brand = String(p.brands || '').split(',')[0].trim();
    const qty = String(p.quantity || '').trim();
    let nombre = name; if (brand && !name.toLowerCase().includes(brand.toLowerCase())) nombre = brand + ' ' + nombre; if (qty && !nombre.includes(qty)) nombre += ' ' + qty;
    nombre = nombre.replace(/\s+/g, ' ').trim().slice(0, 60);
    return json({ encontrado: !!nombre, nombre, marca: brand, presentacion: qty });
  }

  if (seg[0] === 'identificar' && m === 'POST') {
    // Reconoce un producto en una foto con IA (solo dueño)
    owner();
    if (!env.AI && !env.ANTHROPIC_API_KEY) throw new HttpError(503, 'La identificación por foto todavía no está activada en el servidor.');
    const raw = await req.text();
    if (raw.length > 3 * 1024 * 1024) throw new HttpError(413, 'La foto es demasiado grande.');
    let b; try { b = JSON.parse(raw); } catch { throw new HttpError(400, 'Foto no válida.'); }
    const img = String(b.imagen || '').replace(/^data:image\/\w+;base64,/, '');
    const mt = /^data:(image\/(jpeg|png|webp));/.exec(String(b.imagen || ''))?.[1] || 'image/jpeg';
    if (img.length < 100) throw new HttpError(400, 'Falta la foto.');
    const cats = Array.isArray(b.categorias) ? b.categorias.map(String).slice(0, 40) : [];
    let productos;
    if (env.AI) {
      try { productos = normProducts(await visionWorkersAI(env, 'data:' + mt + ';base64,' + img, cats)); }
      catch (e) { console.error('identificar workers-ai', e && (e.stack || e.message)); throw new HttpError(502, String(e && e.message || '').includes('3036') || /limit|quota|neuron/i.test(String(e && e.message)) ? 'Se acabó el reconocimiento gratis de hoy. Mañana vuelve a funcionar; mientras tanto use «Agregar producto».' : 'No se pudo reconocer la foto. Intente de nuevo, más cerca y con buena luz.'); }
    } else {
      const item = { type: 'object', properties: {
        nombre: { type: 'string', description: 'Nombre corto como se vende en una tienda: marca + producto + variante + tamaño. Ej.: "Churros Diana Picantes 40 g", "Coca-Cola lata 355 ml". Máximo 45 caracteres.' },
        marca: { type: 'string' },
        presentacion: { type: 'string', description: 'Tamaño o contenido: 40 g, 355 ml, 1 L, 12 unidades…' },
        categoria: { type: 'string', description: 'Usa una de las categorías existentes si alguna encaja; si no, propone una corta en español (Bebidas, Snacks, Abarrotes, Lácteos, Limpieza, Cuidado personal, Dulces, Licores…)' },
        isv: { type: 'integer', enum: [0, 15, 18], description: 'Sugerencia de ISV en Honduras: 18 cervezas, licores y cigarrillos; 0 canasta básica exenta (arroz, frijoles, maíz, harina, huevos, leche fluida, pan simple, frutas y verduras frescas…); 15 el resto.' },
        codigo_barras: { type: 'string', description: 'Solo los dígitos del código de barras si se leen completos; si no, vacío.' },
        cantidad_en_foto: { type: 'integer', description: 'Cuántas unidades iguales de este producto se ven en la foto (1 si solo una).' },
        caja: { type: 'array', items: { type: 'integer' }, description: 'Recuadro del producto en la foto como [x, y, ancho, alto] en escala 0-1000 respecto al ancho y alto de la imagen.' },
        confianza: { type: 'string', enum: ['alta', 'media', 'baja'] },
        nota: { type: 'string', description: 'Algo que el dueño deba revisar (máx. 80 caracteres), o vacío.' },
      }, required: ['nombre', 'categoria', 'isv', 'confianza'] };
      const tool = { name: 'registrar_productos', description: 'Registra cada producto distinto que se ve en la foto, para el catálogo de una tienda en Honduras.',
        input_schema: { type: 'object', properties: { productos: { type: 'array', items: item, description: 'Un elemento por cada producto distinto (no repetir unidades iguales). Vacío si no hay productos.' } }, required: ['productos'] } };
      const prompt = VISION_PROMPT(cats) + '\nRegistra cada producto distinto con la herramienta.';
      let r;
      try {
        r = await fetch('https://api.anthropic.com/v1/messages', {
          method: 'POST',
          headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
          body: JSON.stringify({ model: env.AI_MODEL || 'claude-sonnet-5-5', max_tokens: 2500, tools: [tool], tool_choice: { type: 'tool', name: 'registrar_productos' },
            messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mt, data: img } }, { type: 'text', text: prompt }] }] }),
        });
      } catch (e) { console.error('identificar fetch', e); throw new HttpError(502, 'No se pudo conectar con el reconocimiento de fotos. Intente de nuevo.'); }
      if (!r.ok) { console.error('identificar', r.status, (await r.text()).slice(0, 500)); throw new HttpError(502, r.status === 429 ? 'El reconocimiento está ocupado. Espere un momento e intente de nuevo.' : 'No se pudo reconocer la foto. Intente de nuevo.'); }
      const j = await r.json();
      const out = (j.content || []).find((x) => x.type === 'tool_use');
      if (!out || !out.input) throw new HttpError(502, 'No se pudo reconocer la foto. Intente de nuevo.');
      productos = normProducts(out.input.productos);
    }
    const res = { productos };
    await log(env, req, u, 'identificar_foto', 'productos', null, productos.map((p) => p.nombre).join(', ').slice(0, 400) || 'sin productos');
    return json(res);
  }

  if (seg[0] === 'img' && m === 'GET') {
    // Descarga una imagen de internet para usarla como foto de producto (solo dueño)
    owner();
    let t; try { t = new URL(url.searchParams.get('u') || ''); } catch { throw new HttpError(400, 'El enlace no es válido.'); }
    if (!/^https?:$/.test(t.protocol)) throw new HttpError(400, 'El enlace debe empezar con https://');
    let r; try { r = await fetch(t.toString(), { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 (CajaFacturacion)', Accept: 'image/*' } }); } catch (e) { console.error('img', e); throw new HttpError(502, 'No se pudo descargar la imagen de ese enlace.'); }
    if (!r.ok) throw new HttpError(502, 'No se pudo descargar la imagen de ese enlace.');
    const ct = (r.headers.get('content-type') || '').split(';')[0].trim();
    if (!ct.startsWith('image/')) throw new HttpError(415, 'Ese enlace no es una imagen. Mantenga presionada la foto y elija «Copiar dirección de imagen».');
    const buf = await r.arrayBuffer();
    if (buf.byteLength > 8 * 1024 * 1024) throw new HttpError(413, 'La imagen es demasiado grande (máximo 8 MB).');
    return new Response(buf, { headers: { 'Content-Type': ct, 'Cache-Control': 'no-store' } });
  }

  if (seg[0] === 'docs') {
    const col = seg[1];
    if (!COLS.includes(col)) throw new HttpError(404, 'Colección no válida.');
    if (!canRead(u, col)) throw new HttpError(403, 'Solo el dueño puede ver esto.');
    if (seg.length === 2 && m === 'GET') {
      const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
      const { results } = await env.DB.prepare('SELECT id, data, updated_at, updated_by, deleted FROM docs WHERE col = ? AND updated_at > ? ORDER BY updated_at LIMIT 5000').bind(col, since).all();
      return json({ col, now: Date.now(), docs: results.filter((r) => canSeeId(u, r.id)).map((r) => ({ id: r.id, data: r.deleted ? null : JSON.parse(r.data), updated_at: r.updated_at, updated_by: r.updated_by, deleted: !!r.deleted })) });
    }
    const id = seg.slice(2).join('/');
    if (seg.length !== 3 || !ID_RE.test(id)) throw new HttpError(400, 'Identificador no válido.');
    if (m === 'GET') {
      const r = await env.DB.prepare('SELECT data, updated_at, deleted FROM docs WHERE col = ? AND id = ?').bind(col, id).first();
      if (!r || r.deleted || !canSeeId(u, id)) throw new HttpError(404, 'No existe.');
      return json({ id, data: JSON.parse(r.data), updated_at: r.updated_at });
    }
    if (m === 'PUT') {
      const raw = await req.text();
      if (raw.length > MAX_DOC) throw new HttpError(413, 'El documento es demasiado grande (máximo 512 KB).');
      let b; try { b = JSON.parse(raw); } catch { throw new HttpError(400, 'El documento no es JSON válido.'); }
      const data = b && typeof b === 'object' && b.data && typeof b.data === 'object' && !Array.isArray(b.data) ? b.data : null;
      if (!data) throw new HttpError(400, 'Falta el documento.');
      const str = JSON.stringify(data);
      if (str.length > MAX_DOC) throw new HttpError(413, 'El documento es demasiado grande (máximo 512 KB).');
      await checkWrite(env, u, col, id, data);
      await checkLocked(env, col, id);
      const now = Date.now();
      await env.DB.prepare('INSERT INTO docs (col, id, data, updated_at, updated_by, deleted) VALUES (?,?,?,?,?,0) ON CONFLICT(col, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at, updated_by = excluded.updated_by, deleted = 0')
        .bind(col, id, str, now, u.id).run();
      await log(env, req, u, 'guardar', col, id, summary(col, data));
      return json({ ok: true, id, updated_at: now });
    }
    if (m === 'DELETE') {
      owner();
      await checkLocked(env, col, id);
      const now = Date.now();
      await env.DB.prepare('UPDATE docs SET deleted = 1, updated_at = ?, updated_by = ? WHERE col = ? AND id = ?').bind(now, u.id, col, id).run();
      await log(env, req, u, 'borrar', col, id);
      return json({ ok: true, id, updated_at: now });
    }
  }

  if (seg[0] === 'files') {
    if (m === 'POST' && seg.length === 1) {
      const name = decodeURIComponent(req.headers.get('X-File-Name') || 'archivo').replace(/[^\w.\-]+/g, '_').slice(-80) || 'archivo';
      const len = Number(req.headers.get('Content-Length') || 0);
      if (len > MAX_FILE) throw new HttpError(413, 'El archivo pasa de 10 MB.');
      const buf = await req.arrayBuffer();
      if (!buf.byteLength) throw new HttpError(400, 'El archivo está vacío.');
      if (buf.byteLength > MAX_FILE) throw new HttpError(413, 'El archivo pasa de 10 MB.');
      const d = new Date(), key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}/${hex(rand(8))}-${name}`;
      const tipo = req.headers.get('Content-Type') || 'application/octet-stream';
      await env.FILES.put(key, buf, { httpMetadata: { contentType: tipo } });
      await env.DB.prepare('INSERT INTO files (key, nombre, tipo, bytes, at, user_id) VALUES (?,?,?,?,?,?)').bind(key, name, tipo, buf.byteLength, Date.now(), u.id).run();
      await log(env, req, u, 'subir_archivo', 'files', key, `${name} (${buf.byteLength} bytes)`);
      return json({ ok: true, key }, 201);
    }
    const key = seg.slice(1).map(decodeURIComponent).join('/');
    if (!key || !/^\d{4}-\d{2}\/[\w.\-]+$/.test(key)) throw new HttpError(400, 'Archivo no válido.');
    if (m === 'GET') {
      const o = await env.FILES.get(key);
      if (!o) throw new HttpError(404, 'El archivo no existe.');
      return new Response(o.body, { headers: { 'Content-Type': (o.httpMetadata && o.httpMetadata.contentType) || 'application/octet-stream', 'Cache-Control': 'private, max-age=3600' } });
    }
    if (m === 'DELETE') {
      owner();
      await env.FILES.delete(key);
      await env.DB.prepare('DELETE FROM files WHERE key = ?').bind(key).run();
      await log(env, req, u, 'borrar_archivo', 'files', key);
      return json({ ok: true });
    }
  }

  if (seg[0] === 'logs') {
    if (m === 'GET') {
      owner();
      const desde = Number(url.searchParams.get('desde')) || Date.now() - 7 * 86400000;
      const { results } = await env.DB.prepare('SELECT * FROM logs WHERE at >= ? ORDER BY at DESC LIMIT 1000').bind(desde).all();
      return json({ logs: results });
    }
    if (m === 'POST') {
      const b = await body(req);
      await log(env, req, u, 'app:' + String(b.accion || 'evento').slice(0, 40), null, null, b.detalle);
      return json({ ok: true });
    }
  }

  if (seg[0] === 'users') {
    owner();
    if (m === 'GET' && seg.length === 1) {
      const { results } = await env.DB.prepare('SELECT id, nombre, rol, activo, creado, empresa FROM users ORDER BY creado').all();
      return json({ users: results.map((r) => ({ ...r, activo: !!r.activo })) });
    }
    if (m === 'POST' && seg.length === 1) {
      const b = await body(req);
      const nombre = String(b.nombre || '').trim(), rol = String(b.rol || ''), pin = String(b.pin || ''), empresa = rol === 'dueno' ? 'tienda' : String(b.empresa || 'tienda');
      if (!nombre) throw new HttpError(400, 'Escribe el nombre.');
      if (!ROLES.includes(rol)) throw new HttpError(400, 'Rol no válido.');
      if (!EMP_RE.test(empresa)) throw new HttpError(400, 'Empresa no válida.');
      if (!/^\d{6,12}$/.test(pin)) throw new HttpError(400, 'El PIN debe tener de 6 a 12 dígitos.');
      await pinFree(env, pin);
      const nu = await createUser(env, nombre, rol, pin, empresa);
      await log(env, req, u, 'crear_usuario', 'users', nu.id, `${nombre} (${rol}, ${empresa})`);
      return json({ ok: true, usuario: { id: nu.id, nombre, rol, empresa, activo: true } }, 201);
    }
    if (m === 'POST' && seg.length === 2) {
      const id = seg[1];
      const row = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
      if (!row) throw new HttpError(404, 'El usuario no existe.');
      const b = await body(req);
      if (b.nombre !== undefined) { const n = String(b.nombre).trim(); if (!n) throw new HttpError(400, 'Escribe el nombre.'); await env.DB.prepare('UPDATE users SET nombre = ? WHERE id = ?').bind(n, id).run(); }
      if (b.empresa !== undefined) { const e = String(b.empresa); if (!EMP_RE.test(e)) throw new HttpError(400, 'Empresa no válida.'); await env.DB.prepare('UPDATE users SET empresa = ? WHERE id = ?').bind(e, id).run(); }
      if (b.activo !== undefined) {
        if (!b.activo && id === u.id) throw new HttpError(400, 'No puedes desactivarte a ti mismo.');
        await env.DB.prepare('UPDATE users SET activo = ? WHERE id = ?').bind(b.activo ? 1 : 0, id).run();
      }
      if (b.pin !== undefined) {
        const pin = String(b.pin);
        if (!/^\d{6,12}$/.test(pin)) throw new HttpError(400, 'El PIN debe tener de 6 a 12 dígitos.');
        await pinFree(env, pin, id);
        const salt = hex(rand(16));
        await env.DB.prepare('UPDATE users SET pin_hash = ?, salt = ? WHERE id = ?').bind(await hashPin(pin, salt), salt, id).run();
      }
      await log(env, req, u, 'editar_usuario', 'users', id, Object.keys(b).filter((k) => k !== 'pin').concat(b.pin !== undefined ? ['pin'] : []).join(', '));
      return json({ ok: true });
    }
    if (m === 'DELETE' && seg.length === 2) {
      const id = seg[1];
      if (id === u.id) throw new HttpError(400, 'No puedes desactivarte a ti mismo.');
      const r = await env.DB.prepare('UPDATE users SET activo = 0 WHERE id = ?').bind(id).run();
      await log(env, req, u, 'desactivar_usuario', 'users', id);
      return json({ ok: true });
    }
  }
  throw new HttpError(404, 'Ruta no encontrada.');
}
async function pinFree(env, pin, exceptId) {
  const { results } = await env.DB.prepare('SELECT id, pin_hash, salt FROM users').all();
  for (const r of results) if (r.id !== exceptId && safeEq(await hashPin(pin, r.salt), r.pin_hash)) throw new HttpError(409, 'Ese PIN ya lo usa otra persona. Elige otro.');
}
async function createUser(env, nombre, rol, pin, empresa = 'tienda') {
  const id = 'u' + hex(rand(6)), salt = hex(rand(16));
  await env.DB.prepare('INSERT INTO users (id, nombre, rol, pin_hash, salt, activo, creado, empresa) VALUES (?,?,?,?,?,1,?,?)').bind(id, nombre, rol, await hashPin(pin, salt), salt, Date.now(), empresa).run();
  return { id, nombre, rol, empresa };
}

export default {
  async fetch(req, env) {
    const cors = corsHeaders(env, req);
    if (req.method === 'OPTIONS') {
      return Object.keys(cors).length ? new Response(null, { status: 204, headers: cors }) : new Response(null, { status: 403 });
    }
    try {
      const res = await route(req, env);
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status, cors);
      console.error('Error interno', e && e.stack ? e.stack : e);
      return json({ error: 'Ocurrió un error en el servidor. Inténtalo de nuevo.' }, 500, cors);
    }
  },
};
