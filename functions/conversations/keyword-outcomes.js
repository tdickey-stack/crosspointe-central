// The signup page accepts arbitrary source labels. Only report its two
// defaults and keywords saved for the same topic (including paused routes).
// These labels cannot establish which post or channel brought someone here.
async function signupSources(db) {
  const {docs} = await db.collection("centralSocialWorkflows")
      .where("kind", "in", ["next", "newsletter"])
      .select("keyword", "kind").limit(501).get();
  if (docs.length > 500) return null;
  const next = new Set(["NEXT"]);
  const newsletter = new Set(["NEWSLETTER"]);
  for (const doc of docs) {
    const {keyword, kind} = doc.data();
    if (keyword !== doc.id || typeof keyword !== "string" ||
        !/^[A-Z][A-Z0-9_]{1,23}$/.test(keyword) ||
        keyword === "SERMON" || keyword === "READ") {
      continue;
    }
    if (kind === "next") next.add(keyword);
    if (kind === "newsletter") newsletter.add(keyword);
  }
  return {next, newsletter};
}

async function retained(db, collection, time, from, until, ...fields) {
  const {docs} = await db.collection(collection)
      .where(time, ">=", from).where(time, "<", until)
      .select("source", "version", ...fields).limit(5001).get();
  // Never present a truncated query as an exact count.
  return docs.length > 5000 ? null : docs.map((doc) => doc.data());
}

function total(rows, field) {
  if (rows.some((row) => row[field] === null)) return null;
  return rows.reduce((sum, row) => sum + row[field], 0);
}

export async function keywordOutcomes(db, {from, until}) {
  // Next Steps currently records pilot recipients only. Its stored matches
  // cannot establish churchwide form completions, even after a mode change.
  const sources = await signupSources(db).catch(() => null);
  if (!sources) {
    return {rows: [], forms: null, emails: null, smsRequests: null,
      partial: true};
  }
  const {next, newsletter} = sources;
  const [consents, requests] = await Promise.all([
    retained(db, "centralSocialEmailConsents", "confirmedAt", from, until,
        "topic", "status", "smsConsent").catch(() => null),
    retained(db, "centralSocialSmsRequests", "requestedAt", from, until)
        .catch(() => null),
  ]);
  const counts = new Map();
  for (const keyword of new Set([...next, ...newsletter])) {
    counts.set(keyword, {keyword, forms: null, emails: consents ? 0 : null,
      smsRequests: (!requests && next.has(keyword)) ||
        (!consents && newsletter.has(keyword)) ? null : 0});
  }

  // These are guest requests, irrespective of provider response. NEXT
  // retains only the latest per mobile. Newsletter retains the choice per
  // confirmed email and it becomes actionable at confirmation time.
  for (const {version, source} of requests || []) {
    if (version !== "next-v1" || !next.has(source)) continue;
    const row = counts.get(source);
    if (row.smsRequests !== null) row.smsRequests++;
  }
  for (const consent of consents || []) {
    const {source, status, topic, version, smsConsent} = consent;
    if (status !== "confirmed") continue;
    const isNewsletter = topic === "newsletter" && version === "newsletter-v1";
    const isNext = (topic === undefined || topic === "next") &&
      version === "next-v1";
    if (!(isNewsletter && newsletter.has(source)) &&
        !(isNext && next.has(source))) continue;
    const row = counts.get(source);
    row.emails++;
    if (isNewsletter && smsConsent === true && row.smsRequests !== null) {
      row.smsRequests++;
    }
  }
  const rows = [...counts.values()].sort((a, b) =>
    a.keyword.localeCompare(b.keyword));
  return {rows, forms: null, emails: total(rows, "emails"),
    smsRequests: total(rows, "smsRequests"), partial: !consents || !requests};
}
