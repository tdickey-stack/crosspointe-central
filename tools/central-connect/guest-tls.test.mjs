import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {chmodSync,mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {guestTls,startGuestTls} from './guest-tls.mjs';

test('direct guest TLS rejects an exposed key, wrong SAN, mismatched key and untrusted chain',async t=>{
  const dir = mkdtempSync(join(tmpdir(),'guest-tls-'));
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  const name='guest.example.com';
  for(const id of ['guest','other']) {
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-days','1','-nodes','-subj','/CN='+name,
      '-addext','basicConstraints=critical,CA:FALSE','-addext','subjectAltName=DNS:'+name,'-addext','extendedKeyUsage=serverAuth',
      '-keyout',id+'.key','-out',id+'.crt'],{cwd:dir,stdio:'ignore'});
    chmodSync(join(dir,id+'.key'),0o600);
  }
  const options={name,fullchain:join(dir,'guest.crt'),privateKey:join(dir,'guest.key')};
  assert.equal(guestTls(options).minVersion,'TLSv1.2');
  assert.throws(()=>guestTls({...options,name:'another.example.com'}));
  assert.throws(()=>guestTls({...options,privateKey:join(dir,'other.key')}));
  chmodSync(options.privateKey,0o644);
  assert.throws(()=>guestTls(options));
  chmodSync(options.privateKey,0o600);
  await assert.rejects(startGuestTls({...options,host:'127.0.0.1',port:0,handle:()=>assert.fail()}),
    {code:'DEPTH_ZERO_SELF_SIGNED_CERT'});
});
