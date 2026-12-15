import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {createGuestAdapter} from './unifi-guest.mjs';
import {createPortal} from './portal.mjs';

const origin = 'http://127.0.0.1:43723';
function testPortal({demo=false, hotspot=false, registration, selfMatch, adapter, remoteAddress}={}) {
  const site = hotspot ? 'https://portal.example.org' : origin;
  const phone = '192.168.80.10';
  let cookie, csrf, at = Date.parse('2026-12-13T15:00:00Z');
  const calls = {grants:0, polls:0, present:true};
  const gateway = {
    ...(hotspot && {admit:async ({url}) => url.pathname === '/guest/s/default/', peer:phone}),
    grant: async () => { calls.grants++; return true; },
    present:async () => calls.present,
    status:async () => { calls.polls++; return 'connected'; },
    ...adapter,
  };
  const portal = createPortal({origin:site, demo, gateway, device:'test-mac', now:()=>at,
    dashboard:'test board', registration, selfMatch});
  async function request(url, args, headers={}) {
    const req = Readable.from(args ? [new URLSearchParams({csrf,...args}).toString()] : []);
    Object.assign(req,{method:args?'POST':'GET',url, socket:{remoteAddress:remoteAddress || phone},
      headers:{host:new URL(site).host,cookie,origin:site,'content-type':'application/x-www-form-urlencoded',...headers}});
    const res = {headers:{},setHeader(k,v){this.headers[k]=v;},
      writeHead(status,extra){this.status=status;Object.assign(this.headers,extra);return this;},
      end(body){this.body=body;}};
    await portal.handle(req,res);
    if (res.headers['Set-Cookie']) cookie = res.headers['Set-Cookie'].split(';')[0];
    const token = res.body?.match(/name="csrf" value="([^"]+)"/);
    if (token) csrf=token[1];
    return res;
  }
  const go = async (action,args={}) => {
    const res=await request('/'+action,args);
    assert.equal(res.status,303);
    return request('/');
  };
  return {request,go,calls,lookup:portal.resolveDevice,advance:ms=>{at+=ms;},tick:portal.tick};
}
const guest = {firstName:'Jordan',lastName:'Taylor',email:'jordan@example.com',phone:'(615) 555-0101',adult:'yes',attendance:'agree-v2'};
const entry = '/guest/s/default/';

test('form requires contact before access and opt-ins default off',async()=>{
  const {request,go,calls,lookup}=testPortal();
  const home=(await request('/')).body;
  assert.doesNotMatch(home,/checked|oauth|Sign in with|Use Wi-Fi only/);
  for(const key of Object.keys(guest)){
    assert.equal((await request('/connect',{...guest,[key]:''})).status,422);
  }
  assert.equal((await request('/connect',guest,{origin:'https://other.test'})).status,403);
  assert.equal((await request('/connect',{...guest,csrf:'fake'})).status,403);
  assert.equal((await request('/wifi',{})).status,403);
  assert.equal(calls.grants,0);
  await request('/');
  const response=await go('connect',{...guest,personId:'forged',verified:'yes',updates:'yes'});
  assert.match(response.body,/Existing active profile matched/);
  assert.match(response.body,/Email requested · Texts off/);
  assert.equal(calls.grants,1);
  assert.equal(lookup('test-mac').personId,'sample-1');
  assert.equal(calls.polls,1);
  assert.equal((await request('/connect',guest)).status,403);
  assert.equal(calls.grants,1);
});

test('sample profile creation, repeat match, agreed metrics, removal and expiration',async()=>{
  const {request,go,lookup,advance,tick}=testPortal();
  await request('/');
  const input={...guest,firstName:'Alex',lastName:'Rivera',email:'alex@example.com',phone:'6155550103',sms:'yes'};
  const result=await go('connect',input);
  assert.match(result.body,/New sample profile created/);
  assert.match(result.body,/Email off · Texts requested/);
  const id=lookup('test-mac');
  assert.equal(id.personId,'sample-3');
  assert.equal(lookup('another'),null);
  for(let i=0;i<20;i++){advance(60000);await tick();}
  const body=(await request('/reading')).body;
  assert.equal(JSON.parse(body).result.observations[1].value,1);
  assert.doesNotMatch(body,/6155550103|Rivera|alex|sample-3|test-mac|sms/);
  await go('unlink');
  assert.equal(lookup('test-mac'),null);
  assert.equal(JSON.parse((await request('/reading')).body).result,null);
  await go('again');
  assert.match((await go('connect',input)).body,/Existing active profile matched/);
  assert.deepEqual(lookup('test-mac'),id);
  advance(3600000);
  assert.equal(lookup('test-mac'),null);
  assert.equal((await request('/')).status,410);
});

test('a disconnected phone or mismatched contact cannot count visits',async()=>{
  const {request,go,lookup,calls}=testPortal();
  await request('/');
  await go('connect',{...guest,phone:'6155550103'});
  assert.equal(lookup('test-mac'),null);
  await go('again');
  calls.present=false;
  await go('connect',{...guest});
  assert.equal(lookup('test-mac'),null);
  assert.equal(calls.polls,0);
});

test('the guest response reveals no record status, even on directory failure',async()=>{
  const pages=[];
  for(const kind of ['match','new','review','offline']){
    const registration=async({contact,choices})=>{
      assert.equal(contact.phone,'6155550101');
      assert.deepEqual(choices,{email:false,sms:true,visits:true});
      if(kind==='offline')throw Error('sensitive');
      return {kind,personId:'actual-id'};
    };
    const {request,go,calls,lookup}=testPortal({hotspot:true,registration});
    assert.equal((await request('/')).status,403);
    assert.match((await request(entry)).headers['Set-Cookie'],/HttpOnly.*SameSite=Lax.*Secure/);
    await request('/');
    const res=await go('connect',{...guest,sms:'yes',personId:'forged'});
    assert.equal(calls.grants,1);
    assert.equal(Boolean(lookup('test-mac')),['match','new'].includes(kind));
    assert.match(res.body,/You’re connected/);
    assert.doesNotMatch(res.body,/actual-id|sample-|jordan|sensitive|requested|scoreboard/i);
    pages.push(res.body.replaceAll(/name="csrf" value="[^"]+"/g,''));
    for(const path of ['/reading','/scoreboard','/callback'])assert.equal((await request(path)).status,404);
  }
  assert.equal(new Set(pages).size,1);
});

test('a simulated UniFi redirect, guest authorization and a guest submission pair after attendance agreement',async()=>{
  const phone='192.168.80.10', mac='02:00:00:00:00:01', ap='02:00:00:00:00:02';
  const row={macAddress:mac,ipAddress:phone,type:'WIRELESS',id:'device-1',
    access:{type:'GUEST',authorized:false}};
  let grants=0;
  const adapter=createGuestAdapter({settings:{site:'test',phone,mac},ap,ssid:'Home Guest',
    request:async ({path,method,body})=>{
      if(method==='POST'){
        assert.deepEqual(body,{action:'AUTHORIZE_GUEST_ACCESS',timeLimitMinutes:60});
        grants++;
        row.access.authorized=true;
        return;
      }
      return path.endsWith('device-1') ? row : {count:1,totalCount:1,offset:0,data:[row]};
    }});
  const {request,go,lookup}=testPortal({hotspot:true,adapter,registration:async()=>({kind:"match",personId:"78999"}),remoteAddress:'::ffff:'+phone});
  const entry='/guest/s/default/?'+new URLSearchParams({id:mac,ap,ssid:'Home Guest'});
  assert.equal((await request(entry)).status,303);
  assert.equal(grants,0);
  await request('/');
  await go('connect',{...guest});
  assert.equal(lookup('test-mac').personId,'78999');
  await go('unlink');
  assert.equal(lookup('test-mac'),null);
  assert.equal(grants,1);
});

test('a match requires the current agreement even if an old visits checkbox is submitted',async()=>{
  let calls=0;
  const {request,go,lookup}=testPortal({selfMatch:async()=>{calls++;return {kind:'match',personId:'785'};}});
  const home=(await request('/')).body;
  assert.match(home,/Match my profile/);
  assert.match(home,/Attendance reporting required/);
  assert.doesNotMatch(home,/Sample guests|name="visits"|<input[^>]* checked/);
  assert.equal((await request('/connect',{...guest,attendance:'',visits:'yes'})).status,422);
  assert.equal(calls,0);
  const res=await go('connect',guest);
  assert.match(res.body,/Profile matched/);
  assert.match(res.body,/Email off · Texts off/);
  assert.equal(calls,1);
  assert.deepEqual(lookup('test-mac'),{orgId:'2453',personId:'785'});
  await go('unlink');
  assert.equal(lookup('test-mac'),null);
});
test('the read-only check never falls back to a sample or creates a link upon failure',async()=>{
  for(const kind of ['unavailable','review','new','mismatch']){
    const {request,go,lookup}=testPortal({selfMatch:async()=>({kind,personId:'800'})});
    await request('/');
    const result=await go('connect',guest);
    assert.match(result.body,/No link created/);
    assert.equal(lookup('test-mac'),null);
  }
  assert.throws(()=>testPortal({hotspot:true,selfMatch:async()=>{}}));
  assert.throws(()=>testPortal({demo:true,selfMatch:async()=>{}}));
});
