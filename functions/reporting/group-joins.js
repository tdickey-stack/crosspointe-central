/* eslint-disable require-jsdoc */
import {createHmac, randomBytes} from "node:crypto";

// Keep the ever-seen set outside reporting observations. The random key and
// keyed identifiers stay server-side. No names or roster histories are needed.
export async function recordGroupJoins({firestore, scopeKey, date, people,
  loadFormer}) {
  const ref = firestore.collection("centralReportingGroupHistory")
      .doc(scopeKey);
  const initial = await ref.get();
  const former = initial.exists ? [] : await loadFormer();
  return firestore.runTransaction(async (tx) => {
    const prior = (await tx.get(ref)).data();
    if (prior?.date > date) return null;
    const key = prior?.key ?? randomBytes(32).toString("hex");
    const token = (id) => createHmac("sha256", key).update(id)
        .digest("base64url");
    const seen = new Set(prior?.seen ?? former.map(token));
    const previousSize = seen.size;
    for (const person of people) seen.add(token(person));
    // Retry-safe even if a job stopped after this write, before the snapshot.
    const baseline = prior?.baseline ?? date;
    const added = baseline === date ? 0 : seen.size - previousSize +
      (prior?.date === date ? prior.added : 0);
    tx.set(ref, {key, baseline, date, seen: [...seen], added});
    return baseline === date ? null : added;
  });
}
