import {readWorkflowCatalog} from "../next-steps/catalog.js";
import {sermonLink, watchUrl} from "./sermon-latest.js";

const churchNumber = "+14053744740";
const api = "https://api.getclearstream.com/v1/";
export const reply = {
  name: "SERMON", enable_opt_in: 0, enable_autoresponse: 1,
  autoresponse_header: "CrossPointe Church",
  autoresponse_body: "Watch the latest sermon here: " + sermonLink,
  autoresponse_setting: "ALWAYS",
};

// One native responder, with no subscriber writes, inbound text webhook or
// dependence on Meta. Never delete, replace or automatically retry a keyword.
export async function setupSermonText({apiKey, accountId, latest,
  apply = false, fetchImpl = fetch}) {
  if (!/^[1-9]\d*$/.test(accountId || "") || !apiKey) {
    throw new Error("Missing Clearstream configuration.");
  }
  const {keywords} = await readWorkflowCatalog("keywords",
      {apiKey, accountId, fetchImpl});
  if (keywords.some(({keyword}) => keyword === reply.name)) {
    return {status: "already-exists"};
  }
  const headers = {"X-Api-Key": apiKey, "X-Account-Id": String(accountId)};
  const request = (url, init) => fetchImpl(url, {
    redirect: "error", signal: AbortSignal.timeout(10000), ...init,
  });
  const numbers = await request(api + "numbers", {method: "GET", headers});
  if (!numbers.ok) throw new Error("Cannot check Clearstream number.");
  const {data} = await numbers.json();
  const matches = data.filter((n) => n.default === true &&
    n.can_send_texts === true && n.type === "longcode" &&
    n.number === churchNumber);
  if (matches.length !== 1) throw new Error("Check church texting number.");
  if (apply !== true) return {status: "available", reply};
  // Check the deployed permanent link with no provider credentials attached.
  const target = watchUrl(await latest());
  const link = await request(sermonLink, {method: "GET", redirect: "manual"});
  if (!target || link.status !== 302 ||
      link.headers.get("location") !== target) {
    throw new Error("Verify Central's /sermon redirect before activation.");
  }
  const result = await request(api + "keywords", {method: "POST",
    headers: {...headers, "Content-Type": "application/json"},
    body: JSON.stringify({...reply, number: matches[0].number})});
  if (!result.ok) throw new Error("Check keyword in Clearstream.");
  // A successful create alone cannot prove the workflow is correct.
  const id = (await result.json())?.data?.id;
  if (!Number.isSafeInteger(id) || id < 1) return {status: "verify-manually"};
  const check = await request(api + "keywords/" + id, {method: "GET", headers});
  if (!check.ok) return {status: "verify-manually"};
  const item = (await check.json())?.data;
  const steps = item?.workflow?.steps;
  const action = steps?.[0]?.action;
  const number = item?.longcode || item?.number || item?.shortcode;
  const verified = item?.name?.toUpperCase() === reply.name &&
    number === churchNumber && !item.archived_at &&
    item.opt_in?.enabled === false && steps?.length === 1 &&
    action?.type === "autoresponse" &&
    action.text === reply.autoresponse_body &&
    item.workflow.header === reply.autoresponse_header &&
    (action.setting || item.autoresponse?.setting) === "ALWAYS";
  return {status: verified ? "verified" : "verify-manually"};
}
