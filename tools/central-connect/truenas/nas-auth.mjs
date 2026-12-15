import {randomBytes,scrypt,timingSafeEqual,X509Certificate} from 'node:crypto';
import {readFileSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {promisify} from 'node:util';
const hash = promisify(scrypt);
const params = {N:131072, r:8, p:1, maxmem:192*1024*1024};
export const adminHost = '127.0.0.1:43885';

function validName(value) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{2,39}$/.test(value) && value !== 'local-preview';
}
export async function makeAccount(username,password) {
  if (!validName(username) || typeof password !== 'string' || password.trim().length < 15 ||
      Buffer.byteLength(password) > 128 || /[\r\n\0]/.test(password)) throw Error('Invalid account or passphrase length');
  const salt = randomBytes(32);
  const verifier = await hash(password,salt,64,params);
  return {username,role:'admin',algorithm:'scrypt-v1',salt:salt.toString('hex'),verifier:verifier.toString('hex')};
}
export function nasAuth(dir) {
  const read = name => {
    const path = join(dir,name);
    const file = lstatSync(path);
    if (!file.isFile() || file.nlink !== 1 || file.uid !== process.getuid() || (file.mode & 0o077) ||
        file.size > 16384) throw Error('Unsafe configuration file');
    return readFileSync(path);
  };
  const account = JSON.parse(read('account.json'));
  if (!validName(account.username) || account.role !== 'admin' || account.algorithm !== 'scrypt-v1' ||
      typeof account.salt !== 'string' || typeof account.verifier !== 'string' ||
      !/^[0-9a-f]{64}$/.test(account.salt) || !/^[0-9a-f]{128}$/.test(account.verifier)) throw Error('Invalid administrator');
  const ca = read('client.crt');
  const pin = new X509Certificate(ca).fingerprint256;
  const tls = {cert:read('server.crt'), key:read('server.key'), ca, requestCert:true, rejectUnauthorized:true,
    minVersion:'TLSv1.3',sessionTimeout:60};
  return {tls, actor:account.username, role:account.role,
    paired:socket=>socket.authorized && socket.getPeerCertificate()?.fingerprint256 === pin,
    async verify(body) {
      if (Object.keys(body).sort().join(',') !== 'password,username' || typeof body.password !== 'string' ||
          Buffer.byteLength(body.password)>128 || typeof body.username !== 'string') return false;
      const candidate = await hash(body.password,Buffer.from(account.salt,'hex'),64,params);
      return timingSafeEqual(candidate,Buffer.from(account.verifier,'hex')) && body.username === account.username;
    }};
}
