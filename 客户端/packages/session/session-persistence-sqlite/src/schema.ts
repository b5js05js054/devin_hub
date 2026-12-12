/** Independent local SQLite event-row schema, separate from Session format generations. @module */
import { DatabaseSync } from 'node:sqlite'
import { mkdir, open, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import { SessionFormatUnsupportedError } from '@deepseek-ai/dsh-session-persistence'

/** Monotonic local event-row schema; not compatible with upstream's Segment schema 3. */
export const SCHEMA_VERSION = 1
/** Distinct application id prevents opening an upstream Segment or unrelated database. */
export const APPLICATION_ID = 0x44534c53

/**
 * Open the current immutable format-named database and refuse foreign or newer generations.
 * @param root - resolved storage root.
 * @param busyTimeoutMs - bounded SQLite lock wait from validated configuration.
 * @returns initialized database; failure closes the connection without replacing files.
 */
export async function openDatabase(root: string, busyTimeoutMs: number): Promise<DatabaseSync> {
  const directory = join(root, '.sqlite')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const versions = (await readdir(directory)).flatMap(name => {
    const match = /^sessions[.]v(0|[1-9][0-9]*)[.]sqlite$/.exec(name)
    return match === null ? [] : [Number(match[1])]
  })
  const highest = versions.length === 0 ? SESSION_FORMAT_VERSION : Math.max(...versions)
  if (highest !== SESSION_FORMAT_VERSION) {
    throw new SessionFormatUnsupportedError(`SQLite Session generation v${highest} is not supported by this writer v${SESSION_FORMAT_VERSION}; no database was replaced`)
  }
  const path = join(directory, `sessions.v${SESSION_FORMAT_VERSION}.sqlite`)
  try { const file = await open(path, 'wx', 0o600); await file.close() } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  const db = new DatabaseSync(path)
  try {
    const application = db.prepare('PRAGMA application_id').get() as { application_id: number }
    const version = db.prepare('PRAGMA user_version').get() as { user_version: number }
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]
    const fresh = application.application_id === 0 && version.user_version === 0 && tables.length === 0
    if (!fresh && (application.application_id !== APPLICATION_ID || version.user_version !== SCHEMA_VERSION)) {
      throw new SessionFormatUnsupportedError(`SQLite database "${path}" has application ${application.application_id} schema ${version.user_version}; this provider requires local event-row schema ${SCHEMA_VERSION} and does not open upstream Segment databases`)
    }
    if (!fresh && (!tables.some(table => table.name === 'sessions') || !tables.some(table => table.name === 'events'))) {
      throw new SessionFormatUnsupportedError(`SQLite database "${path}" is missing required event-row tables; source files were not changed`)
    }
    db.exec(`PRAGMA busy_timeout = ${busyTimeoutMs}`)
    db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL')
    if (fresh) {
      db.exec('BEGIN IMMEDIATE')
      try {
        db.exec(`
          CREATE TABLE sessions (
            id TEXT PRIMARY KEY, header TEXT NOT NULL CHECK(json_valid(header)),
            inherited_count INTEGER NOT NULL CHECK(inherited_count >= 0),
            event_count INTEGER NOT NULL DEFAULT 0 CHECK(event_count >= 0)
          ) STRICT;
          CREATE TABLE events (
            session_id TEXT NOT NULL REFERENCES sessions(id), seq INTEGER NOT NULL CHECK(seq >= 0),
            type TEXT NOT NULL, time INTEGER NOT NULL,
            data TEXT NOT NULL CHECK(json_valid(data)), event TEXT NOT NULL CHECK(json_valid(event)),
            PRIMARY KEY(session_id, seq)
          ) STRICT;
          CREATE INDEX event_types ON events(type, session_id, seq);
          CREATE TRIGGER immutable_event_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'Session events are immutable'); END;
          CREATE TRIGGER immutable_event_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'Session events are immutable'); END;
          CREATE VIEW session_events AS SELECT session_id, seq, type, time, data FROM events;
          CREATE VIEW session_summary AS SELECT id AS session_id, json_extract(header, '$.createdAt') AS created_at,
            json_extract(header, '$.cwd') AS cwd, inherited_count, event_count FROM sessions;
          CREATE VIEW session_llm_calls AS SELECT session_id, seq, time,
            json_extract(data, '$.message.source.provider') AS provider, json_extract(data, '$.message.source.model') AS model,
            json_extract(data, '$.usage.inputTokens') AS input_tokens, json_extract(data, '$.usage.outputTokens') AS output_tokens,
            json_extract(data, '$.usage.cacheReadTokens') AS cache_read_tokens, json_extract(data, '$.usage.cacheWriteTokens') AS cache_write_tokens,
            json_extract(data, '$.usage.reasoningTokens') AS reasoning_tokens
            FROM events WHERE type IN ('assistant/message', 'assistant/attempt');
          CREATE VIEW session_tool_calls AS SELECT session_id, seq, time,
            json_extract(data, '$.name') AS tool, json_extract(data, '$.turn') AS turn, json_extract(data, '$.step') AS step
            FROM events WHERE type = 'tool/call';
          CREATE VIEW session_tool_results AS SELECT session_id, seq, time,
            json_extract(data, '$.message.isError') AS is_error, json_extract(data, '$.error.code') AS error_code
            FROM events WHERE type = 'tool/result';
          CREATE VIEW session_compactions AS SELECT session_id, seq, time, type, data FROM events
            WHERE type LIKE 'compaction/%';
          PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = ${SCHEMA_VERSION};
        `)
        db.exec('COMMIT')
      } catch (error: unknown) { db.exec('ROLLBACK'); throw error }
    }
    return db
  } catch (error: unknown) { db.close(); throw error }
}
