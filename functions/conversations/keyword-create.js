import {newsletterConfigured, validId} from "../social-optin/config.js";
import {InputError, safeDestination, validateMessage}
  from "./keyword-workflows.js";
import {setupNativeKeyword} from "./native-keyword.js";
import {smsReply} from "./sms-reply.js";
import {setupSermonText} from "./sermon-text.js";

function validate(body) {
  const {action, keyword, revision, confirm, shortenLink} = body || {};
  if (action !== "createSms" || typeof keyword !== "string" ||
      !/^[A-Z][A-Z0-9]{3,23}$/.test(keyword) || confirm !== keyword ||
      !Number.isSafeInteger(revision) ||
      (keyword === "SERMON" ? revision !== 0 : revision < 1) ||
      (shortenLink !== undefined && (typeof shortenLink !== "boolean" ||
        keyword === "SERMON")) ||
      Object.keys(body).length !== (shortenLink === undefined ? 4 : 5)) {
    throw new InputError(400, "Confirm the exact SMS keyword.");
  }
  return {keyword, revision, shortenLink};
}

async function savedReply(db, env, setup, uploads) {
  const {keyword, revision, shortenLink} = setup;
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
  // Older editors confirmed generic copy for these actions. Require a new
  // preview before publishing their saved message to a live keyword.
  if (url && saved.kind !== "link" && shortenLink === undefined) {
    throw new InputError(409, "Refresh and review the SMS reply again.");
  }
  const message = validateMessage(saved.message, url);
  const reply = smsReply({keyword, message, url, shortenLink: !!shortenLink});
  if (reply.text.length > 320) {
    throw new InputError(400, "Use up to 320 characters including the link.");
  }
  return reply;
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
      const setup = validate(req.body);
      const {keyword, revision} = setup;
      const sermon = keyword === "SERMON";
      const reply = sermon ? null : await savedReply(db, env, setup);
      const accountId = env.REPORTING_CLEARSTREAM_ACCOUNT_ID;
      const key = apiKey().trim();
      if (!key || !validId(accountId)) {
        throw new Error("Clearstream unavailable.");
      }

      const ref = db.collection("centralKeywordSmsSetups").doc(keyword);
      const beforeCreate = async () => {
        // Recheck after the provider reads. Keep the reservation across
        // crashes, timeouts and failed verification. Never retry a POST.
        if (!sermon) {
          const current = await savedReply(db, env, setup, uploads);
          if (current.text !== reply.text || current.url !== reply.url) {
            throw new InputError(409,
                "Workflow changed. Refresh before setup.");
          }
        }
        try {
          await ref.create({keyword, revision, status: "review",
            // Pin the original URL in the same create-only reservation.
            // A timeout may still mean Clearstream issued this link.
            ...(reply?.shortened ? {shortDestination: reply.url} : {}),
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
        await setupNativeKeyword({...options, keyword, text: reply.text});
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
