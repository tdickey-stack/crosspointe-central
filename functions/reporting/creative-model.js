/* eslint-disable require-jsdoc */

export const CREATIVE_BOARD = "Creative";

const channels = {
  web: "Website", central: "Central", newsletter: "Newsletter", sms: "SMS",
  fb: "Facebook", ig: "Instagram", yt: "YouTube", tiktok: "TikTok",
};

const youtubeInteractions = ["yt-likes", "yt-shares", "yt-comments"];
const formulas = {
  "newsletter-open-rate": {
    sum: ["newsletter-opens"], per: "newsletter-delivered",
  },
  "fb-engagement": {sum: ["fb-interactions"], per: "fb-views"},
  "ig-engagement": {sum: ["ig-interactions"], per: "ig-views"},
  "yt-interactions": {sum: youtubeInteractions},
  "yt-engagement": {sum: youtubeInteractions, per: "yt-views"},
  "tiktok-engagement": {
    sum: ["tiktok-likes", "tiktok-comments", "tiktok-shares"],
    per: "tiktok-views",
  },
};

function metric(key, name, description, featured = false) {
  const formula = formulas[key];
  return {id: "creative-" + key, name, description, ministry: CREATIVE_BOARD,
    boards: [CREATIVE_BOARD], cadence: "monthly", featured,
    unit: formula?.per ? "percent" : "count",
    ...(formula ? {derived: true} : {})};
}

// The monthly Creative worksheet has a date in A and a text breakdown in J.
const columns = {
  B: metric("web-users", "Website Active Users",
      "Distinct active users on the CrossPointe website during the month. " +
      "A returning user may appear in several months.", true),
  C: metric("web-sessions", "Website Sessions",
      "Sessions on the CrossPointe website during the month."),
  D: metric("central-users", "Central Active Users",
      "Distinct active users on Central during the month. " +
      "A returning user may appear in several months."),
  E: metric("newsletter-delivered", "Newsletters Delivered",
      "Delivered newsletter emails across the month’s sends."),
  F: metric("newsletter-opens", "Newsletter Unique Opens",
      "Each recipient counts once per weekly newsletter issue they open. " +
      "A recipient who opens multiple issues counts once for each issue."),
  G: metric("newsletter-open-rate", "Newsletter Open Rate",
      "Unique newsletter opens divided by delivered emails for the month, " +
      "expressed as a percentage.", true),
  H: metric("sms-opt-ins", "SMS Opt-ins",
      "Opt-ins during the month count separately for each SMS list. " +
      "One person can count on several lists, and a new list can cause " +
      "a spike in opt-ins."),
  I: metric("sms-keyword-uses", "SMS Keyword Uses",
      "Uses of SMS keywords during the month."),
  K: metric("fb-follows", "Facebook Follows",
      "Gross new Facebook follows during the month, before unfollows."),
  L: metric("fb-interactions", "Facebook Interactions",
      "Content interactions reported by Facebook for the month."),
  M: metric("fb-views", "Facebook Views",
      "Content views reported by Facebook for the month."),
  N: metric("fb-engagement", "Facebook Engagement",
      "Facebook interactions divided by views for the month, " +
      "expressed as a percentage."),
  O: metric("ig-follows", "Instagram Follows",
      "Gross new Instagram follows during the month, before unfollows."),
  P: metric("ig-interactions", "Instagram Interactions",
      "Content interactions reported by Instagram for the month."),
  Q: metric("ig-views", "Instagram Views",
      "Content views reported by Instagram for the month. This count may " +
      "include Facebook views of cross-posted content."),
  R: metric("ig-engagement", "Instagram Engagement",
      "Instagram interactions divided by views for the month, " +
      "expressed as a percentage."),
  S: metric("yt-views", "YouTube Views",
      "Video views reported by YouTube for the month."),
  T: metric("yt-likes", "YouTube Likes",
      "Video likes reported by YouTube for the month."),
  U: metric("yt-shares", "YouTube Shares",
      "Video shares reported by YouTube for the month."),
  V: metric("yt-comments", "YouTube Comments",
      "Video comments reported by YouTube for the month."),
  W: metric("yt-interactions", "YouTube Interactions",
      "YouTube likes, shares and comments added together for the month."),
  X: metric("yt-engagement", "YouTube Engagement",
      "YouTube likes, shares and comments divided by views for the month, " +
      "expressed as a percentage.", true),
  Y: metric("yt-gained", "YouTube Subscribers Gained",
      "Subscribers gained on YouTube during the month."),
  Z: metric("yt-lost", "YouTube Subscribers Lost",
      "Subscribers lost on YouTube during the month."),
  AA: metric("yt-net", "YouTube Net Subscriber Growth",
      "Subscribers gained minus subscribers lost during the month. " +
      "A negative value means the channel lost subscribers overall.", true),
  AB: metric("web-views", "Website Views",
      "Views of the CrossPointe website during the month, including " +
      "repeat views."),
  AC: metric("central-views", "Central Views",
      "Views of Central during the month, including repeat views."),
  AD: metric("tiktok-views", "TikTok Views",
      "Video views reported by TikTok for the month."),
  AE: metric("tiktok-likes", "TikTok Likes",
      "Video likes reported by TikTok for the month."),
  AF: metric("tiktok-comments", "TikTok Comments",
      "Video comments reported by TikTok for the month."),
  AG: metric("tiktok-shares", "TikTok Shares",
      "Video shares reported by TikTok for the month."),
  AH: metric("tiktok-engagement", "TikTok Engagement",
      "TikTok likes, comments and shares divided by views for the month, " +
      "expressed as a percentage."),
  AI: metric("tiktok-new", "TikTok New Followers",
      "New TikTok followers during the month."),
  AJ: metric("tiktok-net", "TikTok Net Follower Growth",
      "Followers gained minus followers lost on TikTok during the month. " +
      "A negative value means the account lost followers overall."),
};

export const CREATIVE_COLUMN_METRICS = Object.freeze(Object.fromEntries(
    Object.entries(columns).map(([column, definition]) =>
      [column, definition.id]),
));
export const CREATIVE_METRICS = Object.values(columns);
const channelById = new Map(CREATIVE_METRICS.map(({id}) =>
  [id, channels[id.split("-")[1]]]));

export function isCreativeMetricId(id) {
  return channelById.has(id);
}

export function creativeMetricChannel(id) {
  return channelById.get(id) ?? null;
}

export function isCreativeNetMetric(id) {
  return id === "creative-yt-net" || id === "creative-tiktok-net";
}

export function isCreativeEngagementMetric(id) {
  return isCreativeMetricId(id) && id.endsWith("-engagement");
}

const calculations = Object.entries(formulas).map(([key, {sum, per}]) =>
  ({metricId: "creative-" + key, sum: sum.map((id) => "creative-" + id),
    per: per && "creative-" + per}));
const calculationInputs = new Set(calculations.flatMap(({sum, per}) =>
  per ? [...sum, per] : sum));

export function deriveCreativeObservations(monthEndObservations) {
  const byDate = new Map();
  for (const {metricId, value, date} of monthEndObservations) {
    if (!calculationInputs.has(metricId) ||
        !Number.isSafeInteger(value) || value < 0) continue;
    if (!byDate.has(date)) byDate.set(date, new Map());
    byDate.get(date).set(metricId, value);
  }

  const derived = [];
  for (const [date, values] of byDate) {
    for (const {metricId, sum, per} of calculations) {
      if (!sum.every((id) => values.has(id))) continue;
      const numerator = sum.reduce((total, id) => total + values.get(id), 0);
      if (!Number.isSafeInteger(numerator)) continue;
      const denominator = values.get(per);
      if (per && !denominator) continue;
      if (metricId === "creative-newsletter-open-rate" &&
          numerator > denominator) continue;
      const value = per ? numerator / denominator * 100 : numerator;
      derived.push({metricId, date, value, source: "Calculated", revision: 0});
    }
  }
  return derived;
}
