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
  revision:0,hasDraft:false,publishedAt:"",
});

export function editablePlan(plan) {
  return {...plan, days:plan.days.map(day=>({...day,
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

// The server reserves both draft and published assignments. Removing a post
// from a draft leaves its live assignment intact until the plan is published.
export function postRows(plans,plan,clips) {
  const selected = new Set(plan.posts.map(key));
  const used = new Map();
  for (const other of plans) {
    if (other.id!==plan.id) for (const post of [...livePosts(other),...other.posts]) used.set(key(post),other);
  }
  const saved = plans.find(item=>item.id===plan.id);
  const live = saved ? livePosts(saved) : [];
  const linked = new Set(live.map(key));
  const known = new Map([...live,...(saved?.posts || []),...clips,...plan.posts].map(post=>[key(post),post]));
  return [...known].map(([id,post])=>({
    post,owner:used.get(id),selected:selected.has(id),live:linked.has(id),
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
  if (publish && !plan.title.trim()) invalid("overview","Name your devotional before publishing.");
  const artwork = plan.artwork.trim();
  if (artwork && !validArtwork(artwork)) invalid("overview","Use an HTTPS image URL for the cover.");
  if (publish && !plan.days.length) invalid("overview","Add a day before publishing.");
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
  if (publish && !reply) invalid("reply","Write a READ reply before publishing.");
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

export async function saveDevotional({plan,plans,currentId,publish,canEdit,mode},request,ask) {
  if (canEdit!==true) throw Error("View only.");
  const submission = planSubmission(plan,plans,publish);
  if (publish) {
    const current = plans.find(item=>item.id===currentId);
    const unlinked = postRows(plans,plan,[]).filter(row=>row.live && !row.selected).length;
    const prompt = [
      "Publish “"+submission.title+"” in Central now?",
      "This will be the current devotional for READ direct messages"+
        (current && current.id!==plan.id ? ", replacing “"+(current.title || current.id)+"”" : "")+".",
      (submission.posts.length===1 ? "1 linked post" : submission.posts.length+" linked posts")+
        " will use this plan. Other plans keep their linked posts.",
      unlinked && "This removes the READ reply from "+unlinked+(unlinked===1?" previously linked post.":" previously linked posts."),
      mode==="test" ? "Social replies are in test mode." : mode!=="live" && "Social replies are off.",
    ].filter(Boolean);
    if (!ask(prompt.join("\n\n"))) return null;
  }
  const result = await request({action:"saveDevotional",plan:submission,publish});
  const saved = result?.plan;
  if (saved?.id!==submission.id || saved.revision!==plan.revision+1 ||
      !Array.isArray(saved.days) || !Array.isArray(saved.posts) || typeof result.currentId!=="string" ||
      saved.hasDraft!==!publish || (publish && (!saved.publishedAt || result.currentId!==saved.id))) {
    throw Error("Central couldn’t confirm the save. Reopen READ to check the latest version.");
  }
  return result;
}
