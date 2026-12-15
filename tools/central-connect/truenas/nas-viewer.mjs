import {createServer} from 'node:http';
import {request,Agent} from 'node:https';
import {checkServerIdentity} from 'node:tls';
import {X509Certificate} from 'node:crypto';
import {readFileSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {adminHost} from './nas-auth.mjs';

// Serve only Central Connect on this Mac. No browser input selects the upstream or TLS identity.
export function viewer(dir,upstream='192.168.1.4',port=43885) {
  function read(file) {
    const path = join(dir,file);
    const st = lstatSync(path);
    if (!st.isFile() || st.nlink !== 1 || st.uid !== process.getuid() || (st.mode & 0o077)) throw Error('Invalid pairing files');
    return readFileSync(path);
  }
  const ca=read('server.crt');
  const pin=new X509Certificate(ca).fingerprint256;
  const agent=new Agent({cert:read('client.crt'),key:read('client.key'),ca,
    rejectUnauthorized:true,checkServerIdentity:(name,cert)=>cert.fingerprint256===pin
      ? checkServerIdentity(name,cert) : Error('Unpaired server'),minVersion:'TLSv1.3',maxCachedSessions:0,keepAlive:true,maxSockets:8});
  const server=createServer({maxHeaderSize:8192,requestTimeout:10000,headersTimeout:5000},(req,res)=>{
    const fail=code=>{if (!res.headersSent) res.writeHead(code,{'Cache-Control':'no-store','Content-Type':'application/json'}).end('{"error":"Check the paired Gringotts connection."}');else res.destroy();};
    const origin = 'http://'+adminHost;
    const landing = req.method==='GET' && req.url==='/admin' && req.headers['sec-fetch-mode']==='navigate';
    if (req.headers.host!==adminHost || req.socket.remoteAddress!=='127.0.0.1' ||
        (req.headers.origin && req.headers.origin!==origin) ||
        (!landing && req.headers['sec-fetch-site'] && !['same-origin','none'].includes(req.headers['sec-fetch-site']))) return fail(403);
    if (!/^\/[a-zA-Z0-9./?=&-]*$/.test(req.url) || req.url.startsWith('//') || req.url.length>512) return fail(400);
    const headers={host:adminHost};
    if (req.method==='POST') {
      if (req.headers.origin!==origin || req.headers['content-type']!=='application/json' ||
          !req.headers['content-length'] || Number(req.headers['content-length'])>1024) return fail(403);
      Object.assign(headers,{origin,'content-type':'application/json','content-length':req.headers['content-length']});
    } else if (!['GET','HEAD'].includes(req.method) || req.headers['content-length'] || req.headers['transfer-encoding']) return fail(405);
    if (req.headers.authorization) headers.authorization=req.headers.authorization;
    const remote=request({hostname:upstream,port,agent,method:req.method,path:req.url,headers,timeout:10000},response=>{
      if (response.socket.getPeerCertificate().fingerprint256!==pin) {response.destroy();return fail(502);}
      const safe={'cache-control':'no-store'};
      for (const h of ['content-type','content-disposition','content-security-policy','x-content-type-options','x-frame-options','referrer-policy','cross-origin-resource-policy']) {
        if (response.headers[h]) safe[h]=response.headers[h];
      }
      res.writeHead(response.statusCode,safe);
      response.on('error',()=>res.destroy()).pipe(res);
    });
    remote.on('error',()=>fail(502));
    remote.on('timeout',()=>remote.destroy());
    req.on('aborted',()=>remote.destroy());
    req.pipe(remote);
  });
  server.once('close',()=>agent.destroy());
  return server;
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  const server=viewer(join(homedir(),'Library/Application Support/CrossPointe Central Connect/gringotts-admin'));
  server.on('error',()=>{console.error('Cannot start. Check for another Gringotts admin window on port 43885.');process.exitCode=1;});
  server.listen(43885,'127.0.0.1',async()=>{
    try {
      const result=await fetch('http://'+adminHost+'/healthz',{signal:AbortSignal.timeout(12000)});
      if (!result.ok || (await result.json()).mode!=='simulation') throw Error();
      console.log('Connected to Gringotts. Open http://'+adminHost+'/admin');
      console.log('Sign in as connect-admin. Control+C closes this Mac connection.');
    } catch {
      console.error('Could not verify Gringotts. Check the church LAN, pairing and TrueNAS app.');
      server.close(); process.exitCode=1;
    }
  });
}
