import {parsePassage} from "../../functions/scripture.js";
import {seriesKey} from "../devotional-navigation.mjs";
import {maxDays,newDay,newPlan,planSubmission,positionTaken,saveDevotional,seriesPosition,suggestedId} from "./devotionals.mjs";
import {maxImportChars,normalizeBreaks} from "./devotional-paste.mjs";

export const example = [
  "Plan: Everyday Faith | Courage to Speak",
  "Week: 1",
  "Part: 1",
  "An introduction to the plan.",
  "",
  "Day 1: Courage Over Fear",
  "Read: Acts 21:27–40",
  "Reflect: What stands out about Paul’s response?",
  "",
  "What would you have asked for?",
  "Respond: Write down the name of someone you can encourage.",
].join("\n");

const dateLine = /^([^•·|]+)[•·|]\s*(three|four|\d+)[ -]day devotional\s*$/i;
const datedDay = /^(?:Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday),?\s+\w+\s+\d{1,2}(?:,\s*\d{4})?\s*[•·|–—-]\s*(.+)$/i;
const boundary = /^(?:plan\s*:|#\s+)\s*(.+)$/i;
const numberedDay = /^day\s+(\d+)\s*[:.|•·–—-]\s*(.+)$/i;
const label = /^(read|additional reading|devotional thought|thought|reflect|respond|introduction|week|part|subtitle)(?:\s*:\s*|\s*$)/i;
const clean = line=>line.trim().replace(/^(?:\*\*|__|\+\+|~~|\*|_)(.+?)(?:\*\*|__|\+\+|~~|\*|_)$/,"$1").trim();
const fold = text=>(text || "").replace(/[’‘]/g,"'").replace(/\s+/g," ").trim().toLowerCase();
const sameName = (a,b)=>seriesKey(a)===seriesKey(b) && fold(a.subtitle)===fold(b.subtitle);
const fields = {read:"refs","additional reading":"extra",reflect:"reflect",respond:"respond",
  introduction:"description","devotional thought":"body",thought:"body"};

function readLabel(raw) {
  // Google Docs typically bolds only the label, including or excluding its colon.
  const line = raw.trimStart().replace(/^(\*\*|__|\+\+|\*|_)([a-z ]+:?)\1(?=:|\s|$)/i,"$2");
  const match = label.exec(line);
  if (match) return [match[1].toLowerCase(),line.slice(match[0].length)];
  const styled = /^(\*\*|__|\+\+|\*|_)([^:]+):\s*(.+)\1$/.exec(line);
  if (styled && label.test(styled[2])) return [styled[2].toLowerCase(),styled[1]+styled[3]+styled[1]];
}

function addReferences(row,day,text,extra) {
  const parts = clean(text).split(/\s*(?:[;,]|\s+and\s+|&)\s*/i).filter(Boolean);
  const refs = parts.map(parsePassage);
  if (refs.some(ref=>!ref)) {
    const message = "Day "+row.plan.days.length+" · ";
    if (!extra) row.errors.push(message+"Check the passage “"+text+"”.");
    else {
      day.body+=(day.body?"\n\n":"")+"**Additional Reading:** "+text;
      row.notes.push(message+"Kept “"+text+"” as text under Read.");
    }
    return;
  }
  for (const ref of refs) if (!day.refs.includes(ref.label)) day.refs.push(ref.label);
}

function check(row) {
  const {plan,errors} = row;
  const limit = (value,max,name)=>{
    if (value.length>max) errors.push(name+" exceeds "+max.toLocaleString()+" characters.");
  };
  if (!plan.title || !plan.days.length) errors.push("Add a plan title and at least one day.");
  if (plan.days.length>maxDays) errors.push("Use at most "+maxDays+" days per plan.");
  if (row.expected && row.expected!==plan.days.length) errors.push("Expected "+row.expected+" days. Found "+plan.days.length+".");
  limit(plan.title,160,"Title");
  limit(plan.subtitle,100,"Subtitle");
  limit(plan.description,2000,"Introduction");
  plan.days.forEach((day,i)=>{
    const name = "Day "+(i+1)+" · ";
    if (!day.title || !day.refs.length || !day.reflect.trim() || !day.respond.trim()) {
      errors.push(name+"Include a title, Read, Reflect and Respond.");
    }
    if (day.refs.length>12) errors.push(name+"Use at most 12 passages.");
    limit(day.title,160,name+"Title");
    limit(day.body,12000,name+"Thought");
    limit(day.reflect,4000,name+"Reflect");
    limit(day.respond,4000,name+"Respond");
  });
}

export function parseDocument(text) {
  if (text.length>maxImportChars) throw Error("Import up to 500,000 characters at a time.");
  const lines = normalizeBreaks(text).replace(/^\uFEFF/,"").split("\n");
  if (lines.some(line=>line.length>12000)) throw Error("Shorten the longest paragraph to 12,000 characters or fewer.");
  const rows = [];
  let row,day,section,buffer=[];
  function flush() {
    if (!section || !row) return;
    const value = buffer.join("\n").replace(/^\n+|\n+$/g,"");
    buffer=[];
    if (!value.trim()) return;
    if (section==="extra" || section==="refs") {
      for (const line of value.split("\n").filter(s=>s.trim())) addReferences(row,day,line,section==="extra");
    } else {
      const target = day || row.plan;
      target[section]+=(target[section]?"\n\n":"")+value;
    }
  }
  for (let i=0;i<lines.length;i++) {
    const raw=lines[i], line=clean(raw);
    if (!line) {if (buffer.length) buffer.push("");continue;}
    const fail = message=>{throw Error("Line "+(i+1)+" · "+message);};
    const heading = boundary.exec(line.replace(/^\*\*Plan:\*\*\s*/i,"Plan: "));
    // In plain text a pipe can also be part of a sentence or service times.
    // Only infer a plan if this is the first header, repeats its series, or precedes a date.
    const pair = /^([^|]{1,160})\s*\|\s*([^|]+)$/.exec(line);
    let following = i+1;
    if (pair) while (following<lines.length && !lines[following].trim()) following++;
    const implied = pair && (!row || fold(pair[1])===fold(row.plan.title) || dateLine.test(clean(lines[following] || "")));
    if (heading || implied) {
      flush();
      if (rows.length>=50) fail("Import up to 50 plans at once.");
      const [title,...rest] = (heading ? heading[1].replace(/^plan:\s*/i,"") : line).split("|").map(clean);
      const plan = {...newPlan(),title,subtitle:rest.join(" | "),days:[]};
      row = {plan,notes:[],errors:[],dates:"",numbered:false};
      rows.push(row);
      day=null;
      section="description";
      continue;
    }
    if (!row) fail("Begin with Plan: Series | Subtitle or a Heading 1.");
    const dates = dateLine.exec(line);
    if (!day && dates) {
      row.dates = dates[1].trim();
      row.expected = {three:3,four:4}[dates[2].toLowerCase()] || Number(dates[2]);
      continue;
    }
    const title = line.replace(/^##\s+/,"").replace(/^\*\*(Day \d+:)\*\*/i,"$1");
    const numbered = numberedDay.exec(title);
    const dayName = numbered?.[2] || datedDay.exec(title)?.[1] || (line.startsWith("## ") && title);
    if (dayName) {
      flush();
      if (numbered && Number(numbered[1])!==row.plan.days.length+1) row.errors.push("Check day order at line "+(i+1)+".");
      day = {...newDay(),title:clean(dayName)};
      row.plan.days.push(day);
      section=null;
      continue;
    }
    const parsed = readLabel(raw);
    if (parsed) {
      flush();
      const [name,value] = parsed;
      if (["week","part","subtitle"].includes(name)) {
        if (day) fail("Place "+name+" above the first day.");
        if (name!=="subtitle" && !/^[1-9]\d{0,2}$/.test(value.trim())) fail("Use a number from 1 to 999 for "+name+".");
        row.plan[name] = name==="subtitle"?clean(value):Number(value);
        if (name!=="subtitle") row.numbered = true;
        continue;
      }
      section = fields[name];
      if (day ? section==="description" : section!=="description") fail("Check the day heading before "+name+".");
      if (value) buffer.push(value);
    } else {
      if (!section) fail("Start this section with Read, Reflect, Respond or Thought followed by a colon.");
      buffer.push(raw);
    }
  }
  flush();
  if (!rows.length) throw Error("Paste one or more devotional plans first.");
  for (const item of rows) check(item);
  return rows;
}

// Keep a whole month's order stable even when an early plan is already saved
// or the editor deselects it. Only use numbering as a suggestion until review.
export function prepareImport(text,plans) {
  const rows = parseDocument(text);
  const next = new Map();
  for (const row of rows) {
    const {plan} = row;
    const key = seriesKey(plan);
    const existing = plans.filter(p=>seriesKey(p)===key);
    const match = existing.find(p=>sameName(p,plan));
    const position = p=>p?.week && p.part ? (p.week-1)*2+p.part : 0;
    if (!plan.week && !plan.part && (plan.subtitle || rows.some(r=>r!==row && seriesKey(r.plan)===key))) {
      const offset = position(match) || next.get(key) || (Math.max(0,...existing.map(position))+1);
      plan.week = Math.ceil(offset/2);
      plan.part = (offset-1)%2+1;
    }
    if (position(plan)) next.set(key,position(plan)+1);
  }
  return rows;
}

export function reviewImport(rows,plans) {
  const known = [...plans];
  return rows.map(row=>{
    const {plan,errors,notes,dates} = row;
    const reason = [];
    if (known.some(p=>sameName(p,plan) && (!row.numbered || !seriesPosition(plan) ||
        !seriesPosition(p) || seriesPosition(plan)===seriesPosition(p)))) {
      reason.push("Already in the library or repeated in this document.");
    } else if (positionTaken(known,plan)) reason.push("Another plan uses "+seriesPosition(plan)+".");
    const candidate = {...plan,id:suggestedId(plan,known)};
    if (!errors.length && !reason.length) {
      try {planSubmission(candidate,known,true);}
      catch (err) {reason.push(err.message);}
    }
    const eligible = !errors.length && !reason.length;
    if (eligible) known.push(candidate);
    return {plan:candidate,dates,notes,errors:[...errors,...reason],eligible,selected:eligible && row.selected!==false};
  });
}

// Each request uses the regular create-only revision check. Report successful
// creations immediately so retrying after a network failure cannot replace them.
export async function createDrafts(review,plans,request,onSaved) {
  const selected = review.filter(row=>row.selected && row.eligible);
  const catalog = [...plans];
  for (const {plan} of selected) {
    const result = await saveDevotional({operation:"draft",canEdit:true,plan,plans:catalog},request);
    catalog.push(result.plan);
    onSaved(result);
  }
}
