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
import * as scheduled from "../src/sermon-links/scheduled.mjs";
import * as editor from "../src/sermon-links/devotionals.mjs";
import * as prose from "../src/devotional-text.mjs";
import * as paste from "../src/sermon-links/devotional-paste.mjs";
import * as bulk from "../src/sermon-links/devotional-import.mjs";

const {newPlan,editablePlan,planSubmission,saveDevotional,postRows} = editor;
const facebook = {platform:"facebook",mediaId:"1_2",caption:"Facebook post",publishedAt:"",url:"https://facebook.com/1"};
const instagram = {platform:"instagram",mediaId:"3",caption:"Instagram Reel",publishedAt:"",url:"https://instagram.com/p/3"};
const current = {...seedPlan,posts:[facebook],publishedPosts:[facebook]};
const next = {...editablePlan(seedPlan),id:"new-plan",title:"New Plan",revision:0,publishedAt:"",
  reply:"A thought for today.\n\nRead along with us.",posts:[instagram]};
const form = {plan:next,plans:[current],currentId:current.id,mode:"live",operation:"publish",canEdit:true};
const queued = {...next,revision:1,scheduledAt:"2099-06-07T14:00:00.000Z",scheduledPosts:[instagram]};
const unexpected = ()=>assert.fail("Unexpected confirmation or network request");

// Match the existing keyword tests and render the client without a Firebase session.
function component(name,react=React,imports={}) {
  const jsx = readFileSync(new URL("../src/sermon-links/"+name+".jsx",import.meta.url),"utf8");
  const {code} = transformSync(jsx,{loader:"jsx",format:"cjs"});
  const modules = {react,"./scheduled.mjs":scheduled,"./workflows.mjs":workflows,"./devotionals.mjs":editor,"./domain.mjs":domain,
    "../devotional-text.mjs":prose,"./devotional-paste.mjs":paste,"./devotional-import.mjs":bulk,
    "../../functions/scripture.js":scripture,"../../functions/conversations/social-link.js":socialLink,...imports};
  const module = {exports:{}};
  new Function("module","require",code)(module,id=>modules[id]);
  return module.exports;
}
const writing = component("DevotionalWriting");
const importing = component("DevotionalImport");
const fields = component("DevotionalFields",React,{"./DevotionalArtwork.jsx":component("DevotionalArtwork"),"./DevotionalWriting.jsx":writing});
const preview = component("DevotionalPreview");
const publishing = component("DevotionalPublishing");
const {PlanEditor} = component("Devotionals",React,{"./DevotionalFields.jsx":fields,"./DevotionalPreview.jsx":preview,
  "./DevotionalPublishing.jsx":publishing,"./PlanStats.jsx":component("PlanStats"),"./DevotionalImport.jsx":importing});
const render = (Component,props)=>renderToStaticMarkup(React.createElement(Component,props));

test("READ links to Central Admin and cannot be created as a normal keyword or SMS action",async()=>{
  const states = ["","","READ"];
  const {Library} = component("Library",{...React,useState:value=>React.useState(states.length?states.shift():value)});
  const data = {workflows:[],canEdit:true,sms:{rows:[],canCreateSms:true}};
  const row = render(Library,{data});
  assert.match(row,/READ.*href="\/admin\/devotionals".*Open in Central Admin/);
  assert.match(row,/href="\/admin\/devotionals\?section=reply"/);
  assert.match(row,/href="\/admin\/devotionals\?section=posts"/);
  assert.doesNotMatch(row,/Create SMS reply|Set up social reply/);
  assert.match(workflows.keywordError("READ",[]),/Central Admin/);
  const read = {...workflows.newWorkflow("READ"),message:"Hello"};
  assert.match(workflows.smsBlock(read,data),/Facebook and Instagram/);
  for (const revision of [0,1]) {
    await assert.rejects(workflows.saveChannels({...read,revision},data,unexpected,unexpected),/Central Admin/);
  }
});

test("staff can browse plans and copy links, and viewers have no save or publish controls",()=>{
  const catalog = {plans:[current,{...next,revision:1,hasDraft:true}],currentId:current.id,canEdit:true};
  const html = render(PlanEditor,{catalog});
  assert.match(html,/← Central Admin.*All plans \(2\).*Duplicate.*New devotional/);
  assert.match(html,/Live · Current for READ/);
  assert.match(html,/Reader participation.*Loading participation/);
  const browser = render(publishing.PlanBrowser,catalog);
  assert.match(browser,/Search devotionals/);
  assert.match(browser,/New Plan.*Draft.*Unashamed.*Live · Current for READ/);
  assert.match(html,/View published plan/);
  assert.match(html,/href="\/bible\?devotional=unashamed"/);
  assert.match(html,/Copy link to Acts 21:27–22:22/);
  assert.match(html,/href="\/bible\?passage=ACT.21.27-22.22"/);
  assert.match(html,/READ reply.*Linked posts.*Devotional title.*Plan URL slug/s);
  const day = render(fields.DayFields,{plan:next,index:0});
  assert.match(day,/Devotional thought \(optional\).*Reflect.*Respond.*Additional links/s);
  assert.match(html,/Publish now.*Schedule….*Save draft/);
  const blank = render(PlanEditor,{catalog:{...catalog,plans:[]}});
  assert.doesNotMatch(blank,/Reader participation|Duplicate|View published plan/);
  const viewer = render(PlanEditor,{catalog:{...catalog,canEdit:false}});
  assert.match(viewer,/<fieldset disabled=""/);
  assert.doesNotMatch(viewer,/Save draft|Publish now|Schedule…|Duplicate|New devotional|Add day/);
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
  const draft = await saveDevotional({...form,plan,operation:undefined},async body=>{
    assert.equal(body.action,"saveDevotional");
    assert.equal(body.operation,"draft");
    assert.equal("publish" in body,false);
    assert.equal(body.plan.revision,0);
    assert.deepEqual(body.plan.days[0].refs,[]);
    return {plan:{...body.plan,revision:1,hasDraft:true,publishedAt:""},currentId:current.id};
  },unexpected);
  assert.equal(draft.currentId,current.id);
  for (const field of ["title","refs","reflect","respond"]) {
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

test("a day can go straight from Read to Reflect when scheduling or publishing",async()=>{
  const plan = {...next,days:next.days.map(day=>({...day,body:""}))};
  for (const operation of ["schedule","publish"]) {
    let confirmed = false;
    await saveDevotional({...form,plan,operation,localTime:"2099-06-07T09:00"},unexpected,()=>{
      confirmed = true;
      return false;
    });
    assert.ok(confirmed);
  }
  const html = render(preview.DevotionalPreview,{plan,index:0,preview:"Central"});
  assert.match(html,/>Read<.*class="read-ref".*<\/div><h4>Reflect<\/h4>.*>Respond</s);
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
  assert.equal(body.operation,"publish");
  assert.equal("publish" in body,false);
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

test("the READ and post deep links open the branded DM preview",()=>{
  const catalog = {plans:[current],currentId:current.id,canEdit:true};
  for (const initialSection of ["reply","posts"]) {
    const html = render(PlanEditor,{catalog,initialSection});
    assert.match(html,/CrossPointe Church.*Instagram/s);
    assert.match(html,initialSection==="reply" ? /Messenger button label/ : /Search posts/);
  }
});

test("plan browser filters overlapping states and shows future releases in date order",()=>{
  const later = {...queued,id:"later",scheduledAt:"2099-06-21T14:00:00.000Z"};
  const earlier = {...queued,id:"earlier",title:"Edited",hasDraft:true,scheduledTitle:"First week",
    updatedAt:"2099-01-06T14:00:00.000Z",publishedAt:"2099-01-01T14:00:00.000Z",publishedTitle:"Previously live"};
  const draft = {...next,id:"draft",hasDraft:true,updatedAt:"2099-01-07T14:00:00.000Z"};
  const plans = [current,later,earlier,draft];
  const ids = (filter,query)=>editor.browsePlans(plans,filter,query).map(item=>item.id);
  assert.deepEqual(ids("Scheduled"),["earlier","later"]);
  assert.deepEqual(ids("Live"),["earlier",current.id]);
  assert.deepEqual(ids("Draft"),["draft","earlier"]);
  assert.deepEqual(ids("All","  week"),["earlier"]);
  assert.deepEqual(ids("All","PREVIOUS"),["earlier"]);
  assert.deepEqual(ids("All"),["earlier","later","draft",current.id]);
  const html = render(publishing.PlanBrowser,{plans,currentId:earlier.id});
  assert.match(html,/Scheduled as “First week”.*Live as “Previously live”/);
  assert.match(html,/Scheduled · .*9:00 AM CDT.*Live · Current for READ.*8:00 AM CST.*Draft changes/);
});

test("publishing controls show both the live and scheduled versions and prefill Chicago time",()=>{
  const plan = {...current,scheduledAt:queued.scheduledAt,hasDraft:true,title:"Draft week",
    publishedTitle:"Live week",scheduledTitle:"Next week"};
  const catalog = {plans:[plan],canEdit:true,currentId:plan.id};
  const html = render(PlanEditor,{catalog,initialSection:"publishing"});
  assert.match(html,/Current for READ · .*Live week.*Next · .*Next week/);
  assert.match(html,/Cancel schedule.*datetime-local.*2099-06-07T09:00.*Reschedule.*Unpublish.*Publish now/s);
  const viewer = render(PlanEditor,{catalog:{...catalog,canEdit:false},initialSection:"publishing"});
  assert.doesNotMatch(viewer,/Cancel schedule|datetime-local|>Reschedule<|>Unpublish<|Publish now/);
});

test("duplicate copies content with fresh IDs, an available slug and no existing social or release metadata",()=>{
  const source = {...current,scheduledAt:queued.scheduledAt,scheduledPosts:[instagram]};
  const copy = editor.duplicatePlan(source,[source,{id:"copy-of-unashamed"}]);
  assert.equal(copy.id,"copy-of-unashamed-2");
  assert.equal(copy.title,"Copy of Unashamed");
  assert.equal(copy.revision,0);
  assert.equal(copy.reply,source.reply);
  assert.deepEqual(copy.posts,[]);
  assert.equal(copy.scheduledAt,"");
  assert.equal(copy.publishedAt,"");
  assert.equal("scheduledPosts" in copy,false);
  assert.equal("publishedPosts" in copy,false);
  for (const [index,day] of copy.days.entries()) {
    assert.notEqual(day.id,source.days[index].id);
    assert.deepEqual({...day,id:source.days[index].id},source.days[index]);
  }
  const long = editor.duplicatePlan({...source,title:"a".repeat(160)},[]);
  const second = editor.duplicatePlan({...source,title:"a".repeat(160)},[long]);
  assert.ok(second.id.length<=80 && second.id!==long.id && second.title.length<=160);
  assert.doesNotThrow(()=>planSubmission(second,[long],true));
});

test("schedule conversion respects CST and CDT and rejects past, missing and repeated wall-clock times",()=>{
  const cutoff = Date.parse("2027-01-01T12:00:00.000Z");
  for (const [local,iso] of [["2027-01-03T09:30","2027-01-03T15:30:00.000Z"],["2027-06-06T09:30","2027-06-06T14:30:00.000Z"]]) {
    assert.equal(editor.scheduleInstant(local,cutoff),iso);
    assert.equal(editor.scheduleInput(iso),local);
  }
  for (const local of ["","2027-03-14T02:15","2027-11-07T01:30","2027-02-31T08:00","2027-01-01T06:00"]) {
    assert.throws(()=>editor.scheduleInstant(local,cutoff),error=>error.section==="publishing");
  }
});

test("scheduling needs publishable content, specific confirmation and a matching server release time",async()=>{
  const options = {...form,operation:"schedule",localTime:"2099-06-07T09:00"};
  await assert.rejects(saveDevotional({...options,plan:{...next,reply:""}},unexpected,unexpected),/READ reply/);
  await assert.rejects(saveDevotional({...options,localTime:""},unexpected,unexpected),/date and time/);
  assert.equal(await saveDevotional(options,unexpected,prompt=>{
    assert.match(prompt,/Schedule “New Plan” for Jun 7, 2099, 9:00 AM CDT/);
    return false;
  }),null);
  await assert.rejects(saveDevotional(options,async()=>({plan:{...queued,scheduledAt:""},currentId:current.id}),()=>true),/confirm/);
  const result = await saveDevotional(options,async body=>{
    assert.equal(body.operation,"schedule");
    assert.equal(body.scheduledAt,queued.scheduledAt);
    assert.equal("scheduledAt" in body.plan,false);
    assert.equal("publish" in body,false);
    return {plan:queued,currentId:current.id};
  },()=>true);
  assert.equal(result.currentId,current.id);
  const revised = {...options,plan:queued,plans:[current,queued],localTime:"2099-06-14T09:00"};
  await saveDevotional(revised,async body=>{
    assert.equal(body.expectedSchedule,queued.scheduledAt);
    assert.equal(body.scheduledAt,"2099-06-14T14:00:00.000Z");
    return {plan:{...queued,revision:2,scheduledAt:body.scheduledAt},currentId:current.id};
  },prompt=>{
    assert.match(prompt,/replaces the scheduled version/);
    return true;
  });
});

test("draft saves respect both scheduled and live versions, including scheduled post reservations",async()=>{
  const plan = {...current,scheduledAt:queued.scheduledAt,scheduledPosts:[instagram],hasDraft:true,posts:[]};
  assert.throws(()=>planSubmission(next,[plan],true),/another plan/);
  const rows = postRows([plan],plan,[]);
  assert.equal(rows.length,2);
  assert.equal(rows.find(row=>row.post===instagram).scheduled,true);
  const options = {...form,operation:"draft",plan,plans:[plan],localTime:"2099-06-14T09:00"};
  const response = {plan:{...plan,revision:2},currentId:plan.id};
  await saveDevotional(options,async body=>{
    assert.equal("scheduledAt" in body,false);
    assert.equal("scheduledPosts" in body.plan,false);
    return response;
  },unexpected);
  for (const change of [{scheduledAt:""},{publishedAt:""},{hasDraft:false}]) {
    await assert.rejects(saveDevotional(options,async()=>({...response,plan:{...response.plan,...change}}),unexpected),/confirm/);
  }
});

test("cancel and unpublish require confirmation and retain the supplied draft, including partial edits",async()=>{
  const plan = {...current,scheduledAt:queued.scheduledAt,hasDraft:true,title:""};
  for (const operation of ["cancel","unpublish"]) {
    const options = {...form,plan,plans:[plan],operation};
    assert.equal(await saveDevotional(options,unexpected,prompt=>{
      assert.match(prompt,/saved as a draft/);
      assert.match(prompt,operation==="cancel" ? /live version.*unchanged/ : /cancels the scheduled publication.*READ direct messages/s);
      return false;
    }),null);
    const publishedAt = operation==="cancel" ? current.publishedAt : "";
    const response = {plan:{...plan,revision:2,scheduledAt:"",publishedAt},currentId:publishedAt ? current.id : ""};
    await saveDevotional(options,async body=>{
      assert.equal(body.operation,operation);
      assert.equal(body.plan.title,"");
      assert.equal("scheduledAt" in body,false);
      return response;
    },()=>true);
    await assert.rejects(saveDevotional(options,async()=>({...response,plan:{...plan,revision:2}}),()=>true),/confirm/);
    await assert.rejects(saveDevotional({...form,operation},unexpected,unexpected),/publishing status/);
  }
});

test("weekly shortcuts keep the local hour across DST and never pick a release automatically",()=>{
  assert.equal(editor.followingWeek("2027-03-07T15:30:00.000Z"),"2027-03-14T09:30");
  assert.equal(editor.followingWeek("2027-10-31T14:30:00.000Z"),"2027-11-07T09:30");
  const html = render(publishing.Publishing,{plan:next,lastRelease:queued.scheduledAt,canEdit:true,localTime:""});
  assert.match(html,/datetime-local" value="".*Use one week after/);
});

test("draft save can cross a release boundary without undoing the just-published edition",async()=>{
  const plan = {...queued,scheduledAt:"2026-06-07T14:00:00.000Z"};
  const options = {...form,operation:"draft",plan,plans:[plan]};
  const result = await saveDevotional(options,async()=>({
    plan:{...plan,revision:2,hasDraft:true,scheduledAt:"",publishedAt:plan.scheduledAt},currentId:plan.id,
  }),unexpected);
  assert.equal(result.plan.publishedAt,plan.scheduledAt);
});

test("participation uses all starts as denominator and distinguishes zero from no data",()=>{
  const {CompletionSummary} = component("PlanStats");
  const stats = {started:10, participating:8, completed:5,
    days:[{id:"one", title:"A first step", completed:7},{id:"two", title:"Next step", completed:6}]};
  const html = render(CompletionSummary,{stats});
  assert.match(html,/50%/);
  assert.match(html,/Day 1 · A first step.*value="7" max="10"/);
  const empty = render(CompletionSummary,{stats:{started:0,participating:0,completed:0,days:[]}});
  assert.match(empty,/No starts/);
  assert.doesNotMatch(empty,/NaN|Infinity|%/);
});

test("series ordering separates a repeated title from the theme, day count and reading order",()=>{
  const plan = {...current,week:1,part:1,subtitle:"A costly choice"};
  const second = {...plan,part:2,id:"unashamed-week-1-part-2"};
  const later = {...plan,week:12,id:"unashamed-week-12-part-1"};
  const week2 = {...plan,week:2,id:"unashamed-week-2-part-1"};
  const plans = [later,second,week2,plan];
  assert.deepEqual(editor.browsePlans(plans,"All","",true).map(p=>p.id),
    [plan.id,second.id,week2.id,later.id]);
  assert.equal(editor.browsePlans(plans,"All","WEEK 1 · PART 2").length,1);
  assert.equal(editor.browsePlans(plans,"All","COSTLY").length,4);
  const html = render(PlanEditor,{catalog:{plans,currentId:plan.id,canEdit:true}});
  assert.match(html,/Week 1 · Part 1 · A costly choice/);
  assert.match(html,/Subtitle.*Week.*Part.*Plan URL slug/s);
  assert.match(html,/Start Week 2 · Part 2 with blank days/);
  assert.match(html,/Replace image/);
  assert.match(html,/2056 × 765 px/);
  assert.doesNotMatch(html,/Cover image URL/);
  assert.match(html,/Week 1 · Part 1 · 3-day devotional.*Unashamed.*A costly choice/s);
  const draft = {...plan,subtitle:"Revised",publishedTitle:"Unashamed",publishedSeries:{week:1,part:2,subtitle:"Original"}};
  assert.equal(editor.liveTitle(draft),"Unashamed · Week 1 · Part 2 · Original");
  assert.equal(editor.planTitle(draft),"Unashamed · Week 1 · Part 1 · Revised");
});

test("next reading alternates 3 and 4 blank days with separate progress and post links",()=>{
  const plan = {...current, week:1,part:1,subtitle:"A costly choice"};
  const next = editor.nextReading(plan,[plan],editor.nextPosition(plan,[plan]));
  assert.equal(next.title,"Unashamed");
  assert.equal(next.artwork,current.artwork);
  assert.equal(next.subtitle,plan.subtitle);
  assert.equal(next.id,"unashamed-week-1-part-2");
  assert.equal(next.days.length,4);
  assert.ok(next.days.every(day=>!day.title && !day.refs.length && !plan.days.some(d=>d.id===day.id)));
  assert.equal(new Set(next.days.map(day=>day.id)).size,4);
  assert.deepEqual(next.posts,[]);
  assert.equal(next.revision,0);
  assert.equal(next.publishedAt,"");
  assert.equal(next.scheduledAt,"");
  const week = editor.nextReading(next,[plan,next],editor.nextPosition(next,[plan,next]));
  assert.equal(week.days.length,3);
  assert.equal(week.subtitle,"");
  assert.equal(week.id,"unashamed-week-2-part-1");
  assert.equal(editor.duplicatePlan(plan,[plan,next]).id,week.id);
  assert.equal(editor.suggestedId({...week,title:"L".repeat(160)},[]).length,80);
  assert.equal(editor.suggestedId(next,[next]),"unashamed-week-1-part-2-2");
  assert.ok(editor.positionTaken([plan],{...plan,title:" UNASHAMED ",id:"another"}));
  assert.ok(!editor.positionTaken([plan],plan));
});

test("continuous parts, simple subtitles and standalone titles do not require week numbers",()=>{
  const plan = {...next,title:"Unashamed",part:9,subtitle:"Courage"};
  assert.equal(editor.seriesPosition(editor.nextPosition(plan,[])),"Part 10");
  assert.equal(editor.suggestedId(plan,[]),"unashamed-part-9");
  assert.equal(editor.suggestedId({...plan,part:null},[]),"unashamed-courage");
  const payload = planSubmission(plan,[current],true);
  assert.equal(payload.week,null);
  assert.equal(payload.part,9);
  assert.equal(payload.subtitle,"Courage");
  assert.equal(payload.id,plan.id);
  for (const bad of [{week:0},{part:-2},{part:1.2},{week:1000},{subtitle:"x".repeat(101)}]) {
    assert.throws(()=>planSubmission({...plan,...bad},[current],false),error=>error.section==="overview");
  }
  assert.equal(editor.nextPosition({...plan,part:999},[]),null);
});

test("suggested order accounts for queued editions and skips a filled slot without reversing the cadence",()=>{
  const plan = {...current,part:1,week:1,scheduledTitle:current.title,scheduledSeries:{week:1,part:2}};
  assert.deepEqual(editor.nextPosition(plan,[plan]),{week:2,part:1});
  assert.ok(!editor.positionTaken([plan],plan));
  assert.ok(editor.positionTaken([{...plan,part:null}],{...plan,id:"other",part:null}));
  const numbered = {...current,part:1,week:null};
  const later = {...numbered,id:"two",part:2};
  const position = editor.nextPosition(numbered,[numbered,later]);
  assert.equal(position.part,3);
  assert.equal(editor.nextReading(numbered,[numbered,later],position).days.length,3);
  const long = {...plan,title:"a".repeat(100)};
  const firstId = editor.suggestedId(long,[]);
  const copyId = editor.suggestedId(long,[{id:firstId}]);
  assert.equal(copyId.length,80);
  assert.match(copyId,/-week-1-part-1-2$/);
  assert.notEqual(copyId,editor.suggestedId({...long,part:2},[]));
});

test("formatting controls toggle words and whole lines, leaving blank lines intact",()=>{
  const {formatSelection:format} = writing;
  const apply = (value,mark,start=0,end=value.length)=>{
    const edit = format(value,start,end,mark);
    return value.slice(0,edit.start)+edit.text+value.slice(edit.end);
  };
  const content = "Stay  here\n\n  Even now";
  for (const marker of ["**","_","++","~~","• "]) {
    assert.equal(apply(apply(content,marker),marker),content);
  }
  assert.equal(apply("Hear this","**",5,9),"Hear **this**");
  assert.equal(apply("Hear **this**","**",7,11),"Hear this");
  assert.equal(apply("First\nSecond","• ",0,6),"• First\nSecond");
  assert.equal(format("",0,0,"++").left,2);
  const html = render(fields.DayFields,{plan:next,index:0});
  for (const name of ["Bold","Italic","Underline","Bulleted list","Strikethrough"]) {
    assert.ok(html.includes('aria-label="'+name+'"'));
  }
  const previewHtml = render(preview.DevotionalPreview,{index:0,preview:"Central",plan:{...next,
    days:[{...next.days[0],reflect:"**Be**  _still_\n\n\n++today++\n<script>bad()</script>",respond:"~~before~~"}]}});
  assert.match(previewHtml,/<strong>Be<\/strong>  <em>still<\/em>\n\n\n<u>today<\/u>/);
  assert.match(previewHtml,/<s>before<\/s>/);
  assert.doesNotMatch(previewHtml,/<script>/);
});

test("Google Docs formatting, manual breaks, empty paragraphs and styled labels survive conversion",()=>{
  const el = (localName,childNodes,style={})=>({nodeType:1,localName,style,
    childNodes:childNodes.map(node=>typeof node==="string"?{nodeValue:node,nodeType:3}:node)});
  const p = (...children)=>el("p",children);
  const root = el("div",[
    el("h1",["Test | Title"]),el("h2",["Day 1: First"]),
    p(el("span",["Read:"],{fontWeight:"700"})," Romans 1:16"),
    p(el("strong",["Reflect: "]),"One  two",el("br",[]),el("em",["Three"])),
    p(el("br",[])),p(el("span",["Four"],{textDecorationLine:"underline"})),
    p(el("b",["Respond:"])," ",el("span",["Now"],{fontWeight:"700",fontStyle:"italic"})),
    el("script",["ignore this"]),el("img",[]),
  ]);
  const text = paste.clipboardBlocks(root,true);
  const [row] = bulk.parseDocument(text);
  assert.deepEqual(row.errors,[]);
  assert.equal(row.plan.days[0].reflect,"One  two\n_Three_\n\n++Four++");
  assert.equal(row.plan.days[0].respond,"**_Now_**");
  assert.equal(paste.normalizeBreaks("a\r\nb\vc\u00a0\u00a0d\u2029e"),"a\nb\nc  d\n\ne");
});

test("bulk import honors dated headings and additional readings without rewriting the first plan",()=>{
  const day = (title,ref="John 1:1")=>[
    title,"**Read:** "+ref,"**Reflect:** First  thought.","","Second thought.",
    "•  One","•  Two","**Respond:** Go.","CrossPointe Church | Sundays at 9:00 & 10:30 AM",
  ].join("\n");
  const source = [
    "Grace | The beginning","MARCH 1, 2027 • 1-DAY DEVOTIONAL","Introduction",day("Monday, March 1  •  The Word"),
    "Grace | The next step","MARCH 2–3, 2027 • 2-DAY DEVOTIONAL","Next introduction.",
    day("Tuesday, March 2 • Witness","Acts 21:27–22:22\nAdditional Reading: Romans 1:16 and Psalm 23"),
    day("Wednesday, March 3 • Listen","Revelation 2:8–11\nAdditional Reading: An early Christian letter, Chapter 9"),
  ].join("\r\n\r\n");
  const existing = [{...current,title:"Grace",week:1,part:1,subtitle:"The Beginning"}];
  const rows = bulk.prepareImport(source,existing);
  const [first,second] = bulk.reviewImport(rows,existing);
  assert.equal(first.eligible,false);
  assert.equal(second.selected,true);
  assert.equal(second.dates,"MARCH 2–3, 2027");
  assert.equal(second.plan.id,"grace-week-1-part-2");
  assert.equal(second.plan.days.length,2);
  const [one,two] = second.plan.days;
  assert.deepEqual(one.refs,["Acts 21:27–22:22","Romans 1:16","Psalms 23"]);
  assert.equal(one.body,"");
  assert.match(one.reflect,/First  thought\.\n\nSecond thought\.\n•  One\n•  Two/);
  assert.match(one.respond,/Sundays at 9:00/);
  assert.match(two.body,/Christian letter, Chapter 9/);
  assert.match(second.notes[0],/Kept/);
  assert.deepEqual(second.plan.posts,[]);
  assert.equal(second.plan.scheduledAt,"");
  assert.equal(second.plan.publishedAt,"");
  const screen = render(importing.ImportReview,{review:[first,second]});
  assert.match(screen,/Skipped.*The next step.*Review readings/s);
  assert.match(render(PlanEditor,{catalog:{plans:[],currentId:"",canEdit:true}}),/Import plans/);
  assert.doesNotMatch(render(PlanEditor,{catalog:{plans:[current],currentId:current.id,canEdit:false}}),/Import plans/);
});

test("invalid references, incomplete days, conflicting positions and duplicate batches are blocked",()=>{
  assert.throws(()=>bulk.parseDocument("Some loose text"),/Line 1/);
  assert.throws(()=>bulk.parseDocument("Plan: Grace\nWeek: zero"),/Line 2/);
  const bad = bulk.example.replace("Acts 21:27–40","Psalms 999").replace("Respond:","Reply:");
  const review = bulk.reviewImport(bulk.prepareImport([bad,bulk.example,bulk.example].join("\n"),[]),[]);
  assert.equal(review[0].eligible,false);
  assert.match(review[0].errors.join(" "),/passage.*Respond/);
  assert.equal(review[1].selected,true);
  assert.equal(review[2].eligible,false);
  const other = bulk.example.replace("Courage to Speak","Other");
  const pair = bulk.prepareImport(bulk.example+"\n"+other,[]);
  assert.match(bulk.reviewImport(pair,[])[1].errors.join(" "),/uses Week 1/);
  const twoParts = bulk.prepareImport(bulk.example+"\n"+bulk.example.replace("Part: 1","Part: 2"),[]);
  assert.ok(bulk.reviewImport(twoParts,[]).every(item=>item.selected));
  assert.equal(bulk.reviewImport(pair,[])[0].plan.days[0].reflect,"What stands out about Paul’s response?\n\nWhat would you have asked for?");
});

test("a month imports as new drafts only, with skips and safe retry after a partial failure",async()=>{
  const source = Array.from({length:8},(_,i)=>"# Grace | Plan "+(i+1)+"\n"+
    Array.from({length:i%2?4:3},(_,j)=>"## Day "+(j+1)+": Reading\nRead: John 1:1\nReflect: Why?\nRespond: Pray.").join("\n")).join("\n");
  const rows = bulk.prepareImport(source,[]);
  const saved = [],save = async body=>{
    assert.equal(body.operation,"draft");
    assert.equal(body.plan.revision,0);
    assert.equal(body.scheduledAt,undefined);
    assert.deepEqual(body.plan.posts,[]);
    return {plan:{...body.plan,revision:1,hasDraft:true},currentId:""};
  };
  rows[1].selected = false;
  const record = result=>saved.push(result.plan);
  await assert.rejects(bulk.createDrafts(bulk.reviewImport(rows,[]),[],body=>{
    if (saved.length===2) throw Error("Network interrupted");
    return save(body);
  },record),/Network interrupted/);
  assert.equal(saved.length,2);
  const retry = bulk.reviewImport(rows,saved);
  assert.equal(retry.filter(item=>item.selected).length,5);
  await bulk.createDrafts(retry,saved,save,record);
  assert.equal(new Set(saved.map(p=>p.id)).size,7);
  assert.equal(new Set(saved.flatMap(p=>p.days.map(day=>day.id))).size,24);
  assert.equal(saved.at(-1).id,"grace-week-4-part-2");
  assert.equal(bulk.reviewImport(rows,saved).some(item=>item.selected),false);
});

test("Word headings and inline styles become the same reviewable source as a paste",async()=>{
  const word = (localName,children=[],textContent="")=>({localName,children,textContent,
    getAttribute:key=>key==="w:val"?textContent:"",
    getElementsByTagNameNS:(_,name)=>children.flatMap(node=>[
      ...(node.localName===name?[node]:[]),...node.getElementsByTagNameNS(_,name),
    ])});
  const run = (text,mark)=>word("r",[word("rPr",mark?[word(mark)]:[]),word("t",[],text)]);
  const h = (number,text)=>word("p",[word("pPr",[word("pStyle",[],"Heading"+number)]),run(text,"b")]);
  const doc = word("document",[h(1,"Grace | First steps"),h(2,"A new day"),
    word("p",[run("Read: ","b"),run("Romans 1:16")]),
    word("p",[run("Reflect: ","b"),run("Fill in __________.","i")]),
    word("p",[run("Respond: ","b"),run("Pray","u")])]);
  const [row] = bulk.parseDocument(paste.wordBlocks(doc));
  assert.deepEqual(row.errors,[]);
  assert.equal(row.plan.days[0].respond,"++Pray++");
  assert.match(render(prose.DevotionalText,{value:row.plan.days[0].reflect}),/<em>Fill in __________\.<\/em>/);
  assert.equal(await paste.documentText(new File(["Hello\r\nworld"],"test.md")),"Hello\nworld");
  await assert.rejects(paste.documentText(new File([],"unsafe.pdf")),/Choose a Word/);
  const {zipSync,strToU8} = await import("fflate");
  const bad = zipSync({"word/document.xml":strToU8("<!DOCTYPE x><x/>")});
  await assert.rejects(paste.documentText(new File([bad],"bad.docx")),/Unsupported/);
});
