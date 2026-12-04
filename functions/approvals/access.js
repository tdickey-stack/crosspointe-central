/* eslint-disable max-len */

import {createHash, randomBytes} from "node:crypto";

export const APPROVAL_GUEST_SESSION_MS = 7 * 24 * 60 * 60 * 1000;
export const APPROVAL_GUEST_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const APPROVAL_REVIEW_LINK_MS = 7 * 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export class ApprovalAccessError extends Error {
  constructor(message, status = 400, code = "approvals-invalid-request") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function approvalEmail(value) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) {
    throw new ApprovalAccessError("Enter a valid email address.");
  }
  return email;
}

export function approvalId(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new ApprovalAccessError("Choose a valid approval request.");
  }
  return value;
}

const hash = (value) => createHash("sha256").update(value).digest("hex");
export const approvalGuestUid = (email, packageId) => `approval-${hash(JSON.stringify([approvalId(packageId), approvalEmail(email)])).slice(0, 48)}`;

export function guestCanAccessHeader(header, email, now = Date.now()) {
  if (!header || header.status === "canceled" || !Array.isArray(header.participantEmails) ||
      !header.participantEmails.includes(email)) return false;
  const closedAtMs = Number(header.closedAtMs || 0);
  return (!closedAtMs || now < closedAtMs + APPROVAL_GUEST_RETENTION_MS) &&
    (header.purgeAfterMs == null || now < header.purgeAfterMs);
}

export function approvalActorFromClaims(decoded, userData, now = Date.now()) {
  if (!decoded?.uid) throw new ApprovalAccessError("Sign in to review approvals.", 401);
  if (decoded.approvalsGuest === true) {
    let email;
    let packageId;
    try {
      email = approvalEmail(decoded.approvalsEmail);
      packageId = approvalId(decoded.approvalsPackageId);
    } catch {
      throw new ApprovalAccessError("Open a fresh review link to continue.", 401, "approvals-session-expired");
    }
    const verifiedAt = decoded.approvalsVerifiedAtMs;
    if (decoded.uid !== approvalGuestUid(email, packageId) || !Number.isSafeInteger(verifiedAt) || verifiedAt <= 0 ||
        verifiedAt > now + 60000 || now - verifiedAt >= APPROVAL_GUEST_SESSION_MS) {
      throw new ApprovalAccessError("Open a fresh review link to continue.", 401, "approvals-session-expired");
    }
    return {uid: decoded.uid, email, name: email.split("@")[0], canCreate: false, isAdmin: false, guest: true, guestPackageId: packageId};
  }
  if (decoded.email_verified !== true) {
    throw new ApprovalAccessError("Verify your email before opening approvals.", 403);
  }
  const email = approvalEmail(decoded.email);
  const active = userData?.active === true &&
    (!userData.email || String(userData.email).trim().toLowerCase() === email);
  const permission = active ? userData?.pageAccess?.approvals : "none";
  return {
    uid: decoded.uid, email,
    name: String(active && userData.displayName || decoded.name || email.split("@")[0]).slice(0, 120),
    canCreate: ["edit", "approve", "admin"].includes(permission),
    isAdmin: permission === "admin", guest: !active,
  };
}

export function createApprovalsAccessService({firestore, auth, sendEmail, now = Date.now,
  baseUrl = "https://central.crosspointe.tv",
  createToken = () => randomBytes(32).toString("hex")}) {
  const access = firestore.collection("centralApprovalAccess");
  const packages = firestore.collection("centralApprovalPackages");

  async function verifyRequest(request) {
    const match = /^Bearer ([^\s]+)$/i.exec(String(request.headers?.authorization || ""));
    if (!match) throw new ApprovalAccessError("Sign in to Central or verify your email.", 401);
    let decoded;
    try {
      decoded = await auth.verifyIdToken(match[1], true);
    } catch {
      throw new ApprovalAccessError("Your sign-in expired. Sign in again.", 401, "approvals-session-expired");
    }
    const profile = decoded.approvalsGuest === true ? null :
      (await firestore.doc(`centralAdmin/root/users/${decoded.uid}`).get()).data();
    return approvalActorFromClaims(decoded, profile, now());
  }

  async function issueReviewLink({packageId, email}) {
    packageId = approvalId(packageId);
    email = approvalEmail(email);
    const token = createToken();
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) {
      throw new ApprovalAccessError("Review links are temporarily unavailable.", 503, "approvals-link-unavailable");
    }
    const url = new URL("/approvals", typeof baseUrl === "function" ? await baseUrl() : baseUrl);
    url.searchParams.set("packageId", packageId);
    url.hash = `review=${token}`;
    const stamp = now();
    const ref = access.doc(`link-${hash(token)}`);
    await firestore.runTransaction(async (tx) => {
      const [pkg, previous] = await Promise.all([tx.get(packages.doc(packageId)), tx.get(ref)]);
      if (!guestCanAccessHeader(pkg.data(), email, stamp)) {
        throw new ApprovalAccessError("This review link is not available.", 403, "approvals-link-invalid");
      }
      if (previous.exists) throw new ApprovalAccessError("Review links are temporarily unavailable.", 503, "approvals-link-unavailable");
      // The bearer token exists only in this email URL, never in persisted data.
      tx.set(ref, {packageId, email, createdAtMs: stamp, expiresAtMs: stamp + APPROVAL_REVIEW_LINK_MS});
    });
    return url.href;
  }

  async function requestLink({packageId, email}, ip = "unknown") {
    packageId = approvalId(packageId);
    email = approvalEmail(email);
    const stamp = now();
    const ref = access.doc(`request-${hash(`${packageId}:${email}`)}`);
    const ipRef = access.doc(`rate-${hash(String(ip).slice(0, 200))}`);
    const eligible = await firestore.runTransaction(async (tx) => {
      const [priorSnap, ipSnap, packageSnap] = await Promise.all([
        tx.get(ref), tx.get(ipRef), tx.get(packages.doc(packageId)),
      ]);
      const prior = priorSnap.data() || {};
      const ipRate = ipSnap.data() || {};
      const windowStartMs = prior.windowStartMs && stamp - prior.windowStartMs < HOUR_MS ? prior.windowStartMs : stamp;
      const count = windowStartMs === prior.windowStartMs ? Number(prior.requestCount || 0) : 0;
      const ipStart = ipRate.windowStartMs && stamp - ipRate.windowStartMs < HOUR_MS ? ipRate.windowStartMs : stamp;
      const ipCount = ipStart === ipRate.windowStartMs ? Number(ipRate.requestCount || 0) : 0;
      if ((prior.requestedAtMs && stamp - prior.requestedAtMs < 60000) || count >= 5 || ipCount >= 40) {
        throw new ApprovalAccessError("Please wait before requesting another review link.", 429, "approvals-rate-limited");
      }
      const allowed = guestCanAccessHeader(packageSnap.data(), email, stamp);
      tx.set(ipRef, {windowStartMs: ipStart, requestCount: ipCount + 1, expiresAtMs: stamp + HOUR_MS});
      tx.set(ref, {packageId, email, requestedAtMs: stamp, expiresAtMs: stamp + HOUR_MS,
        windowStartMs, requestCount: count + 1, deliveryState: allowed ? "pending" : "skipped"});
      return allowed;
    });
    if (eligible) {
      let deliveryState = "sent";
      try {
        const url = await issueReviewLink({packageId, email});
        await sendEmail({to: email, subject: "Your CrossPointe Central review link",
          text: `Open your approval in CrossPointe Central:\n\n${url}\n\nThis private link signs you in to this approval. It works for 7 days while you remain assigned. Do not forward it. If you did not request this link, you can ignore this email.`});
      } catch {
        deliveryState = "failed";
      }
      await firestore.runTransaction(async (tx) => {
        const current = await tx.get(ref);
        if (current.data()?.requestedAtMs === stamp) tx.update(ref, {deliveryState});
      });
    }
    return {ok: true, message: "If this email is assigned to the approval, a private review link will arrive shortly."};
  }

  async function exchangeLink({packageId, token}, ip = "unknown") {
    packageId = approvalId(packageId);
    const stamp = now();
    const validToken = typeof token === "string" && /^[a-f0-9]{64}$/.test(token);
    const ref = validToken ? access.doc(`link-${hash(token)}`) : null;
    const rateRef = access.doc(`exchange-${hash(String(ip).slice(0, 200))}`);
    const email = await firestore.runTransaction(async (tx) => {
      const [snap, packageSnap, rateSnap] = await Promise.all([
        ref ? tx.get(ref) : null, tx.get(packages.doc(packageId)), tx.get(rateRef),
      ]);
      const rate = rateSnap.data() || {};
      const windowStartMs = rate.windowStartMs && stamp - rate.windowStartMs < HOUR_MS ? rate.windowStartMs : stamp;
      const requestCount = windowStartMs === rate.windowStartMs ? Number(rate.requestCount || 0) : 0;
      if (requestCount >= 100) throw new ApprovalAccessError("Please wait before trying again.", 429, "approvals-rate-limited");
      tx.set(rateRef, {windowStartMs, requestCount: requestCount + 1, expiresAtMs: stamp + HOUR_MS});
      const data = snap?.data();
      if (!data || data.packageId !== packageId || data.revoked || data.revokedAtMs != null ||
        !Number.isSafeInteger(data.createdAtMs) || !Number.isSafeInteger(data.expiresAtMs) || data.createdAtMs > stamp ||
        data.expiresAtMs <= stamp || data.expiresAtMs > data.createdAtMs + APPROVAL_REVIEW_LINK_MS ||
        !guestCanAccessHeader(packageSnap.data(), data.email, stamp)) return null;
      // No consumed bit or token-specific attempt counter: scanners cannot burn a
      // link by visiting it or by running the same exchange as the eventual user.
      return data.email;
    });
    if (!email) throw new ApprovalAccessError("This review link is invalid or expired. Request a new link.", 403, "approvals-link-invalid");
    const customToken = await auth.createCustomToken(approvalGuestUid(email, packageId), {
      approvalsGuest: true, approvalsEmail: email, approvalsPackageId: packageId, approvalsVerifiedAtMs: stamp,
    });
    return {customToken};
  }

  async function cleanup() {
    const expired = await access.where("expiresAtMs", "<", now() - HOUR_MS).limit(200).get();
    if (!expired.size) return 0;
    const batch = firestore.batch();
    expired.docs.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
    return expired.size;
  }
  return {verifyRequest, requestLink, exchangeLink, issueReviewLink, cleanup};
}
