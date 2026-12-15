import {createServer} from 'node:http';
import {createServer as httpsServer} from 'node:https';
import {nasAuth, adminHost} from './nas-auth.mjs';
import {readFileSync, lstatSync, openSync, closeSync, writeFileSync, fsyncSync, renameSync,
  unlinkSync, constants} from 'node:fs';
import {join, isAbsolute} from 'node:path';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {pilotReport} from '../reporting.mjs';
import {sampleWeek} from '../sample-week.mjs';

import {openAdminStore} from './admin-store.mjs';
import {adminAPI, accessCode} from './admin-api.mjs';

export const version = '0.3.0';
const minutes = [10,20,30,45];
const routes = new Map([
  ['/', ['index.html','text/html; charset=utf-8']],
  ['/app.js', ['app.js','text/javascript; charset=utf-8']],
  ['/app.css', ['app.css','text/css; charset=utf-8']],
  ['/montserrat.woff2', ['montserrat.woff2','font/woff2']],
  ['/crosspointe.png', ['crosspointe.png','image/png']],
  ['/scoreboard', ['scoreboard.html','text/html; charset=utf-8']],
  ['/scoreboard.js', ['scoreboard.js','text/javascript; charset=utf-8']],
  ['/scoreboard.css', ['scoreboard.css','text/css; charset=utf-8']],
]);

// Existing pilot start counter. Admin storage is separate and opt-in.
function storage(dir) {
  if (!isAbsolute(dir) || dir === '/') throw Error('Expected a dedicated state directory');
  const path = join(dir, 'simulation.json');
  function validate(file, directory = false) {
    const entry = lstatSync(file);
    if (entry.uid !== process.getuid() || (entry.mode & 0o077) ||
        (directory ? !entry.isDirectory() : !entry.isFile() || entry.nlink !== 1 || entry.size > 256)) {
      throw Error('State must be private and owned by the service user');
    }
  }
  function load() {
    validate(dir, true);
    validate(path);
    const data = JSON.parse(readFileSync(path,'utf8'));
    if (data?.schema !== 1 || !Number.isSafeInteger(data.starts) || data.starts < 1 ||
        data.starts >= Number.MAX_SAFE_INTEGER || Object.keys(data).length !== 2) throw Error('Invalid state');
    return data.starts;
  }
  validate(dir, true);
  let previous = 0;
  try { previous = load(); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const starts = previous + 1;
  const tmp = join(dir, '.' + randomUUID());
  const fd = openSync(tmp, 'wx', 0o600);
  try {
    try { writeFileSync(fd, JSON.stringify({schema:1,starts})); fsyncSync(fd); }
    finally { closeSync(fd); }
    renameSync(tmp, path);
  } catch (error) {
    try { unlinkSync(tmp); } catch {}
    throw error;
  }
  return {starts, check() {
    if (load() !== starts) throw Error('Storage changed');
    const probe = join(dir,'.check-' + randomUUID());
    const fd = openSync(probe, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY, 0o600);
    try { unlinkSync(probe); writeFileSync(fd, 'ok'); }
    finally { closeSync(fd); }
  }};
}

function scenario(search) {
  if ([...search.keys()].some(k=>!['minutes','gap'].includes(k) || search.getAll(k).length!==1)) return;
  const m = search.get('minutes') ?? '20';
  const gap = search.get('gap') ?? '0';
  if (minutes.map(String).includes(m) && ['0','1'].includes(gap)) return m+'-'+gap;
}

export function createService({dir, assets, mode='simulation',adminCode,nasDir}) {
  if (mode !== 'simulation') throw Error('Only simulation is supported');
  if (adminCode !== undefined && (typeof adminCode !== 'string' || !/^\d{10}$/.test(adminCode))) {
    throw Error('A 10-digit admin code is required');
  }
  if (nasDir !== undefined && (adminCode !== undefined || !isAbsolute(nasDir))) throw Error('Invalid NAS configuration');
  const nas = nasDir === undefined ? null : nasAuth(nasDir);
  const pages = new Map([...routes].map(([route,[name,mime]])=>
    [route, {mime, bytes:readFileSync(join(assets, name))}]));
  if (adminCode !== undefined || nas) {
    for (const [path,name,mime] of [['/admin','admin.html','text/html'],['/admin.js','admin.js','text/javascript'],['/admin.css','admin.css','text/css']]) {
      const file = nas && path === '/admin' ? 'nas.html' : name;
      pages.set(path,{mime:mime+'; charset=utf-8',bytes:readFileSync(join(assets,file))});
    }
  }
  const reports = new Map();
  if (!nas && adminCode === undefined) for (const minimumMinutes of minutes) for (const gap of [0,1]) {
    const report = pilotReport(sampleWeek({minimumMinutes, gap:!!gap}));
    if (report.observations.length !== (gap ? 0 : 6)) throw Error('Pilot self-test failed');
    reports.set(minimumMinutes+'-'+gap, report);
  }
  const state = storage(dir);
  state.check();
  const about = {mode,version,timezone:'America/Chicago',startedAt:new Date().toISOString(),starts:state.starts};
  const store = !nas && adminCode === undefined ? null : openAdminStore(dir,nas ? {actor:nas.actor} : {});
  const check = () => { state.check(); store?.check(); };
  const admin = store && adminAPI({code:adminCode,nas,store,about,check});
  const listen = nas ? httpsServer : createServer;
  const server = listen({...nas?.tls,maxHeaderSize:8192,headersTimeout:5000,requestTimeout:10000,keepAliveTimeout:3000},(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.setHeader('Content-Security-Policy',"default-src 'none'; connect-src 'self'; script-src 'self'; style-src 'self'; font-src 'self' data:; img-src 'self' data:; frame-ancestors 'none'; form-action 'none'; base-uri 'none'");
    const send = (code,body,mime='application/json; charset=utf-8')=>
      res.writeHead(code,{'Content-Type':mime}).end(req.method==='HEAD'?undefined:body);
    const error = (code,message)=>send(code,JSON.stringify({error:message}));
    if (nas && (!nas.paired(req.socket) || req.headers.host !== adminHost)) return error(403,'Pairing required');
    if (admin && req.url.startsWith('/api/admin/')) {
      admin(req,res,send,error).catch(()=>{ if (!res.headersSent) error(500,'Admin request failed'); });
      return;
    }
    if (!['GET','HEAD'].includes(req.method)) {
      res.setHeader('Allow','GET, HEAD');
      return error(405,'Read-only simulation');
    }
    if (!/^\/(?!\/)/.test(req.url) || req.url.length>512 || /[\\#]/.test(req.url)) return error(400,'Invalid request');
    const [path] = req.url.split('?');
    const page = pages.get(path);
    if (!page && !['/healthz','/api/overview','/api/report.json'].includes(path)) return error(404,'Not found');
    const key = scenario(new URL(req.url,'http://localhost').searchParams);
    if (!key) return error(400,'Unknown simulation settings');
    if (page) return send(200,page.bytes,page.mime);
    try { check(); } catch { return error(503,'Storage unavailable'); }
    if (path==='/healthz') return send(200,JSON.stringify({status:'ok',mode,version}));
    let report;
    try {
      if (store) {
        const [m,gap] = key.split('-');
        const minimum = new URL(req.url,'http://localhost').searchParams.has('minutes') ? Number(m) : store.snapshot().minimumMinutes;
        report = store.report(minimum,gap === '1');
      } else report = reports.get(key);
    } catch { return error(503,'Report unavailable'); }
    if (path==='/api/report.json') {
      if (!report.week.totals) return error(409,'Incomplete week');
      res.setHeader('Content-Disposition','attachment; filename="central-connect-sample-'+report.week.sunday+'-'+report.week.minimumMinutes+'min.json"');
      return send(200,JSON.stringify({mode,timezone:about.timezone,...report},null,2));
    }
    return send(200,JSON.stringify({...about,storage:'ready',...report}));
  });
  if (nas) server.verifyStorage = check;
  if (store) server.once('close',()=>store.close());
  return server;
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  try {
    const mode=process.env.CONNECT_MODE ?? 'simulation';
    const dir=process.env.CONNECT_DATA_DIR ?? '/data';
    const host=process.env.CONNECT_BIND ?? '127.0.0.1';
    const port=Number(process.env.CONNECT_PORT ?? 43881);
    if (!['127.0.0.1','0.0.0.0'].includes(host) || !Number.isInteger(port) || port<1024 || port>65535) throw Error();
    const enableAdmin = process.env.CONNECT_ADMIN === 'local';
    const nasDir = process.env.CONNECT_ADMIN === 'paired' ? '/run/connect' : undefined;
    if ((process.env.CONNECT_ADMIN && !enableAdmin && !nasDir) || (enableAdmin && (host !== '127.0.0.1' || !process.stdout.isTTY))) throw Error();
    const adminCode = enableAdmin ? accessCode() : undefined;
    const server=createService({dir,mode,adminCode,nasDir,assets:fileURLToPath(new URL('./public/',import.meta.url))});
    server.on('error',()=>{ if (probe) probe.close(); console.error('Central Connect could not listen on its configured port.'); process.exitCode=1; });
    // Container-only liveness check. No application routes are exposed on this socket.
    const probe = nasDir && createServer((req,res)=>{
      try {
        if (req.url !== '/healthz' || !server.listening) return res.writeHead(503).end();
        server.verifyStorage();
        res.writeHead(200).end('OK');
      } catch { res.writeHead(503).end(); }
    });
    if (probe) probe.listen(43886,'127.0.0.1');
    server.listen(port,host,()=>{
      console.log('Central Connect '+version+' · simulation only · port '+port);
      if (enableAdmin) {
        console.log('Open http://127.0.0.1:'+port+'/admin');
        console.log('Local admin code for this run    '+adminCode);
        console.log('Keep this code private. Control+C stops the preview.');
      }
    });
    for(const signal of ['SIGTERM','SIGINT']) process.once(signal,()=>{
      if (probe) probe.close();
      server.close();
      setTimeout(()=>server.closeAllConnections(),3000).unref();
    });
  } catch {
    console.error('Central Connect failed startup. Check simulation mode, bundled assets and the private writable state directory.');
    process.exitCode=1;
  }
}
