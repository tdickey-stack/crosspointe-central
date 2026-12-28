import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {transformSync} from "esbuild";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import * as workflows from "../src/sermon-links/workflows.mjs";

const {actions,destination,linkError,newWorkflow,channelSubmission,switchAction,workflowError} = workflows;
const sms = {rows:[],canCreateSms:true,automationError:false,
  automations:[{id:"31",name:"Guest welcome"}]};
const post = {platform:"facebook",mediaId:"42"};
const initial = {...newWorkflow("WELCOME"),active:true,channels:["facebook"]};
const draft = {...initial,...switchAction(initial,"workflow")};
const selected = {...draft,workflowId:"31",workflowChannel:"email"};
const saved = {...selected,revision:3,workflowName:"Guest welcome"};

test("enrollment starts paused and requires a current workflow and explicit channel", () => {
  assert.equal(actions.workflow.title,"Enroll in Clearstream Workflow");
  assert.equal(draft.active,false);
  assert.equal(draft.workflowChannel,"");
  assert.match(workflowError(draft,sms),/Choose an available/);
  for (const workflowChannel of ["",undefined,"text","both"]) {
    assert.match(workflowError({...selected,workflowChannel},sms),/SMS or email/);
  }
  for (const workflowChannel of ["sms","email"]) {
    assert.equal(workflowError({...selected,workflowChannel},sms),"");
  }
  for (const catalog of [null,{}, {...sms,automationError:true}, {...sms,automations:[]},
    {...sms,automations:[{id:"32",name:"Guest welcome"}]}]) {
    assert.ok(workflowError(selected,catalog));
  }
});

test("preview uses the next revision and submitted fields exclude display data and activation", () => {
  assert.equal(destination(selected),"https://central.crosspointe.tv/next-step?topic=workflow&source=WELCOME&revision=1");
  assert.equal(destination(saved),"https://central.crosspointe.tv/next-step?topic=workflow&source=WELCOME&revision=4");
  const body = channelSubmission({...saved,active:true,url:"https://invalid.example/",items:[{...post,caption:"Fixture"}]});
  assert.deepEqual(body,{keyword:"WELCOME",kind:"workflow",revision:3,active:false,
    workflowId:"31",workflowChannel:"email",message:actions.workflow.message,url:"",shortenSocial:true,channels:["facebook"],items:[]});
  assert.equal(linkError(body.url,body.kind),"");
  for (const kind of Object.keys(actions).filter(kind=>kind!=="workflow")) {
    const other = channelSubmission({...saved,...switchAction(saved,kind),active:true});
    assert.equal(other.active,true);
    assert.equal(workflowError(other,null),"");
    assert.ok(!Object.keys(other).some(key=>key.startsWith("workflow")));
  }
});

// Render fixtures in memory without mounting Firebase or starting the manager.
function render(name,states,data) {
  const jsx = readFileSync(new URL("../src/sermon-links/"+name+".jsx",import.meta.url),"utf8");
  const {code} = transformSync(jsx,{loader:"jsx",format:"cjs"});
  const modules = {react:{...React,useState:value=>React.useState(states.length?states.shift():value)},
    "./workflows.mjs":workflows};
  const module = {exports:{}};
  new Function("module","require",code)(module,id=>modules[id]);
  return renderToStaticMarkup(React.createElement(module.exports[name],{data}));
}
const data = {mode:"live",canEdit:true,sms,workflows:[saved],clips:[]};

test("the editor warns about pausing a live reply, keeps enabling locked and shows unavailable selections", () => {
  const html = render("Keywords",[initial,selected],data);
  assert.match(html,/pause the current social reply/);
  assert.match(html,/Save paused draft/);
  assert.match(html,/type="checkbox" disabled=""/);
  assert.doesNotMatch(html,/checked=""\/> Enable social replies/);
  assert.match(html,/Guest welcome/);
  assert.match(html,/topic=workflow&amp;source=WELCOME&amp;revision=1/);
  const unavailable = render("Keywords",[saved,saved],{...data,sms:null});
  assert.match(unavailable,/Guest welcome · unavailable/);
  assert.match(unavailable,/Clearstream workflows are unavailable/);
});

test("library retains the saved name and channel without offering SMS creation for enrollment", () => {
  const html = render("Library",["","","WELCOME"],data);
  assert.match(html,/Paused draft/);
  assert.match(html,/<h3>Facebook<\/h3>/);
  assert.match(html,/guests send WELCOME by itself in a direct message or as a top-level comment on any post or Reel/);
  assert.doesNotMatch(html,/selected posts?/);
  assert.match(html,/Guest welcome<\/strong> · Email · Enrollment is off/);
  assert.doesNotMatch(html,/Create SMS reply/);
  const guide = render("Library",["","","GUIDE"],{...data,workflows:[newWorkflow("GUIDE")]});
  assert.match(guide,/Create SMS reply/);
});

test("library filters by configured channel with no post data and templates describe full reach", () => {
  const facebook = render("Library",["","facebook","WELCOME"],data);
  assert.match(facebook,/WELCOME/);
  const instagram = render("Library",["","instagram","WELCOME"],data);
  assert.doesNotMatch(instagram,/WELCOME/);
  const template = render("Library",["","","GUIDE"],data);
  assert.match(template,/Customize this template and choose Facebook, Instagram or both/);
  assert.match(template,/guests send GUIDE by itself/);
  assert.doesNotMatch(template,/choose which posts|selected posts?/);
});

test("a preset can be saved paused without editing its message or choosing posts", () => {
  const preset = newWorkflow("GUIDE");
  const html = render("Keywords",[preset,preset],data);
  assert.match(html,/<button class="primary">Save keyword<\/button>/);
  assert.match(html,/Social replies are paused/);
  assert.doesNotMatch(html,/Search posts|Clear selection/);
});

test("only saved and authorized sides of a keyword offer their own delete action",()=>{
  const both={...data,sms:{...sms,rows:[{keyword:"WELCOME",steps:["wait"]}]}};
  const expanded=options=>render("Library",["","","WELCOME"],{...both,...options});
  assert.match(expanded({}),/Delete from Central/);
  assert.match(expanded({}),/Delete from Clearstream/);
  assert.doesNotMatch(expanded({canEdit:false}),/Delete from/);
  assert.doesNotMatch(expanded({sms:null}),/Delete from Clearstream/);
  assert.doesNotMatch(expanded({sms:{...both.sms,canCreateSms:false}}),/Delete from Clearstream/);
  assert.doesNotMatch(expanded({workflows:[]}),/Delete from Central/);
  assert.doesNotMatch(render("Library",["","","SERMON"],data),/Delete from Central/);
  assert.doesNotMatch(render("Library",["","","GUIDE"],data),/Delete from Central/);
});
