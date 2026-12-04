/* eslint-disable max-len */

import {randomUUID} from "node:crypto";
import {hash} from "./domain.js";
import {approvalGuestUid, guestCanAccessHeader, ApprovalAccessError} from "./access.js";

const escape = (text) => String(text || "").replace(/[&<>"']/g, (char) => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"}[char]));
const linked = (user) => user?.notificationIntegrations?.pumble?.status === "linked" &&
  ["userId", "botId", "workspaceId"].every((key) => user.notificationIntegrations.pumble[key]);
const permission = (user) => user?.active === true && ["edit", "approve", "admin"].includes(user?.pageAccess?.approvals);
const deliveryKey = (event) => JSON.stringify([event.recipientEmail, event.packageId, event.kind,
  event.channels?.email || "", event.channels?.pumble || ""]);

export function buildApprovalNotification(events, baseUrl = "https://central.crosspointe.tv") {
  const first = events[0];
  const title = String(first.title || "Approval request").replace(/[\r\n]/g, " ");
  const actor = [...new Set(events.map((event) => String(event.actorName || "A reviewer")))].join(" and ");
  const itemTitles = [...new Set(events.flatMap((event) => event.itemTitles || []))];
  const changesRequested = events.some((event) => event.reviewOutcome === "changes_requested");
  const lead = {
    invitation: `${actor} has sent you an approval to review in CrossPointe Central for ${title}.`,
    revision: `${actor} has sent updated items for your review in CrossPointe Central for ${title}.`,
    review_submitted: changesRequested ? `${actor} has requested changes for ${title} in CrossPointe Central. Open the request to see the feedback and approved items.` : `${actor} has approved assigned items for ${title} in CrossPointe Central. Open the request to see the review.`,
    reply: `${actor} has added feedback to ${title} in CrossPointe Central.`,
    completed: `All required reviewers have approved the current items for ${title} in CrossPointe Central.`,
  }[first.kind] || `There is an update to ${title} in CrossPointe Central.`;
  const subject = `${({invitation: "Approval requested", revision: "Revision ready", review_submitted: changesRequested ? "Changes requested" : "Items approved", reply: "New feedback", completed: "Approval complete"})[first.kind] || "Approval update"}: ${title}`;
  const url = new URL("/approvals", baseUrl);
  url.searchParams.set("packageId", first.packageId);
  return {subject, text: `${lead}\n\n${itemTitles.map((item) => `• ${item}`).join("\n")}\n\nReview your items: ${url.href}`,
    html: `<div style="font-family:Arial,sans-serif;color:#20252a;max-width:600px;margin:auto;padding:24px"><p style="font-size:12px;letter-spacing:2px;color:#5e6871">CROSSPOINTE CENTRAL · APPROVALS</p><h1 style="font-size:24px">${escape(title)}</h1><p>${escape(lead)}</p><ul>${itemTitles.map((item) => `<li>${escape(item)}</li>`).join("")}</ul><p style="margin:28px 0"><a href="${escape(url.href)}" style="background:#1c5550;color:white;padding:14px 22px;text-decoration:none;border-radius:8px">Review your items</a></p><p style="color:#68717a;font-size:13px">Leave comments, request changes, and approve your assigned items in Central.</p></div>`};
}

export function createApprovalsNotifications({firestore, sendEmail, sendPumble, now = Date.now,
  baseUrl = "https://central.crosspointe.tv"}) {
  const events = firestore.collection("centralApprovalEvents");
  const users = firestore.collection("centralAdmin/root/users");
  async function recipient(email) {
    const matches = await users.where("email", "==", email).limit(5).get();
    const active = matches.docs.find((doc) => doc.data().active === true);
    const uid = active?.id || approvalGuestUid(email);
    const preferences = (await firestore.collection("centralApprovalPreferences").doc(hash(uid)).get()).data() || {email: true, pumble: false};
    return {user: active?.data(), preferences};
  }
  async function allowed(event) {
    const pkg = (await firestore.collection("centralApprovalPackages").doc(event.packageId).get()).data();
    if (!pkg) return false;
    if (event.kind === "completed" && pkg.status !== "approved") return false;
    if (event.recipientEmail === pkg.ownerEmail) {
      const user = (await users.doc(pkg.ownerUid).get()).data();
      return permission(user) && String(user.email || "").toLowerCase() === event.recipientEmail;
    }
    if (pkg.status === "canceled" || !guestCanAccessHeader(pkg, event.recipientEmail, now())) return false;
    for (const ref of event.itemRefs || []) {
      const itemRef = firestore.doc(`centralApprovalPackages/${event.packageId}/items/${ref.itemId}`);
      const [itemSnap, versionSnap] = await Promise.all([itemRef.get(), itemRef.collection("versions").doc(String(ref.version)).get()]);
      const item = itemSnap.data(); const version = versionSnap.data();
      if (!item?.reviewers?.some((r) => r.email === event.recipientEmail) || !version?.sentAtMs ||
          !version.reviewers?.some((r) => r.email === event.recipientEmail)) return false;
      if (["invitation", "revision"].includes(event.kind) && item.sentVersion !== ref.version) return false;
    }
    return (event.itemRefs || []).length > 0;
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
    const permitted = [];
    for (const event of claimed) {
      if (await allowed(event)) permitted.push(event);
      else await settle([event.id], leaseId, {status: "skipped", error: "Recipient no longer has access."});
    }
    if (!permitted.length) return;
    const groups = new Map();
    for (const event of permitted) {
      const key = deliveryKey(event);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(event);
    }
    for (const group of groups.values()) await deliver(group, leaseId);
  }
  async function deliver(permitted, leaseId) {
    const idsToSettle = permitted.map((e) => e.id);
    const first = permitted[0];
    const message = buildApprovalNotification(permitted, baseUrl);
    const channels = {...first.channels};
    try {
      const {user, preferences} = await recipient(first.recipientEmail);
      let pumbleFailed = false;
      if (preferences.pumble && linked(user) && channels.pumble !== "sent") {
        try {
          await sendPumble({recipientUserId: user.notificationIntegrations.pumble.userId,
            botUserId: user.notificationIntegrations.pumble.botId, text: message.text});
          channels.pumble = "sent";
          await settle(idsToSettle, leaseId, {channels});
        } catch {
          pumbleFailed = true; channels.pumble = "failed";
        }
      }
      const needsEmail = preferences.email !== false || !linked(user) || pumbleFailed || !preferences.pumble;
      if (needsEmail && channels.email !== "sent") {
        await sendEmail({to: first.recipientEmail, ...message});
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
