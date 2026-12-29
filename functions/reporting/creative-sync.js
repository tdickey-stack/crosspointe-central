import {GoogleAuth} from "google-auth-library";
import {loadSecret} from "./creative-secret.js";
import {verifyCreativeSources, compareTikTok} from "./creative-verification.js";
import {createTikTokConnection, tikTokSettings} from "./tiktok-connection.js";
import {collectCreativeTikTok} from "./creative-tiktok.js";
import {syncCreativeSheet} from "./creative-sheet-sync.js";
import {syncCreativeGa4Reporting} from "./creative-ga4.js";
import {syncCreativeYouTubeReporting} from "./creative-youtube.js";
import {syncCreativeClearstreamReporting} from "./creative-clearstream.js";
import {
  collectCreativeFacebook, collectCreativeInstagram,
} from "./creative-meta.js";

const googleScope = "https://www.googleapis.com/auth/";
function tokenFor(scope) {
  const auth = new GoogleAuth({scopes: [googleScope + scope]});
  return () => auth.getAccessToken();
}

function previousMonthEnd(now, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "numeric",
  }).formatToParts(now);
  const part = (name) => Number(parts.find(({type}) => type === name).value);
  return new Date(Date.UTC(part("year"), part("month") - 1, 0))
      .toISOString().slice(0, 10);
}

export async function syncCreativeReporting({store, firestore,
  env = process.env, now = new Date(), readSecret = loadSecret,
  getToken = tokenFor, fetchImpl = fetch}) {
  const withTikTok = (read) => createTikTokConnection({
    firestore, env, readSecret, fetchImpl,
  }).withGrant(read);
  if (env.REPORTING_CREATIVE_VERIFY_MONTH) {
    return verifyCreativeSources({month: env.REPORTING_CREATIVE_VERIFY_MONTH,
      env, now, readSecret, fetchImpl, withTikTok,
      getAccessToken: (scope) => getToken(scope)()});
  }
  const sheet = env.REPORTING_CREATIVE_SHEET_ID?.trim();
  const web = env.REPORTING_GA4_WEBSITE_PROPERTY_ID?.trim();
  const central = env.REPORTING_GA4_CENTRAL_PROPERTY_ID?.trim();
  const youtube = env.REPORTING_YOUTUBE_CHANNEL_ID?.trim();
  const page = env.REPORTING_FACEBOOK_PAGE_ID?.trim();
  const instagram = env.REPORTING_INSTAGRAM_ACCOUNT_ID?.trim();
  const clearstream = env.REPORTING_CLEARSTREAM_ACCOUNT_ID?.trim();
  const save = (provider, account) => (snapshot) =>
    store.saveCreativeSnapshot(provider, account, snapshot);

  async function meta(provider, account, collector, tokenName, timeZone,
      login) {
    if (!timeZone) throw new Error("Configure the source reporting timezone.");
    const date = previousMonthEnd(now, timeZone);
    // Page-linked interaction counts differ from Business Suite. Compare
    // them in verification only, leaving the tracker in charge of that cell.
    const snapshot = await collector({date, now, timeZone, login,
      includeInteractions: login !== "facebook",
      accountId: account, pageId: account,
      accessToken: await readSecret(tokenName), fetchImpl});
    if (!Object.keys(snapshot.values).length) return {status: "pending", date};
    const observations = await save(provider, account)(snapshot);
    if (snapshot.failedMetrics?.length) {
      return {status: "partial", date, observations,
        failedMetrics: snapshot.failedMetrics};
    }
    return {status: "synced", date, observations};
  }

  const jobs = [];
  const tiktok = env.REPORTING_TIKTOK_ACCOUNT_ID?.trim();
  const tracker = new Map();
  if (sheet) {
    jobs.push(["sheet", () => syncCreativeSheet({
      spreadsheetId: sheet, getAccessToken: getToken("spreadsheets.readonly"),
      now, fetchImpl, saveSnapshot: (snapshot) => {
        if (tiktok) tracker.set(snapshot.date, snapshot.values);
        return save("sheet", sheet)(snapshot);
      },
    })]);
  }
  if (web || central) {
    jobs.push(["ga4", () => syncCreativeGa4Reporting({
      websitePropertyId: web, centralPropertyId: central,
      getAccessToken: getToken("analytics.readonly"), now, fetchImpl,
      saveSnapshot: save("ga4", web + "/" + central),
    })]);
  }
  if (youtube) {
    jobs.push(["youtube", async () => {
      if (!env.REPORTING_YOUTUBE_CLIENT_ID) {
        throw new Error("Configure the YouTube client ID.");
      }
      const [clientSecret, refreshToken] = await Promise.all([
        readSecret("REPORTING_YOUTUBE_CLIENT_SECRET"),
        readSecret("REPORTING_YOUTUBE_REFRESH_TOKEN"),
      ]);
      return syncCreativeYouTubeReporting({channelId: youtube,
        clientId: env.REPORTING_YOUTUBE_CLIENT_ID, clientSecret, refreshToken,
        now, fetchImpl, saveSnapshot: save("youtube", youtube)});
    }]);
  }
  if (page) {
    jobs.push(["facebook", () => meta("facebook", page,
        collectCreativeFacebook, "REPORTING_FACEBOOK_PAGE_ACCESS_TOKEN",
        "America/Los_Angeles")]);
  }
  if (instagram) {
    jobs.push(["instagram", () => meta("instagram", instagram,
        collectCreativeInstagram, "REPORTING_INSTAGRAM_ACCESS_TOKEN",
        env.REPORTING_INSTAGRAM_TIME_ZONE, env.REPORTING_INSTAGRAM_LOGIN)]);
  }
  if (tiktok) {
    jobs.push(["tiktok", async () => {
      const {metrics} = tikTokSettings(env);
      const date = previousMonthEnd(now, "UTC");
      const result = await withTikTok(async (accessToken) => {
        const includeFollowers = !metrics.length ||
          metrics.some((id) => /-(new|net)$/.test(id));
        const snapshot = await collectCreativeTikTok({date, now, fetchImpl,
          accountId: tiktok, accessToken, includeFollowers});
        if (!metrics.length) return {date, check: snapshot};
        const values = Object.fromEntries(Object.entries(snapshot.values)
            .filter(([id]) => metrics.includes(id)));
        const missing = metrics.filter((id) => !Object.hasOwn(values, id));
        const failedMetrics = snapshot.failedMetrics?.filter((id) =>
          metrics.includes(id)) || [];
        if (!Object.keys(values).length) {
          if (failedMetrics.length) throw Error("TikTok metrics unavailable.");
          return {date, status: "pending"};
        }
        const observations = await save("tiktok", tiktok)({date, values});
        return {date, observations,
          status: missing.length ? "partial" : "synced",
          ...(missing.length ? {missing} : {}),
          ...(failedMetrics.length ? {failedMetrics} : {})};
      });
      return result ?? {status: "disconnected"};
    }]);
  }
  if (clearstream) {
    jobs.push(["clearstream", async () =>
      syncCreativeClearstreamReporting({
        accountId: clearstream, timeZone: env.REPORTING_CLEARSTREAM_TIME_ZONE,
        apiKey: await readSecret("REPORTING_CLEARSTREAM_API_KEY"),
        now, fetchImpl,
        saveSnapshot: save("clearstream", clearstream),
      })]);
  }

  // A platform outage must not prevent another channel from reporting.
  // The store resolves concurrent tracker and native updates to a single cell.
  const outcomes = await Promise.allSettled(
      jobs.map(async ([, run]) => run()),
  );
  const failed = [];
  const results = {};
  for (const [index, result] of outcomes.entries()) {
    const provider = jobs[index][0];
    if (result.status === "fulfilled") {
      results[provider] = result.value;
    } else {
      const status = /\bHTTP [1-5]\d{2}\b/.exec(result.reason?.message);
      failed.push(status ? provider + " (" + status[0] + ")" : provider);
    }
  }
  if (results.tiktok?.check) {
    const {date, check} = results.tiktok;
    results.tiktok = {date, mode: "check", ...compareTikTok(check,
        tracker.get(date) || {}, !results.sheet)};
  }
  if (failed.length) {
    // Provider errors may contain authenticated URLs or request headers.
    throw new Error("Creative reporting failed for " + failed.join(", ") +
      ". Check the account settings and source access.");
  }
  return results;
}
