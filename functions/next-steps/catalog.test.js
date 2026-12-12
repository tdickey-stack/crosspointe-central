import test from "node:test";
import assert from "node:assert/strict";
import {readWorkflowCatalog} from "./catalog.js";

const pco = (type, id, attributes) => ({type, id, attributes});

test("form catalog projects named, nonarchived forms from the collection",
    async () => {
      const result = await readWorkflowCatalog("forms", {
        getPcoCollection: async (href) => {
          const url = new URL(href);
          assert.equal(url.origin, "https://api.planningcenteronline.com");
          assert.equal(url.pathname, "/people/v2/forms");
          assert.equal(url.searchParams.get("per_page"), "100");
          return {data: [
            pco("Form", "12", {name: " Zeta ", description: "private"}),
            pco("Form", "15", {name: "Alpha"}),
            pco("Form", "18", {name: "Archive", archived_at: "2026-01-01"}),
            pco("Form", "70", {name: "Removed", deleted_at: "2026-01-01"}),
            pco("Person", "17", {name: "private"}),
          ]};
        },
      });
      assert.deepEqual(result, {forms: [
        {id: "15", name: "Alpha"}, {id: "12", name: "Zeta"},
      ]});
    });

test("reads only phone_number question labels for the requested form",
    async () => {
      const result = await readWorkflowCatalog("fields", {formId: "123",
        getPcoCollection: async (href) => {
          assert.equal(new URL(href).pathname,
              "/people/v2/forms/123/form_fields");
          return {data: [
            pco("FormField", "30", {label: "Mobile", field_type: "phone_number",
              settings: {private: "private"}}),
            pco("FormField", "31", {label: "Phone", field_type: "string"}),
            pco("FormField", "40", {label: "Email", field_type: "email"}),
          ]};
        }});
      assert.deepEqual(result, {fields: [{id: "30", name: "Mobile"}]});
    });

test("paginates active keywords and returns distinct keyword and sender pairs",
    async () => {
      const requests = [];
      const pages = [[{name: "next", shortcode: "55498", workflow: "private"},
        {name: "serve", type: "longcode", longcode: "+14055550101",
          shortcode: "55498"},
        {name: "old", shortcode: "55498", archived_at: "2026-01-01"}],
      [{name: "Next", shortcode: "55498"}, {name: "NEXT", number: "55500"},
        {name: "unknown"}, {name: "unclear", shortcode: "55510",
          longcode: "+14055550102"}]];
      const result = await readWorkflowCatalog("keywords", {apiKey: "fixture",
        accountId: "42", fetchImpl: async (href, options) => {
          const url = new URL(href);
          const n = Number(url.searchParams.get("page"));
          assert.equal(url.origin + url.pathname,
              "https://api.getclearstream.com/v1/keywords");
          assert.equal(options.method, "GET");
          assert.equal(options.headers["X-Account-Id"], "42");
          requests.push(n);
          return {ok: true, json: async () => ({
            data: pages[n - 1], current_page: n, pages: 2,
          })};
        }});
      assert.deepEqual(requests, [1, 2]);
      assert.deepEqual(result, {keywords: [
        {keyword: "NEXT", accountNumber: "55498"},
        {keyword: "NEXT", accountNumber: "55500"},
        {keyword: "SERVE", accountNumber: "+14055550101"},
        {keyword: "UNCLEAR", accountNumber: ""},
        {keyword: "UNKNOWN", accountNumber: ""},
      ]});
    });

test("invalid inputs and malformed pages fail without provider details",
    async () => {
      const error = async () => {
        throw Error("private provider data");
      };
      const local = {getPcoCollection: error, fetchImpl: error,
        apiKey: "fixture"};
      await assert.rejects(() => readWorkflowCatalog("__proto__", local),
          {status: 400});
      await assert.rejects(() => readWorkflowCatalog("fields", {...local,
        formId: "1/../123"}), {status: 400});
      await assert.rejects(() => readWorkflowCatalog("forms", local),
          {message: "Planning Center catalog request failed."});
      await assert.rejects(() => readWorkflowCatalog("keywords", local),
          {message: "Clearstream keyword catalog request failed."});
      await assert.rejects(() => readWorkflowCatalog("keywords", {...local,
        fetchImpl: async () => ({ok: true, json: async () => ({data: [],
          current_page: 1, pages: 2})})}), /pagination/);
      assert.deepEqual(await readWorkflowCatalog("keywords", {...local,
        fetchImpl: async () => ({ok: true, json: async () => ({data: [],
          current_page: 1, pages: 0})})}), {keywords: []});
    });
