import {adminHost} from './nas-auth.mjs';
import {randomBytes, randomInt, timingSafeEqual} from 'node:crypto';

export function accessCode() {
  return String(randomInt(10_000_000_000)).padStart(10, '0');
}

// One active in-memory session. The NAS also requires a paired client certificate.
export function authenticatedAdmin({code, nas, now = Date.now}, handleState) {
  if (!nas && (!/^\d{10}$/.test(code) || typeof code !== 'string')) throw Error('Admin code required');
  let session;
  let expires = 0;
  let verifying = false;
  let failures = 0;
  let retryAt = 0;

  return async function handle(req, res, send, error) {
    const host = nas ? adminHost : '127.0.0.1:' + req.socket.localPort;
    const path = req.url;
    if (req.headers.host !== host || (!nas && req.socket.remoteAddress !== '127.0.0.1') ||
        (req.headers.origin && req.headers.origin !== 'http://' + host)) return error(403,'Local access only');
    if (!['/api/admin/login','/api/admin/state','/api/admin/change','/api/admin/logout'].includes(path)) return error(404,'Unknown action');
    const read = path === '/api/admin/state';
    if (req.method !== (read ? 'GET' : 'POST')) return error(405,'Unexpected method');
    const login = path === '/api/admin/login';
    const authorized = () => session && now() < expires && req.headers.authorization === 'Bearer ' + session;
    if (!login && !authorized()) return error(401,'Sign in again');
    const reply = value => send(200,JSON.stringify(value));
    let input;
    if (!read) {
      if (req.headers.origin !== 'http://' + host || req.headers['content-type'] !== 'application/json') return error(403,'Use the local dashboard');
      const length = Number(req.headers['content-length']);
      if (!Number.isInteger(length) || length < 2 || length > (login && nas ? 1024 : 256)) return error(413,'Invalid size');
      try {
        const chunks = [];
        for await (const part of req) chunks.push(part);
        input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error();
      } catch { return error(400,'Invalid request'); }
    }
    if (login) {
      if (now() < retryAt) return error(429,'Wait one minute before trying again');
      if (verifying) return error(429,'Another sign-in is in progress');
      verifying = true;
      let valid = false;
      try {
        valid = nas ? await nas.verify(input) :
          Object.keys(input).length === 1 && typeof input.code === 'string' && /^\d{10}$/.test(input.code) &&
          timingSafeEqual(Buffer.from(input.code),Buffer.from(code));
      } finally { verifying = false; }
      if (!valid) {
        if (++failures >= 5) { retryAt = now() + 60000; failures = 0; }
        return error(401,nas ? 'Check your username and password' : 'Check the code in Terminal');
      }
      failures = 0;
      session = randomBytes(32).toString('base64url');
      expires = now() + 30*60000;
      return reply({session,expires});
    }
    if (!authorized()) return error(401,'Sign in again');
    if (path === '/api/admin/logout') {
      session = undefined;
      return reply({signedOut:true});
    }
    return handleState({read,input,reply,error});
  };
}

export function adminAPI({code, nas, store, about, check, now = Date.now}) {
  return authenticatedAdmin({code,nas,now},({read,input,reply,error})=>{
    try {
      check();
      if (!read) {
        if (nas && nas.role !== 'admin') return error(403,'Administrator required');
        const keys = Object.keys(input).sort().join(',');
        if (keys === 'minutes' && [10,20,30,45].includes(input.minutes)) store.setMinimum(input.minutes);
        else if (keys === 'device,paused' && typeof input.device === 'string' && typeof input.paused === 'boolean' &&
            store.snapshot().devices.some(d => d.device === input.device)) store.setPaused(input.device,input.paused);
        else return error(400,'Choose a listed sample device or visit length');
      }
      const state = store.snapshot();
      const {week} = store.report(state.minimumMinutes,false);
      return reply({...about,...(nas ? {actor:nas.actor} : {}),...state,week,storage:'ready'});
    } catch { return error(503,'Storage unavailable. Reload to check the saved state.'); }
  });
}
