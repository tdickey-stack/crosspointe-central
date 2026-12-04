/* eslint-disable require-jsdoc */

import {createHash} from "node:crypto";
import {createReportingStore} from "./store.js";

const apiOrigin = "https://api.planningcenteronline.com";
const pageSize = 100;
const maxPages = 100;
const numericId = /^[1-9]\d*$/;
const churchDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago", year: "numeric", month: "2-digit",
  day: "2-digit",
});
const incompleteCollection =
  "Planning Center Groups returned an incomplete collection.";

function parseIds(value, envName) {
  const ids = value.split(",").map((id) => id.trim());
  if (ids.some((id) => !numericId.test(id))) {
    throw new Error(`${envName} needs comma-separated positive numeric IDs.`);
  }
  return [...new Set(ids)];
}

function matchesResource(record, type) {
  return record?.type === type && typeof record.id === "string" &&
    numericId.test(record.id);
}

function planningCenterUrl(path, params) {
  const url = new URL(`/groups/v2/${path}`, apiOrigin);
  url.search = new URLSearchParams(params).toString();
  return url;
}

async function request(fetchPage, url) {
  try {
    return await fetchPage(url.href);
  } catch (error) {
    // The shared HTTP helper includes the upstream body in thrown errors.
    const status = Number.isInteger(error?.status) ? ` (${error.status})` : "";
    throw new Error(`Planning Center Groups request failed${status}.`);
  }
}

function validateNextPage(next, initialUrl, offset) {
  const href = typeof next === "string" ? next : next?.href;
  const invalid = "Planning Center Groups returned an invalid page link.";
  if (typeof href !== "string" || !href) throw new Error(invalid);
  let url;
  try {
    url = new URL(href, initialUrl);
  } catch {
    throw new Error(invalid);
  }
  const offsets = url.searchParams.getAll("offset");
  if (url.origin !== apiOrigin || url.pathname !== initialUrl.pathname ||
      url.username || url.password || url.hash || offsets.length !== 1 ||
      offsets[0] !== String(offset)) throw new Error(invalid);
  for (const key of url.searchParams.keys()) {
    if (key === "offset") continue;
    const values = url.searchParams.getAll(key);
    if (values.length !== 1 || values[0] !== initialUrl.searchParams.get(key)) {
      throw new Error(invalid);
    }
  }
}

async function readCollection(fetchPage, initialUrl, type) {
  initialUrl.searchParams.set("per_page", String(pageSize));
  const url = new URL(initialUrl);
  const records = new Map();
  let total;
  for (let pageNumber = 0; pageNumber < maxPages; pageNumber++) {
    const page = await request(fetchPage, url);
    const count = page?.meta?.total_count;
    if (!Array.isArray(page?.data) || page.data.length > pageSize ||
        page.meta?.count !== page.data.length || !Number.isSafeInteger(count) ||
        count < 0 || (total !== undefined && count !== total)) {
      throw new Error(incompleteCollection);
    }
    total = count;
    for (const record of page.data) {
      if (!matchesResource(record, type) || records.has(record.id)) {
        throw new Error("Planning Center Groups returned an invalid record.");
      }
      records.set(record.id, record);
    }
    const next = page.links?.next;
    if (records.size === total && next == null) return records.values();
    if (!page.data.length || records.size >= total || next == null) {
      throw new Error(incompleteCollection);
    }
    validateNextPage(next, initialUrl, records.size);
    // Keep the original fields and filters even if the link omits them.
    url.searchParams.set("offset", String(records.size));
  }
  throw new Error("Planning Center Groups exceeded the page limit.");
}

async function readResource(fetchPage, path, params, type, id) {
  const url = planningCenterUrl(path, params);
  const {data} = (await request(fetchPage, url)) || {};
  if (!matchesResource(data, type) || data.id !== id) {
    throw new Error("Planning Center did not return the configured resource.");
  }
  return data;
}

function recordGroup(groups, group) {
  const archivedAt = group.attributes?.archived_at;
  const archived = typeof archivedAt === "string" &&
    /^\d{4}-\d{2}-\d{2}T/.test(archivedAt) &&
    Number.isFinite(Date.parse(archivedAt));
  const size = archived ? null : group.attributes?.memberships_count;
  if (!archived && (archivedAt !== null || !Number.isSafeInteger(size) ||
      size < 0)) {
    throw new Error("Planning Center returned an invalid group roster count.");
  }
  if (groups.has(group.id) && groups.get(group.id) !== size) {
    throw new Error("A Planning Center group changed during the roster sync.");
  }
  groups.set(group.id, size);
}

async function listActiveGroups(fetchPage, groupIds, groupTypeIds) {
  const groups = new Map();
  for (const id of groupIds) {
    const group = await readResource(fetchPage, `groups/${id}`, {
      "fields[Group]": "archived_at,memberships_count",
    }, "Group", id);
    recordGroup(groups, group);
  }
  for (const id of groupTypeIds) {
    await readResource(fetchPage, `group_types/${id}`, {
      "fields[GroupType]": "name",
    }, "GroupType", id);
    const url = planningCenterUrl(`group_types/${id}/groups`, {
      "where[archive_status]": "include",
      "fields[Group]": "archived_at,memberships_count,group_type",
    });
    for (const group of await readCollection(fetchPage, url, "Group")) {
      const groupType = group.relationships?.group_type?.data;
      if (!matchesResource(groupType, "GroupType") || groupType.id !== id) {
        throw new Error("Planning Center returned an unexpected group type.");
      }
      recordGroup(groups, group);
    }
  }
  return [...groups].filter(([, size]) => size !== null);
}

async function readRoster(fetchPage, groupId, expectedSize) {
  const url = planningCenterUrl(`groups/${groupId}/memberships`, {
    "fields[Membership]": "role,group,person",
  });
  const people = new Set();
  for (const membership of await readCollection(fetchPage, url, "Membership")) {
    const group = membership.relationships?.group?.data;
    const person = membership.relationships?.person?.data;
    if (!matchesResource(group, "Group") || group.id !== groupId ||
        !matchesResource(person, "Person") ||
        !["member", "leader"].includes(membership.attributes?.role) ||
        people.has(person.id)) {
      throw new Error("Planning Center returned an invalid group membership.");
    }
    people.add(person.id);
  }
  if (people.size !== expectedSize) {
    throw new Error("Planning Center Groups returned an incomplete roster.");
  }
  return people;
}

export async function syncGroupsReporting({firestore, fetchPage, groupIds,
  groupTypeIds, now = new Date()} = {}) {
  const groups = String(groupIds ?? "").trim();
  const types = String(groupTypeIds ?? "").trim();
  if (!groups && !types) return {status: "disabled"};
  const includedGroups = groups ?
    parseIds(groups, "REPORTING_PCO_GROUP_IDS") : [];
  const includedTypes = types ?
    parseIds(types, "REPORTING_PCO_GROUP_TYPE_IDS") : [];
  const scopeKey = createHash("sha256").update(JSON.stringify({
    groups: [...includedGroups].sort(), types: [...includedTypes].sort(),
  })).digest("hex");
  const activeGroups = await listActiveGroups(fetchPage, includedGroups,
      includedTypes);
  const people = new Set();
  let memberships = 0;
  for (const [groupId, expectedSize] of activeGroups) {
    const roster = await readRoster(fetchPage, groupId, expectedSize);
    memberships += roster.size;
    for (const person of roster) people.add(person);
  }
  const {year, month, day} = Object.fromEntries(churchDate.formatToParts(now)
      .map(({type, value}) => [type, value]));
  const date = `${year}-${month}-${day}`;
  const store = createReportingStore(firestore);
  const observations = await store.saveGroupsSnapshot({
    date, scopeKey, members: people.size, memberships,
    activeGroups: activeGroups.length,
  });
  return {status: "synced", date, observations};
}
