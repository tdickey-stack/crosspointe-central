import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createChurchRegistration} from './pco-registration.mjs';

const input={contact:{firstName:'Alex',lastName:'Rivera',email:'alex@example.com',phone:'6155550103'},
  choices:{sms:true,visits:true,email:false},submittedAt:101,active:()=>true};

function setup({verified=true,org='2453',allowCreation=false,failEmail=false}={}) {
  const calls=[],holds=[],logs=[];
  let reserved=false;
  const register=createChurchRegistration({
    accessToken:'mock',allowCreation,
    verify:async()=>verified,
    reserve:async()=>{if(reserved)return false;reserved=true;return true;},
    record:async data=>{logs.push(data);return true;},
    hold:async data=>holds.push(data),
    transport:async(url,init)=>{
      const path=new URL(url).pathname;
      calls.push([init.method,path]);
      assert.equal(init.redirect,'error');
      assert.equal(new URL(url).origin,'https://api.planningcenteronline.com');
      if(path==='/people/v2')return Response.json({data:{type:'Organization',id:org}});
      if(init.method==='GET')return Response.json({data:[],meta:{total_count:0,count:0}});
      if(failEmail && path.endsWith('/emails'))throw Error('ambiguous response');
      const {type,attributes}=JSON.parse(init.body).data;
      return Response.json({data:{id:'999',type,attributes,relationships:{person:{data:{type:'Person',id:'999'}}}}});
    },
  });
  return {register,calls,holds,logs};
}

test('unverified or wrong-church guests never reach People search or creation',async()=>{
  for(const options of [{verified:false},{org:'111'}]){
    const {register,calls}=setup({...options,allowCreation:true});
    assert.deepEqual(await register({...input,verified:true}),{kind:'review'});
    assert.equal(calls.length,options.verified===false?0:1);
  }
});

test('no creation by default, even with no directory candidates',async()=>{
  const {register,calls,logs}=setup();
  assert.deepEqual(await register(input),{kind:'review'});
  assert.equal(calls.filter(([m])=>m==='POST').length,0);
  assert.equal(logs.length,0);
});

test('confirmed creation records separate positive requests after all three writes',async()=>{
  const {register,calls,logs}=setup({allowCreation:true});
  assert.deepEqual(await register(input),{kind:'new',personId:'999'});
  assert.deepEqual(calls.filter(([m])=>m==='POST').map(([,p])=>p),[
    '/people/v2/people','/people/v2/people/999/emails','/people/v2/people/999/phone_numbers']);
  assert.deepEqual(logs,[{personId:'999',requests:['sms','visits'],submittedAt:101,source:'guest-wifi',version:2,kind:'new'}]);
});

test('uncertain email write holds the created person and prevents a second create attempt',async()=>{
  const {register,calls,holds,logs}=setup({allowCreation:true,failEmail:true});
  assert.deepEqual(await register(input),{kind:'review'});
  assert.deepEqual(await register(input),{kind:'review'});
  assert.equal(holds[0].personId,'999');
  assert.equal(holds[0].reason,'unconfirmed-email');
  assert.equal(calls.filter(([m,p])=>m==='POST' && p==='/people/v2/people').length,1);
  assert.equal(logs.length,0);
});
