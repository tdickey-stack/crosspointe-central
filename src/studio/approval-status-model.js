import {CP27_ID, activeArtwork, collectionSource} from "./cp27-model.js";
import {projectForCloud, socialSlideForCloud} from "./persistence.js";
import {
  getGraphicAccentTextColor,
  getSocialProjectSlides,
  getSocialSwipeCue,
  isGraphicTemplateId,
  isSocialTemplateId,
  migrateLegacyStudioProject,
  supportsHeroLogoTemplate,
} from "./templates.js";

const ARTWORK_FINGERPRINT_SCHEMA = 1;
const SHA256_HEX = /^[a-f0-9]{64}$/i;
const LABELS = {
  not_submitted: "Not submitted",
  draft: "Draft",
  processing: "Preparing review",
  in_review: "Waiting for review",
  changes_requested: "Needs changes",
  approved: "Approved",
  canceled: "Canceled",
  unsubmitted_changes: "Unsubmitted changes",
};

// A collection can have separate review requests for every card and size.
export function packagesForArtwork(project, packages) {
  if (project.templateId !== CP27_ID) return packages;
  const {key} = collectionSource(project.content);
  return packages.filter(pkg => pkg.studioItems?.some(item =>
    item.studioSource?.projectId === project.id && item.studioSource.key === key));
}

function artworkSlides(project) {
  if (!isGraphicTemplateId(project?.templateId) || !project.content) return [];
  if (project.templateId === CP27_ID) {
    const {key, label} = collectionSource(project.content);
    return [{id: key, label, templateId: CP27_ID, content: project.content}];
  }
  if (isSocialTemplateId(project.templateId)) return getSocialProjectSlides(project);
  return [{id: "primary", templateId: project.templateId, content: project.content}];
}

function artworkInputs(project) {
  const normalized = migrateLegacyStudioProject(project);
  const isSocial = isSocialTemplateId(normalized?.templateId);
  const isCarousel = isSocial && normalized.postMode === "carousel";
  return artworkSlides(normalized).map(({id, templateId, content}) => {
    if (templateId === CP27_ID) {
      return [id, [ARTWORK_FINGERPRINT_SCHEMA, templateId, activeArtwork(content)]];
    }
    const persisted = isSocial
      ? socialSlideForCloud({templateId, content}, normalized.templateId, normalized.id, normalized.postMode).content
      : projectForCloud(normalized, normalized.ownerUid).content;
    const {backgroundImageStoragePath, backgroundImageUrl, heroMode, heroLogoStoragePath, ...renderFields} = persisted;
    for (const field of [
      "backgroundImageSource", "unsplashPhotoId", "unsplashPhotographerName", "unsplashPhotographerUrl",
      "unsplashPhotoUrl", "heroLogoSource", "heroLogoLibraryId", "heroLogoName", "accentTextColor", "swipeCue",
    ]) delete renderFields[field];

    // Use the stored asset identity when a download URL can refresh. A local
    // image preview has no stored identity, so its data remains part of the input.
    renderFields.backgroundImage = backgroundImageStoragePath || backgroundImageUrl || content.backgroundImage || "";
    if (supportsHeroLogoTemplate(templateId) && content.heroMode === "logo") {
      renderFields.heroMode = "logo";
      renderFields.heroLogo = heroLogoStoragePath || content.heroLogo || "";
    } else {
      renderFields.heroMode = heroMode;
    }
    renderFields.accentTextColor = getGraphicAccentTextColor(content, templateId);
    if (isCarousel) renderFields.swipeCue = getSocialSwipeCue(content, templateId);
    return [id, [ARTWORK_FINGERPRINT_SCHEMA, templateId, isCarousel, renderFields]];
  });
}

export function studioArtworkKey(project) {
  const inputs = artworkInputs(project);
  inputs.sort(([first], [second]) => first < second ? -1 : first > second ? 1 : 0);
  return JSON.stringify(inputs);
}

export async function studioArtworkFingerprints(project) {
  const encoder = new TextEncoder();
  return Object.fromEntries(await Promise.all(artworkInputs(project).map(async ([id, input]) => {
    const digest = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(input)));
    const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    return [id, fingerprint];
  })));
}

function statusForApprovalItem(item) {
  if (item.currentVersion > (item.sentVersion ?? 0)) return item.sendRequested ? "processing" : "draft";
  return ["draft", "processing", "in_review", "changes_requested", "approved", "canceled"].includes(item.status)
    ? item.status : "draft";
}

function canCompareFingerprint(value) {
  return typeof value === "string" && SHA256_HEX.test(value);
}

function approvalRow(key, label, item, currentFingerprint) {
  if (!item) {
    return {key, label, status: "not_submitted", statusLabel: LABELS.not_submitted, edited: false, comparisonUnknown: false};
  }
  const expectedFingerprint = item.studioSource.artworkFingerprint;
  const comparisonUnknown = item.type === "image" &&
    !(canCompareFingerprint(expectedFingerprint) && canCompareFingerprint(currentFingerprint));
  const edited = item.type === "image" && !comparisonUnknown &&
    currentFingerprint.toLowerCase() !== expectedFingerprint.toLowerCase();
  const status = statusForApprovalItem(item);
  return {
    id: item.id,
    key,
    label,
    version: item.currentVersion,
    status,
    statusLabel: comparisonUnknown ? `${LABELS[status]} (submitted version)` : LABELS[status],
    edited,
    comparisonUnknown,
  };
}

export function studioApprovalStatus(project, pkg, fingerprints = {}) {
  const currentSlides = artworkSlides(project);
  const linkedItems = new Map((pkg?.studioItems || [])
    .filter(item => item?.studioSource && item.studioSource.projectId === project?.id)
    .map(item => [`${item.type}:${item.studioSource.key}`, item]));
  const items = currentSlides.map(({id, label}, index) => approvalRow(
    id,
    label || (currentSlides.length > 1 ? `Slide ${index + 1}` : "Graphic"),
    linkedItems.get(`image:${id}`),
    fingerprints?.[id],
  ));
  const caption = linkedItems.get("copy:caption");
  if (caption) items.push(approvalRow("caption", "Post copy", caption));

  const editedCount = items.filter(item => item.edited).length;
  const unknownCount = items.filter(item => item.comparisonUnknown).length;
  const approvedCount = items.filter(item => item.status === "approved").length;
  const totalCount = items.length;
  const statuses = new Set(items.map(item => item.status));
  const status = pkg?.status === "canceled" ? "canceled"
    : editedCount ? "unsubmitted_changes"
    : ["changes_requested", "draft", "processing", "in_review", "not_submitted", "canceled"]
      .find(value => statuses.has(value)) || (totalCount ? "approved" : "not_submitted");
  const label = status === "approved" && unknownCount ? "Approved (submitted version)" : LABELS[status];
  return {status, label, items, editedCount, unknownCount, approvedCount, totalCount};
}
