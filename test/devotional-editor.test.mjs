import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {transformSync} from "esbuild";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {seedPlan} from "../functions/devotional-seed.js";
import * as scripture from "../functions/scripture.js";
import * as socialLink from "../functions/conversations/social-link.js";
import * as workflows from "../src/sermon-links/workflows.mjs";
import * as domain from "../src/sermon-links/domain.mjs";
import * as editor from "../src/sermon-links/devotionals.mjs";

const {newPlan,editablePlan,planSubmission,saveDevotional,postRows} = editor;
const facebook = {platform:"facebook",mediaId:"1_2",caption:"Facebook post",publishedAt:"",url:"https://facebook.com/1"};
const instagram = {platform:"instagram",mediaId:"3",caption:"Instagram Reel",publishedAt:"",url:"https://instagram.com/p/3"};
const current = {...seedPlan,posts:[facebook],publishedPosts:[facebook]};
const next = {...editablePlan(seedPlan),id:"new-plan",title:"New Plan",revision:0,publishedAt:"",
  reply:"A thought for today.\n\nRead along with us.",posts:[instagram]};
const form = {plan:next,plans:[current],currentId:current.id,mode:"live",publish:true,canEdit:true};
const unexpected = ()=>assert.fail("Unexpected confirmation or network request");

// Match the existing keyword tests and render the client without a Firebase session.
function component(name,react=React,imports={}) {
  const jsx = readFileSync(new URL("../src/sermon-links/"+name+".jsx",import.meta.url),"utf8");
  const {code} = transformSync(jsx,{loader:"jsx",format:"cjs"});
  const modules = {react,"./workflows.mjs":workflows,"./devotionals.mjs":editor,"./domain.mjs":domain,
    "../../functions/scripture.js":scripture,"../../functions/conversations/social-link.js":socialLink,...imports};
  const module = {exports:{}};
  new Function("module","require",code)(module,id=>modules[id]);
  return module.exports;
}
const fields = component("DevotionalFields");
const preview = component("DevotionalPreview");
const {PlanEditor} = component("Devotionals",React,{"./DevotionalFields.jsx":fields,"./DevotionalPreview.jsx":preview});
const render = (Component,props)=>renderToStaticMarkup(React.createElement(Component,props));

test("READ has a dedicated directory entry and cannot be created as a normal keyword or SMS action",async()=>{
  const states = ["","","READ"];
  const {Library} = component("Library",{...React,useState:value=>React.useState(states.length?states.shift():value)});
  const data = {workflows:[],canEdit:true,sms:{rows:[],canCreateSms:true}};
  const row = render(Library,{data});
  assert.match(row,/READ.*Devotional reading plans.*Manage devotionals/);
  assert.doesNotMatch(row,/Create SMS reply|Set up social reply/);
  assert.match(workflows.keywordError("READ",[]),/Open READ/);
  const read = {...workflows.newWorkflow("READ"),message:"Hello"};
  assert.match(workflows.smsBlock(read,data),/Facebook and Instagram/);
  for (const revision of [0,1]) {
    await assert.rejects(workflows.saveChannels({...read,revision},data,unexpected,unexpected),/Open READ/);
  }
});

test("staff can browse plans and copy links, and viewers have no save or publish controls",()=>{
  const catalog = {plans:[current,{...next,revision:1,hasDraft:true}],currentId:current.id,canEdit:true};
  const html = render(PlanEditor,{catalog});
  assert.match(html,/Unashamed · Current · Published/);
  assert.match(html,/New Plan · Draft/);
  assert.match(html,/View published plan/);
  assert.match(html,/href="\/bible\?devotional=unashamed"/);
  assert.match(html,/Copy link to Acts 21:27–22:22/);
  assert.match(html,/href="\/bible\?passage=ACT.21.27-22.22"/);
  assert.match(html,/READ reply.*Linked posts.*Devotional thought.*Reflect.*Respond.*Additional links/s);
  assert.match(html,/Save draft.*Publish changes/);
  const viewer = render(PlanEditor,{catalog:{...catalog,canEdit:false}});
  assert.match(viewer,/<fieldset disabled=""/);
  assert.doesNotMatch(viewer,/Save draft|Publish changes|New devotional|Add day/);
});

test("live preview shows the appropriate DM destination and never renders unsafe media or links",()=>{
  const props = {plan:next,index:0,preview:"DM"};
  const messenger = render(preview.DevotionalPreview,{...props,channel:"facebook"});
  assert.ok(messenger.includes(next.reply));
  assert.match(messenger,/Start devotional/);
  assert.ok(messenger.includes(editor.planUrl(next.id)));
  const instagramPreview = render(preview.DevotionalPreview,{...props,channel:"instagram"});
  assert.ok(instagramPreview.includes(socialLink.socialExample));
  assert.doesNotMatch(instagramPreview,/Start devotional/);
  const day = {...next.days[0],links:[{label:"Unsafe",url:"javascript:alert(1)"},{label:"Find a group",url:"https://crosspointe.tv/groups"}]};
  const central = render(preview.DevotionalPreview,{...props,preview:"Central",plan:{...next,artwork:"//example.org/unsafe.png",days:[day]}});
  assert.match(central,/Find a group/);
  assert.doesNotMatch(central,/javascript:|unsafe.png|Unsafe/);
});

test("multiple passages, cross-chapter ranges and reordered days keep stable IDs and canonical references",()=>{
  const draft = editablePlan(seedPlan);
  assert.equal(draft.days[0].refs[0],"Acts 21:27–22:22");
  assert.deepEqual(draft.days[1].refs,["Acts 9:10–19","1 Timothy 1:12–17"]);
  const reordered = editor.moveDay(draft.days,0,1);
  assert.deepEqual(reordered.map(day=>day.id),["grace","courage","conviction"]);
  assert.equal(draft.days[0].id,"courage");
  const result = planSubmission({...draft,days:reordered},[seedPlan],true);
  assert.deepEqual(result.days[0],seedPlan.days[1]);
  assert.deepEqual(result.days[1],seedPlan.days[0]);
  assert.notEqual(editor.newDay().id,editor.newDay().id);
  assert.equal(editor.slug("  Paul’s Story — Grace & Courage! "),"pauls-story-grace-courage");
});

test("unfinished days can be saved but publishing requires all three Rs",async()=>{
  const plan = {...newPlan(),id:"in-progress"};
  const draft = await saveDevotional({...form,plan,publish:false},async body=>{
    assert.equal(body.action,"saveDevotional");
    assert.equal(body.publish,false);
    assert.equal(body.plan.revision,0);
    assert.deepEqual(body.plan.days[0].refs,[]);
    return {plan:{...body.plan,revision:1,hasDraft:true,publishedAt:""},currentId:current.id};
  },unexpected);
  assert.equal(draft.currentId,current.id);
  for (const field of ["title","refs","body","reflect","respond"]) {
    const day = {...next.days[0],[field]:field==="refs"?[]:" "};
    assert.throws(()=>planSubmission({...next,days:[day]},[],true),error=>{
      assert.equal(error.section,"day-0");
      return true;
    });
  }
  for (const refs of [["Not a book"],["Acts 9:10–19","ACT.9.10-19"]]) {
    assert.throws(()=>planSubmission({...next,days:[{...next.days[0],refs}]},[],false),/Scripture/);
  }
  for (const url of ["http://example.org","javascript:alert(1)","https://u:p@example.org/","https://example.org/?access_token=x"]) {
    const links = [{label:"Link",url}];
    assert.throws(()=>planSubmission({...next,days:[{...next.days[0],links}]},[],false),/HTTPS/);
  }
});

test("post picker preserves missing historical posts and reserves both published and draft assignments",()=>{
  const priorDraft = {...current,posts:[],hasDraft:true};
  const rows = postRows([priorDraft],priorDraft,[]);
  assert.equal(rows.length,1);
  assert.equal(rows[0].live,true);
  assert.equal(rows[0].selected,false);
  const other = {...next,revision:1,hasDraft:true};
  const third = {...newPlan(),id:"third-plan"};
  const choices = postRows([priorDraft,other],third,[facebook,instagram]);
  assert.deepEqual(choices.map(item=>item.owner.id),[priorDraft.id,other.id]);
  assert.throws(()=>planSubmission({...next,posts:[facebook]},[priorDraft],true),/another plan/);
  assert.throws(()=>planSubmission({...third,posts:[instagram]},[other],false),/another plan/);
  assert.equal(postRows([current],current,[facebook,instagram]).length,2);
});

test("publishing requires explicit approval for a current change or removal, and sends only this plan",async()=>{
  let prompt;
  assert.equal(await saveDevotional(form,unexpected,text=>{prompt=text;return false;}),null);
  assert.match(prompt,/current devotional for READ direct messages.*Unashamed/);
  assert.match(prompt,/Other plans keep their linked posts/);
  const edited = {...current,posts:[]};
  assert.equal(await saveDevotional({...form,plan:edited},unexpected,text=>{
    assert.match(text,/removes the READ reply from 1 previously linked post/);
    return false;
  }),null);
  const calls = [];
  const result = await saveDevotional(form,async body=>{
    calls.push(body);
    return {plan:{...body.plan,revision:1,hasDraft:false,publishedAt:"2027-01-02T00:00:00Z"},currentId:body.plan.id};
  },()=>true);
  assert.equal(result.currentId,next.id);
  assert.equal(calls.length,1);
  const [body] = calls;
  assert.equal(body.publish,true);
  assert.equal(body.plan.reply,next.reply);
  assert.deepEqual(body.plan.posts,[instagram]);
  assert.equal("publishedPosts" in body.plan,false);
  assert.equal("publishedAt" in body.plan,false);
});

test("view-only, stale, duplicate, malformed and unconfirmed saves never report success",async()=>{
  await assert.rejects(saveDevotional({...form,canEdit:false},unexpected,unexpected),/View only/);
  for (const patch of [{revision:2},{id:current.id},{id:"bad-slug-"},{reply:"https://example.org"},{button:"a".repeat(21)}]) {
    await assert.rejects(saveDevotional({...form,plan:{...next,...patch}},unexpected,unexpected));
  }
  for (const response of [{},{plan:next},{plan:{...next,revision:1,publishedAt:"2027-01-01"},currentId:current.id}]) {
    await assert.rejects(saveDevotional(form,async()=>response,()=>true),/confirm the save/);
  }
});
