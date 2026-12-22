import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {guideUrl,actions,switchAction, destination, keywordError, linkError, newWorkflow, channelSubmission} from "../src/sermon-links/workflows.mjs";

test("templates start paused, use the approved guide URL, and use the correct guest page", () => {
  const guide = newWorkflow("GUIDE");
  assert.equal(guide.active,false);
  assert.equal(guide.url,guideUrl);
  const next = newWorkflow("NEXT");
  assert.equal(next.active,false);
  assert.equal(destination(next),"https://central.crosspointe.tv/next-step?source=NEXT");
  assert.equal(channelSubmission({...next,url:"https://wrong.test"}).url,"");
  assert.equal(destination({...next,keyword:"GROUPS"}),"https://central.crosspointe.tv/next-step?source=GROUPS");
});
test("reserved, repeated, invalid words and unsafe destinations are rejected", () => {
  for (const w of ["G","TWO WORDS","2NEXT","SERMON","NEXT","A".repeat(25)]) {
    assert.ok(keywordError(w,[{keyword:"NEXT"}]));
  }
  assert.equal(keywordError("PRAY_24",[]),"");
  for (const bad of ["javascript:alert(1)","https://crosspointe.tv.example.org","http://crosspointe.tv","https://user@crosspointe.tv"]) assert.ok(linkError(bad));
  assert.equal(linkError("https://crosspointe.tv/example.pdf"),"");
});
test("legacy posts determine the platforms without submitting any post data", () => {
  const items = [{platform:"instagram",mediaId:"1",caption:"Test"}, {platform:"instagram",mediaId:"2"}];
  const legacy = {...newWorkflow("NEXT"),revision:3,items};
  const workflow = channelSubmission(legacy);
  assert.deepEqual(workflow.channels,["instagram"]);
  assert.deepEqual(workflow.items,[]);
  assert.deepEqual(channelSubmission({...legacy,channels:["facebook"]}).channels,["facebook"]);
});
test("guest intake stays separate, requires explicit consent, and does not load tracking", () => {
  const html=readFileSync(new URL("../public/next-step.html",import.meta.url),"utf8");
  assert.match(html,/crosspointetv\.churchcenter\.com\/people\/forms\/324465/);
  assert.equal((html.match(/type="checkbox"/g)||[]).length,2);
  assert.doesNotMatch(html,/\bchecked\b|analytics|firebase-app/);
  const {hosting}=JSON.parse(readFileSync(new URL("../firebase.json",import.meta.url)));
  for (const path of ["/api/sermon-links","/api/social-optin","/api/social-emails","/next-step","/sermon-links"])
    assert.equal(hosting.rewrites.filter(r=>r.source===path).length,1);
});

test("a custom keyword can use any action and keeps a customized intro", () => {
  const w = {...newWorkflow("HELLO"),message:"Welcome to CrossPointe!"};
  const urls = {workflow:"https://central.crosspointe.tv/next-step?topic=workflow&source=HELLO&revision=1",
    newsletter:"https://central.crosspointe.tv/next-step?topic=newsletter&source=HELLO",
    next:"https://central.crosspointe.tv/next-step?source=HELLO",message:"",form:"",link:"",sermon:""};
  assert.equal(Object.keys(actions).length,7);
  for (const kind of Object.keys(actions)) {
    const action = {...w,...switchAction(w,kind)};
    assert.equal(action.message,w.message);
    assert.equal(destination(action),urls[kind]);
  }
  assert.equal(linkError(guideUrl,"link"),"");
  assert.ok(linkError(guideUrl,"form"));
  assert.ok(linkError(guideUrl+"x","link"));
  assert.equal(channelSubmission({...w,kind:"sermon",url:"https://youtu.be/EvSEiQsomSY"}).url,
    "https://www.youtube.com/watch?v=EvSEiQsomSY");
});

import {bounds,rangeFor,uses,sections} from "../src/sermon-links/analytics.mjs";

test("keyword analytics preserves closed months and uses Chicago dates", () => {
  assert.deepEqual(rangeFor("last","2024-03-11"),{start:"2024-02-01",end:"2024-02-29"});
  assert.deepEqual(rangeFor("last","2026-01-01"),{start:"2025-12-01",end:"2025-12-31"});
  const now = new Date("2026-01-01T05:59:00Z");
  const linked = bounds(new URLSearchParams("start=2025-11-01&end=2025-11-30"),now);
  assert.equal(linked.today,"2025-12-31");
  assert.deepEqual(linked.range,{start:"2025-11-01",end:"2025-11-30"});
  assert.deepEqual(bounds(new URLSearchParams(),now).range,{start:"2025-12-02",end:"2025-12-31"});
});

test("known uses and repeat counts stay distinct from unavailable data", () => {
  const counts = {sms:{uses:7,unique:5},facebook:{uses:0,unique:0},instagram:{uses:null,unique:null}};
  assert.equal(uses(counts),7);
  assert.equal(uses({}),null);
  assert.equal(uses({facebook:counts.facebook}),0);
  assert.deepEqual(sections(counts,"").map(r=>r.repeat),[2,0,null]);
  assert.equal(sections(counts,"sms").length,1);
});

import {comparison,previousRange} from "../src/sermon-links/analytics.mjs";

test("period comparisons handle leap months, custom windows and partial readings", () => {
  assert.deepEqual(previousRange({start:"2024-03-01",end:"2024-03-31"}),{start:"2024-02-01",end:"2024-02-29"});
  assert.deepEqual(previousRange({start:"2026-01-02",end:"2026-01-08"}),{start:"2025-12-26",end:"2026-01-01"});
  const sample = uses => ({coverage:{},channels:{sms:{uses}},rows:[{keyword:"XMAS",facebook:{uses}}]});
  const a=sample(10), b=sample(4);
  assert.match(comparison(a,b,"sms",""),/6 more/);
  assert.match(comparison(b,a,"facebook","XMAS"),/6 fewer/);
  b.coverage.socialPartial=true;
  assert.match(comparison(a,b,"facebook","XMAS"),/unavailable/);
  assert.match(comparison(a,b,"sms",""),/6 more/);
  assert.match(comparison(a,b,"sms","NEXT"),/unavailable/);
});
