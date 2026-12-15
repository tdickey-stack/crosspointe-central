import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdirSync, chmodSync, readFileSync, writeFileSync, mkdtempSync, symlinkSync, rmSync, readdirSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createService} from './server.mjs';

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'cc-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const assets=join(dir,'static');
  mkdirSync(assets);
  for (const file of ['index.html','app.js','app.css','crosspointe.png','montserrat.woff2','scoreboard.js','scoreboard.html','scoreboard.css']) {
    writeFileSync(join(assets,file),'sample asset');
  }
  return {dir,assets};
}
function request(service,url,method='GET') {
  return fetch('http://127.0.0.1:'+service.address().port+url,{method});
}
async function start(t,settings) {
  const service=createService(settings);
  service.listen(0,'127.0.0.1');
  await once(service,'listening');
  t.after(()=>{service.close();service.closeAllConnections();});
  return service;
}

test('the service exports only aggregate sample data and never substitutes zeros for missing slots',async t=>{
  const service=await start(t,fixture(t));
  for (const [minutes,count] of [[20,56],[45,41]]) {
    const res=await request(service,'/api/overview?minutes='+minutes);
    assert.equal(res.status,200);
    const data=await res.json();
    assert.equal(data.week.totals.unique,count);
    assert.equal(data.mode,'simulation');
    assert.equal(data.timezone,'America/Chicago');
    assert.equal(data.storage,'ready');
    assert.equal(data.observations.length,6);
    const download=await request(service,'/api/report.json?minutes='+minutes);
    assert.match(download.headers.get('content-disposition'),/sample-/);
    const json=await download.text();
    assert.doesNotMatch(json,/participant|enrollment|device|phone-|tablet-|adult-|snapshots|startedAt|starts/);
    assert.deepEqual(JSON.parse(json).observations,data.observations);
  }
  const missing=await (await request(service,'/api/overview?gap=1')).json();
  assert.equal(missing.week.days[3].unique,null);
  assert.equal(missing.week.totals,null);
  assert.deepEqual(missing.observations,[]);
  assert.equal((await request(service,'/api/report.json?gap=1')).status,409);
});

test('only known assets, settings and read methods are served',async t=>{
  const opts=fixture(t);
  assert.throws(()=>createService({...opts,mode:'live'}));
  const service=await start(t,opts);
  const res=await request(service,'/');
  assert.match(res.headers.get('content-security-policy'),/default-src 'none'/);
  assert.equal(await res.text(),'sample asset');
  assert.equal((await request(service,'/scoreboard?gap=0&minutes=10')).status,200);
  assert.equal((await request(service,'/healthz','HEAD')).status,200);
  for(const path of ['/api/overview?gap=false','/api/overview?minutes=00','/api/overview?minutes=20&minutes=10','/api/overview?ssid=guests']) {
    assert.equal((await request(service,path)).status,400);
  }
  for(const path of ['/simulation.json','/server.mjs','/connect','/api/config','/.env']) assert.equal((await request(service,path)).status,404);
  for(const method of ['POST','PUT','DELETE']) assert.equal((await request(service,'/api/overview',method)).status,405);
});

test('private storage survives restarts and a storage failure blocks healthy status and reports',async t=>{
  const opts=fixture(t);
  const file=join(opts.dir,'simulation.json');
  createService(opts);
  const service=await start(t,opts);
  assert.deepEqual(JSON.parse(readFileSync(file)),{schema:1,starts:2});
  assert.equal(statSync(file).mode & 0o777,0o600);
  assert.equal((await request(service,'/healthz')).status,200);
  writeFileSync(file,'invalid');
  for (const url of ['/healthz','/api/overview','/api/report.json']) assert.equal((await request(service,url)).status,503);
  assert.throws(()=>createService(opts));
  assert.equal(readFileSync(file,'utf8'),'invalid');
  assert.deepEqual(readdirSync(opts.dir).sort(),['simulation.json','static']);
});

test('unsafe directories and linked state files fail closed',t=>{
  const opts=fixture(t);
  chmodSync(opts.dir,0o755);
  assert.throws(()=>createService(opts),/private/);
  chmodSync(opts.dir,0o700);
  symlinkSync(join(opts.assets,'index.html'),join(opts.dir,'simulation.json'));
  assert.throws(()=>createService(opts),/private/);
  assert.equal(readFileSync(join(opts.assets,'index.html'),'utf8'),'sample asset');
});
