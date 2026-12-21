import {newsletterConfigured, validId} from "../social-optin/config.js";
import {InputError, safeDestination, validateMessage}
  from "./keyword-workflows.js";
import {setupNativeKeyword} from "./native-keyword.js";
import {setupSermonText} from "./sermon-text.js";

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

async function savedReply(db, env, keyword, revision, uploads) {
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
  if (url !== saved.url) {
    throw new InputError(400, "Save a supported reply before setting up SMS.");
  }
  if (saved.kind === "sermon" && uploads) {
    const videoId = new URL(url).searchParams.get("v");
    const [verified] = await uploads([{videoId}]);
    if (!verified || verified.videoId !== videoId) {
      throw new InputError(400, "Choose a public CrossPointe upload.");
    }
  }
  let text = "Here is your CrossPointe link: " + url;
  if (saved.kind === "message" || saved.kind === "link") {
    const message = validateMessage(saved.message, url);
    text = url ? message + " " + url : message;
  }
  if (text.length > 320) {
    throw new InputError(400, "Use up to 320 characters including the link.");
  }
  return text;
}

export function createKeywordSetup({db, authorize, env = process.env,
  apiKey, fetchImpl = fetch, latest, uploads = async () => []}) {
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
      const text = sermon ? null : await savedReply(db, env, keyword, revision);
      const accountId = env.REPORTING_CLEARSTREAM_ACCOUNT_ID;
      const key = apiKey().trim();
      if (!key || !validId(accountId)) {
        throw new Error("Clearstream unavailable.");
      }

      const ref = db.collection("centralKeywordSmsSetups").doc(keyword);
      const beforeCreate = async () => {
        // Recheck after the provider reads. Keep the reservation across
        // crashes, timeouts and failed verification. Never retry a POST.
        if (!sermon &&
            await savedReply(db, env, keyword, revision, uploads) !== text) {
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
      };

      const options = {apiKey: key, accountId, fetchImpl, beforeCreate,
        apply: true};
      const result = sermon ?
        await setupSermonText({...options, latest}) :
        await setupNativeKeyword({...options, keyword, text});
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
