/* eslint-disable max-len */

import assert from "node:assert/strict";
import test from "node:test";
import {APPROVALS_SERVICE_ACCOUNT, readApprovalsConfig} from "./config.js";

const pilot = {
  CENTRAL_APPROVALS_DELIVERY_MODE: "pilot",
  CENTRAL_APPROVALS_BASE_URL: "https://crosspointe-central--approvals-pilot-123.web.app",
  CENTRAL_APPROVALS_ALLOWED_RECIPIENTS: " allowed@example.com, SECOND@example.com ",
};

test("approval delivery defaults closed and uses the isolated service account", () => {
  const config = readApprovalsConfig({});
  assert.equal(config.baseUrl, "https://central.crosspointe.tv");
  assert.equal(config.deliveryMode, "disabled");
  assert.equal(APPROVALS_SERVICE_ACCOUNT, "central-approvals@crosspointe-central.iam.gserviceaccount.com");
  assert.throws(() => config.assertDeliveryAllowed("allowed@example.com"), {code: "approvals-delivery-blocked"});
  assert.throws(() => readApprovalsConfig({...pilot, CENTRAL_APPROVALS_DELIVERY_MODE: "disabled"}).assertDeliveryAllowed("allowed@example.com"), {code: "approvals-delivery-blocked"});
});

test("pilot requires explicit safe origin, valid mode, and a nonempty plain-email allowlist", () => {
  for (const mode of ["", "PILOT", "live ", "enabled", false]) assert.throws(() => readApprovalsConfig({...pilot, CENTRAL_APPROVALS_DELIVERY_MODE: mode}), {code: "approvals-config-invalid"});
  const missingUrl = {...pilot};
  delete missingUrl.CENTRAL_APPROVALS_BASE_URL;
  assert.throws(() => readApprovalsConfig(missingUrl), {code: "approvals-config-invalid"});
  for (const source of [undefined, "", " ", "a@example.com,", ",a@example.com", "Name <a@example.com>", "a@example.com;b@example.com", "a@example.com\r\nBcc: other@example.com", "not-email", "a..b@example.com", ".first@example.com", "a@-example.com"]) {
    assert.throws(() => readApprovalsConfig({...pilot, CENTRAL_APPROVALS_ALLOWED_RECIPIENTS: source}), {code: "approvals-config-invalid"});
  }
});

test("only the approved HTTPS root origins are valid, including rejecting explicit default ports", () => {
  for (const baseUrl of ["https://central.crosspointe.tv", "https://central.crosspointe.tv/", "https://crosspointe-central.web.app", "https://crosspointe-central--approvals-preview-ab12.web.app"]) {
    assert.equal(readApprovalsConfig({...pilot, CENTRAL_APPROVALS_BASE_URL: baseUrl}).baseUrl, baseUrl.replace(/\/$/, ""));
  }
  for (const baseUrl of ["http://central.crosspointe.tv", "https://central.crosspointe.tv:443", "https://central.crosspointe.tv:8443", "https://name:secret@central.crosspointe.tv", "https://central.crosspointe.tv/approvals", "https://central.crosspointe.tv/?x=1", "https://central.crosspointe.tv/#fragment", "https://central.crosspointe.tv.evil.example", "https://crosspointe-central--other-preview.web.app", "https://crosspointe-central--approvals-.web.app", "https://another-project--approvals-pilot.web.app", "https://%63entral.crosspointe.tv", "https://central.crosspointe.tv\\@evil.example", "https://central.crosspointe.tv\n", "", null]) {
    assert.throws(() => readApprovalsConfig({...pilot, CENTRAL_APPROVALS_BASE_URL: baseUrl}), {code: "approvals-config-invalid"});
  }
});

test("pilot compares case-normalized complete recipients and blocks display names, lists, suffixes, and aliases", () => {
  const config = readApprovalsConfig(pilot);
  assert.equal(config.assertDeliveryAllowed(" ALLOWED@EXAMPLE.COM "), "allowed@example.com");
  assert.equal(config.assertDeliveryAllowed("second@example.com"), "second@example.com");
  for (const recipient of ["other@example.com", "allowed+alias@example.com", "allowed@example.com.evil", "allowed@example.com,second@example.com", "Allowed <allowed@example.com>", "\"allowed\"@example.com", "allowed@example.com\r\nBcc: other@example.com", "", null]) {
    assert.throws(() => config.assertDeliveryAllowed(recipient), {code: "approvals-delivery-blocked"});
  }
});

test("live permits one valid mailbox while all guard errors omit addresses and configuration values", () => {
  const config = readApprovalsConfig({CENTRAL_APPROVALS_DELIVERY_MODE: "live"});
  assert.equal(config.assertDeliveryAllowed("Other.Person+review@example.org"), "other.person+review@example.org");
  for (const recipient of ["Display <other@example.org>", "one@example.org,two@example.org", "one@example.org;two@example.org", "one@example.org\nsubject:private-token", "a".repeat(65) + "@example.org"]) {
    assert.throws(() => config.assertDeliveryAllowed(recipient), (error) => {
      assert.equal(error.code, "approvals-delivery-blocked");
      assert.doesNotMatch(error.message, /example|private-token|Display/);
      return true;
    });
  }
  assert.throws(() => readApprovalsConfig({...pilot, CENTRAL_APPROVALS_BASE_URL: "https://private-token@evil.example"}), (error) => {
    assert.doesNotMatch(error.message, /private-token|evil.example/);
    return true;
  });
});
