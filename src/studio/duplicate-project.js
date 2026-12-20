import {isScopedProjectAssetPath} from "./persistence.js";
import {CP27_ID} from "./cp27-model.js";
import {LEGACY_POLICY_TEMPLATE_ID, migrateLegacyStudioProject} from "./templates.js";

const COPY_SUFFIX = " (Copy)";
const COPY_CONTENT_FIELDS = [
  "schemaVersion", "projectKind", "templateId", "legacyTemplateId",
  "sourceType", "sourceId", "sourceEventId", "sourceUrl", "sourceUpdatedAt",
  "documentSettings", "pages", "postMode", "primarySlideId", "primaryTemplateId",
  "carouselSlides", "content",
];
const IMAGE_EXTENSIONS = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

function newId() {
  return globalThis.crypto?.randomUUID?.() ||
    `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function createCopy(project, user) {
  const source = project.templateId === LEGACY_POLICY_TEMPLATE_ID
    ? migrateLegacyStudioProject(project)
    : project;
  const copiedFields = Object.fromEntries(COPY_CONTENT_FIELDS
    .filter((field) => Object.hasOwn(source, field))
    .map((field) => [field, source[field]]));
  const name = (String(project.name || "").trim() || "Untitled project")
    .slice(0, 80 - COPY_SUFFIX.length)
    .replace(/[\uD800-\uDBFF]$/u, "")
    .trimEnd();
  const timestamp = new Date().toISOString();
  const copy = {
    ...structuredClone(copiedFields),
    id: `studio-${newId()}`,
    name: `${name}${COPY_SUFFIX}`,
    status: "draft",
    createdAt: timestamp,
    updatedAt: timestamp,
    ...(user?.uid ? {ownerUid: user.uid} : {}),
    shared: false,
    cloudBacked: false,
  };
  for (const page of copy.pages || []) delete page.cloudBacked;
  return copy;
}

function collectProjectImages(copy, sourceId, cloud) {
  const images = [];
  function collect(target, pathField, urlField, kind, onCopied) {
    const sourcePath = target[pathField];
    const imageUrl = target[urlField];
    const inlineImage = typeof imageUrl === "string" && imageUrl.startsWith("data:image/")
      ? imageUrl
      : "";
    if (!sourcePath && (!cloud || !inlineImage)) return;
    if (sourcePath && !isScopedProjectAssetPath(sourcePath, sourceId)) {
      throw new Error("An uploaded image does not belong to the original Studio project.");
    }
    // The first save grants access to the destination folder. Its content must
    // be valid before the destination assets and their URLs exist.
    target[pathField] = "";
    target[urlField] = "";
    images.push({
      sourcePath,
      inlineImage,
      kind,
      apply({path, url}) {
        target[pathField] = path;
        target[urlField] = url;
        onCopied?.();
      },
    });
  }

  if (copy.templateId === CP27_ID) {
    for (const card of copy.content.cards) {
      collect(card, "backgroundImageStoragePath", "backgroundImage", "background");
    }
    return images;
  }

  for (const content of [copy.content, ...(copy.carouselSlides || []).map((slide) => slide.content)]) {
    if (!content) continue;
    if (content.backgroundImageSource !== "unsplash") {
      collect(content, "backgroundImageStoragePath", "backgroundImage", "background", () => {
        content.backgroundImageSource = "upload";
        content.backgroundImageUrl = "";
      });
    }
    if (content.heroLogoSource !== "library") {
      collect(content, "heroLogoStoragePath", "heroLogo", "logo", () => {
        content.heroLogoSource = "upload";
        content.heroLogoLibraryId = "";
        content.heroLogoName ||= "Uploaded logo";
      });
    }
  }
  for (const page of copy.pages || []) {
    if (page.templateId !== "document-directory") continue;
    for (const card of page.content?.cards || []) {
      collect(card, "imageStoragePath", "imageUrl", "directory");
    }
  }
  return images;
}

async function copyImage(image, projectId, storage) {
  // Resolving the source through Storage checks the current user's access to
  // the original project, including membership on shared projects.
  const sourceUrl = image.sourcePath
    ? await storage.ref(image.sourcePath).getDownloadURL()
    : image.inlineImage;
  const response = await fetch(sourceUrl);
  if (!response.ok) throw new Error("Studio could not download an uploaded image for the copy.");
  const file = await response.blob();
  const extension = IMAGE_EXTENSIONS[file.type];
  const maxFileSize = image.kind === "logo" ? 4 : 8;
  if (!extension || file.size >= maxFileSize * 1024 * 1024) {
    throw new Error("An uploaded image could not be copied in its current format or size.");
  }
  const prefix = image.kind === "background" ? "" : `${image.kind}-`;
  const path = `studio-projects/${projectId}/${prefix}${newId()}.${extension}`;
  const reference = storage.ref(path);
  await reference.put(file, {
    contentType: file.type,
    cacheControl: "private,max-age=3600",
  });
  return {path, url: await reference.getDownloadURL()};
}

export async function duplicateStudioProject(project, {cloud, user, storage} = {}) {
  if (!project?.id) throw new Error("Choose a Studio project to duplicate.");
  const copy = createCopy(project, user);
  const images = collectProjectImages(copy, project.id, cloud);
  if (!images.length) return copy;
  if (!cloud || !storage) throw new Error("Connect to Studio to duplicate uploaded project images.");

  const draft = await cloud.saveProject(copy);
  const copiedImages = new Map();
  try {
    for (const image of images) {
      const cached = image.sourcePath && copiedImages.get(image.sourcePath);
      const asset = cached || await copyImage(image, copy.id, storage);
      if (image.sourcePath) copiedImages.set(image.sourcePath, asset);
      image.apply(asset);
    }
    return await cloud.saveProject({
      ...copy,
      ownerUid: draft.ownerUid,
      cloudBacked: true,
      _cloudRevision: draft._cloudRevision,
    });
  } catch (error) {
    try {
      await cloud.deleteProject(copy.id, {ignoreMissing: true});
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        "Studio could not finish or remove the incomplete copy.",
      );
    }
    throw error;
  }
}
