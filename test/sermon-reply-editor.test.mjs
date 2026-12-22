import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {transformSync} from "esbuild";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {validateMessage} from "../functions/conversations/keyword-workflows.js";
import {defaultSermonIntro} from "../functions/conversations/sermon-reply.js";
import * as workflows from "../src/sermon-links/workflows.mjs";

const {sermonIntroError,saveSermonReply,hasSermonReply} = workflows;
const sermonReply = {message:defaultSermonIntro,revision:0};
const data = {canEdit:true,workflows:[],sermonReply,sms:{rows:[{keyword:"SERMON"}]}};
const start = {...sermonReply,keyword:"SERMON"};
const draft = {...start,message:"  Thanks for joining us!  "};

test("the restored SERMON intro and plain-text constraints match the sender",()=>{
  assert.equal(workflows.defaultSermonIntro,defaultSermonIntro);
  for (const text of [defaultSermonIntro,draft.message,"x".repeat(240),"Here you go 🙌"]) {
    assert.equal(sermonIntroError(text),"");
    assert.equal(validateMessage(text),text.trim());
  }
  for (const text of [" ","a\nb","<b>Hi</b>","x".repeat(241),"https://example.org",
    "example。org","example．org","example\u200b.org","email:someone"]) {
    assert.ok(sermonIntroError(text));
    assert.throws(()=>validateMessage(text));
  }
});

test("SERMON saves only the intro at the loaded revision, with no workflow or text actions",async()=>{
  const calls = [];
  const updated = {message:draft.message.trim(),revision:1};
  const result = await saveSermonReply(draft,data,async body=>{
    calls.push(body);
    return {sermonReply:updated};
  });
  assert.deepEqual(calls,[{action:"saveSermonReply",message:updated.message,revision:0}]);
  assert.deepEqual(result,updated);
  for (const reply of [null,sermonReply,{...updated,message:"different"},{...updated,revision:2}]) {
    await assert.rejects(saveSermonReply(draft,data,async()=>({sermonReply:reply})),/confirm the save/);
  }
});

test("view-only, invalid, unavailable and stale drafts never submit",async()=>{
  let calls = 0;
  const request = async()=>{calls++;};
  for (const reply of [undefined,{}, {...sermonReply,message:""},{...sermonReply,revision:-1},
    {...sermonReply,revision:Number.MAX_SAFE_INTEGER}]) {
    assert.equal(hasSermonReply(reply),false);
    await assert.rejects(saveSermonReply(draft,{...data,sermonReply:reply},request),/Refresh/);
  }
  await assert.rejects(saveSermonReply(draft,{...data,canEdit:false},request),/View only/);
  await assert.rejects(saveSermonReply({...draft,revision:3},data,request),/Refresh/);
  await assert.rejects(saveSermonReply({...draft,message:"example.org"},data,request),/links/);
  assert.equal(calls,0);
});

// Render the editor and expanded keyword without connecting to Firebase.
function render(name,states,props=data) {
  const jsx = readFileSync(new URL("../src/sermon-links/"+name+".jsx",import.meta.url),"utf8");
  const {code} = transformSync(jsx,{loader:"jsx",format:"cjs"});
  const modules = {react:{...React,useState:value=>React.useState(states.length?states.shift():value)},
    "./workflows.mjs":workflows};
  const module = {exports:{}};
  new Function("module","require",code)(module,id=>modules[id]);
  return renderToStaticMarkup(React.createElement(module.exports[name],{data:props}));
}

test("the expanded row separates SERMON editing, Reel links and existing SMS",()=>{
  const row = props=>render("Library",["","","SERMON"],props);
  assert.match(row(data),/Edit SERMON reply.*Manage sermon links.*Managed in Clearstream/);
  assert.match(row({...data,canEdit:false}),/View SERMON reply/);
  const missing = row({...data,sermonReply:null});
  assert.match(missing,/Reply unavailable.*Manage sermon links/);
  assert.doesNotMatch(missing,/Edit SERMON reply/);
});

test("the preview keeps the dynamic destination and automatic footer outside the editable message",()=>{
  const html = render("Keywords",[start,draft]);
  assert.match(html,/Restore default/);
  assert.match(html,/Thanks for joining us!<br\/>.*Full sermon on YouTube.*automated reply.*central@crosspointe.tv/);
  assert.match(html,/through Central to count clicks/);
  assert.match(html,/<button class="primary">Save SERMON reply/);
  assert.doesNotMatch(html,/Enable social replies|SMS via Clearstream|type="url"/);
  const invalid = render("Keywords",[start,{...draft,message:"https://example.org"}]);
  assert.match(invalid,/aria-invalid="true"/);
  assert.match(invalid,/disabled="">Save SERMON reply/);
  const viewer = render("Keywords",[start,start],{...data,canEdit:false});
  assert.match(viewer,/readOnly=""/i);
  assert.doesNotMatch(viewer,/Restore default|Save SERMON reply/);
});
