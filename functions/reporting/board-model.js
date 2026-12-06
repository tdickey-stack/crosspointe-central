import {boardKey, canonicalReportingTag, featuredOnBoard, STEWARDSHIP_BOARD,
  WHOLE_CHURCH_BOARD} from "./model.js";

export function boardLabel(value) {
  if (typeof value !== "string" || /\p{Cc}/u.test(value)) return "";
  const label = canonicalReportingTag(value.normalize("NFKC").trim()
      .replace(/\s+/g, " "));
  return label.length <= 80 ? label : "";
}

export function canEditBoard(access, label) {
  const key = boardKey(label);
  if (!access || (key === boardKey(STEWARDSHIP_BOARD) && !access.financeEdit)) {
    return false;
  }
  return access.manage || (key !== boardKey(WHOLE_CHURCH_BOARD) &&
    !!access.scoreboardMinistries?.some((name) => boardKey(name) === key));
}

export function boardModules(label, metrics) {
  const featured = metrics.filter((metric) => featuredOnBoard(metric, label));
  const ids = new Set(featured.map(({id}) => "metric:" + id));
  const attendance = ["total-sunday", "combined-worship", "first-service",
    "second-service", "children"];
  if (boardKey(label) === boardKey(WHOLE_CHURCH_BOARD) &&
      featured.some(({id}) => attendance.includes(id))) {
    ids.add("panel:attendance");
  }
  return ids;
}

export function visibleBoard(board, metrics) {
  const allowed = boardModules(board.label, metrics);
  return {label: board.label, explicit: board.explicit === true,
    revision: board.revision,
    items: board.items.filter(({id}) => allowed.has(id))};
}

export function validBoardItems(items, allowed) {
  if (!Array.isArray(items) || items.length > 500) return false;
  const ids = new Set();
  return items.every((item) => {
    if (!item || !allowed.has(item.id) || ids.has(item.id)) return false;
    ids.add(item.id);
    const {x, y, w, h} = item;
    return [x, y, w, h].every(Number.isInteger) && x >= 0 && y >= 0 &&
      y <= 4095 && w >= 1 && x + w <= 6 && h >= 1 && h <= 4;
  });
}
