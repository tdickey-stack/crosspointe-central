/* eslint-disable require-jsdoc */

import {currentReportingDate} from "./calendar.js";
import {childrenScope, confirmEvent, confirmRooms, configuredEventId, endpoint,
  isResource, pages, sessionDate, studentEvents} from "./check-ins-sync.js";
import {isReportingDate} from "./model.js";

const historyPageLimit = 2000;
const kinds = new Set(["regular", "guest", "volunteer"]);

function incomplete(detail) {
  return new Error(`Planning Center Check-Ins returned incomplete ${detail}.`);
}

function checkInKind(record) {
  const value = record.attributes?.kind;
  const kind = typeof value === "string" ? value.toLowerCase() : null;
  if (!kinds.has(kind)) throw incomplete("attendance categories");
  return kind;
}

function verifyLinkage(record, relationship, type, expectedIds) {
  const links = record.relationships?.[relationship]?.data;
  // Some compound documents only supply the reverse linkage.
  if (links === undefined) return;
  if (!Array.isArray(links) || links.length !== expectedIds.size ||
      new Set(links.map((link) => link?.id)).size !== links.length ||
      links.some((link) => !isResource(link, type) ||
        !expectedIds.has(link.id))) {
    throw incomplete("service or location linkages");
  }
}

function pageAssociations(page, event) {
  const eventTimes = new Map();
  const checkInTimes = new Map(page.data.map(({id}) => [id, []]));
  const seenCheckInTimes = new Set();
  if (page.included != null && !Array.isArray(page.included)) {
    throw incomplete("service and location data");
  }
  for (const resource of page.included ?? []) {
    if (isResource(resource, "EventTime")) {
      const eventLink = resource.relationships?.event?.data;
      const period = resource.relationships?.event_period?.data;
      const startsAt = resource.attributes?.starts_at;
      if (eventTimes.has(resource.id) || !isResource(eventLink, "Event") ||
          eventLink.id !== event || !isResource(period, "EventPeriod") ||
          typeof startsAt !== "string" ||
          !isReportingDate(startsAt.slice(0, 10))) {
        throw incomplete("event time data");
      }
      eventTimes.set(resource.id, {date: sessionDate(resource), period});
      continue;
    }
    const parent = resource?.relationships?.check_in?.data;
    if (!isResource(resource, "CheckInTime") ||
        !isResource(parent, "CheckIn") || !checkInTimes.has(parent.id) ||
        seenCheckInTimes.has(resource.id)) throw incomplete("check-in times");
    seenCheckInTimes.add(resource.id);
    checkInTimes.get(parent.id).push(resource);
  }
  return {eventTimes, checkInTimes};
}

function readDates(checkIn, times, eventTimes, childRooms, today) {
  const period = checkIn.relationships?.event_period?.data;
  if (!isResource(period, "EventPeriod") || !times.length) {
    throw incomplete("service linkages");
  }
  verifyLinkage(checkIn, "check_in_times", "CheckInTime",
      new Set(times.map(({id}) => id)));
  const dates = [];
  const eventTimeIds = new Set();
  for (const time of times) {
    const eventTime = time.relationships?.event_time?.data;
    const service = eventTimes.get(eventTime?.id);
    if (!isResource(eventTime, "EventTime") || !service ||
        service.period.id !== period.id) {
      throw incomplete("event time linkages");
    }
    eventTimeIds.add(eventTime.id);
    if (service.date >= today || checkInKind(time) === "volunteer") continue;
    if (childRooms) {
      const location = time.relationships?.location?.data;
      if (!isResource(location, "Location")) {
        throw incomplete("Kingdom Kids room linkages");
      }
      if (!childRooms.has(location.id)) continue;
    }
    dates.push(service.date);
  }
  verifyLinkage(checkIn, "event_times", "EventTime", eventTimeIds);
  return dates;
}

async function collectVisits(fetchPage, {event, childRooms, session}, today,
    visits, unlinkedCheckIns) {
  const url = endpoint(`events/${event}/check_ins`, {
    "include": "check_in_times,event_times",
    "order": "created_at",
    "fields[CheckIn]":
      "kind,one_time_guest,person,event_period,check_in_times,event_times",
    "fields[CheckInTime]": "kind,check_in,event_time,location",
    "fields[EventTime]": "starts_at,event,event_period",
  });
  for await (const page of pages(fetchPage, url, "CheckIn", historyPageLimit)) {
    const {eventTimes, checkInTimes} = pageAssociations(page, event);
    for (const checkIn of page.data) {
      if (checkInKind(checkIn) === "volunteer") continue;
      const oneTime = checkIn.attributes.one_time_guest;
      const person = checkIn.relationships?.person?.data;
      if (typeof oneTime !== "boolean") throw incomplete("guest categories");
      if (oneTime && person == null) continue;
      if (person !== null && !isResource(person, "Person")) {
        throw incomplete("person linkages");
      }
      const dates = readDates(checkIn, checkInTimes.get(checkIn.id), eventTimes,
          childRooms, today);
      // Check-Ins can retain records after the linked Person was deleted.
      if (person === null) {
        if (dates.length) unlinkedCheckIns[session]++;
        continue;
      }
      for (const date of dates) {
        visits.push({personId: person.id, date, session});
      }
    }
  }
}

export async function readMinistryVisits({fetchPage, now = new Date(),
  env = process.env} = {}) {
  const today = currentReportingDate(now);
  const children = childrenScope(env.REPORTING_PCO_CHILDREN_CHECK_INS_EVENT_ID,
      env.REPORTING_PCO_CHILDREN_CHECK_INS_LOCATION_IDS,
      env.REPORTING_PCO_CHILDREN_CHECK_INS_VOLUNTEER_LOCATION_IDS);
  const scopes = [{...children, session: "children"}];
  for (const [session, {defaultId}] of studentEvents) {
    const setting = `REPORTING_PCO_STUDENTS_${session.toUpperCase()}_` +
      "CHECK_INS_EVENT_ID";
    const event = configuredEventId(env[setting], defaultId, setting);
    scopes.push({event, session});
  }
  if (new Set(scopes.map(({event}) => event)).size !== scopes.length) {
    throw new Error("Choose distinct Planning Center Check-Ins events.");
  }
  const visits = [];
  const unlinkedCheckIns = {children: 0, sunday: 0, wednesday: 0};
  for (const scope of scopes) {
    await confirmEvent(fetchPage, scope.event);
    if (scope.childRooms) {
      await confirmRooms(fetchPage, scope.event, scope.childRooms,
          scope.volunteerRooms);
    }
    await collectVisits(fetchPage, scope, today, visits, unlinkedCheckIns);
  }
  return {visits, unlinkedCheckIns};
}
