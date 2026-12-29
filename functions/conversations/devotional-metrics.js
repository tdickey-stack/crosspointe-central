import {createHash} from "node:crypto";
import {getPublishedPlan, getStatsPlan} from "./devotionals.js";
import {InputError} from "./keyword-workflows.js";

const digest = (value) => createHash("sha256").update(value).digest("hex");
const groups = (db, id) =>
  db.collection(`centralDevotionalMetrics/${id}/groups`);

function invalid() {
  throw new InputError(400, "Check the devotional progress.");
}

function requirePlan(plan) {
  if (!plan) throw new InputError(404, "Devotional unavailable.");
  return plan;
}

// A passage open can only start a plan, never overwrite a later snapshot.
// The last undo identifies the day that was marked, so it can supersede
// its mark even when the browser went offline before sending either one.
function snapshot(body, plan) {
  const {day, passage, version, done, undo} = body;
  const fields = Object.keys(body).length;
  if (version === undefined) {
    if (fields !== 4 || !Number.isInteger(day) ||
        !plan.days[day - 1]?.refs.includes(passage)) invalid();
    return {version: 0, done: []};
  }
  if (!Number.isSafeInteger(version) || version < 1 ||
      !Array.isArray(done) || done.length > plan.days.length ||
      new Set(done).size !== done.length) invalid();
  const valid = new Set(plan.days.map((d) => d.id));
  if (done.length) {
    if (fields !== 4 || !done.every((id) => valid.has(id))) invalid();
  } else if (fields !== 5 || version < 2 || !valid.has(undo)) {
    invalid();
  }
  return {version, done: [...done].sort()};
}

export async function recordProgress({db, body, now = Date.now}) {
  const {id, token} = body || {};
  if (typeof id !== "string" || typeof token !== "string" ||
      !/^[a-f0-9]{32}$/.test(token)) invalid();
  await db.runTransaction(async (tx) => {
    const plan = requirePlan(await getPublishedPlan(db, id, now, tx));
    const {version, done} = snapshot(body, plan);
    const key = digest(id + ":" + token);
    const reader = db.collection(`centralDevotionalMetrics/${id}/readers`)
        .doc(key);
    const previous = (await tx.get(reader)).data();
    if (previous && previous.version >= version) return;

    // Group equal sets of completed day IDs. Partition busy groups across
    // 16 counters so simultaneous starts do not all lock one document.
    const group = key[0] + digest(JSON.stringify(done));
    if (previous?.group !== group) {
      const totals = groups(db, id);
      const refs = [totals.doc(group)];
      if (previous) refs.push(totals.doc(previous.group));
      const [next, old] = await tx.getAll(...refs);
      tx.set(next.ref, {done, count: (next.data()?.count || 0) + 1});
      if (old) {
        const {done, count} = old.data();
        if (count === 1) tx.delete(old.ref);
        else tx.set(old.ref, {done, count: count - 1});
      }
    }
    tx.set(reader, {version, group});
  });
  return {ok: true};
}

export async function getPlanStats({db, id, now = Date.now}) {
  const {days, publishedAt} = requirePlan(await getStatsPlan(db, id, now));
  const {docs} = await groups(db, id).get();
  const counts = new Map(days.map((d) => [d.id, 0]));
  let started = 0;
  let participating = 0;
  let completed = 0;
  // Match the reader's local progress rules after additions, removals and
  // reorders. A replacement day cannot inherit a removed day's completions.
  for (const doc of docs) {
    const {done, count} = doc.data();
    started += count;
    let matched = 0;
    for (const day of done) {
      if (!counts.has(day)) continue;
      matched++;
      counts.set(day, counts.get(day) + count);
    }
    if (matched) participating += count;
    if (matched === days.length) completed += count;
  }
  return {started, participating, completed, publishedAt,
    days: days.map(({id, title}) => ({id, title, completed: counts.get(id)}))};
}
