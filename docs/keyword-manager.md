# Keyword Manager

Open **Keyword Manager** from Central or Planner. The directory at `/keyword-manager` groups matching Facebook, Instagram and Clearstream keywords. Expand a row to see the social action, the channels configured, and the types of steps in the existing SMS workflow. Clearstream remains responsible for SMS execution. Its own workflow editor shows the complete sequence, settings and list destinations.

## Give someone access

1. In [Team & Permissions](https://central.crosspointe.tv/admin/settings/team), choose **Add Team Member** or **Edit** next to an existing member.
2. Open **Customize access → Creative → Keyword Manager**. Choose **Edit & Publish** for editors who link Reels or change social replies. Choose **View Only** for people who need the directory, analytics and published links. Choose **No Access** to remove access.
3. Save the member or send the invitation. To give a new editor only Keyword Manager, skip the broad access presets and leave other destinations at **No Access**.

Existing users and pending invitations without a Keyword Manager setting keep the Planner permission they previously used, including legacy Studio or Settings defaults. Once set, Keyword Manager access is independent. Editing does not grant Integrations Admin or authorize SMS creation or deletion on its own.

Use **Menu** at the top of any Keyword Manager tab to open Central home, Admin or another destination available to your account.

## Prepare a keyword

1. Search for the word first. If it already works by text, use **Set up social reply** on that row. Otherwise choose **New keyword**.
2. Choose Facebook, Instagram or both. When you enable social replies, the same word works in direct messages and top-level comments on any post or Reel on those platforms, including future posts. Enter the word on its own. For texts only, turn off both social channels. Select **SMS via Clearstream** to add a new text reply. Choose the action, write the reply and check the previews. **Review & save** asks for confirmation before the SMS reply goes live, even if social replies are paused. See the [social reply guide](social-replies.md) for each action, guest consent and the delivery switches.
3. For **SERMON**, open **Sermon links**, choose a full video once and save the matching clips together. A linked clip keeps its video when newer sermons arrive. Unlinked posts and direct SERMON messages use the latest sermon when those options are enabled.
4. To check performance, expand the word and choose **View analytics**. Change dates or channels without editing the workflow. The monthly Creative panels in Reporting and Scoreboard use the same figures for the last closed calendar month through the selected date. Keyword Manager users can open that date range in the manager.

### Shorten social links

**Shorten link for social** is on by default for new and existing keywords, including **SERMON**. It applies to future Messenger buttons and Instagram links whenever a 42-character Central URL saves space. The preview shows the destination and the character savings. Dots stand in for the code Central assigns when sending.

Uncheck the option and save to send the original URL. This setting is independent of **Shorten link for SMS**. Central can count clicks only on tracked social links. It skips shortening for links that are already short, and sends the original URL if it cannot prepare a short link in time.

### Add a text reply

When you select **SMS via Clearstream**, the new text reply uses the message you write for social. You can also edit the message when SMS is the only channel. For a resource, form, individual sermon, Next Steps or newsletter, Central adds the link after your message. The reserved **SERMON** keyword keeps its separate latest-sermon text.

**Shorten link for SMS** starts checked whenever it saves characters. The SMS preview shows the text, the character count and the full destination. Uncheck the option to send the original URL. This choice only affects the new text reply. To change a reply already in Clearstream, edit its workflow there.

### Delete a keyword

Expand the word in **All keywords**. Each delete action has its own confirmation. To remove a word from both systems, confirm each action separately.

- **Delete from Central** removes the saved reply or draft. New social requests stop matching it. A reply already in progress may still arrive. The Clearstream text workflow stays in place. Keyword Manager editors can delete social replies. Replacing or deleting an SMS-only draft requires SMS administrator access.
- **Delete from Clearstream** lets an Integrations admin with Keyword Manager edit access review the live phone number, opt-in setting and workflow steps. Choose the number, then confirm removal of that entire keyword workflow. Other numbers and Central replies stay in place. If the details have changed, refresh and review again. If the result is uncertain, check Clearstream before taking any further action.

A word may still appear because it has another channel, a saved SMS draft or a built-in template. The reserved SERMON entry stays in Central. Once both sides are removed, you can reuse the word. Links already sent keep their original destinations. Analytics may combine activity from different uses of the same word.

## Link a Reel before it publishes

1. Open **Sermon links**. Under **YouTube videos**, choose **Scheduled** or **Published**. Select the destination you want people to receive. You can also paste a YouTube watch or Shorts link. Choosing a Short sends people to that Short.
2. Under **Reels**, open **Scheduled Reels**. Select one or more Facebook Reels and choose **Link Reels**. Central saves the link for each selection and looks for the corresponding Instagram copy after publication. You can also use **Published Reels** for clips already live.
3. Use **Linked** to check, replace or remove a link. After publication, refresh and look under **Published Reels → Linked**. **Waiting for Instagram** means Central is still looking. If you see **Check Instagram**, verify the Instagram copy and link it yourself if needed.

Schedule the posts in Meta as usual. Facebook can show drafts alongside scheduled Reels and sometimes omits the release time. **Time unavailable** is fine for linking. Central follows the Facebook post ID. For automatic Instagram matching, use the same full caption, including hashtags, on both accounts and publish within ten minutes of each other. Use a distinct caption of at least ten characters. Keep the YouTube video public by the time the Reels go live. Early comments while YouTube is private are not queued.

### If a Reel is missing or has a different Instagram caption

Expand **Manual caption and time** below the Scheduled Reels list. Choose the missing platform, enter the expected publication time in Central Time, paste the exact caption and choose **Save scheduled link**. Use separate entries for different captions or times. Central only saves the link. It does not schedule or publish the post itself.

For manual entries marked **Needs review**, refresh and check **Published Reels**. Link the correct Reel manually if needed, then cancel the outstanding entry. An explicit link or unlink takes priority over automatic matching.

This workflow applies to SERMON comments on individual Reels. It leaves the default latest sermon, custom keywords, direct messages and Clearstream texts unchanged.

## Customize a social reply

Expand SERMON to edit the message sent before the video link. Central still chooses the linked sermon for a matching clip and the latest sermon for other requests. For GUIDE and other saved keywords, choose **Edit keyword** and change the message. Preview the reply before saving. Use one line of up to 240 characters and leave links out of the message. Changes apply to future social replies and leave existing Clearstream workflows alone.

Messenger displays one button for a resource, such as **Watch sermon** or **Open booklet**. Instagram includes the link below your message so people can open it on the web too. Both formats use the same destination and social link setting. Message-only actions send just your text. People can reply in the same thread.

When promoting a keyword, let people know delivery is automatic. For example, “Comment SERMON and we’ll automatically send you the full message.” See [Meta’s disclosure guidance](https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages).

## Prepare a Clearstream follow-up

Choose **New keyword → Enroll in Clearstream Workflow**. Select a standalone automated workflow and the channel it uses. Check the actual steps in Clearstream before choosing SMS or email. The picker only lists names and cannot infer the channel. Pick the social channels, review the invitation and choose **Save paused draft**.

The release locks enrollment off. Saving writes a draft in Central only. Switching an existing active social reply to this action pauses it. Nobody is added to a workflow by selecting it, opening the link or commenting. Existing text keywords continue using their own Clearstream steps. The [Clearstream enrollment API](https://api-docs.clearstream.io/#add-subscriber-to-an-automated-workflow) accepts existing subscribers for standalone workflows.

Before any later activation, check the exact workflow contents, audience, sending times and unsubscribe behavior. A new release is needed for activation. Both the server and staff UI currently prevent publishing, and shared deployments reject an enabled `KEYWORD_WORKFLOW_ENROLLMENT` setting. Keep it off. There is no automatic mapping to a list or another workflow.

The separate guest flow requires an explicit choice and email confirmation for an active subscriber with matching mobile and email and active status on both channels. A guest cannot supply the workflow ID. The request is bound to the saved keyword revision, selected workflow and channel. A change or pause invalidates outstanding links. Unconfirmed requests expire after 24 hours. A confirmed attempt reserves a keyed receipt with a 400-day expiry in the existing private limits collection. Ambiguous provider responses require manual inspection. Provider repeat prevention is on. Test only with simulated contacts until a specific activation is authorized.

## Read the counts

- A use is a keyword request. One phone texting twice produces two uses, one distinct phone and one repeat. Distinct accounts are measured separately on each network. Someone using three channels could appear in all three counts. Central does not join personal identifiers across channels.
- Date boundaries follow America/Chicago. Select up to 366 days. Comparing a whole month uses the previous calendar month. Other ranges use an equal number of preceding days. Comparisons require complete readings for the selected channel.
- Clearstream supplies both account and per-keyword totals through read-only calls. Account totals can include archived keywords. Duplicate active names on multiple numbers share a row. Distinct phones for that row are unavailable because the groups might overlap. The catalog and statistics may be cached for two minutes.
- Social measurement counts eligible live replies once per receipt. Webhook retries and test mode traffic are excluded. Acceptance is an API result. It cannot prove delivery or that the recipient saw the message. Ranking lists up to eight posts for the selected filters.
- **Link activity** counts tracked links in replies accepted by Meta. Each link counts once on its request date even when opened repeatedly. Two different links opened for the same recipient count as two opens and one distinct account on that platform. Known previews and prefetches are filtered, but other previews or forwarded links may count. These figures cannot identify who opened a link or establish whether they watched a sermon. Select a keyword and platform to narrow the results.
- Confirmed emails and requests for texts reflect retained guest choices by signup source. A source label can also come from a direct visit. The numbers cannot establish which channel caused a signup. Confirmed SMS enrollments and completed Planning Center forms stay unavailable until a reliable match exists.
- Zero means a measured zero. A dash means unavailable. A partial result may still contain useful readings. Check the coverage notice before drawing conclusions. Historical social activity before activation cannot be reconstructed. Changing the Meta app secret can split repeat accounts across the rotation.

## Preserve existing SMS workflows

Browsing, measuring, saving and pausing social replies never update Clearstream. No SMS synchronization job runs. Existing keyword replies, lists, delays, tags and Planning Center steps stay in Clearstream. The existing Next Steps integration and monthly SMS metric keep their original data paths.

SMS starts unchecked. An Integrations admin who can edit Keyword Manager must confirm the specific word and preview before Central creates a live reply. Use 4–24 letters or digits beginning with a letter. Choose a plain message or a supported link. The text body is limited to 320 characters including the URL. Central saves the draft first. If SMS setup fails, the Central save remains available. The server checks the saved revision, the active catalog across numbers and the church default number ending in 4740. A matching word blocks creation. A new reply has no list enrollment. Social edits never update an existing text response.

If verification fails, inspect the keyword in Clearstream before any further action. Central keeps a reservation in `centralKeywordSmsSetups` for ambiguous results. It does not retry the write. The command-line SERMON check is read-only.

Central keeps original SMS destinations by revision in `centralKeywordSmsSetups`. The public `/k/KEYWORD` and `/k/KEYWORD-revision` redirects validate approved destinations and record no opens. Keep the setup record and its deletion receipts. A confirmed deletion permits a new setup with a new revision. An unverified setup needs manual review before reuse. Central checks the provider ID, number and workflow configuration again before sending one deletion request.

## Release and verification

1. Build Planner, sermon links and Reporting. Run `test:social-replies` with the Firestore emulator, `test:reporting` and the existing Next Steps tests. Include [social reply release checks](social-replies.md#release-checks).
2. Release Hosting and the matching functions together, including `centralKeywordAnalytics`, `centralKeywordLink` and `centralKeywordSetup`. Use the existing `REPORTING_CLEARSTREAM_API_KEY` secret and `REPORTING_CLEARSTREAM_ACCOUNT_ID`. Verify the private collections are inaccessible to clients. Apply the Firestore TTL policy on `centralKeywordActivity.expiresAt`.
3. Verify independent Keyword Manager access to the directory and Reporting or Scoreboard access to aggregates. Only Keyword Manager users can retrieve SMS step types and post rankings. Test a signed-out request and a user without access. Compare a closed month to Clearstream. Verify existing SMS steps in Clearstream without editing them.
4. The main release enables SMS creation and confirmed deletion with `--enable-keyword-creation`. Set `KEYWORD_SMS_CREATION=false` explicitly to disable it. Omit both `KEYWORD_TRACK_LINKS` and `KEYWORD_ANALYTICS_FROM` from the shared release environment to preserve deployed settings. Social delivery and guest signups have independent switches.
5. After the privacy notice is live, set the same UTC measurement start on `centralSermonWebhook` and `centralKeywordAnalytics`. Use the actual start from `new Date().toISOString()`. Main's `--preserve-live-sermon` copies the receiver's existing start to both functions even when replies pause. Only eligible live requests generate activity. Pauses leave gaps. To stop measurement, clear the start on both functions and keep the original date for restoring historical coverage. Analytics use a platform-specific coded account identifier, omit raw sender IDs and message bodies and expire after 400 days.
6. After verifying the Hosting redirect and public disclosure, set `KEYWORD_TRACK_LINKS=true` on the live receiver. Main preserves this switch when measurement has a valid start. Destinations have separate records so old links can work after activity expires. With tracking off, Central can still shorten links without recording clicks. To stop issuing tracked links, set `KEYWORD_TRACK_LINKS=false` on the receiver or in the release environment and keep serving the redirect for existing links.
