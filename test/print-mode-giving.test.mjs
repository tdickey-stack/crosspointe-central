import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import vm from "node:vm";
import {normalizePrintModePayload} from "../functions/print-mode/payload.js";

const source = readFileSync(new URL("../public/admin.js", import.meta.url), "utf8");
const amounts = {
  monthlyBudget: 12345,
  monthToDateGiving: 23456,
  annualBudget: 34567,
  yearToDateGiving: 45678,
};
const givingText = /Generosity|Monthly Budget|YTD Giving|crosspointe\.tv\/give|12,345/;
const dev = "https://crosspointe-central--dev-example.web.app/admin/bulletin";

// Exercise the production renderers and draft lifecycle without booting Firebase.
function bulletin(config, url = "https://central.example/admin/bulletin", saved = new Map()) {
  const window = {
    location: new URL(url),
    innerWidth: 1440,
    localStorage: {
      getItem: (key) => saved.get(key),
      setItem: (key, value) => saved.set(key, value),
    },
  };
  const guard = "if (!isAdminRoute_()) {";
  vm.runInNewContext(source.replace(guard, `
    adminState.user = {uid: "print-editor"};
    adminState.bulletinCentralData = {};
    adminState.bulletinDraft = normalizeBulletinDraft_(config, {});
    restoreBulletinGivingPreview_(config);
    window.bulletin = {
      draft: adminState.bulletinDraft,
      preview: renderPrintModePreview_,
      print: renderBulletinPrintRoot_,
      front: renderPrintModeFrontStep_,
      review: renderPrintModeReviewStep_,
      payload: buildBulletinModePayload_,
      change: updateBulletinDraftField_,
      refresh() { return normalizeBulletinDraft_(adminState.bulletinDraft, {}); },
    };
    return;
    ${guard}`), {window, URLSearchParams, URL, config});
  return window.bulletin;
}

for (const layout of ["classic", "scannable", "readable"]) {
  test(layout + " removes Generosity from preview and both copies, then restores it", () => {
    const page = bulletin({bulletinLayout: layout, giving: amounts});
    assert.match(page.front(true), /role="switch"[^>]* checked/);
    assert.match(page.front(false), /role="switch"[^>]* disabled/);
    assert.match(page.preview(), /12,345/);
    assert.equal(page.print().match(/crosspointe\.tv\/give/g).length, 2);

    page.change("giving.enabled", false);
    assert.doesNotMatch(page.front(true), /bulletin\.giving\.monthlyBudget/);
    assert.doesNotMatch(page.preview(), givingText);
    assert.doesNotMatch(page.print(), givingText);
    assert.match(page.review(true), /Generosity off/);
    assert.equal(page.refresh().giving.enabled, false);

    const saved = normalizePrintModePayload(page.payload());
    assert.deepEqual(saved.giving, {...amounts, enabled: false});
    const reloaded = bulletin(saved);
    assert.doesNotMatch(reloaded.print(), givingText);
    reloaded.change("giving.enabled", true);
    assert.match(reloaded.preview(), /12,345/);
    assert.equal(reloaded.print().match(/YTD Giving/g).length, 2);
    assert.deepEqual(normalizePrintModePayload(reloaded.payload()).giving, {...amounts, enabled: true});
  });
}

test("full-page inserts keep the details link and the half-letter preference", () => {
  const page = bulletin({printFormat: "full-page", giving: {enabled: false}});
  assert.doesNotMatch(page.front(true), /bulletin\.giving/);
  assert.match(page.print(), /Full Details/);
  assert.doesNotMatch(page.print(), givingText);
  page.change("printFormat", "half-letter");
  assert.doesNotMatch(page.preview(), givingText);
  assert.match(page.front(true), /Show Generosity/);
});

test("only dev with an older backend uses the account's local switch", () => {
  const stored = new Map([["central-admin:print-giving-preview:print-editor", "false"]]);
  assert.doesNotMatch(bulletin({}, dev, stored).preview(), givingText);
  assert.match(bulletin({giving: {enabled: true}}, dev, stored).preview(), givingText);
  assert.match(bulletin({}, undefined, stored).preview(), givingText);
  assert.match(bulletin({}, dev).preview(), givingText);
});

test("unrelated saves omit the switch, even when a stale draft shows figures", () => {
  const stale = bulletin({giving: {...amounts, enabled: true}});
  stale.change("headings.backHeading", "Coming up");
  assert.deepEqual({...stale.payload().giving}, amounts);
  const preview = bulletin({giving: amounts}, dev);
  preview.change("giving.enabled", false);
  assert.deepEqual({...preview.payload().giving}, amounts);
  assert.doesNotMatch(preview.print(), givingText);
});
