import {nativeReply, setupNativeKeyword} from "./native-keyword.js";
import {sermonLink, watchUrl} from "./sermon-latest.js";

export const reply = Object.freeze(nativeReply("SERMON",
    "Watch the latest sermon here: " + sermonLink));

export async function setupSermonText({apiKey, accountId, latest,
  apply = false, fetchImpl = fetch, beforeCreate}) {
  return setupNativeKeyword({apiKey, accountId, apply, fetchImpl,
    keyword: reply.name, text: reply.autoresponse_body,
    beforeCreate: async () => {
      // Never forward provider credentials to the public redirect.
      const target = watchUrl(await latest());
      const link = await fetchImpl(sermonLink, {method: "GET",
        cache: "no-store", redirect: "manual",
        signal: AbortSignal.timeout(10000)});
      if (!target || link.status !== 302 ||
          link.headers.get("location") !== target) {
        throw new Error("Verify Central's /sermon redirect before activation.");
      }
      if (beforeCreate) await beforeCreate();
    }});
}
