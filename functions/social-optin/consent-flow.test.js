import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import test from "node:test";
import {createConsentExport} from "./export.js";
import {createSocialOptIn} from "./index.js";

const local = /^127\.0\.0\.1:\d+$/.test(
    process.env.FIRESTORE_EMULATOR_HOST || "");

test("newsletter confirmation, concurrent replay, export and suppression",
    {skip: !local}, async (t) => {
      const {initializeApp, deleteApp} = await import("firebase-admin/app");
      const {getFirestore} = await import("firebase-admin/firestore");
      const projectId = "demo-optin-" + randomUUID().slice(0, 8);
      const app = initializeApp({projectId}, randomUUID());
      const db = getFirestore(app);
      t.after(async () => {
        await db.terminate();
        await deleteApp(app);
      });
      const env = {
        SOCIAL_OPTIN_EMAIL_ENABLED: "true",
        SOCIAL_OPTIN_NEWSLETTER_ENABLED: "true",
        SOCIAL_OPTIN_SMS_ENABLED: "true",
        REPORTING_CLEARSTREAM_ACCOUNT_ID: "42",
        SOCIAL_OPTIN_SMS_LIST_ID: "100",
        SOCIAL_OPTIN_NEWSLETTER_LIST_ID: "101",
      };
      const emails = [];
      const texts = [];
      const guest = createSocialOptIn({
        db, env, apiKey: () => "local",
        sendEmail: async (msg) => emails.push(msg),
        fetchImpl: async (_, init) => {
          texts.push(JSON.parse(init.body));
          return Response.json({});
        },
      });
      const staff = createConsentExport({db, authorize: async () => true});
      const topic = "newsletter";
      const address = randomUUID() + "@example.org";
      const mobile = "+14055550100";
      const call = async (handle, body) => {
        const req = {method: "POST", ip: "192.0.2.1",
          headers: {"content-type": "application/json"},
          body: {topic, ...body}};
        const res = {code: 200, set() {}, status(code) {
          this.code = code;
          return this;
        }, json(value) {
          this.result = value;
        }};
        await handle(req, res);
        assert.equal(res.code, 200);
        return res.result;
      };
      const exportRow = async () => (await call(staff,
          {action: "exportConfirmed"})).rows.find((r) => r.address === address);
      const signup = {action: "request", email: true, sms: true,
        mobile, address, source: "UPDATES", version: "newsletter-v1"};
      await call(guest, signup);
      assert.equal(await exportRow(), undefined);
      assert.equal(emails.length, 1);
      assert.equal(texts.length, 0);
      const token = emails[0].text.match(/#confirm=([\w-]+)/)[1];
      const click = () => call(guest, {action: "confirm", token});
      for (const result of await Promise.all([click(), click()])) {
        assert.equal(result.confirmed, true);
      }
      assert.equal(texts.length, 1);
      assert.deepEqual(texts[0], {email: address, mobile_number: mobile,
        lists: [101], double_optin: true, override_optouts: false,
        overwrite_attributes: false});
      const row = await exportRow();
      assert.equal(row.smsConsent, true);
      assert.equal(row.mobile, mobile);
      assert.equal(row.smsStatus, "requested");
      await call(staff, {action: "suppressEmail", address});
      assert.equal(await exportRow(), undefined);
      await call(guest, signup);
      assert.equal(emails.length, 1);
      assert.equal(texts.length, 1);
    });
