import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, statSync, writeFileSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openHogwartsStorage} from './hogwarts-identity.mjs';

const scope = {site: 'fictional-site', ap: 'aa:bb:cc:dd:ee:ff'};
function fixture(t) { const d = mkdtempSync(join(tmpdir(), 'hogwarts-')); t.after(() => rmSync(d, {recursive:true, force:true})); return d; }
test('scoped identity and durable encrypted client binding', t => {
  const dir = fixture(t), s = openHogwartsStorage(dir, scope);
  const digest = s.identify('11:22:33:44:55:66'), expiry = 2000000000000;
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.throws(() => s.identify('11:22:33:44:55:GG'));
  assert.equal(s.read(), null);
  const sealed = s.sealClient('client-123', digest, expiry);
  assert.equal(s.openClient(sealed, digest, expiry), 'client-123');
  assert.throws(() => s.openClient(sealed, digest, expiry + 1));
  assert.throws(() => s.openClient(sealed, '0'.repeat(64), expiry));
  const tampered = (sealed[0] === 'A' ? 'B' : 'A') + sealed.slice(1);
  assert.throws(() => s.openClient(tampered, digest, expiry));
  s.write({sealed}); s.close();
  assert.equal(statSync(join(dir, 'hogwarts.key')).mode & 0o777, 0o600);
  const db = readFileSync(join(dir, 'returns.sqlite')).toString('latin1');
  assert.ok(!db.includes(scope.site) && !db.includes(scope.ap) && !db.includes('11:22:33:44:55:66') && !db.includes('client-123'));
  const again = openHogwartsStorage(dir, scope);
  assert.equal(again.identify('11:22:33:44:55:66'), digest);
  assert.equal(again.openClient(again.read().sealed, digest, expiry), 'client-123');
  again.close();
  assert.throws(() => openHogwartsStorage(dir, {...scope, site:'other'}));
  writeFileSync(join(dir, 'hogwarts.key'), Buffer.alloc(32, 7));
  assert.throws(() => openHogwartsStorage(dir, scope));
  rmSync(join(dir, 'hogwarts.key'));
  assert.throws(() => openHogwartsStorage(dir, scope));
});
test('rejects stale writers and insecure key', t => {
  const dir = fixture(t), a = openHogwartsStorage(dir, scope), b = openHogwartsStorage(dir, scope);
  a.write({x:1}); assert.throws(() => b.write({x:2}), /changed/);
  assert.deepEqual(b.read(), {x:1}); b.write({x:2});
  writeFileSync(join(dir, 'hogwarts.key'), Buffer.alloc(32));
  assert.throws(() => a.identify('11:22:33:44:55:66'));
  a.close(); b.close();
});
