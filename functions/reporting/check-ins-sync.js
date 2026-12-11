/* eslint-disable require-jsdoc */

import {createHash} from "node:crypto";
import {currentReportingDate} from "./calendar.js";
import {createReportingStore} from "./store.js";

// Kingdom Kids Sunday Morning, with Nursery, Preschool, and grades 1–6.
// The two volunteer rooms and the children's classroom folders are excluded.
const defaultEventId = "505265";
const defaultLocationIds = "1046102,1046111,1046115,1046116,1046117,1046118," +
  "1046125,1046128,1046129,1046130,1046131,1046132";
const apiOrigin = "https://api.planningcenteronline.com";
const numericId = /^[1-9]\d*$/;
const timestamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/;
const pageSize = 100;
const maxPages = 100;
const incomplete = "Planning Center Check-Ins returned incomplete data.";

function scope(eventId, locationIds, lookbackWeeks) {
  const event = String(eventId ?? "").trim() || defaultEventId;
  if (!numericId.test(event)) {
    throw new Error("REPORTING_PCO_CHILDREN_CHECK_INS_EVENT_ID must be a " +
      "positive numeric ID.");
  }
  const locations = String(locationIds ?? "").trim() ||
    (event === defaultEventId ? defaultLocationIds : "");
  const ids = locations.split(",").map((id) => id.trim());
  if (ids.some((id) => !numericId.test(id))) {
    throw new Error("REPORTING_PCO_CHILDREN_CHECK_INS_LOCATION_IDS needs " +
      "comma-separated positive numeric IDs for the event's child rooms.");
  }
  const weeks = String(lookbackWeeks ?? "").trim() || "3";
  if (!/^[1-8]$/.test(weeks)) {
    throw new Error("REPORTING_PCO_CHILDREN_CHECK_INS_LOOKBACK_WEEKS " +
      "must be 1 to 8.");
  }
  return {event, locations: new Set(ids), weeks: Number(weeks)};
}

function completeSundays(now, weeks) {
  const date = new Date(currentReportingDate(now) + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() || 7));
  const sundays = [];
  for (let week = 0; week < weeks; week++) {
    sundays.push(date.toISOString().slice(0, 10));
    date.setUTCDate(date.getUTCDate() - 7);
  }
  return sundays;
}

function endpoint(path, query = {}) {
  const url = new URL("/check-ins/v2/" + path, apiOrigin);
  url.search = new URLSearchParams(query).toString();
  return url;
}

async function request(fetchPage, url) {
  try {
    return await fetchPage(url.href);
  } catch (error) {
    // The shared fetcher already retries transient failures and includes the
    // upstream body in its errors. Only surface its HTTP status here.
    const status = Number.isInteger(error?.status) ? ` (${error.status})` : "";
    throw new Error(`Planning Center Check-Ins request failed${status}.`);
  }
}

function isResource(record, type) {
  return record?.type === type && typeof record.id === "string" &&
    numericId.test(record.id);
}

function assertNextPage(next, url, offset) {
  const href = typeof next === "string" ? next : next?.href;
  const error = "Planning Center Check-Ins returned an invalid page link.";
  if (typeof href !== "string" || !href) throw new Error(error);
  let link;
  try {
    link = new URL(href, url);
  } catch {
    throw new Error(error);
  }
  const offsets = link.searchParams.getAll("offset");
  if (link.origin !== apiOrigin || link.pathname !== url.pathname ||
      link.username || link.password || link.hash || offsets.length !== 1 ||
      offsets[0] !== String(offset)) throw new Error(error);
  for (const [key, value] of link.searchParams) {
    if (key !== "offset" && (link.searchParams.getAll(key).length !== 1 ||
      value !== url.searchParams.get(key))) throw new Error(error);
  }
}

async function* pages(fetchPage, url, type) {
  url.searchParams.set("per_page", String(pageSize));
  const seen = new Set();
  let total;
  for (let index = 0; index < maxPages; index++) {
    const page = await request(fetchPage, url);
    const expected = page?.meta?.total_count;
    if (!Array.isArray(page?.data) || page.data.length > pageSize ||
        page.meta?.count !== page.data.length ||
        !Number.isSafeInteger(expected) || expected < 0 ||
        (total !== undefined && total !== expected)) {
      throw new Error(incomplete);
    }
    total = expected;
    for (const record of page.data) {
      if (!isResource(record, type) || seen.has(record.id)) {
        throw new Error(incomplete);
      }
      seen.add(record.id);
    }
    const next = page.links?.next;
    if (seen.size === total && next == null) {
      yield page;
      return;
    }
    if (!page.data.length || seen.size >= total || next == null) {
      throw new Error(incomplete);
    }
    assertNextPage(next, url, seen.size);
    yield page;
    // Keep filters and field selection when a next link omits them.
    url.searchParams.set("offset", String(seen.size));
  }
  throw new Error("Planning Center Check-Ins exceeded the page limit.");
}

function locationKinds(records) {
  const kinds = new Map();
  for (const location of records) {
    const kind = location?.attributes?.kind;
    if (!isResource(location, "Location") || kinds.has(location.id) ||
        !["Location", "Folder"].includes(kind)) throw new Error(incomplete);
    kinds.set(location.id, kind);
  }
  return kinds;
}

async function confirmScope(fetchPage, event, locations) {
  const path = "events/" + event;
  const response = await request(fetchPage, endpoint(path, {
    "fields[Event]": "archived_at",
  }));
  if (!isResource(response?.data, "Event") || response.data.id !== event ||
      response.data.attributes?.archived_at !== null) {
    throw new Error("Planning Center did not confirm the Check-Ins event.");
  }
  const rooms = new Map();
  const url = endpoint(path + "/locations", {"fields[Location]": "kind"});
  for await (const {data} of pages(fetchPage, url, "Location")) {
    for (const [id, kind] of locationKinds(data)) rooms.set(id, kind);
  }
  for (const id of locations) {
    if (rooms.get(id) !== "Location") {
      throw new Error("Planning Center did not confirm the child rooms.");
    }
  }
  return rooms;
}

function readCounts(record) {
  const {regular_count: regular, guest_count: guest} = record.attributes || {};
  if (![regular, guest].every((count) =>
    Number.isSafeInteger(count) && count >= 0)) throw new Error(incomplete);
  return {regular, guest};
}

function addCounts(total, counts) {
  total.regular += counts.regular;
  total.guest += counts.guest;
}

function confirmCounts(total, expected) {
  if (total.regular !== expected.regular || total.guest !== expected.guest) {
    throw new Error("Planning Center Check-Ins counts did not reconcile.");
  }
}

function sessionDate(record) {
  const startsAt = record.attributes?.starts_at;
  if (typeof startsAt !== "string" || !timestamp.test(startsAt) ||
      !Number.isFinite(Date.parse(startsAt))) throw new Error(incomplete);
  return currentReportingDate(new Date(startsAt));
}

function includedSessions(page, event, dates) {
  const periods = new Map();
  const linkedParents = new Map();
  for (const period of page.data) {
    const linkedEvent = period.relationships?.event?.data;
    if (!isResource(linkedEvent, "Event") || linkedEvent.id !== event) {
      throw new Error(incomplete);
    }
    const links = period.relationships?.event_times?.data;
    if (links !== undefined && !Array.isArray(links)) {
      throw new Error(incomplete);
    }
    for (const time of links ?? []) {
      if (!isResource(time, "EventTime") || linkedParents.has(time.id)) {
        throw new Error(incomplete);
      }
      linkedParents.set(time.id, period.id);
    }
    periods.set(period.id, {period, links, times: []});
  }
  if (page.included != null && !Array.isArray(page.included)) {
    throw new Error(incomplete);
  }
  const seen = new Set();
  for (const time of page.included ?? []) {
    const period = time?.relationships?.event_period?.data;
    const linkedEvent = time?.relationships?.event?.data;
    const forwardParent = linkedParents.get(time?.id);
    const parent = periods.get(period?.id ?? forwardParent);
    if (!isResource(time, "EventTime") || seen.has(time.id) ||
        !parent ||
        (period !== undefined && !isResource(period, "EventPeriod")) ||
        (linkedEvent !== undefined && (!isResource(linkedEvent, "Event") ||
          linkedEvent.id !== event)) ||
        (parent.links && forwardParent !== parent.period.id)) {
      throw new Error(incomplete);
    }
    seen.add(time.id);
    parent.times.push({time, date: sessionDate(time)});
  }
  const sundayTimes = [];
  for (const {period, links, times} of periods.values()) {
    if (links && links.length !== times.length) throw new Error(incomplete);
    const relevant = times.filter(({date}) => dates.has(date));
    if (!links && (relevant.length || dates.has(sessionDate(period)))) {
      if (!times.length) throw new Error(incomplete);
      const total = {regular: 0, guest: 0};
      for (const {time} of times) addCounts(total, readCounts(time));
      const minimum = readCounts(period);
      // One CheckIn can belong to multiple service times. A period count is
      // only a lower bound when the API does not include forward linkages.
      if (total.regular < minimum.regular || total.guest < minimum.guest) {
        throw new Error("Planning Center Check-Ins counts did not reconcile.");
      }
    }
    sundayTimes.push(...relevant);
  }
  return sundayTimes;
}

async function childSessionCount(fetchPage, time, selectedRooms, liveRooms) {
  const url = endpoint(`event_times/${time.id}/location_event_times`, {
    "include": "location",
    "fields[Location]": "kind",
    "fields[LocationEventTime]": "regular_count,guest_count,location",
  });
  const roomIds = new Set();
  const total = {regular: 0, guest: 0};
  const children = {regular: 0, guest: 0};
  for await (const page of pages(fetchPage, url, "LocationEventTime")) {
    const kinds = locationKinds(page.included ?? []);
    for (const record of page.data) {
      const location = record.relationships?.location?.data;
      const kind = kinds.get(location?.id) ?? liveRooms.get(location?.id);
      if (!isResource(location, "Location") || !kind ||
          roomIds.has(location.id) ||
          (selectedRooms.has(location.id) && kind !== "Location")) {
        throw new Error(incomplete);
      }
      roomIds.add(location.id);
      // Folder counts can roll up their children. Sum each leaf room once.
      if (kind === "Folder") continue;
      const counts = readCounts(record);
      addCounts(total, counts);
      if (selectedRooms.has(location.id)) addCounts(children, counts);
    }
  }
  // A closed or unused room may have no row. Account for every attendee
  // against the session total before treating any absent room as empty.
  confirmCounts(total, readCounts(time));
  return children.regular + children.guest;
}

export async function syncChildrenCheckIns({firestore, fetchPage, eventId,
  locationIds, lookbackWeeks, now = new Date()} = {}) {
  const {event, locations, weeks} = scope(eventId, locationIds, lookbackWeeks);
  const sundays = completeSundays(now, weeks);
  const scopeKey = createHash("sha256").update(JSON.stringify({
    event, locations: [...locations].sort(),
  })).digest("hex");
  const liveRooms = await confirmScope(fetchPage, event, locations);
  const oldestUtcDate = sundays.at(-1) + "T00:00:00Z";
  const url = endpoint(`events/${event}/event_periods`, {
    "include": "event_times",
    // Include periods that started earlier but have a Sunday session.
    "where[ends_at][gte]": oldestUtcDate,
    "where[starts_at][lt]": new Date(now).toISOString(),
    "fields[EventPeriod]":
      "starts_at,regular_count,guest_count,event,event_times",
    "fields[EventTime]":
      "starts_at,regular_count,guest_count,event,event_period",
  });
  const values = new Map();
  const dates = new Set(sundays);
  const seenTimes = new Set();
  for await (const page of pages(fetchPage, url, "EventPeriod")) {
    for (const {time, date} of includedSessions(page, event, dates)) {
      if (seenTimes.has(time.id)) throw new Error(incomplete);
      seenTimes.add(time.id);
      const value = (values.get(date) ?? 0) +
        await childSessionCount(fetchPage, time, locations, liveRooms);
      if (!Number.isSafeInteger(value)) throw new Error(incomplete);
      values.set(date, value);
    }
  }

  const store = createReportingStore(firestore);
  const saved = [];
  for (const date of sundays) {
    const status = values.has(date) ? await store.saveChildrenCheckIns({
      date, value: values.get(date), scopeKey,
    }) : "missing";
    saved.push({date, status});
  }
  return {status: "synced", weeks: saved};
}
