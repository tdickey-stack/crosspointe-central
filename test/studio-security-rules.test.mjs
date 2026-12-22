import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import firebase from "firebase/compat/app";
import "firebase/compat/firestore";
import "firebase/compat/storage";
import test from "node:test";

import {createStudioCloud, projectForCloud} from "../src/studio/persistence.js";
import {createStudioFolderStore, folderAudience, saveStudioFolder} from "../src/studio/project-folders.js";
import {acceptStudioShare, leaveStudioProject} from "../studio-functions/direct-sharing.js";
import {checkStudioSharing} from "../scripts/studio-sharing.mjs";
import {hashShareToken} from "../studio-functions/studio-core.js";
import {changeStudioFolder} from "../studio-functions/folder-sharing.js";
import {duplicateStudioProject} from "../src/studio/duplicate-project.js";
import {CP27_ID, copyLimits, formats} from "../src/studio/cp27-model.js";
import {
  createDocumentPage,
  createSocialCarouselSlide,
  createStudioProject,
} from "../src/studio/templates.js";

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(currentDir, "..");
const projectId = "crosspointe-central-studio-rules";
let environment;
let server, serverApp;
const require = createRequire(new URL("../studio-functions/package.json", import.meta.url));
const {initializeApp, deleteApp} = require("firebase-admin/app");
const {getFirestore, Timestamp} = require("firebase-admin/firestore");

async function issueShare(id, overrides = {}) {
  const token = "example-link-" + id;
  await server.doc("centralStudioShares/" + hashShareToken(token)).set({
    projectId: id, ownerUid: "owner", permission: "edit", revoked: false,
    expiresAt: Timestamp.fromMillis(Date.now() + 60000), ...overrides,
  });
  return token;
}

function policyContent() {
  return {
    eyebrow: "CROSSPOINTE CREATIVE",
    audience: "MINISTRY LEADERS",
    documentNumber: "SOP 01",
    title: "A Safe Studio Project",
    subtitle: "A concise purpose statement.",
    operatingRuleLabel: "OPERATING RULE",
    operatingRule: "Start with the audience and objective.",
    primarySectionLabel: "STANDARD WORKFLOW",
    primarySectionTitle: "Normally Included",
    primaryItemsText: "First step\nSecond step",
    secondarySectionLabel: "STRATEGIC OPTIONS",
    secondarySectionTitle: "When Useful",
    secondaryItemsText: "One option\nAnother option",
    ownerLabel: "MINISTRY LEADER OWNS",
    ownerTitle: "Your Part",
    ownerItemsText: "One responsibility\nAnother responsibility",
    processLabel: "PLAN WITH PURPOSE",
    processStepsText: "PLAN\nCREATE\nREVIEW",
    footerNote: "Support depends on timing and capacity.",
    footerReference: "CROSSPOINTE CREATIVE",
    accent: "red",
  };
}

function projectPayload(ownerUid = "owner") {
  return {
    schemaVersion: 1,
    revision: 1,
    ownerUid,
    templateId: "policy-document",
    name: "Policy Project",
    status: "draft",
    sourceType: "manual",
    content: policyContent(),
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  };
}

function eventProjectPayload(ownerUid = "owner") {
  return {
    schemaVersion: 1,
    revision: 1,
    ownerUid,
    templateId: "event-promotion",
    name: "Event Project",
    status: "draft",
    sourceType: "manual",
    content: {
      eyebrow: "A PLACE TO CONNECT",
      optionalTextVisibility: "both",
      title: "Community Night",
      subtitle: "Come as you are.",
      date: "SEPTEMBER 18",
      time: "6:30 PM",
      location: "CROSSPOINTE",
      cta: "DETAILS AT CENTRAL.CROSSPOINTE.TV",
      format: "square",
      composition: "editorial",
      palette: "charcoal-red",
      flatColor: "charcoal",
      overlayColor: "red",
      overlayBlendMode: "multiply",
      focalX: 50,
      focalY: 50,
      imageZoom: 1,
      backgroundImageOpacity: 1,
      backgroundImageRotation: 0,
      backgroundImageSource: "",
      backgroundImageUrl: "",
      backgroundImageStoragePath: "",
      unsplashPhotoId: "",
      unsplashPhotographerName: "",
      unsplashPhotographerUrl: "",
      unsplashPhotoUrl: "",
      heroMode: "text",
      heroLogoSource: "",
      heroLogoLibraryId: "",
      heroLogoStoragePath: "",
      heroLogoName: "",
      heroLogoScale: 1,
      heroLogoClearSpace: 4,
      fontKey: "montserrat",
      fontWeight: "template",
      brandMark: "central",
      brandColor: "auto",
      textAlignment: "left",
      textShadow: false,
    },
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  };
}

function socialProjectPayload(
  templateId = "social-scripture",
  ownerUid = "owner",
) {
  const payload = eventProjectPayload(ownerUid);
  const templateConfig = {
    "social-scripture": {composition: "serif-lines", fontKey: "eb-garamond"},
    "social-quote": {composition: "editorial-frame", fontKey: "bodoni-moda"},
    "social-statement": {composition: "center-frame", fontKey: "league-spartan"},
    "social-simple-statement": {composition: "flat", fontKey: "montserrat"},
    "social-pointe-glass": {composition: "pointe-glass", fontKey: "google-sans"},
    "social-bold-opener": {composition: "flat", fontKey: "league-gothic"},
    "social-split-editorial": {composition: "flat", fontKey: "league-spartan"},
    "social-cloud-statement": {composition: "flat", fontKey: "montserrat"},
  }[templateId];
  payload.schemaVersion = 3;
  delete payload.sourceId;
  delete payload.sourceEventId;
  delete payload.sourceUrl;
  delete payload.sourceUpdatedAt;
  payload.templateId = templateId;
  payload.name = "Social Post";
  payload.postMode = "single";
  payload.slideOrder = ["primary"];
  payload.content.eyebrow = "SCRIPTURE";
  payload.content.title = "Be still, and know that I am God.";
  payload.content.subtitle = "PSALM 46:10";
  payload.content.date = "";
  payload.content.time = "";
  payload.content.location = "";
  payload.content.cta = "";
  payload.content.composition = templateConfig.composition;
  payload.content.fontKey = templateConfig.fontKey;
  return payload;
}

function socialSlidePayload(content) {
  return {
    schemaVersion: 1,
    content,
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  };
}

async function createSocialProject(db, projectId, payload) {
  const reference = db.doc(`centralStudioProjects/${projectId}`);
  const {content, ...rootPayload} = payload;
  const primaryReference = reference.collection("slides").doc("primary");
  const batch = db.batch();
  batch.set(reference, rootPayload);
  batch.set(primaryReference, socialSlidePayload(content));
  await assertSucceeds(batch.commit());
  return {reference, primaryReference};
}

function logoLibraryPayload(
  logoId = "logo-a",
  createdByUid = "studio-admin",
) {
  return {
    schemaVersion: 1,
    name: "Bids for Kids",
    storagePath: `studio-library/logos/${logoId}/source.png`,
    contentType: "image/png",
    status: "active",
    createdByUid,
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  };
}

function documentProjectPayload(
  ownerUid = "owner",
  pageOrder = ["page-one"],
) {
  return {
    schemaVersion: 2,
    revision: 1,
    ownerUid,
    templateId: "document-project",
    name: "Ministry Playbook",
    status: "draft",
    sourceType: "manual",
    pageOrder,
    documentSettings: {showPageNumbers: true},
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  };
}

function onePagerPagePayload() {
  return {
    schemaVersion: 1,
    templateId: "document-one-pager",
    content: policyContent(),
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  };
}

function checklistPagePayload() {
  return {
    schemaVersion: 1,
    templateId: "document-checklist",
    content: {
      eyebrow: "CROSSPOINTE CREATIVE",
      audience: "MINISTRY LEADERS",
      documentNumber: "CHECKLIST 01",
      title: "Event Launch Checklist",
      subtitle: "Use this page to keep a repeatable process visible.",
      instructionsLabel: "HOW TO USE THIS",
      instructions: "Check each item after it is fully complete.",
      sectionOneTitle: "Before You Begin",
      sectionOneItemsText: "Confirm the audience\nName the objective",
      sectionTwoTitle: "Build and Review",
      sectionTwoItemsText: "Draft the message\nReview the details",
      sectionThreeTitle: "Publish and Follow Up",
      sectionThreeItemsText: "Publish approved assets\nArchive the final files",
      calloutLabel: "FINAL CHECK",
      calloutText: "Confirm the date, time, location, and next step.",
      footerNote: "Adjust this checklist to match the project.",
      footerReference: "CROSSPOINTE CREATIVE",
      accent: "red",
    },
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  };
}

function contentPagePayload() {
  return {
    schemaVersion: 1,
    templateId: "document-content-page",
    content: {
      eyebrow: "CROSSPOINTE CREATIVE",
      audience: "MINISTRY LEADERS",
      documentNumber: "GUIDE 02",
      title: "Supporting Details",
      subtitle: "A flexible branded page for explanation and callouts.",
      blocks: [
        {
          id: "block-one",
          type: "heading",
          text: "What this page supports",
        },
        {
          id: "block-two",
          type: "paragraph",
          text: "Use **bold** or *italic* emphasis without accepting HTML.",
        },
        {
          id: "block-three",
          type: "callout",
          text: "Keep the main decision easy to find.",
        },
      ],
      footerNote: "Supporting guidance for ministry teams.",
      footerReference: "CROSSPOINTE CREATIVE",
      accent: "red",
    },
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  };
}

function signupSheetPagePayload() {
  return {
    schemaVersion: 1,
    templateId: "document-signup-sheet",
    content: {
      eyebrow: "CROSSPOINTE CREATIVE | SIGN-UP SHEET",
      audience: "MINISTRY TEAMS",
      documentNumber: "SIGN-UP 01",
      title: "Serve Team Sign-Up",
      subtitle: "Add your name and contact information below.",
      instructionsLabel: "HOW TO USE THIS SHEET",
      instructions: "Please print clearly.",
      signupCount: 12,
      columnOneLabel: "NAME",
      columnTwoLabel: "EMAIL OR PHONE",
      columnThreeLabel: "NOTES",
      showNumbers: true,
      footerNote: "Return completed sheets to the ministry leader.",
      footerReference: "CROSSPOINTE CREATIVE",
      accent: "red",
    },
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  };
}

function directoryCardPayload(
  cardId = "manual-card",
  projectId = "document-a",
) {
  return {
    id: cardId,
    name: "Young Adults",
    subtitle: "Tuesdays at 7:00 PM",
    details: "Community for young adults.",
    imageUrl:
      "https://firebasestorage.googleapis.com/v0/b/example/o/group.jpg",
    imageStoragePath:
      `studio-projects/${projectId}/directory-group.jpg`,
    sourceType: "manual",
    sourceId: "",
    publicUrl: "",
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  };
}

function directoryPagePayload(cardOrder = []) {
  return {
    schemaVersion: 1,
    templateId: "document-directory",
    content: {
      eyebrow: "CROSSPOINTE CREATIVE | DIRECTORY",
      audience: "FIND YOUR PLACE",
      documentNumber: "DIR 01",
      title: "Pointe Groups Directory",
      subtitle: "Find a place to connect and grow.",
      cardOrder,
      footerNote: "Find current details at central.crosspointe.tv.",
      footerReference: "CROSSPOINTE CREATIVE",
      accent: "red",
    },
    createdAt: firebase.firestore.FieldValue.serverTimestamp(),
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  };
}

async function createDocumentProject(db, projectId = "document-a") {
  const batch = db.batch();
  batch.set(
    db.doc(`centralStudioProjects/${projectId}`),
    documentProjectPayload(),
  );
  batch.set(
    db.doc(`centralStudioProjects/${projectId}/pages/page-one`),
    onePagerPagePayload(),
  );
  return batch.commit();
}

async function seedUser(uid, permission = "edit") {
  await environment.withSecurityRulesDisabled(async (context) => {
    await context
      .firestore()
      .doc(`centralAdmin/root/users/${uid}`)
      .set({active: true, pageAccess: {studio: permission}});
  });
}

test.before(async () => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Use the local Firestore emulator.");
  serverApp = initializeApp({projectId}, "studio-test-server");
  server = getFirestore(serverApp);
  environment = await initializeTestEnvironment({
    projectId,
    firestore: {
      rules: fs.readFileSync(path.join(projectRoot, "firestore.rules"), "utf8"),
    },
    storage: {
      rules: fs.readFileSync(path.join(projectRoot, "storage.rules"), "utf8"),
    },
  });
});

test.beforeEach(async () => {
  await environment.clearFirestore();
  await environment.clearStorage();
  await Promise.all([
    seedUser("owner"),
    seedUser("member"),
    seedUser("other"),
    seedUser("viewer", "view"),
    seedUser("studio-admin", "admin"),
    seedUser("approver", "approve"),
  ]);
});

test.after(async () => {
  await environment.cleanup();
  await deleteApp(serverApp);
});

test("folder editors discover existing and future projects, lose inherited access and retain separate shares", async () => {
  const owner = environment.authenticatedContext("owner");
  const db = owner.firestore();
  const member = environment.authenticatedContext("member");
  const editor = member.firestore();
  const outsider = environment.authenticatedContext("other").firestore();
  const project = (db, id) => db.doc(`centralStudioProjects/${id}`);
  const user = (uid) => server.doc(`centralAdmin/root/users/${uid}`);
  await user("member").update({email: "editor@example.com"});
  await user("viewer").update({email: "viewer@example.com"});
  await createDocumentProject(db, "document");
  await project(db, "graphic").set(eventProjectPayload());
  await project(outsider, "foreign").set(eventProjectPayload("other"));
  await assertFails(project(db, "forged").set({...projectPayload(), folderMemberUids: ["member"]}));
  const store = createStudioFolderStore({firestore: db, user: {uid: "owner"}});
  const initial = await store.create({name: "Christmas", slug: "catm"}, "document");
  const id = initial.createdFolderId;
  const save = async (action, ...args) => saveStudioFolder({
    folders: (await store.load()).folders, store, action, args,
    cloud: {changeFolder: (body) => changeStudioFolder(server, "owner", body)},
  });
  const share = async (emails, expectedProjectIds) => {
    const folder = (await store.load()).folders.find((item) => item.id === id);
    return save("share", id, {...folderAudience(folder), emails, expectedProjectIds});
  };
  const emails = ["EDITOR@example.com"];
  await assert.rejects(share(["viewer@example.com"], ["document"]), /active Studio editor/);
  await assert.rejects(share(emails, []), /changed/);
  await store.move("foreign", id);
  await assert.rejects(share(emails, ["foreign", "document"]), /own/);
  await assertFails(project(editor, "document").get());
  await store.move("stale", id);
  const cleanup = {emails, expectedShareId: "", expectedMemberUids: [], expectedProjectIds: ["foreign", "document", "stale"]};
  await assert.rejects(save("share", id, {...cleanup, excludedProjectIds: ["document"]}), /changed/);
  const shared = await save("share", id, {...cleanup, excludedProjectIds: ["foreign", "stale"]});
  assert.deepEqual(shared.assignments, {document: id});
  const shareId = shared.folders[0].shareId;
  const projection = `centralStudioSharedFolders/${shareId}`;
  await assertFails(outsider.doc(projection).get());
  await assertFails(editor.collection("centralStudioSharedFolders").get());
  await assertFails(editor.doc(projection).update({memberUids: ["member", "other"]}));
  await assertFails(db.doc(projection).delete());
  await assertFails(db.doc("centralStudioOrganization/owner").set({schemaVersion: 1, folders: {}, assignments: {},
    change: {kind: "folder", id}}));
  await assertFails(project(db, "document").update({folderMemberUids: ["other"], revision: 2, updatedAt: firebase.firestore.FieldValue.serverTimestamp()}));
  const cloud = createStudioCloud({auth: {}, user: {uid: "member"}, firestore: editor, storage: member.storage()});
  const readIds = async () => (await cloud.loadProjects()).map((p) => { assert.equal(p.shared, true); return p.id; }).sort();
  assert.deepEqual(await readIds(), ["document"]);
  await save("update", id, {name: "Movies", slug: "catm 26"});
  const info = (await editor.doc(projection).get()).data();
  assert.equal(info.slug, "CATM-26");
  assert.equal(info.name, "Movies");
  assert.equal(JSON.stringify(info).includes("@"), false);
  const page = editor.doc("centralStudioProjects/document/pages/page-one");
  const edit = editor.batch();
  edit.update(project(editor, "document"), {revision: 2, updatedAt: firebase.firestore.FieldValue.serverTimestamp()});
  edit.update(page, {"content.subtitle": "Edited by folder member", updatedAt: firebase.firestore.FieldValue.serverTimestamp()});
  await assertSucceeds(edit.commit());
  await assertFails(project(editor, "document").delete());
  await assertFails(project(outsider, "document").get());
  await assert.rejects(save("move", "foreign", id), /own/);
  await save("move", "graphic", id);
  assert.deepEqual(await readIds(), ["document", "graphic"]);
  const previousWindow = globalThis.window;
  globalThis.window = {firebase};
  try {
    const ownerCloud = createStudioCloud({auth: {}, user: {uid: "owner"}, firestore: db, storage: owner.storage()});
    const carousel = createStudioProject("social-simple-statement");
    carousel.postMode = "carousel";
    carousel.carouselSlides = [createSocialCarouselSlide(carousel.content, "slide-two", carousel.templateId)];
    await ownerCloud.saveProject(carousel);
    await save("move", carousel.id, id);
    const received = await cloud.loadProject(carousel.id);
    assert.equal(received.shared, true);
    assert.equal(received.carouselSlides.length, 1);
    received.carouselSlides[0].content.title = "Changed by a teammate";
    await cloud.saveProject(received);
    assert.equal((await ownerCloud.loadProject(carousel.id)).carouselSlides[0].content.title, "Changed by a teammate");
    await save("move", carousel.id, "");
    assert.equal(await cloud.loadProject(carousel.id), null);
    await assertFails(editor.doc(`centralStudioProjects/${carousel.id}/slides/slide-two`).get());
  } finally {
    globalThis.window = previousWindow;
  }
  const asset = member.storage().ref("studio-projects/graphic/background.png");
  await assertSucceeds(asset.put(new Uint8Array([137, 80, 78, 71]), {contentType: "image/png"}));
  await assertSucceeds(asset.getMetadata());
  await user("member").update({active: false});
  await assertFails(project(editor, "graphic").get());
  await assertFails(asset.getMetadata());
  await user("member").update({active: true});
  await save("move", "graphic", "");
  assert.equal(await cloud.canReadProject("graphic"), false);
  await assertFails(asset.getMetadata());
  await assertFails(project(editor, "graphic").get());
  await save("move", "graphic", id);
  const token = await issueShare("graphic");
  await acceptStudioShare(server, "member", token);
  await leaveStudioProject(server, "member", "graphic");
  await assertSucceeds(asset.getMetadata());
  assert.deepEqual(await readIds(), ["document", "graphic"]);
  await acceptStudioShare(server, "member", token);
  assert.deepEqual(await readIds(), ["document", "graphic"]);
  await share([], ["graphic", "document"]);
  assert.equal(await cloud.canReadProject("graphic"), true);
  await assertFails(page.get());
  await assertFails(editor.doc(projection).get());
  await assertSucceeds(asset.getMetadata());
  assert.deepEqual(await readIds(), ["graphic"]);
  await share(emails, ["graphic", "document"]);
  await save("remove", id);
  await assertFails(page.get());
  assert.deepEqual(await readIds(), ["graphic"]);
  assert.equal((await store.create({name: "Private"})).folders.length, 1);
});

test("legacy Settings access can load and save Studio projects and read library logos", async () => {
  const logoPath = "studio-library/logos/legacy-logo/source.png";
  await environment.withSecurityRulesDisabled(async (context) => {
    await context.storage().ref(logoPath).put(new Uint8Array([137, 80, 78, 71]), {
      contentType: "image/png",
    });
  });
  for (const [uid, pageAccess] of [
    ["legacy-settings", {settings: "admin"}],
    ["null-studio", {studio: null, settings: "admin"}],
  ]) {
    await environment.withSecurityRulesDisabled(async (context) => {
      await context.firestore().doc(`centralAdmin/root/users/${uid}`).set({
        active: true,
        pageAccess,
      });
    });
    const context = environment.authenticatedContext(uid);
    const db = context.firestore();
    const reference = db.doc(`centralStudioProjects/${uid}`);
    await assertSucceeds(reference.set(projectPayload(uid)));
    await assertSucceeds(reference.get());
    await assertSucceeds(db.collection("centralStudioProjects").where("ownerUid", "==", uid).get());
    await assertSucceeds(db.collection("centralStudioMemberships").where("memberUid", "==", uid).get());
    await assertSucceeds(db.collection("centralStudioLogoLibrary").get());
    await assertSucceeds(reference.update({
      name: "Updated Legacy Project",
      revision: 2,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }));
    await assertSucceeds(context.storage().ref(logoPath).getDownloadURL());
    // Settings fallback does not grant Studio-only library administration.
    await assertFails(db.doc(`centralStudioLogoLibrary/${uid}`).set(logoLibraryPayload(uid, uid)));
    await assertFails(context.storage().ref(`studio-library/logos/${uid}/source.png`).put(
      new Uint8Array([137, 80, 78, 71]), {contentType: "image/png"},
    ));
  }
});

test("Settings fallback preserves explicit Studio restrictions and inactive account denial", async () => {
  const logoPath = "studio-library/logos/restricted-logo/source.png";
  await environment.withSecurityRulesDisabled(async (context) => {
    await context.storage().ref(logoPath).put(new Uint8Array([137, 80, 78, 71]), {
      contentType: "image/png",
    });
  });
  for (const [uid, userData, canRead] of [
    ["explicit-none", {active: true, pageAccess: {studio: "none", settings: "admin"}}, false],
    ["explicit-view", {active: true, pageAccess: {studio: "view", settings: "admin"}}, true],
    ["legacy-inactive", {active: false, pageAccess: {settings: "admin"}}, false],
    ["no-permissions", {active: true, pageAccess: {}}, false],
    ["no-page-access", {active: true}, false],
  ]) {
    await environment.withSecurityRulesDisabled(async (context) => {
      await context.firestore().doc(`centralAdmin/root/users/${uid}`).set(userData);
      await context.firestore().doc(`centralStudioProjects/${uid}`).set(projectPayload(uid));
    });
    const context = environment.authenticatedContext(uid);
    const reference = context.firestore().doc(`centralStudioProjects/${uid}`);
    await (canRead ? assertSucceeds : assertFails)(reference.get());
    await (canRead ? assertSucceeds : assertFails)(context.storage().ref(logoPath).getDownloadURL());
    await assertFails(reference.update({
      name: "Denied Edit",
      revision: 2,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }));
    await assertFails(context.firestore().doc(`centralStudioProjects/${uid}-new`).set(projectPayload(uid)));
  }
});

test("owner can create, read, update, and delete a strictly valid project", async () => {
  const db = environment.authenticatedContext("owner").firestore();
  const reference = db.doc("centralStudioProjects/project-a");
  await assertSucceeds(reference.set(projectPayload()));
  await assertSucceeds(reference.get());
  await assertSucceeds(
    reference.update({
      name: "Updated Policy",
      revision: 2,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      name: "Stale Policy",
      revision: 2,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      name: "Skipped Revision",
      revision: 4,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertSucceeds(reference.delete());
});

test("Central Embed documents remain API-only for every browser client", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await context.firestore().doc("centralEmbeds/embed_abc123def456").set({
      schemaVersion: 1,
      name: "Private admin name",
      published: {items: []},
    });
  });

  const anonymous = environment.unauthenticatedContext().firestore();
  const adminUser = environment
      .authenticatedContext("studio-admin")
      .firestore();
  const anonymousReference = anonymous.doc(
      "centralEmbeds/embed_abc123def456",
  );
  const adminReference = adminUser.doc("centralEmbeds/embed_abc123def456");

  await assertFails(anonymousReference.get());
  await assertFails(anonymousReference.set({name: "Attack"}));
  await assertFails(adminReference.get());
  await assertFails(adminReference.update({name: "Bypass API"}));
  await assertFails(adminReference.delete());
});

test("Central Embed image storage remains API-only", async () => {
  const storage = environment
      .authenticatedContext("studio-admin")
      .storage();
  const reference = storage.ref(
      "central-embeds/embed_abc123def456/event-images/event-1.png",
  );
  await assertFails(reference.put(new Uint8Array([137, 80, 78, 71]), {
    contentType: "image/png",
  }));
  await assertFails(reference.getDownloadURL());
});

test("legacy browser assets are sanitized into a rules-valid cloud project", async () => {
  const db = environment.authenticatedContext("owner").firestore();
  const project = {
    ...createStudioProject("event-signal-stack"),
    id: "legacy-browser-project",
    name: "Legacy Browser Project",
  };
  project.content = {
    ...project.content,
    backgroundImage: "data:image/png;base64,legacy",
    backgroundImageSource: "upload",
    backgroundImageStoragePath: "",
    heroMode: "logo",
    heroLogo: "data:image/png;base64,legacy-logo",
    heroLogoSource: "upload",
    heroLogoStoragePath: "",
    heroLogoName: "Legacy logo",
  };
  const payload = projectForCloud(project, "owner");

  await assertSucceeds(
    db.doc("centralStudioProjects/legacy-browser-project").set({
      ...payload,
      createdAt: firebase.firestore.FieldValue.serverTimestamp(),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
});

test("project IDs reject characters that could alter storage path matching", async () => {
  const db = environment.authenticatedContext("owner").firestore();
  await assertFails(
    db.doc("centralStudioProjects/project.*").set(projectPayload()),
  );
});

test("owner can create and edit a multi-page document atomically", async () => {
  const db = environment.authenticatedContext("owner").firestore();
  await assertSucceeds(createDocumentProject(db));

  const root = db.doc("centralStudioProjects/document-a");
  const pageOne = db.doc("centralStudioProjects/document-a/pages/page-one");
  await assertSucceeds(root.get());
  await assertSucceeds(pageOne.get());
  await assertFails(pageOne.update({
    "content.subtitle": "A standalone child write must fail.",
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  }));

  const addPageBatch = db.batch();
  addPageBatch.update(root, {
    pageOrder: [
      "page-one",
      "checklist-one",
      "signup-one",
      "directory-one",
      "content-one",
    ],
    revision: 2,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
  addPageBatch.set(
    db.doc("centralStudioProjects/document-a/pages/checklist-one"),
    checklistPagePayload(),
  );
  addPageBatch.set(
    db.doc("centralStudioProjects/document-a/pages/signup-one"),
    signupSheetPagePayload(),
  );
  addPageBatch.set(
    db.doc("centralStudioProjects/document-a/pages/directory-one"),
    directoryPagePayload(),
  );
  addPageBatch.set(
    db.doc("centralStudioProjects/document-a/pages/content-one"),
    contentPagePayload(),
  );
  await assertSucceeds(addPageBatch.commit());

  const firstChecklistUpdate = db.batch();
  firstChecklistUpdate.update(root, {
    revision: 3,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
  firstChecklistUpdate.update(
    db.doc("centralStudioProjects/document-a/pages/checklist-one"), {
      "content.calloutText": "Verify the owner and due date.",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    },
  );
  await assertSucceeds(firstChecklistUpdate.commit());
  const secondChecklistUpdate = db.batch();
  secondChecklistUpdate.update(root, {
    revision: 4,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
  secondChecklistUpdate.update(
    db.doc("centralStudioProjects/document-a/pages/checklist-one"), {
      "content.footerNote":
        "For questions or issues, contact Riley Baker at rbaker@crosspointe.tv. For emergencies, call (918) 497-9557. If Riley is unavailable during an emergency, call Tyler Dickey at (580) 579-3526.",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    },
  );
  await assertSucceeds(secondChecklistUpdate.commit());
  await assertFails(
    db.doc("centralStudioProjects/document-a/pages/checklist-one").update({
      "content.footerNote": "x".repeat(501),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );

  const removePageBatch = db.batch();
  removePageBatch.update(root, {
    pageOrder: ["page-one", "signup-one", "directory-one", "content-one"],
    revision: 5,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
  removePageBatch.delete(
    db.doc("centralStudioProjects/document-a/pages/checklist-one"),
  );
  await assertSucceeds(removePageBatch.commit());
});

test("the Studio client can atomically save a document at the 20-page limit", async () => {
  const context = environment.authenticatedContext("owner");
  const project = createStudioProject("document-one-pager");
  project.id = "twenty-page-document";
  project.pages = Array.from({length: 20}, (_, index) =>
    createDocumentPage(
      "document-one-pager",
      {...policyContent(), title: `Page ${index + 1}`},
      `page-${index + 1}`,
    ),
  );
  const cloud = createStudioCloud({
    auth: {},
    firestore: context.firestore(),
    storage: context.storage(),
    user: {uid: "owner"},
  });
  const previousWindow = globalThis.window;
  globalThis.window = {firebase};
  try {
    await assertSucceeds(cloud.saveProject(project));
    const root = await context
      .firestore()
      .doc("centralStudioProjects/twenty-page-document")
      .get();
    assert.equal(root.data().pageOrder.length, 20);
    await Promise.all(
      project.pages.map((page) =>
        assertSucceeds(
          context
            .firestore()
            .doc(
              `centralStudioProjects/twenty-page-document/pages/${page.id}`,
            )
            .get(),
        ),
      ),
    );
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("the Studio client can atomically save 20 directory pages with eight cards each", async () => {
  const context = environment.authenticatedContext("owner");
  const project = createStudioProject("document-directory");
  project.id = "maximum-directory-document";
  const seedPage = project.pages[0];
  project.pages = Array.from({length: 20}, (_, pageIndex) => ({
    ...structuredClone(seedPage),
    id: `directory-page-${pageIndex + 1}`,
    content: {
      ...structuredClone(seedPage.content),
      documentNumber: `DIR ${pageIndex + 1}`,
      cards: Array.from({length: 8}, (_, cardIndex) => ({
        ...structuredClone(seedPage.content.cards[0]),
        id: `card-${pageIndex + 1}-${cardIndex + 1}`,
        name: `Group ${pageIndex + 1}-${cardIndex + 1}`,
      })),
    },
  }));
  const cloud = createStudioCloud({
    auth: {},
    firestore: context.firestore(),
    storage: context.storage(),
    user: {uid: "owner"},
  });
  const previousWindow = globalThis.window;
  globalThis.window = {firebase};
  try {
    const saved = await assertSucceeds(cloud.saveProject(project));
    assert.equal(saved._cloudRevision, 1);
    const cards = await Promise.all(
      project.pages.flatMap((page) => page.content.cards.map((card) =>
        context.firestore().doc(
          `centralStudioProjects/${project.id}/pages/${page.id}/cards/${card.id}`,
        ).get(),
      )),
    );
    assert.equal(cards.filter((card) => card.exists).length, 160);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("two Studio clients cannot overwrite the same cloud revision", async () => {
  const context = environment.authenticatedContext("owner");
  const makeCloud = () => createStudioCloud({
    auth: {},
    firestore: context.firestore(),
    storage: context.storage(),
    user: {uid: "owner"},
  });
  const firstCloud = makeCloud();
  const secondCloud = makeCloud();
  const project = createStudioProject("event-signal-stack");
  project.id = "revision-conflict";
  const previousWindow = globalThis.window;
  globalThis.window = {firebase};
  try {
    await firstCloud.saveProject(project);
    const firstCopy = await firstCloud.loadProject(project.id);
    const staleCopy = await secondCloud.loadProject(project.id);
    const saved = await firstCloud.saveProject({
      ...firstCopy,
      content: {...firstCopy.content, title: "First writer wins"},
    });
    await assert.rejects(
      secondCloud.saveProject({
        ...staleCopy,
        content: {...staleCopy.content, title: "Stale overwrite"},
      }),
      (error) => error.code === "studio/conflict" &&
        error.expectedRevision === 1 && error.actualRevision === 2,
    );
    const latest = await secondCloud.loadProject(project.id);
    assert.equal(saved._cloudRevision, 2);
    assert.equal(latest._cloudRevision, 2);
    assert.equal(latest.content.title, "First writer wins");
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("a stale client cannot recreate a project deleted on another device", async () => {
  const context = environment.authenticatedContext("owner");
  const cloud = createStudioCloud({
    auth: {},
    firestore: context.firestore(),
    storage: context.storage(),
    user: {uid: "owner"},
  });
  const project = createStudioProject("event-signal-stack");
  project.id = "remotely-deleted-conflict";
  const previousWindow = globalThis.window;
  globalThis.window = {firebase};
  try {
    const saved = await cloud.saveProject(project);
    await environment.withSecurityRulesDisabled((adminContext) =>
      adminContext.firestore().doc(
        "centralStudioProjects/remotely-deleted-conflict",
      ).delete(),
    );
    const restartedCloud = createStudioCloud({
      auth: {},
      firestore: context.firestore(),
      storage: context.storage(),
      user: {uid: "owner"},
    });
    await assert.rejects(
      restartedCloud.saveProject({
        ...saved,
        content: {...saved.content, title: "Must not return"},
      }),
      (error) => error.code === "studio/conflict" &&
        error.expectedRevision === 1 && error.actualRevision === null,
    );
    assert.equal(await restartedCloud.loadProject(project.id), null);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("document pages reject orphan writes and malformed content", async () => {
  const db = environment.authenticatedContext("owner").firestore();
  await assertFails(
    db
      .doc("centralStudioProjects/missing/pages/orphan")
      .set(onePagerPagePayload()),
  );

  await assertSucceeds(createDocumentProject(db));
  const unlistedPage = db.doc(
    "centralStudioProjects/document-a/pages/not-in-order",
  );
  await assertFails(unlistedPage.set(checklistPagePayload()));

  const invalidBlock = contentPagePayload();
  invalidBlock.content.blocks[0].html = "<script>alert(1)</script>";
  const invalidBatch = db.batch();
  invalidBatch.update(db.doc("centralStudioProjects/document-a"), {
    pageOrder: ["page-one", "unsafe-content"],
    revision: 2,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
  invalidBatch.set(
    db.doc("centralStudioProjects/document-a/pages/unsafe-content"),
    invalidBlock,
  );
  await assertFails(invalidBatch.commit());

  const tooManyPages = Array.from({length: 21}, (_, index) => `page-${index}`);
  await assertFails(
    db.doc("centralStudioProjects/document-a").update({
      pageOrder: tooManyPages,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    db.doc("centralStudioProjects/document-a").update({
      pageOrder: ["page-one", "page-one"],
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );

  const invalidSignup = signupSheetPagePayload();
  invalidSignup.content.signupCount = 25;
  const invalidSignupBatch = db.batch();
  invalidSignupBatch.update(db.doc("centralStudioProjects/document-a"), {
    pageOrder: ["page-one", "invalid-signup"],
    revision: 2,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
  invalidSignupBatch.set(
    db.doc("centralStudioProjects/document-a/pages/invalid-signup"),
    invalidSignup,
  );
  await assertFails(invalidSignupBatch.commit());

  const invalidDirectory = directoryPagePayload(["unsafe-card"]);
  const invalidDirectoryBatch = db.batch();
  invalidDirectoryBatch.update(db.doc("centralStudioProjects/document-a"), {
    pageOrder: ["page-one", "invalid-directory"],
    revision: 2,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
  invalidDirectoryBatch.set(
    db.doc("centralStudioProjects/document-a/pages/invalid-directory"),
    invalidDirectory,
  );
  await assertSucceeds(invalidDirectoryBatch.commit());
  await assertFails(
    db
      .doc(
        "centralStudioProjects/document-a/pages/invalid-directory/cards/unsafe-card",
      )
      .set(directoryCardPayload("unsafe-card", "someone-else")),
  );

});

test("a full eight-card directory stays within the rules budget", async () => {
  const db = environment.authenticatedContext("owner").firestore();
  await assertSucceeds(createDocumentProject(db));
  const cardIds = Array.from(
    {length: 8},
    (_, index) => `directory-card-${index + 1}`,
  );
  const fullDirectory = directoryPagePayload(cardIds);
  const batch = db.batch();
  batch.update(db.doc("centralStudioProjects/document-a"), {
    pageOrder: ["page-one", "full-directory"],
    revision: 2,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
  batch.set(
    db.doc("centralStudioProjects/document-a/pages/full-directory"),
    fullDirectory,
  );
  for (const cardId of cardIds) {
    batch.set(
      db.doc(
        `centralStudioProjects/document-a/pages/full-directory/cards/${cardId}`,
      ),
      directoryCardPayload(cardId),
    );
  }
  await assertSucceeds(batch.commit());
});

test("a legacy policy can migrate to a document project in one batch", async () => {
  const context = environment.authenticatedContext("owner");
  const db = context.firestore();
  const root = db.doc("centralStudioProjects/legacy-policy");
  const legacyPayload = projectPayload();
  delete legacyPayload.revision;
  await environment.withSecurityRulesDisabled((context) =>
    context.firestore().doc("centralStudioProjects/legacy-policy").set({
      ...legacyPayload,
      createdAt: firebase.firestore.Timestamp.now(),
      updatedAt: firebase.firestore.Timestamp.now(),
    }),
  );
  await acceptStudioShare(server, "member", await issueShare("legacy-policy"));
  const existing = await root.get();

  // An older tab replacing the root without carrying grants must fail
  // atomically. Retrying through the current client keeps both the grants
  // and the original creation timestamp.
  const stale = db.batch();
  stale.set(root, {
    ...documentProjectPayload("owner", ["legacy-page"]),
    revision: 1,
    createdAt: existing.data().createdAt,
  });
  stale.set(root.collection("pages").doc("legacy-page"), onePagerPagePayload());
  await assertFails(stale.commit());
  assert.equal((await root.get()).data().schemaVersion, 1);
  assert.equal((await server.doc(root.path + "/pages/legacy-page").get()).exists, false);

  const cloud = createStudioCloud({
    auth: {}, firestore: db, storage: context.storage(), user: {uid: "owner"},
  });
  const previousWindow = globalThis.window;
  globalThis.window = {firebase};
  try {
    const loaded = await cloud.loadProject("legacy-policy");
    await assertSucceeds(cloud.saveProject(loaded));
    const upgraded = (await root.get({source: "server"})).data();
    assert.equal(upgraded.schemaVersion, 2);
    assert.equal(upgraded.revision, 1);
    assert.deepEqual(upgraded.directMemberUids, ["member"]);
    assert.ok(upgraded.createdAt.isEqual(existing.data().createdAt));
    await assertSucceeds(root.collection("pages").doc(upgraded.pageOrder[0]).get());
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("the Studio client assigns revision one while migrating a legacy Social Post", async () => {
  const context = environment.authenticatedContext("owner");
  const legacy = socialProjectPayload("social-scripture");
  legacy.schemaVersion = 1;
  delete legacy.revision;
  delete legacy.postMode;
  delete legacy.slideOrder;
  await environment.withSecurityRulesDisabled((adminContext) =>
    adminContext.firestore().doc(
      "centralStudioProjects/legacy-social",
    ).set({
      ...legacy,
      createdAt: firebase.firestore.Timestamp.now(),
      updatedAt: firebase.firestore.Timestamp.now(),
    }),
  );
  const cloud = createStudioCloud({
    auth: {},
    firestore: context.firestore(),
    storage: context.storage(),
    user: {uid: "owner"},
  });
  const previousWindow = globalThis.window;
  globalThis.window = {firebase};
  try {
    await acceptStudioShare(server, "member", await issueShare("legacy-social"));
    const loaded = await cloud.loadProject("legacy-social");
    assert.equal(loaded._cloudRevision, 0);
    const saved = await cloud.saveProject(loaded);
    assert.equal(saved._cloudRevision, 1);
    const root = await context.firestore().doc(
      "centralStudioProjects/legacy-social",
    ).get({source: "server"});
    assert.equal(root.data().schemaVersion, 3);
    assert.deepEqual(root.data().directMemberUids, ["member"]);
    assert.equal(root.data().revision, 1);
    await assertSucceeds(root.ref.collection("slides").doc("primary").get());
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

function mixedPortraitCarousel() {
  const project = createStudioProject("social-cloud-statement");
  project.postMode = "carousel";
  const unsplashContent = {
    backgroundImageSource: "unsplash",
    backgroundImageUrl: "https://images.unsplash.com/photo-123?auto=format&fit=crop&w=1600&q=80",
    unsplashPhotoId: "photo-123",
    unsplashPhotographerName: "Test Photographer",
    unsplashPhotographerUrl: "https://unsplash.com/@test?utm_source=central&utm_medium=referral",
    unsplashPhotoUrl: "https://unsplash.com/photos/photo-123?utm_source=central&utm_medium=referral",
  };
  Object.assign(project.content, {
    ...unsplashContent, backgroundImageOpacity: 0.5,
    title: "A".repeat(206) + "\n\n", format: "portrait", swipeCue: "off",
  });
  const second = createStudioProject("social-split-editorial");
  Object.assign(second.content, {
    ...unsplashContent, backgroundImageOpacity: 0.4,
    title: "A".repeat(11) + "\n" + "B".repeat(11),
    subtitle: "B".repeat(132) + "\n\n", cta: "C".repeat(16),
    format: "portrait", swipeCue: "off",
  });
  project.carouselSlides = [createSocialCarouselSlide(second.content, "second", second.templateId)];
  return project;
}

test("a built-in bug saves on events and social slides, but unknown marks are rejected", async () => {
  const context = environment.authenticatedContext("owner");
  const ref = context.firestore().doc("centralStudioProjects/event-bug");
  const event = eventProjectPayload();
  event.content.brandMark = "bug";
  await assertSucceeds(ref.set(event));
  await assertFails(ref.update({
    "content.brandMark": "bug-other", revision: 2, updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  }));
  const cloud = createStudioCloud({
    auth: {}, firestore: context.firestore(), storage: context.storage(), user: {uid: "owner"},
  });
  const project = mixedPortraitCarousel();
  project.carouselSlides[0].content.brandMark = "bug";
  const previousWindow = globalThis.window;
  globalThis.window = {firebase};
  try {
    await assertSucceeds(cloud.saveProject(project));
    const loaded = await cloud.loadProject(project.id);
    assert.equal(loaded.carouselSlides[0].content.brandMark, "bug");
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("mixed portrait carousel saves multiline titles and subtitles without permission errors", async () => {
  const context = environment.authenticatedContext("owner");
  const cloud = createStudioCloud({
    auth: {}, firestore: context.firestore(), storage: context.storage(), user: {uid: "owner"},
  });
  const project = mixedPortraitCarousel();
  const previousWindow = globalThis.window;
  globalThis.window = {firebase};
  try {
    const created = await assertSucceeds(cloud.saveProject(project));
    const loaded = await cloud.loadProject(project.id);
    assert.equal(loaded.content.title, project.content.title);
    assert.equal(loaded.carouselSlides[0].content.subtitle, project.carouselSlides[0].content.subtitle);
    const updated = await assertSucceeds(cloud.saveProject({...loaded, name: "Updated Carousel"}));
    assert.equal(updated._cloudRevision, created._cloudRevision + 1);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("an admin can expand a saved portrait cover to four slides and a teammate can edit it", async () => {
  const context = environment.authenticatedContext("studio-admin");
  const cloud = createStudioCloud({
    auth: {}, firestore: context.firestore(), storage: context.storage(), user: {uid: "studio-admin"},
  });
  const project = mixedPortraitCarousel();
  const [second] = project.carouselSlides;
  Object.assign(project.content, {
    eyebrow: "Series name", title: "A".repeat(77),
    subtitle: "Reference", brandMark: "full", brandColor: "white",
    swipeCue: "arrow", accentTextColor: "#4bc3a7",
  });
  const previousWindow = globalThis.window;
  globalThis.window = {firebase};
  try {
    const coverOnly = await assertSucceeds(cloud.saveProject({...project, carouselSlides: []}));
    const carouselSlides = ["left", "right", "left"].map((textAlignment, index) =>
      createSocialCarouselSlide({
        ...second.content, eyebrow: project.content.eyebrow, accentTextColor: "#ffe228",
        textAlignment, brandMark: "full", brandColor: "white",
        title: "A".repeat(16) + "\n" + "B".repeat(16),
        subtitle: "A".repeat(72) + "\n\n" + "B".repeat(53) + "\n",
        cta: "C".repeat(22),
      }, `slide-${index + 2}`, second.templateId));
    await assertSucceeds(cloud.saveProject({...coverOnly, carouselSlides}));
    const reopened = await cloud.loadProject(project.id);
    assert.equal(reopened.carouselSlides.length, 3);
    assert.equal(reopened._cloudRevision, coverOnly._cloudRevision + 1);
    reopened.carouselSlides[2].content.title = "Another\nclosing slide";
    await assertSucceeds(cloud.saveProject(reopened));
    assert.equal((await cloud.loadProject(project.id)).carouselSlides[2].content.title, "Another\nclosing slide");

    // A direct editor grant takes the longest authorization path.
    await acceptStudioShare(server, "member", await issueShare(project.id, {ownerUid: "studio-admin"}));
    const member = environment.authenticatedContext("member");
    const editor = createStudioCloud({
      auth: {}, firestore: member.firestore(), storage: member.storage(), user: {uid: "member"},
    });
    const shared = await editor.loadProject(project.id);
    shared.carouselSlides[1].content.title = "Edited by a teammate";
    await assertSucceeds(editor.saveProject(shared));
    assert.equal((await cloud.loadProject(project.id)).carouselSlides[1].content.title, "Edited by a teammate");
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("CrossPointe 2027 validates project-scoped uploads on every appended design", async () => {
  const db = environment.authenticatedContext("owner").firestore();
  const ref = db.doc("centralStudioProjects/all-designs");
  const cards = Array.from({length: 21}, (_, index) => ({
    settings: "{}", path: `studio-projects/${ref.id}/photo-${index}.png`,
  }));
  const settingsAtLength = length => JSON.stringify({text: "x".repeat(length - '{"text":""}'.length)});
  cards[19].settings = settingsAtLength(8192);
  const content = {cards, format: "Screen", active: 0};
  const data = {...projectPayload(), templateId: CP27_ID, content};
  await assertSucceeds(ref.set(data));
  await assertFails(ref.update({
    "content.cards": cards.with(19, {...cards[19], settings: settingsAtLength(8193)}),
    revision: 2, updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  }));
  for (let index = 15; index <= 20; index++) {
    const invalid = cards.with(index, {settings: "{}", path: "studio-projects/another/photo.png"});
    await assertFails(ref.update({
      "content.cards": invalid, revision: 2, updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }));
  }
  await assertSucceeds(ref.update({
    "content.active": 20, revision: 2, updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  }));
});

test("CrossPointe 2027 accepts legacy saves and upgrades without losing earlier artwork", async () => {
  const context = environment.authenticatedContext("owner");
  const firestore = context.firestore();
  const storage = context.storage();
  const cloud = createStudioCloud({auth: {}, firestore, storage, user: {uid: "owner"}});
  const project = createStudioProject(CP27_ID, 14);
  const reference = firestore.doc(`centralStudioProjects/${project.id}`);
  const legacy = projectForCloud(project, "owner");
  legacy.content.cards = legacy.content.cards.slice(0, 15);
  legacy.content.format = "Story";
  const timestamp = firebase.firestore.FieldValue.serverTimestamp();
  await assertSucceeds(reference.set({...legacy, createdAt: timestamp, updatedAt: timestamp}));
  const photo = storage.ref(`studio-projects/${project.id}/original.png`);
  await photo.put(new Uint8Array([137, 80, 78, 71]), {contentType: "image/png"});
  legacy.content.cards[2] = {
    settings: JSON.stringify({one: "Original", crops: {Story: {px: 0.2, py: 0.4, zoom: 1.8}}}),
    path: photo.fullPath,
  };
  await assertSucceeds(reference.update({content: legacy.content, revision: 2, updatedAt: timestamp}));
  await assertFails(reference.update({"content.active": 15, revision: 3, updatedAt: timestamp}));

  const previousWindow = globalThis.window;
  globalThis.window = {firebase};
  try {
    const opened = await cloud.loadProject(project.id);
    assert.equal(opened.content.active, 14);
    assert.equal(opened.content.format, "Story");
    assert.equal(opened.content.cards.length, 21);
    assert.deepEqual(opened.content.cards.slice(15), project.content.cards.slice(15));
    assert.equal(opened.content.cards[2].backgroundImage, await photo.getDownloadURL());
    assert.equal((await reference.get()).data().content.cards.length, 15);
    opened.content.active = 15;
    opened.content.cards[15].one = "New cohort";
    await cloud.saveProject(opened);
    const upgraded = (await reference.get()).data();
    assert.equal(upgraded.content.cards.length, 21);
    assert.equal(upgraded.revision, 3);
    await assertFails(reference.update({content: legacy.content, revision: 4, updatedAt: timestamp}));
    const reopened = await cloud.loadProject(project.id);
    assert.equal(reopened.content.active, 15);
    assert.equal(reopened.content.cards[15].one, "New cohort");
    assert.equal(reopened.content.cards[2].one, "Original");
    assert.deepEqual(reopened.content.cards[2].crops.Story, {px: 0.2, py: 0.4, zoom: 1.8});
    assert.equal(reopened.content.cards[2].backgroundImageStoragePath, photo.fullPath);
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("CrossPointe 2027 saves all card edits, copies inactive uploads and rejects invalid collection writes", {timeout: 90_000}, async () => {
  const context = environment.authenticatedContext("owner");
  const firestore = context.firestore();
  const storage = context.storage();
  const user = {uid: "owner"};
  // firebase-tools 15.22.4 parses each Storage rules stdout chunk as one
  // response. Two simultaneous image lookups can be combined and dropped,
  // leaving CI waiting forever. Queue only this fixture's URL reads. Each
  // lookup still goes through the real emulator under the caller's identity.
  let pending = Promise.resolve();
  function imageReader(bucket) {
    return {
      ref: (path) => ({
        getDownloadURL() {
          const read = pending.then(() => bucket.ref(path).getDownloadURL());
          pending = read.catch(() => {});
          return read;
        },
      }),
    };
  }
  const cloud = createStudioCloud({auth: {}, firestore, storage: imageReader(storage), user});
  const previousWindow = globalThis.window;
  globalThis.window = {firebase};
  try {
    const project = createStudioProject(CP27_ID);
    const {id} = project;
    const reference = firestore.doc(`centralStudioProjects/${id}`);
    const original = await cloud.saveProject(project);
    const photo = storage.ref(`studio-projects/${id}/photo.png`);
    const alternate = storage.ref(`studio-projects/${id}/alternate.png`);
    const bytes = new Uint8Array([137, 80, 78, 71]);
    await photo.put(bytes, {contentType: "image/png"});
    await alternate.put(bytes, {contentType: "image/png"});
    const url = await photo.getDownloadURL();
    const alternateUrl = await alternate.getDownloadURL();
    original.content.active = 20;
    original.content.cards.forEach((card, index) => {
      for (const [field, limit] of Object.entries(copyLimits)) {
        card[field] = String(index).padEnd(limit, "x");
      }
      card.plate = index % 2 === 0;
      card.backgroundImageStoragePath = index === 19 ? alternate.fullPath : photo.fullPath;
      card.backgroundImage = index === 19 ? alternateUrl : url;
      Object.keys(formats).forEach((format, i) => {
        card.crops[format] = {px: index / 20, py: i / 3, zoom: 2.7};
      });
    });
    let current = original;
    for (const format of Object.keys(formats)) {
      current.content.format = format;
      await cloud.saveProject(current);
      current = await cloud.loadProject(id);
      assert.equal(current.content.format, format);
      assert.equal(current.content.active, 20);
      assert.deepEqual(current.content.cards, original.content.cards);
    }
    await acceptStudioShare(server, "member", await issueShare(id, {ownerUid: user.uid}));
    const member = environment.authenticatedContext("member");
    const shared = createStudioCloud({
      auth: {}, firestore: member.firestore(),
      storage: imageReader(member.storage()), user: {uid: "member"},
    });
    const draft = await shared.loadProject(id);
    assert.equal(draft.content.cards[19].backgroundImage, alternateUrl);
    draft.content.cards[19].one = "Edited by another Studio member";
    await shared.saveProject(draft);
    current = await cloud.loadProject(id);
    assert.equal(current.content.cards[19].one, draft.content.cards[19].one);
    const data = (await reference.get()).data();
    assert.equal(data.schemaVersion, 1);
    assert.equal(data.sourceType, "manual");
    assert.equal(data.content.cards.length, 21);
    const outsider = environment.authenticatedContext("other");
    const otherProject = outsider.firestore().doc(reference.path);
    await assertFails(otherProject.get());
    await assertFails(otherProject.update({
      "content.active": 19, revision: data.revision + 1,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }));
    await assertFails(outsider.storage().ref(alternate.fullPath).getDownloadURL());
    assert.ok(!JSON.stringify(data).includes(url));
    const foreign = "studio-projects/someone-else/photo.png";
    const invalid = structuredClone(current);
    invalid.content.cards[19].backgroundImageStoragePath = foreign;
    assert.throws(() => projectForCloud(invalid, user.uid), /does not belong/);
    await assert.rejects(duplicateStudioProject(invalid, {user, cloud, storage}), /does not belong/);

    const changeLast = (changes) => [
      ...data.content.cards.slice(0, 20),
      {...data.content.cards[20], ...changes},
    ];
    for (const changes of [
      ...[14, 16, 17, 18, 19, 20].map(count => ({
        "content.active": 0, "content.cards": data.content.cards.slice(0, count),
      })),
      {"content.cards": [...data.content.cards, data.content.cards[0]]},
      {"content.cards": changeLast({path: foreign})},
      {"content.cards": changeLast({path: `studio-projects/${id}/nested/file.png`})},
      {"content.cards": changeLast({path: "https://example.com/photo.png"})},
      {"content.cards": changeLast({settings: JSON.stringify({text: "x".repeat(8192)})})},
      {"content.cards": changeLast({backgroundImage: url})},
      {"content.active": 21}, {"content.active": 0.5}, {"content.format": "Banner"},
      {"content.unexpected": true}, {sourceType: "planning-center"},
      {sourceId: "123"},
    ]) {
      await assertFails(reference.update({
        ...changes, revision: data.revision + 1,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      }));
    }

    const copy = await duplicateStudioProject(current, {user, cloud, storage});
    await photo.delete();
    await alternate.delete();
    const reopened = await cloud.loadProject(copy.id);
    const paths = new Set(reopened.content.cards.map(card => card.backgroundImageStoragePath));
    assert.equal(paths.size, 2);
    assert.ok([...paths].every(path => path.startsWith(`studio-projects/${copy.id}/`)));
    const inactive = reopened.content.cards[19];
    assert.deepEqual(new Uint8Array(await (await fetch(inactive.backgroundImage)).arrayBuffer()), bytes);
    assert.deepEqual(inactive.crops, original.content.cards[19].crops);

    // Settings are untrusted. Neither a URL nor a path inside the JSON may
    // override the separately validated Storage reference on hydration.
    await reference.update({
      "content.cards": changeLast({path: "", settings: JSON.stringify({
        backgroundImage: "https://example.com/injected.png", backgroundImageStoragePath: foreign,
        one: "Reloaded", crops: {Story: {px: -1, py: 2, zoom: 5}},
      })}),
      revision: data.revision + 1, updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    });
    const last = (await cloud.loadProject(id)).content.cards[20];
    assert.equal(last.backgroundImage, "");
    assert.equal(last.backgroundImageStoragePath, "");
    assert.equal(last.one, "Reloaded");
    assert.deepEqual(last.crops.Story, {px: 0, py: 1, zoom: 2.7});
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("Bold Opener events save and reopen their event details, accent and artwork references", async () => {
  const context = environment.authenticatedContext("owner");
  const firestore = context.firestore();
  const cloud = createStudioCloud({
    auth: {}, firestore, storage: context.storage(), user: {uid: "owner"},
  });
  const project = createStudioProject("event-bold-opener");
  const id = project.id;
  project.name = "Community Night";
  Object.assign(project.content, {
    title: "Community Night", date: "NOVEMBER 10", time: "6 PM",
    location: "Central", cta: "Register today", accentTextColor: "#CE7733",
  });
  const previousWindow = globalThis.window;
  globalThis.window = {firebase};
  try {
    await cloud.saveProject(project);
    const [listed] = await cloud.loadProjects();
    assert.equal(listed.id, id);
    assert.equal(listed.templateId, "event-bold-opener");
    assert.equal(listed.content.fontKey, "bebas-neue");
    assert.equal(listed.content.accentTextColor, "#ce7733");
    assert.equal(listed.content.cta, "Register today");
    const logoPath = `studio-projects/${id}/logo.png`;
    const photoPath = `studio-projects/${id}/background.jpg`;
    Object.assign(listed.content, {
      heroMode: "logo",
      heroLogoSource: "upload", heroLogoStoragePath: logoPath, heroLogoName: "Event mark",
      backgroundImageSource: "upload", backgroundImageStoragePath: photoPath,
    });
    await cloud.saveProject(listed);
    const reopened = await cloud.loadProject(id);
    assert.equal(reopened.content.date, "NOVEMBER 10");
    assert.equal(reopened.content.time, "6 PM");
    assert.equal(reopened.content.location, "Central");
    assert.equal(reopened.content.heroLogoStoragePath, logoPath);
    assert.equal(reopened.content.backgroundImageStoragePath, photoPath);
    assert.equal(reopened.content.accentTextColor, "#ce7733");
    reopened.content.accentTextColor = "";
    const cleared = await cloud.saveProject(reopened);
    assert.equal((await cloud.loadProject(id)).content.accentTextColor, undefined);
    const reference = firestore.doc(`centralStudioProjects/${id}`);
    for (const changes of [
      {"content.swipeCue": "arrow"},
      {"content.composition": "pointe-glass"},
      {"content.accentTextColor": "yellow"},
    ]) {
      await assertFails(reference.update({
        ...changes, revision: cleared._cloudRevision + 1,
        updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
      }));
    }
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("event projects accept valid sources and reject cross-project upload paths", async () => {
  const db = environment.authenticatedContext("owner").firestore();
  const reference = db.doc("centralStudioProjects/event-a");
  await assertSucceeds(reference.set(eventProjectPayload()));
  const rallyPayload = eventProjectPayload();
  rallyPayload.templateId = "event-rally-poster";
  rallyPayload.content.fontKey = "bebas-neue";
  rallyPayload.content.composition = "rally-stripes";
  await assertSucceeds(
    db.doc("centralStudioProjects/event-rally").set(rallyPayload),
  );
  const futurePayload = eventProjectPayload();
  futurePayload.templateId = "event-future-block";
  futurePayload.content.fontKey = "unbounded";
  futurePayload.content.composition = "future-grid";
  await assertSucceeds(
    db.doc("centralStudioProjects/event-future").set(futurePayload),
  );
  const pointeGlassPayload = eventProjectPayload();
  pointeGlassPayload.templateId = "event-pointe-glass";
  pointeGlassPayload.content.fontKey = "google-sans";
  pointeGlassPayload.content.composition = "pointe-glass";
  await assertSucceeds(
    db.doc("centralStudioProjects/event-pointe-glass").set(pointeGlassPayload),
  );
  const centerStagePayload = eventProjectPayload();
  centerStagePayload.templateId = "event-center-stage";
  centerStagePayload.content.fontKey = "league-spartan";
  centerStagePayload.content.composition = "center-burst";
  await assertSucceeds(
    db.doc("centralStudioProjects/event-center-stage").set(centerStagePayload),
  );
  const timelessCenterPayload = eventProjectPayload();
  timelessCenterPayload.templateId = "event-timeless-center";
  timelessCenterPayload.content.fontKey = "bodoni-moda";
  timelessCenterPayload.content.composition = "serif-medallion";
  await assertSucceeds(
    db.doc("centralStudioProjects/event-timeless-center").set(
      timelessCenterPayload,
    ),
  );
  const editorialPayload = eventProjectPayload();
  editorialPayload.templateId = "event-editorial-invitation";
  editorialPayload.content.fontKey = "bodoni-moda";
  editorialPayload.content.composition = "editorial-frame";
  await assertSucceeds(
    db.doc("centralStudioProjects/event-editorial").set(editorialPayload),
  );
  const editorialFlowPayload = eventProjectPayload();
  editorialFlowPayload.templateId = "event-editorial-invitation";
  editorialFlowPayload.content.fontKey = "forum";
  editorialFlowPayload.content.composition = "editorial-flow";
  await assertSucceeds(
    db.doc("centralStudioProjects/event-editorial-flow").set(
      editorialFlowPayload,
    ),
  );
  const welcomePayload = eventProjectPayload();
  welcomePayload.templateId = "event-scripted-welcome";
  welcomePayload.content.fontKey = "niconne";
  welcomePayload.content.composition = "welcome-halo";
  await assertSucceeds(
    db.doc("centralStudioProjects/event-welcome").set(welcomePayload),
  );
  const welcomeRibbonsPayload = eventProjectPayload();
  welcomeRibbonsPayload.templateId = "event-scripted-welcome";
  welcomeRibbonsPayload.content.fontKey = "forum";
  welcomeRibbonsPayload.content.composition = "welcome-ribbons";
  await assertSucceeds(
    db.doc("centralStudioProjects/event-welcome-ribbons").set(
      welcomeRibbonsPayload,
    ),
  );
  const smallGroupPayload = eventProjectPayload();
  smallGroupPayload.templateId = "document-small-group-leader";
  smallGroupPayload.name = "Small Group Leader";
  smallGroupPayload.content.format = "screen";
  smallGroupPayload.content.composition = "groups-gradient";
  smallGroupPayload.content.heroMode = "text";
  smallGroupPayload.content.time =
    "Wednesdays at 6:30 PM and Sundays at 10:30 AM CT";
  await assertSucceeds(
    db.doc("centralStudioProjects/small-group-leader").set(smallGroupPayload),
  );
  const overlongSmallGroupTimePayload = structuredClone(smallGroupPayload);
  overlongSmallGroupTimePayload.content.time = "x".repeat(49);
  await assertFails(
    db.doc("centralStudioProjects/small-group-leader-long-time").set(
      overlongSmallGroupTimePayload,
    ),
  );
  smallGroupPayload.content.format = "square";
  await assertFails(
    db.doc("centralStudioProjects/small-group-leader-square").set(
      smallGroupPayload,
    ),
  );
  const removedOrbitPayload = eventProjectPayload();
  removedOrbitPayload.templateId = "event-scripted-welcome";
  removedOrbitPayload.content.fontKey = "niconne";
  removedOrbitPayload.content.composition = "editorial";
  await assertFails(
    db.doc("centralStudioProjects/event-removed-orbit").set(
      removedOrbitPayload,
    ),
  );
  const mismatchedPayload = eventProjectPayload();
  mismatchedPayload.templateId = "event-rally-poster";
  mismatchedPayload.content.fontKey = "bebas-neue";
  mismatchedPayload.content.composition = "future-grid";
  await assertFails(
    db.doc("centralStudioProjects/event-mismatched").set(mismatchedPayload),
  );
  const mismatchedCenteredPayload = eventProjectPayload();
  mismatchedCenteredPayload.templateId = "event-timeless-center";
  mismatchedCenteredPayload.content.fontKey = "forum";
  mismatchedCenteredPayload.content.composition = "center-frame";
  await assertFails(
    db.doc("centralStudioProjects/event-mismatched-centered").set(
      mismatchedCenteredPayload,
    ),
  );
  const borrowedGlassPayload = eventProjectPayload();
  borrowedGlassPayload.templateId = "event-center-stage";
  borrowedGlassPayload.content.fontKey = "google-sans";
  borrowedGlassPayload.content.composition = "pointe-glass";
  await assertFails(
    db.doc("centralStudioProjects/event-borrowed-glass").set(
      borrowedGlassPayload,
    ),
  );
  const mismatchedGlassPayload = eventProjectPayload();
  mismatchedGlassPayload.templateId = "event-pointe-glass";
  mismatchedGlassPayload.content.fontKey = "google-sans";
  mismatchedGlassPayload.content.composition = "center-frame";
  await assertFails(
    db.doc("centralStudioProjects/event-mismatched-glass").set(
      mismatchedGlassPayload,
    ),
  );
  await assertSucceeds(
    reference.update({
      "content.optionalTextVisibility": "none",
      revision: 2,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.optionalTextVisibility": "hidden",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.optionalTextVisibility": 0,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertSucceeds(
    reference.update({
      "content.backgroundImageSource": "upload",
      "content.backgroundImageStoragePath":
        "studio-projects/event-a/background.png",
      revision: 3,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.backgroundImageStoragePath":
        "studio-projects/someone-elses-project/background.png",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.focalX": 101,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.focalX": "50",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.focalY": -1,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.imageZoom": 2.01,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertSucceeds(
    reference.update({
      "content.backgroundImageOpacity": 0.45,
      revision: 4,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.backgroundImageOpacity": 1.01,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertSucceeds(
    reference.update({
      "content.backgroundImageRotation": 225,
      revision: 5,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.backgroundImageRotation": 361,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.overlayBlendMode": "color-burn",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.fontKey": "comic-sans",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertSucceeds(
    reference.update({
      "content.fontWeight": "black",
      "content.brandMark": "heart",
      "content.brandColor": "red",
      revision: 6,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.fontWeight": "ultra",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.brandMark": "unapproved",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertSucceeds(
    reference.update({
      "content.heroMode": "logo",
      "content.heroLogoSource": "upload",
      "content.heroLogoStoragePath":
        "studio-projects/event-a/logo-event.png",
      "content.heroLogoName": "Event logo",
      revision: 7,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.heroLogoStoragePath":
        "studio-projects/someone-elses-project/logo-event.png",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertSucceeds(
    reference.update({
      "content.heroLogoSource": "library",
      "content.heroLogoLibraryId": "bids-for-kids",
      "content.heroLogoStoragePath":
        "studio-library/logos/bids-for-kids/source.webp",
      "content.heroLogoName": "Bids for Kids",
      revision: 8,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.heroLogoStoragePath":
        "studio-library/logos/another-logo/source.webp",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertSucceeds(
    reference.update({
      "content.heroLogoScale": 2,
      revision: 9,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.heroLogoScale": 2.01,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.heroLogoClearSpace": -1,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
});

test("Social Posts accept their strict layouts and reject event-only state", async () => {
  const db = environment.authenticatedContext("owner").firestore();
  const {primaryReference: scriptureReference} = await createSocialProject(
    db,
    "social-scripture",
    socialProjectPayload(),
  );
  await createSocialProject(db, "social-quote", socialProjectPayload("social-quote"));
  await createSocialProject(
    db,
    "social-statement",
    socialProjectPayload("social-statement"),
  );
  const pointeGlassPayload = socialProjectPayload("social-pointe-glass");
  pointeGlassPayload.content.heroMode = "logo";
  pointeGlassPayload.content.heroLogoSource = "upload";
  pointeGlassPayload.content.heroLogoStoragePath =
    "studio-projects/social-pointe-glass/logo-campaign.png";
  pointeGlassPayload.content.heroLogoName = "Campaign logo";
  const {primaryReference: pointeGlassReference} = await createSocialProject(
    db,
    "social-pointe-glass",
    pointeGlassPayload,
  );
  await assertFails(
    pointeGlassReference.update({
      "content.heroLogoStoragePath":
        "studio-projects/another-project/logo-campaign.png",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  const borrowedSocialGlass = socialProjectPayload("social-statement");
  const {reference: borrowedSocialReference, primaryReference: borrowedSlide} =
    await createSocialProject(db, "social-borrowed-glass", borrowedSocialGlass);
  const borrowedUpdate = db.batch();
  borrowedUpdate.update(borrowedSocialReference, {
    revision: 2, updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
  borrowedUpdate.update(borrowedSlide, {
    "content.composition": "pointe-glass", updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
  await assertFails(borrowedUpdate.commit());
  const mismatchedSocialGlass = socialProjectPayload("social-pointe-glass");
  const {reference: mismatchedSocialReference, primaryReference: mismatchedGlassSlide} =
    await createSocialProject(db, "social-mismatched-glass", mismatchedSocialGlass);
  const mismatchedGlassUpdate = db.batch();
  mismatchedGlassUpdate.update(mismatchedSocialReference, {
    revision: 2, updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
  mismatchedGlassUpdate.update(mismatchedGlassSlide, {
    "content.composition": "center-frame", updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
  await assertFails(mismatchedGlassUpdate.commit());
  const simpleStatement = socialProjectPayload("social-simple-statement");
  simpleStatement.content.flatColor = "cream";
  simpleStatement.content.backgroundImageSource = "upload";
  simpleStatement.content.backgroundImageStoragePath =
    "studio-projects/social-simple-statement/background.png";
  const {primaryReference: simpleStatementReference} = await createSocialProject(
    db,
    "social-simple-statement",
    simpleStatement,
  );
  await assertFails(
    simpleStatementReference.update({
      "content.backgroundImageStoragePath":
        "studio-projects/another-project/background.png",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  const simpleStatementUpdate = db.batch();
  simpleStatementUpdate.update(
    db.doc("centralStudioProjects/social-simple-statement"), {
      revision: 2,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    },
  );
  simpleStatementUpdate.update(simpleStatementReference, {
      "content.backgroundImageSource": "unsplash",
      "content.backgroundImageUrl":
        "https://images.unsplash.com/photo-simple-statement",
      "content.backgroundImageStoragePath": "",
      "content.unsplashPhotoId": "photo-simple-statement",
      "content.unsplashPhotographerName": "Studio Photographer",
      "content.unsplashPhotographerUrl":
        "https://unsplash.com/@studio-photographer",
      "content.unsplashPhotoUrl":
        "https://unsplash.com/photos/photo-simple-statement",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    });
  await assertSucceeds(simpleStatementUpdate.commit());
  await assertFails(
    simpleStatementReference.update({
      "content.unsplashPhotographerName": "",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  const simpleLogoPayload = socialProjectPayload("social-simple-statement");
  simpleLogoPayload.content.flatColor = "cream";
  simpleLogoPayload.content.heroMode = "logo";
  simpleLogoPayload.content.heroLogoSource = "upload";
  simpleLogoPayload.content.heroLogoStoragePath =
    "studio-projects/social-simple-logo/logo-campaign.png";
  simpleLogoPayload.content.heroLogoName = "Campaign logo";
  await createSocialProject(db, "social-simple-logo", simpleLogoPayload);

  const carouselPayload = socialProjectPayload("social-simple-statement");
  const coloredOpener = socialProjectPayload("social-bold-opener");
  coloredOpener.content.accentTextColor = "#2a78c3";
  await createSocialProject(db, "standalone-editorial-color", coloredOpener);
  carouselPayload.content.flatColor = "cream";
  carouselPayload.postMode = "carousel";
  carouselPayload.slideOrder = [
    "primary",
    "slide-2",
    "slide-3",
    "slide-4",
    "slide-5",
    "slide-6",
    "slide-7",
    "slide-8",
  ];
  const {reference: carouselReference} = await createSocialProject(
    db,
    "social-carousel",
    carouselPayload,
  );
  const addCarouselSlides = db.batch();
  addCarouselSlides.update(carouselReference, {
    revision: 2,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
  for (let index = 2; index <= 8; index += 1) {
    const templateId = [
      "social-bold-opener", "social-split-editorial", "social-cloud-statement",
      "social-scripture", "social-quote", "social-pointe-glass", "social-statement",
    ][index - 2];
    addCarouselSlides.set(
      carouselReference.collection("slides").doc(`slide-${index}`),
      {
        ...socialSlidePayload(socialProjectPayload(templateId).content),
        templateId,
      },
    );
  }
  await assertSucceeds(addCarouselSlides.commit());
  const changeSlideTheme = (templateId, content) => {
    const batch = db.batch();
    batch.update(carouselReference, {
      revision: 3,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    });
    batch.update(carouselReference.collection("slides").doc("primary"), {
      templateId, content, updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    });
    return batch.commit();
  };
  await assertFails(changeSlideTheme("event-rally-poster", carouselPayload.content));
  await assertFails(changeSlideTheme("social-bold-opener", socialProjectPayload("social-pointe-glass").content));
  await assertFails(changeSlideTheme("social-split-editorial", {
    ...carouselPayload.content, swipeCue: "unknown",
  }));
  await assertFails(changeSlideTheme("social-split-editorial", {
    ...carouselPayload.content, accentTextColor: "red",
  }));
  await assertSucceeds(changeSlideTheme("social-split-editorial", {
    ...carouselPayload.content, subtitle: "A longer reflection. ".repeat(15),
    swipeCue: "swipe-arrow", accentTextColor: "#ffa823",
  }));
  await assertFails(
    carouselReference.collection("slides").doc("not-listed").set(
      socialSlidePayload({...carouselPayload.content, title: "Not listed"}),
    ),
  );
  await assertFails(
    carouselReference.collection("slides").doc("slide-2").update({
      "content.backgroundImageSource": "upload",
      "content.backgroundImageStoragePath":
        "studio-projects/another-project/background.png",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    carouselReference.collection("slides").doc("slide-2").update({
      unexpected: "schema pollution",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    carouselReference.collection("slides").doc("slide-2").update({
      "content.format": "portrait",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  const duplicateSeventhSlide = {
    ...carouselPayload,
    slideOrder: [...carouselPayload.slideOrder.slice(0, 6), "slide-6"],
  };
  delete duplicateSeventhSlide.content;
  await assertFails(
    db.doc("centralStudioProjects/social-carousel-duplicate").set(
      duplicateSeventhSlide,
    ),
  );
  const malformedSeventhSlide = {
    ...carouselPayload,
    slideOrder: [...carouselPayload.slideOrder.slice(0, 6), "slide/7"],
  };
  delete malformedSeventhSlide.content;
  await assertFails(
    db.doc("centralStudioProjects/social-carousel-malformed").set(
      malformedSeventhSlide,
    ),
  );
  const oversizedCarousel = {
    ...carouselPayload,
    slideOrder: [...carouselPayload.slideOrder, "slide-9"],
  };
  delete oversizedCarousel.content;
  await assertFails(
    db.doc("centralStudioProjects/social-carousel-too-large").set(
      oversizedCarousel,
    ),
  );
  const scriptureUpdate = db.batch();
  scriptureUpdate.update(db.doc("centralStudioProjects/social-scripture"), {
    revision: 2,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
  scriptureUpdate.update(scriptureReference, {
      "content.title": "A".repeat(220),
      "content.format": "portrait",
      "content.optionalTextVisibility": "none",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    });
  await assertSucceeds(scriptureUpdate.commit());
  await assertFails(
    scriptureReference.update({
      "content.optionalTextVisibility": {hidden: true},
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    scriptureReference.update({
      "content.title": "A".repeat(221),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    scriptureReference.update({
      "content.format": "screen",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    scriptureReference.update({
      "content.date": "SEPTEMBER 18",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    scriptureReference.update({
      "content.heroMode": "logo",
      "content.heroLogoSource": "upload",
      "content.heroLogoStoragePath":
        "studio-projects/social-scripture/logo.png",
      "content.heroLogoName": "Event logo",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );

  const mismatchedComposition = socialProjectPayload("social-quote");
  const {reference: mismatchedReference, primaryReference: mismatchedSlide} = await createSocialProject(
    db, "social-mismatched", mismatchedComposition,
  );
  const mismatchedUpdate = db.batch();
  mismatchedUpdate.update(mismatchedReference, {
    revision: 2,
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
  mismatchedUpdate.update(mismatchedSlide, {
    "content.composition": "center-frame",
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  });
  await assertFails(mismatchedUpdate.commit());

  const planningCenterSource = socialProjectPayload("social-statement");
  planningCenterSource.sourceType = "planning-center";
  planningCenterSource.sourceId = "100";
  planningCenterSource.sourceEventId = "10";
  planningCenterSource.sourceUrl = "https://example.com/event/100";
  planningCenterSource.sourceUpdatedAt =
    firebase.firestore.FieldValue.serverTimestamp();
  delete planningCenterSource.content;
  await assertFails(
    db.doc("centralStudioProjects/social-planning-center").set(
      planningCenterSource,
    ),
  );
});

test("carousel rules use the current first slide for format and require that slide to exist", async () => {
  const db = environment.authenticatedContext("owner").firestore();
  const timestamp = () => firebase.firestore.FieldValue.serverTimestamp();
  const payload = socialProjectPayload();
  payload.postMode = "carousel";
  payload.slideOrder = ["primary", "second"];
  const {content: _content, ...rootWithoutSlides} = payload;
  await assertFails(db.doc("centralStudioProjects/carousel-without-first-slide").set(rootWithoutSlides));
  const {reference, primaryReference} = await createSocialProject(db, "carousel-first-slide", payload);
  const secondReference = reference.collection("slides").doc("second");
  const installSecond = db.batch();
  installSecond.update(reference, {revision: 2, updatedAt: timestamp()});
  installSecond.set(secondReference, socialSlidePayload(payload.content));
  await assertSucceeds(installSecond.commit());

  const reorder = (slideOrder) => reference.update({slideOrder, revision: 3, updatedAt: timestamp()});
  await assertFails(reorder(["absent", "primary", "second"]));
  await assertFails(reorder(["nested/slide", "primary", "second"]));
  await assertFails(reorder(["second", "primary", "second"]));
  await assertSucceeds(reorder(["second", "primary"]));

  const editFormats = (changeFirst) => {
    const batch = db.batch();
    batch.update(reference, {revision: 4, updatedAt: timestamp()});
    batch.update(primaryReference, {"content.format": "portrait", updatedAt: timestamp()});
    if (changeFirst) {
      batch.update(secondReference, {"content.format": "portrait", updatedAt: timestamp()});
    }
    return batch.commit();
  };
  await assertFails(editFormats(false));
  await assertSucceeds(editFormats(true));

  const removeOriginal = db.batch();
  removeOriginal.update(reference, {slideOrder: ["second"], revision: 5, updatedAt: timestamp()});
  removeOriginal.delete(primaryReference);
  await assertSucceeds(removeOriginal.commit());
  assert.equal((await assertSucceeds(secondReference.get())).data().content.format, "portrait");
});

test("event projects accept light palettes and validated Planning Center sources", async () => {
  const db = environment.authenticatedContext("owner").firestore();
  const payload = eventProjectPayload();
  payload.templateId = "event-center-stage";
  payload.content.fontKey = "league-spartan";
  payload.content.composition = "center-burst";
  payload.content.palette = "paper-red";
  payload.sourceType = "planning-center";
  payload.sourceId = "228960560";
  payload.sourceEventId = "21812604";
  payload.sourceUrl =
    "https://crosspointetv.churchcenter.com/calendar/event/228960560";
  payload.sourceUpdatedAt =
    firebase.firestore.FieldValue.serverTimestamp();

  const reference = db.doc("centralStudioProjects/planning-center-event");
  await assertSucceeds(reference.set(payload));
  await assertSucceeds(
    reference.update({
      sourceType: "manual",
      sourceId: "",
      sourceEventId: "",
      sourceUrl: "",
      sourceUpdatedAt: null,
      revision: 2,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
});

test("event projects reject malformed Planning Center source identity", async () => {
  const db = environment.authenticatedContext("owner").firestore();
  const payload = eventProjectPayload();
  payload.sourceType = "planning-center";
  payload.sourceId = "instance-100";
  payload.sourceEventId = "10";
  payload.sourceUrl = "https://example.com/event/100";
  payload.sourceUpdatedAt =
    firebase.firestore.FieldValue.serverTimestamp();

  await assertFails(
    db.doc("centralStudioProjects/malformed-planning-center-event").set(payload),
  );
});

test("Logo Library is readable by Studio users and writable only by explicit Studio admins", async () => {
  const adminDb = environment
    .authenticatedContext("studio-admin")
    .firestore();
  const editorDb = environment.authenticatedContext("owner").firestore();
  const approverDb = environment.authenticatedContext("approver").firestore();
  const reference = adminDb.doc("centralStudioLogoLibrary/logo-a");

  await assertSucceeds(reference.set(logoLibraryPayload()));
  await assertSucceeds(editorDb.doc("centralStudioLogoLibrary/logo-a").get());
  await assertSucceeds(
    editorDb.collection("centralStudioLogoLibrary").get(),
  );
  await assertFails(
    editorDb
      .doc("centralStudioLogoLibrary/editor-logo")
      .set(logoLibraryPayload("editor-logo", "owner")),
  );
  await assertFails(
    approverDb
      .doc("centralStudioLogoLibrary/approver-logo")
      .set(logoLibraryPayload("approver-logo", "approver")),
  );
  await assertFails(
    adminDb
      .doc("centralStudioLogoLibrary/spoofed-logo")
      .set(logoLibraryPayload("spoofed-logo", "owner")),
  );
  await assertFails(
    adminDb.doc("centralStudioLogoLibrary/wrong-path").set({
      ...logoLibraryPayload("wrong-path"),
      storagePath: "studio-library/logos/another-logo/source.png",
    }),
  );
  await assertFails(
    adminDb.doc("centralStudioLogoLibrary/extra-field").set({
      ...logoLibraryPayload("extra-field"),
      public: true,
    }),
  );
  await assertSucceeds(
    reference.update({
      name: "Bids for Kids Updated",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      storagePath: "studio-library/logos/logo-a/source.webp",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(reference.delete());
  await assertFails(
    environment
      .unauthenticatedContext()
      .firestore()
      .doc("centralStudioLogoLibrary/logo-a")
      .get(),
  );
});

test("project creation rejects impersonation, unknown fields, and view-only users", async () => {
  const ownerDb = environment.authenticatedContext("owner").firestore();
  const viewerDb = environment.authenticatedContext("viewer").firestore();
  await assertFails(
    ownerDb.doc("centralStudioProjects/wrong-owner").set(
      projectPayload("other"),
    ),
  );
  await assertFails(
    ownerDb.doc("centralStudioProjects/extra-field").set({
      ...projectPayload(),
      collaboratorUids: ["other"],
    }),
  );
  await assertFails(
    viewerDb.doc("centralStudioProjects/viewer-project").set(
      projectPayload("viewer"),
    ),
  );
});

test("updates cannot hijack ownership or bypass field limits", async () => {
  const ownerDb = environment.authenticatedContext("owner").firestore();
  const reference = ownerDb.doc("centralStudioProjects/project-a");
  await assertSucceeds(reference.set(projectPayload()));
  await assertFails(
    reference.update({
      ownerUid: "other",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.operatingRule": "x".repeat(321),
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(
    reference.update({
      "content.unexpected": "not allowed",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
});

test("a server-issued member can read and edit but cannot delete", async () => {
  const ownerDb = environment.authenticatedContext("owner").firestore();
  await assertSucceeds(
    ownerDb.doc("centralStudioProjects/project-a").set(projectPayload()),
  );
  await environment.withSecurityRulesDisabled(async (context) => {
    await context
      .firestore()
      .doc("centralStudioMemberships/member_project-a")
      .set({
        projectId: "project-a",
        ownerUid: "owner",
        memberUid: "member",
        permission: "edit",
        createdAt: firebase.firestore.Timestamp.now(),
      });
  });
  const memberDb = environment.authenticatedContext("member").firestore();
  const reference = memberDb.doc("centralStudioProjects/project-a");
  await assertSucceeds(reference.get());
  await assertSucceeds(
    reference.update({
      name: "Collaborative Edit",
      revision: 2,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    }),
  );
  await assertFails(reference.delete());
  await assertFails(
    memberDb.doc("centralStudioMemberships/member_project-a").delete(),
  );
});

test("a server-issued member can read and edit document pages but cannot orphan them", async () => {
  const ownerDb = environment.authenticatedContext("owner").firestore();
  await assertSucceeds(createDocumentProject(ownerDb, "shared-document"));
  await environment.withSecurityRulesDisabled(async (context) => {
    await context
      .firestore()
      .doc("centralStudioMemberships/member_shared-document")
      .set({
        projectId: "shared-document",
        ownerUid: "owner",
        memberUid: "member",
        permission: "edit",
        createdAt: firebase.firestore.Timestamp.now(),
      });
  });

  const memberDb = environment.authenticatedContext("member").firestore();
  const page = memberDb.doc(
    "centralStudioProjects/shared-document/pages/page-one",
  );
  await assertSucceeds(page.get());
  const memberEdit = memberDb.batch();
  memberEdit.update(
    memberDb.doc("centralStudioProjects/shared-document"), {
      revision: 2,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    },
  );
  memberEdit.update(page, {
      "content.subtitle": "Edited by a shared Studio member.",
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    });
  await assertSucceeds(memberEdit.commit());
  await assertFails(page.delete());
});

test("unrelated and unauthenticated users cannot read projects", async () => {
  const ownerDb = environment.authenticatedContext("owner").firestore();
  await assertSucceeds(
    ownerDb.doc("centralStudioProjects/project-a").set(projectPayload()),
  );
  await assertFails(
    environment
      .authenticatedContext("other")
      .firestore()
      .doc("centralStudioProjects/project-a")
      .get(),
  );
  await assertFails(
    environment
      .unauthenticatedContext()
      .firestore()
      .doc("centralStudioProjects/project-a")
      .get(),
  );
});

test("owner project query is constrained to the signed-in UID", async () => {
  const ownerDb = environment.authenticatedContext("owner").firestore();
  await assertSucceeds(
    ownerDb.doc("centralStudioProjects/project-a").set(projectPayload()),
  );
  await assertSucceeds(
    ownerDb
      .collection("centralStudioProjects")
      .where("ownerUid", "==", "owner")
      .get(),
  );
  await assertFails(
    ownerDb
      .collection("centralStudioProjects")
      .where("ownerUid", "==", "other")
      .get(),
  );
});

test("membership queries return only the signed-in member's records", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await context
      .firestore()
      .doc("centralStudioMemberships/member_project-a")
      .set({
        projectId: "project-a",
        ownerUid: "owner",
        memberUid: "member",
        permission: "edit",
        createdAt: firebase.firestore.Timestamp.now(),
      });
  });
  const memberDb = environment.authenticatedContext("member").firestore();
  await assertSucceeds(
    memberDb
      .collection("centralStudioMemberships")
      .where("memberUid", "==", "member")
      .get(),
  );
  await assertFails(
    memberDb
      .collection("centralStudioMemberships")
      .where("memberUid", "==", "other")
      .get(),
  );
});

test("Studio owner image access follows current account and page permissions", async () => {
  const owner = environment.authenticatedContext("owner");
  await owner.firestore().doc("centralStudioProjects/owned").set(eventProjectPayload());
  const storage = owner.storage();
  const image = storage.ref("studio-projects/owned/image.png");
  const another = storage.ref("studio-projects/owned/another.png");
  const upload = (file) => file.put(new Uint8Array([137, 80, 78, 71]), {contentType: "image/png"});
  await assertSucceeds(upload(image));
  for (const [active, permission, canRead] of [
    [true, "view", true],
    [true, "none", false],
    [false, "admin", false],
  ]) {
    await environment.withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc("centralAdmin/root/users/owner").set({
        active, pageAccess: {studio: permission, settings: "admin"},
      });
    });
    await (canRead ? assertSucceeds : assertFails)(image.getMetadata());
    await assertFails(upload(another));
    await assertFails(upload(image));
    await assertFails(image.delete());
  }
  await seedUser("owner");
  await assertSucceeds(image.delete());
});

test("Storage enforces project image access and tighter logo limits", async () => {
  await environment.withSecurityRulesDisabled(async (context) => {
    await context
      .firestore()
      .doc("centralStudioProjects/project-a")
      .set({
        ...projectPayload(),
        createdAt: firebase.firestore.Timestamp.now(),
        updatedAt: firebase.firestore.Timestamp.now(),
      });
  });
  const ownerStorage = environment.authenticatedContext("owner").storage();
  const otherStorage = environment.authenticatedContext("other").storage();
  await assertSucceeds(
    ownerStorage
      .ref("studio-projects/project-a/background.png")
      .put(new Uint8Array([137, 80, 78, 71]), {
        contentType: "image/png",
      }),
  );
  await assertFails(
    ownerStorage
      .ref("studio-projects/project-a/not-image.txt")
      .putString("not an image", "raw", {contentType: "text/plain"}),
  );
  await assertFails(
    otherStorage
      .ref("studio-projects/project-a/background.png")
      .put(new Uint8Array([137, 80, 78, 71]), {
        contentType: "image/png",
      }),
  );
  const fiveMiB = new Uint8Array(5 * 1024 * 1024);
  await assertSucceeds(
    ownerStorage
      .ref("studio-projects/project-a/background-large.png")
      .put(fiveMiB, {contentType: "image/png"}),
  );
  await assertFails(
    ownerStorage
      .ref("studio-projects/project-a/logo-too-large.png")
      .put(fiveMiB, {contentType: "image/png"}),
  );
});

test("Logo Library Storage is readable by Studio users and immutable after metadata exists", async () => {
  const adminContext = environment.authenticatedContext("studio-admin");
  const editorContext = environment.authenticatedContext("owner");
  const adminStorage = adminContext.storage();
  const editorStorage = editorContext.storage();
  const logoReference = adminStorage.ref(
    "studio-library/logos/logo-a/source.png",
  );

  await assertSucceeds(
    logoReference.put(new Uint8Array([137, 80, 78, 71]), {
      contentType: "image/png",
    }),
  );
  await assertSucceeds(
    editorStorage.ref("studio-library/logos/logo-a/source.png").getDownloadURL(),
  );
  await assertFails(
    editorStorage
      .ref("studio-library/logos/editor-logo/source.png")
      .put(new Uint8Array([137, 80, 78, 71]), {
        contentType: "image/png",
      }),
  );
  await assertFails(
    adminStorage
      .ref("studio-library/logos/bad-file/source.svg")
      .putString("<svg></svg>", "raw", {contentType: "image/svg+xml"}),
  );

  await assertSucceeds(
    adminContext
      .firestore()
      .doc("centralStudioLogoLibrary/logo-a")
      .set(logoLibraryPayload()),
  );
  await assertFails(
    logoReference.put(new Uint8Array([137, 80, 78, 71]), {
      contentType: "image/png",
    }),
  );
  await assertFails(logoReference.delete());

  const orphanReference = adminStorage.ref(
    "studio-library/logos/orphan-logo/source.webp",
  );
  await assertSucceeds(
    orphanReference.put(new Uint8Array([82, 73, 70, 70]), {
      contentType: "image/webp",
    }),
  );
  await assertSucceeds(orphanReference.delete());
});

test("duplicated uploads survive removing the original image and reopening the copy", async () => {
  const context = environment.authenticatedContext("owner");
  const user = {uid: "owner"};
  const storage = context.storage();
  const cloud = createStudioCloud({auth: {}, user, firestore: context.firestore(), storage});
  const previousWindow = globalThis.window;
  globalThis.window = {firebase};
  try {
    for (const template of ["social-simple-statement", "document-directory"]) {
      const source = await cloud.saveProject(createStudioProject(template));
      const image = storage.ref(`studio-projects/${source.id}/original.png`);
      const bytes = new Uint8Array([137, 80, 78, 71]);
      await image.put(bytes, {contentType: "image/png"});
      const url = await image.getDownloadURL();
      if (source.pages) {
        Object.assign(source.pages[0].content.cards[0], {imageStoragePath: image.fullPath, imageUrl: url});
      } else {
        Object.assign(source.content, {backgroundImageStoragePath: image.fullPath, backgroundImageSource: "upload", backgroundImage: url});
      }
      const original = await cloud.saveProject(source);
      const copy = await duplicateStudioProject(original, {user, cloud, storage});
      assert.notEqual(copy.id, original.id);
      await image.delete();
      const reopened = await cloud.loadProject(copy.id);
      const card = reopened.pages?.[0].content.cards[0];
      const imagePath = card ? card.imageStoragePath : reopened.content.backgroundImageStoragePath;
      assert.ok(imagePath.startsWith(`studio-projects/${copy.id}/`));
      const response = await fetch(card ? card.imageUrl : reopened.content.backgroundImage);
      assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
      await assertFails(environment.authenticatedContext("other").storage().ref(imagePath).getDownloadURL());
    }
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test("private folders persist transactionally without changing projects or sharing", async () => {
  const db = environment.authenticatedContext("owner").firestore();
  const store = createStudioFolderStore({firestore: db, user: {uid: "owner"}});
  await db.doc("centralStudioProjects/project-a").set(projectPayload());
  const before = (await db.doc("centralStudioProjects/project-a").get()).data();
  const created = await store.create({name: "Christmas", slug: "catm"}, "project-a");
  const id = created.createdFolderId;
  assert.equal(created.assignments["project-a"], id);
  await Promise.all([store.create({name: "One"}), store.create({name: "Two"})]);
  assert.equal((await store.load()).folders.length, 3);
  await Promise.all([store.move("project-b", id), store.move("project-c", id)]);
  assert.equal(Object.keys((await store.load()).assignments).length, 3);
  await store.update(id, {name: "Christmas at the Movies", slug: "CATM"});
  await store.remove(id);
  assert.deepEqual((await store.load()).assignments, {});
  assert.deepEqual((await db.doc("centralStudioProjects/project-a").get()).data(), before);
  for (const uid of ["other", "studio-admin", "member"]) {
    const outsider = environment.authenticatedContext(uid).firestore();
    await assertFails(outsider.doc("centralStudioOrganization/owner").get());
    await assertFails(outsider.doc("centralStudioOrganization/owner").set({}));
  }
  await assertFails(environment.unauthenticatedContext().firestore().doc("centralStudioOrganization/owner").get());
  await assertFails(db.collection("centralStudioOrganization").get());
  const viewer = createStudioFolderStore({firestore: environment.authenticatedContext("viewer").firestore(), user: {uid: "viewer"}});
  assert.equal((await viewer.create({name: "Personal"})).folders.length, 1);
});

test("private folder rules enforce schema, bounds and valid destinations", async () => {
  const db = environment.authenticatedContext("owner").firestore();
  const ref = db.doc("centralStudioOrganization/owner");
  const good = {schemaVersion: 1, folders: {catm: {name: "Christmas", slug: "CATM"}}, assignments: {}, change: {kind: "folder", id: "catm"}};
  for (const folder of [{name: "", slug: "CATM"}, {name: "x".repeat(81), slug: ""}, {name: "X", slug: "x"}, {name: "X", slug: "X".repeat(49)}, {name: "X", slug: "", public: true}]) {
    await assertFails(ref.set({...good, folders: {catm: folder}}));
  }
  await assertFails(ref.set({...good, ownerUid: "owner"}));
  await assertFails(ref.set({...good, folders: {...good.folders, hidden: {name: "Extra", slug: ""}}}));
  await assertSucceeds(ref.set(good));
  await assertFails(ref.set({...good, assignments: {p: "missing"}, change: {kind: "assignment", id: "p"}}));
  await assertFails(ref.set({...good, assignments: {p: "catm", q: "catm"}, change: {kind: "assignment", id: "p"}}));
  await assertSucceeds(ref.set({...good, assignments: {p: "catm"}, change: {kind: "assignment", id: "p"}}));
  await assertFails(ref.set({...good, folders: {}, assignments: {p: "catm"}}));
  await assertSucceeds(ref.set({...good, folders: {}, assignments: {}}));
  await assertFails(ref.delete());
  await environment.withSecurityRulesDisabled(async (context) => {
    const folders = Object.fromEntries(Array.from({length: 100}, (_, i) => [`f${i}`, {name: `Folder ${i}`, slug: ""}]));
    await context.firestore().doc("centralStudioOrganization/owner").set({...good, folders});
  });
  const snapshot = (await ref.get()).data();
  await assertFails(ref.set({...snapshot, folders: {...snapshot.folders, extra: {name: "Extra", slug: ""}}, change: {kind: "folder", id: "extra"}}));
});

test("direct Studio image access follows the current account and ends on leave", async () => {
  const owner = environment.authenticatedContext("owner");
  const member = environment.authenticatedContext("member");
  const project = "centralStudioProjects/direct";
  const account = server.doc("centralAdmin/root/users/member");
  await owner.firestore().doc(project).set(eventProjectPayload());
  const before = (await server.doc(project).get()).data();
  const token = await issueShare("direct");
  const membership = server.doc("centralStudioMemberships/member_direct");
  assert.deepEqual(await acceptStudioShare(server, "member", token), {projectId: "direct"});
  const accepted = (await membership.get()).data();
  await acceptStudioShare(server, "member", token);
  assert.deepEqual((await membership.get()).data(), accepted);
  assert.deepEqual((await server.doc(project).get()).data(), {...before, directMemberUids: ["member"]});
  const image = member.storage().ref("studio-projects/direct/photo.png");
  const next = member.storage().ref("studio-projects/direct/new.png");
  const upload = (ref) => ref.put(new Uint8Array([137, 80, 78, 71]), {contentType: "image/png"});
  await assertSucceeds(upload(image));
  await assertSucceeds(upload(image));
  await assertSucceeds(image.getDownloadURL());
  await assertFails(environment.unauthenticatedContext().storage().ref(image.fullPath).getMetadata());
  await assertFails(environment.authenticatedContext("other").storage().ref(image.fullPath).getMetadata());

  for (const [user, canRead] of [
    [{active: true, pageAccess: {studio: "view", settings: "admin"}}, true],
    [{active: true, pageAccess: {studio: "none", settings: "admin"}}, false],
    [{active: false, pageAccess: {studio: "edit"}}, false],
    [null, false],
  ]) {
    if (user) await account.set(user);
    else await account.delete();
    const read = canRead ? assertSucceeds : assertFails;
    await read(member.firestore().doc(project).get({source: "server"}));
    await read(image.getMetadata());
    await read(image.getDownloadURL());
    await assertFails(upload(next));
    await assertFails(upload(image));
    await assertFails(image.delete());
    await assert.rejects(acceptStudioShare(server, "member", token), {status: 403});
  }
  await account.set({active: true, pageAccess: {settings: "edit"}});
  await assertSucceeds(upload(next));
  await assertSucceeds(next.delete());
  await leaveStudioProject(server, "member", "direct");
  await leaveStudioProject(server, "member", "direct");
  assert.equal((await membership.get()).exists, false);
  assert.deepEqual((await server.doc(project).get()).data(), before);
  await assertFails(member.firestore().doc(project).get({source: "server"}));
  await assertFails(image.getMetadata());
  await assertFails(upload(image));
  await assertFails(image.delete());
  await acceptStudioShare(server, "member", token);
  await assertSucceeds(image.delete());
});

test("only the server can add, replace or remove direct grants", async () => {
  const owner = environment.authenticatedContext("owner").firestore();
  const member = environment.authenticatedContext("member").firestore();
  const path = "centralStudioProjects/protected";
  const root = owner.doc(path);
  await assertFails(root.set({...projectPayload(), directMemberUids: []}));
  await assertFails(root.set({...projectPayload(), directMemberUids: ["other"]}));
  await root.set(projectPayload());
  const update = {revision: 2, updatedAt: firebase.firestore.FieldValue.serverTimestamp()};
  await assertFails(root.update({...update, directMemberUids: ["other"]}));
  await acceptStudioShare(server, "member", await issueShare("protected"));
  for (const db of [owner, member]) {
    const reference = db.doc(path);
    const {directMemberUids, ...rest} = (await reference.get()).data();
    assert.deepEqual(directMemberUids, ["member"]);
    await assertFails(reference.set({...rest, ...update}));
    for (const value of [["other"], {other: true}, firebase.firestore.FieldValue.arrayUnion("other"),
      firebase.firestore.FieldValue.delete()]) {
      await assertFails(reference.update({...update, directMemberUids: value}));
    }
    await assertFails(reference.delete());
  }
  await assertSucceeds(member.doc(path).update({...update, name: "Shared edits"}));
  assert.deepEqual((await root.get()).data().directMemberUids, ["member"]);
});

test("link acceptance and concurrent membership changes preserve independent editors", async () => {
  const root = server.doc("centralStudioProjects/shared");
  await environment.authenticatedContext("owner").firestore().doc(root.path).set(projectPayload());
  await assert.rejects(acceptStudioShare(server, "other", "missing"), {status: 404});
  for (const [changes, status] of [
    [{ownerUid: "other"}, 404],
    [{expiresAt: Timestamp.fromMillis(1)}, 410],
    [{revoked: true}, 410],
    [{permission: "view"}, 410],
  ]) {
    const invalid = await issueShare("shared", changes);
    await assert.rejects(acceptStudioShare(server, "member", invalid), {status});
  }
  const token = await issueShare("shared");
  await acceptStudioShare(server, "owner", token);
  assert.equal((await root.get()).get("directMemberUids"), undefined);
  assert.equal((await server.collection("centralStudioMemberships").get()).size, 0);
  await Promise.all(["member", "other"].map((uid) => acceptStudioShare(server, uid, token)));
  assert.deepEqual((await root.get()).get("directMemberUids").sort(), ["member", "other"]);
  await leaveStudioProject(server, "member", "shared");
  assert.deepEqual((await root.get()).get("directMemberUids"), ["other"]);
  await assertSucceeds(environment.authenticatedContext("other").firestore().doc(root.path).get());
  await assertFails(environment.authenticatedContext("member").firestore().doc(root.path).get());
  await root.delete();
  await leaveStudioProject(server, "other", "shared");
  assert.equal((await root.get()).exists, false);
  assert.equal((await server.collection("centralStudioMemberships").get()).size, 0);
});

test("a sharing check finds legacy members and the optional repair preserves creative data", async () => {
  const root = server.doc("centralStudioProjects/older");
  const owner = environment.authenticatedContext("owner");
  const editor = environment.authenticatedContext("member");
  await owner.firestore().doc(root.path).set(eventProjectPayload());
  await root.update({folderMemberUids: ["other"]});
  const before = (await root.get()).data();
  const image = owner.storage().ref("studio-projects/older/file.png");
  await image.put(new Uint8Array([137, 80, 78, 71]), {contentType: "image/png"});
  const membership = server.doc("centralStudioMemberships/member_older");
  const grant = {memberUid: "member", ownerUid: "owner", projectId: "older", permission: "edit"};
  await membership.set(grant);
  const editorImage = editor.storage().ref(image.fullPath);
  await assertSucceeds(editor.firestore().doc(root.path).get());
  await assertFails(editorImage.getMetadata());
  const expected = {
    projects: 1, memberships: 1, missing: 1, conflicts: 0, updatedProjects: 0, ready: false,
  };
  assert.deepEqual(await checkStudioSharing(server), expected);
  assert.deepEqual((await root.get()).data(), before);
  const invalid = server.doc("centralStudioMemberships/approver_older");
  await invalid.set({...grant, memberUid: "approver", ownerUid: "wrong-owner"});
  const outsider = environment.authenticatedContext("approver").firestore().doc(root.path);
  await assertFails(outsider.get());
  await assertFails(outsider.update({revision: 2, updatedAt: firebase.firestore.FieldValue.serverTimestamp()}));
  assert.deepEqual(await checkStudioSharing(server, {apply: true}), {
    ...expected, memberships: 2, conflicts: 1,
  });
  assert.deepEqual((await root.get()).data(), before);
  await invalid.delete();
  assert.equal((await checkStudioSharing(server, {apply: true})).updatedProjects, 1);
  assert.deepEqual((await root.get()).data(), {...before, directMemberUids: ["member"]});
  assert.deepEqual((await membership.get()).data(), grant);
  await assertSucceeds(editorImage.getMetadata());
  const retry = await checkStudioSharing(server, {apply: true});
  assert.deepEqual(retry, {...expected, missing: 0, ready: true});
  await leaveStudioProject(server, "member", "older");
  await assertFails(editorImage.getMetadata());
  assert.deepEqual((await root.get()).data(), before);
});

test("ambiguous record keys and invalid direct grant lists never overwrite another grant", async () => {
  const root = server.doc("centralStudioProjects/a_b");
  const grantRef = server.doc("centralStudioMemberships/member_a_b");
  const grant = {memberUid: "member_a", projectId: "b", ownerUid: "other", permission: "edit"};
  await grantRef.set(grant);
  await environment.authenticatedContext("owner").firestore().doc(root.path).set(projectPayload());
  const token = await issueShare("a_b");
  for (const action of [
    () => acceptStudioShare(server, "member", token),
    () => leaveStudioProject(server, "member", "a_b"),
  ]) {
    await assert.rejects(action(), {status: 409});
    assert.deepEqual((await grantRef.get()).data(), grant);
    assert.equal((await root.get()).get("directMemberUids"), undefined);
  }
  await grantRef.delete();
  await root.update({directMemberUids: {member: true}});
  await assert.rejects(acceptStudioShare(server, "member", token), {status: 409});
  assert.equal((await grantRef.get()).exists, false);
  const result = await checkStudioSharing(server, {apply: true});
  assert.equal(result.ready, false);
  assert.equal(result.conflicts, 1);
  assert.equal(result.updatedProjects, 0);
  assert.deepEqual((await root.get()).get("directMemberUids"), {member: true});
});
