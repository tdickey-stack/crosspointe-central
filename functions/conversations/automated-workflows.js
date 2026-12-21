import {validId} from "../social-optin/config.js";

const api = "https://api.getclearstream.com/v1/";

function email(value) {
  if (typeof value !== "string" || value.length > 254 ||
      !/^[\x20-\x7e]+$/.test(value)) return null;
  const address = value.trim().toLowerCase();
  const [local, domain, extra] = address.split("@");
  if (extra !== undefined || !domain || local.length > 64 ||
      !/^[a-z0-9_+%'-]+(?:\.[a-z0-9_+%'-]+)*$/.test(local)) return null;
  const parts = domain.split(".");
  if (parts.length < 2 || !/^[a-z]{2,63}$/.test(parts.at(-1))) return null;
  return parts.every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
      .test(part)) ? address : null;
}

function validContact(mobile, address) {
  return typeof mobile === "string" &&
    /^\+1\d{10}$|^\+[2-9]\d{6,14}$/.test(mobile) && !!email(address);
}

// https://api-docs.clearstream.io/#view-all-automated-workflows
async function catalog(get) {
  const workflows = new Map();
  let pages;
  let total;
  for (let page = 1; page <= 20; page++) {
    const body = await get("workflows?limit=100&page=" + page);
    if (page === 1) {
      pages = body.pages;
      total = body.total;
    }
    const {data} = body;
    if (!Array.isArray(data) || data.length > 100 ||
        !Number.isSafeInteger(pages) || pages < 0 ||
        body.current_page !== page || body.pages !== pages ||
        body.total !== total || (pages === 0 && data.length) ||
        (pages > 1 && !data.length) ||
        (body.count !== undefined && body.count !== data.length)) {
      throw new Error("Invalid workflow pagination.");
    }
    for (const item of data) {
      const id = item?.id;
      const name = item?.name;
      if (!Number.isSafeInteger(id) || id < 1 || workflows.has(id) ||
          typeof name !== "string" || !name.trim() ||
          /[<>\p{Cc}\p{Cf}]|\S+@\S+|\+\d{7,}/u.test(name)) {
        throw new Error("Invalid workflow.");
      }
      workflows.set(id, {id: String(id), name: name.trim()});
    }
    if (page >= pages) {
      if (total !== undefined && total !== workflows.size) {
        throw new Error("Incomplete workflow catalog.");
      }
      return [...workflows.values()].sort((a, b) =>
        a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    }
  }
  throw new Error("Incomplete workflow catalog.");
}

// https://api-docs.clearstream.io/#view-a-subscriber
async function subscriberMatches(get, mobile, address) {
  const {data} = await get("subscribers/" + mobile);
  return data?.mobile_number === mobile && data.status === "ACTIVE" &&
    data.email_status === "ACTIVE" && email(data.email) === email(address) &&
    data.opted_out_at == null && data.deleted_at == null;
}

export function createAutomatedWorkflows({apiKey, accountId, fetchImpl = fetch,
  env = process.env}) {
  function client() {
    const key = apiKey().trim();
    if (!key || !validId(accountId)) throw new Error("Invalid configuration.");
    const headers = {"X-Api-Key": key, "X-Account-Id": accountId};
    const get = async (path) => {
      const response = await fetchImpl(api + path, {
        method: "GET", headers, redirect: "error", cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });
      if (response.status === 404 && path.startsWith("subscribers/")) {
        return {data: null};
      }
      if (!response.ok) throw new Error("Clearstream unavailable.");
      return response.json();
    };
    return {headers, get};
  }

  async function list() {
    try {
      return await catalog(client().get);
    } catch {
      throw new Error("Clearstream automated workflows unavailable.");
    }
  }

  async function matches({mobile, address} = {}) {
    if (env.KEYWORD_WORKFLOW_ENROLLMENT !== "true" ||
        !validContact(mobile, address)) return false;
    try {
      return await subscriberMatches(client().get, mobile, address);
    } catch {
      return false;
    }
  }

  async function enroll({workflowId, mobile, address, confirmed} = {}) {
    if (env.KEYWORD_WORKFLOW_ENROLLMENT !== "true") return {status: "disabled"};
    if (confirmed !== true) return {status: "unconfirmed"};
    if (!validId(workflowId) || !validContact(mobile, address)) {
      return {status: "unavailable"};
    }
    let headers;
    try {
      const provider = client();
      const workflows = await catalog(provider.get);
      if (!workflows.some((entry) => entry.id === workflowId)) {
        return {status: "unavailable"};
      }
      // Never rely on the lookup that preceded the confirmation email.
      if (!await subscriberMatches(provider.get, mobile, address)) {
        return {status: "unconfirmed"};
      }
      headers = provider.headers;
    } catch {
      return {status: "unavailable"};
    }

    // https://api-docs.clearstream.io/#add-subscriber-to-an-automated-workflow
    // An ambiguous POST must never be replayed automatically.
    try {
      const response = await fetchImpl(api + "workflows/" + workflowId +
          "/subscribers", {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
        headers: {...headers, "Content-Type": "application/json"},
        body: JSON.stringify({mobile_number: mobile, prevent_repeats: true}),
      });
      if (response.status === 204) return {status: "enrolled"};
    } catch {
      return {status: "unknown"};
    }
    return {status: "unknown"};
  }

  return {list, matches, enroll};
}
