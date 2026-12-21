const api = "https://api.getclearstream.com/v1/";
const timezone = "America/Chicago";
const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit",
});
const actions = new Set(["add_to_list", "collect_data", "pushtopco",
  "autoresponse", "add_a_tag", "wait", "send_email"]);

function validDate(value) {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d\d-\d\d$/.test(value)) {
    return false;
  }
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value;
}

function boundary(value, expected) {
  if (typeof value !== "string" || !/(Z|[+-]\d\d:\d\d)$/.test(value)) {
    return false;
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return false;
  const p = Object.fromEntries(clock.formatToParts(date)
      .map(({type, value}) => [type, value]));
  return [p.year, p.month, p.day].join("-") + "T" +
    [p.hour, p.minute, p.second].join(":") === expected;
}

async function catalog(get) {
  const groups = new Map();
  const owners = new Map();
  for (let page = 1; page <= 20; page++) {
    const result = await get("keywords?limit=100&sort=name&page=" + page);
    const {data, pages, current_page: current} = result;
    const empty = page === 1 && pages === 0 && data?.length === 0;
    if (!Array.isArray(data) || current !== page ||
        !Number.isSafeInteger(pages) || (pages < page && !empty) ||
        (pages > page && !data.length)) {
      throw new Error("Invalid keyword pagination.");
    }
    for (const item of data) {
      if (item?.archived_at || typeof item?.name !== "string") continue;
      const keyword = item.name.trim().toUpperCase();
      if (!/^[A-Z0-9]+$/.test(keyword)) continue;
      const id = item.id;
      if (!Number.isSafeInteger(id) || id <= 0 ||
          (owners.has(id) && owners.get(id) !== keyword)) {
        throw new Error("Invalid keyword ID.");
      }
      owners.set(id, keyword);
      const group = groups.get(keyword) ||
        {keyword, ids: new Set(), steps: new Set()};
      groups.set(keyword, group);
      group.ids.add(id);
      if (!Array.isArray(item.workflow?.steps)) continue;
      for (const step of item.workflow.steps) {
        const type = step?.action?.type;
        if (actions.has(type)) group.steps.add(type);
      }
    }
    if (page >= pages) {
      return [...groups.values()].sort((a, b) =>
        a.keyword.localeCompare(b.keyword));
    }
  }
  throw new Error("Too many keyword pages.");
}

async function count(get, start, end, id, unique) {
  const path = "stats/keywords" + (id ? "/" + id : "");
  const filters = {start, end, unique_numbers: unique ? "1" : "0",
    include_charts: "0"};
  // As in Reporting, retry only rejected filters or an ignored interval.
  for (const flat of [false, true]) {
    const query = new URLSearchParams({timezone});
    for (const [key, value] of Object.entries(filters)) {
      query.set(flat ? key : "filter[" + key + "]", value);
    }
    const result = await get(path + "?" + query);
    if (result === null) continue; // HTTP 422
    const {meta, totals} = result;
    if (!meta?.start || !meta.end || meta.timezone !== timezone) return null;
    if (!boundary(meta.start, start + "T00:00:00") ||
        !boundary(meta.end, end + "T23:59:59")) continue;
    const value = totals?.uses?.count;
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  return null;
}

async function summarize(groups, metric) {
  // Account totals include all keywords. Never add distinct sender counts.
  const all = metric(null, false);
  const senders = metric(null, true);
  const rows = await Promise.all(groups.map(async ({keyword, ids, steps}) => {
    const keys = [...ids];
    const counts = keys.map((id) => metric(id, false));
    // Distinct keyword IDs can share a name on different church numbers.
    // Their senders may overlap, which aggregate statistics cannot resolve.
    const unique = keys.length === 1 ? await metric(keys[0], true) : null;
    const values = await Promise.all(counts);
    const sum = values.reduce((total, value) => total + value, 0);
    const uses = !values.includes(null) && Number.isSafeInteger(sum) ?
      sum : null;
    return {keyword, uses, unique, steps: [...steps]};
  }));
  const uses = await all;
  const unique = await senders;
  const partial = uses === null || unique === null ||
    rows.some((row) => row.uses === null || row.unique === null);
  return {rows, uses, unique, partial};
}

export function createSmsReader({apiKey, accountId, fetchImpl = fetch,
  now = Date.now}) {
  let cached;
  let expires = 0;
  let retryAt = 0;
  // Share the limit across concurrent requests for different date ranges.
  const lanes = Array(3).fill(Promise.resolve());

  async function get(path, deadline) {
    const remaining = deadline - now();
    if (remaining <= 0 || now() < retryAt) throw new Error("Try again later.");
    const key = apiKey().trim();
    if (!key || typeof accountId !== "string" ||
        !/^[1-9]\d*$/.test(accountId)) {
      throw new Error("Missing Clearstream configuration.");
    }
    const response = await fetchImpl(api + path, {
      method: "GET", redirect: "error",
      headers: {"X-Api-Key": key, "X-Account-Id": accountId},
      signal: AbortSignal.timeout(Math.min(5000, remaining)),
    });
    if (response.status === 429) retryAt = now() + 60000;
    if (response.status === 422) return null;
    if (!response.ok) throw new Error("Clearstream request failed.");
    return response.json();
  }

  return async ({start, end, fresh = false} = {}) => {
    const dated = start !== undefined || end !== undefined;
    if (dated && (!validDate(start) || !validDate(end) || start > end)) {
      throw new Error("Invalid Clearstream date range.");
    }
    const deadline = now() + 15000;
    const read = (path) => get(path, deadline);
    if (fresh || !cached || now() >= expires) {
      expires = now() + 120000;
      cached = catalog(read).then((groups) => ({groups, ranges: new Map()}))
          .catch(() => {
            cached = null;
            throw new Error("Clearstream keyword catalog unavailable.");
          });
    }
    const {groups, ranges} = await cached;
    if (!dated) {
      const rows = groups.map(({keyword, steps}) => ({
        keyword, steps: [...steps], uses: null, unique: null,
      }));
      return {rows, uses: null, unique: null, partial: false};
    }
    const key = start + "/" + end;
    let entry = ranges.get(key);
    if (!entry || now() >= entry.expires) {
      const metric = (id, unique) => {
        const task = lanes.shift().then(() => count(read, start, end, id,
            unique)).catch(() => null);
        lanes.push(task);
        return task;
      };
      entry = {expires, result: summarize(groups, metric)};
      if (ranges.size >= 12) ranges.delete(ranges.keys().next().value);
      ranges.set(key, entry);
    }
    const result = await entry.result;
    if (result.partial) {
      entry.expires = Math.min(entry.expires, now() + 30000);
    }
    return structuredClone(result);
  };
}
