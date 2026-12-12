const formsRoot = "https://api.planningcenteronline.com/people/v2/forms";
const keywordsRoot = "https://api.getclearstream.com/v1/keywords";

function numericId(value) {
  if (Number.isSafeInteger(value) && value > 0) return String(value);
  return typeof value === "string" && /^[1-9]\d*$/.test(value) ? value : "";
}

function invalid(message) {
  return Object.assign(new Error(message), {status: 400});
}

async function readPco(kind, formId, getPcoCollection) {
  const forms = kind === "forms";
  const id = numericId(formId);
  if (!forms && !id) throw invalid("Provide a numeric form ID.");
  const url = new URL(forms ? formsRoot : `${formsRoot}/${id}/form_fields`);
  const type = forms ? "Form" : "FormField";
  url.searchParams.set("per_page", "100");
  url.searchParams.set(`fields[${type}]`,
      forms ? "name,archived_at,deleted_at" : "label,field_type");
  let page;
  try {
    page = await getPcoCollection(url.href);
  } catch {
    throw new Error("Planning Center catalog request failed.");
  }
  if (!Array.isArray(page?.data)) {
    throw new Error("Unexpected Planning Center catalog.");
  }
  const choices = new Map();
  for (const item of page.data) {
    if (item?.type !== type || !numericId(item.id)) continue;
    const attributes = item.attributes;
    if (!attributes || attributes.deleted_at || attributes.archived_at ||
        (!forms && attributes.field_type !== "phone_number")) continue;
    const name = forms ? attributes.name : attributes.label;
    if (typeof name === "string" && name.trim()) {
      choices.set(String(item.id), {id: String(item.id), name: name.trim()});
    }
  }
  return {[kind]: [...choices.values()].sort((a, b) =>
    a.name.localeCompare(b.name) || a.id.localeCompare(b.id))};
}

function churchNumber(value) {
  if (typeof value !== "string") return "";
  const compact = value.trim().replace(/[(). -]/g, "");
  if (/^\d{5,6}$|^\+[1-9]\d{6,14}$/.test(compact)) return compact;
  if (/^\d{10}$/.test(compact)) return "+1" + compact;
  return /^1\d{10}$/.test(compact) ? "+" + compact : "";
}

function keywordNumber(item) {
  // Clearstream's legacy shortcode field can also contain a longcode.
  if (item.type === "longcode" && item.longcode) {
    return churchNumber(item.longcode);
  }
  if (item.type === "shortcode" && item.shortcode) {
    return churchNumber(item.shortcode);
  }
  const values = [item.number, item.longcode, item.shortcode]
      .filter((value) => value != null && value !== "").map(churchNumber);
  return new Set(values).size === 1 ? values[0] : "";
}

// The active-keyword endpoint uses one-based page/pages pagination.
// https://api-docs.clearstream.io/#view-all-keywords
async function readKeywords(apiKey, accountId, fetchImpl) {
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    throw new Error("Configure the Clearstream API key.");
  }
  const headers = {"X-Api-Key": apiKey};
  if (accountId != null && accountId !== "") {
    if (!numericId(accountId)) throw new Error("Invalid Clearstream account.");
    headers["X-Account-Id"] = String(accountId);
  }
  const url = new URL(keywordsRoot);
  url.searchParams.set("limit", "100");
  url.searchParams.set("sort", "name");
  const choices = new Map();
  let current = 0;
  let pages;
  do {
    current++;
    url.searchParams.set("page", String(current));
    let result;
    try {
      const response = await fetchImpl(url.href, {
        method: "GET", headers, redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error();
      result = await response.json();
    } catch {
      throw new Error("Clearstream keyword catalog request failed.");
    }
    pages = result?.pages;
    const emptyCatalog = current === 1 && !pages && result?.data?.length === 0;
    if (!Array.isArray(result?.data) || !Number.isSafeInteger(pages) ||
        pages < 0 || result.current_page !== current ||
        (pages < current && !emptyCatalog) ||
        (pages > current && !result.data.length)) {
      throw new Error("Unexpected Clearstream keyword pagination.");
    }
    for (const item of result.data) {
      if (item?.archived_at || typeof item?.name !== "string") continue;
      const keyword = item.name.trim().toUpperCase();
      if (!/^[A-Z0-9]+$/.test(keyword)) continue;
      const accountNumber = keywordNumber(item);
      choices.set(keyword + ":" + accountNumber, {keyword, accountNumber});
    }
  } while (current < pages);
  return {keywords: [...choices.values()].sort((a, b) =>
    a.keyword.localeCompare(b.keyword) ||
    a.accountNumber.localeCompare(b.accountNumber))};
}

export async function readWorkflowCatalog(kind,
    {formId, getPcoCollection, apiKey, accountId, fetchImpl = fetch} = {}) {
  if (kind === "forms" || kind === "fields") {
    return readPco(kind, formId, getPcoCollection);
  }
  if (kind === "keywords") return readKeywords(apiKey, accountId, fetchImpl);
  throw invalid("Unknown workflow catalog.");
}
