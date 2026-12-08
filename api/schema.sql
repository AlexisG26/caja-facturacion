-- Caja y Facturación · esquema D1
CREATE TABLE IF NOT EXISTS docs (
  col TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (col, id)
);
CREATE INDEX IF NOT EXISTS idx_docs_col_updated ON docs (col, updated_at);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  rol TEXT NOT NULL CHECK (rol IN ('dueno','vendedor')),
  pin_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  activo INTEGER NOT NULL DEFAULT 1,
  creado INTEGER NOT NULL,
  empresa TEXT NOT NULL DEFAULT 'tienda'
);

CREATE TABLE IF NOT EXISTS logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  user_id TEXT,
  user_nombre TEXT,
  accion TEXT NOT NULL,
  col TEXT,
  doc_id TEXT,
  detalle TEXT,
  ip TEXT
);
CREATE INDEX IF NOT EXISTS idx_logs_at ON logs (at);

CREATE TABLE IF NOT EXISTS login_fails (
  ip TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_fails ON login_fails (ip, at);

CREATE TABLE IF NOT EXISTS files (
  key TEXT PRIMARY KEY,
  nombre TEXT,
  tipo TEXT,
  bytes INTEGER,
  at INTEGER NOT NULL,
  user_id TEXT
);

-- Face ID / huella (WebAuthn passkeys)
CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  pubkey TEXT NOT NULL,
  alg INTEGER NOT NULL,
  nombre TEXT,
  creado INTEGER NOT NULL,
  ultimo_uso INTEGER
);
CREATE INDEX IF NOT EXISTS idx_passkeys_user ON passkeys (user_id);
CREATE TABLE IF NOT EXISTS challenges (
  ch TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  user_id TEXT,
  tipo TEXT NOT NULL
);
