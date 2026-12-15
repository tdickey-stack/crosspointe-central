import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {execFileSync} from 'node:child_process';
import {chmodSync,mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {get} from 'node:https';
import {createService} from './server.mjs';
import {adminHost,makeAccount,nasAuth} from './nas-auth.mjs';
import {viewer} from './nas-viewer.mjs';

test('paired service validates TLS, password, operator identity and logout',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'paired-'));
  const auth=join(dir,'auth');
  const assets=join(dir,'static');
  mkdirSync(auth,{mode:0o700});mkdirSync(assets);
  t.after(()=>rmSync(dir,{force:true,recursive:true}));
  for (const file of ['index.html','app.js','app.css','crosspointe.png','montserrat.woff2','scoreboard.html',
    'scoreboard.css','scoreboard.js','admin.js','admin.css','nas.html']) writeFileSync(join(assets,file),file);
  for(const name of ['client','server']) {
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-sha256','-days','1','-nodes','-subj','/CN='+name,
      '-addext','basicConstraints=critical,CA:FALSE','-addext','subjectAltName=IP:127.0.0.1','-addext','extendedKeyUsage='+name+'Auth',
      '-keyout',name+'.key','-out',name+'.crt'],{cwd:auth,stdio:'ignore'});
    for(const ext of ['key','crt']) chmodSync(join(auth,name+'.'+ext),0o600);
  }
  const user={username:'test-admin',password:'fictional-test-only'};
  const record=await makeAccount(user.username,user.password);
  const account=join(auth,'account.json');
  writeFileSync(account,JSON.stringify({...record,verifier:[record.verifier]}),{mode:0o600});
  assert.throws(()=>nasAuth(auth));
  writeFileSync(account,JSON.stringify(record));
  assert.throws(()=>createService({dir,assets,nasDir:auth,adminCode:'1234567890'}));
  const service=createService({dir,assets,nasDir:auth});
  service.listen(0,'127.0.0.1'); await once(service,'listening');
  const port=service.address().port;
  const proxy=viewer(auth,'127.0.0.1',port);
  proxy.listen(0,'127.0.0.1');await once(proxy,'listening');
  t.after(()=>{for (const server of [proxy,service]) {server.close();server.closeAllConnections();}});
  await assert.rejects(new Promise((resolve,reject)=>{
    get({hostname:'127.0.0.1',port,ca:readFileSync(join(auth,'server.crt')),headers:{host:adminHost}},resolve).on('error',reject);
  }));
  const http=await import('node:http');
  const api=(path,body,token,origin='http://'+adminHost)=>new Promise((resolve,reject)=>{
    const data=body?JSON.stringify(body):'';
    const headers={host:adminHost,origin};
    if (data) Object.assign(headers,{'content-type':'application/json','content-length':Buffer.byteLength(data)});
    if (token) headers.authorization='Bearer '+token;
    const req=http.request({hostname:'127.0.0.1',port:proxy.address().port,path,headers,method:data?'POST':'GET'},res=>{
      let text='';res.on('data',chunk=>text+=chunk);
      res.on('end',()=>resolve({status:res.statusCode,text}));
    });
    req.on('error',reject);req.end(data);
  });
  assert.equal((await api('/admin')).text,'nas.html');
  assert.equal((await api('/api/admin/state')).status,401);
  assert.equal((await api('/api/admin/login',user,null,'http://elsewhere.invalid')).status,403);
  assert.equal((await api('/api/admin/login',{...user,password:'wrong'})).status,401);
  const token=JSON.parse((await api('/api/admin/login',user)).text).session;
  assert.ok(token);
  const result=JSON.parse((await api('/api/admin/change',{minutes:45},token)).text);
  assert.equal(result.week.totals.unique,41);
  assert.equal(result.audit[0].actor,user.username);
  assert.equal((await api('/api/admin/logout',{},token)).status,200);
  assert.equal((await api('/api/admin/state',undefined,token)).status,401);
});
