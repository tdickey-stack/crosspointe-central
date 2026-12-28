# Social replies

Central manages keyword configuration for Facebook, Instagram and Clearstream. An enabled keyword works in direct messages and top-level comments on any church post or Reel on its selected platforms. Signup delivery and workflow enrollment require separate activation.

## Editor guide

Open [Keyword Manager](https://central.crosspointe.tv/keyword-manager) from Central Admin or Planner. See the [Keyword Manager guide](keyword-manager.md) for analytics and SMS safeguards. Keyword Manager editors can save changes and see scheduled uploads. Viewers can see published links and keyword details.

- **Sermon links** lets you choose the full sermon once and select all the matching clips. Select a paired row to include Facebook and Instagram together, or select either copy. Review the count and save. The reserved word SERMON uses each clip’s saved destination. Unlinking returns a clip to the latest sermon once replies are enabled.
- **Keywords → New keyword** lets you type a word and choose the action independently. Choose Facebook, Instagram or both. Write the DM and check the preview. Existing keywords keep the platforms where they had posts selected. Save paused while preparing. Turn on **Enable social replies** and save when ready. The receiver and editor must both have `SOCIAL_KEYWORD_REPLIES=true` and live replies enabled. Allow up to 30 seconds for a newly enabled word to appear.
- A keyword has one action across its enabled platforms. New posts are covered automatically. Use 2–24 letters, digits or underscores starting with a letter. Case and surrounding spaces do not matter. The whole top-level comment or plain direct message must match. UPDATES matches “updates” but skips “send updates please”.
- Choose message only, resource link, form, full sermon, Next Steps, newsletter or a [paused Clearstream follow-up](keyword-manager.md#prepare-a-clearstream-follow-up). Use the link field for links. Resource and form links are restricted to approved CrossPointe and Church Center sites. Resource links also accept the approved You Said Yes booklet. Custom full sermons use a single verified public CrossPointe YouTube video. For SERMON comments, editors can also [prepare Reel links before publication](keyword-manager.md#link-a-reel-before-it-publishes).

| Starter | Guest experience |
| --- | --- |
| GUIDE | A DM links to the approved [You Said Yes PDF](https://drive.google.com/file/d/13FuUH4oLTGUPZSeJrNisjW65Tzz42198/view?usp=sharing). |
| NEXT | A DM opens the Central Next Steps page with the [Church Center form](https://crosspointetv.churchcenter.com/people/forms/324465) and optional text and email choices. |
| NEWSLETTER | A DM opens the newsletter signup. Both email and mobile are required for matching. Text consent is optional and starts unchecked. |

A matching comment or direct message requests one private reply. It creates no contact, Planning Center submission or subscription. The Church Center form runs independently. Anyone who only wants the form can skip updates.

## Latest sermon

The Latest sermon card shows the automatically selected destination. Choose **How SERMON works** to see the two Meta delivery switches and the Clearstream text preview.

| Request | Result once enabled |
| --- | --- |
| Top-level SERMON comment on a linked church Reel | One DM with that Reel’s saved video, including the original pilot mapping. |
| Top-level SERMON comment on any other supported church post or Reel | One DM with the latest full sermon. |
| Incoming plain SERMON message in Messenger or Instagram Direct | One reply in that inbox with the latest full sermon. |
| SERMON text to the church number | One Clearstream auto-response containing the permanent Central link. No list enrollment. |

The video picker combines recent uploads, the sermon playlist and older linked videos. It checks public ownership and YouTube broadcast metadata to exclude scheduled, live and completed streams, including pasted watch links. When verification fails, existing mappings remain intact. The editor and new SMS setup use the read-only YouTube credentials already configured for Reporting.

Only editors see scheduled uploads and planned links. The Scheduled view checks the latest 150 uploads in the owner-authorized YouTube uploads playlist for future private releases. A pasted ID gets a separate check. The Short badge uses title tags or available source dimensions and duration, so an unmarked Short can appear as an ordinary video. An explicit Reel destination can be a Short. Custom full-sermon workflows and the automatic latest selection keep their public sermon checks.

**Scheduled Reels** scans up to 200 recent Page videos for unpublished Facebook Reels with a Page post ID. The time can be blank and drafts may appear. Instagram does not supply the upcoming list. The editor rechecks each selection on save. An inactive reservation in `centralSermonLinks` uses the Page post ID, never the video ID. The scheduler and signed receiver check the published catalog for that ID and Reel permalink before activation. Missing reservations remain available to unlink.

After publication, Central checks for a unique match in both directions using the full caption and a ten-minute window around the actual Facebook publication time. Matching ignores case and whitespace differences. Missing or ambiguous Instagram copies require review after an hour. Existing Instagram decisions and manual matches take precedence. Replacing or removing the Facebook link in Published Reels stops any outstanding automatic pairing for that link.

The private `centralSermonPlans` collection holds at most 100 outstanding manual platform plans. Central checks the recent published Reel catalog every two minutes around each planned time and retries discovery for one hour after that time. Only the unique caption and time match on the specified account is eligible. The signed receiver also checks eligible comments for matches between runs. Missing or ambiguous matches need staff review. Unmatched plans expire after 30 days. A matched Reel gets its own `centralSermonLinks` record. Pending records suppress the latest-sermon fallback and activate only after YouTube confirms a processed public upload on the church channel. A delayed upload can remain pending until published or manually unlinked. No job sends delayed replies.

Keep publishing the full message in [CrossPointe Norman - Audio](https://www.youtube.com/playlist?list=PLOKt-ynwCa9pEVdFFzdAXuXGru6urJoPF). Despite the playlist name, the verified entries include full YouTube sermon videos. Central checks the channel, playlist, publication time and video owner. It skips marked Shorts and #cponline services. Only include full sermons in that playlist. A missing upload leaves the previous sermon current. Successful lookups are cached per running instance for up to three minutes.

The permanent SMS link is https://central.crosspointe.tv/sermon. It resolves at click time, so even an old text opens the current sermon. If YouTube verification fails, the link opens the church playlist. Meta replies contain the specific YouTube link selected at request time. A failed lookup returns a retryable response without substituting another channel upload. An unreadable or paused route never overrides a known link with a guess.

### Activation checklist

- Deploy the centralLatestSermon function and its Hosting rewrite. Confirm GET and HEAD on /sermon return a temporary redirect to the correct full video. Check the destination on a phone before advertising.
- Keep the existing SERMON_REPLY_MODE, SERMON_REPLY_FROM and tester restrictions. Set SOCIAL_SERMON_FALLBACK for unlinked comments and SOCIAL_SERMON_DMS for direct requests independently. Keep the editor and receiver configuration synchronized. The main release [preserves existing live settings](sermon-webhook.md#configuration). A paused receiver stays paused. Clearstream operates independently.
- Before testing direct messages, verify the signed messages webhook subscription on both the [Page](https://developers.facebook.com/documentation/business-messaging/messenger-platform/webhooks) and [Instagram account](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/webhooks). Keep the existing comment subscriptions. Include the expanded data use, inbox permissions and demonstration in the review before enabling general traffic. A fresh DM test shares the one-attempt-per-platform cap with comments. No inbox history is fetched. DM receipts use a hashed message key and omit raw sender and message IDs and content.
- The [Clearstream keyword](https://api-docs.clearstream.io/#create-a-keyword) is separate from NEXT and NEWSLETTER. With Central’s existing REPORTING_CLEARSTREAM_API_KEY and REPORTING_CLEARSTREAM_ACCOUNT_ID securely injected, run `node functions/scripts/setup-sermon-text.mjs` to check availability. The script is read-only. Use Keyword Manager for new SMS replies. Central checks the church number and the SERMON redirect before creating a single always-on response with opt-in disabled. If verification is incomplete or a write times out, inspect the existing workflow before any retry. Verify no list, profile or Planning Center steps and test a repeat request with an authorized phone. To stop texts, pause the native workflow in Clearstream.

## Consent and staff review

Central sends a one-day email confirmation link. The recipient must press Confirm. Opening the link alone has no effect. NEXT text requests go to the Next Steps list separately. For newsletter signups, Central waits for email confirmation. Only explicit text consent allows a Clearstream request with both contact fields. Prior preferences cannot be changed by a repeat public submission. Staff should verify any requested changes with the person.

Clearstream requests use double opt-in and preserve opt-outs and existing attributes. A request receipt never proves a person has joined. Verify existing contacts, ambiguous or rejected requests, and final consent in Clearstream. See [Clearstream subscriber creation](https://api-docs.clearstream.io/#create-a-subscriber).

Integrations admins can download confirmed emails by topic in **Admin → Integrations → Social reply email requests**. Handle email-only requests manually through an email-only delivery path that respects existing exclusions. Do not import matching phone numbers for texting. Check recent opt-outs before use and remove downloaded copies after review. The mobile column is spreadsheet-safe text. Central does not send newsletter campaigns.

Handle email removal requests at central@crosspointe.tv. Exclude the address in each requested topic in Central and separately check prior exports and the provider. The Central exclusion redacts contact data in that topic and keeps a keyed suppression record. It cannot recall an in-flight request. Keep the contact key private and stable. Text cancellations go through STOP in Clearstream.

## Release checks

1. Keep new delivery flags off for normal testing. Use the Firestore emulator and simulated providers. Build with `pnpm run build:planner` and `pnpm run build:sermon-links`. Run `pnpm run test:social-replies` with FIRESTORE_EMULATOR_HOST set to a local 127.0.0.1 port so the integration cases run.
2. Before public use, review the expanded privacy and terms language, contact retention, unsubscribe handling and Meta use case scope with CrossPointe. Verify the signed comment webhook on each platform, especially Facebook. A successful direct send alone cannot establish event delivery.
3. Release Hosting rewrites, centralSermonWebhook, centralSermonPlanSync, centralSermonLinksApi, centralSocialOptIn and centralSocialEmails together. The sync job and receiver use the same read-only YouTube grant and Meta Page token as the editor. Verify a scheduled upload in the editor and check the actual publication timestamps and captions returned by both Meta accounts. Confirm the private collections remain inaccessible to clients and verify TTL for centralSocialOptInPending and centralSocialOptInLimits. Verify network throttling behind Hosting with separate test clients. The API uses the platform-resolved IP.
4. Confirm Gmail and Clearstream credentials, REPORTING_CLEARSTREAM_ACCOUNT_ID, and the private list IDs for Next Steps and Newsletter. Check list automations and existing-contact behavior before allowing provider calls. The flags SOCIAL_OPTIN_EMAIL_ENABLED, SOCIAL_OPTIN_SMS_ENABLED and SOCIAL_OPTIN_NEWSLETTER_ENABLED default off. Newsletter needs email enabled and distinct list IDs. Test with authorized contacts and check both guest pages before opening traffic.
5. For a controlled keyword test, follow the [SERMON receiver guide](sermon-webhook.md) for SERMON_REPLY_MODE, SERMON_REPLY_FROM and tester IDs. Set SOCIAL_KEYWORD_REPLIES only for the intended release. All actions share the existing per-platform test limit. Keyword activation can take 30 seconds. Use fresh comments or DMs after saving. Positive matches recheck the saved workflow, platform and revision time. Duplicate notifications share the original request receipt. Pause a keyword to stop future matches or turn off SOCIAL_KEYWORD_REPLIES for all custom keywords. SERMON has its own clip controls.

## Proposed public disclosure for review

When you use an enabled keyword in a comment on a CrossPointe Facebook or Instagram post or in a direct message, we use the identifiers associated with the request to send the requested reply and prevent duplicates. When you text SERMON, Clearstream handles the incoming text and response. The link opens the latest sermon when you tap it. Signing up for updates is optional. If you choose updates, Central uses your selected contact details and stores a record of the choices you made. We use Google services to operate Central and send confirmation emails. We use Clearstream for messaging and matching newsletter contacts. A newsletter signup requires both a mobile number and an email address. We only request text updates if you check the text option. Message frequency varies. Message and data rates may apply. Reply STOP to end texts or HELP for help. Email central@crosspointe.tv to change your email preferences or request removal. The Next Steps form opens separately in Church Center.

When keyword measurement is enabled, we count requests and repeat use on each social platform using a coded account identifier. We also record reply results and may record whether a reply link was opened. We schedule these records for deletion after 400 days. We use aggregate counts from Clearstream to understand text keyword usage.
