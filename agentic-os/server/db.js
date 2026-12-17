import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const SCHEMA = `
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  path TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  ext TEXT,
  kind TEXT,
  size INTEGER DEFAULT 0,
  mtime INTEGER DEFAULT 0,
  hash TEXT,
  text_len INTEGER DEFAULT 0,
  indexed_at INTEGER,
  understood_at INTEGER,
  model TEXT,
  sensitivity TEXT DEFAULT 'public'
);

CREATE TABLE IF NOT EXISTS chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id INTEGER NOT NULL,
  idx INTEGER NOT NULL,
  text TEXT NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(
  text, file_id UNINDEXED, chunk_id UNINDEXED, tokenize='trigram'
);

CREATE TABLE IF NOT EXISTS summaries (
  file_id INTEGER PRIMARY KEY,
  model TEXT,
  hash TEXT,
  summary TEXT,
  keywords TEXT,
  tags TEXT,
  updated_at INTEGER
);

CREATE TABLE IF NOT EXISTS knowledge (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_id INTEGER,
  kind TEXT,
  subject TEXT,
  predicate TEXT,
  object TEXT,
  confidence REAL DEFAULT 0.5,
  updated_at INTEGER
);

CREATE TABLE IF NOT EXISTS memory (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT,
  updated_at INTEGER,
  UNIQUE(kind, key)
);

CREATE TABLE IF NOT EXISTS route_cache (
  key TEXT PRIMARY KEY,
  level TEXT,
  intent TEXT,
  surface_id TEXT,
  hits INTEGER DEFAULT 1,
  corpus_version TEXT DEFAULT '',
  created_at INTEGER,
  updated_at INTEGER
);

CREATE TABLE IF NOT EXISTS templates (
  no INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT,
  layout TEXT
);

CREATE TABLE IF NOT EXISTS viewer_cache (
  key TEXT PRIMARY KEY,
  template_no INTEGER,
  surface_kind TEXT,
  hits INTEGER DEFAULT 1,
  updated_at INTEGER
);

CREATE TABLE IF NOT EXISTS surfaces (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  subtitle TEXT,
  format TEXT,
  template_no INTEGER,
  schema_json TEXT NOT NULL,
  state_json TEXT,
  source_json TEXT,
  intent TEXT,
  route_level TEXT,
  created_at INTEGER,
  updated_at INTEGER
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  type TEXT NOT NULL,
  session_id TEXT,
  payload TEXT,
  sensitivity TEXT DEFAULT 'public'
);

CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  session_id TEXT,
  actor TEXT,
  action TEXT,
  target TEXT,
  allowed INTEGER,
  detail TEXT,
  sensitivity TEXT DEFAULT 'public'
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  actor TEXT,
  sensitivity TEXT DEFAULT 'public',
  status TEXT DEFAULT 'running',
  intent TEXT,
  started_at INTEGER,
  finished_at INTEGER
);

CREATE TABLE IF NOT EXISTS pending_actions (
  id TEXT PRIMARY KEY,
  session_id TEXT,
  owner TEXT,
  action TEXT,
  payload TEXT,
  status TEXT DEFAULT 'pending',
  created_at INTEGER,
  decided_at INTEGER
);

CREATE TABLE IF NOT EXISTS embeddings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chunk_id INTEGER UNIQUE,
  file_id INTEGER NOT NULL,
  model TEXT NOT NULL,
  hash TEXT,
  dim INTEGER,
  vec TEXT,
  updated_at INTEGER
);

CREATE TABLE IF NOT EXISTS response_cache (
  key TEXT PRIMARY KEY,
  model TEXT,
  prefix_hash TEXT,
  kind TEXT,
  value TEXT,
  hits INTEGER DEFAULT 0,
  created_at INTEGER,
  last_used INTEGER,
  expires_at INTEGER
);

CREATE TABLE IF NOT EXISTS surface_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  surface_id TEXT NOT NULL,
  schema_json TEXT NOT NULL,
  reason TEXT,
  created_at INTEGER
);
`;

function ensureColumn(db, table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}

export function openDb(dbPath) {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec(SCHEMA);
  ensureColumn(db, 'files', 'sensitivity', "TEXT DEFAULT 'public'");
  ensureColumn(db, 'route_cache', 'corpus_version', "TEXT DEFAULT ''");
  ensureColumn(db, 'pending_actions', 'owner', 'TEXT');
  ensureColumn(db, 'events', 'sensitivity', "TEXT DEFAULT 'public'");
  ensureColumn(db, 'audit', 'sensitivity', "TEXT DEFAULT 'public'");
  return db;
}

export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function getMeta(db, key, fallback = null) {
  const row = db.prepare('SELECT value FROM meta WHERE key=?').get(key);
  return row ? row.value : fallback;
}

export function setMeta(db, key, value) {
  db.prepare(
    'INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value'
  ).run(key, String(value));
}
