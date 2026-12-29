import {parsePassage} from "../functions/scripture.js";

export const libraryURL = "/bible?view=devotionals";

export function seriesPosition({week, part}) {
  return [/^[1-9]\d{0,2}$/.test(week) && "Week " + week,
    /^[1-9]\d{0,2}$/.test(part) && "Part " + part].filter(Boolean).join(" · ");
}

export function seriesKey({title}) {
  return (title || "").trim().toLowerCase();
}

export function planURL(id, day) {
  return "/bible?devotional=" + encodeURIComponent(id) + (day ? "&day=" + day : "");
}

export function passageURL(code, fromPlan, day) {
  return (fromPlan ? planURL(fromPlan, day) + "&" : "/bible?") +
    "passage=" + encodeURIComponent(code);
}

export function readBibleRoute({pathname, search}) {
  if (pathname !== "/bible" && pathname !== "/bible/") return {screen: "bible"};
  const params = new URLSearchParams(search);
  const id = params.get("devotional");
  if (id !== null && (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id) || id.length > 80)) {
    return {screen: "missing"};
  }
  const day = params.get("day");
  if (id && day !== null && !/^[1-9]\d?$/.test(day)) return {screen: "missing"};
  const context = {id, day: day ? Number(day) : null};
  if (params.has("passage")) {
    const passage = parsePassage(params.get("passage"));
    return {screen: "passage", ...context, passage};
  }
  if (id) return {screen: "plan", ...context};
  return {screen: params.get("view") === "devotionals" ? "library" : "bible"};
}

// Progress stays on this browser. Stable day IDs survive reordering.
const key = id => "central:devotional:v1:" + id;
const session = new Map();
export function readProgress(plan) {
  let saved = session.get(plan.id);
  try {
    saved = JSON.parse(localStorage.getItem(key(plan.id))) ?? saved;
  } catch { /* Private browsing may disable storage. */ }
  const done = plan.days.filter(d => Array.isArray(saved?.done) &&
    saved.done.includes(d.id)).map(d => d.id);
  const last = plan.days.findIndex(d => d.id === saved?.last);
  const next = plan.days.findIndex(d => !done.includes(d.id));
  const resume = last >= 0 && !done.includes(plan.days[last].id) ? last : Math.max(0, next);
  return {done, last, resume, complete: done.length === plan.days.length};
}
export function saveProgress(plan, index, done) {
  const saved = {last: plan.days[index].id, done};
  session.set(plan.id, saved);
  try {
    localStorage.setItem(key(plan.id), JSON.stringify(saved));
  } catch { /* The in-memory copy still works in this tab. */ }
}
