import {closeSync, constants, fchmodSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync, writeFileSync} from 'node:fs';
import {join, resolve, isAbsolute} from 'node:path';
import {createHmac, createCipheriv, createDecipheriv, randomBytes, timingSafeEqual} from 'node:crypto';
import {openReturnsStorage} from './returns-storage.mjs';

const canonicalMac = value => typeof value === 'string' && /^[0-9a-f]{2}(?::[0-9a-f]{2}){5}$/.test(value);
function entry(path, dir = false) {
  const s = lstatSync(path);
  if (s.uid !== process.getuid() || (s.mode & 0o7777) !== (dir ? 0o700 : 0o600) ||
      (dir ? !s.isDirectory() : !s.isFile() || s.nlink !== 1)) throw new Error('Hogwarts storage is not private');
  return s;
}
const same = (a, b) => a.dev === b.dev && a.ino === b.ino;
export function openHogwartsStorage(directory, {site, ap} = {}) {
  if (typeof directory !== 'string' || !isAbsolute(directory) || resolve(directory) === '/' ||
      typeof site !== 'string' || !site.trim() || !canonicalMac(ap)) throw new TypeError('Invalid Hogwarts storage scope');
  const dir = resolve(directory), originalDir = entry(dir, true), canonical = realpathSync(dir);
  if (!same(originalDir, entry(canonical, true))) throw new Error('Hogwarts directory changed');
  const keyPath = join(canonical, 'hogwarts.key'), dbPath = join(canonical, 'returns.sqlite');
  let keyEntry, created = false;
  try { keyEntry = entry(keyPath); } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    try { lstatSync(dbPath); throw new Error('Hogwarts key missing for existing database'); }
    catch (dbError) { if (dbError.code !== 'ENOENT') throw dbError; }
    const fd = openSync(keyPath, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, 0o600);
    try { fchmodSync(fd, 0o600); writeFileSync(fd, randomBytes(32)); } finally { closeSync(fd); }
    keyEntry = entry(keyPath);
    created = true;
  }
  function readKey() {
    if (!same(originalDir, entry(canonical, true)) || !same(keyEntry, entry(keyPath))) throw new Error('Hogwarts key or directory changed');
    const fd = openSync(keyPath, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      if (!same(keyEntry, fstatSync(fd))) throw new Error('Hogwarts key changed');
      const key = readFileSync(fd);
      if (key.length !== 32) throw new Error('Invalid Hogwarts key');
      return key;
    } finally { closeSync(fd); }
  }
  const key = readKey();
  const hash = (...parts) => createHmac('sha256', key).update(JSON.stringify(parts)).digest('hex');
  const scope = hash('hogwarts-scope-v1', site, ap);
  const encryptionKey = createHmac('sha256', key).update('hogwarts-client-encryption-v1').digest();
  function aad(digest, until) {
    if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest) || !Number.isSafeInteger(until) || until <= 0) throw new TypeError('Invalid client binding');
    return Buffer.from(JSON.stringify(['hogwarts-client-v1', scope, digest, until]));
  }
  const store = openReturnsStorage(canonical);
  function check() {
    const current = readKey();
    if (!timingSafeEqual(key, current)) throw new Error('Hogwarts key changed');
  }
  function unpack(value) {
    if (value === null) return null;
    if (value.schema !== 'hogwarts-identity-v1' || value.scope !== scope || !Object.hasOwn(value, 'data') ||
        (value.data !== null && (typeof value.data !== 'object' || Array.isArray(value.data)))) throw new Error('Invalid Hogwarts storage scope or snapshot');
    return value.data;
  }
  try {
    check();
    const snapshot = store.read();
    if (snapshot === null) {
      if (!created) throw new Error('Missing Hogwarts scope marker');
      store.write({schema: 'hogwarts-identity-v1', scope, data: null});
    } else unpack(snapshot);
  } catch (error) { store.close(); throw error; }
  return {
    identify(mac) { check(); if (!canonicalMac(mac)) throw new TypeError('Invalid controller MAC'); return hash('hogwarts-device-v1', site, ap, mac); },
    sealClient(id, digest, until) {
      check();
      if (typeof id !== 'string' || !/^[a-z0-9-]{1,80}$/i.test(id)) throw new TypeError('Invalid client id');
      const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', encryptionKey, iv);
      cipher.setAAD(aad(digest, until));
      const encrypted = Buffer.concat([cipher.update(id, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
    },
    openClient(ciphertext, digest, until) {
      check();
      if (typeof ciphertext !== 'string' || !/^[A-Za-z0-9_-]+$/.test(ciphertext)) throw new TypeError('Invalid client ciphertext');
      const bytes = Buffer.from(ciphertext, 'base64url');
      if (bytes.length < 29 || bytes.length > 108 || bytes.toString('base64url') !== ciphertext) throw new Error('Invalid client ciphertext');
      const decipher = createDecipheriv('aes-256-gcm', encryptionKey, bytes.subarray(0, 12));
      decipher.setAAD(aad(digest, until));
      decipher.setAuthTag(bytes.subarray(12, 28));
      const id = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8');
      if (!/^[a-z0-9-]{1,80}$/i.test(id)) throw new Error('Invalid client id');
      return id;
    },
    read() { check(); return unpack(store.read()); },
    write(value) { check(); if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Snapshot must be a JSON object'); store.write({schema: 'hogwarts-identity-v1', scope, data: value}); },
    close() { store.close(); },
  };
}
