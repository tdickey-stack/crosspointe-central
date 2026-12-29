import {Temporal} from "temporal-polyfill";
import {scheduledTime} from "./scheduled.mjs";
import {parsePassage} from "../../functions/scripture.js";
import {key} from "./domain.mjs";

export const maxDays = 90;
export const maxPosts = 50;
export const planPath = id => "/bible?devotional=" + encodeURIComponent(id);
export const planUrl = id => "https://central.crosspointe.tv" + planPath(id || "your-plan");
export const passageUrl = code => "https://central.crosspointe.tv/bible?passage=" + encodeURIComponent(code);
export const slug = title => title.normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase()
  .replace(/['’]/g,"").replace(/[^a-z0-9]+/g,"-").slice(0,80).replace(/^-|-$/g,"");
export const newDay = () => ({
  id:crypto.randomUUID(),title:"",refs:[],body:"",reflect:"",respond:"",links:[],
});
export const newPlan = () => ({
  id:"",title:"",description:"",artwork:"",days:[newDay()],posts:[],
  reply:"Here’s the devotional you requested from CrossPointe Church.",button:"Start devotional",
  revision:0,hasDraft:false,publishedAt:"",scheduledAt:"",
});

// Copies get a new URL, new reader progress IDs and no social assignments.
export function duplicatePlan({title,description,artwork,reply,button,days},plans) {
  const name = ("Copy of "+(title || "devotional")).slice(0,160).trim();
  const base = slug(name);
  let id = base;
  for (let i=2; plans.some(item=>item.id===id); i++) {
    const suffix = "-"+i;
    id = slug(base.slice(0,80-suffix.length))+suffix;
  }
  return {...newPlan(),id,title:name,description,artwork,reply,button,
    days:days.map(day=>({...structuredClone(day),id:crypto.randomUUID()}))};
}

const zone = "America/Chicago";
export const scheduleInput = iso => iso ? Temporal.Instant.from(iso).toZonedDateTimeISO(zone)
  .toPlainDateTime().toString({smallestUnit:"minute"}) : "";

// Keep the same local hour when a weekly series crosses a DST change.
// The normal schedule validation still rejects skipped or repeated hours.
export function followingWeek(iso) {
  return Temporal.PlainDateTime.from(scheduleInput(iso)).add({weeks:1}).toString({smallestUnit:"minute"});
}

export function scheduleInstant(localTime,now=Date.now()) {
  if (!localTime) invalid("publishing","Choose a date and time for the devotional.");
  let date;
  try {
    date = Temporal.PlainDateTime.from(localTime).toZonedDateTime(zone,{disambiguation:"reject"});
  } catch {
    invalid("publishing","Choose a valid Central time. Daylight saving changes can skip or repeat an hour.");
  }
  if (date.epochMilliseconds<=now) invalid("publishing","Choose a future date and time.");
  return new Date(date.epochMilliseconds).toISOString();
}

export const planTitle = plan => plan.title || plan.id || "Untitled devotional";
export const liveTitle = plan => plan.publishedTitle || planTitle(plan);
export const queuedTitle = plan => plan.scheduledTitle || planTitle(plan);
export const hasDraft = plan => plan.hasDraft || (!plan.scheduledAt && !plan.publishedAt);

export function browsePlans(plans,filter="All",query="") {
  const search = query.trim().toLowerCase();
  const group = plan => plan.scheduledAt ? "Scheduled" : hasDraft(plan) ? "Draft" : "Live";
  const order = ["Scheduled","Draft","Live"];
  return plans.filter(plan=>{
    const include = filter==="Draft" ? hasDraft(plan) : filter==="Live" ? plan.publishedAt :
      filter==="Scheduled" ? plan.scheduledAt : true;
    return include && [plan.title,planUrl(plan.id),plan.publishedTitle,plan.scheduledTitle]
      .some(part=>part?.toLowerCase().includes(search));
  }).sort((a,b)=>{
    if (filter==="All" && group(a)!==group(b)) return order.indexOf(group(a))-order.indexOf(group(b));
    const category = filter==="All" ? group(a) : filter;
    const sortDate = category==="Scheduled" ? a.scheduledAt.localeCompare(b.scheduledAt) :
      category==="Live" ? b.publishedAt.localeCompare(a.publishedAt) :
      (b.updatedAt || "").localeCompare(a.updatedAt || "");
    return sortDate || planTitle(a).localeCompare(planTitle(b));
  });
}

export function editablePlan(plan) {
  return {...plan, days:(plan.days.length ? plan.days : [newDay()]).map(day=>({...day,
    refs:day.refs.map(ref=>parsePassage(ref)?.label || ref),
  }))};
}

export function moveDay(days,index,offset) {
  if (!days[index] || !days[index+offset]) return days;
  const next = [...days];
  next.splice(index+offset,0,...next.splice(index,1));
  return next;
}

export function secureUrl(value) {
  try {
    const url = new URL(value);
    return /^https:\/\//i.test(value) && !/[\s\\]/.test(value) &&
      !url.username && !url.password && !url.searchParams.has("access_token") &&
      url.href.length<=2048;
  } catch { return false; }
}

export function validArtwork(value) {
  return value==="/devotionals/unashamed.webp" || secureUrl(value);
}

const livePosts = plan => plan.publishedPosts ?? (plan.publishedAt ? plan.posts : []);

// A saved draft cannot release a live or scheduled assignment.
export function postRows(plans,plan,clips) {
  const selected = new Set(plan.posts.map(key));
  const used = new Map();
  for (const other of plans) {
    if (other.id!==plan.id) for (const post of [...livePosts(other),...(other.scheduledPosts || []),...other.posts]) used.set(key(post),other);
  }
  const saved = plans.find(item=>item.id===plan.id);
  const live = saved ? livePosts(saved) : [];
  const upcoming = saved?.scheduledPosts || [];
  const linked = new Set(live.map(key));
  const scheduled = new Set(upcoming.map(key));
  const known = new Map([...live,...upcoming,...(saved?.posts || []),...clips,...plan.posts].map(post=>[key(post),post]));
  return [...known].map(([id,post])=>({
    post,owner:used.get(id),selected:selected.has(id),live:linked.has(id),scheduled:scheduled.has(id),
  }));
}

function invalid(section,message) {
  throw Object.assign(new Error(message),{section});
}

function plainText(value) {
  return !/[<>\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value) &&
    !/\/\/|[a-z]:\S|[.。][\p{L}\p{N}]/iu.test(value.normalize("NFKC"));
}

export function planSubmission(plan,plans,publish) {
  const {id,revision} = plan;
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) || id.length>80) {
    invalid("overview","Use lowercase letters, numbers and single hyphens in the plan URL.");
  }
  const saved = plans.find(item=>item.id===id);
  if (!revision && saved) invalid("overview","This plan URL is taken. Choose another one.");
  if (revision && saved?.revision!==revision) invalid("overview","Reopen this plan to check the latest revision.");
  if (publish && !plan.title.trim()) invalid("overview","Name your devotional before scheduling or publishing.");
  const artwork = plan.artwork.trim();
  if (artwork && !validArtwork(artwork)) invalid("overview","Use an HTTPS image URL for the cover.");
  if (publish && !plan.days.length) invalid("overview","Add a day before scheduling or publishing.");
  const days = plan.days.map((day,i)=>{
    const error = message=>invalid("day-"+i,"Day "+(i+1)+" · "+message);
    if (publish && !day.title.trim()) error("Enter a day title.");
    const refs = day.refs.filter(ref=>ref.trim()).map(ref=>{
      const parsed = parsePassage(ref.trim());
      if (!parsed) error("Check the Scripture reference “"+ref+"”.");
      return parsed.code;
    });
    if (publish && !refs.length) error("Add a Scripture passage.");
    if (new Set(refs).size!==refs.length) error("Remove the duplicate Scripture passage.");
    if (publish && !day.body.trim()) error("Write a devotional thought.");
    if (publish && !day.reflect.trim()) error("Add a question for Reflect.");
    if (publish && !day.respond.trim()) error("Add an action for Respond.");
    const links = day.links.filter(link=>link.label.trim() || link.url.trim()).map(link=>{
      if ((link.url.trim() && !secureUrl(link.url.trim())) || (publish && (!link.url.trim() || !link.label.trim()))) {
        error("Give each link a label and an HTTPS destination.");
      }
      return {label:link.label.trim(),url:link.url.trim()};
    });
    return {...day,refs,links};
  });
  const reply = plan.reply.trim();
  if (publish && !reply) invalid("reply","Write a READ reply before scheduling or publishing.");
  if (reply.length>240 || !plainText(reply.replace(/\n/g," "))) {
    invalid("reply","Use up to 240 characters of plain text without links. Central adds the devotional link.");
  }
  const button = plan.button.trim();
  if (button.length>20 || (publish && !button)) invalid("reply","Enter a Messenger button label of up to 20 characters.");
  if (!plainText(button)) {
    invalid("reply","Use plain text without links for the Messenger button.");
  }
  if (plan.posts.length>maxPosts || new Set(plan.posts.map(key)).size!==plan.posts.length) {
    invalid("posts","Choose up to 50 distinct posts.");
  }
  if (postRows(plans,plan,[]).some(row=>row.selected && row.owner)) {
    invalid("posts","A selected post is assigned to another plan. Uncheck it before saving.");
  }
  return {id,revision,title:plan.title.trim(),description:plan.description.trim(),artwork,
    days,reply,button,posts:plan.posts};
}

function confirmAction({plan,plans,currentId,operation,mode},scheduledAt) {
  const title = "“"+planTitle(plan)+"”";
  if (operation==="cancel") {
    return [
      "Cancel the scheduled publication of “"+queuedTitle(plan)+"” on "+scheduledTime(plan.scheduledAt)+"?",
      "Your edits will be saved as a draft. Any live version and its READ replies will stay unchanged.",
    ].join("\n\n");
  }
  if (operation==="unpublish") {
    return [
      "Unpublish “"+liveTitle(plan)+"” now?",
      "Readers will lose access to this link and linked posts will stop sending this devotional. Your edits will be saved as a draft.",
      plan.scheduledAt && "This also cancels the scheduled publication on "+scheduledTime(plan.scheduledAt)+".",
      currentId===plan.id && "READ direct messages will use the most recent remaining live plan. Without a live plan, READ won’t reply.",
    ].filter(Boolean).join("\n\n");
  }
  const current = plans.find(item=>item.id===currentId);
  const unlinked = postRows(plans,plan,[]).filter(row=>row.live && !row.selected).length;
  return [
    scheduledAt ? "Schedule "+title+" for "+scheduledTime(scheduledAt)+"?" : "Publish "+title+" in Central now?",
    plan.scheduledAt && "This replaces the scheduled version set for "+scheduledTime(plan.scheduledAt)+".",
    (scheduledAt ? "At publication this will become" : "This will be")+" the current devotional for READ direct messages"+
      (!scheduledAt && current && current.id!==plan.id ? ", replacing “"+liveTitle(current)+"”" : "")+".",
    (plan.posts.length===1 ? "1 linked post" : plan.posts.length+" linked posts")+
      " will use this plan. Other plans keep their linked posts.",
    unlinked && "Publication removes the READ reply from "+unlinked+(unlinked===1?" previously linked post.":" previously linked posts."),
    mode==="test" ? "Social replies are in test mode." : mode!=="live" && "Social replies are off.",
  ].filter(Boolean).join("\n\n");
}

export async function saveDevotional(options,request,ask) {
  const {plan,plans,operation="draft",canEdit,localTime} = options;
  if (canEdit!==true) throw Error("View only.");
  if (!["draft","schedule","publish","cancel","unpublish"].includes(operation) ||
      (operation==="cancel" && !plan.scheduledAt) || (operation==="unpublish" && !plan.publishedAt)) {
    invalid("publishing","Reopen the plan to check its publishing status.");
  }
  const submission = planSubmission(plan,plans,operation==="publish" || operation==="schedule");
  const body = {action:"saveDevotional",operation,plan:submission};
  if (operation!=="draft") body.expectedSchedule = plan.scheduledAt || "";
  if (operation==="schedule") body.scheduledAt = scheduleInstant(localTime);
  if (operation!=="draft" && !ask(confirmAction(options,body.scheduledAt))) return null;
  const result = await request(body);
  const saved = result?.plan;
  // The scheduled edition may have gone live while the editor was open.
  const wentLive = operation==="draft" && plan.scheduledAt && saved?.publishedAt===plan.scheduledAt;
  const expectedSchedule = operation==="draft" && !wentLive ? plan.scheduledAt : body.scheduledAt;
  const expectedLive = operation==="unpublish" ? "" : wentLive ? plan.scheduledAt : plan.publishedAt;
  if (saved?.id!==submission.id || saved.revision!==plan.revision+1 ||
      !Array.isArray(saved.days) || !Array.isArray(saved.posts) || typeof result.currentId!=="string" ||
      saved.hasDraft!==["draft","cancel","unpublish"].includes(operation) ||
      (saved.scheduledAt || "")!==(expectedSchedule || "") ||
      (operation==="publish" ? !Number.isFinite(Date.parse(saved.publishedAt)) || result.currentId!==saved.id :
        (saved.publishedAt || "")!==(expectedLive || "")) || (!saved.publishedAt && result.currentId===saved.id)) {
    throw Error("Central couldn’t confirm the save. Reopen Devotionals to check the latest version.");
  }
  return result;
}
