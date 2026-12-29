import {socialExample,socialSavings} from "../../functions/conversations/social-link.js";
import {smsReply} from "../../functions/conversations/sms-reply.js";
import {watch,youtubeId} from "./domain.mjs";
import {guideUrl,replyButtonTitle} from "../../functions/conversations/social-button.js";

export {guideUrl,replyButtonTitle};
export const actions = {
  message:{title:"Message only", description:"Send a short answer on the selected channels.", message:""},
  link:{title:"Resource link", description:"Share a CrossPointe page, Church Center link or the approved booklet.", message:"Here’s the resource you requested from CrossPointe."},
  form:{title:"Form", description:"Send visitors straight to a Church Center or CrossPointe form.", message:"Use this form to get connected with CrossPointe."},
  sermon:{title:"Full sermon", description:"Share the same public CrossPointe YouTube sermon for every request.", message:"Here’s the full sermon you requested from CrossPointe."},
  next:{title:"Next Steps", description:"Open our Next Steps page with the Planning Center form and optional updates.", message:"We’d love to help you take your next step at CrossPointe. Use this link to get connected."},
  newsletter:{title:"Newsletter", description:"Ask for email and mobile for the Newsletter List. Text updates are optional.", message:"Here’s the link to sign up for the CrossPointe newsletter."},
  workflow:{title:"Enroll in Clearstream Workflow", description:"Guests must opt in on a separate page and verify their account before the workflow can start.", message:"Follow this link to review the details and sign up with CrossPointe."},
};
export const templates = [
  {keyword:"GUIDE", kind:"link", title:"You Said Yes PDF", url:guideUrl, message:"Here’s the You Said Yes booklet you requested from CrossPointe."},
  {keyword:"NEXT", kind:"next", title:"Next Steps"},
  {keyword:"NEWSLETTER", kind:"newsletter", title:"Newsletter signup"},
];

// The reserved keyword has its own revision, independent of Reel links and SMS.
export const defaultSermonIntro = "Here’s the full sermon you requested from CrossPointe Church:";
export function sermonIntroError(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return "Enter a message before the sermon link.";
  if (text.length>240) return "Use up to 240 characters.";
  if (/[<>\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text)) return "Use one line of plain text.";
  if (/\/\/|[a-z]:\S|[.。][\p{L}\p{N}]/iu.test(text.normalize("NFKC"))) {
    return "Leave out links. Central adds the sermon link automatically.";
  }
  return "";
}
export function hasSermonReply(reply) {
  return Number.isSafeInteger(reply?.revision) && reply.revision>=0 &&
    reply.revision<Number.MAX_SAFE_INTEGER && !sermonIntroError(reply.message);
}
export async function saveSermonReply(draft,data,request) {
  if (data.canEdit!==true) throw Error("View only.");
  if (!hasSermonReply(data.sermonReply) || draft.revision!==data.sermonReply.revision) {
    throw Error("Refresh the keyword list to check the current SERMON reply.");
  }
  const invalid = sermonIntroError(draft.message);
  if (invalid) throw Error(invalid);
  const message = draft.message.trim();
  const {revision} = draft;
  const result = await request({action:"saveSermonReply",message,revision,
    shortenSocial:draft.shortenSocial!==false});
  if (result?.sermonReply?.revision!==revision+1 || result.sermonReply.message!==message ||
      (result.sermonReply.shortenSocial===false)!==(draft.shortenSocial===false)) {
    throw Error("Central couldn’t confirm the save. Refresh the keyword list to check the SERMON reply.");
  }
  return result.sermonReply;
}

export function newWorkflow(keyword = "") {
  const template = templates.find(t => t.keyword === keyword);
  const kind = template?.kind || "message";
  return {keyword, kind, message:template?.message || actions[kind].message,
    url:template?.url || "", active:false, revision:0, items:[]};
}
export function switchAction(w,kind) {
  const preset = newWorkflow(w.keyword);
  const isSuggested = !w.message || w.message === actions[w.kind].message || w.message === preset.message;
  const defaults = preset.kind === kind ? preset : actions[kind];
  return {kind, url:defaults.url || "", message:isSuggested ? defaults.message : w.message,
    ...(kind === "workflow" ? {active:false, workflowId:"", workflowChannel:"", workflowName:""} : {})};
}

export function keywordError(word, existing) {
  if (!/^[A-Z][A-Z0-9_]{1,23}$/.test(word)) return "Use 2–24 letters, numbers or underscores. Start with a letter.";
  if (word === "SERMON") return "Open SERMON in All keywords to edit the reply or manage sermon links.";
  if (word === "READ") return "Open Devotionals in Central Admin to manage READ replies and linked posts.";
  if (existing.some(w => w.keyword === word)) return "Open the saved keyword to edit it.";
  return "";
}

export function destination(w) {
  const base = "https://central.crosspointe.tv/next-step?";
  const source = "source=" + encodeURIComponent(w.keyword || "KEYWORD");
  if (w.kind === "next") return base + source;
  if (w.kind === "newsletter") return base + "topic=newsletter&" + source;
  if (w.kind === "workflow") return base + "topic=workflow&" + source + "&revision=" + (w.revision + 1);
  if (w.kind === "message") return "";
  if (w.kind === "sermon") return youtubeId(w.url) ? watch(youtubeId(w.url)) : "";
  return w.url.trim();
}
export function linkError(value,kind="link") {
  if (["message","next","newsletter","workflow"].includes(kind)) return "";
  if (kind === "sermon") return youtubeId(value) ? "" : "Paste a full YouTube sermon link.";
  if (kind === "link" && value === guideUrl) return "";
  let url;
  try { url = new URL(value); } catch { return "Enter the full link, starting with https://"; }
  if (url.searchParams.has("access_token") || /[\s\\]/.test(value) || url.protocol !== "https:" || url.port || url.username || url.password ||
      !["crosspointe.tv","www.crosspointe.tv","central.crosspointe.tv","live.crosspointe.tv","crosspointetv.churchcenter.com"].includes(url.hostname))
    return "Use a secure CrossPointe or CrossPointe Church Center link.";
  return "";
}

export function workflowError(w,sms) {
  if (w.kind !== "workflow") return "";
  if (!sms || sms.automationError || !Array.isArray(sms.automations)) return "Clearstream workflows are unavailable. Refresh the keyword list and try again.";
  if (!sms.automations.length) return "No Clearstream workflows are available.";
  if (!sms.automations.some(item=>item.id===w.workflowId)) return "Choose an available Clearstream workflow.";
  if (!["sms","email"].includes(w.workflowChannel)) return "Choose SMS or email for this workflow.";
  return "";
}

export const socialChannels = {facebook:"Facebook",instagram:"Instagram"};
export function selectedChannels(draft) {
  const platforms = Object.keys(socialChannels);
  // Older keywords stored one or more post IDs per social channel.
  const configured = draft.channels ?? (draft.smsOnly ? [] : !draft.revision ? platforms :
    (draft.items || []).map(item=>item.platform));
  return platforms.filter(id=>configured.includes(id));
}
export function channelNames(channels) {
  return channels.map(id=>socialChannels[id]).join(" and ");
}

export function channelSubmission(w) {
  const enrollment = w.kind === "workflow";
  const channels = selectedChannels(w);
  return {keyword:w.keyword, revision:w.revision, active:!enrollment && channels.length>0 && w.active, kind:w.kind,
    ...(enrollment ? {workflowId:w.workflowId,workflowChannel:w.workflowChannel} : {}),
    ...(channels.length && w.kind!=="message" ? {shortenSocial:w.shortenSocial!==false} : {}),
    url:["link","form","sermon"].includes(w.kind) ? destination(w) : "", message:w.message.trim(),
    items:[], ...(channels.length ? {channels} : {smsOnly:true})};
}

export function smsBlock(draft,data) {
  const {sms} = data;
  if (draft.keyword==="READ") return "READ devotionals use Facebook and Instagram.";
  if (draft.kind==="workflow") return "Enrollment is off. This action cannot create a text reply.";
  if (Array.isArray(sms?.rows) && sms.rows.some(row=>row?.keyword===draft.keyword)) return "Managed in Clearstream. Existing text replies stay unchanged.";
  if (data.smsReview?.[draft.keyword]) return "Check this keyword in Clearstream before taking any further action.";
  if (!Array.isArray(sms?.rows) || sms.partial || sms.rows.some(row=>!row?.keyword)) {
    return "Refresh the Clearstream catalog before setting up SMS.";
  }
  if (!data.canEdit || sms.canCreateSms!==true) return "SMS setup requires an Integrations admin and activation in Central.";
  if (draft.kind==="newsletter" && !data.newsletterEnabled) return "SMS setup is unavailable while newsletter signup is closed.";
  return "";
}

export function socialPreview(w,data,sermon=false) {
  const raw = sermon || linkError(w.url,w.kind) ? "" :
    destination({...w,revision:w.revision || data?.removedRevisions?.[w.keyword] || 0});
  const url = raw ? new URL(raw).href : "";
  const target = sermon ? "Full sermon on YouTube" : url;
  // The selected YouTube ID and social redirect code are assigned at send time.
  const savings = socialSavings(sermon ? watch("0".repeat(11)) : url);
  const shortened = w.shortenSocial!==false && savings>0;
  return {url,target,savings,shortened,label:shortened ? socialExample : target};
}

export function smsPreview(w,data) {
  if (w.keyword==="SERMON") return {text:"Watch the latest sermon here: https://central.crosspointe.tv/sermon"};
  if (w.kind==="workflow") return {text:""};
  const url = destination(w);
  if (w.kind!=="message" && (!url || linkError(url,w.kind))) return {text:""};
  return smsReply({keyword:w.keyword || "KEYWORD",message:w.message,
    revision:(w.revision || data?.removedRevisions?.[w.keyword] || 0)+1,
    url:url ? new URL(url).href : "",shortenLink:w.shortenLink});
}

export function smsBody(w) {
  return smsPreview(w).text;
}

export function channelError(draft,data) {
  const channels = selectedChannels(draft);
  if (!channels.length) {
    if (draft.revision && !draft.smsOnly) return "Keep at least one social channel.";
    if (!draft.createSms) return "Select Facebook, Instagram or SMS.";
  }
  if (draft.createSms) {
    const blocked = smsBlock(draft,data);
    if (blocked) return blocked;
    if (!/^[A-Z][A-Z0-9]{3,23}$/.test(draft.keyword)) return "For SMS, use 4–24 letters or numbers, starting with a letter.";
    const body = smsPreview(draft,data).text;
    if (!body || body.length>320) return "Enter an SMS reply of up to 320 characters, including the link.";
  }
  return "";
}

export function smsConfirmation(w,data) {
  const reply = smsPreview(w,data);
  return "Create a live "+w.keyword+" SMS reply on the church number ending in 4740?"+
    "\n\nCrossPointe Church: "+reply.text+
    (reply.shortened ? "\n\nDestination: "+reply.url : "")+
    "\n\nOne text per request. No list enrollment. Later social edits won’t change this reply.";
}

export async function createSmsReply({keyword,revision,kind,shortenLink=true},request) {
  const options = keyword==="SERMON" || kind==="message" ? {} : {shortenLink};
  try {
    const result = await request({action:"createSms",keyword,revision,confirm:keyword,...options});
    if (result?.status==="verified" && result.keyword===keyword) return "verified";
  } catch (error) {
    if (error?.code==="already-exists") return "already-exists";
    if (error?.code!=="verify-manually" && [400,401,403,409].includes(error?.status)) return "blocked";
  }
  return "verify-manually";
}

export const smsStatus = {
  verified:"Clearstream verified the live SMS reply.",
  "already-exists":"This word already exists in Clearstream. The existing text workflow is unchanged.",
  blocked:"SMS setup was declined. Check your permissions and refresh the Clearstream catalog.",
  "verify-manually":"SMS setup is unconfirmed. Check Clearstream and do not retry.",
};

// A failed or ambiguous provider request must never repeat the Central save.
export async function saveChannels(draft,data,request,ask) {
  if (!data.canEdit) throw Error("View only.");
  if (draft.keyword==="READ") throw Error(keywordError("READ",data.workflows));
  const workflow = channelSubmission(draft);
  const invalid = (!workflow.revision && keywordError(workflow.keyword,data.workflows)) ||
    workflowError(workflow,data.sms) || linkError(workflow.url,workflow.kind) ||
    (!workflow.message && "Enter a short message.") || channelError(draft,data);
  if (invalid) throw Error(invalid);
  if (!workflow.revision) workflow.revision = data.removedRevisions?.[workflow.keyword] || 0;
  const notices = [];
  if (workflow.active && data.mode==="live") {
    notices.push("Enable private replies on "+channelNames(workflow.channels)+"?"+
      "\n\nThis applies to new top-level comments on all posts and Reels, and to new direct messages. "+
      "Guests must send "+workflow.keyword+" by itself. Capitalization doesn’t matter.");
  }
  if (draft.createSms) notices.push(smsConfirmation(draft,data));
  if (notices.length && !ask(notices.join("\n\n"))) return null;
  const {workflow:saved} = await request({action:"saveWorkflow",workflow});
  if (saved?.keyword!==workflow.keyword || saved.revision!==workflow.revision+1 ||
      (saved.shortenSocial===false)!==(workflow.shortenSocial===false)) {
    throw Error("Central couldn’t confirm the save. Refresh to check this keyword. No SMS setup was requested.");
  }
  if (!draft.createSms) return {saved};
  // Two different destinations can produce the same short URL.
  if (saved.kind!==workflow.kind || saved.message!==workflow.message ||
      saved.url!==smsPreview(draft).url) {
    return {saved,smsResult:"blocked"};
  }
  return {saved,smsResult:await createSmsReply({...saved,shortenLink:draft.shortenLink},request)};
}

export function withSmsResult(data,keyword,result) {
  if (!result || result==="blocked") return data;
  if (result==="verify-manually") return {...data,smsReview:{...data.smsReview,[keyword]:true}};
  const steps = result==="verified" ? ["autoresponse"] : [];
  return {...data,sms:{...data.sms,rows:[...data.sms.rows,{keyword,steps}]}};
}
