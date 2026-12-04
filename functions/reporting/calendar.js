const churchDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago", year: "numeric", month: "2-digit",
  day: "2-digit",
});

export function currentReportingDate(now = new Date()) {
  const parts = churchDate.formatToParts(now);
  const part = (name) => parts.find(({type}) => type === name).value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
