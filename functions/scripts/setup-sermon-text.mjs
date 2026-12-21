import {latestResolver} from "../conversations/sermon-latest.js";
import {setupSermonText} from "../conversations/sermon-text.js";

const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== "--apply")) {
  throw new Error("Usage: node scripts/setup-sermon-text.mjs [--apply]");
}
try {
  const result = await setupSermonText({
    apiKey: process.env.REPORTING_CLEARSTREAM_API_KEY,
    accountId: process.env.REPORTING_CLEARSTREAM_ACCOUNT_ID,
    latest: latestResolver(), apply: args[0] === "--apply",
  });
  console.log(result);
  if (result.status === "verify-manually") {
    console.error("Check the existing keyword in Clearstream before announcing it.");
    process.exitCode = 1;
  }
} catch {
  console.error("Setup could not be verified. Check the church number, " +
    "existing keywords and the public sermon link before trying again.");
  process.exitCode = 1;
}
