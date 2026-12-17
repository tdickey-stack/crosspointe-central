import {closeSync, constants, fchmodSync, lstatSync, openSync, realpathSync} from 'node:fs';
import {isAbsolute, join, resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

const applicationId = 0x43435254;
function privateEntry(path, directory) {
  const entry = lstatSync(path);
  if (entry.uid !== process.getuid() || (entry.mode & 0o7777) !== (directory ? 0o700 : 0o600) ||
      (directory ? !entry.isDirectory() : !entry.isFile() || entry.nlink !== 1)) {
    throw new Error('Returns storage must be private and owned by the service user');
  }
  return entry;
}
const sameEntry = (a, b) => a.dev === b.dev && a.ino === b.ino;
function sidecars(path) {
  for (const suffix of ['-journal', '-wal', '-shm']) {
    try { privateEntry(path + suffix, false); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
}
function object(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
export function openReturnsStorage(directory) {
  if (typeof directory !== 'string' || !isAbsolute(directory) || resolve(directory) === '/') throw new Error('Expected an absolute private directory');
  const requested = resolve(directory);
  const originalDir = privateEntry(requested, true);
  const canonical = realpathSync(requested);
  if (!sameEntry(originalDir, privateEntry(canonical, true))) throw new Error('Returns directory changed');
  const path = join(canonical, 'returns.sqlite');
  sidecars(path);
  let originalDb;
  try { originalDb = privateEntry(path, false); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    try {
      const fd = openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
      try { fchmodSync(fd, 0o600); } finally { closeSync(fd); }
    } catch (createError) { if (createError.code !== 'EEXIST') throw createError; }
    originalDb = privateEntry(path, false);
  }
  const db = new DatabaseSync(path);
  let closed = false;
  function checkFiles() {
    if (closed) throw new Error('Returns storage is closed');
    if (!sameEntry(originalDir, privateEntry(canonical, true)) || !sameEntry(originalDb, privateEntry(path, false))) throw new Error('Returns storage changed');
    sidecars(path);
  }
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  function get() {
    const rows = db.prepare('SELECT version, payload FROM snapshot').all();
    if (rows.length > 1) throw new Error('Invalid returns snapshot');
    if (!rows.length) return {version: 0, value: null};
    const {version, payload} = rows[0];
    const value = JSON.parse(payload);
    if (!Number.isSafeInteger(version) || version < 1 || !object(value)) throw new Error('Invalid returns snapshot');
    return {version, value};
  }
  try {
    checkFiles();
    db.exec('PRAGMA trusted_schema = OFF; PRAGMA busy_timeout = 3000; PRAGMA synchronous = FULL;');
    transaction(() => {
      const id = db.prepare('PRAGMA application_id').get().application_id;
      const version = db.prepare('PRAGMA user_version').get().user_version;
      if (id === 0 && version === 0 && !db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
        db.exec(`CREATE TABLE snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL CHECK (version > 0), payload TEXT NOT NULL) STRICT; PRAGMA application_id = ${applicationId}; PRAGMA user_version = 1;`);
      } else if (id !== applicationId || version !== 1) throw new Error('Unsupported returns database');
      if (db.prepare('PRAGMA quick_check(1)').get().quick_check !== 'ok') throw new Error('Returns database integrity check failed');
      get();
    });
    if (db.prepare('PRAGMA journal_mode = DELETE').get().journal_mode !== 'delete') throw new Error('Could not configure returns journaling');
    checkFiles();
    let observed = get().version;
    return {
      read() { checkFiles(); const row = get(); observed = row.version; return row.value; },
      write(value) {
        if (!object(value)) throw new TypeError('Snapshot must be a JSON object');
        const payload = JSON.stringify(value);
        if (typeof payload !== 'string' || !object(JSON.parse(payload))) throw new TypeError('Snapshot must be a JSON object');
        checkFiles();
        const next = transaction(() => {
          const current = get();
          if (current.version !== observed) throw new Error('Returns snapshot changed; read before writing');
          if (!Number.isSafeInteger(current.version + 1)) throw new Error('Returns snapshot version exhausted');
          const nextVersion = current.version + 1;
          db.prepare('INSERT INTO snapshot VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET version=excluded.version, payload=excluded.payload').run(nextVersion, payload);
          return nextVersion;
        });
        observed = next;
      },
      close() { if (!closed) { db.close(); closed = true; } },
    };
  } catch (error) { db.close(); throw error; }
}
