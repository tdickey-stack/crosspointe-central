import {writeFile} from "node:fs/promises";
import {parseArgs} from "node:util";

const {values} = parseArgs({options: {"require-pilot": {type: "boolean"}}});
const hash = process.env.NEXT_STEPS_PILOT_PHONE_SHA256 || "";
if (!hash && values["require-pilot"]) {
  throw new Error("The NEXT_STEPS_PILOT_PHONE_SHA256 repository variable is required.");
}
if (hash && !/^[0-9a-f]{64}$/.test(hash)) {
  throw new Error("The pilot phone digest must be 64 lowercase hexadecimal characters.");
}

const launch = hash ? "2026-12-12T03:53:00Z" : "";
const message = "Thanks for taking your next step! We received your form. You can reply here if you have a question.";
// Firebase overlays this file on the shared Functions environment. Keep the
// pilot settings together so a missing recipient disables the pilot on either branch.
const settings = [
  "NEXT_STEPS_SMS_MODE=" + (hash ? "pilot" : "off"),
  "NEXT_STEPS_PILOT_PHONE_SHA256=" + hash,
  "NEXT_STEPS_LIVE_FROM=" + launch,
  "NEXT_STEPS_SMS_FROM=" + launch,
  "NEXT_STEPS_CONFIRMATION_TEXT=" + JSON.stringify(hash ? message : ""),
].join("\n") + "\n";
await writeFile("functions/.env.crosspointe-central", settings, {flag: "wx", mode: 0o600});
