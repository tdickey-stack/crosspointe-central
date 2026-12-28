// Crossway limits apply across all function instances sharing the key.
// Keep aggregate time buckets only, never user, reference or text data.
// Count a partial oldest bucket in full so rounding never admits extra calls.
const limits = [
  {field: "minute", seconds: 60, width: 1, cap: 60},
  {field: "hour", seconds: 3600, width: 60, cap: 1000},
  {field: "day", seconds: 86400, width: 900, cap: 5000},
];

export function reserveWindow(state, nowMs) {
  const next = {};
  for (const {field, seconds, width, cap} of limits) {
    const first = Math.floor((nowMs / 1000 - seconds) / width);
    const current = Math.floor(nowMs / 1000 / width);
    const buckets = (state[field] || []).filter(({at}) => at >= first);
    if (buckets.reduce((sum, entry) => sum + entry.count, 0) >= cap) {
      return null;
    }
    const previous = buckets.find(({at}) => at === current);
    next[field] = buckets.filter(({at}) => at !== current);
    next[field].push({at: current, count: (previous?.count || 0) + 1});
  }
  return next;
}

export function reserveEsvRequest(db) {
  const doc = db.doc("centralProviderLimits/crossway");
  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(doc);
    const next = reserveWindow(snapshot.data() || {}, Date.now());
    if (!next) return false;
    tx.set(doc, next);
    return true;
  });
}
