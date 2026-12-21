import {key,watch,youtubeId} from "./domain.mjs";

export const guideUrl = "https://drive.google.com/file/d/13FuUH4oLTGUPZSeJrNisjW65Tzz42198/view?usp=sharing";
export const actions = {
  message:{title:"Message only", description:"Send a short answer directly in the DM.", message:""},
  link:{title:"Resource link", description:"Share a CrossPointe page, Church Center link or the approved booklet.", message:"Here’s the resource you requested from CrossPointe."},
  form:{title:"Form", description:"Send visitors straight to a Church Center or CrossPointe form.", message:"Use this form to get connected with CrossPointe."},
  sermon:{title:"Full sermon", description:"Use one public CrossPointe YouTube sermon for these posts.", message:"Here’s the full sermon you requested from CrossPointe."},
  next:{title:"Next Steps", description:"Open our Next Steps page with the Planning Center form and optional updates.", message:"We’d love to help you take your next step at CrossPointe. Use this link to get connected."},
  newsletter:{title:"Newsletter", description:"Ask for email and mobile for the Newsletter List. Text updates are optional.", message:"Here’s the link to sign up for the CrossPointe newsletter."},
};
export const templates = [
  {keyword:"GUIDE", kind:"link", title:"You Said Yes PDF", url:guideUrl, message:"Here’s the You Said Yes booklet you requested from CrossPointe."},
  {keyword:"NEXT", kind:"next", title:"Next Steps"},
  {keyword:"NEWSLETTER", kind:"newsletter", title:"Newsletter signup"},
];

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
  return {kind, url:defaults.url || "", message:isSuggested ? defaults.message : w.message};
}

export function keywordError(word, existing) {
  if (!/^[A-Z][A-Z0-9_]{1,23}$/.test(word)) return "Use 2–24 letters, numbers or underscores. Start with a letter.";
  if (word === "SERMON") return "Choose the full video in Sermon links.";
  if (existing.some(w => w.keyword === word)) return "Open the saved keyword to edit it.";
  return "";
}

export function destination(w) {
  const base = "https://central.crosspointe.tv/next-step?";
  const source = "source=" + encodeURIComponent(w.keyword || "KEYWORD");
  if (w.kind === "next") return base + source;
  if (w.kind === "newsletter") return base + "topic=newsletter&" + source;
  if (w.kind === "message") return "";
  if (w.kind === "sermon") return youtubeId(w.url) ? watch(youtubeId(w.url)) : "";
  return w.url.trim();
}
export function linkError(value,kind="link") {
  if (["message","next","newsletter"].includes(kind)) return "";
  if (kind === "sermon") return youtubeId(value) ? "" : "Paste a full YouTube sermon link.";
  if (kind === "link" && value === guideUrl) return "";
  let url;
  try { url = new URL(value); } catch { return "Enter the full link, starting with https://"; }
  if (url.searchParams.has("access_token") || /[\s\\]/.test(value) || url.protocol !== "https:" || url.port || url.username || url.password ||
      !["crosspointe.tv","www.crosspointe.tv","central.crosspointe.tv","live.crosspointe.tv","crosspointetv.churchcenter.com"].includes(url.hostname))
    return "Use a secure CrossPointe or CrossPointe Church Center link.";
  return "";
}

export function changeSelection(items, group) {
  const picked = new Map(items.map(i => [key(i), i]));
  const remove = group.every(c => picked.has(key(c)));
  for (const c of group) {
    if (remove) picked.delete(key(c));
    else picked.set(key(c), {platform:c.platform, mediaId:c.mediaId});
  }
  return Array.from(picked.values());
}

export function submission(w) {
  return {keyword:w.keyword, revision:w.revision, active:w.active, kind:w.kind,
    url:["link","form","sermon"].includes(w.kind) ? destination(w) : "", message:w.message.trim(),
    items:w.items.map(({platform,mediaId}) => ({platform,mediaId})).sort((a,b) => key(a).localeCompare(key(b)))};
}
