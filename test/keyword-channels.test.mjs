import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {transformSync} from "esbuild";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import * as workflows from "../src/sermon-links/workflows.mjs";

const {channelError,channelSubmission,newWorkflow,saveChannels,selectedChannels,smsBlock,smsBody,
  smsConfirmation,smsStatus,withSmsResult} = workflows;
const facebook = {platform:"facebook",mediaId:"1_2"};
const instagram = {platform:"instagram",mediaId:"3"};
const data = {sms:{rows:[],canCreateSms:true,partial:false},canEdit:true,mode:"live",clips:[],workflows:[]};
const base = {...newWorkflow("HELLO"),message:"  Welcome to CrossPointe!  ",channels:["facebook","instagram"]};
const both = {...base,createSms:true};
const text = {...both,channels:[],active:true};
const yes = ()=>true;
function fixture(provider=async req=>({status:"verified",keyword:req.keyword})) {
  const calls=[];
  const request = async req=>{
    calls.push(req);
    return req.action==="saveWorkflow" ?
      {workflow:{...req.workflow,url:workflows.destination(req.workflow),revision:req.workflow.revision+1}} : provider(req);
  };
  return {calls,request};
}

test("new keywords cover both channels by default and editing preserves only the saved platforms", async ()=>{
  assert.deepEqual(selectedChannels(newWorkflow()),["facebook","instagram"]);
  assert.deepEqual(selectedChannels({...base,revision:2,channels:["instagram"]}),["instagram"]);
  assert.deepEqual(selectedChannels({revision:1,smsOnly:true,items:[]}),[]);
  const {calls,request}=fixture();
  await saveChannels({...base,channels:["facebook"]},data,request,()=>assert.fail("Unexpected confirmation"));
  assert.equal(calls.length,1);
  assert.deepEqual(calls[0].workflow.items,[]);
  assert.equal(calls[0].workflow.createSms,undefined);
  assert.deepEqual(calls[0].workflow.channels,["facebook"]);
  assert.equal(channelError(base,data),"");
  assert.match(channelError({...base,channels:[]},data),/Select/);
  assert.match(channelError({...text,revision:2},data),/Keep/);
});

test("a live change confirms only enabled platforms, all posts and exact future requests", async ()=>{
  const {calls,request}=fixture();
  const draft={...base,channels:["instagram"],active:true,items:[facebook,instagram]};
  const result=await saveChannels(draft,data,request,preview=>{
    assert.match(preview,/Instagram/);
    assert.doesNotMatch(preview,/Facebook|selected posts/);
    assert.match(preview,/new top-level comments on all posts and Reels/);
    assert.match(preview,/new direct messages/);
    assert.match(preview,/HELLO by itself/);
    return true;
  });
  assert.deepEqual(result.saved.channels,["instagram"]);
  assert.deepEqual(result.saved.items,[]);
  assert.equal(calls.length,1);
});

test("SMS only never activates social replies or submits hidden posts", async ()=>{
  const {calls,request}=fixture();
  const result=await saveChannels(text,data,request,preview=>{
    assert.match(preview,/live HELLO SMS/);
    assert.match(preview,/CrossPointe Church: Welcome to CrossPointe!/);
    assert.match(preview,/One text per request. No list enrollment/);
    assert.doesNotMatch(preview,/posts|direct messages/);
    return true;
  });
  assert.equal(result.smsResult,"verified");
  assert.deepEqual(calls,[{action:"saveWorkflow",workflow:{
    keyword:"HELLO",message:"Welcome to CrossPointe!",kind:"message",url:"",revision:0,
    smsOnly:true,active:false,items:[],
  }},{action:"createSms",keyword:"HELLO",revision:1,confirm:"HELLO"}]);
});

test("combined edits save the social reply first and use the confirmed revision for SMS", async ()=>{
  const {calls,request}=fixture();
  const draft={...both,revision:5,active:true};
  assert.equal(await saveChannels(draft,data,request,()=>false),null);
  assert.equal(calls.length,0);
  await saveChannels(draft,data,request,preview=>{
    assert.match(preview,/Facebook and Instagram/);
    assert.match(preview,/all posts and Reels.*direct messages/);
    assert.match(preview,/live HELLO SMS/);
    return true;
  });
  assert.deepEqual(calls[0],{action:"saveWorkflow",workflow:channelSubmission(draft)});
  assert.deepEqual(calls[1],{action:"createSms",keyword:"HELLO",revision:6,confirm:"HELLO"});
  assert.equal(calls[0].workflow.smsOnly,undefined);
  assert.deepEqual(calls[0].workflow.items,[]);
  assert.deepEqual(calls[0].workflow.channels,["facebook","instagram"]);
});

test("confirmation mirrors the provider header, canonical URL, reserved SERMON and body limits", ()=>{
  const linked={...text,kind:"link",url:"https://crosspointe.tv"};
  assert.equal(smsBody(linked),"Welcome to CrossPointe! https://crosspointe.tv/");
  assert.equal(smsBody({...linked,kind:"form"}),"Welcome to CrossPointe! https://crosspointe.tv/");
  assert.equal(smsBody({...text,kind:"next"}),"Welcome to CrossPointe! https://central.crosspointe.tv/k/HELLO");
  assert.match(smsConfirmation({keyword:"SERMON"}),/Watch the latest sermon here: https:\/\/central.crosspointe.tv\/sermon/);
  const max={...linked,shortenLink:false,url:"https://crosspointe.tv/"+"x".repeat(320-smsBody(linked).length)};
  assert.equal(smsBody(max).length,320);
  assert.equal(channelError(max,data),"");
  assert.match(channelError({...max,url:max.url+"x"},data),/320/);
  assert.match(channelError({...text,keyword:"YES"},data),/4–24/);
  assert.match(channelError({...text,keyword:"STA_FF"},data),/4–24/);
});

test("SMS is locked for unavailable, partial, restricted or already configured catalogs and enrollment", async ()=>{
  const {calls,request}=fixture();
  for (const sms of [null,{}, {...data.sms,partial:true}, {...data.sms,canCreateSms:false},
    {...data.sms,rows:[{keyword:"HELLO",steps:[]}]}]) {
    assert.ok(smsBlock(text,{...data,sms}));
    await assert.rejects(saveChannels(text,{...data,sms},request,yes));
  }
  assert.match(smsBlock({...text,kind:"workflow"},data),/Enrollment is off/);
  assert.match(smsBlock({...text,kind:"newsletter"},data),/closed/);
  await assert.rejects(saveChannels(text,{...data,canEdit:false},request,yes),/View only/);
  assert.equal(calls.length,0);
  await saveChannels(base,{...data,sms:null},request,yes);
  assert.equal(calls.length,1);
});

test("an unconfirmed Central save or different saved message cannot trigger an SMS request", async ()=>{
  const saved = channelSubmission(both);
  for (const bad of [{...saved,revision:2},{...saved,keyword:"OTHER",revision:1}]) {
    await assert.rejects(saveChannels(both,data,async req=>{
      assert.equal(req.action,"saveWorkflow");
      return {workflow:bad};
    },yes),/confirm the save/);
  }
  const result = await saveChannels(both,data,async req=>{
    assert.equal(req.action,"saveWorkflow");
    return {workflow:{...saved,revision:1,message:"Different"}};
  },yes);
  assert.equal(result.smsResult,"blocked");
});

test("a failed text setup preserves the saved social revision and never retries an uncertain request", async ()=>{
  for (const [error,expected] of [
    [new Error("offline"),"verify-manually"],
    [{status:503},"verify-manually"],
    [{status:409,code:"verify-manually"},"verify-manually"],
    [{status:409,code:"already-exists"},"already-exists"],
    [{status:403},"blocked"],
  ]) {
    const {calls,request}=fixture(async ()=>{throw error;});
    const result = await saveChannels(both,data,request,yes);
    assert.equal(result.saved.revision,1);
    assert.equal(result.smsResult,expected);
    const next=withSmsResult(data,both.keyword,result.smsResult);
    if (expected!=="blocked") await assert.rejects(saveChannels(both,next,request,yes));
    assert.deepEqual(calls.map(c=>c.action),["saveWorkflow","createSms"]);
  }
  assert.match(smsStatus["verify-manually"],/do not retry/);
});

test("editor renders SMS unchecked for new words, locks typed existing names and previews text without social posts", ()=>{
  const jsx=readFileSync(new URL("../src/sermon-links/Keywords.jsx",import.meta.url),"utf8");
  const {code}=transformSync(jsx,{loader:"jsx",format:"cjs"});
  function render(draft,sms=data.sms) {
    const states=[base,draft];
    const modules={react:{...React,useState:value=>React.useState(states.length?states.shift():value)},
      "./workflows.mjs":workflows};
    const module={exports:{}};
    new Function("module","require",code)(module,id=>modules[id]);
    return renderToStaticMarkup(React.createElement(module.exports.Keywords,{data:{...data,sms}}));
  }
  assert.match(render(base),/type="checkbox"\/> SMS via Clearstream/);
  const social=render({...base,channels:["instagram"]});
  assert.match(social,/<h2>Instagram<\/h2>/);
  assert.match(social,/by itself in a direct message or as a top-level comment on any post or Reel/);
  assert.match(social,/DM preview/);
  assert.doesNotMatch(social,/Search posts|Posts &amp; Reels|Clear selection|selected posts/);
  const existing=render(base,{...data.sms,rows:[{keyword:"HELLO"}]});
  assert.match(existing,/type="checkbox" disabled="" checked=""\/> SMS via Clearstream/);
  assert.match(existing,/Managed in Clearstream/);
  const only=render(text);
  assert.match(only,/SMS preview/);
  assert.doesNotMatch(only,/Shorten link/);
  const form=render({...text,kind:"form",url:"https://crosspointetv.churchcenter.com/people/forms/45"});
  assert.match(form,/Message before the link<textarea/);
  assert.match(form,/checked=""\/>\s*Shorten link for SMS/);
  assert.match(form,/Saves \d+ characters/);
  assert.ok(form.includes("CrossPointe Church: Welcome to CrossPointe! https://central.crosspointe.tv/k/HELLO"));
  assert.doesNotMatch(only,/Posts &amp; Reels|Enable social replies|DM preview/);
});

test("SMS shortening defaults on for all links and never changes the social destination",async ()=>{
  for (const [kind,url] of [
    ["form","https://crosspointetv.churchcenter.com/people/forms/45"],
    ["link",workflows.guideUrl],["next",""],["newsletter",""],["sermon","https://youtu.be/abcdefghijk"],
  ]) {
    const draft={...both,kind,url};
    const target=workflows.destination(draft);
    for (const shortenLink of [undefined,false]) {
      const {calls,request}=fixture();
      const reply={...draft,shortenLink};
      const link=shortenLink===false ? target : "https://central.crosspointe.tv/k/HELLO";
      assert.equal(smsBody(reply),"Welcome to CrossPointe! "+link);
      const result=await saveChannels(reply,{...data,newsletterEnabled:true},request,notice=>{
        assert.ok(notice.includes("CrossPointe Church: "+smsBody(reply)));
        assert.ok(notice.includes(target));
        return true;
      });
      assert.equal(result.smsResult,"verified");
      assert.equal(workflows.destination(calls[0].workflow),target);
      assert.equal("shortenLink" in calls[0].workflow,false);
      assert.deepEqual(calls[1],{action:"createSms",keyword:"HELLO",revision:1,confirm:"HELLO",shortenLink:shortenLink!==false});
    }
  }
});

test("matching short URLs cannot hide a saved destination change",async ()=>{
  for (const draft of [{...both,kind:"link",url:workflows.guideUrl},{...both,kind:"next"}]) {
    const result=await saveChannels(draft,data,async req=>{
      assert.equal(req.action,"saveWorkflow");
      return {workflow:{...req.workflow,revision:1,url:"https://crosspointe.tv/different-resource"}};
    },yes);
    assert.equal(result.smsResult,"blocked");
  }
});

test("reused names confirm the same new revision and link that Central saves",async ()=>{
  const {calls,request}=fixture();
  const draft={...both,kind:"form",url:"https://crosspointetv.churchcenter.com/people/forms/64"};
  const loaded={...data,removedRevisions:{HELLO:10}};
  const preview=workflows.smsPreview(draft,loaded);
  assert.ok(preview.text.endsWith("/k/HELLO-b"));
  const result=await saveChannels(draft,loaded,request,notice=>{
    assert.ok(notice.includes(preview.text));
    return true;
  });
  assert.equal(result.smsResult,"verified");
  assert.equal(calls[0].workflow.revision,10);
  assert.equal(calls[1].revision,11);
});

test("social and SMS shortening are independent and full destinations stay editable",async ()=>{
  const url="https://crosspointetv.churchcenter.com/people/forms/12345?ref=event";
  for (const shortenSocial of [undefined,true,false]) {
    const draft={...both,kind:"form",url,shortenSocial,shortenLink:shortenSocial===false};
    const {calls,request}=fixture();
    const result=await saveChannels(draft,data,request,yes);
    assert.equal(result.smsResult,"verified");
    assert.equal(calls[0].workflow.url,url);
    assert.equal(calls[0].workflow.shortenSocial!==false,shortenSocial!==false);
    assert.equal(calls[1].shortenLink,shortenSocial===false);
    const preview=workflows.socialPreview(draft);
    assert.equal(preview.shortened,shortenSocial!==false);
    assert.equal(preview.label.length,shortenSocial===false ? url.length : 42);
    assert.equal(preview.savings,url.length-42);
  }
  const short={...both,kind:"link",url:"https://crosspointe.tv/"};
  assert.equal(workflows.socialPreview(short).label,short.url);
  assert.equal(workflows.socialPreview(short).savings,0);
});
