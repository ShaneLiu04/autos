export class EventBus {
  constructor(db) {
    this.db = db;
    this.listeners = new Set();
    this.maxRecent = 200;
    this.sessionSensitivity = new Map();
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // Sensitivity is persisted in the sessions table as the source of truth; the in-memory map is only a cache
  // and is pruned for finished sessions (never evicting a running private session).
  markSession(sessionId, sensitivity = 'public') {
    if (!sessionId) return;
    this.sessionSensitivity.set(sessionId, sensitivity === 'private' ? 'private' : 'public');
    if (this.sessionSensitivity.size > 2000) {
      for (const sid of [...this.sessionSensitivity.keys()].slice(0, 1000)) {
        try {
          const row = this.db.prepare('SELECT status FROM sessions WHERE id=?').get(sid);
          if (!row || row.status !== 'running') this.sessionSensitivity.delete(sid);
        } catch { /* ignore */ }
      }
    }
  }

  sensitivityFor(sessionId) {
    if (!sessionId) return 'public';
    if (this.sessionSensitivity.has(sessionId)) return this.sessionSensitivity.get(sessionId);
    try {
      const row = this.db.prepare('SELECT sensitivity FROM sessions WHERE id=?').get(sessionId);
      if (row) {
        this.sessionSensitivity.set(sessionId, row.sensitivity);
        return row.sensitivity;
      }
    } catch { /* ignore */ }
    return 'public';
  }

  emit(type, sessionId, payload = {}, opts = {}) {
    const ts = Date.now();
    const json = JSON.stringify(payload ?? {});
    const sensitivity =
      opts.sensitivity === 'private' || this.sensitivityFor(sessionId) === 'private' ? 'private' : 'public';
    const info = this.db
      .prepare('INSERT INTO events(ts,type,session_id,payload,sensitivity) VALUES(?,?,?,?,?)')
      .run(ts, type, sessionId ?? null, json, sensitivity);
    const event = { id: Number(info.lastInsertRowid), ts, type, sessionId, payload, sensitivity };
    for (const fn of this.listeners) {
      try {
        fn(event);
      } catch {
        /* listener failure must never break the kernel */
      }
    }
    return event;
  }

  recent(limit = 80, sessionId = null, allowSensitive = false) {
    const rows = sessionId
      ? this.db
          .prepare(`SELECT * FROM events WHERE session_id=? ${allowSensitive ? '' : "AND sensitivity != 'private'"} ORDER BY id DESC LIMIT ?`)
          .all(sessionId, limit)
      : this.db
          .prepare(`SELECT * FROM events ${allowSensitive ? '' : "WHERE sensitivity != 'private'"} ORDER BY id DESC LIMIT ?`)
          .all(limit);
    return rows.reverse().map((r) => ({
      id: r.id,
      ts: r.ts,
      type: r.type,
      sessionId: r.session_id,
      sensitivity: r.sensitivity || 'public',
      payload: safeParse(r.payload, {}),
    }));
  }
}

export function safeParse(str, fallback) {
  if (str == null) return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}
