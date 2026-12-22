import assert from "node:assert/strict";
import test from "node:test";

import {
  createStudioCloud,
  projectForCloud,
  socialSlideForCloud,
} from "../src/studio/persistence.js";
import {
  applySocialSlideTemplate,
  createSocialCarouselSlide,
  createStudioProject,
  getSocialProjectSlides,
} from "../src/studio/templates.js";

function firestoreHarness() {
  const commits = [];

  class Reference {
    constructor(path) {
      this.path = path;
    }

    collection(name) {
      return new Collection(`${this.path}/${name}`);
    }
  }

  class Collection {
    constructor(path) {
      this.path = path;
    }

    doc(id) {
      return new Reference(`${this.path}/${id}`);
    }
  }

  return {
    commits,
    firestore: {
      doc(path) {
        return new Reference(path);
      },
      batch() {
        const writes = [];
        return {
          set(reference, value) {
            writes.push({type: "set", path: reference.path, value});
          },
          update(reference, value) {
            writes.push({type: "update", path: reference.path, value});
          },
          delete(reference) {
            writes.push({type: "delete", path: reference.path});
          },
          async commit() {
            commits.push(writes);
          },
        };
      },
    },
  };
}

function projectOperationHarness() {
  const records = new Map();
  const actions = [];

  class Reference {
    constructor(path) {
      this.path = path;
    }

    async get() {
      actions.push(`get:${this.path}`);
      const value = records.get(this.path);
      return {
        exists: Boolean(value),
        data: () => structuredClone(value),
        id: this.path.split("/").at(-1),
        ref: this,
      };
    }

    async set(value) {
      actions.push(`set:${this.path}`);
      records.set(this.path, structuredClone(value));
    }

    async update(value) {
      actions.push(`update:${this.path}`);
      records.set(this.path, {
        ...records.get(this.path),
        ...structuredClone(value),
      });
    }

    collection(name) {
      return new Collection(`${this.path}/${name}`);
    }
  }

  class Collection {
    constructor(path) {
      this.path = path;
    }

    doc(id) {
      return new Reference(`${this.path}/${id}`);
    }

    async get() {
      const prefix = `${this.path}/`;
      const paths = Array.from(records.keys()).filter((path) =>
        path.startsWith(prefix) && !path.slice(prefix.length).includes("/"),
      );
      return {docs: await Promise.all(paths.map((path) => new Reference(path).get()))};
    }
  }

  return {
    actions,
    records,
    firestore: {
      doc(path) {
        return new Reference(path);
      },
      async runTransaction(run) {
        return run({
          get(reference) {
            return reference.get();
          },
          set(reference, value) {
            return reference.set(value);
          },
          update(reference, value) {
            return reference.update(value);
          },
          delete(reference) {
            actions.push(`delete:${reference.path}`);
            records.delete(reference.path);
          },
        });
      },
    },
  };
}

function withFirebaseTimestamp(run) {
  const previousWindow = globalThis.window;
  globalThis.window = {
    firebase: {
      firestore: {
        FieldValue: {serverTimestamp: () => "server-timestamp"},
      },
    },
  };
  return Promise.resolve()
    .then(run)
    .finally(() => {
      if (previousWindow === undefined) delete globalThis.window;
      else globalThis.window = previousWindow;
    });
}

test("a legacy carousel opens, changes two themes independently and round-trips", async () => {
  await withFirebaseTimestamp(async () => {
    const project = createStudioProject("social-scripture");
    project.postMode = "carousel";
    project.carouselSlides = [
      createSocialCarouselSlide({...project.content, title: "Read together"}, "next"),
      createSocialCarouselSlide({...project.content, title: "One last thought"}, "last"),
    ];
    const harness = projectOperationHarness();
    const root = `centralStudioProjects/${project.id}`;
    harness.records.set(root, projectForCloud(project, "owner"));
    for (const slide of getSocialProjectSlides(project)) {
      const data = socialSlideForCloud(slide, project.templateId, project.id);
      delete data.templateId;
      harness.records.set(`${root}/slides/${slide.id}`, data);
    }
    const cloud = createStudioCloud({
      auth: {}, firestore: harness.firestore, storage: {}, user: {uid: "owner"},
    });
    const loaded = await cloud.loadProject(project.id);
    const slides = getSocialProjectSlides(loaded);
    assert.deepEqual(slides.map((slide) => slide.templateId), Array(3).fill("social-scripture"));
    const first = applySocialSlideTemplate(slides[0], "social-bold-opener");
    const second = applySocialSlideTemplate(slides[1], "social-split-editorial");
    first.content.swipeCue = "off";
    second.content.swipeCue = "swipe-more";
    second.content.accentTextColor = "#CA88DE";
    await cloud.saveProject({
      ...loaded,
      primaryTemplateId: first.templateId,
      content: first.content,
      carouselSlides: [second, slides[2]],
    });
    const restored = await cloud.loadProject(project.id);
    assert.deepEqual(
      getSocialProjectSlides(restored).map((slide) => slide.content.accentTextColor),
      [undefined, "#ca88de", undefined],
    );
    assert.deepEqual(
      getSocialProjectSlides(restored).map((slide) => slide.content.swipeCue),
      ["off", "swipe-more", undefined],
    );
    assert.equal(restored.templateId, "social-scripture");
    assert.deepEqual(
      getSocialProjectSlides(restored).map(({templateId, content}) => [
        templateId, content.composition, content.title, content.format,
      ]),
      [
        ["social-bold-opener", "flat", project.content.title, "square"],
        ["social-split-editorial", "flat", "Read together", "square"],
        ["social-scripture", "serif-lines", "One last thought", "square"],
      ],
    );
    const promoted = getSocialProjectSlides(restored)[2];
    second.content.accentTextColor = "";
    await cloud.saveProject({
      ...restored,
      primaryTemplateId: promoted.templateId,
      content: promoted.content,
      carouselSlides: [second],
    });
    const reordered = await cloud.loadProject(project.id);
    assert.equal(reordered.content.swipeCue, undefined);
    assert.equal(reordered.carouselSlides[0].content.swipeCue, "swipe-more");
    assert.equal(reordered.carouselSlides[0].content.accentTextColor, undefined);
  });
});

test("carousel slide identities survive reordering and removing the original first slide", async () => {
  await withFirebaseTimestamp(async () => {
    const project = createStudioProject("social-scripture");
    project.postMode = "carousel";
    const second = createSocialCarouselSlide({...project.content, title: "Second slide"}, "second");
    project.carouselSlides = [second];
    const harness = projectOperationHarness();
    const root = `centralStudioProjects/${project.id}`;
    const cloud = createStudioCloud({
      auth: {}, firestore: harness.firestore, storage: {}, user: {uid: "owner"},
    });
    harness.records.set(root, projectForCloud(project, "owner"));
    for (const slide of getSocialProjectSlides(project)) {
      harness.records.set(`${root}/slides/${slide.id}`, socialSlideForCloud(slide, project.templateId, project.id));
    }

    const loaded = await cloud.loadProject(project.id);
    const [first, next] = getSocialProjectSlides(loaded);
    assert.deepEqual([first.id, next.id], ["primary", "second"]);
    const duplicate = createSocialCarouselSlide(next.content);
    await cloud.saveProject({
      ...loaded,
      primarySlideId: next.id,
      content: next.content,
      carouselSlides: [first, duplicate],
    });

    const reordered = await cloud.loadProject(project.id);
    const reorderedSlides = getSocialProjectSlides(reordered);
    assert.deepEqual(reorderedSlides.map(({id, content}) => [id, content.title]), [
      ["second", "Second slide"], ["primary", project.content.title], [duplicate.id, "Second slide"],
    ]);
    assert.deepEqual(harness.records.get(root).slideOrder, ["second", "primary", duplicate.id]);
    assert.equal(Object.hasOwn(harness.records.get(root), "primarySlideId"), false);

    await cloud.saveProject({...reordered, carouselSlides: [reorderedSlides[2]]});
    assert.equal(harness.records.has(`${root}/slides/primary`), false);
    const restored = await cloud.loadProject(project.id);
    assert.deepEqual(getSocialProjectSlides(restored).map(({id}) => id), ["second", duplicate.id]);

    await cloud.saveProject({...restored, postMode: "single", carouselSlides: []});
    const single = await cloud.loadProject(project.id);
    assert.deepEqual(getSocialProjectSlides(single).map(({id}) => id), ["second"]);
  });
});

for (const [templateId, schemaVersion, directMemberUids] of [
  ["policy-document", 2, ["current-direct-member"]],
  ["social-scripture", 3, []],
]) {
  test(`converting legacy ${templateId} preserves the latest sharing grants`, async () => {
    await withFirebaseTimestamp(async () => {
      const harness = projectOperationHarness();
      const projectId = "legacy-project";
      const root = `centralStudioProjects/${projectId}`;
      harness.records.set(root, {
        schemaVersion: 1,
        templateId,
        ownerUid: "owner",
        name: "Legacy project",
        status: "draft",
        sourceType: "manual",
        content: {title: "Legacy title"},
        createdAt: "original-created-at",
        folderMemberUids: ["old-folder-member"],
        directMemberUids: ["old-direct-member"],
      });
      const folderMemberUids = ["current-folder-member"];
      const cloud = createStudioCloud({
        auth: {},
        firestore: {
          ...harness.firestore,
          runTransaction(run) {
            // Sharing changes on the server independently of the content revision.
            harness.records.set(root, {
              ...harness.records.get(root), folderMemberUids, directMemberUids,
            });
            return harness.firestore.runTransaction(run);
          },
        },
        storage: {},
        user: {uid: "owner"},
      });
      const loaded = await cloud.loadProject(projectId);
      await cloud.saveProject(loaded);

      const saved = harness.records.get(root);
      assert.equal(saved.schemaVersion, schemaVersion);
      assert.equal(saved.revision, 1);
      assert.equal(saved.createdAt, "original-created-at");
      assert.deepEqual(saved.folderMemberUids, folderMemberUids);
      assert.deepEqual(saved.directMemberUids, directMemberUids);
      assert.equal(Object.hasOwn(saved, "content"), false);
    });
  });
}

test("new document root and pages commit as one atomic batch", async () => {
  await withFirebaseTimestamp(async () => {
    const harness = firestoreHarness();
    const cloud = createStudioCloud({
      auth: {},
      firestore: harness.firestore,
      storage: {},
      user: {uid: "studio-user"},
    });
    const project = createStudioProject("document-one-pager");
    project.id = "document-a";

    const saved = await cloud.saveProject(project);

    assert.equal(saved.cloudBacked, true);
    assert.equal(harness.commits.length, 1);
    assert.deepEqual(
      harness.commits[0].map((write) => [write.type, write.path]),
      [
        ["set", "centralStudioProjects/document-a"],
        [
          "set",
          `centralStudioProjects/document-a/pages/${project.pages[0].id}`,
        ],
      ],
    );
  });
});

test("directory cards commit atomically with their root and page", async () => {
  await withFirebaseTimestamp(async () => {
    const harness = firestoreHarness();
    const cloud = createStudioCloud({
      auth: {},
      firestore: harness.firestore,
      storage: {},
      user: {uid: "studio-user"},
    });
    const project = createStudioProject("document-directory");
    project.id = "directory-a";
    project.pages[0].content.cards = [
      {
        id: "card-a",
        name: "Group A",
        subtitle: "Sundays",
        details: "Room 1",
        imageUrl: "",
        imageStoragePath: "",
        sourceType: "manual",
        sourceId: "",
        publicUrl: "",
      },
    ];

    await cloud.saveProject(project);

    assert.equal(harness.commits.length, 1);
    assert.deepEqual(
      harness.commits[0].map((write) => [write.type, write.path]),
      [
        ["set", "centralStudioProjects/directory-a"],
        [
          "set",
          `centralStudioProjects/directory-a/pages/${project.pages[0].id}`,
        ],
        [
          "set",
          `centralStudioProjects/directory-a/pages/${project.pages[0].id}/cards/card-a`,
        ],
      ],
    );
  });
});

test("concurrent saves for a new project serialize and the second updates", async () => {
  await withFirebaseTimestamp(async () => {
    const harness = projectOperationHarness();
    const cloud = createStudioCloud({
      auth: {},
      firestore: harness.firestore,
      storage: {},
      user: {uid: "studio-user"},
    });
    const first = createStudioProject("event-signal-stack");
    first.id = "serialized-project";
    const second = {
      ...first,
      content: {...first.content, title: "Newest title"},
    };

    const [firstSaved, secondSaved] = await Promise.all([
      cloud.saveProject(first),
      cloud.saveProject(second),
    ]);

    assert.equal(firstSaved.cloudBacked, true);
    assert.equal(secondSaved.cloudBacked, true);
    assert.deepEqual(harness.actions, [
      "set:centralStudioProjects/serialized-project",
      "get:centralStudioProjects/serialized-project",
      "get:centralStudioProjects/serialized-project",
      "update:centralStudioProjects/serialized-project",
    ]);
    assert.equal(firstSaved._cloudRevision, 1);
    assert.equal(secondSaved._cloudRevision, 2);
    assert.equal(
      harness.records.get("centralStudioProjects/serialized-project").content.title,
      "Newest title",
    );
  });
});

test("a stale cloud writer conflicts instead of overwriting a newer save", async () => {
  await withFirebaseTimestamp(async () => {
    const harness = projectOperationHarness();
    const makeCloud = () => createStudioCloud({
      auth: {},
      firestore: harness.firestore,
      storage: {},
      user: {uid: "studio-user"},
    });
    const firstCloud = makeCloud();
    const secondCloud = makeCloud();
    const project = createStudioProject("event-signal-stack");
    project.id = "conflicted-project";
    const created = await firstCloud.saveProject(project);
    const firstWriter = {...created, content: {...created.content, title: "First"}};
    const staleWriter = {...created, content: {...created.content, title: "Stale"}};

    const saved = await firstCloud.saveProject(firstWriter);
    await assert.rejects(
      secondCloud.saveProject(staleWriter),
      (error) => error.code === "studio/conflict" &&
        error.expectedRevision === 1 && error.actualRevision === 2,
    );

    assert.equal(saved._cloudRevision, 2);
    assert.equal(
      harness.records.get("centralStudioProjects/conflicted-project").content.title,
      "First",
    );
  });
});

test("loading latest clears older remembered metadata in the same cloud instance", async () => {
  await withFirebaseTimestamp(async () => {
    const harness = projectOperationHarness();
    const makeCloud = () => createStudioCloud({
      auth: {},
      firestore: harness.firestore,
      storage: {},
      user: {uid: "studio-user"},
    });
    const firstCloud = makeCloud();
    const secondCloud = makeCloud();
    const project = createStudioProject("event-signal-stack");
    project.id = "load-latest-project";
    const created = await firstCloud.saveProject(project);
    await secondCloud.saveProject({
      ...created,
      content: {...created.content, title: "Other writer"},
    });

    const latest = await firstCloud.loadProject(project.id);
    const saved = await firstCloud.saveProject({
      ...latest,
      content: {...latest.content, title: "Edit after loading latest"},
    });

    assert.equal(latest._cloudRevision, 2);
    assert.equal(saved._cloudRevision, 3);
    assert.equal(
      harness.records.get("centralStudioProjects/load-latest-project").content.title,
      "Edit after loading latest",
    );
  });
});

test("an upload rechecks the server after another client advances the revision", async () => {
  await withFirebaseTimestamp(async () => {
    const harness = projectOperationHarness();
    const storageWrites = [];
    const storage = {
      ref(path) {
        return {
          async put() {
            storageWrites.push(path);
          },
          async getDownloadURL() {
            return `https://example.test/${path}`;
          },
        };
      },
    };
    const firstCloud = createStudioCloud({
      auth: {}, firestore: harness.firestore, storage, user: {uid: "studio-user"},
    });
    const secondCloud = createStudioCloud({
      auth: {}, firestore: harness.firestore, storage, user: {uid: "studio-user"},
    });
    const project = createStudioProject("event-signal-stack");
    project.id = "stale-upload";
    const created = await firstCloud.saveProject(project);
    await secondCloud.saveProject({
      ...created,
      content: {...created.content, title: "Remote edit"},
    });

    await assert.rejects(
      firstCloud.uploadBackground(created, {
        type: "image/jpeg",
        size: 1024,
        name: "background.jpg",
      }),
      (error) => error.code === "studio/conflict" &&
        error.expectedRevision === 1 && error.actualRevision === 2,
    );
    assert.deepEqual(storageWrites, []);
  });
});

test("a cloud-backed project without a revision marker cannot save or upload", async () => {
  await withFirebaseTimestamp(async () => {
    const harness = projectOperationHarness();
    const cloud = createStudioCloud({
      auth: {},
      firestore: harness.firestore,
      storage: {},
      user: {uid: "studio-user"},
    });
    const project = createStudioProject("event-signal-stack");
    project.id = "unmarked-project";
    const created = await cloud.saveProject(project);
    const restartedCloud = createStudioCloud({
      auth: {},
      firestore: harness.firestore,
      storage: {},
      user: {uid: "studio-user"},
    });
    const unmarked = {...created, cloudBacked: true};
    delete unmarked._cloudRevision;

    await assert.rejects(
      restartedCloud.saveProject(unmarked),
      (error) => error.code === "studio/conflict" &&
        error.expectedRevision === null && error.actualRevision === 1,
    );
    await assert.rejects(
      restartedCloud.uploadBackground(unmarked, {
        type: "image/jpeg",
        size: 1024,
        name: "background.jpg",
      }),
      (error) => error.code === "studio/conflict" &&
        error.expectedRevision === null && error.actualRevision === 1,
    );
  });
});

test("a stale cloud-backed save cannot recreate a remotely deleted project", async () => {
  await withFirebaseTimestamp(async () => {
    const harness = projectOperationHarness();
    const cloud = createStudioCloud({
      auth: {},
      firestore: harness.firestore,
      storage: {},
      user: {uid: "studio-user"},
    });
    const project = createStudioProject("event-signal-stack");
    project.id = "remotely-deleted";
    const saved = await cloud.saveProject(project);
    harness.records.delete("centralStudioProjects/remotely-deleted");

    const restartedCloud = createStudioCloud({
      auth: {},
      firestore: harness.firestore,
      storage: {},
      user: {uid: "studio-user"},
    });
    await assert.rejects(
      restartedCloud.saveProject({
        ...saved,
        content: {...saved.content, title: "Must not recreate"},
      }),
      (error) => error.code === "studio/conflict" &&
        error.expectedRevision === 1 && error.actualRevision === null,
    );
    assert.equal(harness.records.has("centralStudioProjects/remotely-deleted"), false);
  });
});

test("delete waits for an upload-created project and blocks later saves", async () => {
  await withFirebaseTimestamp(async () => {
    const harness = projectOperationHarness();
    let finishUpload;
    const uploadGate = new Promise((resolve) => {
      finishUpload = resolve;
    });
    const storage = {
      ref(path) {
        return {
          async put() {
            harness.actions.push(`upload-start:${path}`);
            await uploadGate;
            harness.actions.push(`upload-end:${path}`);
          },
          async getDownloadURL() {
            return `https://example.test/${path}`;
          },
        };
      },
    };
    const previousFetch = globalThis.fetch;
    globalThis.fetch = async () => {
      harness.actions.push("delete-request");
      return {ok: true, status: 200, json: async () => ({deleted: true})};
    };
    try {
      const cloud = createStudioCloud({
        auth: {currentUser: {getIdToken: async () => "studio-token"}},
        firestore: harness.firestore,
        storage,
        user: {uid: "studio-user"},
      });
      const project = createStudioProject("event-signal-stack");
      project.id = "upload-then-delete";
      const upload = cloud.uploadBackground(project, {
        type: "image/jpeg",
        size: 1024,
        name: "background.jpg",
      });
      await Promise.resolve();
      await Promise.resolve();
      const deletion = cloud.deleteProject(project.id, {ignoreMissing: true});
      await assert.rejects(
        cloud.saveProject({...project, content: {...project.content, title: "Late"}}),
        /being deleted/,
      );
      await assert.rejects(
        cloud.uploadHeroLogo(project, {
          type: "image/png",
          size: 512,
          name: "late-logo.png",
        }),
        /being deleted/,
      );
      assert.equal(harness.actions.includes("delete-request"), false);

      finishUpload();
      await upload;
      await deletion;
      assert.equal(harness.actions.at(-1), "delete-request");
      assert.ok(harness.actions.some((action) => action.startsWith("upload-end:")));
    } finally {
      if (previousFetch === undefined) delete globalThis.fetch;
      else globalThis.fetch = previousFetch;
    }
  });
});

test("coordinated deletion can treat an already-missing remote project as deleted", async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: false,
    status: 404,
    json: async () => ({error: "Project not found."}),
  });
  try {
    const cloud = createStudioCloud({
      auth: {currentUser: {getIdToken: async () => "studio-token"}},
      firestore: {},
      storage: {},
      user: {uid: "studio-user"},
    });
    assert.deepEqual(
      await cloud.deleteProject("missing-project", {ignoreMissing: true}),
      {projectId: "missing-project", missing: true},
    );
    await assert.rejects(
      cloud.deleteProject("missing-project"),
      (error) => error.status === 404 && error.message === "Project not found.",
    );
  } finally {
    if (previousFetch === undefined) delete globalThis.fetch;
    else globalThis.fetch = previousFetch;
  }
});
