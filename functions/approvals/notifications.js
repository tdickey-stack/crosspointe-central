/* eslint-disable max-len */

import {randomUUID} from "node:crypto";
import {hash} from "./domain.js";
import {approvalGuestUid, approvalEmail, guestCanAccessHeader, ApprovalAccessError} from "./access.js";
import {PUMBLE_MAX_MESSAGE_LENGTH} from "../change-requests/pumble.js";

const escape = (text) => String(text || "").replace(/[&<>"']/g, (char) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"}[char]));
const linked = (user) => user?.notificationIntegrations?.pumble?.status === "linked" &&
  ["userId", "botId", "workspaceId"].every((key) => user.notificationIntegrations.pumble[key]);
const permission = (user) => user?.active === true && ["edit", "approve", "admin"].includes(user?.pageAccess?.approvals);
const deliveryKey = (event) => JSON.stringify([event.recipientEmail, event.packageId, event.kind,
  event.channels?.email || "", event.channels?.pumble || ""]);

export function buildApprovalNotification(events, baseUrl = "https://central.crosspointe.tv", reviewUrl) {
  const first = events[0];
  const title = String(first.title || "Approval request").replace(/[\r\n]/g, " ");
  const actors = [...new Set(events.map((event) => String(event.actorName || "A reviewer")))];
  const actor = actors.slice(0, 3).join(" and ") + (actors.length > 3 ? ` and ${actors.length - 3} others` : "");
  const itemTitles = [...new Set(events.flatMap((event) => event.itemTitles || []))];
  const changesRequested = events.some((event) => event.reviewOutcome === "changes_requested");
  const approved = events.every((event) => event.reviewOutcome === "approved");
  const lead = {
    invitation: `${actor} has sent you an approval to review in CrossPointe Central for ${title}.`,
    revision: `${actor} has sent updated items for your review in CrossPointe Central for ${title}.`,
    review_submitted: changesRequested ? `${actor} has requested changes for ${title} in CrossPointe Central. Open the request to see the feedback and approved items.` : approved ? `${actor} has approved assigned items for ${title} in CrossPointe Central. Open the request to see the review.` : `${actor} has submitted a review for ${title} in CrossPointe Central. Open the request to see approvals and any changes requested.`,
    reply: `${actor} has added feedback to ${title} in CrossPointe Central.`,
    completed: `All required reviewers have approved the current items for ${title} in CrossPointe Central.`,
  }[first.kind] || `There is an update to ${title} in CrossPointe Central.`;
  const subject = `${({invitation: "Approval requested", revision: "Revision ready", review_submitted: changesRequested ? "Changes requested" : approved ? "Items approved" : "Review received", reply: "New feedback", completed: "Approval complete"})[first.kind] || "Approval update"}: ${title}`;
  const url = reviewUrl ? new URL(reviewUrl) : new URL("/approvals", baseUrl);
  if (!reviewUrl) url.searchParams.set("packageId", first.packageId);
  const footer = `\n\nReview your items: ${url.href}`;
  // Pumble's bare-URL detection truncates Firebase preview hosts at "--".
  // Explicit links preserve the full destination, including guest-link fragments.
  const pumbleUrl = url.href.replace(/[<>|]/g, (char) => encodeURIComponent(char));
  const pumbleFooter = `\n\n<${pumbleUrl}|Review your items>`;
  const lines = [];
  let length = lead.length + Math.max(footer.length, pumbleFooter.length) + 2;
  for (const item of itemTitles) {
    const line = `• ${item}`;
    if (length + line.length + 100 > PUMBLE_MAX_MESSAGE_LENGTH) break;
    lines.push(line);
    length += line.length + 1;
  }
  if (lines.length < itemTitles.length) lines.push(`… and ${itemTitles.length - lines.length} more items. Open the request for the full list.`);
  return {subject, text: `${lead}\n\n${lines.join("\n")}${footer}`,
    pumbleText: `${lead}\n\n${lines.join("\n")}${pumbleFooter}`,
    html: `<div style="font-family:Arial,sans-serif;color:#20252a;max-width:600px;margin:auto;padding:24px"><p style="font-size:12px;letter-spacing:2px;color:#5e6871">CROSSPOINTE CENTRAL · APPROVALS</p><h1 style="font-size:24px">${escape(title)}</h1><p>${escape(lead)}</p><ul>${itemTitles.map((item) => `<li>${escape(item)}</li>`).join("")}</ul><p style="margin:28px 0"><a href="${escape(url.href)}" style="background:#1c5550;color:white;padding:14px 22px;text-decoration:none;border-radius:8px">Review your items</a></p><p style="color:#68717a;font-size:13px">Leave comments, request changes, and approve your assigned items in Central.</p></div>`};
}

export function createApprovalsNotifications({firestore, sendEmail, sendPumble, now = Date.now,
  baseUrl = "https://central.crosspointe.tv", createReviewLink = async () => {
    throw new ApprovalAccessError("Review links are temporarily unavailable.", 503, "approvals-link-unavailable");
  }}) {
  const events = firestore.collection("centralApprovalEvents");
  const users = firestore.collection("centralAdmin/root/users");
  async function recipient(email, packageId) {
    const matches = await users.where("email", "==", email).limit(5).get();
    const active = matches.docs.find((doc) => doc.data().active === true);
    const uid = active?.id || approvalGuestUid(email, packageId);
    const preferences = (await firestore.collection("centralApprovalPreferences").doc(hash(uid)).get()).data() || {email: true, pumble: false};
    return {user: active?.data(), preferences};
  }
  async function authorizedEvent(event) {
    if (!Array.isArray(event.itemRefs) || !event.itemRefs.length) return null;
    let reviewerEmail;
    if (event.kind === "review_submitted") {
      try {
        reviewerEmail = approvalEmail(event.actorEmail);
      } catch {
        return null;
      }
    }
    return firestore.runTransaction(async (tx) => {
      const pkg = (await tx.get(firestore.collection("centralApprovalPackages").doc(event.packageId))).data();
      if (!pkg) return null;
      const actionRequired = ["invitation", "revision"].includes(event.kind);
      const currentReview = event.kind === "review_submitted" || event.kind === "completed";
      if ((actionRequired || currentReview) && pkg.status === "canceled") return null;
      if (actionRequired && pkg.status === "approved") return null;
      if (event.kind === "completed" && (pkg.status !== "approved" || (pkg.closedAtMs != null && pkg.closedAtMs !== event.createdAtMs))) return null;
      let manages = false;
      if (event.recipientEmail === pkg.ownerEmail) {
        const user = (await tx.get(users.doc(pkg.ownerUid))).data();
        manages = permission(user) && String(user.email || "").trim().toLowerCase() === event.recipientEmail;
      }
      if (currentReview && !manages) return null;
      if (!manages && !guestCanAccessHeader(pkg, event.recipientEmail, now())) return null;
      const usesReviewerLink = actionRequired || (event.kind === "reply" && event.recipientEmail !== pkg.ownerEmail);
      const visible = [];
      for (const ref of event.itemRefs || []) {
        if (!ref || typeof ref.itemId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(ref.itemId) || !Number.isSafeInteger(ref.version) || ref.version < 1) continue;
        const itemRef = firestore.doc(`centralApprovalPackages/${event.packageId}/items/${ref.itemId}`);
        const [itemSnap, versionSnap] = await Promise.all([tx.get(itemRef), tx.get(itemRef.collection("versions").doc(String(ref.version)))]);
        const item = itemSnap.data(); const version = versionSnap.data();
        if (!item || version?.sentAtMs == null) continue;
        if ((!manages || actionRequired) && (!item.reviewers?.some((r) => r.email === event.recipientEmail) ||
          !version.reviewers?.some((r) => r.email === event.recipientEmail))) continue;
        if ((actionRequired || currentReview) && (item.sentVersion !== ref.version || item.currentVersion !== ref.version)) continue;
        if (actionRequired && item.status === "approved") continue;
        let decision;
        if (event.kind === "review_submitted") {
          if (!item.reviewers?.some((r) => r.email === reviewerEmail) || !version.reviewers?.some((r) => r.email === reviewerEmail) ||
            typeof ref.decisionId !== "string" || !/^[a-f0-9]{64}$/.test(ref.decisionId) || !Number.isSafeInteger(ref.decisionSequence) || ref.decisionSequence < 1) continue;
          // Sequence, not wall-clock time, orders submissions made in the same
          // millisecond. Query only this reviewer; no composite index is needed.
          const decisions = await tx.get(itemRef.collection("decisions").where("email", "==", reviewerEmail));
          const latest = decisions.docs.map((doc) => ({...doc.data(), id: doc.id}))
              .filter((entry) => entry.version === ref.version && Number.isSafeInteger(entry.sequence))
              .sort((a, b) => b.sequence - a.sequence)[0];
          if (!latest || latest.id !== ref.decisionId || latest.sequence !== ref.decisionSequence ||
            !["approved", "changes_requested"].includes(latest.decision)) continue;
          decision = latest.decision;
        }
        visible.push({ref, title: version.title || item.title || "Review item", decision});
      }
      if (!visible.length || (event.kind === "completed" && visible.length !== event.itemRefs.length)) return null;
      if (visible.length === event.itemRefs.length && event.kind !== "review_submitted") return {...event, usesReviewerLink};
      // Rebuild from the visible immutable versions; never retain a removed item's
      // title or a decision summary that may refer to the omitted portion.
      const projected = {...event, usesReviewerLink, itemRefs: visible.map((item) => item.ref), itemTitles: [...new Set(visible.map((item) => item.title))]};
      if (event.kind === "review_submitted") projected.reviewOutcome = visible.some((item) => item.decision === "changes_requested") ? "changes_requested" : "approved";
      else delete projected.reviewOutcome;
      return projected;
    });
  }
  async function claim(ids) {
    const leaseId = randomUUID();
    const claimed = await firestore.runTransaction(async (tx) => {
      const snapshots = await Promise.all(ids.map((id) => tx.get(events.doc(id))));
      const rows = snapshots.filter((s) => s.exists).map((s) => ({...s.data(), id: s.id})).filter((event) =>
        ((event.status === "pending" && event.notBeforeMs <= now()) || (event.status === "sending" && event.leaseUntilMs <= now())));
      for (const event of rows) tx.update(events.doc(event.id), {status: "sending", leaseId, leaseUntilMs: now() + 120000, attempts: (event.attempts || 0) + 1});
      return rows;
    });
    return {claimed, leaseId};
  }
  async function settle(ids, leaseId, patch) {
    await firestore.runTransaction(async (tx) => {
      const snapshots = await Promise.all(ids.map((id) => tx.get(events.doc(id))));
      for (const snap of snapshots) if (snap.data()?.leaseId === leaseId) tx.update(snap.ref, {...patch, updatedAtMs: now()});
    });
  }
  async function dispatch(ids) {
    const {claimed, leaseId} = await claim(ids);
    const groups = new Map();
    for (const event of claimed) {
      const key = deliveryKey(event);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(event);
    }
    for (const group of groups.values()) await deliver(group, leaseId);
  }
  async function deliver(claimed, leaseId) {
    const permitted = [];
    // Recheck each group immediately before delivery, including version freshness.
    for (const event of claimed) {
      const authorized = await authorizedEvent(event);
      if (authorized) permitted.push(authorized);
      else await settle([event.id], leaseId, {status: "skipped", error: "This update is no longer current or the recipient no longer has access."});
    }
    if (!permitted.length) return;
    const idsToSettle = permitted.map((e) => e.id);
    const first = permitted[0];
    const channels = {...first.channels};
    try {
      const reviewUrl = first.usesReviewerLink ? await createReviewLink({packageId: first.packageId, email: first.recipientEmail}) : undefined;
      const message = buildApprovalNotification(permitted, typeof baseUrl === "function" ? await baseUrl() : baseUrl, reviewUrl);
      const {user, preferences} = await recipient(first.recipientEmail, first.packageId);
      let pumbleFailed = false;
      if (preferences.pumble && linked(user) && channels.pumble !== "sent") {
        try {
          await sendPumble({recipientEmail: first.recipientEmail, recipientUserId: user.notificationIntegrations.pumble.userId,
            botUserId: user.notificationIntegrations.pumble.botId, text: message.pumbleText});
          channels.pumble = "sent";
          await settle(idsToSettle, leaseId, {channels});
        } catch {
          pumbleFailed = true; channels.pumble = "failed";
        }
      }
      const needsEmail = preferences.email !== false || !linked(user) || pumbleFailed || !preferences.pumble;
      if (needsEmail && channels.email !== "sent") {
        await sendEmail({to: first.recipientEmail, subject: message.subject, text: message.text, html: message.html});
        channels.email = "sent";
      }
      await settle(idsToSettle, leaseId, {status: "sent", channels, sentAtMs: now(), error: ""});
    } catch {
      const attempts = Math.max(...permitted.map((e) => (e.attempts || 0) + 1));
      await settle(idsToSettle, leaseId, {status: attempts >= 6 ? "failed" : "pending",
        channels,
        notBeforeMs: now() + Math.min(60 * 60000, 30000 * 2 ** attempts),
        error: "Delivery did not finish. Central will retry; check email and Pumble configuration if this continues."});
    }
  }
  async function drain() {
    const [pending, abandoned] = await Promise.all([
      events.where("status", "==", "pending").where("notBeforeMs", "<=", now()).limit(100).get(),
      events.where("status", "==", "sending").where("leaseUntilMs", "<=", now()).limit(100).get(),
    ]);
    const groups = new Map();
    for (const snap of [...pending.docs, ...abandoned.docs]) {
      const event = snap.data();
      const key = `${deliveryKey(event)}:${event.kind === "reply" ? "batch" : snap.id}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(snap.id);
    }
    for (const ids of groups.values()) await dispatch(ids);
  }
  async function retry(actor, {packageId, eventId}) {
    const pkg = (await firestore.collection("centralApprovalPackages").doc(packageId).get()).data();
    if (!pkg || !actor.canCreate || actor.guest || !(actor.isAdmin || pkg.ownerUid === actor.uid)) {
      throw new ApprovalAccessError("Only the package manager can retry delivery.", 403);
    }
    await firestore.runTransaction(async (tx) => {
      const ref = events.doc(eventId); const event = (await tx.get(ref)).data();
      if (!event || event.packageId !== packageId || event.status !== "failed") throw new ApprovalAccessError("This delivery is not waiting for a retry.", 409);
      tx.update(ref, {status: "pending", attempts: 0, notBeforeMs: now(), error: ""});
    });
    return {ok: true};
  }
  async function issues(packageId) {
    const snapshot = await events.where("packageId", "==", packageId).where("status", "==", "failed").limit(50).get();
    return snapshot.docs.map((doc) => ({id: doc.id, kind: doc.data().kind, status: "failed", recipientEmail: doc.data().recipientEmail, error: doc.data().error}));
  }
  return {dispatch, drain, retry, issues};
}
