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
  makeFile = (blob, filename) => new File([blob], filename, {type: "image/png"}),
  newActionId = () => crypto.randomUUID(),
}) {
  const projectSnapshot = structuredClone(project);
  const draftTitle = formText(title ?? projectSnapshot?.name, "Approval title", 240, true);
  const draftBrief = formText(brief, "Brief", 50000);
  const draftCaption = formText(caption, "Caption", 100000);
  const draftReviewers = uniqueReviewers(reviewers);
  const createId = newActionId();
  const captionId = newActionId();
  let rendered;
  let entries;
  let packageId = null;
  let captionSaved = false;
  let pending;
  let result;

  async function prepare(onProgress) {
    if (!rendered) {
      onProgress("Rendering artwork…");
      // A failed render may retry, but it always receives the original project.
      const images = await renderPngs(structuredClone(projectSnapshot));
      if (!Array.isArray(images) || images.length < 1 || images.length > 8) {
        throw new Error("Prepare between 1 and 8 image slides for this approval.");
      }
      rendered = Array.from(images, image => image && ({...image}));
    }
    if (!entries) {
      onProgress("Preparing PNG files…");
      // Validate the entire batch before creating any remote draft or upload.
      const files = await Promise.all(rendered.map(image => imageFile(image, makeFile)));
      entries = files.map((file, index) => ({
        file, key: newActionId(), createId: newActionId(), completeId: newActionId(), saveId: newActionId(),
        title: files.length === 1 ? draftTitle : itemTitle(draftTitle, ` — Slide ${index + 1}`),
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
    for (const [index, entry] of entries.entries()) {
      if (!entry.assetId) {
        onProgress(`Uploading image ${index + 1} of ${entries.length}…`);
        entry.assetId = await client.upload(packageId, entry, "image", progress => {
          if (Number.isFinite(progress)) {
            const percentage = Math.round(Math.max(0, Math.min(1, progress)) * 100);
            onProgress(`Uploading image ${index + 1} of ${entries.length} (${percentage}%)…`);
          }
        });
      }
      if (!entry.saved) {
        onProgress(`Adding image ${index + 1} of ${entries.length} to the draft…`);
        await client.execute("saveItem", {
          packageId, title: entry.title, type: "image", reviewers: draftReviewers,
          content: {assetIds: [entry.assetId]},
        }, entry.saveId);
        entry.saved = true;
      }
    }
    if (draftCaption && !captionSaved) {
      onProgress("Adding caption to the draft…");
      await client.execute("saveItem", {
        packageId, title: itemTitle(draftTitle, " — Caption"), type: "copy", reviewers: draftReviewers,
        content: {text: draftCaption},
      }, captionId);
      captionSaved = true;
    }
    result = {packageId, url: `/approvals?packageId=${encodeURIComponent(packageId)}`};
    return result;
  }

  return {
    get packageId() { return packageId; },
    run(onProgress = () => {}) {
      if (result) return Promise.resolve(result);
      if (!pending) pending = Promise.resolve().then(() => perform(onProgress)).finally(() => { pending = null; });
      return pending;
    },
  };
}
