import {CP27_ID, collectionSource} from "./cp27-model.js";
import {getSocialProjectSlides, isSocialTemplateId} from "./templates.js";
import {studioArtworkFingerprints} from "./approval-status-model.js";

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const PLAIN_EMAIL = /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

export function studioApprovalsAccess(userData) {
  const permission = userData?.active === true ? userData.pageAccess?.approvals : null;
  return {
    canOpen: ["view", "propose", "edit", "approve", "admin"].includes(permission),
    canCreate: ["edit", "approve", "admin"].includes(permission),
  };
}

function reviewerEmail(value) {
  const email = typeof value === "string" && !/[\r\n]/.test(value) ? value.trim().toLowerCase() : "";
  if (!PLAIN_EMAIL.test(email) || email.length > 254 || email.split("@")[0].length > 64) {
    throw new Error("Enter plain email addresses for the reviewers.");
  }
  return email;
}

function uniqueReviewers(reviewers) {
  if (!Array.isArray(reviewers) || reviewers.length < 1 || reviewers.length > 40) {
    throw new Error("Choose between 1 and 40 reviewers.");
  }
  const result = Array.from(reviewers, reviewer => ({
    email: reviewerEmail(reviewer?.email),
    name: formText(reviewer?.name ?? "", "Reviewer name", 160),
  }));
  if (new Set(result.map(reviewer => reviewer.email)).size !== result.length) {
    throw new Error("Each reviewer must have a different email address.");
  }
  return result;
}

export function parseApprovalReviewers(value) {
  if (typeof value !== "string") throw new Error("Enter the reviewers’ email addresses.");
  return uniqueReviewers(value.split(/[,;\r\n]+/).map(email => email.trim()).filter(Boolean)
    .map(email => ({email, name: ""})));
}

export function studioApprovalSources(project, caption = "") {
  if (project?.templateId === CP27_ID) return [collectionSource(project.content)];
  const slides = isSocialTemplateId(project?.templateId) ? getSocialProjectSlides(project) : [{id: "primary"}];
  return [
    ...slides.map((slide, index) => ({key: slide.id, type: "image", label: slides.length > 1 ? `Slide ${index + 1}` : "Graphic"})),
    ...(caption.trim() ? [{key: "caption", type: "copy", label: "Post copy"}] : []),
  ];
}

export function studioApprovalMappings(project, pkg, caption = "") {
  return Object.fromEntries(studioApprovalSources(project, caption).map(source => [source.key,
    pkg.items.find(item => item.studioSource?.projectId === project.id && item.studioSource.key === source.key)?.id ?? null,
  ]));
}

async function fingerprint(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function formText(value, label, limit, required = false) {
  if (typeof value !== "string" || value.length > limit || (required && !value.trim())) {
    throw new Error(`${label} ${required ? "is required and " : ""}must be at most ${limit.toLocaleString("en-US")} characters.`);
  }
  return value.trim();
}

function itemTitle(title, suffix) {
  return `${title.slice(0, 240 - suffix.length)}${suffix}`;
}

async function imageFile(image, makeFile) {
  const {blob, filename, width, height} = image || {};
  if (!blob || blob.type !== "image/png" || !Number.isSafeInteger(blob.size) ||
      blob.size < PNG_SIGNATURE.length || blob.size > MAX_IMAGE_BYTES ||
      typeof blob.slice !== "function" || typeof filename !== "string" ||
      !filename.trim() || filename.length > 255 ||
      !Number.isSafeInteger(width) || width < 1 || !Number.isSafeInteger(height) || height < 1) {
    throw new Error("Every slide must be a PNG image no larger than 25 MiB with valid dimensions and a filename.");
  }
  const signature = new Uint8Array(await blob.slice(0, PNG_SIGNATURE.length).arrayBuffer());
  if (!PNG_SIGNATURE.every((byte, index) => signature[index] === byte)) {
    throw new Error("Studio could not prepare a valid PNG for every slide.");
  }
  const file = makeFile(blob, filename);
  if (!file || file.type !== "image/png" || file.size !== blob.size ||
      typeof file.name !== "string" || !file.name.trim() || file.name.length > 255) {
    throw new Error("Studio could not prepare the PNG upload files.");
  }
  return file;
}

export function createStudioApprovalHandoff({
  client, project, title, brief = "", reviewers, caption = "", renderPngs,
  targetPackage = null, mappings = {},
  makeFile = (blob, filename) => new File([blob], filename, {type: "image/png"}),
  newActionId = () => crypto.randomUUID(),
}) {
  const projectSnapshot = structuredClone(project);
  if (typeof projectSnapshot?.id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(projectSnapshot.id)) {
    throw new Error("Save this Studio project before preparing an approval.");
  }
  const target = targetPackage ? structuredClone(targetPackage) : null;
  if (target && ["approved", "canceled"].includes(target.status)) {
    throw new Error("Reopen this package in Approvals before adding a revision.");
  }
  const selectedMappings = {...mappings};
  const draftTitle = formText(title ?? projectSnapshot?.name, "Approval title", 240, true);
  const draftBrief = formText(brief, "Brief", 50000);
  const draftCaption = formText(caption, "Caption", 100000);
  const sources = studioApprovalSources(projectSnapshot, draftCaption);
  const mappedIds = sources.map(source => selectedMappings[source.key]).filter(Boolean);
  if (new Set(mappedIds).size !== mappedIds.length) throw new Error("Choose a different approval item for each slide or caption.");
  const draftReviewers = !target || sources.some(source => !selectedMappings[source.key]) ? uniqueReviewers(reviewers) : [];
  const createId = newActionId();
  const saveId = newActionId();
  const sendId = newActionId();
  let rendered;
  let entries;
  let packageId = target?.id || null;
  let checkedTarget = false;
  let pending;
  let result;
  let sendPlan;
  let sending;
  let sentResult;

  async function prepare(onProgress) {
    if (target && !checkedTarget) {
      const current = await client.get(target.id);
      if (!current.canManage) throw new Error("You no longer have permission to update this approval.");
      if (["approved", "canceled"].includes(current.package.status)) throw new Error("Reopen this package in Approvals before adding a revision.");
      for (const source of sources) {
        const id = selectedMappings[source.key];
        const bound = current.package.items.find(item => item.studioSource?.projectId === projectSnapshot.id && item.studioSource.key === source.key);
        if (bound && bound.id !== id) throw new Error("This artwork already has a linked review item. Close and reopen this dialog to revise that item.");
        if (!id) continue;
        const selected = target.items.find(item => item.id === id);
        const latest = current.package.items.find(item => item.id === id);
        if (!selected || selected.type !== source.type || !latest || selected.currentVersion !== latest.currentVersion) {
          throw new Error("This approval changed. Close and reopen this dialog to load the latest items.");
        }
        if (latest.studioSource && (latest.studioSource.projectId !== projectSnapshot.id || latest.studioSource.key !== source.key)) {
          throw new Error("That approval item is already linked to different Studio artwork.");
        }
      }
      checkedTarget = true;
    }
    if (!rendered) {
      onProgress("Rendering artwork…");
      // A failed render may retry, but it always receives the original project.
      const images = await renderPngs(structuredClone(projectSnapshot));
      if (!Array.isArray(images) || images.length < 1 || images.length > 8 || images.length !== sources.filter(source => source.type === "image").length) {
        throw new Error("Studio must prepare one PNG for every slide in this approval.");
      }
      rendered = Array.from(images, image => image && ({...image}));
    }
    if (!entries) {
      onProgress("Preparing PNG files…");
      // Validate the entire batch before creating any remote draft or upload.
      const files = await Promise.all(rendered.map(image => imageFile(image, makeFile)));
      const artworkFingerprints = await studioArtworkFingerprints(projectSnapshot);
      entries = await Promise.all(sources.map(async (source, index) => {
        const file = source.type === "image" ? files[index] : null;
        const item = target?.items.find(item => item.id === selectedMappings[source.key]);
        const digest = await fingerprint(file ? await file.arrayBuffer() : new TextEncoder().encode(draftCaption));
        const unchanged = item?.studioSource?.projectId === projectSnapshot.id && item.studioSource.key === source.key && item.studioSource.fingerprint === digest;
        return {
          ...source, file, itemId: item?.id, expectedVersion: item?.currentVersion,
          createId: newActionId(), completeId: newActionId(), fingerprint: digest,
          ...(source.type === "image" && artworkFingerprints[source.key] ? {artworkFingerprint: artworkFingerprints[source.key]} : {}),
          title: item?.title || (projectSnapshot.templateId === CP27_ID
            ? itemTitle(draftTitle, " — " + source.label)
            : itemTitle(draftTitle, source.type === "copy" ? " — Caption" : files.length > 1 ? ` — Slide ${index + 1}` : "")),
          unchanged,
          refreshArtwork: Boolean(unchanged && source.type === "image" && artworkFingerprints[source.key] && item.studioSource.artworkFingerprint !== artworkFingerprints[source.key]),
          existingAssetIds: item?.versions.find(version => version.version === item.currentVersion)?.assetIds,
        };
      }));
    }
  }

  async function perform(onProgress) {
    await prepare(onProgress);
    if (!packageId) {
      onProgress("Preparing approval draft…");
      const created = await client.execute("createPackage", {title: draftTitle, brief: draftBrief}, createId);
      const id = created?.package?.id;
      if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) {
        throw new Error("Central did not return the approval draft. Try again to recover it.");
      }
      packageId = id;
    }
    const changed = entries.filter(entry => !entry.unchanged);
    const images = changed.filter(entry => entry.type === "image");
    for (const [index, entry] of images.entries()) {
      if (!entry.assetId) {
        onProgress(`Uploading image ${index + 1} of ${images.length}…`);
        entry.assetId = await client.upload(packageId, entry, "image", progress => {
          if (Number.isFinite(progress)) {
            const percentage = Math.round(Math.max(0, Math.min(1, progress)) * 100);
            onProgress(`Uploading image ${index + 1} of ${images.length} (${percentage}%)…`);
          }
        });
      }
    }
    let savedPackage = target;
    const saves = entries.filter(entry => !entry.unchanged || entry.refreshArtwork);
    if (saves.length) {
      onProgress(target ? "Saving revised items…" : "Attaching items to the draft…");
      const saved = await client.execute("saveStudioItems", {
        packageId, projectId: projectSnapshot.id,
        entries: saves.map(entry => ({key: entry.key, type: entry.type, title: entry.title,
          ...(entry.itemId ? {itemId: entry.itemId, expectedVersion: entry.expectedVersion} : {reviewers: draftReviewers}),
          content: entry.type === "image" ? {assetIds: entry.unchanged ? entry.existingAssetIds : [entry.assetId]} : {text: draftCaption}, fingerprint: entry.fingerprint,
          ...(entry.artworkFingerprint ? {artworkFingerprint: entry.artworkFingerprint} : {}),
          ...(entry.refreshArtwork ? {refreshArtwork: true} : {}),
        })),
      }, saveId);
      savedPackage = saved.package;
    }
    // Freeze only this submission's versions, including previously saved drafts.
    // A receipt retry returns the latest package, so never infer intended versions
    // from that response: another manager may already have edited an item again.
    sendPlan = entries.flatMap(entry => {
      const original = target?.items.find(item => item.id === entry.itemId);
      if (entry.unchanged && (original.sentVersion === original.currentVersion || original.sendRequested)) return [];
      const item = savedPackage?.items.find(item => item.studioSource?.projectId === projectSnapshot.id && item.studioSource.key === entry.key);
      if (!item) throw new Error("Central could not confirm the saved items. Retry to recover this approval.");
      return [{id: item.id, version: entry.unchanged ? entry.expectedVersion : (entry.expectedVersion || 0) + 1}];
    });
    result = {packageId, url: `/approvals?packageId=${encodeURIComponent(packageId)}`,
      changedCount: changed.length, revisedCount: changed.filter(entry => entry.itemId).length,
      unchangedCount: entries.length - changed.length, sendableCount: sendPlan.length};
    return result;
  }

  function run(onProgress = () => {}) {
    if (result) return Promise.resolve(result);
    if (!pending) pending = Promise.resolve().then(() => perform(onProgress)).finally(() => { pending = null; });
    return pending;
  }

  return {
    get packageId() { return packageId; },
    get prepared() { return Boolean(result); },
    run,
    send(onProgress = () => {}) {
      if (sentResult) return Promise.resolve(sentResult);
      if (!sending) sending = (async () => {
        const prepared = await run(onProgress);
        let queuedCount = 0;
        if (sendPlan.length) {
          onProgress("Sending for review…");
          const response = await client.execute("sendItems", {packageId,
            itemIds: sendPlan.map(item => item.id),
            expectedVersions: Object.fromEntries(sendPlan.map(item => [item.id, item.version])),
          }, sendId);
          for (const planned of sendPlan) {
            const item = response.package.items.find(item => item.id === planned.id);
            if (item?.versions.some(version => version.version === planned.version && version.sentAtMs != null)) continue;
            if (item?.currentVersion === planned.version && item.sendRequested) queuedCount++;
            else throw new Error("This review version changed before it could be sent. Close and reopen this dialog to review the latest artwork.");
          }
        }
        sentResult = {...prepared, sent: true, sentCount: sendPlan.length - queuedCount, queuedCount};
        return sentResult;
      })().finally(() => { sending = null; });
      return sending;
    },
  };
}
