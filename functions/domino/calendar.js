/* eslint-disable require-jsdoc */
// Shared by the editor and the HTTP write boundary. Reject extra properties:
// the whole validated calendar is returned to anyone with the published link.
function check(condition, message) {
  if (!condition) throw new Error(message);
}

function fields(value, names) {
  check(value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === names.length &&
    names.every((key) => Object.hasOwn(value, key)),
  "Invalid calendar fields.");
}

function date(value, year) {
  return /^\d{4}-\d\d-\d\d$/.test(value) &&
    Math.abs(Number(value.slice(0, 4)) - year) <= 1 &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value;
}

function validateItem(item, names, ids, year) {
  fields(item, names);
  check(names.every((key) => typeof item[key] === "string"),
      "Calendar fields must be text.");
  check(/^[a-zA-Z0-9_-]{1,180}$/.test(item.id) && !ids.has(item.id),
      "Invalid or repeated item ID.");
  ids.add(item.id);
  check(item.title.trim() && item.title.length <= 200,
      "Enter a title up to 200 characters.");
  if (item.kind === "note") {
    check(!item.start && !item.end, "Staff notes have no dates.");
  } else {
    check(date(item.start, year), "Choose a valid start date near this year.");
    check(!item.end || (date(item.end, year) && item.end >= item.start),
        "The end date must be on or after the start date.");
  }
}

export function validateCalendar(calendar, year, publishing = false) {
  fields(calendar, ["year", "entries", "schedule"]);
  check(calendar.year === year && Number.isInteger(year) &&
    year >= 2027 && year <= 2199, "Choose a year from 2027 to 2199.");
  const {entries, schedule} = calendar;
  check(Array.isArray(entries) && entries.length <= 400 &&
    Array.isArray(schedule) && schedule.length <= 1200,
  "Use at most 400 entries and 1,200 planning items.");
  const ids = new Set();
  const byId = new Map();
  const dominoes = new Set();
  for (const item of entries) {
    validateItem(item,
        ["id", "kind", "title", "start", "end", "notes", "parentId"],
        ids, year);
    check(["domino", "key", "admin", "note"].includes(item.kind) &&
      item.notes.length <= 1000, "Check the entry type and notes.");
    if (item.kind === "domino") {
      check(!item.parentId && item.start.startsWith(year + "-"),
          "Each Domino date must start in the calendar year.");
      dominoes.add(item.id);
    }
    byId.set(item.id, item);
  }
  check(!publishing || dominoes.size, "Add a Domino date before publishing.");
  check(entries.every((e) => e.kind === "domino" || dominoes.has(e.parentId)),
      "Assign every key date and note to a Domino date.");
  const linked = new Set();
  const rows = new Set();
  for (const row of schedule) {
    validateItem(row, ["id", "event", "title", "start", "end", "entryId"],
        rows, year);
    check(row.event.trim() && row.event.length <= 200,
        "Enter an event name up to 200 characters.");
    if (row.entryId) {
      const entry = byId.get(row.entryId);
      check(entry && !linked.has(row.entryId) &&
        row.start === entry.start && row.end === entry.end,
      "A linked planning item must match its calendar date.");
      linked.add(row.entryId);
    }
  }
  // Leave room for a published version and a draft in one Firestore document.
  check(new TextEncoder().encode(JSON.stringify(calendar)).length <= 400000,
      "Calendar too large. Shorten notes or remove planning items.");
}
