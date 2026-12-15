import {isReportingDate} from "./model.js";

export const NOTE_LIMIT = 1000;

export function canMarkSpecial(metricId) {
  return metricId === "first-service" || metricId === "second-service";
}

function cleanNote(note, invalid) {
  if (typeof note !== "string" || note.length > NOTE_LIMIT ||
      /\p{Cc}/u.test(note.replace(/[\r\n\t]/g, ""))) {
    throw invalid("Use plain text up to 1,000 characters for a note.");
  }
  return note.trim();
}

// An omitted field preserves staff context across imports and scheduled runs.
// Empty text and an unchecked flag explicitly clear their respective fields.
export function observationDetails(input, previous, invalid = Error) {
  if (input.special !== undefined &&
      (!canMarkSpecial(input.metricId) || typeof input.special !== "boolean")) {
    throw invalid("Only a Sunday worship service can be marked special.");
  }
  const note = input.note === undefined ? previous?.note :
    cleanNote(input.note, invalid);
  const special = input.special ?? previous?.special;
  return {...(note ? {note} : {}), ...(special ? {special: true} : {})};
}

const serviceId =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const serviceTime = /^([01]\d|2[0-3]):[0-5]\d$/;

export function serviceChange(input, invalid = Error) {
  const {id, expectedRevision, name, date, time = "", attendance,
    note = "", removed = false} = input || {};
  if (typeof id !== "string" || !serviceId.test(id) ||
      !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
      typeof removed !== "boolean") {
    throw invalid("Choose a valid service and revision.");
  }
  const revision = expectedRevision + 1;
  if (removed && expectedRevision) return {id, removed, revision};
  if (removed || typeof name !== "string" || !name.trim() ||
      name.trim().length > 80 || /\p{Cc}/u.test(name) ||
      !isReportingDate(date) || typeof time !== "string" ||
      (time && !serviceTime.test(time)) ||
      !Number.isSafeInteger(attendance) || attendance < 0) {
    throw invalid("Check the service name, date, time and attendance.");
  }
  return {id, revision, name: name.trim(), date, time, attendance,
    note: cleanNote(note, invalid)};
}
