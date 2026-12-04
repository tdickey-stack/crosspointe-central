/* eslint-disable require-jsdoc, max-len */
import {createHash} from "node:crypto";

export const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
export const TYPES = ["image", "video", "copy", "pdf", "webpage"];
export class ApprovalError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "ApprovalError";
    this.status = status;
    this.statusCode = status;
    this.code = code;
  }
}
export function check(condition, status, code, message) {
  if (!condition) throw new ApprovalError(status, code, message);
}
export function hash(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}
export function email(value) {
  const result = String(value || "").trim().toLowerCase();
  check(result.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result), 400, "invalid_email", "A valid email is required.");
  return result;
}
export function identifier(value, label = "ID") {
  check(typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(value), 400, "invalid_id", `${label} is invalid.`);
  return value;
}
export function text(value, label, max = 20000, required = false) {
  check(typeof value === "string" && value.length <= max && (!required || value.trim()), 400, "invalid_input", `${label} is required and must be at most ${max} characters.`);
  return value.trim();
}
export function dueDate(value) {
  const parsed = typeof value === "string" ? new Date(`${value}T00:00:00Z`) : new Date(NaN);
  check(value === "" || (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value), 400, "invalid_date", "Due date must be YYYY-MM-DD.");
  return value;
}
export function normalizeReviewers(value) {
  check(Array.isArray(value) && value.length >= 1 && value.length <= 40, 400, "invalid_reviewers", "Assign between 1 and 40 reviewers.");
  const result = value.map((r) => ({email: email(r.email), name: text(r.name || "", "Reviewer name", 160)}));
  check(new Set(result.map((r) => r.email)).size === result.length, 400, "duplicate_reviewer", "Each reviewer must be unique.");
  return result;
}
export function canManage(actor, pkg) {
  return !!actor && !actor.guest && !!actor.canCreate && (!!actor.isAdmin || actor.uid === pkg.ownerUid);
}
export function assertPackageScope(actor, packageId) {
  check(!actor.guestPackageId || actor.guestPackageId === packageId, 403, "forbidden", "This link only opens its assigned approval.");
}
export function assertActor(actor) {
  check(actor && typeof actor.uid === "string" && actor.uid, 401, "unauthenticated", "Sign in to continue.");
  return {...actor, email: email(actor.email)};
}
export function visibleVersions(actor, item) {
  if (!item.reviewers.some((r) => r.email === actor.email)) return [];
  return item.versions.filter((v) => v.sentAtMs != null && v.reviewers.some((r) => r.email === actor.email));
}
export function canView(actor, pkg, now) {
  if (actor.guestPackageId && actor.guestPackageId !== pkg.id) return false;
  if (canManage(actor, pkg)) return true;
  if (pkg.purgeAfterMs != null && now >= pkg.purgeAfterMs) return false;
  return pkg.items.some((item) => visibleVersions(actor, item).length > 0);
}
export function latestDecisions(item, version) {
  const latest = new Map();
  for (const d of item.decisions.filter((entry) => entry.version === version).sort((a, b) => a.sequence - b.sequence)) latest.set(d.email, d);
  return latest;
}
export function itemStatus(item) {
  if (item.currentVersion !== item.sentVersion) return item.sendRequested ? "processing" : "draft";
  if (!item.sentVersion) return "draft";
  const votes = latestDecisions(item, item.sentVersion);
  if (item.reviewers.some((r) => votes.get(r.email)?.decision === "changes_requested")) return "changes_requested";
  return item.reviewers.every((r) => votes.get(r.email)?.decision === "approved") ? "approved" : "in_review";
}
export function refresh(pkg, now) {
  for (const item of pkg.items) item.status = itemStatus(item);
  pkg.participantEmails = [...new Set(pkg.items.flatMap((item) => item.reviewers.filter((r) => visibleVersions({email: r.email}, item).length).map((r) => r.email)))].sort();
  if (pkg.status !== "canceled") {
    const statuses = pkg.items.map((item) => item.status);
    pkg.status = statuses.length && statuses.every((s) => s === "approved") ? "approved" : statuses.includes("changes_requested") ? "changes_requested" : pkg.items.some((i) => i.sentVersion) ? "in_review" : "draft";
  }
  if (["approved", "canceled"].includes(pkg.status)) {
    if (pkg.closedAtMs == null) pkg.closedAtMs = now;
    pkg.purgeAfterMs = pkg.closedAtMs + RETENTION_MS;
  } else {
    pkg.closedAtMs = null;
    pkg.purgeAfterMs = null;
  }
}
export function validateContent(type, content) {
  check(TYPES.includes(type), 400, "invalid_type", "Choose a supported item type.");
  check(content && typeof content === "object", 400, "invalid_content", "Content is required.");
  const body = text(content.text || "", "Content", 100000, type === "copy");
  const url = text(content.url || "", "URL", 3000);
  const assetIds = content.assetIds || [];
  check(Array.isArray(assetIds) && assetIds.length <= 20 && new Set(assetIds).size === assetIds.length, 400, "invalid_assets", "Select up to 20 unique assets.");
  assetIds.forEach((id) => identifier(id, "Asset ID"));
  if (type === "webpage") {
    let parsed;
    try {
      parsed = new URL(url);
    } catch {/* validated below */}
    check(parsed?.protocol === "https:" && !parsed.username && !parsed.password, 400, "invalid_url", "Webpage preview must use an HTTPS URL.");
  }
  check(type === "copy" || assetIds.length > 0, 400, "missing_assets", "This item needs at least one uploaded asset.");
  check(type !== "copy" || assetIds.length === 0, 400, "invalid_assets", "Copy items use plain text.");
  return {text: body, url: type === "webpage" ? url : "", assetIds};
}
export function validateAssets(type, assetIds, assets) {
  check(Array.isArray(assets) && assets.length === assetIds.length && assetIds.every((id) => assets.some((a) => a.id === id)), 400, "invalid_assets", "Some assets are unavailable.");
  const accepts = {image: ["image/jpeg", "image/png", "image/webp"], webpage: ["image/jpeg", "image/png", "image/webp"], pdf: ["application/pdf"], video: ["video/mp4", "video/quicktime"]};
  for (const asset of assets) check(accepts[type]?.includes(asset.contentType), 400, "asset_type_mismatch", "The uploaded asset does not match this item type.");
}
export function validateAnchor(anchor, version, assets, type) {
  if (anchor == null) return {kind: "general"};
  check(anchor && typeof anchor === "object", 400, "invalid_anchor", "Invalid comment anchor.");
  if (anchor.kind === "general") return {kind: "general"};
  if (anchor.kind === "text") {
    check(type === "copy" && Number.isInteger(anchor.start) && Number.isInteger(anchor.end) && anchor.start >= 0 && anchor.end > anchor.start && anchor.end <= version.text.length && anchor.quote === version.text.slice(anchor.start, anchor.end), 400, "invalid_anchor", "Select text in this version.");
    return {kind: "text", start: anchor.start, end: anchor.end, quote: anchor.quote};
  }
  if (anchor.kind === "pin") {
    const asset = assets.find((a) => a.id === anchor.assetId);
    check(["image", "pdf", "webpage"].includes(type) && asset && [anchor.x, anchor.y].every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1) && Number.isInteger(anchor.page) && anchor.page >= 1 && (type === "pdf" ? Number.isInteger(asset.pageCount) && anchor.page <= asset.pageCount : anchor.page === 1), 400, "invalid_anchor", "Pin must refer to a valid page and position.");
    return {kind: "pin", assetId: anchor.assetId, x: anchor.x, y: anchor.y, page: anchor.page};
  }
  if (anchor.kind === "time") {
    const duration = Math.max(...assets.map((a) => Number(a.duration) || 0));
    check(type === "video" && typeof anchor.seconds === "number" && Number.isFinite(anchor.seconds) && anchor.seconds >= 0 && duration > 0 && anchor.seconds <= duration, 400, "invalid_anchor", "Timestamp must be within the video.");
    return {kind: "time", seconds: anchor.seconds};
  }
  throw new ApprovalError(400, "invalid_anchor", "Unsupported comment anchor.");
}
