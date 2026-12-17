import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, statSync, writeFileSync, symlinkSync, chmodSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openReturnsStorage} from './returns-storage.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'returns-test-'));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  return dir;
}
test('persists privately and rejects stale writes without losing data', t => {
  const dir = fixture(t), a = openReturnsStorage(dir), b = openReturnsStorage(dir);
  assert.equal(a.read(), null);
  a.write({fictional: ['one']});
  assert.equal(statSync(join(dir, 'returns.sqlite')).mode & 0o777, 0o600);
  assert.throws(() => b.write({fictional: ['stale']}), /changed/);
  assert.deepEqual(b.read(), {fictional: ['one']});
  b.write({fictional: ['two']});
  assert.throws(() => a.write([]));
  a.close(); b.close();
  const c = openReturnsStorage(dir);
  assert.deepEqual(c.read(), {fictional: ['two']});
  c.close();
});
test('rejects invalid files, foreign databases, symlinks and insecure directories', t => {
  const dir = fixture(t), path = join(dir, 'returns.sqlite');
  writeFileSync(path, 'garbage', {mode: 0o600});
  assert.throws(() => openReturnsStorage(dir));
  rmSync(path);
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE foreign_table (id INTEGER)'); db.close(); chmodSync(path, 0o600);
  assert.throws(() => openReturnsStorage(dir));
  rmSync(path); symlinkSync('/dev/null', path);
  assert.throws(() => openReturnsStorage(dir));
  rmSync(path); chmodSync(dir, 0o755);
  assert.throws(() => openReturnsStorage(dir));
});
