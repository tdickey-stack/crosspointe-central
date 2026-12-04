import assert from "node:assert/strict";
import test from "node:test";

import {
  studioApprovalStatus,
  studioArtworkFingerprints,
  studioArtworkKey,
} from "../src/studio/approval-status-model.js";
import {createStudioCloud, projectForCloud, socialSlideForCloud} from "../src/studio/persistence.js";
import {createSocialCarouselSlide, createStudioProject, getSocialProjectSlides} from "../src/studio/templates.js";

const PNG_HASH = "3".repeat(64);

function carouselProject() {
  const project = createStudioProject("social-pointe-glass");
  return {
    ...project,
    id: "social-project",
    postMode: "carousel",
    primarySlideId: "cover",
    carouselSlides: [createSocialCarouselSlide({
      ...createStudioProject("social-bold-opener").content,
      title: "A second slide",
    }, "primary", "social-bold-opener")],
  };
}

function reloadFromCloud(project) {
  const data = {...projectForCloud(project, "owner"), revision: 6};
  const slides = getSocialProjectSlides(project).map(slide => ({
    id: slide.id,
    data: () => socialSlideForCloud(slide, project.templateId, project.id, project.postMode),
  }));
  const reference = {
    async get() { return {id: project.id, exists: true, data: () => data, ref: reference}; },
    collection() { return {get: async () => ({docs: slides})}; },
  };
  const cloud = createStudioCloud({
    auth: {}, firestore: {doc: () => reference}, user: {uid: "owner"},
    storage: {ref: path => ({getDownloadURL: async () => `https://example.test/${path}?token=refreshed`})},
  });
  return cloud.loadProject(project.id);
}

function linkedItem(project, key, status, artworkFingerprint, overrides = {}) {
  return {
    id: `${project.id}-${key}`, title: "A submitted item", type: key === "caption" ? "copy" : "image",
    status, currentVersion: 2, sentVersion: 2, sendRequested: false,
    studioSource: {projectId: project.id, key, fingerprint: PNG_HASH, artworkFingerprint},
    ...overrides,
  };
}

test("fingerprints survive cloud serialization, refreshed asset URLs, and metadata changes", async () => {
  const project = carouselProject();
  Object.assign(project.content, {
    backgroundImageSource: "upload", backgroundImage: "https://example.test/background?token=old",
    backgroundImageStoragePath: `studio-projects/${project.id}/background.png`,
    heroMode: "logo", heroLogoSource: "library", heroLogo: "https://example.test/logo?token=old",
    heroLogoStoragePath: "studio-library/logos/studio-mark/source.png",
    heroLogoLibraryId: "studio-mark", heroLogoName: "CrossPointe logo",
    eyebrowVisible: false, focalX: 60, focalY: 40, imageZoom: 1.2,
  });
  Object.assign(project.carouselSlides[0].content, {
    backgroundImageSource: "unsplash", backgroundImage: "https://images.unsplash.com/photo-test",
    backgroundImageUrl: "https://images.unsplash.com/photo-test", unsplashPhotoId: "photo-test",
    unsplashPhotographerName: "Photographer", unsplashPhotographerUrl: "https://unsplash.com/@photographer",
    unsplashPhotoUrl: "https://unsplash.com/photos/photo-test", accentTextColor: "#CA88DE",
  });

  const reloaded = await reloadFromCloud(project);
  const runtime = {...reloaded, name: "Renamed", activeSlideId: "primary", updatedAt: "different", _studioSync: {pending: true}};
  assert.notEqual(runtime.content.backgroundImage, project.content.backgroundImage);
  assert.notEqual(runtime.content.heroLogo, project.content.heroLogo);
  assert.equal(studioArtworkKey(runtime), studioArtworkKey(project));
  const expected = await studioArtworkFingerprints(project);
  assert.deepEqual(await studioArtworkFingerprints(runtime), expected);
  assert.deepEqual(Object.keys(expected), ["cover", "primary"]);
  for (const digest of Object.values(expected)) assert.match(digest, /^[a-f0-9]{64}$/);
});

test("artwork edits change the affected hash and reordering preserves each slide's fingerprint", async () => {
  const project = carouselProject();
  const before = await studioArtworkFingerprints(project);
  const [cover, second] = getSocialProjectSlides(project);
  const reordered = {
    ...project, primarySlideId: second.id, primaryTemplateId: second.templateId,
    content: second.content, carouselSlides: [cover],
  };
  assert.equal(studioArtworkKey(reordered), studioArtworkKey(project));
  assert.deepEqual(await studioArtworkFingerprints(reordered), before);
  const after = await studioArtworkFingerprints({...reordered, content: {...reordered.content, title: "Edited line"}});
  assert.equal(after.cover, before.cover);
  assert.notEqual(after.primary, before.primary);
  const relaid = await studioArtworkFingerprints({...reordered, primaryTemplateId: "social-split-editorial"});
  assert.notEqual(relaid.primary, before.primary);
  const single = await studioArtworkFingerprints({...reordered, postMode: "single"});
  assert.notEqual(single.primary, before.primary);
  assert.equal(Object.hasOwn(single, "cover"), false);
  const implicitCue = await studioArtworkFingerprints(reordered);
  const explicitCue = await studioArtworkFingerprints({...reordered, content: {...reordered.content, swipeCue: "arrow"}});
  assert.deepEqual(explicitCue, implicitCue);
});

test("single graphics compare render content and local artwork independently of project metadata", async () => {
  const project = createStudioProject("event-bold-opener");
  const expected = await studioArtworkFingerprints(project);
  assert.deepEqual(Object.keys(expected), ["primary"]);
  assert.deepEqual(await studioArtworkFingerprints(await reloadFromCloud(project)), expected);
  const withArtwork = {...project, content: {...project.content, backgroundImage: "data:image/png;base64,bG9jYWw="}};
  assert.notEqual((await studioArtworkFingerprints(withArtwork)).primary, expected.primary);
  const withFormat = {...project, content: {...project.content, format: "portrait"}};
  assert.notEqual((await studioArtworkFingerprints(withFormat)).primary, expected.primary);
  assert.deepEqual(await studioArtworkFingerprints(createStudioProject("document-one-pager")), {});
});

test("status counts current Studio slides and caption only, preserving an unsubmitted slide row", async () => {
  const project = carouselProject();
  const hashes = await studioArtworkFingerprints(project);
  const pkg = {status: "approved", studioItems: [
    linkedItem(project, "cover", "approved", hashes.cover),
    linkedItem(project, "caption", "approved"),
    linkedItem(project, "removed", "changes_requested"),
    linkedItem({...project, id: "unrelated"}, "primary", "changes_requested"),
  ]};
  const partial = studioApprovalStatus(project, pkg, hashes);
  assert.equal(partial.status, "not_submitted");
  assert.equal(partial.label, "Not submitted");
  assert.equal(partial.approvedCount, 2);
  assert.equal(partial.totalCount, 3);
  assert.deepEqual(partial.items.map(({key, label, status, version}) => [key, label, status, version]), [
    ["cover", "Slide 1", "approved", 2], ["primary", "Slide 2", "not_submitted", undefined],
    ["caption", "Post copy", "approved", 2],
  ]);
  assert.equal(studioApprovalStatus(project, {status: "approved", studioItems: []}, hashes).status, "not_submitted");
  pkg.studioItems.push(linkedItem(project, "primary", "approved", hashes.primary));
  assert.equal(studioApprovalStatus(project, {...pkg, status: "changes_requested"}, hashes).label, "Approved");
});

test("status keeps review progress and canceled state distinct from unsent Studio edits", async () => {
  const project = carouselProject();
  const hashes = await studioArtworkFingerprints(project);
  const first = linkedItem(project, "cover", "approved", hashes.cover);
  const second = linkedItem(project, "primary", "approved", hashes.primary, {currentVersion: 3});
  const pkg = {status: "in_review", studioItems: [first, second]};
  assert.equal(studioApprovalStatus(project, pkg, hashes).label, "Draft");
  second.sendRequested = true;
  assert.equal(studioApprovalStatus(project, pkg, hashes).label, "Preparing review");
  second.currentVersion = second.sentVersion;
  second.sendRequested = false;
  second.status = "in_review";
  assert.equal(studioApprovalStatus(project, pkg, hashes).label, "Waiting for review");
  second.status = "changes_requested";
  assert.equal(studioApprovalStatus(project, pkg, hashes).label, "Needs changes");

  const edited = studioApprovalStatus(project, pkg, {...hashes, cover: "0".repeat(64)});
  assert.equal(edited.label, "Unsubmitted changes");
  assert.equal(edited.editedCount, 1);
  assert.equal(edited.items[0].statusLabel, "Approved");
  assert.equal(studioApprovalStatus(project, {...pkg, status: "canceled"}, hashes).label, "Canceled");
});

test("legacy or pending comparisons scope an approved label to the submitted version", async () => {
  const project = createStudioProject("event-bold-opener");
  const hashes = await studioArtworkFingerprints(project);
  const legacy = linkedItem(project, "primary", "approved");
  const pkg = {status: "approved", studioItems: [legacy]};
  const status = studioApprovalStatus(project, pkg, hashes);
  assert.equal(status.label, "Approved (submitted version)");
  assert.equal(status.items[0].statusLabel, "Approved (submitted version)");
  assert.equal(status.items[0].edited, false);
  assert.equal(status.unknownCount, 1);
  legacy.studioSource.artworkFingerprint = hashes.primary;
  assert.equal(studioApprovalStatus(project, pkg, {}).unknownCount, 1);
  assert.equal(studioApprovalStatus(project, pkg, hashes).unknownCount, 0);
});
