// GA4 defines active users over the whole requested interval. Keep the report
// free of dimensions so GA4 deduplicates users across days and pages.
const properties = [
  {
    id: "527672086",
    metrics: {
      activeUsers: "creative-web-users",
      sessions: "creative-web-sessions",
      screenPageViews: "creative-web-views",
    },
  },
  {
    id: "545111768",
    metrics: {
      activeUsers: "creative-central-users",
      screenPageViews: "creative-central-views",
    },
  },
];

function calendarMonth(now, timeZone) {
  if (!timeZone || typeof timeZone !== "string") {
    throw new Error("GA4 did not return the property's reporting time zone.");
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit",
  }).formatToParts(now);
  const {year, month} = Object.fromEntries(parts.map(({type, value}) =>
    [type, value]));
  return `${year}-${month}`;
}

function previousMonth(month) {
  const date = new Date(month + "-01T00:00:00Z");
  date.setUTCDate(0);
  return date.toISOString().slice(0, 7);
}

function monthRange(month) {
  const startDate = month + "-01";
  const date = new Date(startDate + "T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return {startDate, endDate: date.toISOString().slice(0, 10)};
}

async function readReport({id, metrics}, range, token, fetchImpl) {
  const url = `https://analyticsdata.googleapis.com/v1beta/properties/${id}` +
    ":runReport";
  let response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        dateRanges: [range],
        metrics: Object.keys(metrics).map((name) => ({name})),
        keepEmptyRows: true,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw new Error(`GA4 property ${id} request failed.`);
  }
  if (!response.ok) {
    throw new Error(`GA4 property ${id} request failed (${response.status}).`);
  }
  try {
    return await response.json();
  } catch {
    throw new Error(`GA4 property ${id} returned an unreadable report.`);
  }
}

function propertyValues(report, {id, metrics}) {
  const invalid = `GA4 property ${id} did not return a complete total.`;
  const meta = report?.metadata;
  if (!meta || meta.emptyReason || meta.subjectToThresholding ||
      meta.dataLossFromOtherRow || meta.samplingMetadatas?.length ||
      meta.dataTruncationReasons?.length ||
      meta.schemaRestrictionResponse?.activeMetricRestrictions?.length) {
    throw new Error(invalid);
  }
  const headers = report.metricHeaders;
  const row = report.rows?.[0];
  if (report.rowCount !== 1 || report.rows?.length !== 1 ||
      report.dimensionHeaders?.length || row?.dimensionValues?.length ||
      !Array.isArray(headers) ||
      headers.length !== Object.keys(metrics).length ||
      !Array.isArray(row?.metricValues) ||
      row.metricValues.length !== headers.length) {
    throw new Error(invalid);
  }
  const values = {};
  for (const [index, header] of headers.entries()) {
    const raw = row.metricValues[index]?.value;
    if (header?.type !== "TYPE_INTEGER" ||
        !Object.hasOwn(metrics, header.name) ||
        Object.hasOwn(values, metrics[header.name]) ||
        typeof raw !== "string" || !/^\d+$/.test(raw) ||
        !Number.isSafeInteger(Number(raw))) {
      throw new Error(invalid);
    }
    values[metrics[header.name]] = Number(raw);
  }
  return values;
}

async function readMonth(month, now, token, fetchImpl) {
  const range = monthRange(month);
  const reports = await Promise.all(properties.map((property) =>
    readReport(property, range, token, fetchImpl)));
  const localMonths = reports.map((report) =>
    calendarMonth(now, report?.metadata?.timeZone));
  return {date: range.endDate, reports,
    latestClosed: previousMonth(localMonths.sort()[0])};
}

export async function syncCreativeGa4Reporting({websitePropertyId,
  centralPropertyId, getAccessToken, month, now = new Date(), saveSnapshot,
  fetchImpl = fetch} = {}) {
  const website = String(websitePropertyId ?? "").trim();
  const central = String(centralPropertyId ?? "").trim();
  if (!website && !central) return {status: "disabled"};
  if (website !== properties[0].id || central !== properties[1].id) {
    throw new Error("Configure the verified CrossPointe.tv and Central " +
      "GA4 property IDs in their respective settings.");
  }
  if (month !== undefined && (typeof month !== "string" ||
      !/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month))) {
    throw new Error("The GA4 report month must use YYYY-MM.");
  }
  const openMonth = "The GA4 report month is still open in a source property.";
  if (month && month >= calendarMonth(now, "Pacific/Kiritimati")) {
    throw new Error(openMonth);
  }
  if (typeof saveSnapshot !== "function") {
    throw new Error("A GA4 snapshot writer is required.");
  }
  const token = await getAccessToken();
  if (typeof token !== "string" || !token.trim()) {
    throw new Error("A GA4 read-only OAuth access token is required.");
  }

  // Start with a closed month even when the two property time zones are
  // unknown. Around a month boundary the reports can identify a newer month
  // that has already closed in both properties.
  let selected = month ?? previousMonth(calendarMonth(now, "Etc/GMT+12"));
  let result = await readMonth(selected, now, token, fetchImpl);
  if (month === undefined && selected < result.latestClosed) {
    selected = result.latestClosed;
    result = await readMonth(selected, now, token, fetchImpl);
  }
  if (selected > result.latestClosed) throw new Error(openMonth);
  const {date, reports} = result;
  const values = Object.assign({}, ...reports.map((report, index) =>
    propertyValues(report, properties[index])));
  const observations = await saveSnapshot({
    date, values, source: "Google Analytics 4",
  });
  return {status: "synced", date, observations};
}
