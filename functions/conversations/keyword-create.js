import {readWorkflowCatalog} from "../next-steps/catalog.js";
import {newsletterConfigured, validId} from "../social-optin/config.js";
import {InputError, safeDestination} from "./keyword-workflows.js";
import {setupSermonText} from "./sermon-text.js";

const api = "https://api.getclearstream.com/v1/";
const number = "+14053744740";
const header = "CrossPointe Church";

function validate(body) {
  const {action, keyword, revision, confirm} = body || {};
  if (action !== "createSms" || typeof keyword !== "string" ||
      !/^[A-Z][A-Z0-9]{3,23}$/.test(keyword) || confirm !== keyword ||
      !Number.isSafeInteger(revision) ||
      (keyword === "SERMON" ? revision !== 0 : revision < 1) ||
      Object.keys(body).length !== 4) {
    throw new InputError(400, "Confirm the exact SMS keyword.");
  }
  return {keyword, revision};
}

async function destination(db, env, keyword, revision) {
  const doc = await db.collection("centralSocialWorkflows").doc(keyword).get();
  const saved = doc.data();
  if (saved?.keyword !== keyword || saved.revision !== revision) {
    throw new InputError(409, "Workflow changed. Refresh before setup.");
  }
  if (saved.kind === "workflow") {
    throw new InputError(400, "Workflow enrollment is separate from SMS.");
  }
  if (saved.kind === "newsletter" && !newsletterConfigured(env)) {
    throw new InputError(400, "Newsletter signup is not enabled.");
  }
  const url = safeDestination(saved);
  if (!url || url !== saved.url) {
    throw new InputError(400, "Save a supported link before setting up SMS.");
  }
  return url;
}

// Both paths must inspect a fresh complete catalog and exactly one default
// texting number. A catalog suitable for display may omit malformed entries.
async function checkedRead(fetchImpl, url, init) {
  const response = await fetchImpl(url, {...init, cache: "no-store"});
  if (!response.ok || (!url.startsWith(api + "keywords?") &&
      url !== api + "numbers")) return response;
  const body = await response.json();
  const entries = body?.data;
  if (!Array.isArray(entries)) throw new Error("Missing Clearstream data.");
  if (url === api + "numbers") {
    const defaults = entries.filter((n) => n.default === true);
    const [item] = defaults;
    if (defaults.length !== 1 || item.number !== number ||
        item.type !== "longcode" || item.can_send_texts !== true ||
        (body.pages != null && body.pages !== 1)) {
      throw new Error("Unverified church number.");
    }
  } else if (entries.some((entry) => typeof entry?.name !== "string" ||
      !entry.name.trim() || entry.archived_at)) {
    throw new Error("Incomplete active keyword catalog.");
  }
  return {ok: true, json: async () => body};
}

async function setupLink({keyword, url, apiKey, accountId, fetchImpl}) {
  const {keywords} = await readWorkflowCatalog("keywords",
      {apiKey, accountId, fetchImpl});
  if (keywords.some((item) => item.keyword === keyword)) {
    return {status: "already-exists"};
  }
  const headers = {"X-Api-Key": apiKey, "X-Account-Id": accountId};
  const get = (path) => fetchImpl(api + path, {method: "GET", headers,
    redirect: "error", signal: AbortSignal.timeout(10000)});
  if (!(await get("numbers")).ok) throw new Error("Number unavailable.");
  const text = "Here is your CrossPointe link: " + url;
  const result = await fetchImpl(api + "keywords", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10000),
    headers: {...headers, "Content-Type": "application/json"},
    body: JSON.stringify({name: keyword, number, enable_opt_in: 0,
      enable_autoresponse: 1, autoresponse_header: header,
      autoresponse_body: text, autoresponse_setting: "ALWAYS"}),
  });
  if (!result.ok) throw new Error("Unconfirmed create.");
  const id = (await result.json())?.data?.id;
  if (!Number.isSafeInteger(id) || id < 1) return {status: "verify-manually"};
  const check = await get("keywords/" + id);
  if (!check.ok) return {status: "verify-manually"};
  const item = (await check.json())?.data;
  const steps = item?.workflow?.steps;
  const action = steps?.[0]?.action;
  const verified = item?.name?.toUpperCase() === keyword &&
    (item.id == null || item.id === id) && !item.archived_at &&
    (item.longcode || item.number || item.shortcode) === number &&
    item.opt_in?.enabled === false && item.workflow?.header === header &&
    Array.isArray(steps) && steps.length === 1 &&
    action?.type === "autoresponse" && action.text === text &&
    (action.setting || item.autoresponse?.setting) === "ALWAYS";
  return {status: verified ? "verified" : "verify-manually"};
}

export function createKeywordSetup({db, authorize, env = process.env,
  apiKey, fetchImpl = fetch, latest}) {
  return async (req, res) => {
    res.set("Cache-Control", "private, no-store");
    let reserved = false;
    let conflict = false;
    try {
      if (req.method !== "POST") throw new InputError(405, "Use POST.");
      if (env.KEYWORD_SMS_CREATION !== "true" ||
          await authorize(req) !== true) {
        throw new InputError(403, "SMS setup is unavailable.");
      }
      const {keyword, revision} = validate(req.body);
      const sermon = keyword === "SERMON";
      const url = sermon ? null : await destination(db, env, keyword, revision);
      const accountId = env.REPORTING_CLEARSTREAM_ACCOUNT_ID;
      const key = apiKey().trim();
      if (!key || !validId(accountId)) {
        throw new Error("Clearstream unavailable.");
      }

      const ref = db.collection("centralKeywordSmsSetups").doc(keyword);
      const request = async (endpoint, init) => {
        if (init.method === "GET") {
          return checkedRead(fetchImpl, endpoint, init);
        }
        if (reserved || init.method !== "POST" ||
            endpoint !== api + "keywords") {
          throw new Error("Unexpected request.");
        }
        // Recheck after the provider reads. Keep the reservation across
        // crashes, timeouts and failed verification. Never retry a POST.
        if (!sermon &&
            await destination(db, env, keyword, revision) !== url) {
          throw new InputError(409, "Workflow changed. Refresh before setup.");
        }
        try {
          await ref.create({keyword, revision, status: "review",
            createdAt: new Date()});
        } catch (error) {
          if (error.code !== 6 && error.code !== "already-exists") throw error;
          conflict = true;
          throw error;
        }
        reserved = true;
        return fetchImpl(endpoint, init);
      };

      const options = {apiKey: key, accountId, fetchImpl: request};
      const result = sermon ?
        await setupSermonText({...options, latest, apply: true}) :
        await setupLink({...options, keyword, url});
      if (result.status === "already-exists") {
        return res.status(409).json({status: result.status,
          error: "This keyword already exists in Clearstream."});
      }
      if (result.status !== "verified") throw new Error("Review required.");
      await ref.update({status: "verified", verifiedAt: new Date()});
      return res.json({status: "verified", keyword});
    } catch (error) {
      if (reserved || conflict) {
        return res.status(conflict ? 409 : 503).json({
          status: "verify-manually",
          error: "Check this keyword in Clearstream. Do not retry setup.",
        });
      }
      if (error instanceof InputError) {
        return res.status(error.status).json({error: error.message});
      }
      if (error?.status === 401 || error?.status === 403) {
        return res.status(error.status).json({
          error: "SMS setup requires Central administrator access.",
        });
      }
      return res.status(503).json({
        error: "Could not verify SMS setup. Check Clearstream.",
      });
    }
  };
}
