import {readFile} from "node:fs/promises";
import {parseArgs} from "node:util";
import {fetchJsonWithRetry} from "../planning-center/request-control.js";
import {readSubmissionEvent} from "../next-steps/providers.js";
import {parseKeywordUsesCsv} from "../reporting/next-steps-keyword-csv.js";
import {matchNextStepsHistory} from "../reporting/next-steps-history.js";

const help = `Compare a Clearstream Keyword Uses CSV with PCO submissions.

node functions/scripts/compare-next-steps.mjs <keyword-uses.csv>
  --keyword NEXT             Clearstream keyword in the CSV
  --timezone America/Chicago Time zone used by the Clearstream export
  --form 324465              PCO People form ID
  --phone-field 2303593      PCO phone question ID on that form
  --submissions <file>       Use local JSON instead of the PCO API.
                             Array of {id, personId, createdAt, mobileNumbers}.

The API reader uses PCO_APP_ID and PCO_SECRET. Output contains counts only.
Use the full available date range when exporting the Clearstream report.`;

async function readSubmissions(form, phoneField) {
  if (!/^\d+$/.test(form) || !/^\d+$/.test(phoneField)) {
    throw new Error("Form and phone field IDs must be numeric.");
  }
  const {PCO_APP_ID: appId, PCO_SECRET: secret} = process.env;
  if (!appId || !secret) {
    throw new Error("Set PCO_APP_ID and PCO_SECRET or supply --submissions.");
  }
  const credentials = Buffer.from(appId + ":" + secret).toString("base64");
  const headers = {
    "Authorization": "Basic " + credentials,
    "X-PCO-API-Version": "2026-10-05",
  };
  const endpoint = new URL("https://api.planningcenteronline.com/people/v2/forms/" + form + "/form_submissions");
  endpoint.search = new URLSearchParams({
    include: "form_submission_values", per_page: "100", order: "created_at",
  });
  let next = endpoint;
  const submissions = [];
  const seenPages = new Set();
  while (next) {
    if (next.origin !== endpoint.origin ||
        next.pathname !== endpoint.pathname || seenPages.has(next.href)) {
      throw new Error("Unexpected PCO pagination link.");
    }
    seenPages.add(next.href);
    let page;
    try {
      page = await fetchJsonWithRetry(next.href, {
        requestOptions: {
          headers, redirect: "error", signal: AbortSignal.timeout(60000),
        },
      });
    } catch (error) {
      const status = error.status ? " (HTTP " + error.status + ")" : "";
      throw new Error("PCO submission read failed" + status + ".");
    }
    if (!Array.isArray(page.data)) {
      throw new Error("Unexpected PCO submissions response.");
    }
    for (const item of page.data) {
      const event = readSubmissionEvent({data: item, included: page.included},
          {phoneFieldId: phoneField, formId: form, sourceFormId: form});
      if (!event) throw new Error("PCO returned a different form.");
      submissions.push({
        id: event.submissionId, personId: event.personId,
        createdAt: event.submittedAt, mobileNumbers: event.mobileNumbers,
      });
    }
    next = page.links?.next ? new URL(page.links.next, endpoint) : null;
  }
  return submissions;
}

async function main() {
  const {values, positionals} = parseArgs({allowPositionals: true, options: {
    "keyword": {type: "string", default: "NEXT"},
    "timezone": {type: "string", default: "America/Chicago"},
    "form": {type: "string", default: "324465"},
    "phone-field": {type: "string", default: "2303593"},
    "submissions": {type: "string"},
    "help": {type: "boolean"},
  }});
  if (values.help) return console.log(help);
  if (positionals.length !== 1) throw new Error(help);
  const csv = await readFile(positionals[0], "utf8");
  const keywordUses = parseKeywordUsesCsv(csv, {
    keyword: values.keyword, timeZone: values.timezone,
  });
  const submissions = values.submissions ?
    JSON.parse(await readFile(values.submissions, "utf8")) :
    await readSubmissions(values.form, values["phone-field"]);
  const report = matchNextStepsHistory({
    keywordUses, submissions, asOf: new Date().toISOString(),
  });
  console.log(JSON.stringify(report.summary, null, 2));
}

main().catch((error) => {
  console.error(error instanceof SyntaxError ?
    "Input contains invalid JSON." : error.message);
  process.exitCode = 1;
});
