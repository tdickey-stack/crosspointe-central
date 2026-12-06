/* eslint-disable require-jsdoc, max-len */
import {
  ApprovalError, assertActor, assertPackageScope, canManage, canView, check, dueDate, hash,
  identifier, itemStatus, normalizeReviewers, refresh, text, validateAnchor,
  validateAssets, validateContent, visibleVersions,
} from "./domain.js";

export {ApprovalError};
export const COLLECTIONS = {
  packages: "centralApprovalPackages", sources: "centralApprovalSources",
  events: "centralApprovalEvents", signals: "centralApprovalSignals",
  preferences: "centralApprovalPreferences",
};
const MUTATIONS = new Set(["createPackage", "updatePackage", "saveItem", "saveStudioItems", "sendItems", "comment", "resolveComment", "submitReview", "reopenPackage", "cancelPackage", "setPreferences"]);
const MANAGER_COMMANDS = new Set(["updatePackage", "saveItem", "saveStudioItems", "sendItems", "resolveComment", "reopenPackage", "cancelPackage"]);
function nextCreationSequence(pkg) {
  return Math.max(pkg.revision, ...pkg.items.map((item) => item.creationSequence || 0)) + 1;
}
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(",")}}`;
  return JSON.stringify(value);
}
function rows(snapshot) {
  return snapshot.docs.map((d) => ({...d.data(), id: d.id}));
}
function header(pkg) {
  const result = {...pkg};
  delete result.items;
  return result;
}
function itemHeader(item) {
  const result = {...item};
  for (const key of ["versions", "comments", "decisions", "reviewerViews"]) delete result[key];
  return result;
}
function storedItemHeader(item) {
  const reviewerViews = {};
  for (const reviewer of item.reviewers) {
    const version = visibleVersions(reviewer, item).at(-1);
    if (version) reviewerViews[hash(reviewer.email)] = {title: version.title, version: version.version, status: itemStatus({...item, reviewers: version.reviewers, currentVersion: version.version, sentVersion: version.version})};
  }
  return {...itemHeader(item), reviewerViews};
}
function documents(pkg, ref) {
  const result = new Map([[ref.path, header(pkg)]]);
  for (const item of pkg.items) {
    const path = `${ref.path}/items/${item.id}`;
    result.set(path, storedItemHeader(item));
    for (const version of item.versions) result.set(`${path}/versions/${version.version}`, version);
    for (const comment of item.comments) result.set(`${path}/comments/${comment.id}`, comment);
    for (const decision of item.decisions) result.set(`${path}/decisions/${decision.id}`, decision);
  }
  return result;
}

// Server-only workflow. Every mutation takes a package-header transaction lock.
export function createApprovalsService({firestore, now = Date.now, resolveAssets = async (_actor, _packageId, ids) => {
  check(!ids.length, 503, "assets_unavailable", "Asset validation is unavailable.");
  return [];
}}) {
  const packages = firestore.collection(COLLECTIONS.packages);
  async function load(tx, ref) {
    const snapshot = await tx.get(ref);
    if (!snapshot.exists) return null;
    const items = rows(await tx.get(ref.collection("items")));
    for (const item of items) {
      const itemRef = ref.collection("items").doc(item.id);
      item.versions = rows(await tx.get(itemRef.collection("versions"))).map(({id, ...v}) => v).sort((a, b) => a.version - b.version);
      item.comments = rows(await tx.get(itemRef.collection("comments"))).sort((a, b) => a.createdAtMs - b.createdAtMs || a.id.localeCompare(b.id));
      item.decisions = rows(await tx.get(itemRef.collection("decisions"))).sort((a, b) => a.sequence - b.sequence);
    }
    // Existing items precede newly sequenced items. Use their first version's
    // timestamp and ID so revisions and equal timestamps do not reorder them.
    items.sort((a, b) => (a.creationSequence ?? 0) - (b.creationSequence ?? 0) ||
      (a.versions[0]?.createdAtMs ?? 0) - (b.versions[0]?.createdAtMs ?? 0) || a.id.localeCompare(b.id));
    return {...snapshot.data(), id: ref.id, items};
  }
  async function assetViews(actor, pkg, version, tx, signUrls = true) {
    if (!version.assetIds.length) return [];
    const assets = await resolveAssets(actor, pkg.id, version.assetIds, {pkg, tx, signUrls});
    validateAssets(version.type, version.assetIds, assets);
    return assets;
  }
  async function project(actor, pkg, time, tx) {
    const managing = canManage(actor, pkg);
    check(canView(actor, pkg, time), 403, "forbidden", "This package is not available to you.");
    const result = {...header(pkg), items: []};
    delete result.participantEmails;
    delete result.mediaPurgeLock;
    delete result.mediaCleanupDueAtMs;
    delete result.uploadReservations;
    if (!managing) delete result.studioProjectIds;
    for (const item of pkg.items) {
      const versions = managing ? item.versions : visibleVersions(actor, item);
      if (!versions.length) continue;
      const allowed = new Set(versions.map((v) => v.version));
      const latest = versions.at(-1);
      const output = {
        ...itemHeader(item),
        versions: await Promise.all(versions.map(async (v) => ({version: v.version, type: v.type, text: v.text, url: v.url, assetIds: v.assetIds, assets: await assetViews(actor, pkg, v, tx), createdAtMs: v.createdAtMs, sentAtMs: v.sentAtMs}))),
        decisions: item.decisions.filter((d) => allowed.has(d.version)).map(({id, sequence, ...d}) => d),
        comments: item.comments.filter((c) => allowed.has(c.version)),
      };
      delete output.creationSequence;
      if (!managing) {
        Object.assign(output, {title: latest.title, type: latest.type, reviewers: latest.reviewers.filter((r) => item.reviewers.some((current) => current.email === r.email)), currentVersion: latest.version, sentVersion: latest.version, sendRequested: false});
        output.status = itemStatus({...item, reviewers: latest.reviewers, currentVersion: latest.version, sentVersion: latest.version});
        delete output.processingError;
        delete output.studioSource;
      }
      result.items.push(output);
    }
    if (!managing && !["canceled", "approved"].includes(result.status)) {
      result.status = result.items.some((i) => i.status === "changes_requested") ? "changes_requested" : "in_review";
    }
    return {package: result, canManage: managing};
  }
  async function get(actorInput, packageId) {
    const actor = assertActor(actorInput);
    const ref = packages.doc(identifier(packageId, "Package ID"));
    assertPackageScope(actor, packageId);
    // Keep membership and all item reads within one consistent transaction.
    return firestore.runTransaction(async (tx) => {
      const pkg = await load(tx, ref);
      check(pkg, 404, "not_found", "Package not found.");
      return project(actor, pkg, now(), tx);
    });
  }
  async function list(actorInput, {studioProjectId} = {}) {
    const actor = assertActor(actorInput);
    let candidates;
    if (studioProjectId !== undefined) {
      check(actor.canCreate && !actor.guest && !actor.guestPackageId, 403, "forbidden", "Approval management permission is required.");
      identifier(studioProjectId, "Studio project ID");
      candidates = rows(await packages.where("studioProjectIds", "array-contains", studioProjectId).limit(200).get());
    } else if (actor.guestPackageId) {
      const snapshot = await packages.doc(identifier(actor.guestPackageId, "Package ID")).get();
      candidates = snapshot.exists ? [{...snapshot.data(), id: snapshot.id}] : [];
    } else {
      const queries = actor.canCreate && actor.isAdmin && !actor.guest ? [packages] : [packages.where("participantEmails", "array-contains", actor.email), ...(actor.canCreate && !actor.guest ? [packages.where("ownerUid", "==", actor.uid)] : [])];
      const snapshots = await Promise.all(queries.map((q) => q.orderBy("updatedAtMs", "desc").limit(200).get()));
      candidates = [...new Map(snapshots.flatMap(rows).map((p) => [p.id, p])).values()].sort((a, b) => b.updatedAtMs - a.updatedAtMs).slice(0, 200);
    }
    const summaries = [];
    for (const candidate of candidates) {
      try {
        const summary = await firestore.runTransaction(async (tx) => {
          const ref = packages.doc(candidate.id);
          const snapshot = await tx.get(ref);
          check(snapshot.exists, 404, "not_found", "Package not found.");
          const pkg = {...snapshot.data(), id: snapshot.id};
          const managing = canManage(actor, pkg);
          if (studioProjectId !== undefined) check(managing && pkg.studioProjectIds?.includes(studioProjectId), 403, "forbidden", "Package unavailable.");
          check(managing || ((pkg.purgeAfterMs == null || now() < pkg.purgeAfterMs) && pkg.participantEmails.includes(actor.email)), 403, "forbidden", "Package unavailable.");
          const items = rows(await tx.get(ref.collection("items").limit(40)));
          const visible = managing ? items : items.filter((i) => i.reviewers.some((r) => r.email === actor.email)).map((i) => i.reviewerViews?.[hash(actor.email)]).filter(Boolean);
          delete pkg.participantEmails;
          delete pkg.mediaPurgeLock;
          delete pkg.mediaCleanupDueAtMs;
          delete pkg.uploadReservations;
          if (!managing) delete pkg.studioProjectIds;
          if (!managing && !["approved", "canceled"].includes(pkg.status)) pkg.status = visible.some((i) => i.status === "changes_requested") ? "changes_requested" : "in_review";
          const myItems = items.filter((i) => i.reviewers.some((r) => r.email === actor.email)).map((i) => i.reviewerViews?.[hash(actor.email)]).filter(Boolean);
          const summary = {...pkg, itemCount: visible.length, approvedItemCount: visible.filter((i) => i.status === "approved").length, canManage: managing, assignedToMe: myItems.length > 0};
          if (studioProjectId !== undefined && managing) {
            summary.studioItems = items.filter((item) => item.studioSource?.projectId === studioProjectId).map((item) => ({
              id: item.id, title: item.title, type: item.type, status: item.status, currentVersion: item.currentVersion,
              sentVersion: item.sentVersion, sendRequested: item.sendRequested,
              studioSource: {projectId: item.studioSource.projectId, key: item.studioSource.key,
                ...(item.studioSource.fingerprint !== undefined ? {fingerprint: item.studioSource.fingerprint} : {}),
                ...(item.studioSource.artworkFingerprint !== undefined ? {artworkFingerprint: item.studioSource.artworkFingerprint} : {})},
            }));
          }
          return summary;
        });
        summaries.push(summary);
      } catch (error) {
        if (![403, 404].includes(error.status)) throw error;
      }
    }
    const preferences = await firestore.collection(COLLECTIONS.preferences).doc(hash(actor.uid)).get();
    const sources = actor.canCreate && !actor.guest ? rows(await firestore.collection(COLLECTIONS.sources).orderBy("submittedAtMs", "desc").limit(200).get()) : [];
    return {actor, packages: summaries.sort((a, b) => b.updatedAtMs - a.updatedAtMs), sources, preferences: preferences.exists ? preferences.data() : {email: true, pumble: false}};
  }
  function eventFor(pkg, actor, key, kind, recipient, titles, time, itemRefs) {
    const id = hash(`${pkg.id}:${key}:${kind}:${recipient.email}`);
    return {id, packageId: pkg.id, kind, recipientEmail: recipient.email, recipientName: recipient.name || "", actorEmail: actor.email, actorName: actor.name || actor.email, title: pkg.title, itemTitles: [...new Set(titles)], itemRefs: itemRefs || pkg.items.filter((item) => titles.includes(item.title)).map((item) => ({itemId: item.id, version: item.sentVersion})), createdAtMs: time, notBeforeMs: time + (kind === "reply" ? 60000 : 0), status: "pending", attempts: 0};
  }
  function owner(pkg) {
    return {email: pkg.ownerEmail, name: pkg.ownerName};
  }
  function emit(events, pkg, actor, key, kind, recipient, titles, time, itemRefs) {
    if (recipient.email === actor.email) return;
    const event = eventFor(pkg, actor, key, kind, recipient, titles, time, itemRefs);
    const previous = events.get(event.id);
    if (previous) {
      event.itemTitles = [...new Set([...previous.itemTitles, ...event.itemTitles])];
      event.itemRefs = [...new Map([...previous.itemRefs, ...event.itemRefs].map((ref) => [`${ref.itemId}:${ref.version}`, ref])).values()];
    }
    events.set(event.id, event);
  }
  async function dispatchItem(pkg, item, actor, key, events, time, tx) {
    const version = item.versions.find((v) => v.version === item.currentVersion);
    const assets = await assetViews(actor, pkg, version, tx, false);
    const failed = assets.find((a) => ["failed", "error", "deleted"].includes(a.status));
    item.processingError = failed ? (failed.error || "An asset could not be processed.") : "";
    if (failed || assets.some((a) => a.status !== "ready")) {
      item.sendRequested = true;
      return;
    }
    const previouslySent = item.sentVersion;
    item.sentVersion = item.currentVersion;
    item.sendRequested = false;
    version.sentAtMs = time;
    for (const reviewer of item.reviewers) {
      const seenBefore = item.versions.some((v) => v.version < version.version && v.sentAtMs != null && v.reviewers.some((r) => r.email === reviewer.email));
      emit(events, pkg, actor, key, previouslySent && seenBefore ? "revision" : "invitation", reviewer, [item.title], time, [{itemId: item.id, version: version.version}]);
    }
  }
  function writeChanges(tx, ref, before, pkg, events) {
    const oldDocs = before ? documents(before, ref) : new Map();
    for (const [path, data] of documents(pkg, ref)) if (stable(oldDocs.get(path)) !== stable(data)) tx.set(firestore.doc(path), data);
    tx.set(firestore.collection(COLLECTIONS.signals).doc(pkg.id), {revision: pkg.revision, updatedAtMs: pkg.updatedAtMs});
    for (const event of events.values()) tx.set(firestore.collection(COLLECTIONS.events).doc(event.id), event);
  }
  function finish(pkg, before, time) {
    refresh(pkg, time);
    pkg.studioProjectIds = [...new Set(pkg.items.map((item) => item.studioSource?.projectId).filter(Boolean))].sort();
    if (pkg.purgeAfterMs !== before?.purgeAfterMs) pkg.mediaCleanupDueAtMs = pkg.purgeAfterMs;
    pkg.revision = (before?.revision || 0) + 1;
    pkg.updatedAtMs = time;
  }
  async function execute(actorInput, command) {
    const actor = assertActor(actorInput);
    check(command && MUTATIONS.has(command.action), 400, "invalid_action", "Unknown approval action.");
    check(typeof command.actionId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(command.actionId), 400, "invalid_action_id", "A UUID actionId is required.");
    if (command.action === "setPreferences") {
      check(typeof command.email === "boolean" && typeof command.pumble === "boolean" && (command.email || command.pumble), 400, "invalid_preferences", "Keep at least one notification channel enabled.");
      check(!actor.guest || (command.email && !command.pumble), 400, "invalid_preferences", "Guest notifications use email.");
      const ref = firestore.collection(COLLECTIONS.preferences).doc(hash(actor.uid));
      await firestore.runTransaction(async (tx) => {
        const receipt = ref.collection("actions").doc(command.actionId);
        const previous = await tx.get(receipt);
        if (previous.exists) {
          check(previous.data().fingerprint === hash(stable(command)), 409, "action_conflict", "This actionId has already been used.");
          return;
        }
        tx.set(ref, {email: command.email, pumble: command.pumble});
        tx.set(receipt, {fingerprint: hash(stable(command))});
      });
      return {preferences: {email: command.email, pumble: command.pumble}};
    }
    const creating = command.action === "createPackage";
    const packageId = creating ? `pkg_${hash(`${actor.uid}:${command.actionId}`).slice(0, 32)}` : identifier(command.packageId, "Package ID");
    assertPackageScope(actor, packageId);
    const ref = packages.doc(packageId);
    await firestore.runTransaction(async (tx) => {
      const time = now();
      let pkg = await load(tx, ref);
      if (creating) check(!actor.guest && actor.canCreate, 403, "forbidden", "Approval management permission is required.");
      else check(pkg && canView(actor, pkg, time), pkg ? 403 : 404, pkg ? "forbidden" : "not_found", "Package is not available.");
      if (MANAGER_COMMANDS.has(command.action)) check(canManage(actor, pkg), 403, "forbidden", "Only a package manager can do that.");
      const receiptRef = ref.collection("actions").doc(hash(`${actor.uid}:${command.actionId}`));
      const receipt = await tx.get(receiptRef);
      const fingerprint = hash(stable(command));
      if (receipt.exists) {
        check(receipt.data().fingerprint === fingerprint, 409, "action_conflict", "This actionId has already been used.");
        return;
      }
      const before = pkg ? structuredClone(pkg) : null;
      const events = new Map();
      if (creating) {
        check(!pkg, 409, "already_exists", "Package already exists.");
        let source = null;
        if (command.sourceId) {
          const snapshot = await tx.get(firestore.collection(COLLECTIONS.sources).doc(identifier(command.sourceId, "Source ID")));
          check(snapshot.exists, 404, "source_not_found", "Creative request not found.");
          source = {...snapshot.data(), id: snapshot.id};
        }
        pkg = {id: packageId, title: text(command.title, "Title", 240, true), brief: text(command.brief || "", "Brief", 50000), dueDate: dueDate(command.dueDate || ""), source, ownerUid: actor.uid, ownerEmail: actor.email, ownerName: actor.name || actor.email, status: "draft", createdAtMs: time, updatedAtMs: time, closedAtMs: null, purgeAfterMs: null, mediaCleanupDueAtMs: null, revision: 0, participantEmails: [], items: []};
      } else {
        if (["updatePackage", "saveItem", "saveStudioItems", "sendItems", "reopenPackage"].includes(command.action)) check(!pkg.mediaPurgeLock, 409, "media_cleanup_running", "Video cleanup is finishing. Try again shortly.");
        if (!["reopenPackage", "resolveComment", "comment"].includes(command.action)) check(!["approved", "canceled"].includes(pkg.status), 409, "package_closed", "Reopen this package before changing it.");
        const item = command.itemId ? pkg.items.find((i) => i.id === identifier(command.itemId, "Item ID")) : null;
        if (["comment", "resolveComment"].includes(command.action) || (command.action === "saveItem" && command.itemId)) check(item, 404, "item_not_found", "Item not found.");
        if (command.action === "updatePackage") {
          Object.assign(pkg, {title: text(command.title, "Title", 240, true), brief: text(command.brief || "", "Brief", 50000), dueDate: dueDate(command.dueDate || "")});
        } else if (command.action === "saveItem") {
          check(item || pkg.items.length < 40, 400, "too_many_items", "A package can contain up to 40 items.");
          check(!item || item.type === command.type, 400, "immutable_item_type", "An item's media type cannot change. Create a new item for a different media type.");
          const content = validateContent(command.type, command.content);
          const reviewers = normalizeReviewers(command.reviewers);
          const title = text(command.title, "Item title", 240, true);
          const next = item || {
            id: `item_${hash(command.actionId).slice(0, 24)}`, creationSequence: nextCreationSequence(pkg),
            versions: [], comments: [], decisions: [], currentVersion: 0, sentVersion: null,
          };
          const version = {...content, version: next.currentVersion + 1, type: command.type, title, reviewers, createdAtMs: time, sentAtMs: null};
          await assetViews(actor, pkg, version, tx, false);
          Object.assign(next, {title, type: command.type, reviewers, currentVersion: version.version, sendRequested: false, processingError: ""});
          if (next.studioSource) {
            delete next.studioSource.fingerprint;
            delete next.studioSource.artworkFingerprint;
          }
          next.versions.push(version);
          if (!item) pkg.items.push(next);
        } else if (command.action === "saveStudioItems") {
          const projectId = identifier(command.projectId, "Studio project ID");
          check(Array.isArray(command.entries) && command.entries.length >= 1 && command.entries.length <= 9, 400, "invalid_studio_entries", "Select between 1 and 9 Studio items.");
          const keys = new Set();
          const itemIds = new Set();
          for (const entry of command.entries) {
            check(entry && typeof entry === "object" && !Array.isArray(entry), 400, "invalid_studio_entries", "Each Studio item must be an object.");
            check(typeof entry.key === "string" && entry.key.length >= 1 && entry.key.length <= 128 && !entry.key.includes("/"), 400, "invalid_studio_source", "Studio source key is invalid.");
            check(!keys.has(entry.key), 400, "duplicate_studio_source", "Each Studio source must be unique.");
            keys.add(entry.key);
            check(["image", "copy"].includes(entry.type) && (entry.key === "caption" ? entry.type === "copy" : entry.type === "image"), 400, "invalid_type", "Studio slides use images and captions use copy.");
            check(typeof entry.fingerprint === "string" && /^[a-f0-9]{64}$/i.test(entry.fingerprint), 400, "invalid_studio_source", "Studio content fingerprint is invalid.");
            if (entry.artworkFingerprint !== undefined) check(entry.type === "image" && typeof entry.artworkFingerprint === "string" && /^[a-f0-9]{64}$/i.test(entry.artworkFingerprint), 400, "invalid_studio_source", "Studio artwork fingerprint must be a valid image fingerprint.");
            if (entry.refreshArtwork !== undefined) check(entry.refreshArtwork === true && entry.type === "image" && entry.itemId !== undefined && entry.artworkFingerprint !== undefined, 400, "invalid_studio_source", "Artwork refresh requires an existing image and an artwork fingerprint.");
            let existing = null;
            if (entry.itemId !== undefined) {
              identifier(entry.itemId, "Item ID");
              check(!itemIds.has(entry.itemId), 400, "duplicate_item", "Each approval item must be unique.");
              itemIds.add(entry.itemId);
              existing = pkg.items.find((candidate) => candidate.id === entry.itemId);
              check(existing, 404, "item_not_found", "Item not found.");
              check(Number.isSafeInteger(entry.expectedVersion) && entry.expectedVersion >= 1, 400, "invalid_version", "An expected version is required for existing items.");
              check(entry.expectedVersion === existing.currentVersion, 409, "stale_version", "This item changed. Refresh before saving your revision.");
              check(existing.type === entry.type, 400, "immutable_item_type", "An item's media type cannot change.");
              check(!existing.studioSource || (existing.studioSource.projectId === projectId && existing.studioSource.key === entry.key), 409, "studio_source_conflict", "This item is linked to another Studio source.");
            } else {
              check(entry.expectedVersion === undefined, 400, "invalid_version", "New items cannot specify an expected version.");
              check(pkg.items.length < 40, 400, "too_many_items", "A package can contain up to 40 items.");
            }
            check(!pkg.items.some((candidate) => candidate.id !== existing?.id && candidate.studioSource?.projectId === projectId && candidate.studioSource.key === entry.key), 409, "studio_source_conflict", "This Studio source is already linked to another item.");
            if (entry.refreshArtwork === true) {
              check(existing.studioSource?.fingerprint === entry.fingerprint.toLowerCase(), 409, "stale_version", "This item's artwork changed. Refresh before saving its Studio status.");
              // Identical rendered content needs only a new semantic fingerprint.
              // Ignore content/assignment fields so this cannot replace review media.
              existing.studioSource.artworkFingerprint = entry.artworkFingerprint.toLowerCase();
              continue;
            }
            check(entry.content && typeof entry.content === "object" && !Array.isArray(entry.content), 400, "invalid_content", "Content is required.");
            const content = validateContent(entry.type, entry.content);
            const suppliedTitle = text(entry.title, "Item title", 240, true);
            if (!existing) check(Array.isArray(entry.reviewers) && entry.reviewers.every((reviewer) => reviewer && typeof reviewer === "object" && !Array.isArray(reviewer)), 400, "invalid_reviewers", "Assign valid reviewers.");
            const title = existing ? existing.title : suppliedTitle;
            const reviewers = existing ? existing.reviewers : normalizeReviewers(entry.reviewers);
            const next = existing || {id: `item_${hash(`${command.actionId}:${entry.key}`).slice(0, 24)}`, creationSequence: nextCreationSequence(pkg), versions: [], comments: [], decisions: [], currentVersion: 0, sentVersion: null};
            check(existing || !pkg.items.some((candidate) => candidate.id === next.id), 409, "action_conflict", "This actionId has already created an item.");
            const version = {...content, version: next.currentVersion + 1, type: entry.type, title, reviewers, createdAtMs: time, sentAtMs: null};
            await assetViews(actor, pkg, version, tx, false);
            Object.assign(next, {title, type: entry.type, reviewers, currentVersion: version.version, sendRequested: false, processingError: "", studioSource: {projectId, key: entry.key, fingerprint: entry.fingerprint.toLowerCase()}});
            if (entry.artworkFingerprint !== undefined) next.studioSource.artworkFingerprint = entry.artworkFingerprint.toLowerCase();
            next.versions.push(version);
            if (!existing) pkg.items.push(next);
          }
        } else if (command.action === "sendItems") {
          check(Array.isArray(command.itemIds) && command.itemIds.length > 0 && command.itemIds.length <= 40 && new Set(command.itemIds).size === command.itemIds.length, 400, "invalid_items", "Select unique items to send.");
          const expectedVersions = command.expectedVersions;
          if (expectedVersions !== undefined) {
            check(expectedVersions && typeof expectedVersions === "object" && !Array.isArray(expectedVersions) && Object.keys(expectedVersions).length === command.itemIds.length && command.itemIds.every((id) => Object.hasOwn(expectedVersions, id) && Number.isSafeInteger(expectedVersions[id]) && expectedVersions[id] > 0), 400, "invalid_versions", "Provide one positive expected version for each selected item.");
          }
          // Check the whole selection before reading assets or queuing a send.
          const selected = command.itemIds.map((id) => {
            const sending = pkg.items.find((i) => i.id === identifier(id, "Item ID"));
            check(sending, 404, "item_not_found", "Item not found.");
            if (expectedVersions !== undefined) check(sending.currentVersion === expectedVersions[id], 409, "stale_version", "This item changed. Refresh before sending your review.");
            return sending;
          });
          for (const sending of selected) {
            if (sending.currentVersion !== sending.sentVersion) await dispatchItem(pkg, sending, actor, command.actionId, events, time, tx);
          }
        } else if (command.action === "comment") {
          const version = item.versions.find((v) => v.version === command.version);
          check(version && version.sentAtMs != null && (canManage(actor, pkg) || visibleVersions(actor, item).some((v) => v.version === version.version)), 403, "forbidden_version", "Comments must refer to a sent version assigned to you.");
          const parentId = command.parentId ? identifier(command.parentId, "Comment ID") : null;
          const parent = parentId ? item.comments.find((c) => c.id === parentId && c.version === version.version) : null;
          check(!parentId || parent, 400, "invalid_parent", "Reply must belong to the same version.");
          const anchor = validateAnchor(command.anchor, version, await assetViews(actor, pkg, version, tx, false), version.type);
          const comment = {id: `comment_${hash(`${actor.uid}:${command.actionId}`).slice(0, 32)}`, version: version.version, authorEmail: actor.email, authorName: actor.name || actor.email, text: text(command.text, "Comment", 10000, true), anchor, parentId, resolved: false, createdAtMs: time};
          item.comments.push(comment);
          if (canManage(actor, pkg)) {
            const recipients = parent ? item.reviewers.filter((r) => r.email === parent.authorEmail) : item.reviewers;
            for (const recipient of recipients.filter((r) => version.reviewers.some((v) => v.email === r.email))) emit(events, pkg, actor, command.actionId, "reply", recipient, [version.title], time, [{itemId: item.id, version: version.version}]);
          } else if (parentId) emit(events, pkg, actor, command.actionId, "reply", owner(pkg), [version.title], time, [{itemId: item.id, version: version.version}]);
        } else if (command.action === "resolveComment") {
          const comment = item.comments.find((c) => c.id === identifier(command.commentId, "Comment ID"));
          check(comment, 404, "comment_not_found", "Comment not found.");
          check(typeof command.resolved === "boolean", 400, "invalid_input", "Resolved must be true or false.");
          comment.resolved = command.resolved;
        } else if (command.action === "submitReview") {
          check(Array.isArray(command.reviews) && command.reviews.length > 0 && command.reviews.length <= 40 && new Set(command.reviews.map((r) => r.itemId)).size === command.reviews.length, 400, "invalid_reviews", "Submit one decision per item.");
          const titles = [];
          const itemRefs = [];
          for (const review of command.reviews) {
            const reviewing = pkg.items.find((i) => i.id === identifier(review.itemId, "Item ID"));
            check(reviewing && reviewing.reviewers.some((r) => r.email === actor.email), 403, "not_assigned", "You are not assigned to this item.");
            const version = reviewing.versions.find((v) => v.version === review.version);
            check(version?.sentAtMs != null && review.version === reviewing.currentVersion && review.version === reviewing.sentVersion && version.reviewers.some((r) => r.email === actor.email), 409, "stale_version", "This item changed. Refresh before submitting your review.");
            check(["approved", "changes_requested"].includes(review.decision), 400, "invalid_decision", "Choose approve or request changes.");
            const decisionId = hash(`${actor.uid}:${command.actionId}:${reviewing.id}`);
            const decisionSequence = pkg.revision + 1;
            reviewing.decisions.push({id: decisionId, email: actor.email, version: review.version, decision: review.decision, summary: text(review.summary || "", "Review summary", 10000), createdAtMs: time, sequence: decisionSequence});
            titles.push(reviewing.title);
            itemRefs.push({itemId: reviewing.id, version: review.version, decisionId, decisionSequence});
          }
          emit(events, pkg, actor, command.actionId, "review_submitted", owner(pkg), titles, time, itemRefs);
          for (const event of events.values()) if (event.kind === "review_submitted") event.reviewOutcome = command.reviews.some((r) => r.decision === "changes_requested") ? "changes_requested" : "approved";
        } else if (command.action === "cancelPackage") {
          pkg.status = "canceled";
          for (const entry of pkg.items) entry.sendRequested = false;
        } else if (command.action === "reopenPackage") {
          check(!pkg.mediaPurgeLock, 409, "media_cleanup_running", "Video cleanup is finishing. Try reopening again shortly.");
          check(["approved", "canceled"].includes(pkg.status), 409, "package_open", "Package is already open.");
          pkg.status = "draft";
          pkg.closedAtMs = null;
          pkg.purgeAfterMs = null;
          // A new immutable review version makes reopening meaningful without deleting votes.
          for (const entry of pkg.items) {
            const previous = entry.versions.find((v) => v.version === entry.currentVersion);
            entry.currentVersion++;
            entry.versions.push({...structuredClone(previous), version: entry.currentVersion, sentAtMs: null, createdAtMs: time});
            entry.sendRequested = false;
          }
        }
      }
      finish(pkg, before, time);
      if (pkg.status === "approved" && before?.status !== "approved") {
        for (const [id, event] of events) if (event.kind === "review_submitted" && event.recipientEmail === pkg.ownerEmail) events.delete(id);
        emit(events, pkg, actor, command.actionId, "completed", owner(pkg), pkg.items.map((i) => i.title), time);
      }
      writeChanges(tx, ref, before, pkg, events);
      tx.set(receiptRef, {fingerprint, createdAtMs: time, actorUid: actor.uid});
    });
    return get(actor, packageId);
  }
  async function resumePending(packageId) {
    const ref = packages.doc(identifier(packageId, "Package ID"));
    return firestore.runTransaction(async (tx) => {
      const pkg = await load(tx, ref);
      if (!pkg || ["approved", "canceled"].includes(pkg.status)) return {changed: false};
      const pending = pkg.items.filter((i) => i.sendRequested && i.currentVersion !== i.sentVersion);
      if (!pending.length) return {changed: false};
      const before = structuredClone(pkg);
      const actor = {uid: pkg.ownerUid, email: pkg.ownerEmail, name: pkg.ownerName, canCreate: true, guest: false, isAdmin: false};
      const time = now();
      const events = new Map();
      for (const item of pending) await dispatchItem(pkg, item, actor, `resume:${item.id}:${item.currentVersion}`, events, time, tx);
      if (stable(pkg) === stable(before)) return {changed: false};
      finish(pkg, before, time);
      writeChanges(tx, ref, before, pkg, events);
      return {changed: true};
    });
  }
  async function importSource(source) {
    check(source && String(source.formId) === "1138857", 400, "invalid_source", "Unsupported Creative Request form.");
    const submissionId = identifier(String(source.submissionId), "Submission ID");
    const id = `pco_1138857_${submissionId}`;
    const ref = firestore.collection(COLLECTIONS.sources).doc(id);
    const record = {id, title: text(source.title, "Source title", 240, true), brief: text(source.brief || "", "Source brief", 50000), submittedAtMs: source.submittedAtMs, formId: "1138857", submissionId};
    check(Number.isSafeInteger(record.submittedAtMs) && record.submittedAtMs > 0, 400, "invalid_date", "Submission timestamp is required.");
    return firestore.runTransaction(async (tx) => {
      const snapshot = await tx.get(ref);
      if (snapshot.exists) return snapshot.data();
      tx.set(ref, record);
      return record;
    });
  }
  return {list, get, execute, resumePending, importSource};
}
