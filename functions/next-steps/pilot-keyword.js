const textsEndpoint = "https://api.getclearstream.com/v1/texts";
const invalid = () => new Error("Invalid pilot lookup configuration.");
const unexpected = () => new Error("Unexpected Clearstream text history.");
const zoned = /^(\d{4}-\d\d-\d\d)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d/;
const offset = /(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
const timestamp = new RegExp(zoned.source + offset.source);
const mobile = /^\+[1-9]\d{6,14}$/;
const shortcode = /^\d{5,6}$/;

function millis(value) {
  if (value instanceof Date) return value.getTime();
  if (Number.isSafeInteger(value)) return new Date(value).getTime();
  const match = typeof value === "string" && timestamp.exec(value);
  if (!match) return NaN;
  const day = new Date(match[1]);
  if (!Number.isFinite(day.getTime()) ||
      day.toISOString().slice(0, 10) !== match[1]) return NaN;
  return Date.parse(value);
}

function numericId(value) {
  if (Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof value === "string" && /^[1-9]\d*$/.test(value)) return value;
  return null;
}

// https://api-docs.clearstream.io/#view-all-texts
export async function findPilotKeywordUse({apiKey, accountId, mobileNumber,
  accountNumber, keyword = "next", after, before, fetchImpl = fetch}) {
  const start = millis(after);
  const end = millis(before);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end ||
      typeof apiKey !== "string" || !apiKey.trim() ||
      typeof mobileNumber !== "string" || !mobile.test(mobileNumber) ||
      typeof accountNumber !== "string" ||
      !(mobile.test(accountNumber) || shortcode.test(accountNumber)) ||
      typeof keyword !== "string" || !keyword.trim()) throw invalid();
  const headers = {"X-Api-Key": apiKey};
  if (accountId != null && accountId !== "") {
    if (!numericId(accountId)) throw invalid();
    headers["X-Account-Id"] = String(accountId);
  }
  const selected = keyword.trim().toUpperCase();
  const url = new URL(textsEndpoint);
  url.searchParams.set("filter[direction]", "IN");
  url.searchParams.set("filter[mobile_number]", mobileNumber);
  url.searchParams.set("limit", "100");
  const cursors = new Set();
  let lastTime = Infinity;
  let newest = null;
  let linkedPerson = null;
  for (;;) {
    let page;
    try {
      const response = await fetchImpl(url.href, {
        method: "GET", headers, redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw unexpected();
      page = await response.json();
    } catch {
      throw new Error("Clearstream pilot text lookup failed.");
    }
    const next = page?.meta?.next_cursor;
    if (!Array.isArray(page?.data) || (next !== null &&
        (typeof next !== "string" || !next.trim() ||
        !page.data.length || cursors.has(next)))) throw unexpected();
    for (const text of page.data) {
      // An unfiltered response must never lead to paging churchwide history.
      if (text?.direction !== "IN" ||
          text.contact?.mobile_number !== mobileNumber) throw unexpected();
      const at = typeof text.created_at === "string" && millis(text.created_at);
      if (!Number.isFinite(at) || at > lastTime ||
          typeof text.number !== "string") throw unexpected();
      lastTime = at;
      if (at < start || at >= end || text.number !== accountNumber ||
          typeof text.text !== "string" ||
          text.text.toUpperCase() !== selected) continue;
      const rawId = text.contact.pco_person_id;
      const personId = numericId(rawId);
      if (rawId != null && (!personId ||
          (linkedPerson && personId !== linkedPerson))) throw unexpected();
      if (personId) linkedPerson = personId;
      if (!newest) {
        newest = {mobileNumber, accountNumber, keyword: selected,
          occurredAt: new Date(at).toISOString()};
      }
    }
    if (next === null || lastTime < start) {
      if (newest && linkedPerson) newest.pcoPersonId = linkedPerson;
      return newest;
    }
    cursors.add(next);
    url.searchParams.set("cursor", next);
  }
}
