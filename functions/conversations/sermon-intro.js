import {InputError, validateMessage} from "./keyword-workflows.js";
import {defaultSermonIntro} from "./sermon-reply.js";

// Separate from keyword workflows, clip destinations and SMS configuration.
function replyRef(db) {
  return db.collection("centralSermonSettings").doc("socialReply");
}

export async function readSermonReply(db) {
  const data = (await replyRef(db).get()).data();
  if (!Number.isSafeInteger(data?.revision) || data.revision < 1) {
    return {message: defaultSermonIntro, revision: 0};
  }
  const {revision} = data;
  const options = data.shortenSocial === false ? {shortenSocial: false} : {};
  try {
    return {message: validateMessage(data.message), revision, ...options};
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    return {message: defaultSermonIntro, revision, ...options};
  }
}

export async function saveSermonReply({db, body, userRef, uid, permissions}) {
  const {revision} = body;
  if (!Number.isSafeInteger(revision) || revision < 0 ||
      revision === Number.MAX_SAFE_INTEGER) {
    throw new InputError(400, "Check the SERMON reply revision.");
  }
  if (body.shortenSocial !== undefined &&
      typeof body.shortenSocial !== "boolean") {
    throw new InputError(400, "Check the social link setting.");
  }
  const message = validateMessage(body.message);
  const ref = replyRef(db);
  return db.runTransaction(async (tx) => {
    const [user, doc] = await tx.getAll(userRef, ref);
    if (!permissions(user.data())) throw new InputError(403, "View only.");
    const current = doc.exists ? doc.data().revision : 0;
    if (current !== revision) {
      throw new InputError(409, "SERMON reply changed. Refresh and try again.");
    }
    const sermonReply = {message, revision: revision + 1};
    if ((body.shortenSocial ?? doc.data()?.shortenSocial) === false) {
      sermonReply.shortenSocial = false;
    }
    tx.set(ref, {...sermonReply, updatedAt: new Date(), updatedBy: uid});
    return {sermonReply};
  });
}
