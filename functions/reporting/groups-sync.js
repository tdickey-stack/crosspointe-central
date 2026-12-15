/* eslint-disable require-jsdoc */

import {recordGroupJoins} from "./group-joins.js";
import {createHash} from "node:crypto";
import {currentReportingDate} from "./calendar.js";
import {createReportingStore} from "./store.js";

const apiOrigin = "https://api.planningcenteronline.com";
const pageSize = 100;
const maxPages = 100;
const numericId = /^[1-9]\d*$/;
const isoTimestamp =
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/;
const groupFields = {
  // Planning Center resolves the archive-visible Unique Groups type to its
  // canonical ID when the type is included in the group response.
  "include": "group_type",
  "fields[Group]": "archived_at,memberships_count,group_type",
  "fields[GroupType]": "name",
};
const groupListingFields = {...groupFields, "where[archive_status]": "include"};
const typeFields = {"fields[GroupType]": "name"};
const categoryIds = new Map([
  ["small groups", "groups-type-small"],
  ["campus studies", "groups-type-campus"],
  ["community groups", "groups-type-community"],
  ["support groups", "groups-type-support"],
  ["unique groups", "groups-type-unique"],
]);
const smallGroupCategory = "groups-type-small";
const lookbackWeeks = 3;
const requestConcurrency = 5;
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
    (numericId.test(record.id) ||
      (type === "GroupType" && record.id === "unique"));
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

function timestamp(value) {
  return typeof value === "string" && isoTimestamp.test(value) ?
    Date.parse(value) : NaN;
}

function relationshipId(record, field, type) {
  const resource = record.relationships?.[field]?.data;
  if (resource === null) return null;
  if (!matchesResource(resource, type)) {
    throw new Error(`Planning Center returned an invalid ${field} link.`);
  }
  return resource.id;
}

function recordGroup(groups, group, expectedTypeId) {
  const archivedAt = group.attributes?.archived_at;
  const archived = archivedAt === null ? null : timestamp(archivedAt);
  const size = archived === null ? group.attributes?.memberships_count : null;
  if ((archived === null && (!Number.isSafeInteger(size) || size < 0)) ||
      Number.isNaN(archived)) {
    throw new Error("Planning Center returned an invalid group roster count.");
  }
  const typeId = relationshipId(group, "group_type", "GroupType");
  if (expectedTypeId && typeId !== expectedTypeId) {
    throw new Error("Planning Center returned an unexpected group type.");
  }
  const previous = groups.get(group.id);
  if (previous && (previous.size !== size || previous.archived !== archived ||
      previous.typeId !== typeId)) {
    throw new Error("A Planning Center group changed during the roster sync.");
  }
  groups.set(group.id, {id: group.id, size, typeId, archived});
}

function recordCategory(categories, groupType) {
  const name = groupType.attributes?.name;
  if (typeof name !== "string" || !name.trim()) {
    throw new Error("Planning Center returned an invalid group type name.");
  }
  const key = name.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  categories.set(groupType.id, categoryIds.get(key) || null);
}

async function readScope(fetchPage, groupIds, groupTypeIds, churchwide) {
  const groups = new Map();
  const categories = new Map();
  if (churchwide) {
    const url = planningCenterUrl("groups", groupListingFields);
    for (const group of await readCollection(fetchPage, url, "Group")) {
      recordGroup(groups, group);
    }
    const urlTypes = planningCenterUrl("group_types", typeFields);
    const groupTypes = await readCollection(fetchPage, urlTypes, "GroupType");
    for (const groupType of groupTypes) {
      recordCategory(categories, groupType);
    }
    if ([...groups.values()].some(({typeId}) =>
      typeId !== null && !categories.has(typeId))) {
      throw new Error("Planning Center returned a group without a known type.");
    }
  } else {
    for (const id of groupIds) {
      const group = await readResource(fetchPage, `groups/${id}`,
          groupFields, "Group", id);
      recordGroup(groups, group);
    }
    for (const id of groupTypeIds) {
      recordCategory(categories, await readResource(fetchPage,
          `group_types/${id}`, typeFields, "GroupType", id));
      const url = planningCenterUrl(`group_types/${id}/groups`,
          groupListingFields);
      for (const group of await readCollection(fetchPage, url, "Group")) {
        recordGroup(groups, group, id);
      }
    }
    const additionalTypes = new Set([...groups.values()].map((group) =>
      group.typeId).filter((id) => id && !categories.has(id)));
    for (const id of additionalTypes) {
      recordCategory(categories, await readResource(fetchPage,
          `group_types/${id}`, typeFields, "GroupType", id));
    }
  }
  for (const group of groups.values()) {
    group.category = categories.get(group.typeId) || null;
  }
  const recognized = new Set([...categories.values()].filter(Boolean));
  return {groups, categories: recognized};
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
  if (expectedSize !== null && people.size !== expectedSize) {
    throw new Error("Planning Center Groups returned an incomplete roster.");
  }
  return people;
}

async function readRosters(fetchPage, {groups, categories}) {
  const active = [...groups.values()].filter(({archived}) => archived === null);
  const people = new Set();
  const smallGroupPeople = new Set();
  let memberships = 0;
  let smallMemberships = 0;
  const values = Object.fromEntries([...categories].map((id) => [id, 0]));
  for (let start = 0; start < active.length; start += requestConcurrency) {
    const batch = active.slice(start, start + requestConcurrency);
    const rosters = await Promise.all(batch.map(({id, size}) =>
      readRoster(fetchPage, id, size)));
    for (const [index, {category}] of batch.entries()) {
      const roster = rosters[index];
      memberships += roster.size;
      for (const person of roster) people.add(person);
      if (category) values[category]++;
      if (category === smallGroupCategory) {
        smallMemberships += roster.size;
        for (const person of roster) smallGroupPeople.add(person);
      }
    }
  }
  if (categories.has(smallGroupCategory)) {
    values["groups-small-members"] = smallGroupPeople.size;
    values["groups-small-memberships"] = smallMemberships;
  }
  return {people, members: people.size, memberships,
    activeGroups: active.length, values};
}

function shiftDays(date, days) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}

function weekEnding(date) {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  return shiftDays(date, 6 - weekday);
}

async function readEvents(fetchPage, groups, start, date, now, churchwide) {
  // Bracket the Chicago dates in UTC, then apply the precise local boundaries
  // below so an organization's time zone setting cannot shift a meeting week.
  const earliest = new Date(`${start}T00:00:00Z`);
  const latest = new Date(`${shiftDays(date, 2)}T00:00:00Z`);
  const url = planningCenterUrl("events", {
    "where[starts_at][gte]": earliest.toISOString(),
    "where[starts_at][lt]": latest.toISOString(),
    "fields[Event]": "starts_at,canceled,visitors_count,group," +
      "attendance_submitter",
    "order": "starts_at",
  });
  const meetings = [];
  for (const event of await readCollection(fetchPage, url, "Event")) {
    const groupId = relationshipId(event, "group", "Group");
    if (!groupId || (churchwide && !groups.has(groupId))) {
      throw new Error("Planning Center returned an event without a group.");
    }
    const group = groups.get(groupId);
    if (!group) continue;
    const startsAt = timestamp(event.attributes?.starts_at);
    const canceled = event.attributes?.canceled;
    if (!Number.isFinite(startsAt) || typeof canceled !== "boolean" ||
        startsAt < earliest.getTime() || startsAt >= latest.getTime()) {
      throw new Error("Planning Center returned an invalid group event.");
    }
    const localDate = currentReportingDate(new Date(startsAt));
    if (canceled || localDate < start || startsAt > now.getTime() ||
        (group.archived !== null && startsAt >= group.archived)) continue;

    meetings.push({id: event.id, localDate, category: group.category,
      visitors: event.attributes.visitors_count,
      submitted: event.relationships?.attendance_submitter == null ? false :
        relationshipId(event, "attendance_submitter", "Person") !== null,
    });
  }
  return meetings;
}

async function readAttendance(fetchPage, meeting) {
  const {id, visitors, submitted} = meeting;
  if (visitors !== null && (!Number.isSafeInteger(visitors) || visitors < 0)) {
    throw new Error("Planning Center returned an invalid group visitor count.");
  }
  const url = planningCenterUrl(`events/${id}/attendances`, {
    "fields[Attendance]": "attended,event,person",
  });
  const people = new Set();
  const present = [];
  const records = [...await readCollection(fetchPage, url, "Attendance")];
  for (const row of records) {
    const attended = row.attributes?.attended;
    const personId = relationshipId(row, "person", "Person");
    // Some responses omit the parent link on this event-scoped endpoint.
    const parent = row.relationships?.event ?
      relationshipId(row, "event", "Event") : id;
    if (parent !== id ||
        typeof attended !== "boolean" || (attended && !personId) ||
        (personId && people.has(personId))) {
      throw new Error("Planning Center returned invalid group attendance.");
    }
    if (personId) people.add(personId);
    if (attended) present.push(personId);
  }
  return {present, visits: present.length + (visitors ?? 0),
    reported: submitted || records.length > 0 || visitors !== null};
}

async function summarizeMeetings(meetings, attendance) {
  const people = new Set();
  let visits = 0;
  let reported = 0;
  for (let start = 0; start < meetings.length; start += requestConcurrency) {
    const batch = meetings.slice(start, start + requestConcurrency);
    // Wait for the whole batch so a rejected request cannot overlap a retry.
    const results = await Promise.allSettled(batch.map(attendance));
    for (const result of results) {
      if (result.status === "rejected") throw result.reason;
      const reading = result.value;
      visits += reading.visits;
      if (reading.reported) reported++;
      for (const personId of reading.present) people.add(personId);
    }
  }
  return {attendees: people.size, visits, reported, eligible: meetings.length};
}

export async function syncGroupsReporting({firestore, fetchPage, groupIds,
  groupTypeIds, trackJoins = false, now = new Date()} = {}) {
  const groups = String(groupIds ?? "").trim();
  const types = String(groupTypeIds ?? "").trim();
  const churchwide = !groups && !types;
  const includedGroups = groups ?
    parseIds(groups, "REPORTING_PCO_GROUP_IDS") : [];
  const includedTypes = types ?
    parseIds(types, "REPORTING_PCO_GROUP_TYPE_IDS") : [];
  const scopeKey = createHash("sha256").update(JSON.stringify(churchwide ?
    {groups: "all"} : {
      groups: [...includedGroups].sort(), types: [...includedTypes].sort(),
    })).digest("hex");
  const scope = await readScope(fetchPage, includedGroups, includedTypes,
      churchwide);
  const {people, ...snapshot} = await readRosters(fetchPage, scope);
  const date = currentReportingDate(now);
  const store = createReportingStore(firestore);
  const snapshotInput = {date, scopeKey, ...snapshot};
  const observations = await store.saveGroupsSnapshot(snapshotInput);

  let joinFailure;
  if (trackJoins && observations.find((o) =>
    o.metricId === "group-members")?.status !== "preserved") {
    try {
      const added = await recordGroupJoins({firestore, scopeKey, date, people,
        loadFormer: async () => {
          const former = [];
          for (const group of scope.groups.values()) {
            if (group.archived !== null) {
              former.push(...await readRoster(fetchPage, group.id, null));
            }
          }
          return former;
        }});
      if (added !== null) {
        observations.push(...await store.saveGroupJoins({date, scopeKey,
          values: {"group-new-members": added}}));
      }
    } catch (error) {
      // A failed baseline must not prevent the existing attendance collection.
      joinFailure = error;
    }
  }
  const currentWeekEnd = weekEnding(date);
  const weekDates = Array.from({length: lookbackWeeks}, (_, i) =>
    shiftDays(currentWeekEnd, -7 * (i + 1)));
  const firstWeekStart = shiftDays(weekDates.at(-1), -6);
  const smallGroups = scope.categories.has(smallGroupCategory);
  const smallGroupsStart = shiftDays(date, -89);
  const start = smallGroups && smallGroupsStart < firstWeekStart ?
    smallGroupsStart : firstWeekStart;
  const meetings = await readEvents(fetchPage, scope.groups, start, date, now,
      churchwide);
  const readings = new Map();
  const attendance = (meeting) => {
    if (!readings.has(meeting.id)) {
      readings.set(meeting.id, readAttendance(fetchPage, meeting));
    }
    return readings.get(meeting.id);
  };

  const weeks = [];
  const failures = [];
  for (const end of weekDates) {
    try {
      const reading = await summarizeMeetings(meetings.filter(({localDate}) =>
        weekEnding(localDate) === end), attendance);
      const values = {"groups-meetings-eligible": reading.eligible,
        "groups-meetings-reported": reading.reported,
        "group-attendance": reading.reported > 0 ? reading.visits : null};
      const written = await store.saveGroupsWeek({date: end, scopeKey, values});
      weeks.push({date: end, observations: written});
    } catch (error) {
      failures.push(error);
    }
  }
  if (smallGroups) {
    try {
      const reading = await summarizeMeetings(meetings.filter((meeting) =>
        meeting.category === smallGroupCategory &&
        meeting.localDate >= smallGroupsStart), attendance);
      const values = {
        "groups-small-attendees-90d":
          reading.reported ? reading.attendees : null,
        "groups-small-visits-90d": reading.reported ? reading.visits : null,
      };
      const written = await store.saveGroupsSnapshot({
        ...snapshotInput, values,
      });
      observations.push(...written.filter(({metricId}) =>
        Object.hasOwn(values, metricId)));
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length) throw failures[0];
  if (joinFailure) throw joinFailure;
  return {status: "synced", date, observations, weeks};
}
