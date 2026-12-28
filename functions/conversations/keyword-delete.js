import {InputError} from "./keyword-workflows.js";
import {deleteNativeKeyword, reviewSmsDelete} from "./native-keyword.js";

// Called only after the setup endpoint has checked the SMS admin permission.
export async function handleSmsDelete({db, req, res, apiKey, accountId,
  authorize, fetchImpl}) {
  const {action, keyword, id, number, version, confirm} = req.body;
  const review = action === "reviewSmsDelete";
  if (typeof keyword !== "string" || !/^[A-Z0-9]{1,64}$/.test(keyword) ||
      Object.keys(req.body).length !== (review ? 2 : 6) ||
      (!review && (action !== "deleteSms" || confirm !== keyword))) {
    throw new InputError(400, "Check the Clearstream keyword and confirm.");
  }
  const provider = {keyword, apiKey: apiKey().trim(), accountId, fetchImpl};
  if (review) {
    const choices = await reviewSmsDelete(provider);
    if (!choices.length) {
      throw new InputError(409, "Keyword unavailable. Refresh the directory.");
    }
    return res.json({keyword, choices});
  }
  const setup = db.collection("centralKeywordSmsSetups").doc(keyword);
  let receipt;
  const beforeDelete = async () => {
    if (await authorize(req) !== true) {
      throw new InputError(403, "Clearstream administrator access required.");
    }
    // Lock by account and provider ID so a retry cannot delete twice.
    const ref = setup.collection("deletions").doc(accountId + "-" + id);
    try {
      await ref.create({keyword, id, status: "review", createdAt: new Date()});
    } catch (error) {
      if (error.code !== 6 && error.code !== "already-exists") throw error;
      throw new InputError(409, "Already requested. Check Clearstream.");
    }
    receipt = ref;
    return async () => {
      await ref.delete();
      receipt = null;
    };
  };
  try {
    const result = await deleteNativeKeyword({...provider, id, number,
      version, beforeDelete});
    if (result.status !== "deleted") throw new Error("Review required.");
    const needsReview = await db.runTransaction(async (tx) => {
      const saved = (await tx.get(setup)).data();
      // Older verified setups predate provider IDs and only used this line.
      if (saved?.status === "verified" && (saved.providerId ?
        saved.providerId === id && saved.accountId === accountId :
        number === "+14053744740")) {
        tx.update(setup, {status: "deleted", deletedAt: new Date()});
      }
      tx.update(receipt, {status: "deleted", deletedAt: new Date()});
      return saved?.status === "review";
    });
    return res.json({status: "deleted", keyword, id,
      ...(needsReview ? {needsReview} : {})});
  } catch (error) {
    if (!receipt) throw error;
    return res.status(503).json({status: "verify-manually",
      error: "Deletion unconfirmed. Check Clearstream before continuing."});
  }
}
