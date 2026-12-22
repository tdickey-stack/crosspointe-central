import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {mountLivestream} from "../public/admin-livestream.js";

async function screen(admin = true, live = true, respond) {
  const titles = [{}, {}];
  const controls = {};
  const root = {
    querySelector: (key) => controls[key] ??= {},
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
  const status = controls['[role="status"]'];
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
