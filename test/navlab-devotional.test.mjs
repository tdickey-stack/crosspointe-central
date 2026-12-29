import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {seedPlan} from "../functions/devotional-seed.js";
import {parsePassage, BOOKS} from "../functions/scripture.js";
import {passageURL, planURL, libraryURL, readBibleRoute,
  readProgress, saveProgress} from "../src/devotional-navigation.mjs";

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

test("the public React shell keeps the Bible, archive, three-day plan and pinned verses distinct", async t => {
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
  new Function("require","module","exports","window","history",result.outputFiles[0].text)(
      createRequire(import.meta.url), module, module.exports, fixture, {state:null});
  const previous = {...seedPlan,id:"another-plan",title:"Previous plan"};
  const initialCatalog = {plans:[seedPlan,previous],current:seedPlan};
  function render(path) {
    fixture.location = new URL(path,fixture.location);
    return renderToStaticMarkup(createElement(module.exports.EverydayBible, {
      everyday:true,initialCatalog,appKey:"",theme:"light",
    }));
  }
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
