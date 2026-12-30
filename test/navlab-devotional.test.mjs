import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {seedPlan} from "../functions/devotional-seed.js";
import {parsePassage, BOOKS} from "../functions/scripture.js";
import {passageURL, planURL, libraryURL, readBibleRoute,
  readProgress, saveProgress, seriesKey, seriesPosition} from "../src/devotional-navigation.mjs";

const route = path => readBibleRoute(new URL(path,"https://central.crosspointe.tv"));

test("USFM and written references converge, including both ends of a chapter boundary", () => {
  const acts = {code:"ACT.21.27-22.22", label:"Acts 21:27–22:22", book:"ACT",
    bookName:"Acts", chapter:21, verse:27, endChapter:22, endVerse:22};
  for (const ref of ["ACT.21.27-22.22","Acts 21:27–22:22","Acts 21:27 - 22:22"]) {
    assert.deepEqual(parsePassage(ref), acts);
  }
  assert.equal(parsePassage("Romans 1:16-17").code,"ROM.1.16-17");
  assert.equal(parsePassage("1 Timothy 1:12–17").code,"1TI.1.12-17");
  assert.equal(parsePassage("Psalm 23").code,"PSA.23");
  assert.equal(parsePassage("John 3:16").label, "John 3:16");
  assert.equal(parsePassage("GEN.1-2").endChapter, 2);
  assert.equal(BOOKS.length,66);
  for (const {code} of BOOKS) {
    const ref = parsePassage(code + ".1.1");
    assert.equal(parsePassage(ref.label).code,ref.code);
  }
});

test("invalid and unbounded ranges do not start provider requests", () => {
  for(const ref of [undefined, "", "MAT.29.1","ACT.0.1","ZZZ.1.1","ACT.1.0",
    "ACT.3.20-19","REV.3.1-1.4","ACT.1-6","ACT.21.27-LUK.1.1","ACT.21.27-22.22&bad",
    "ACT.1.999","ACT.1-2.3","__proto__.1.1","John 3:16<script>"]) {
    assert.equal(parsePassage(ref),null,String(ref));
  }
});

test("a shared Scripture link opens directly and a plan link retains its day", () => {
  const code = "ACT.21.27-22.22";
  assert.equal(passageURL(code), "/bible?passage=ACT.21.27-22.22");
  assert.equal(route(passageURL(code)).passage.code, code);
  const result = route(passageURL(code,"unashamed",2));
  assert.equal(result.screen, "passage");
  assert.equal(result.id, "unashamed");
  assert.equal(route(planURL(result.id,result.day)).day, 2);
  assert.equal(route(planURL(result.id)).day, null);
  assert.equal(route(libraryURL).screen,"library");
  assert.equal(route("/bible/").screen,"bible");
  assert.equal(route("/#bible").screen,"bible");
  assert.equal(route("/bible?devotional=../../bad").screen,"missing");
  assert.equal(route("/bible?devotional=x&day=0").screen,"missing");
  assert.equal(route("/bible?passage=bad").passage,null);
});

test("launch content has three complete actions, multiple passages, and no demo post IDs", () => {
  assert.equal(seedPlan.days.length,3);
  assert.equal(seedPlan.days[1].refs.length,2);
  assert.deepEqual(seedPlan.posts,[]);
  for(const {refs,reflect,respond} of seedPlan.days){
    assert.ok(refs.length && reflect && respond);
    for(const ref of refs) assert.equal(parsePassage(ref).code,ref);
  }
});

test("device progress is isolated by plan, handles deleted/reordered days, and resumes at the next unread day", () => {
  const plan = {...seedPlan, id:"local"};
  assert.equal(readProgress(plan).resume,0);
  saveProgress(plan,0,["courage","deleted"]);
  assert.equal(readProgress(plan).resume,1);
  assert.deepEqual(readProgress(plan).done,["courage"]);
  saveProgress(plan,2,["courage"]);
  assert.equal(readProgress(plan).resume,2);
  assert.equal(readProgress({...plan,days:[...plan.days].reverse()}).resume,0);
  assert.deepEqual(readProgress(seedPlan).done,[]);
  saveProgress(plan,2,plan.days.map(d=>d.id));
  assert.equal(readProgress(plan).complete,true);
  assert.equal(readProgress(plan).resume,0);
});

test("public and manager routes ship with the shared authenticated backend", () => {
  const {hosting:{rewrites}}=JSON.parse(readFileSync(new URL("../firebase.json",import.meta.url)));
  const rewrite = name => rewrites.find(item => item.source === name);
  assert.equal(rewrite("/bible{,/}").destination,"/index.html");
  assert.deepEqual(rewrite("/api/devotional-progress").function,rewrite("/api/sermon-links").function);
  assert.deepEqual(rewrite("/api/devotionals").function,rewrite("/api/sermon-links").function);
});

test("series labels work with either number, both, or neither", () => {
  assert.equal(seriesKey({title:" UnASHAMED "}), "unashamed");
  assert.equal(seriesPosition({week:1,part:2}), "Week 1 · Part 2");
  assert.equal(seriesPosition({week:4}), "Week 4");
  assert.equal(seriesPosition({part:3}), "Part 3");
  assert.equal(seriesPosition({}), "");
  assert.equal(seriesPosition({week:0,part:-1}), "");
});

async function readerFixture(plans, progress = {}) {
  const {buildSync} = await import("esbuild");
  const {createRequire} = await import("node:module");
  const {createElement} = await import("react");
  const {renderToStaticMarkup} = await import("react-dom/server");
  const result = buildSync({
    entryPoints:["src/everyday-bible.jsx"],platform:"node", format:"cjs",
    write:false,bundle:true,external:["react","react-dom"],loader:{".css":"empty"},
  });
  const module = {exports:{}};
  const fixture = {location:new URL("https://central.crosspointe.tv/bible")};
  const storage = {getItem:key => JSON.stringify(progress[key]) ?? null};
  new Function("require","module","exports","window","history","localStorage",result.outputFiles[0].text)(
      createRequire(import.meta.url), module, module.exports, fixture, {state:null},storage);
  const initialCatalog = {plans,current:plans[0]};
  return function render(path) {
    fixture.location = new URL(path,fixture.location);
    return renderToStaticMarkup(createElement(module.exports.EverydayBible, {
      everyday:true,initialCatalog,appKey:"",theme:"light",
    }));
  };
}

test("the public React shell keeps the Bible, archive, three-day plan and pinned verses distinct", async () => {
  const previous = {...seedPlan,id:"another-plan",title:"Previous plan"};
  const render = await readerFixture([seedPlan, previous]);
  const start = render("/bible");
  assert.match(start,/This week’s devotional/);
  assert.match(start,/yv-reader-shell/);
  assert.doesNotMatch(start,/dv-chapter/);
  const archive = render(libraryURL);
  assert.match(archive,/Previous plan/);
  assert.match(archive,/unashamed.webp/);
  assert.doesNotMatch(archive,/yv-reader-shell/);
  for(const [index, day] of seedPlan.days.entries()) {
    const markup = render(planURL("unashamed",index+1));
    assert.ok(markup.includes(day.title));
    assert.match(markup,/>Read<.*>ESV<.*>Reflect<.*>Respond</s);
    assert.equal((markup.match(/class="dv-ref"/g)||[]).length,day.refs.length);
    assert.doesNotMatch(markup,/Previous plan|yv-reader-shell/);
  }
  const passage = render(passageURL("ACT.21.27-22.22","unashamed",1));
  assert.match(passage,/Back to devotional/);
  assert.match(passage,/Acts 21:27–22:22/);
  assert.match(passage,/Loading ESV/);
  assert.match(render("/bible?passage=nonsense"),/couldn’t open/);
  assert.match(render("/bible?devotional=missing"),/couldn’t find/);
  assert.match(render("/bible?devotional=unashamed&day=20"),/couldn’t find/);
  assert.match(render(passageURL("ROM.1.16")),/Back to Bible/);
});

test("the reader skips blank thoughts and keeps thoughts supplied on other days",async()=>{
  const days = seedPlan.days.map((day,i)=>i===0 ? {...day,body:" \n "} : day);
  const render = await readerFixture([{...seedPlan,days}]);
  const firstDay = render(planURL(seedPlan.id,1));
  assert.match(firstDay,/>Read<.*Acts 21:27–22:22.*>Reflect<.*>Respond</s);
  assert.doesNotMatch(firstDay,/class="dv-copy"/);
  assert.match(render(planURL(seedPlan.id,2)),/class="dv-copy"/);
});

const reading = (id,week,part,subtitle) => ({...seedPlan,id,week,part,subtitle});
const first = reading("opening",1,1,"The courage to speak");
const second = {...reading("response",1,2,"A faithful response"),
  days:[...seedPlan.days,{...seedPlan.days[0],id:"promise",title:"Promise"}]};
const nextWeek = reading("new-week",2,1,"Speaking with grace");
const planLinks = html => Array.from(html.matchAll(/href="\/bible\?devotional=([\w-]+)&amp;day=(\d+)"/g),
  ([,id,day]) => [id,Number(day)]);

test("the latest release stays featured while numbered readings are grouped in numeric order", async () => {
  const tenthWeek = reading("tenth-week",10,1,"Homeward");
  const tenthPart = {...reading("tenth-part",1,10,"A new road"),title:" unASHAMED "};
  const standalone = reading("standalone",null,null,"A separate devotional");
  const earlier = {...reading("earlier",null,null),title:"An earlier plan"};
  const plans = [nextWeek,standalone,tenthWeek,tenthPart,second,earlier,first];
  const render = await readerFixture(plans);
  const feature = render("/bible");
  assert.match(feature,/Week 2 · Part 1 · 3-day devotional.*Unashamed.*Speaking with grace/s);
  assert.deepEqual(planLinks(feature),[["new-week",1]]);
  const library = render(libraryURL);
  assert.match(library,/Week 2 · Part 1 · 3-day devotional.*<h2>Unashamed<\/h2>.*Speaking with grace<\/strong><p>Could you share/s);
  assert.equal((library.match(/class="dv-cover"/g)||[]).length,1);
  assert.equal((library.match(/>Current</g)||[]).length,1);
  assert.match(library,/Week 2 · Part 1<span class="dv-current">Current</);
  const [series,archive] = library.split("Previous devotionals");
  assert.match(series,/In this series/);
  assert.match(series,/Week 1 · Part 2.*A faithful response.*0 of 4 days complete/s);
  assert.deepEqual(planLinks(series),[["new-week",1],["opening",1],["response",1],
    ["tenth-part",1],["new-week",1],["tenth-week",1]]);
  assert.deepEqual(planLinks(archive),[["standalone",1],["earlier",1]]);
  assert.match(archive,/A separate devotional/);
  assert.doesNotMatch(archive,/Current|Week \d|Part \d/);
});

test("completion links to the next published reading and resumes its own saved day", async () => {
  const unrelated = {...reading("unrelated",1,2,"Other"),title:"Another series"};
  const finished = {done:first.days.map(day=>day.id)};
  const progress = {
    "central:devotional:v1:opening":finished,
    "central:devotional:v1:response":{done:["courage"],last:"grace"},
    "central:devotional:v1:new-week":finished,
  };
  const plans = [nextWeek,unrelated,second,first];
  const render = await readerFixture(plans,progress);
  const opening = render(planURL(first.id,3));
  assert.match(opening,/aria-label="Share Unashamed · Week 1 · Part 1 · The courage to speak"/);
  assert.match(opening,/You finished Unashamed · Week 1 · Part 1 · The courage to speak!/);
  assert.match(opening,/Next in this series · Week 1 · Part 2 · A faithful response/);
  assert.deepEqual(planLinks(opening),[["response",2]]);
  assert.doesNotMatch(render(planURL(second.id)),/Next in this series/);
  progress["central:devotional:v1:response"] = {done:second.days.map(day=>day.id)};
  assert.deepEqual(planLinks(render(planURL(second.id,4))),[["new-week",1]]);
  const last = render(planURL(nextWeek.id));
  assert.match(last,/Explore devotionals/);
  assert.doesNotMatch(last,/Next in this series/);
  const alone = await readerFixture([first,unrelated],progress);
  assert.doesNotMatch(alone(planURL(first.id)),/Next in this series/);
  assert.doesNotMatch(alone(libraryURL),/In this series/);
});

test("past series group week-only or part-only releases without changing individual links", async () => {
  const part = n => ({...reading("part-"+n,undefined,n),title:"Acts"});
  const week = n => ({...reading("week-"+n,n,undefined),title:"Romans"});
  const render = await readerFixture([first,part(10),week(11),week(2),part(2)]);
  const library = render(libraryURL);
  assert.match(library,/Previous devotionals.*<h3>Acts<\/h3>.*Part 2.*Part 10.*<h3>Romans<\/h3>.*Week 2.*Week 11/s);
  assert.deepEqual(planLinks(library),[["opening",1],["part-2",1],["part-10",1],["week-2",1],["week-11",1]]);
  assert.doesNotMatch(library,/>Current</);
});

test("the reader keeps spacing, marks and harmless literal HTML in devotional prose",async()=>{
  const day = {...seedPlan.days[0],body:"**_Nested_**",reflect:"  Focus  here\n\n\n++Look++",
    respond:"_Pray_ <img src=x onerror='example'>"};
  const render = await readerFixture([{...seedPlan,description:"**Start** now",days:[day]}]);
  const html = render(planURL(seedPlan.id,1));
  assert.match(html,/<strong>Start<\/strong> now/);
  assert.match(html,/<strong><em>Nested<\/em><\/strong>/);
  assert.match(html,/  Focus  here\n\n\n<u>Look<\/u>/);
  assert.match(html,/<em>Pray<\/em> &lt;img/);
  assert.doesNotMatch(html,/<img src=x/);
});
