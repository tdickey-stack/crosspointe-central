import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {homeHotspot} from './home-hotspot.mjs';
import {createPortal} from './portal.mjs';

const host='192.168.2.5';
const ap='02:00:00:00:00:02';
const settings={ip:'192.168.2.1',site:'test',key:'mock-key',phone:'192.168.5.10',mac:'02:00:00:00:00:01'};
const entry='/guest/s/default/?'+new URLSearchParams({id:settings.mac,ap,ssid:'Hogwarts',url:'https://outside.example/'});
const valid={adult:'yes',attendance:'agree-v2',sample:'returning'};

function fixture({demo=false, confirm=true}={}) {
  let cookie, csrf, grants=0, time=Date.now();
  const client={id:'client',ipAddress:settings.phone,type:'WIRELESS',macAddress:settings.mac,
    access:{type:'GUEST',authorized:false}};
  const request=async ({method,path,body})=>{
    if(method==='POST') {
      assert.equal(path,'/proxy/network/integration/v1/sites/test/clients/client/actions');
      assert.deepEqual(body,{action:'AUTHORIZE_GUEST_ACCESS',timeLimitMinutes:60});
      grants++;
      client.access.authorized=confirm;
      return;
    }
    return path.endsWith('/client')?client:{data:[client],offset:0,count:1,totalCount:1};
  };
  const app=homeHotspot({demo,...(!demo&&{host,ap,settings,request}),now:()=>time,dashboard:'operator only'});
  async function send(url, input, {board=false,remote,headers}={}) {
    const origin=board?new URL(app.scoreboard).origin:app.origin;
    const req=Readable.from(input?[new URLSearchParams({csrf,...input}).toString()]:[]);
    Object.assign(req,{method:input?'POST':'GET',url,socket:{remoteAddress:remote || (board||demo?'127.0.0.1':settings.phone)},
      headers:{origin,host:new URL(origin).host,cookie,'content-type':'application/x-www-form-urlencoded',...headers}});
    const res={headers:{},setHeader(k,v){this.headers[k]=v;},
      writeHead(status,extra){this.status=status;Object.assign(this.headers,extra);return this;},
      end(body){this.body=body;}};
    await (board?app.handleOperator:app.handleGuest)(req,res);
    if(res.headers['Set-Cookie'])cookie=res.headers['Set-Cookie'].split(';')[0];
    csrf=res.body?.match(/name="csrf" value="([^"]+)"/)?.[1] || csrf;
    return res;
  }
  const read=async()=>JSON.parse((await send('/reading',null,{board:true})).body);
  return {send,read,grants:()=>grants,advance:()=>{time+=3600001;}};
}

test('test HTTP requires a private listener and excludes any real registration or self-match handler',()=>{
  const gateway={peer:settings.phone,admit:()=>true};
  const config={gateway,origin:'http://'+host,device:'test',sample:true};
  for(const changed of [{registration:()=>{}},{selfMatch:()=>{}},{origin:'http://example.org'},
    {sample:false,registration:()=>{}},{demo:true},{gateway:{}}]) {
    assert.throws(()=>createPortal({...config,...changed}));
  }
  for(const changed of [{demo:true},{host:'0.0.0.0'},{host:settings.ip},{host:'127.0.0.1'},
    {settings:{...settings,site:'auto'}},{settings:{...settings,phone:'203.0.113.2'}}]) {
    assert.throws(()=>homeHotspot({host,ap,settings,...changed}));
  }
});

test('only the selected guest redirect can start a session and dashboard data stays on the Mac',async()=>{
  const {send,grants,read}=fixture();
  assert.equal((await read()).stage,'waiting');
  assert.equal((await send('/')).status,403);
  assert.equal((await send(entry,null,{remote:'192.168.5.20',headers:{'x-forwarded-for':settings.phone}})).status,403);
  assert.equal((await send(entry.replace('Hogwarts','Different'))).status,400);
  assert.equal((await send(entry)).headers.Location,'/');
  const html=(await send('/')).body;
  assert.match(html,/Choose a fictional guest/);
  assert.doesNotMatch(html,/mock-key|type="(text|email|tel)"|outside.example|<script|name="(updates|sms)"[^>]*checked/);
  for(const path of ['/reading','/scoreboard']){
    assert.equal((await send(path)).status,404);
    assert.equal((await send(path,null,{board:true,remote:settings.phone})).status,403);
    assert.equal((await send(path,null,{board:true,headers:{host:'outside.example'}})).status,403);
  }
  assert.equal((await send('/scoreboard',null,{board:true})).body,'operator only');
  assert.equal((await read()).stage,'welcome');
  assert.equal(grants(),0);
});

test('a sample and current agreement are required, contact overrides and cross-site posts never grant access',async()=>{
  const {send,grants}=fixture();
  await send(entry);
  await send('/');
  for(const invalid of [{sample:'other'},{adult:''},{attendance:''},{phone:'fake'},{email:'private@example.org'},
    {firstName:'Person'},{personId:'other'},{sms:'anything'}]){
    const response=await send('/connect',{...valid,...invalid});
    assert.equal(response.status,422);
    assert.doesNotMatch(response.body,/private@example.org/);
  }
  assert.equal((await send('/connect',valid,{headers:{origin:'null'}})).status,403);
  assert.equal((await send('/connect',{...valid,csrf:'incorrect'})).status,403);
  assert.equal(grants(),0);
});

test('one controller grant is verified before linking the fictional guest and counting locally',async()=>{
  const {send,grants,read,advance}=fixture();
  await send(entry);
  await send('/');
  assert.equal((await send('/connect',{...valid,sms:'yes'})).status,303);
  const success=(await send('/')).body;
  assert.match(success,/You’re connected/);
  assert.doesNotMatch(success,/mock-key|sample-1|matched|jordan|scoreboard/i);
  const state=await read();
  assert.equal(state.outcome,'match');
  assert.equal(state.linked,true);
  assert.equal(state.sms,true);
  assert.equal(state.email,false);
  assert.equal(state.result.status,'connected');
  assert.doesNotMatch(JSON.stringify(state),/sample-1|mock-key|Jordan|192\.168|02:00/);
  assert.equal((await send('/connect',valid)).status,403);
  await send('/');
  await send('/unlink',{});
  assert.equal((await read()).linked,false);
  assert.equal(grants(),1);
  advance();
  assert.equal((await send(entry)).status,410);
  assert.equal(await read(),null);
});

test('an unconfirmed controller response cannot produce success or a duplicate grant',async()=>{
  const {send,grants,read}=fixture({confirm:false});
  for(let i=0;i<2;i++){
    await send(entry);
    await send('/');
    await send('/connect',valid);
    assert.match((await send('/')).body,/couldn’t confirm/);
    assert.equal((await read()).stage,'failed');
    assert.equal((await read()).linked,false);
  }
  assert.equal(grants(),1);
});

test('preview walks the redirect, simulates creation then matching, and can restart with a stale cookie',async()=>{
  const {send,read}=fixture({demo:true});
  const redirect=await send('/',null,{headers:{cookie:'cc_sample=old'}});
  assert.match(redirect.headers.Location,/^\/guest\/s\/default\//);
  await send(redirect.headers.Location);
  for(const outcome of ['new','match']){
    await send('/');
    await send('/connect',{...valid,sample:'new'});
    assert.match((await send('/')).body,/Test complete/);
    assert.equal((await read()).outcome,outcome);
    await send('/again',{});
  }
});

test('full portal URL uses an unprivileged port and still verifies bare-path redirects',async()=>{
  const app=homeHotspot({host,ap,settings});
  assert.equal(app.origin,'http://'+host+':43880');
  const {send,grants}=fixture();
  const root=entry.replace('/guest/s/default/','/');
  assert.equal((await send(root.replace('Hogwarts','other'))).status,400);
  assert.equal((await send(root,null,{remote:host})).status,403);
  assert.equal((await send(root)).headers.Location,'/');
  assert.match((await send('/')).body,/Choose a fictional guest/);
  assert.equal(grants(),0);
});

test('operator distinguishes no redirect from a rejected one without logging addresses or URLs',async()=>{
  const {send,read}=fixture();
  await send(entry,null,{remote:'192.168.5.20'});
  assert.equal((await read()).lastCheck,undefined);
  await send(entry.replace('Hogwarts','Other'));
  assert.equal((await read()).lastCheck,'redirect-rejected');
  assert.doesNotMatch(JSON.stringify(await read()),/Other|outside|192\.168|02:00/);
  await send(entry);
  assert.equal((await read()).lastCheck,'redirect-accepted');
  await send('/');
  assert.equal((await read()).lastCheck,'page-opened');
});

test('the grant listener still rejects an automatic entry without the expected AP and SSID', async () => {
  const {send, read, grants} = fixture();
  const params = new URLSearchParams({id:settings.mac, ap:'02:00:00:00:00:99'});
  for (const path of ['/?', '/guest/s/default/?']) {
    const rejected = await send(path + params);
    assert.equal(rejected.status, 400);
    assert.equal(rejected.headers['Set-Cookie'], undefined);
    assert.equal((await send('/')).status, 403);
    assert.equal((await send('/connect', valid)).status, 403);
  }
  assert.equal((await read()).linked, false);
  assert.equal(grants(), 0);
});
