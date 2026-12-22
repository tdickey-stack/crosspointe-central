import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {mountLivestream} from "../public/admin-livestream.js";

async function screen(admin = true, live = true, respond) {
  const titles = [{}, {}];
  const controls = {};
  const root = {
    querySelector: (key) => controls[key] ??= {focus() {}},
    querySelectorAll: () => titles,
  };
  const changes = [];
  const initial = {revision: "first", titles: [], preview: "current", original: "worship", live, enabled: false};
  await mountLivestream(root, admin, async (payload) => {
    if (!payload) return initial;
    changes.push(payload);
    if (respond) return respond(payload, initial);
    return {...initial, ...payload, revision: "second"};
  });
  return {titles, controls, changes};
}

test("read-only and preview screens cannot submit", async () => {
  for (const args of [[false, true], [true, false]]) {
    const {controls} = await screen(...args);
    assert.equal(controls.fieldset.disabled, true);
    assert.equal(controls.form.onsubmit, undefined);
  }
});

test("validates titles, sends both service names and restores the approved image", async () => {
  const {controls, titles, changes} = await screen();
  const submit = () => controls.form.onsubmit({preventDefault() {}});
  titles[0].focus = () => {};
  controls['[type="checkbox"]'].checked = true;
  await submit();
  assert.equal(changes.length, 0);
  titles[0].value = "  First ";
  titles[1].value = "Second";
  controls["[data-reset]"].onclick();
  assert.equal(controls.img.src, "worship");
  await submit();
  assert.deepEqual(changes[0], {
    revision: "first", enabled: true, titles: ["First", "Second"], image: null,
  });
  assert.equal(controls.fieldset.disabled, false);
  await submit();
  assert.equal(changes[1].revision, "second");
  assert.equal(changes[1].image, undefined);
});

test("Central Admin and Hosting use the same endpoint", async () => {
  const source = await readFile(new URL("../public/admin.js", import.meta.url), "utf8");
  const config = JSON.parse(await readFile(new URL("../firebase.json", import.meta.url)));
  const rewrite = config.hosting.rewrites.find((entry) =>
    entry.function?.functionId === "livestreamThumbnailAdmin");
  assert.ok(source.includes('fetch("' + rewrite.source + '"'));
  assert.ok(source.includes('route: "/admin/settings/livestream"'));
});

test("connection checks preserve edits and failed authorization shows a saved, disabled draft", async () => {
  const {controls, changes, titles} = await screen(true, true, (payload, initial) => {
    if (payload.action) return {verified: true};
    return {...initial, ...payload, revision: "new", enabled: false, warning: "Check the client."};
  });
  const status = controls["[data-save-result]"];
  const enable = controls['[type="checkbox"]'];
  enable.checked = true;
  titles[0].value = "Sunday morning";
  await controls["[data-check]"].onclick();
  assert.deepEqual(changes, [{action: "check"}]);
  assert.match(status.textContent, /Verified/);
  assert.equal(titles[0].value, "Sunday morning");
  assert.equal(enable.checked, true);
  await controls.form.onsubmit({preventDefault() {}});
  assert.equal(enable.checked, false);
  assert.equal(titles[0].value, "Sunday morning");
  assert.match(status.textContent, /Saved.*off.*Check the client/);
  assert.equal(controls.fieldset.disabled, false);
});

test("Test Thumbnail shows the exact stream, allows cancel and requires a separate confirmation", async () => {
  const target = {videoId: "private1234", title: "<test> & rehearsal"};
  const {controls, changes, titles} = await screen(true, true, (payload) =>
    payload.action === "findPrivate" ? target : {uploaded: true, videoId: target.videoId});
  const discover = controls["[data-test]"].onclick;
  const confirm = controls["[data-upload]"].onclick;
  const panel = controls["[data-test-panel]"];
  titles[0].value = "Unsaved service title";
  await confirm();
  assert.equal(changes.length, 0);
  await discover();
  assert.equal(panel.hidden, false);
  assert.equal(controls["[data-test-title]"].textContent, target.title);
  assert.equal(controls["[data-studio]"].href, "https://studio.youtube.com/video/private1234/edit");
  assert.deepEqual(changes, [{action: "findPrivate", revision: "first"}]);
  controls["[data-cancel]"].onclick();
  assert.equal(panel.hidden, true);
  await confirm();
  assert.equal(changes.length, 1);
  await discover();
  await Promise.all([confirm(), confirm()]);
  assert.equal(changes.length, 3);
  assert.deepEqual(changes[2], {action: "testThumbnail", revision: "first", ...target});
  assert.equal(titles[0].value, "Unsaved service title");
  assert.equal(panel.hidden, true);
  assert.match(controls["[data-test-result]"].textContent, /uploaded/);
});

test("unsaved images block testing and failed lookups cannot reuse earlier targets", async () => {
  let first = true;
  const {controls, changes} = await screen(true, true, () => {
    if (!first) throw new Error("No private stream is live.");
    first = false;
    return {videoId: "private1234", title: "Test"};
  });
  const find = controls["[data-test]"].onclick;
  const confirm = controls["[data-upload]"].onclick;
  await find();
  await find();
  await confirm();
  assert.equal(changes.length, 2);
  assert.match(controls["[data-test-result]"].textContent, /No private/);
  assert.equal(controls["[data-test-panel]"].hidden, true);
  controls["[data-reset]"].onclick();
  await find();
  assert.match(controls["[data-test-result]"].textContent, /Save the new image/);
  assert.equal(changes.length, 2);
  assert.equal(controls.fieldset.disabled, false);
});

test("read-only and preview pages have no private testing handlers", async () => {
  for (const args of [[false, true], [true, false]]) {
    const {controls} = await screen(...args);
    assert.equal(controls["[data-test]"]?.onclick, undefined);
    assert.equal(controls["[data-upload]"]?.onclick, undefined);
  }
});
