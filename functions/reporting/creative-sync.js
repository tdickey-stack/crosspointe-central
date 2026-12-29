import {GoogleAuth} from "google-auth-library";
import {verifyCreativeSources} from "./creative-verification.js";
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

async function loadSecret(name) {
  const auth = new GoogleAuth({scopes: [googleScope + "cloud-platform"]});
  try {
    const project = encodeURIComponent(await auth.getProjectId());
    const response = await auth.request({
      url: "https://secretmanager.googleapis.com/v1/projects/" + project +
        "/secrets/" + name + "/versions/latest:access",
      timeout: 15000,
    });
    const data = response.data?.payload?.data;
    if (!data) throw Error("Empty credential");
    return Buffer.from(data, "base64").toString("utf8").trim();
  } catch {
    throw new Error("Could not read " + name + " from Secret Manager.");
  }
}

function previousMonthEnd(now, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "numeric",
  }).formatToParts(now);
  const part = (name) => Number(parts.find(({type}) => type === name).value);
  return new Date(Date.UTC(part("year"), part("month") - 1, 0))
      .toISOString().slice(0, 10);
}

export async function syncCreativeReporting({store, env = process.env,
  now = new Date(), readSecret = loadSecret, getToken = tokenFor,
  fetchImpl = fetch}) {
  if (env.REPORTING_CREATIVE_VERIFY_MONTH) {
    return verifyCreativeSources({month: env.REPORTING_CREATIVE_VERIFY_MONTH,
      env, now, readSecret, fetchImpl,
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
  if (sheet) {
    jobs.push(["sheet", () => syncCreativeSheet({
      spreadsheetId: sheet, getAccessToken: getToken("spreadsheets.readonly"),
      now, fetchImpl, saveSnapshot: save("sheet", sheet),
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
  if (failed.length) {
    // Provider errors may contain authenticated URLs or request headers.
    throw new Error("Creative reporting failed for " + failed.join(", ") +
      ". Check the account settings and source access.");
  }
  return results;
}
