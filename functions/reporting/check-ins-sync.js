/* eslint-disable require-jsdoc */

import {createHash} from "node:crypto";
import {currentReportingDate} from "./calendar.js";
import {createReportingStore} from "./store.js";

// Kingdom Kids Sunday Morning, with Nursery, Preschool, and grades 1–6.
// Child attendance uses classroom leaves. These ministry rooms also register
// volunteers using regular and guest check-ins.
const defaultEventId = "505265";
const defaultLocationIds = "1046102,1046111,1046115,1046116,1046117,1046118," +
  "1046125,1046128,1046129,1046130,1046131,1046132";
const defaultVolunteerLocationIds = "1046133,1046136";
// CSM Sunday Morning and CSM Wednesday Night use event-wide check-ins.
const studentEvents = new Map([
  ["sunday", {defaultId: "896600", weekday: 0}],
  ["wednesday", {defaultId: "675962", weekday: 3}],
]);
const apiOrigin = "https://api.planningcenteronline.com";
const numericId = /^[1-9]\d*$/;
const timestamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/;
const pageSize = 100;
const maxPages = 100;
const incomplete = "Planning Center Check-Ins returned incomplete data.";

function configuredEventId(eventId, defaultId, name) {
  const event = String(eventId ?? "").trim() || defaultId;
  if (!numericId.test(event)) {
    throw new Error(`${name} must be a positive numeric ID.`);
  }
  return event;
}

function configuredWeeks(lookbackWeeks, name) {
  const weeks = String(lookbackWeeks ?? "").trim() || "3";
  if (!/^[1-8]$/.test(weeks)) throw new Error(`${name} must be 1 to 8.`);
  return Number(weeks);
}

function childrenScope(eventId, locationIds, volunteerLocationIds,
    lookbackWeeks) {
  const event = configuredEventId(eventId, defaultEventId,
      "REPORTING_PCO_CHILDREN_CHECK_INS_EVENT_ID");
  const locations = String(locationIds ?? "").trim() ||
    (event === defaultEventId ? defaultLocationIds : "");
  const childRooms = new Set(locations.split(",").map((id) => id.trim()));
  if ([...childRooms].some((id) => !numericId.test(id))) {
    throw new Error("REPORTING_PCO_CHILDREN_CHECK_INS_LOCATION_IDS needs " +
      "comma-separated positive numeric IDs for the event's child rooms.");
  }
  const volunteers = String(volunteerLocationIds ?? "").trim() ||
    (event === defaultEventId ? defaultVolunteerLocationIds : "");
  const volunteerRooms = new Set(volunteers ?
    volunteers.split(",").map((id) => id.trim()) : []);
  if ([...volunteerRooms].some((id) => !numericId.test(id) ||
      childRooms.has(id))) {
    throw new Error("REPORTING_PCO_CHILDREN_CHECK_INS_VOLUNTEER_LOCATION_IDS " +
      "needs comma-separated positive numeric IDs outside the child rooms.");
  }
  const weeks = configuredWeeks(lookbackWeeks,
      "REPORTING_PCO_CHILDREN_CHECK_INS_LOOKBACK_WEEKS");
  return {event, childRooms, volunteerRooms, weeks};
}

function completedDates(now, weekday, weeks) {
  const date = new Date(currentReportingDate(now) + "T00:00:00Z");
  const daysBack = (date.getUTCDay() + 7 - weekday) % 7 || 7;
  date.setUTCDate(date.getUTCDate() - daysBack);
  const dates = [];
  for (let week = 0; week < weeks; week++) {
    dates.push(date.toISOString().slice(0, 10));
    date.setUTCDate(date.getUTCDate() - 7);
  }
  return dates;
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

async function* pages(fetchPage, url, type, pageLimit = maxPages) {
  url.searchParams.set("per_page", String(pageSize));
  const seen = new Set();
  let total;
  for (let index = 0; index < pageLimit; index++) {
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

async function confirmEvent(fetchPage, event) {
  const response = await request(fetchPage, endpoint(`events/${event}`, {
    "fields[Event]": "archived_at",
  }));
  if (!isResource(response?.data, "Event") || response.data.id !== event ||
      response.data.attributes?.archived_at !== null) {
    throw new Error("Planning Center did not confirm the Check-Ins event.");
  }
}

async function confirmRooms(fetchPage, event, childRooms, volunteerRooms) {
  const rooms = new Map();
  const url = endpoint(`events/${event}/locations`, {
    "fields[Location]": "kind",
  });
  for await (const {data} of pages(fetchPage, url, "Location")) {
    for (const [id, kind] of locationKinds(data)) rooms.set(id, kind);
  }
  for (const [label, ids] of [["child", childRooms],
    ["volunteer", volunteerRooms]]) {
    for (const id of ids) {
      if (rooms.get(id) !== "Location") {
        throw new Error(`Planning Center did not confirm the ${label} rooms.`);
      }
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

function readVolunteerCount(time) {
  const count = time.attributes?.volunteer_count;
  if (count === undefined) return null;
  if (!Number.isSafeInteger(count) || count < 0) throw new Error(incomplete);
  return count;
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
  const matchingTimes = [];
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
    matchingTimes.push(...relevant);
  }
  return matchingTimes;
}

async function childSessionCounts(fetchPage, time, childRooms, volunteerRooms,
    liveRooms) {
  const url = endpoint(`event_times/${time.id}/location_event_times`, {
    "include": "location",
    "fields[Location]": "kind",
    "fields[LocationEventTime]": "regular_count,guest_count,location",
  });
  const roomIds = new Set();
  const total = {regular: 0, guest: 0};
  let attendance = 0;
  let roomVolunteers = 0;
  for await (const page of pages(fetchPage, url, "LocationEventTime")) {
    const kinds = locationKinds(page.included ?? []);
    for (const record of page.data) {
      const location = record.relationships?.location?.data;
      const kind = kinds.get(location?.id) ?? liveRooms.get(location?.id);
      if (!isResource(location, "Location") || !kind ||
          roomIds.has(location.id) ||
          ((childRooms.has(location.id) || volunteerRooms.has(location.id)) &&
            kind !== "Location")) {
        throw new Error(incomplete);
      }
      roomIds.add(location.id);
      // Folder counts can roll up their children. Sum each leaf room once.
      if (kind === "Folder") continue;
      const counts = readCounts(record);
      addCounts(total, counts);
      if (childRooms.has(location.id)) {
        attendance += counts.regular + counts.guest;
      }
      if (volunteerRooms.has(location.id)) {
        roomVolunteers += counts.regular + counts.guest;
      }
    }
  }
  // A closed or unused room may have no row. Account for every attendee
  // against the session total before treating any absent room as empty.
  confirmCounts(total, readCounts(time));
  return {attendance, roomVolunteers};
}

async function collectCounts(fetchPage, event, reportDates, now, countSession) {
  const oldestUtcDate = reportDates.at(-1) + "T00:00:00Z";
  const url = endpoint(`events/${event}/event_periods`, {
    "include": "event_times",
    // A period may start before its session on a reporting date.
    "where[ends_at][gte]": oldestUtcDate,
    "where[starts_at][lt]": new Date(now).toISOString(),
    "fields[EventPeriod]":
      "starts_at,regular_count,guest_count,event,event_times",
    "fields[EventTime]":
      "starts_at,regular_count,guest_count,volunteer_count,event,event_period",
  });
  const values = new Map();
  const dates = new Set(reportDates);
  const seenTimes = new Set();
  for await (const page of pages(fetchPage, url, "EventPeriod")) {
    for (const {time, date} of includedSessions(page, event, dates)) {
      if (seenTimes.has(time.id)) throw new Error(incomplete);
      seenTimes.add(time.id);
      const previous = values.get(date) ?? {attendance: 0, volunteers: 0};
      const sessionVolunteers = readVolunteerCount(time);
      const session = await countSession(time);
      const attendance = previous.attendance + session.attendance;
      const volunteers = previous.volunteers === null ||
        sessionVolunteers === null ? null :
        previous.volunteers + sessionVolunteers + (session.roomVolunteers ?? 0);
      if (!Number.isSafeInteger(attendance) ||
          (volunteers !== null && !Number.isSafeInteger(volunteers))) {
        throw new Error(incomplete);
      }
      values.set(date, {attendance, volunteers});
    }
  }
  return values;
}

async function saveWeeks(dates, values, saveAttendance, saveVolunteers) {
  const weeks = [];
  for (const date of dates) {
    const counts = values.get(date);
    const status = counts ? await saveAttendance(date, counts.attendance) :
      "missing";
    const volunteerStatus = counts?.volunteers != null ?
      await saveVolunteers(date, counts.volunteers) : "missing";
    weeks.push({date, status, volunteerStatus});
  }
  return {status: "synced", weeks};
}

export async function syncChildrenCheckIns({firestore, fetchPage, eventId,
  locationIds, volunteerLocationIds, lookbackWeeks, now = new Date()} = {}) {
  const {event, childRooms, volunteerRooms, weeks} = childrenScope(eventId,
      locationIds, volunteerLocationIds, lookbackWeeks);
  const sundays = completedDates(now, 0, weeks);
  const volunteerMetricId = "children-volunteers";
  const scopeKey = createHash("sha256").update(JSON.stringify({
    event, locations: [...childRooms].sort(),
  })).digest("hex");
  const volunteerScopeKey = createHash("sha256").update(JSON.stringify({
    metricId: volunteerMetricId, event, locations: [...volunteerRooms].sort(),
  })).digest("hex");
  await confirmEvent(fetchPage, event);
  const liveRooms = await confirmRooms(fetchPage, event, childRooms,
      volunteerRooms);
  const values = await collectCounts(fetchPage, event, sundays, now,
      (time) => childSessionCounts(fetchPage, time, childRooms, volunteerRooms,
          liveRooms));

  const store = createReportingStore(firestore);
  return saveWeeks(sundays, values,
      (date, value) => store.saveChildrenCheckIns({date, value, scopeKey}),
      (date, value) => store.saveVolunteerCheckIns({
        metricId: volunteerMetricId, date, value, scopeKey: volunteerScopeKey,
        attendanceScopeKey: scopeKey,
      }));
}

export async function syncStudentCheckIns({firestore, fetchPage, day, eventId,
  lookbackWeeks, now = new Date()} = {}) {
  const settings = studentEvents.get(day);
  if (!settings) {
    throw new Error("Choose Sunday or Wednesday student check-ins.");
  }
  const event = configuredEventId(eventId, settings.defaultId,
      `REPORTING_PCO_STUDENTS_${day.toUpperCase()}_CHECK_INS_EVENT_ID`);
  const weeks = configuredWeeks(lookbackWeeks,
      "REPORTING_PCO_STUDENTS_CHECK_INS_LOOKBACK_WEEKS");
  const dates = completedDates(now, settings.weekday, weeks);
  const metricId = `students-${day}`;
  const volunteerMetricId = `${metricId}-volunteers`;
  const scopeKey = createHash("sha256").update(JSON.stringify({
    event, day,
  })).digest("hex");
  const volunteerScopeKey = createHash("sha256").update(JSON.stringify({
    metricId: volunteerMetricId, event, day,
  })).digest("hex");
  await confirmEvent(fetchPage, event);
  const values = await collectCounts(fetchPage, event, dates, now, (time) => {
    const {regular, guest} = readCounts(time);
    return {attendance: regular + guest};
  });

  const store = createReportingStore(firestore);
  return saveWeeks(dates, values,
      (date, value) => store.saveStudentCheckIns({
        metricId, date, value, scopeKey,
      }),
      (date, value) => store.saveVolunteerCheckIns({
        metricId: volunteerMetricId, date, value, scopeKey: volunteerScopeKey,
        attendanceScopeKey: scopeKey,
      }));
}

export {childrenScope, confirmEvent, confirmRooms, configuredEventId, endpoint,
  isResource, pages, sessionDate, studentEvents};
