import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { exchangeReviewLink, requestReviewLink } from "../src/approvals/client.mjs";
import { chooseApprovalSession, consumeReviewFragment, createReviewLinkExchange, guestPackageId, readReviewFragment, takeInitialReviewLink } from "../src/approvals/magic-link.mjs";

const token = "0123456789abcdef".repeat(4);
const packageId = "pkg_1";
const link = { packageId, token };
const day = 24 * 60 * 60 * 1000;
const guest = { uid: "guest" };
const staff = { uid: "staff" };

function browserAt(href) {
  const browser = { location: new URL(href) };
  const replaced = [];
  browser.history = {
    state: { scroll: 7 },
    replaceState(state, title, url) {
      replaced.push({ state, title, url: new URL(url).href });
      browser.location = new URL(url);
    },
  };
  return { browser, replaced };
}

test("the HTML captures and strips the fragment before resource and Firebase loading", async () => {
  const html = await readFile(new URL("../public/approvals.html", import.meta.url), "utf8");
  const script = /<script>([\s\S]*?)<\/script>/.exec(html);
  assert.ok(script && script.index < html.indexOf('<link rel="preconnect"'));
  const { browser, replaced } = browserAt(`https://central.example/approvals?packageId=${packageId}&view=mobile#review=${token}`);
  runInNewContext(script[1], { window: browser, URL, ...browser });
  assert.deepEqual(replaced, [{
    state: { scroll: 7 }, title: "", url: "https://central.example/approvals?packageId=pkg_1&view=mobile",
  }]);
  assert.deepEqual(takeInitialReviewLink(browser), link);
  assert.equal(Object.hasOwn(browser, "CENTRAL_APPROVALS_REVIEW_LINK"), false);
  assert.equal(takeInitialReviewLink(browser), null);
  assert.equal(replaced.length, 1);
});

test("client fragment capture preserves URL state and rejects invalid or missing credentials", () => {
  const metadata = browserAt(`https://central.example/approvals?packageId=${packageId}#review=${token}`);
  assert.deepEqual(consumeReviewFragment(metadata.browser.location, metadata.browser.history), link);
  assert.equal(metadata.browser.location.hash, "");
  assert.equal(metadata.browser.location.search, "?packageId=pkg_1");
  assert.deepEqual(metadata.browser.history.state, { scroll: 7 });
  const malformed = browserAt("https://central.example/approvals?packageId=pkg_1#review=oops");
  assert.deepEqual(consumeReviewFragment(malformed.browser.location, malformed.browser.history), { packageId, token: null });
  assert.equal(malformed.browser.location.hash, "");
  assert.deepEqual(readReviewFragment(`#review=${token}`, ""), { packageId: "", token: null });
  assert.deepEqual(readReviewFragment(`#review=${token.toUpperCase()}`, packageId), { packageId, token: null });
  const unrelated = browserAt("https://central.example/approvals?packageId=pkg_1#comments");
  assert.equal(consumeReviewFragment(unrelated.browser.location, unrelated.browser.history), null);
  assert.equal(unrelated.browser.location.hash, "#comments");
  assert.equal(unrelated.replaced.length, 0);
});

test("exchange calls and sign-ins are deduplicated when initialization runs again", async () => {
  const exchangeCalls = [];
  const signInCalls = [];
  const controller = createReviewLinkExchange(link, async (fields, signal) => {
    exchangeCalls.push({ fields, signal });
    return { customToken: "firebase" };
  });
  const signIn = async (credential, signal) => {
    signInCalls.push({ credential, signal });
    return guest;
  };

  const first = controller.open(signIn);
  const second = controller.open(signIn);
  assert.equal(second, first);
  assert.deepEqual(await Promise.all([first, second]), [
    { status: "ready", user: guest }, { status: "ready", user: guest },
  ]);
  assert.equal(exchangeCalls.length, 1);
  assert.deepEqual(exchangeCalls[0].fields, link);
  assert.equal(signInCalls.length, 1);
  assert.equal(signInCalls[0].credential, "firebase");
  assert.equal(signInCalls[0].signal, exchangeCalls[0].signal);
  assert.deepEqual(await controller.open(signIn), { status: "ready", user: guest });
  controller.clear();
  assert.deepEqual(await controller.open(signIn), { status: "canceled" });
  assert.equal(exchangeCalls[0].signal.aborted, true);
});

test("network retry reuses the in-memory credential, while invalid and canceled links stay cleared", async () => {
  const exchanges = [];
  const failures = [new TypeError("Connection interrupted"), { status: 403, message: `Invalid ${token}` }];
  const controller = createReviewLinkExchange(link, async fields => {
    exchanges.push(fields);
    throw failures.shift();
  });
  const noop = () => assert.fail("Unexpected guest sign-in");
  assert.deepEqual(await controller.open(noop), { status: "retry" });
  assert.deepEqual(await controller.open(noop), { status: "invalid" });
  assert.deepEqual(await controller.open(noop), { status: "invalid" });
  assert.deepEqual(exchanges, [link, link]);
  const canceled = createReviewLinkExchange(link, () => assert.fail("Canceled link exchanged"));
  const pending = canceled.open(noop);
  canceled.clear();
  assert.deepEqual(await pending, { status: "canceled" });
});

test("changing routes before a pending exchange completes avoids signing in the abandoned guest", async () => {
  let finish;
  const controller = createReviewLinkExchange(link, () => new Promise(resolve => { finish = resolve; }));
  const opening = controller.open(() => assert.fail("Stale guest tried to sign in"));
  await Promise.resolve();
  controller.clear();
  finish({ customToken: "stale" });
  assert.deepEqual(await opening, { status: "canceled" });
});

test("a link takes precedence over existing staff and guest sessions, and guests remain package-bound", () => {
  const existingGuest = { user: guest, packageId: "previous" };
  const target = { packageId, staff, guest: existingGuest };
  assert.equal(chooseApprovalSession({ ...target, openingLink: true, mode: "staff" }), null);
  assert.equal(chooseApprovalSession({ ...target, openingLink: true, mode: "guest" }), null);
  assert.equal(chooseApprovalSession(target), null);
  assert.equal(chooseApprovalSession({ ...target, guest: { user: guest, packageId: "" } }), null);
  assert.deepEqual(chooseApprovalSession({ ...target, guest: { user: guest, packageId }, mode: "guest" }), { kind: "guest", user: guest });
  assert.deepEqual(chooseApprovalSession({ ...target, packageId: "previous" }), { kind: "guest", user: guest });
  assert.deepEqual(chooseApprovalSession({ ...target, mode: "staff" }), { kind: "staff", user: staff });
  assert.equal(chooseApprovalSession({ ...target, mode: "guest", guest: null }), null);
  assert.equal(chooseApprovalSession({ ...target, mode: "signedOut" }), null);
});

test("only unexpired package-bound guest claims can restore a session", () => {
  const now = 2_000_000_000_000;
  const verified = { approvalsGuest: true, approvalsPackageId: packageId, approvalsVerifiedAtMs: now - day };
  assert.equal(guestPackageId(verified, now), packageId);
  assert.equal(guestPackageId({ ...verified, approvalsPackageId: undefined }, now), "");
  assert.equal(guestPackageId({ ...verified, approvalsGuest: false }, now), "");
  assert.equal(guestPackageId({ ...verified, approvalsVerifiedAtMs: now - 7 * day }, now), "");
  assert.equal(guestPackageId({ ...verified, approvalsVerifiedAtMs: now + 60001 }, now), "");
});

test("link request and exchange use separate JSON POST payloads without tokens in URLs", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, ...options, body: JSON.parse(options.body) });
    return Response.json({ ok: true });
  });
  const controller = new AbortController();
  await requestReviewLink(packageId, "reviewer@example.test");
  await exchangeReviewLink(link, controller.signal);
  assert.deepEqual(calls.map(call => call.url), ["/api/approvals/access", "/api/approvals/access"]);
  assert.deepEqual(calls.map(call => call.method), ["POST", "POST"]);
  assert.deepEqual(calls.map(call => call.body), [
    { action: "requestLink", packageId, email: "reviewer@example.test" },
    { action: "exchangeLink", packageId, token },
  ]);
  assert.equal(calls[1].signal, controller.signal);
  assert.equal(calls[1].cache, "no-store");
});
