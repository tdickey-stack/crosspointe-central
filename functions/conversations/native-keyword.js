import {createHash} from "node:crypto";
import {InputError} from "./keyword-workflows.js";
import {validId} from "../social-optin/config.js";

const api = "https://api.getclearstream.com/v1/";
const churchNumber = "+14053744740";
const restrictions = ["send_only_first_use", "send_only_multiple_use",
  "send_only_new_subscriber", "send_only_existing_subscriber"];

export function nativeReply(keyword, text) {
  return {name: keyword, enable_opt_in: 0, enable_autoresponse: 1,
    autoresponse_header: "CrossPointe Church", autoresponse_body: text,
    autoresponse_setting: "ALWAYS"};
}

// A picker can ignore malformed rows. Proving a name is free requires a
// complete, consistent catalog across every number on the church account.
async function keywordCatalog(get) {
  const seen = new Set();
  let pages;
  let total;
  const rows = [];
  for (let page = 1; page <= 20; page++) {
    const result = await get("keywords?limit=100&sort=name&page=" + page);
    if (page === 1) {
      pages = result.pages;
      total = result.total;
    }
    const {data} = result;
    if (!Array.isArray(data) || data.length > 100 ||
        (result.limit !== undefined && (!Number.isSafeInteger(result.limit) ||
        result.limit < 1 || data.length > result.limit)) ||
        result.current_page !== page || result.pages !== pages ||
        !Number.isSafeInteger(pages) || pages < 0 ||
        (pages === 0 && data.length) || (pages > 1 && !data.length) ||
        !Number.isSafeInteger(total) || total < 0 ||
        result.total !== total || result.count !== data.length) {
      throw new Error("Incomplete keyword catalog.");
    }
    for (const item of data) {
      if (!Number.isSafeInteger(item?.id) || item.id < 1 ||
          seen.has(item.id) || item.archived_at ||
          typeof item.name !== "string" || !/^[a-z0-9]+$/i.test(item.name)) {
        throw new Error("Invalid keyword catalog.");
      }
      seen.add(item.id);
      rows.push(item);
    }
    if (page >= pages && seen.size === total) return rows;
    if (page >= pages || seen.size >= total) break;
  }
  throw new Error("Incomplete keyword catalog.");
}

function unconditional(item, step) {
  const action = step.action;
  const constraints = [item.opt_in.lists, item.lists, step.conditions,
    action.conditions].filter((v) => v != null);
  if (constraints.some((list) => !Array.isArray(list) || list.length) ||
      step.condition != null || action.condition != null ||
      (step.should_pause !== undefined && step.should_pause !== false) ||
      Object.entries(action).some(([key, value]) =>
        key.startsWith("send_only_") && value != null)) return false;
  const settings = [action.setting, item.autoresponse?.setting]
      .filter((value) => value != null);
  if (settings.length) return settings.every((value) => value === "ALWAYS");
  // Native workflow responses can omit the legacy setting. Require the
  // complete explicit unrestricted form, never infer it from absent flags.
  return step.should_pause === false && Array.isArray(item.opt_in.lists) &&
    restrictions.every((key) => action[key] === null);
}

function verified(item, id, reply) {
  const steps = item?.workflow?.steps;
  const action = steps?.[0]?.action;
  return item?.name?.toUpperCase() === reply.name &&
    (item.id == null || item.id === id) && !item.archived_at &&
    (item.longcode || item.number || item.shortcode) === churchNumber &&
    item.opt_in?.enabled === false &&
    item.workflow?.header === reply.autoresponse_header &&
    Array.isArray(steps) && steps.length === 1 &&
    action?.type === "autoresponse" &&
    action.text === reply.autoresponse_body &&
    unconditional(item, steps[0]);
}

export async function setupNativeKeyword({apiKey, accountId, keyword, text,
  fetchImpl = fetch, apply = false, beforeCreate}) {
  const {get, headers} = keywordClient(apiKey, accountId, fetchImpl);
  if ((await keywordCatalog(get)).some((item) =>
    item.name.toUpperCase() === keyword)) return {status: "already-exists"};
  const numbers = await get("numbers");
  const defaults = numbers.data.filter((n) => n.default === true);
  const [item] = defaults;
  if (defaults.length !== 1 || item.number !== churchNumber ||
      (numbers.total != null && numbers.total !== numbers.data.length) ||
      item.type !== "longcode" || item.can_send_texts !== true ||
      (numbers.pages != null && numbers.pages !== 1)) {
    throw new Error("Unverified church number.");
  }

  const reply = nativeReply(keyword, text);
  if (apply !== true) return {status: "available", reply};
  await beforeCreate();
  // Issue only one create. A timeout or mismatched readback needs review.
  try {
    const result = await fetchImpl(api + "keywords", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: {...headers, "Content-Type": "application/json"},
      body: JSON.stringify({...reply, number: churchNumber}),
    });
    if (result.ok) {
      const id = (await result.json())?.data?.id;
      if (Number.isSafeInteger(id) && id > 0 &&
          verified((await get("keywords/" + id))?.data, id, reply)) {
        return {status: "verified", id};
      }
    }
  } catch {
    return {status: "verify-manually"};
  }
  return {status: "verify-manually"};
}

// The review token covers the provider configuration, not mutable statistics.
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort()
        .filter((key) => !["stats", "statistics", "analytics"].includes(key))
        .map((key) => [key, canonical(value[key])]));
  }
  return value;
}

function reviewed(item, id, keyword, accountId) {
  const number = item?.longcode || item?.number || item?.shortcode;
  if (item?.id !== id || typeof item.name !== "string" ||
      item.name.toUpperCase() !== keyword || item.archived_at ||
      typeof number !== "string" || !number ||
      typeof item.opt_in?.enabled !== "boolean" ||
      !Array.isArray(item.workflow?.steps)) {
    throw new InputError(409, "Keyword details changed. Review again.");
  }
  const known = new Set(["autoresponse", "wait", "add_to_list",
    "remove_from_list", "add_tag", "remove_tag", "planning_center",
    "collect_data", "pushtopco", "add_a_tag", "send_email"]);
  const steps = item.workflow.steps.map((step) => {
    const type = step?.action?.type;
    return known.has(type) ? type : "other";
  });
  const version = createHash("sha256").update(JSON.stringify(canonical({
    accountId, item,
  }))).digest("base64url");
  return {id, number, steps, optIn: item.opt_in.enabled, version};
}

function keywordClient(apiKey, accountId, fetchImpl) {
  if (!validId(accountId) || typeof apiKey !== "string" || !apiKey.trim()) {
    throw new Error("Missing Clearstream configuration.");
  }
  const headers = {"X-Api-Key": apiKey.trim(), "X-Account-Id": accountId};
  async function get(path) {
    const response = await fetchImpl(api + path, {method: "GET", headers,
      cache: "no-store", redirect: "error",
      signal: AbortSignal.timeout(10000)});
    if (response.status === 404) {
      throw new InputError(409, "Keyword details changed. Review again.");
    }
    if (!response.ok) throw new Error("Clearstream lookup unavailable.");
    return response.json();
  }
  return {get, headers};
}

function validKeyword(keyword) {
  return typeof keyword === "string" && /^[A-Z0-9]{1,64}$/.test(keyword);
}

export async function reviewSmsDelete({apiKey, accountId, keyword,
  fetchImpl = fetch}) {
  if (!validKeyword(keyword)) throw new InputError(400, "Invalid keyword.");
  const {get} = keywordClient(apiKey, accountId, fetchImpl);
  const catalog = await keywordCatalog(get);
  const matches = catalog.filter((item) => item.name.toUpperCase() === keyword);
  return Promise.all(matches.map(async ({id}) => reviewed(
      (await get("keywords/" + id))?.data, id, keyword, accountId)));
}

export async function deleteNativeKeyword({apiKey, accountId, keyword,
  fetchImpl = fetch, id, number, version, beforeDelete}) {
  if (!validKeyword(keyword) || !Number.isSafeInteger(id) || id < 1 ||
      typeof number !== "string" || !number || typeof version !== "string" ||
      !/^[\w-]{43}$/.test(version) || typeof beforeDelete !== "function") {
    throw new InputError(400, "Invalid keyword deletion request.");
  }
  const {get, headers} = keywordClient(apiKey, accountId, fetchImpl);
  async function checkSelection() {
    const current = reviewed((await get("keywords/" + id))?.data,
        id, keyword, accountId);
    if (current.number !== number || current.version !== version) {
      throw new InputError(409, "Keyword details changed. Review again.");
    }
  }
  await checkSelection();
  const cancel = await beforeDelete();
  try {
    // Re-read after the permission and storage round trips. Only a failure
    // before attempting DELETE can safely release this reservation.
    await checkSelection();
  } catch (error) {
    if (cancel) await cancel();
    throw error;
  }
  try {
    const response = await fetchImpl(api + "keywords/" + id, {
      method: "DELETE", headers, redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (response.ok) {
      const result = await response.json();
      if (result?.deleted === true && typeof result.name === "string" &&
          result.name.toUpperCase() === keyword) return {status: "deleted"};
    }
  } catch {
    // A timeout can occur after the provider accepted the request.
  }
  return {status: "verify-manually"};
}
