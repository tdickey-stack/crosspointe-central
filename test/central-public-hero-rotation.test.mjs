import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import vm from "node:vm";
import {mediaFields} from "../functions/central-media-settings.js";
import {heroRotationSeconds} from "../public/central-public-2027.js";

const adminSource = readFileSync(new URL("../public/admin.js", import.meta.url), "utf8");
const serverSource = readFileSync(new URL("../functions/index.js", import.meta.url), "utf8");
const production = new URL("https://central.crosspointe.tv/admin/hub");
const dev = new URL("https://crosspointe-central--dev-example.web.app/admin/hub");

// Use the real draft, editor and review code but stop before login or Firestore.
function editor(location) {
  const link = {};
  const context = {window: {location}, URLSearchParams, link};
  vm.runInNewContext(adminSource.replace("if (!isAdminRoute_()) {", `
    appEl = {querySelector: () => link};
    window.editor = {
      render: renderHeroRotation_, update: updateHubSettingsDraftField_,
      input: handleAdminInput_, payload: buildHubSettingsPayload_,
      review: (value, type = "hero-rotation") => formatChangeRequestFieldValue_(value, {type}).html,
    };
    return;
    if (!isAdminRoute_()) {`), context);
  return {...context.window.editor, link};
}

// Isolate the two settings allowlists without initializing production Functions.
function settingsPipeline() {
  const context = {
    HOMEPAGE_MODULE_DEFINITIONS: [],
    admin: {app: () => ({options: {storageBucket: "demo.test"}})},
    mediaFields,
    trimFirestoreStringValue_: value => String(value || "").trim(),
    normalizeOptionalBooleanConfigValue_: Boolean,
    normalizeModuleConfigPayload_: () => [],
    copyTrimmedStringFieldIfPresent_() {},
    copyModuleConfigFieldIfPresent_() {},
    copyBooleanFieldIfPresent_() {},
  };
  for (const name of ["heroRotationSetting_", "buildPublishedHubSettingsPayload_", "toCentralSettingsFromFirestoreDoc_"]) {
    const start = serverSource.indexOf("function " + name + "(");
    assert.ok(start >= 0, name);
    vm.runInNewContext(serverSource.slice(start, serverSource.indexOf("\n}", start) + 2), context);
  }
  return {
    publish: context.buildPublishedHubSettingsPayload_,
    feed: record => context.toCentralSettingsFromFirestoreDoc_({data: () => record}),
  };
}

test("every Admin timing survives draft, review, publish and public settings, including zero", () => {
  const admin = editor(production);
  const {publish, feed} = settingsPipeline();
  assert.equal(admin.payload().hero_rotation_seconds, 7);
  assert.match(admin.render({}, false), /data-admin-field="hub-settings.hero_rotation_seconds" disabled/);
  for (const seconds of [0, 5, 7, 10, 15, 20, 30]) {
    admin.update("hero_rotation_seconds", String(seconds));
    const draft = admin.payload();
    assert.equal(draft.hero_rotation_seconds, seconds);
    assert.match(admin.render(draft, true), new RegExp('value="' + seconds + '" selected'));
    assert.equal(admin.review(seconds), seconds ? "Every " + seconds + " seconds" : "Manual only");
    const settings = feed(publish(draft));
    assert.equal(settings.hero_rotation_seconds, seconds);
    assert.equal(heroRotationSeconds(settings), seconds);
  }
});

test("missing and invalid settings never reset a saved choice during a merge", () => {
  const {publish, feed} = settingsPipeline();
  for (const value of [undefined, null, [], [5], false, "", -1, 0.1, 1, 9999, "junk"]) {
    const raw = {hero_rotation_seconds: value};
    assert.equal(Object.hasOwn(publish(raw), "hero_rotation_seconds"), false);
    assert.equal(Object.hasOwn(feed(raw), "hero_rotation_seconds"), false);
    assert.equal(heroRotationSeconds(raw), 7);
  }
});

test("dev Admin previews timing by URL without changing the shared draft or production behavior", () => {
  const admin = editor(dev);
  const before = admin.payload();
  assert.match(admin.render(before, true), /data-admin-field="hero-rotation-preview"/);
  admin.input({target: {hasAttribute: () => false, getAttribute: key =>
    key === "data-admin-field" ? "hero-rotation-preview" : null, value: "0"}});
  assert.equal(admin.link.href, "/?heroRotation=0");
  assert.deepEqual(admin.payload(), before);
  assert.equal(heroRotationSeconds(before, new URL(admin.link.href, dev)), 0);
  assert.equal(heroRotationSeconds(before, new URL(admin.link.href, production)), 7);
  assert.equal(heroRotationSeconds(before, new URL("/?heroRotation=15", dev)), 15);
});

test("ordered slide copy, image and buttons survive draft, review, publish and the public feed", () => {
  const admin = editor(production);
  const {publish, feed} = settingsPipeline();
  const slides = ["B <friends>", "A"].map((heading, index) => ({
    heading, eyebrow: "Hi", accent: "Join us", description: "This weekend",
    image_url: "/studio-assets/cp27/photo-" + (index ? 2 : 5) + ".jpg",
    buttons: [{label: "Events", url: "#events"}, {label: "More", url: "https://example.test/"}],
  }));
  admin.update("hero_slides", slides);
  const draft = admin.payload();
  assert.notEqual(draft.hero_slides[0].buttons, slides[0].buttons);
  const review = admin.review(draft.hero_slides, "hero-slides");
  assert.match(review, /Slide 1.*B &lt;friends&gt;.*#events.*Slide 2/s);
  assert.doesNotMatch(review, /<friends>/);
  assert.deepEqual(structuredClone(feed(publish(draft)).hero_slides), slides);
  admin.update("hero_slides", []);
  assert.equal(feed(publish(admin.payload())).hero_slides.length, 0);
});
