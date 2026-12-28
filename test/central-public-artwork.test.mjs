import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import vm from "node:vm";
import * as helpers from "../functions/helpers/helpers.js";
import {mergePreviewSingletonPayload} from "../functions/preview-publish.js";
import {mediaFields} from "../functions/central-media-settings.js";
import {buildThisSundayDateStorageFields, resolveThisSundayDate} from "../functions/this-sunday.js";
import {artworkSource, validButtonUrl, destinations} from "../public/central-public-artwork.js";
import {defaultWelcomeSlides} from "../public/central-public-2027.js";

const source = readFileSync(new URL("../functions/index.js", import.meta.url), "utf8");
const bucket = "demo.test";
const uuid = "12345678-1234-4234-8234-123456789abc";
const url = section => "https://firebasestorage.googleapis.com/v0/b/" + bucket +
  "/o/central-artwork%2F" + section + "%2F" + uuid + ".webp?alt=media&token=" + uuid;

// Run the actual API paths against in-memory identity, Storage and Firestore doubles.
function server(pageAccess = {}, active = true) {
  const uploads = [];
  const context = {
    ...helpers, mediaFields, mergePreviewSingletonPayload, CENTRAL_PUBLIC_SETTINGS_DOC_PATH: "settings", buildThisSundayDateStorageFields, resolveThisSundayDate,
    PCO_TIMEZONE: "America/Chicago", CENTRAL_PUBLIC_THIS_SUNDAY_DOC_PATH: "thisSunday",
    trimFirestoreStringValue_: value => String(value || "").trim(),
    CENTRAL_ALLOWED_ADMIN_EMAIL_DOMAINS: ["example.test"], CENTRAL_ALLOWED_ADMIN_EMAILS: [],
    CENTRAL_ADMIN_USERS_COLLECTION_PATH: "users",
    admin: {
      app: () => ({options: {storageBucket: bucket}}),
      auth: () => ({verifyIdToken: async token => {
        assert.equal(token, "valid");
        return {uid: "user", email: "user@example.test"};
      }}),
    },
    firestore: {doc: path => {
      if (path === "users/user") return {get: async () => ({
        exists: true, get: key => ({active, pageAccess})[key],
      })};
      assert.ok(["thisSunday", "settings"].includes(path));
      return {
        get: async () => ({exists: true, data: () => context.record}),
        set: async next => { context.record = next; },
      };
    }, runTransaction: async callback => callback({
      get: ref => ref.get(), set: (ref, value) => ref.set(value),
    })},
    withPreviewPublishMetadata_: value => value,
    onRequest: (_, handler) => handler,
    uploadCentralArtwork: async ({section, actor}) => {
      uploads.push([section, actor.uid]);
      return {imageUrl: url(section)};
    },
  };
  for (const name of ["getPreviewPublishPermission_", "getManagedAdminSectionPermission_",
    "getCentralAdminUserDocPath_", "isAllowedCentralAdminEmail_", "verifyPreviewPublisherAccess_",
    "buildPublishedThisSundayPayload_", "toCentralThisSundayFromFirestoreDoc_",
    "publishPreviewSectionPayload_", "publishPreviewSingletonPayload_", "publishPreviewMergedSingletonPayload_"]) {
    const start = source.indexOf("function " + name + "(");
    assert.ok(start !== -1, name);
    vm.runInNewContext(source.slice(source.lastIndexOf("\n", start), source.indexOf("\n}", start) + 2), context);
  }
  const start = source.indexOf("export const publishPreviewContent = onRequest(");
  const handler = vm.runInNewContext(source.slice(start + "export const publishPreviewContent = ".length,
    source.indexOf("\n);", start) + 3), context);
  return {
    context, uploads,
    async send(body, authorization = "Bearer valid") {
      const response = {
        status(code) { this.code = code; return this; }, set() {}, json(result) { this.result = result; },
      };
      await handler({method: "POST", headers: {authorization}, body}, response);
      return response;
    },
  };
}

test("artwork uses the target section's access and proposal permission cannot publish", async () => {
  const home = {section: "centralArtwork", targetSection: "hubSettings"};
  const sunday = {...home, targetSection: "thisSunday"};
  const api = server({hub: "propose", thisSunday: "view", settings: "admin"});
  assert.equal((await api.send(home, "")).code, 401);
  assert.equal((await api.send({...home, targetSection: "settingsSunday"})).code, 400);
  assert.equal((await api.send(sunday)).code, 403);
  assert.equal((await api.send({section: "hubSettings", uploadOnly: true})).code, 403);
  assert.deepEqual(api.uploads, []);
  const ok = await api.send(home);
  assert.equal(ok.code, 200);
  assert.equal(ok.result.imageUrl, url("hubSettings"));
  assert.deepEqual(api.uploads, [["hubSettings", "user"]]);
  assert.equal(api.context.record, undefined);
  assert.equal((await server({thisSunday: "edit"}, false).send(sunday)).code, 403);
  assert.equal((await server({thisSunday: "edit"}).send(sunday)).code, 200);
});

test("Sunday title-only publishes preserve artwork without reviving cleared legacy notes", async () => {
  const {context} = server();
  const publish = async values => {
    const payload = context.buildPublishedThisSundayPayload_(values);
    await context.publishPreviewSectionPayload_("thisSunday", "publish", payload, {});
    return context.toCentralThisSundayFromFirestoreDoc_({data: () => context.record});
  };
  const graphic = url("thisSunday");
  const first = await publish({series: "New series", series_image_url: graphic});
  assert.equal(first.series_image_url, graphic);
  context.record.notes = "Old announcement";
  const next = await publish({sermon_title: "Next week", note: ""});
  assert.equal(next.sermon_title, "Next week");
  assert.equal(next.note, "");
  assert.equal(next.series_image_url, graphic);
  assert.equal((await publish({series_image_url: ""})).series_image_url, "");
});

test("the slide editor and publisher accept the same supported destinations", () => {
  const slide = defaultWelcomeSlides()[0];
  const payload = value => mediaFields("hubSettings", {hero_slides: [
    {...slide, buttons: [{label: "Go", url: value}]},
  ]}, bucket);
  for (const value of [...Object.keys(destinations), "https://example.test/a?b=c"]) {
    assert.equal(validButtonUrl(value), true);
    assert.equal(payload(value).hero_slides[0].buttons[0].url, value);
  }
  for (const value of ["#bogus", "javascript:alert()", "https://example.test/a b",
    "https://example.test/a\\b", "https://user@example.test/"]) {
    assert.equal(validButtonUrl(value), false);
    assert.throws(() => payload(value), {code: "invalid-payload"});
  }
  const preview = "data:image/png;base64,AAAA";
  assert.equal(artworkSource(preview, "thisSunday", {hostname: "central.crosspointe.tv"}), "");
  assert.equal(artworkSource(url("hubSettings"), "thisSunday"), "");
  assert.equal(artworkSource(url("thisSunday"), "thisSunday"), url("thisSunday"));
});

// Capture the real request after normalization and before transport.
function editor() {
  const window = {location: new URL("https://central.crosspointe.tv/admin"), innerWidth: 1280};
  const admin = readFileSync(new URL("../public/admin.js", import.meta.url), "utf8");
  vm.runInNewContext(admin.replace("if (!isAdminRoute_()) {", `
    callPreviewPublishEndpoint_ = async request => request;
    callSubmitChangeRequestEndpoint_ = async request => request;
    loadChangeRequestsSummaryIfNeeded_ = function() {};
    window.submit = (section, permission, current, changes) => {
      const home = section === "hubSettings";
      const normalize = home ? normalizeHubSettingsData_ : normalizeSundayComparableData_;
      adminState[home ? "hubSettingsCurrent" : "sundayCurrent"] = normalize(current);
      return runSectionPrimaryAction_({
        section, permission, payload: normalize({...current, ...changes}),
      });
    };
    return;
    if (!isAdminRoute_()) {`), {window, URLSearchParams});
  return window.submit;
}

for (const permission of ["edit", "propose"]) {
  test(permission + " preserves newer artwork and timing while allowing explicit clears", async () => {
    const submit = editor();
    const {context} = server();
    const publish = ({section, operation, payload}) =>
      context.publishPreviewSectionPayload_(section, operation, payload, {});
    const art = url("thisSunday");
    const title = await submit("thisSunday", permission, {}, {sermon_title: "This week"});
    assert.ok(!Object.hasOwn(title.payload, "series_image_url"));
    context.record = {series_image_url: art};
    await publish(title);
    assert.equal(context.record.series_image_url, art);
    await publish(await submit("thisSunday", permission, context.record, {series_image_url: ""}));
    assert.equal(context.record.series_image_url, "");

    const homepage = {hero_slides: [], hero_rotation_seconds: 7};
    const timing = await submit("hubSettings", permission, homepage, {hero_rotation_seconds: 0});
    const newer = defaultWelcomeSlides();
    context.record = {...homepage, hero_slides: newer};
    await publish(timing);
    assert.equal(context.record.hero_rotation_seconds, 0);
    assert.deepEqual(context.record.hero_slides, newer);
    const clear = await submit("hubSettings", permission, context.record, {hero_slides: []});
    context.record.hero_rotation_seconds = 15;
    await publish(clear);
    assert.equal(context.record.hero_rotation_seconds, 15);
    assert.deepEqual([...context.record.hero_slides], []);
  });
}
