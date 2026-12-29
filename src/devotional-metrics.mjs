import {parsePassage} from "../functions/scripture.js";

const inFlight = new Set();
const prefix = "central:devotional-metrics:v1:";
const validPlan = id => typeof id === "string" && id.length <= 80 &&
  /^[a-z0-9]+(-[a-z0-9]+)*$/.test(id);
const validDay = id => typeof id === "string" && /^[\w-]{1,80}$/.test(id);

function newToken() {
  const bytes = window.crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

function read(id) {
  let item;
  try {
    item = JSON.parse(window.localStorage.getItem(prefix + id));
  } catch (error) {
    if (error instanceof SyntaxError) return;
    throw error;
  }
  if (typeof item?.token === "string" && /^[a-f0-9]{32}$/.test(item.token) &&
      Number.isSafeInteger(item.version) && item.version >= 0) return item;
}

// Only post these fields, even if the local retry queue was modified.
function payload(id, {token, version, done, day, passage, undo}) {
  if (day !== undefined) {
    if (Number.isInteger(day) && day > 0 && day <= 90 &&
        passage && parsePassage(passage)?.code === passage) {
      return {id, token, day, passage};
    }
  } else if (Array.isArray(done) && done.length <= 90 && done.every(validDay)) {
    if (done.length) return {id, token, version, done};
    if (validDay(undo)) return {id, token, version, done, undo};
  }
}

async function send(id, item) {
  const serialized = JSON.stringify(item);
  if (inFlight.has(serialized)) return;
  inFlight.add(serialized);
  try {
    const body = payload(id, item);
    if (!body || window.navigator?.onLine === false) return;
    const res = await window.fetch("/api/devotional-progress", {
      method: "POST", headers: {"Content-Type": "application/json"},
      mode: "same-origin", credentials: "omit", referrerPolicy: "origin",
      redirect: "error", keepalive: true, body: JSON.stringify(body),
    });
    // Retry transient failures on reconnect or next visit. Retire stale
    // assignments after a revision without rotating an existing token.
    if (!res.ok && res.status !== 400 && res.status !== 404) return;
    const storage = window.localStorage;
    if (storage.getItem(prefix + id) !== serialized) return;
    const {token, version, done} = item;
    const next = {token, version, done: res.ok ? done : undefined};
    storage.setItem(prefix + id, JSON.stringify(next));
  } catch { /* Reading and local progress work independently of reporting. */ }
  finally { inFlight.delete(serialized); }
}

function enqueue(id, current, change) {
  const item = {token: current?.token || newToken(), pending: true, ...change};
  window.localStorage.setItem(prefix + id, JSON.stringify(item));
  void send(id, item);
}

export function trackPlanStart(id, day, passage) {
  try {
    if (!validPlan(id) || !Number.isInteger(day) || day < 1 || day > 90 ||
        !passage || parsePassage(passage)?.code !== passage) return;
    const current = read(id);
    if (current?.done && (!current.day ||
        (current.day === day && current.passage === passage))) {
      if (current.pending) void send(id, current);
      return;
    }
    enqueue(id, current, {version: current?.version || 0, done: [], day, passage});
  } catch { /* Skip reporting when persistent storage is unavailable. */ }
}

export function trackPlanDays(plan, doneIds) {
  try {
    const {id, days} = plan;
    if (!validPlan(id) || !(Array.isArray(doneIds) || doneIds instanceof Set)) return;
    const current = read(id);
    const valid = new Set(days.map(d => d.id));
    const done = [...new Set(doneIds)].sort();
    if (done.some(d => !valid.has(d) || !validDay(d))) return;
    const undo = !done.length && current?.done?.find(d => valid.has(d));
    if (!done.length && !undo) return;
    if (JSON.stringify(current?.done) === JSON.stringify(done)) {
      if (current.pending) void send(id, current);
      return;
    }
    const version = (current?.version || 0) + 1;
    enqueue(id, current, {version, done, ...(undo && {undo})});
  } catch { /* Skip reporting when persistent storage is unavailable. */ }
}

// Keep only the latest unsent snapshot per plan. Landing on a page never
// creates an identifier or reports a plan that has not been started.
function retryPending() {
  try {
    const storage = window.localStorage;
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const id = key.slice(prefix.length);
      if (!validPlan(id)) continue;
      const item = read(id);
      if (item?.pending) void send(id, item);
    }
  } catch { /* Storage may be disabled. */ }
}

if (typeof window !== "undefined") {
  window.addEventListener?.("online", retryPending);
  retryPending();
}
