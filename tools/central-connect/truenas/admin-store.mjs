import {closeSync, constants, fchmodSync, lstatSync, openSync, realpathSync} from 'node:fs';
import {isAbsolute, join, resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {interval} from '../presence.mjs';
import {pilotReport} from '../reporting.mjs';
import {sampleWeek} from '../sample-week.mjs';

const minimums = new Set([10, 20, 30, 45]);
const schema = 2;
const previewActor = 'local-preview';
const applicationId = 0x43434e54;

function privateEntry(path, directory) {
  const entry = lstatSync(path);
  if (entry.uid !== process.getuid() || (entry.mode & 0o7777) !== (directory ? 0o700 : 0o600) ||
      (directory ? !entry.isDirectory() : !entry.isFile() || entry.nlink !== 1)) {
    throw new Error('Admin storage must be private and owned by the service user');
  }
  return entry;
}

function sameEntry(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

function validateSidecars(path) {
  for (const suffix of ['-journal', '-wal', '-shm']) {
    try {
      privateEntry(path + suffix, false);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}

function transaction(db, body, begin = 'BEGIN IMMEDIATE') {
  db.exec(begin);
  try {
    const result = body();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function fictionalVisits(snapshots) {
  const visits = [];
  const latest = new Map();
  for (const {at, complete, devices} of snapshots) {
    if (!complete) continue;
    for (const device of devices) {
      const previous = latest.get(device);
      if (previous?.end === at - interval) {
        previous.end = at;
      } else {
        const visit = {device, start: at, end: at};
        visits.push(visit);
        latest.set(device, visit);
      }
    }
  }
  return visits;
}

function createInitialSchema(db) {
  db.exec(`
    CREATE TABLE settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      minimum_minutes INTEGER NOT NULL CHECK (minimum_minutes IN (10, 20, 30, 45))
    ) STRICT;
    CREATE TABLE participants (
      participant TEXT PRIMARY KEY,
      verified_adult INTEGER NOT NULL CHECK (verified_adult IN (0, 1))
    ) STRICT;
    CREATE TABLE enrollments (
      device TEXT PRIMARY KEY,
      participant TEXT NOT NULL REFERENCES participants(participant),
      enrolled_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL CHECK (expires_at > enrolled_at),
      opted_in INTEGER NOT NULL CHECK (opted_in IN (0, 1)),
      paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1))
    ) STRICT;
    CREATE TABLE visits (
      device TEXT NOT NULL REFERENCES enrollments(device),
      start_at INTEGER NOT NULL CHECK (start_at % ${interval} = 0),
      end_at INTEGER NOT NULL CHECK (end_at >= start_at AND end_at % ${interval} = 0),
      PRIMARY KEY (device, start_at)
    ) STRICT;
    CREATE TABLE audit (
      id INTEGER PRIMARY KEY,
      at INTEGER NOT NULL,
      action TEXT NOT NULL CHECK (action IN ('pause', 'resume', 'minimum')),
      device TEXT REFERENCES enrollments(device),
      minimum_minutes INTEGER CHECK (minimum_minutes IN (10, 20, 30, 45)),
      CHECK ((action = 'minimum' AND device IS NULL AND minimum_minutes IS NOT NULL)
        OR (action IN ('pause', 'resume') AND device IS NOT NULL AND minimum_minutes IS NULL))
    ) STRICT;
  `);
  const sample = sampleWeek();
  db.prepare('INSERT INTO settings VALUES (1, ?)').run(sample.minimumMinutes);
  const participant = db.prepare('INSERT OR IGNORE INTO participants VALUES (?, ?)');
  const enrollment = db.prepare(`
    INSERT INTO enrollments (device, participant, enrolled_at, expires_at, opted_in)
    VALUES (?, ?, ?, ?, ?)
  `);
  const visit = db.prepare('INSERT INTO visits VALUES (?, ?, ?)');
  for (const entry of sample.enrollments) {
    participant.run(entry.participant, Number(entry.verifiedAdult));
    enrollment.run(entry.device, entry.participant, entry.from, entry.until, Number(entry.optedIn));
  }
  for (const entry of fictionalVisits(sample.snapshots)) {
    visit.run(entry.device, entry.start, entry.end);
  }
}

function migrate(db) {
  transaction(db, () => {
    const version = db.prepare('PRAGMA user_version').get().user_version;
    const owner = db.prepare('PRAGMA application_id').get().application_id;
    if (version === schema && owner === applicationId) return;
    if (version === 0 && owner === 0 && !db.prepare('SELECT 1 FROM sqlite_schema LIMIT 1').get()) {
      createInitialSchema(db);
    } else if (version !== 1 || owner !== applicationId) {
      throw new Error('Unsupported admin database');
    }
    db.exec(`
      ALTER TABLE audit ADD COLUMN actor TEXT NOT NULL DEFAULT '${previewActor}'
        CHECK (length(actor) BETWEEN 3 AND 40 AND instr(actor, char(0)) = 0
          AND actor NOT GLOB '*[^a-z0-9-]*');
      PRAGMA application_id = ${applicationId};
      PRAGMA user_version = ${schema};
    `);
    checkData(db);
  });
}

function validateMinimum(minutes) {
  if (!minimums.has(minutes)) throw new RangeError('Invalid minimum minutes');
}

function checkData(db) {
  if (db.prepare('PRAGMA quick_check(1)').get().quick_check !== 'ok' ||
      db.prepare('PRAGMA foreign_key_check').get()) {
    throw new Error('Admin database integrity check failed');
  }
  validateMinimum(db.prepare('SELECT minimum_minutes FROM settings WHERE id = 1').get()?.minimum_minutes);
}

export function openAdminStore(dir, {actor} = {}) {
  if (actor !== undefined &&
      (typeof actor !== 'string' || actor.length < 3 || actor.length > 40 || /[^a-z0-9-]/.test(actor))) {
    throw new RangeError('Invalid audit actor');
  }
  const auditActor = actor ?? previewActor;
  if (typeof dir !== 'string' || !isAbsolute(dir) || resolve(dir) === '/') {
    throw new Error('Expected an absolute, dedicated admin data directory');
  }
  const requested = resolve(dir);
  const originalDir = privateEntry(requested, true);
  const canonicalDir = realpathSync(requested);
  const path = join(canonicalDir, 'admin.sqlite');
  if (!sameEntry(originalDir, privateEntry(canonicalDir, true))) {
    throw new Error('Admin data directory changed');
  }
  validateSidecars(path);

  let originalDb;
  try {
    originalDb = privateEntry(path, false);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    try {
      const fd = openSync(path, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
      try {
        fchmodSync(fd, 0o600);
      } finally {
        closeSync(fd);
      }
    } catch (createError) {
      if (createError.code !== 'EEXIST') throw createError;
    }
    originalDb = privateEntry(path, false);
  }

  const db = new DatabaseSync(path);
  let closed = false;
  function checkFiles() {
    if (closed) throw new Error('Admin storage is closed');
    if (!sameEntry(originalDir, privateEntry(canonicalDir, true)) ||
        !sameEntry(originalDb, privateEntry(path, false))) {
      throw new Error('Admin storage changed');
    }
    validateSidecars(path);
  }

  try {
    checkFiles();
    db.exec('PRAGMA foreign_keys = ON; PRAGMA trusted_schema = OFF; PRAGMA busy_timeout = 3000;');
    migrate(db);
    if (db.prepare('PRAGMA journal_mode = DELETE').get().journal_mode !== 'delete') {
      throw new Error('Could not configure admin database journaling');
    }
    checkFiles();

    const readSettings = db.prepare('SELECT minimum_minutes FROM settings WHERE id = 1');
    const readEnrollments = db.prepare(`
      SELECT device, participant, paused, opted_in, verified_adult, enrolled_at, expires_at
      FROM enrollments JOIN participants USING (participant) ORDER BY enrollments.rowid
    `);
    const readVisits = db.prepare(`
      SELECT device, participant, start_at AS start, end_at AS end
      FROM visits JOIN enrollments USING (device) ORDER BY start_at, device
    `);
    const readAudit = db.prepare(`
      SELECT at, action, COALESCE(device, CAST(minimum_minutes AS TEXT)) AS target${actor === undefined ? '' : ', actor'}
      FROM audit ORDER BY id DESC
    `);
    const readDevice = db.prepare('SELECT paused FROM enrollments WHERE device = ?');
    const updateMinimum = db.prepare(`
      UPDATE settings SET minimum_minutes = ? WHERE id = 1 AND minimum_minutes <> ?
    `);
    const updatePaused = db.prepare('UPDATE enrollments SET paused = ? WHERE device = ?');
    const logMinimum = db.prepare(`
      INSERT INTO audit (at, action, minimum_minutes, actor) VALUES (?, 'minimum', ?, ?)
    `);
    const logPaused = db.prepare('INSERT INTO audit (at, action, device, actor) VALUES (?, ?, ?, ?)');

    const store = {
      close() {
        if (closed) return;
        db.close();
        closed = true;
      },
      check() {
        checkFiles();
        checkData(db);
      },
      snapshot() {
        checkFiles();
        return transaction(db, () => ({
          schema,
          minimumMinutes: readSettings.get().minimum_minutes,
          devices: readEnrollments.all().map(({device, participant, paused}) =>
            ({device, participant, paused: Boolean(paused)})),
          visits: readVisits.all().map(row => ({...row})),
          audit: readAudit.all().map(row => ({...row})),
        }), 'BEGIN');
      },
      setMinimum(minutes) {
        validateMinimum(minutes);
        checkFiles();
        transaction(db, () => {
          if (updateMinimum.run(minutes, minutes).changes) {
            logMinimum.run(Date.now(), minutes, auditActor);
          }
        });
      },
      setPaused(device, paused) {
        if (typeof device !== 'string' || typeof paused !== 'boolean') {
          throw new TypeError('Invalid device or pause state');
        }
        checkFiles();
        transaction(db, () => {
          const entry = readDevice.get(device);
          if (!entry) throw new RangeError('Unknown sample device');
          const state = Number(paused);
          if (entry.paused === state) return;
          updatePaused.run(state, device);
          logPaused.run(Date.now(), paused ? 'pause' : 'resume', device, auditActor);
        });
      },
      report(minutes, gap) {
        validateMinimum(minutes);
        if (typeof gap !== 'boolean') throw new TypeError('Invalid gap setting');
        checkFiles();
        const {sunday, guestNetwork, snapshots} = sampleWeek({gap});
        const slots = new Map(snapshots.map(slot => [slot.at, {...slot, devices: []}]));
        const enrollments = transaction(db, () => {
          for (const {device, start, end} of readVisits.all()) {
            for (let at = start; at <= end; at += interval) slots.get(at).devices.push(device);
          }
          return readEnrollments.all().map(entry => ({
            device: entry.device,
            participant: entry.participant,
            from: entry.enrolled_at,
            until: entry.expires_at,
            optedIn: Boolean(entry.opted_in) && !entry.paused,
            verifiedAdult: Boolean(entry.verified_adult),
          }));
        }, 'BEGIN');
        return pilotReport({
          sunday, guestNetwork, enrollments, minimumMinutes: minutes, snapshots: [...slots.values()],
        });
      },
    };
    store.check();
    return store;
  } catch (error) {
    db.close();
    throw error;
  }
}
