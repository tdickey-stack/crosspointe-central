import assert from "node:assert/strict";
import test from "node:test";

import {duplicateStudioProject} from "../src/studio/duplicate-project.js";
import {createStudioCloud, projectForCloud, socialSlideForCloud} from "../src/studio/persistence.js";
import {createDocumentPage, createStudioProject} from "../src/studio/templates.js";

const user = {uid: "new-owner"};

function makeCloud({sourceImages = {}, failSave = 0, failDelete = false} = {}) {
  const saved = [];
  const deleted = [];
  const sourceReads = [];
  const assets = new Map();
  const projectIds = new Set();
  return {
    saved,
    deleted,
    sourceReads,
    assets,
    cloud: {
      async saveProject(project) {
        saved.push(structuredClone(project));
        if (saved.length === failSave) throw new Error("Cloud save failed.");
        const nextRevision = (project._cloudRevision || 0) + 1;
        if (nextRevision === 1) projectIds.add(project.id);
        else assert.ok(projectIds.has(project.id));
        return {...project, cloudBacked: true, _cloudRevision: nextRevision, ownerUid: user.uid};
      },
      async deleteProject(projectId, options) {
        assert.deepEqual(options, {ignoreMissing: true});
        assert.ok(projectIds.has(projectId));
        deleted.push(projectId);
        if (failDelete) throw new Error("Cloud delete failed.");
        for (const path of assets.keys()) {
          if (path.startsWith(`studio-projects/${projectId}/`)) assets.delete(path);
        }
        projectIds.delete(projectId);
      },
    },
    storage: {
      ref(path) {
        return {
          async getDownloadURL() {
            if (assets.has(path)) return `https://assets.example/${path}`;
            sourceReads.push(path);
            if (!Object.hasOwn(sourceImages, path)) throw new Error("Source image is unavailable.");
            return `data:image/png;base64,${Buffer.from(sourceImages[path]).toString("base64")}`;
          },
          async put(file, metadata) {
            assert.ok(projectIds.has(path.split("/")[1]));
            assert.deepEqual(metadata, {
              contentType: "image/png",
              cacheControl: "private,max-age=3600",
            });
            assets.set(path, await file.text());
          },
        };
      },
    },
  };
}

test("a browser copy preserves the editable document and starts a separate draft", async () => {
  const project = Object.assign(createStudioProject("document-content-page"), {
    name: `${"x".repeat(72)}🖼 printed guide`,
    status: "approved",
    ownerUid: "source-owner",
    shared: true,
    directMemberUids: ["another-editor"],
    folderMemberUids: ["folder-editor"],
    cloudBacked: true,
    approvalPackageId: "original-approval",
    revision: 17,
    _cloudRevision: 17,
    _studioSync: {actorUid: "source-owner", state: "conflict"},
    createdAt: "2025-02-02T08:00:00.000Z",
    updatedAt: "2025-02-03T08:00:00.000Z",
    documentSettings: {showPageNumbers: false},
  });
  project.pages[0].cloudBacked = true;
  const directory = createDocumentPage("document-directory");
  directory.content.cards[0].imageUrl = "data:image/png;base64,aW1hZ2U=";
  project.pages.push(directory);

  const copy = await duplicateStudioProject(project, {user});
  assert.notEqual(copy.id, project.id);
  assert.equal(copy.name, `${"x".repeat(72)} (Copy)`);
  assert.equal(copy.templateId, project.templateId);
  assert.equal(copy.status, "draft");
  assert.equal(copy.ownerUid, user.uid);
  assert.equal(copy.shared, false);
  assert.equal(Object.hasOwn(copy, "directMemberUids"), false);
  assert.equal(Object.hasOwn(copy, "folderMemberUids"), false);
  assert.equal(copy.cloudBacked, false);
  assert.notEqual(copy.createdAt, project.createdAt);
  assert.equal(copy.updatedAt, copy.createdAt);
  for (const key of ["approvalPackageId", "revision", "_cloudRevision", "_studioSync"]) {
    assert.equal(Object.hasOwn(copy, key), false);
  }
  assert.equal(Object.hasOwn(copy.pages[0], "cloudBacked"), false);
  assert.deepEqual(copy.documentSettings, project.documentSettings);
  assert.deepEqual(copy.pages.map((page) => page.id), project.pages.map((page) => page.id));
  assert.deepEqual(copy.pages[0].content, project.pages[0].content);
  assert.deepEqual(copy.pages[1].content, project.pages[1].content);
  copy.pages[0].content.blocks[0].text = "Changed in the copy";
  copy.pages[1].content.cards.reverse();
  assert.notEqual(copy.pages[0].content.blocks[0].text, project.pages[0].content.blocks[0].text);
  assert.notEqual(copy.pages[1].content.cards[0].id, project.pages[1].content.cards[0].id);
});

test("a cloud carousel copies uploads and preserves slide order and external references", async () => {
  const project = Object.assign(createStudioProject("social-simple-statement"), {
    id: "source",
    ownerUid: "source-owner",
    shared: true,
    cloudBacked: true,
    _cloudRevision: 17,
    postMode: "carousel",
    primarySlideId: "opening",
    primaryTemplateId: "social-simple-statement",
  });
  const backgroundPath = "studio-projects/source/background.png";
  const logoPath = "studio-projects/source/logo-original.png";
  const libraryPath = "studio-library/logos/shared-logo/source.png";
  Object.assign(project.content, {
    title: "Opening slide",
    backgroundImage: "https://old.example/background.png",
    backgroundImageSource: "upload",
    backgroundImageStoragePath: backgroundPath,
    heroMode: "logo",
    heroLogo: "https://old.example/logo.png",
    heroLogoSource: "upload",
    heroLogoStoragePath: logoPath,
    heroLogoName: "Custom logo",
  });
  project.carouselSlides = [
    {
      id: "second",
      templateId: "social-pointe-glass",
      content: {
        ...project.content,
        title: "Slide two",
        heroLogo: "https://assets.example/library-logo.png",
        heroLogoSource: "library",
        heroLogoLibraryId: "shared-logo",
        heroLogoStoragePath: libraryPath,
        swipeCue: "arrow",
      },
    },
    {
      id: "third",
      templateId: "social-simple-statement",
      content: {
        ...project.content,
        title: "Slide three",
        backgroundImage: "https://images.unsplash.com/test",
        backgroundImageSource: "unsplash",
        backgroundImageStoragePath: "",
        backgroundImageUrl: "https://images.unsplash.com/test",
        unsplashPhotoId: "photo",
        unsplashPhotographerName: "Photographer",
        unsplashPhotographerUrl: "https://unsplash.com/@photographer",
        unsplashPhotoUrl: "https://unsplash.com/photos/photo",
      },
    },
  ];
  const original = structuredClone(project);
  const fixture = makeCloud({sourceImages: {[backgroundPath]: "background", [logoPath]: "logo"}});
  const copy = await duplicateStudioProject(project, {...fixture, user});

  assert.deepEqual(project, original);
  assert.deepEqual(fixture.sourceReads, [backgroundPath, logoPath]);
  assert.equal(fixture.assets.size, 2);
  assert.equal(copy.ownerUid, user.uid);
  assert.equal(copy.cloudBacked, true);
  assert.equal(copy._cloudRevision, 2);
  assert.equal(fixture.saved[0].content.backgroundImageStoragePath, "");
  assert.equal(fixture.saved[0].content.heroLogo, "");
  assert.equal(fixture.saved[1]._cloudRevision, 1);
  assert.equal(projectForCloud(copy, user.uid).ownerUid, user.uid);
  assert.deepEqual(projectForCloud(copy, user.uid).slideOrder, ["opening", "second", "third"]);
  assert.equal(copy.carouselSlides[0].templateId, "social-pointe-glass");
  assert.equal(copy.carouselSlides[0].content.swipeCue, "arrow");
  assert.equal(copy.carouselSlides[0].content.heroLogoStoragePath, libraryPath);
  assert.equal(copy.carouselSlides[1].content.unsplashPhotoId, "photo");
  assert.equal(copy.carouselSlides[1].content.backgroundImage, "https://images.unsplash.com/test");

  const firstSlide = {templateId: copy.primaryTemplateId, content: copy.content};
  const firstPayload = socialSlideForCloud(firstSlide, copy.templateId, copy.id, copy.postMode);
  const copiedBackground = firstPayload.content.backgroundImageStoragePath;
  const copiedLogo = firstPayload.content.heroLogoStoragePath;
  assert.ok(copiedBackground.startsWith(`studio-projects/${copy.id}/`));
  assert.ok(copiedLogo.startsWith(`studio-projects/${copy.id}/logo-`));
  assert.equal(fixture.assets.get(copiedBackground), "background");
  assert.equal(fixture.assets.get(copiedLogo), "logo");
  assert.equal(copy.content.heroLogo, `https://assets.example/${copiedLogo}`);
  assert.equal(copy.carouselSlides[0].content.backgroundImageStoragePath, copiedBackground);
});

test("a cloud directory copy persists stored photos and browser-only images", async () => {
  const project = createStudioProject("document-directory");
  const sourcePath = `studio-projects/${project.id}/original.png`;
  const [stored, inline] = project.pages[0].content.cards;
  stored.imageStoragePath = sourcePath;
  stored.imageUrl = "https://old.example/original.png";
  inline.imageUrl = "data:image/png;base64,aW5saW5l";
  const fixture = makeCloud({sourceImages: {[sourcePath]: "existing"}});

  const copy = await duplicateStudioProject(project, {...fixture, user});
  const cards = copy.pages[0].content.cards;
  assert.equal(copy._cloudRevision, 2);
  assert.deepEqual(cards.map((card) => card.id), [stored.id, inline.id]);
  assert.deepEqual(fixture.sourceReads, [sourcePath]);
  assert.deepEqual(cards.map((card) => fixture.assets.get(card.imageStoragePath)), ["existing", "inline"]);
  for (const card of cards) {
    assert.ok(card.imageStoragePath.startsWith(`studio-projects/${copy.id}/directory-`));
    assert.equal(card.imageUrl, `https://assets.example/${card.imageStoragePath}`);
  }
  assert.deepEqual(fixture.saved[1].pages[0].content.cards, cards);
});

test("directory photos with temporary download URLs reload from their Storage path", async (t) => {
  const project = createStudioProject("document-directory");
  const rootPath = `centralStudioProjects/${project.id}`;
  const page = project.pages[0];
  const card = page.content.cards[0];
  const cardPath = `${rootPath}/pages/${page.id}/cards/${card.id}`;
  card.imageStoragePath = `studio-projects/${project.id}/directory-photo.png`;
  card.imageUrl = "http://localhost:9199/directory-photo.png";
  const records = new Map();
  function doc(path) {
    const ref = {
      path,
      async get() {
        return {id: path.split("/").at(-1), ref, exists: records.has(path), data: () => records.get(path)};
      },
      collection(name) {
        const prefix = `${path}/${name}/`;
        return {
          doc: (id) => doc(prefix + id),
          async get() {
            const paths = [...records.keys()].filter((key) => key.startsWith(prefix) && !key.slice(prefix.length).includes("/"));
            return {docs: await Promise.all(paths.map((key) => doc(key).get()))};
          },
        };
      },
    };
    return ref;
  }
  globalThis.window = {firebase: {firestore: {FieldValue: {serverTimestamp: () => "server-time"}}}};
  t.after(() => delete globalThis.window);
  const cloud = createStudioCloud({
    auth: {},
    user,
    firestore: {
      doc,
      batch: () => ({set: (ref, data) => records.set(ref.path, data), async commit() {}}),
    },
    storage: {
      ref(path) {
        assert.equal(path, card.imageStoragePath);
        return {getDownloadURL: async () => card.imageUrl};
      },
    },
  });

  await cloud.saveProject(project);
  assert.equal(records.get(cardPath).imageUrl, "");
  const reloaded = await cloud.loadProject(project.id);
  assert.equal(reloaded.pages[0].content.cards[0].imageUrl, card.imageUrl);
});

test("cloud copies without owned uploads remain unsaved and retain content source details", async () => {
  const project = Object.assign(createStudioProject("event-signal-stack"), {
    name: "Sunday invite",
    sourceType: "planning-center",
    sourceId: "45",
    sourceEventId: "67",
    sourceUpdatedAt: "2026-12-02T08:00:00.000Z",
  });
  const fixture = makeCloud();
  const copy = await duplicateStudioProject(project, {...fixture, user});

  assert.equal(copy.name, "Sunday invite (Copy)");
  assert.equal(copy.sourceType, project.sourceType);
  assert.equal(copy.sourceId, project.sourceId);
  assert.equal(copy.sourceEventId, project.sourceEventId);
  assert.equal(copy.sourceUpdatedAt, project.sourceUpdatedAt);
  assert.equal(copy.cloudBacked, false);
  assert.equal(fixture.saved.length, 0);
});

test("an incomplete duplicate rolls back the destination after an asset or final save fails", async () => {
  const project = createStudioProject("event-signal-stack");
  const backgroundPath = `studio-projects/${project.id}/background.png`;
  const logoPath = `studio-projects/${project.id}/logo.png`;
  Object.assign(project.content, {
    backgroundImageSource: "upload",
    backgroundImageStoragePath: backgroundPath,
    heroLogoSource: "upload",
    heroLogoStoragePath: logoPath,
  });
  const missing = makeCloud({sourceImages: {[backgroundPath]: "background"}});
  await assert.rejects(duplicateStudioProject(project, {...missing, user}), /Source image is unavailable/);
  assert.deepEqual(missing.deleted, [missing.saved[0].id]);
  assert.notEqual(missing.deleted[0], project.id);
  assert.equal(missing.assets.size, 0);

  const saveFailure = makeCloud({
    failSave: 2,
    sourceImages: {[backgroundPath]: "background", [logoPath]: "logo"},
  });
  await assert.rejects(duplicateStudioProject(project, {...saveFailure, user}), /Cloud save failed/);
  assert.deepEqual(saveFailure.deleted, [saveFailure.saved[0].id]);
  assert.equal(saveFailure.assets.size, 0);

  const cleanupFailure = makeCloud({failDelete: true});
  await assert.rejects(duplicateStudioProject(project, {...cleanupFailure, user}), (error) => {
    assert.ok(error instanceof AggregateError);
    assert.match(error.message, /remove the incomplete copy/);
    assert.deepEqual(error.errors.map((failure) => failure.message), [
      "Source image is unavailable.",
      "Cloud delete failed.",
    ]);
    return true;
  });
});

test("an upload path outside the original project cannot be read or copied", async () => {
  const project = createStudioProject("event-signal-stack");
  project.content.backgroundImageSource = "upload";
  project.content.backgroundImageStoragePath = "studio-projects/unrelated/background.png";
  const fixture = makeCloud();

  await assert.rejects(duplicateStudioProject(project, {...fixture, user}), /does not belong/);
  assert.deepEqual(fixture.sourceReads, []);
  assert.deepEqual(fixture.saved, []);
});
