/* eslint-disable require-jsdoc */

import {ReportingError} from "./store.js";
import {validWorkflowId} from "./workflow-model.js";

const origin = "https://api.planningcenteronline.com";
const workflowsPath = "/people/v2/workflows";
const pageSize = 100;

function unavailable() {
  return new ReportingError(502, "reporting-workflow-unavailable",
      "Planning Center could not confirm the workflow data. " +
      "Check the connection and workflow access, then try again.");
}

function endpoint(path = "", parameters = {}) {
  const url = new URL(workflowsPath + path, origin);
  url.search = new URLSearchParams(parameters).toString();
  return url;
}

async function request(fetchPage, url) {
  try {
    return await fetchPage(url.href);
  } catch {
    throw unavailable();
  }
}

async function* collection(fetchPage, url) {
  url.searchParams.set("per_page", String(pageSize));
  const seen = new Set();
  let total;
  for (let page = 0; page < 100; page++) {
    const result = await request(fetchPage, url);
    const expected = result?.meta?.total_count;
    if (!Array.isArray(result?.data) || result.data.length > pageSize ||
        result.meta?.count !== result.data.length ||
        !Number.isSafeInteger(expected) || expected < 0 ||
        (total !== undefined && expected !== total)) throw unavailable();
    total = expected;
    for (const record of result.data) {
      if (!validWorkflowId(record?.id) || seen.has(record.id)) {
        throw unavailable();
      }
      seen.add(record.id);
      yield record;
    }
    const next = result.links?.next;
    if (seen.size === total && next == null) return;
    if (!result.data.length || seen.size >= total || !next) throw unavailable();
    let link;
    try {
      link = new URL(typeof next === "string" ? next : next.href, url);
    } catch {
      throw unavailable();
    }
    if (link.origin !== origin || link.pathname !== url.pathname ||
        link.username || link.password || link.hash ||
        link.searchParams.getAll("offset").length !== 1 ||
        link.searchParams.get("offset") !== String(seen.size)) {
      throw unavailable();
    }
    for (const [key, value] of link.searchParams) {
      if (key !== "offset" && value !== url.searchParams.get(key)) {
        throw unavailable();
      }
    }
    // Rebuild locally to retain the stage filter and sparse field selection.
    url.searchParams.set("offset", String(seen.size));
  }
  throw unavailable();
}

function workflowRecord(row) {
  if (row?.type !== "Workflow" || !validWorkflowId(row.id) ||
      typeof row.attributes?.name !== "string" || !row.attributes.name.trim() ||
      row.attributes.archived_at !== null) throw unavailable();
  return {id: row.id, name: row.attributes.name.trim()};
}

export async function listWorkflowOptions(fetchPage) {
  const url = endpoint("", {"filter": "not_archived",
    "fields[Workflow]": "name,archived_at"});
  const workflows = [];
  for await (const row of collection(fetchPage, url)) {
    workflows.push(workflowRecord(row));
  }
  return workflows.sort((a, b) => a.name.localeCompare(b.name));
}

export async function readWorkflowOption(fetchPage, id) {
  if (!validWorkflowId(id)) {
    throw new ReportingError(400, "reporting-workflow-invalid",
        "Choose a Planning Center workflow.");
  }
  const result = await request(fetchPage,
      endpoint("/" + id, {"fields[Workflow]": "name,archived_at"}));
  const workflow = workflowRecord(result?.data);
  if (workflow.id !== id) throw unavailable();
  return workflow;
}

export async function* readWorkflowStage(fetchPage, id, stage, fields) {
  if (!validWorkflowId(id)) throw unavailable();
  const url = endpoint("/" + id + "/cards", {
    "where[stage]": stage,
    "fields[WorkflowCard]": ["stage", ...fields].join(","),
  });
  for await (const card of collection(fetchPage, url)) {
    if (card.type !== "WorkflowCard" || card.attributes?.stage !== stage) {
      throw unavailable();
    }
    yield card;
  }
}
