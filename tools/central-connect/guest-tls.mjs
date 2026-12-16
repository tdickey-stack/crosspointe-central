import {X509Certificate,createPrivateKey} from 'node:crypto';
import {readFileSync,lstatSync} from 'node:fs';
import {connect} from 'node:tls';
import {createServer} from 'node:https';

// Shared direct TLS boundary for the wired pilot and a future dedicated NAS
// portal. Never load the administrator mTLS credentials or an ACME account key.
export function guestTls({name,fullchain,privateKey}) {
  const info = lstatSync(privateKey);
  if (!info.isFile() || (info.mode & 0o077)) throw Error('Use a private key file accessible only to its owner');
  const cert = readFileSync(fullchain);
  const leaf = new X509Certificate(cert);
  const key = readFileSync(privateKey);
  if (!name || !leaf.checkHost(name,{subject:'never',wildcards:false}) || leaf.ca ||
      !leaf.checkPrivateKey(createPrivateKey(key)) || Date.parse(leaf.validFrom) > Date.now() ||
      Date.parse(leaf.validTo) <= Date.now()) throw Error('Check the portal certificate');
  return {cert,key,minVersion:'TLSv1.2'};
}

// Bind a specific interface, then verify the actual served chain and hostname
// with normal client trust before accepting any application requests.
export async function startGuestTls({host,port,name,fullchain,privateKey,handle}) {
  const options = guestTls({name,fullchain,privateKey});
  let ready = false;
  const server = createServer({...options,requestTimeout:15000,headersTimeout:10000,
    handshakeTimeout:8000,maxHeaderSize:8192},(req,res) => {
    if (!ready) return res.writeHead(503).end();
    Promise.resolve().then(() => handle(req,res)).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  server.maxConnections = 32;
  server.setTimeout(45000);
  try {
    await new Promise((resolve,reject) => {
      server.once('error',reject);
      server.listen(port,host,resolve);
    });
    await new Promise((resolve,reject) => {
      const probe = connect({host,port:server.address().port,servername:name,rejectUnauthorized:true,
        timeout:5000},() => { probe.end(); resolve(); });
      probe.on('timeout',() => probe.destroy(Error('TLS timeout')));
      probe.on('error',reject);
    });
    ready = true;
    return server;
  } catch (error) {
    server.close();
    server.closeAllConnections();
    throw error;
  }
}
