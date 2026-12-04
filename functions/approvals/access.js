/* eslint-disable max-len */

import {createHash, randomBytes, randomInt, timingSafeEqual} from "node:crypto";

export const APPROVAL_GUEST_SESSION_MS = 7 * 24 * 60 * 60 * 1000;
export const APPROVAL_GUEST_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const CODE_LIFETIME_MS = 10 * 60 * 1000;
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
export const approvalGuestUid = (email) => `approval-${hash(approvalEmail(email)).slice(0, 48)}`;
const challengeId = (packageId, email) => `code-${hash(`${packageId}:${email}`)}`;

export function guestCanAccessHeader(header, email, now = Date.now()) {
  if (!header || !Array.isArray(header.participantEmails) ||
      !header.participantEmails.includes(email)) return false;
  const closedAtMs = Number(header.closedAtMs || 0);
  return !closedAtMs || now < closedAtMs + APPROVAL_GUEST_RETENTION_MS;
}

export function approvalActorFromClaims(decoded, userData, now = Date.now()) {
  if (!decoded?.uid) throw new ApprovalAccessError("Sign in to review approvals.", 401);
  if (decoded.approvalsGuest === true) {
    const email = approvalEmail(decoded.approvalsEmail);
    const verifiedAt = Number(decoded.approvalsVerifiedAtMs);
    if (decoded.uid !== approvalGuestUid(email) || !Number.isFinite(verifiedAt) ||
        verifiedAt > now + 60000 || now - verifiedAt >= APPROVAL_GUEST_SESSION_MS) {
      throw new ApprovalAccessError("Verify your email again to continue.", 401, "approvals-session-expired");
    }
    return {uid: decoded.uid, email, name: email.split("@")[0], canCreate: false, isAdmin: false, guest: true};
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
  createCode = () => String(randomInt(100000, 1000000)),
  createSalt = () => randomBytes(32).toString("hex")}) {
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

  async function requestCode({packageId, email}, ip = "unknown") {
    packageId = approvalId(packageId);
    email = approvalEmail(email);
    const stamp = now();
    const ref = access.doc(challengeId(packageId, email));
    const ipRef = access.doc(`rate-${hash(String(ip).slice(0, 200))}`);
    const code = createCode();
    const salt = createSalt();
    const issued = await firestore.runTransaction(async (transaction) => {
      const [priorSnap, ipSnap, packageSnap] = await Promise.all([
        transaction.get(ref), transaction.get(ipRef), transaction.get(packages.doc(packageId)),
      ]);
      const prior = priorSnap.data() || {};
      const ipRate = ipSnap.data() || {};
      const windowStartMs = prior.windowStartMs && stamp - prior.windowStartMs < HOUR_MS ? prior.windowStartMs : stamp;
      const count = windowStartMs === prior.windowStartMs ? Number(prior.requestCount || 0) : 0;
      const ipStart = ipRate.windowStartMs && stamp - ipRate.windowStartMs < HOUR_MS ? ipRate.windowStartMs : stamp;
      const ipCount = ipStart === ipRate.windowStartMs ? Number(ipRate.requestCount || 0) : 0;
      if ((prior.requestedAtMs && stamp - prior.requestedAtMs < 60000) || count >= 5 || ipCount >= 40) {
        throw new ApprovalAccessError("Please wait before requesting another code.", 429, "approvals-rate-limited");
      }
      const eligible = guestCanAccessHeader(packageSnap.data(), email, stamp);
      transaction.set(ipRef, {windowStartMs: ipStart, requestCount: ipCount + 1, expiresAtMs: stamp + HOUR_MS});
      transaction.set(ref, {packageId, email, salt, codeHash: eligible ? hash(`${salt}:${code}`) : "",
        requestedAtMs: stamp, expiresAtMs: stamp + CODE_LIFETIME_MS,
        windowStartMs, requestCount: count + 1, attempts: 0, consumed: !eligible,
        deliveryState: eligible ? "pending" : "skipped"});
      return eligible;
    });
    if (issued) {
      let deliveryState = "sent";
      try {
        const url = new URL("/approvals", typeof baseUrl === "function" ? await baseUrl() : baseUrl);
        url.searchParams.set("packageId", packageId);
        await sendEmail({to: email, subject: "Your CrossPointe Central review code",
          text: `Your CrossPointe Central verification code is ${code}.\n\nIt expires in 10 minutes. Enter it on the approval page you opened.\n\nReturn to your approval: ${url.href}\n\nIf you did not request this code, you can ignore this email.`});
      } catch {
        deliveryState = "failed";
      }
      await firestore.runTransaction(async (transaction) => {
        const current = await transaction.get(ref);
        if (current.data()?.salt === salt) transaction.update(ref, {deliveryState});
      });
    }
    // Identical response for unassigned emails and unavailable delivery providers.
    return {ok: true, message: "If this email is assigned to the approval, a verification code will arrive shortly."};
  }

  async function verifyCode({packageId, email, code}, ip = "unknown") {
    packageId = approvalId(packageId);
    email = approvalEmail(email);
    const stamp = now();
    const ref = access.doc(challengeId(packageId, email));
    const rateRef = access.doc(`verify-${hash(String(ip).slice(0, 200))}`);
    const accepted = await firestore.runTransaction(async (transaction) => {
      const [snap, packageSnap, rateSnap] = await Promise.all([
        transaction.get(ref), transaction.get(packages.doc(packageId)), transaction.get(rateRef),
      ]);
      const rate = rateSnap.data() || {};
      const windowStartMs = rate.windowStartMs && stamp - rate.windowStartMs < HOUR_MS ? rate.windowStartMs : stamp;
      const requestCount = windowStartMs === rate.windowStartMs ? Number(rate.requestCount || 0) : 0;
      if (requestCount >= 100) throw new ApprovalAccessError("Please wait before trying again.", 429, "approvals-rate-limited");
      transaction.set(rateRef, {windowStartMs, requestCount: requestCount + 1, expiresAtMs: stamp + HOUR_MS});
      const data = snap.data();
      if (!data || data.consumed || data.expiresAtMs <= stamp || data.attempts >= 5 ||
          !guestCanAccessHeader(packageSnap.data(), email, stamp)) return false;
      const candidate = hash(`${data.salt}:${String(code || "")}`);
      const valid = typeof code === "string" && /^\d{6}$/.test(code) &&
        typeof data.codeHash === "string" && data.codeHash.length === 64 &&
        timingSafeEqual(Buffer.from(candidate), Buffer.from(data.codeHash));
      transaction.update(ref, {attempts: data.attempts + 1, consumed: valid || data.attempts + 1 >= 5});
      return valid;
    });
    if (!accepted) throw new ApprovalAccessError("That code is invalid or expired. Request a new code.", 403, "approvals-code-invalid");
    const customToken = await auth.createCustomToken(approvalGuestUid(email), {
      approvalsGuest: true, approvalsEmail: email, approvalsVerifiedAtMs: stamp,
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
  return {verifyRequest, requestCode, verifyCode, cleanup};
}
