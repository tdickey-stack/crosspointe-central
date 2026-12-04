export const ITEM_TYPES = {
  image: { label: "Image", color: "violet" },
  video: { label: "Video", color: "rose" },
  copy: { label: "Copy", color: "blue" },
  pdf: { label: "PDF", color: "ochre" },
  webpage: { label: "Webpage", color: "green" },
};

export const STATUS_LABELS = {
  draft: "Draft",
  in_review: "In review",
  changes_requested: "Changes requested",
  approved: "Approved",
  canceled: "Canceled",
  processing: "Processing",
};

export const GENERAL_ANCHOR = { kind: "general" };

const imageFormats = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};
const formats = {
  image: imageFormats,
  webpage: imageFormats,
  video: { mp4: "video/mp4", mov: "video/quicktime" },
  pdf: { pdf: "application/pdf" },
};

export function isLocalHostname(hostname) {
  return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(hostname);
}

export function isLocalPreview({ hostname, search }) {
  return isLocalHostname(hostname) && new URLSearchParams(search).get("preview") === "1";
}

export function emailKey(email) {
  return String(email || "").trim().toLowerCase();
}

export function isClosed(pkg) {
  return ["approved", "canceled"].includes(pkg.status);
}

export function availableToSend(item) {
  return item.currentVersion > (item.sentVersion || 0) && !item.sendRequested && item.reviewers?.length > 0;
}

export function reviewDecision(item, actor) {
  return [...(item.decisions || [])].reverse().find(decision =>
    decision.version === item.sentVersion && emailKey(decision.email) === emailKey(actor.email)
  );
}

export function canReviewItem(pkg, item, actor) {
  return !isClosed(pkg) && item.sentVersion > 0 && item.currentVersion === item.sentVersion &&
    (item.reviewers || []).some(person => emailKey(person.email) === emailKey(actor.email));
}

export function partitionReviewDrafts(pkg, actor, drafts) {
  const items = new Map(pkg.items.map(item => [item.id, item]));
  const ready = [];
  const stale = [];
  for (const draft of Object.values(drafts)) {
    const item = items.get(draft.itemId);
    if (!draft.outdated && item && canReviewItem(pkg, item, actor) && draft.version === item.sentVersion) {
      const { itemId, version, decision, summary } = draft;
      ready.push({ itemId, version, decision, summary: summary.trim() });
    } else {
      stale.push(draft);
    }
  }
  return { ready, stale };
}

export function fileRules(type) {
  const supported = formats[type] || {};
  return {
    supported,
    accept: [...new Set(Object.values(supported)), ...Object.keys(supported).map(extension => `.${extension}`)].join(","),
    maxBytes: type === "video" ? 1024 ** 3 : 25 * 1024 ** 2,
  };
}

export function uploadDescriptor(file, type) {
  const { supported, maxBytes } = fileRules(type);
  const extension = file.name.toLowerCase().split(".").at(-1);
  const contentType = supported[extension];
  if (!contentType) throw Error(`${file.name} is not an accepted ${ITEM_TYPES[type].label.toLowerCase()} file.`);
  if (!file.size || file.size > maxBytes) {
    throw Error(`${file.name} must be between 1 byte and ${type === "video" ? "1 GiB" : "25 MiB"}.`);
  }
  return { fileName: file.name, contentType, size: file.size };
}

export function safePreviewUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

export function createPin(bounds, clientX, clientY, page, assetId) {
  if (!bounds.width || !bounds.height) return null;
  const normalize = (value, start, extent) => {
    const fraction = Math.max(0, Math.min(1, (value - start) / extent));
    return Math.round(fraction * 10000) / 10000;
  };
  return {
    kind: "pin",
    x: normalize(clientX, bounds.left, bounds.width),
    y: normalize(clientY, bounds.top, bounds.height),
    page,
    assetId,
  };
}

export function textAnchor(text, start, end) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > text.length || end <= start) return null;
  const quote = text.slice(start, end);
  return quote.trim() ? { kind: "text", start, end, quote } : null;
}

export function rangeTextAnchor(container, selection, text) {
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const range = selection.getRangeAt(0);
  if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) return null;
  const prefix = range.cloneRange();
  prefix.selectNodeContents(container);
  prefix.setEnd(range.startContainer, range.startOffset);
  const start = prefix.toString().length;
  return textAnchor(text, start, start + range.toString().length);
}

export function videoTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  const secs = String(whole % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${secs}` : `${minutes}:${secs}`;
}

export function formatDueDate(value) {
  if (!value) return "";
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(+date) ? date.toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  }) : "";
}

export function formatTime(value) {
  if (!Number.isFinite(value) || !value) return "";
  return new Date(value).toLocaleString("en-US", {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago",
  });
}

export function packageSummary(pkg) {
  return {
    ...pkg,
    itemCount: pkg.items.length,
    approvedItemCount: pkg.items.filter(item => item.status === "approved").length,
  };
}
