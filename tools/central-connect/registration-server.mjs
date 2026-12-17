import {existsSync,readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {authenticatedAdmin} from './truenas/admin-api.mjs';
import {createPortal} from './portal.mjs';
import {returnGuestHandler} from './returns-guest.mjs';

const host = '127.0.0.1';
export const guestPort = 43728;
export const adminPort = 43729;
const local = req => req.socket.remoteAddress === host && req.headers.host === host+':'+req.socket.localPort;
const mime = {html:'text/html; charset=utf-8',css:'text/css',js:'text/javascript',png:'image/png',woff2:'font/woff2'};
function asset(path,fallback=path) {
  const packaged = new URL(path,import.meta.url);
  return readFileSync(existsSync(packaged) ? packaged : new URL(fallback,import.meta.url));
}
function server(handle) {
  return createServer({maxHeaderSize:8192,headersTimeout:5000,requestTimeout:15000},(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Referrer-Policy','same-origin');
    if (!local(req)) return res.writeHead(403).end();
    Promise.resolve().then(()=>handle(req,res)).catch(()=>{
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
}

// Separate loopback-only socket. Guest requests have no access to these routes,
// the directory snapshot, staff decisions or the 30-minute bearer token.
export function registrationAdmin({store,code,now=Date.now}) {
  const pages = new Map([
    ['/admin',asset('registration-ui/admin.html')],
    ['/review.js',asset('registration-ui/review.js')],
    ['/review.css',asset('registration-ui/review.css')],
    ['/admin.css',asset('registration-ui/admin.css','truenas/ui/admin.css')],
    ['/crosspointe.png',asset('crosspointe-full-white.png','../../public/studio-assets/crosspointe-full-white.png')],
    ['/montserrat.woff2',asset('montserrat-v31-latin.woff2','../../public/fonts/reporting/montserrat-v31-latin.woff2')],
  ]);
  const api = authenticatedAdmin({code,now},({read,input,reply,error})=>{
    if (!read) {
      const result = store.change(input);
      if (result.error) return error(result.stale?409:400,result.error);
    }
    return reply({...store.snapshot(),guestUrl:store.simulated?'http://'+host+':'+guestPort+'/':null});
  });
  return server((req,res)=>{
    res.setHeader('Content-Security-Policy',"default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'");
    const send = (status,body,type='application/json')=>res.writeHead(status,{'Content-Type':type}).end(body);
    if (req.url.startsWith('/api/admin/')) {
      return api(req,res,send,(status,error)=>send(status,JSON.stringify({error})));
    }
    if (req.method !== 'GET' || !pages.has(req.url)) return res.writeHead(404).end();
    return send(200,pages.get(req.url),mime[req.url === '/admin'?'html':req.url.split('.').pop()]);
  });
}

export function registrationGuests({store,now=Date.now}) {
  if (!store?.simulated) throw Error('Use the simulated directory');
  if (store.saved) return server(returnGuestHandler(store,now));
  const sessions = new Map();
  return server(async(req,res)=>{
    const entry = req.method === 'GET' && req.url === '/';
    if (!entry && !(req.method === 'POST' && ['/connect','/again','/unlink'].includes(req.url)))
      return res.writeHead(404).end();
    const cookie = req.headers.cookie?.split(/;\s*/).find(v=>v.startsWith('cc_registration='));
    let portal = sessions.get(cookie);
    if (!portal) {
      if (!entry) return res.writeHead(403).end();
      if (sessions.size >= 250) return res.writeHead(503).end();
      portal = createPortal({origin:'http://'+req.headers.host,demo:true,preview:store,now,
        device:randomUUID(),gateway:{peer:host,grant:async()=>true}});
    }
    await portal.handle(req,res);
    const issued = res.getHeader('Set-Cookie');
    if (issued) sessions.set(issued.split(';')[0],portal);
  });
}

export function listenLocal(listener,port) {
  return new Promise((resolve,reject)=>{
    listener.once('error',reject);
    listener.listen(port,host,resolve);
  });
}
