export const validId = (value) => typeof value === "string" &&
  /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value));

// Shared by the editor, webhook and signup API. Only the signup API also
// checks credentials. The editor and webhook never receive email secrets.
export function newsletterConfigured(env) {
  const list = env.SOCIAL_OPTIN_NEWSLETTER_LIST_ID;
  const next = env.SOCIAL_OPTIN_SMS_LIST_ID;
  return env.SOCIAL_OPTIN_NEWSLETTER_ENABLED === "true" &&
    env.SOCIAL_OPTIN_EMAIL_ENABLED === "true" &&
    validId(env.REPORTING_CLEARSTREAM_ACCOUNT_ID) &&
    validId(next) && validId(list) && list !== next;
}
