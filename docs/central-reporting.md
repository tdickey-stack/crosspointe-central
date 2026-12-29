# Central Reporting and Central Scoreboard

The staff workspaces live at `/reporting` and `/scoreboard`. Both use the same metric definitions and dated observations. A Central admin can grant Scoreboard viewing, Reporting editing or management, and Stewardship access individually in Admin Users. Giving figures require the Reporting stewardship permission. Whole Church Coach Mode includes every measure the signed-in staff member can view. Each ministry’s Coach Mode includes all its measures.

## Open the staff workspace

Open [Central Scoreboard](https://central.crosspointe.tv/scoreboard) or [Central Reporting](https://central.crosspointe.tv/reporting) with a Central staff account. Both use the shared reporting API. After saving a placement in Coach Mode, select the link to see the affected scoreboard in Player Mode.

## Try the offline preview

Run `npm run build:reporting -- /tmp/central-scoreboard-preview.html` from the repository root with dependencies installed. Open the resulting HTML file locally. Its Reporting and Scoreboard screens share practice data in the browser. Giving numbers in the preview are illustrative. On a local Hosting emulator the same preview is available at `/scoreboard?preview=1`. Authenticated Hosting uses the reporting API and Firestore.

## Choose featured measures

New measures start in Coach Mode. In **Scoreboard → Coach Mode**, select a measure, then use **Scoreboard placement** to feature it on its ministry scoreboard, Whole Church, both, or neither. Save the placement to update Player Mode. Reports and history stay in Coach Mode. Previously featured measures keep their placement until someone changes it. Reporting admins can also choose the placements in **Reporting → Manage measures**.

In **Admin Users**, grant the ministry leader Scoreboard Edit access and enter the ministry name under **Scoreboard ministries**. They can feature that ministry’s measures on either board. Reporting admins can manage all placements. Stewardship measures still require Stewardship editing access.

## Add and arrange scoreboard tabs

A Reporting Admin can select **Add tab** on Scoreboard and enter a ministry or department name. The tab is available immediately. To add an existing measure, open **Reporting → Manage measures**, select the measure, and add the tab under **Additional scoreboard tabs**. Select **Feature on these additional tabs** to show it in Player Mode. New measures can use the new tab as their ministry.

In Player Mode, select **Edit layout** on a board you manage. Select a module to see its blue outline. Drag its top grip to move it or pull its bottom-right handle to resize it. Open **Position & size** to enter exact grid dimensions. **Save layout** shares the board with its viewers. Smaller modules emphasize the current reading, while larger modules show more of its comparisons and history. On narrow screens, modules follow the saved reading order.

Player Mode attendance charts show the reported Sundays in the 12-week window ending on the selected reporting Sunday. The line connects those readings in date order. Year-over-year comparisons use the prior-year figures independently. On any trend chart, point or tap to see the report date and value. With the chart focused, use the arrow keys to move between observations, Home or End to jump, and Escape to dismiss the readout.

## Browse weekly reports

Use **Previous week** and **Next week** in either workspace to browse Sunday–Saturday reporting weeks. A completed week opens through Saturday. **This week** returns to today. **As of date** opens an exact day. Switching between Reporting and Scoreboard keeps that date, and the dated address also works when reopened or reached with the browser’s Back button.

In Reporting, **Weekly history** shows the selected report group for four weeks ending with the selected week. Each saved figure shows its date and source. **View scoreboard** opens the whole-church board through that week’s cutoff. An editor can use **Correct** beside a figure to open the original dated entry. Calculated totals update from their underlying reports. Historical scoreboards reflect the latest saved corrections to figures dated on or before the selected cutoff.

## Enter and import figures

For the latest Sunday, select **Reporting → Enter figures**, choose **This week** and select **Sunday attendance**. Enter First Service Attendance, Second Service Attendance and Children’s Ministry Attendance, then select **Save entries**. Central calculates Combined Worship and Total Sunday. To enter an earlier Sunday, choose its week first. Both attendance and weekly financial entries use the Sunday that starts the selected week. Baptisms are a dated year-to-date total, so enter 53 as of December 4, 2026 to establish the confirmed starting point. The scoreboard uses the latest baptism report through the selected date in that year.

Reporting accepts Cathy’s weekly attendance layout, Don’s annual budget and attendance layout, and Excel sheets with Date, Metric, and Value headers. For Cathy’s file, confirm its Sunday in the import preview. Combined Worship adds the two worship services. Total Sunday adds Children’s, which includes adults serving as reported. Weekly event totals and the separate youth line stay out of that calculation. Import retains Don’s weekly offering as **Weekly Giving**, along with the reported year-to-date offering and budget. A blank weekly offering stays blank. An explicit zero counts as a report. For custom workbooks, use metric names or IDs and percentage values on a 0–100 scale. An optional Source column preserves the original report label with each imported figure.

Review the preview and select specific corrections before confirming. Identical values are skipped. Each confirmation accepts up to 200 observations atomically. Larger imports remain open for the next batch. The selected year limits the import preview. A conflict requires reviewing the current saved value. Manage Measures controls the ministry, frequency and unit at creation and allows subsequent changes to board placement.

## Notes and special services

Under **Reporting → Enter figures**, choose **Add note** beside an attendance, giving or other figure. Enter the figure and select **Save entries**. For a weather cancellation, enter 0 for each canceled service and explain the closure. A blank figure is still missing. A saved zero still contributes to averages. To change a note, choose **Edit note**, edit or clear the text and save. You can leave the number unchanged. For an automatic reading, choose **Correct** to add a note.

Notes follow the figure in Weekly history and on its Scoreboard card and Coach Mode history. Only staff with Stewardship access see giving notes. A note can contain up to 1,000 characters. Excel updates and automated refreshes keep notes and special-service flags. Changing a note alone leaves the original data source in place.

- **During a normal Sunday time** — Check **Special service** under First or Second Service Attendance, add a note such as “Baptism Sunday” and save. The service stays in the Sunday totals and comparisons.
- **Outside the normal schedule** — Use **Reporting → Special services → Add service** for a Night of Worship, Christmas Eve or an extra service on a Sunday. Enter the name, date, optional local time, attendance and optional notes. Save a separate entry for each gathering, even if they share a date. All Reporting and Scoreboard viewers can read these notes. Keep financial details in Stewardship.

The Special services tab lists extra gatherings and Sundays marked special. Use **Edit** to correct an entry or remove an additional service. The Sunday attendance group in Weekly history and the Whole Church and Worship scoreboards show extra gatherings through the selected cutoff. Their counts stay separate from regular Sunday attendance and its averages.

## Creative

Choose **Creative** on Scoreboard to see the last completed calendar month through the selected date. Player features website active users, newsletter open rate, YouTube engagement and net subscriber growth. Coach Mode includes all 34 monthly measures, the source of each report and links to the tracker’s annual audience totals, ranked content and SMS keywords when configured. Month-over-month and same-month-last-year changes use the exact comparison month. Monthly active users can include the same person in different months. Use the tracker’s period report for annual unique audiences.

In **Reporting → Enter figures → Creative**, choose a channel to enter or correct its month-end inputs. The four engagement rates, newsletter open rate and YouTube interaction total are calculated. A missing denominator or an incomplete set of inputs leaves the result empty. Newsletter opens count each opener once per issue. Clearstream opt-ins are per list, so adding a new list can increase that count. Signed YouTube and TikTok net growth can be reported even when historical gross counts are unavailable.

To backfill history, export the Communications KPI Tracker as Excel and open it in **Reporting → Import Excel**. The importer reads the **Monthly history** tab, maps its first-of-month dates to month-end, and previews the available inputs by year. Empty cells stay empty. Confirmed Excel entries and staff corrections take precedence over scheduled updates.

### Keyword performance

In Creative, open **By keyword** to compare SMS, Facebook and Instagram uses and distinct senders for the selected closed month. Reporting and Scoreboard share these readings. Each channel counts senders independently. The existing monthly SMS measure remains separate. A dash marks unavailable data. Staff with Keyword Manager access can follow **Open Keyword Manager** to inspect the same dates, compare periods and filter by channel. See the [Keyword Manager guide](keyword-manager.md#read-the-counts) for coverage and signup definitions.

### Creative automation

The optional `centralReportingCreativeSync` function runs at 8:15 a.m. Chicago time. Each configured source runs independently. Native figures can take over a cell seeded by the scheduled sheet reader. Retries preserve staff corrections and identical native readings. Metrics placed on Stewardship keep their existing protection. Source collection reads only aggregate analytics, and no staff login or platform token is sent to the browser.

| Source | Monthly figures | Configuration |
| --- | --- | --- |
| Communications KPI Tracker | Available inputs for the two most recently completed months, including newsletter deliveries and unique opens, per-list SMS opt-ins, and TikTok | Enable Google Sheets API, share the tracker with the function service account as Viewer and set `REPORTING_CREATIVE_SHEET_ID`. Use Excel import for older months. |
| Google Analytics 4 | Website active users, sessions and views, plus Central active users and views | Enable Analytics Data API. Grant the function service account Viewer on both properties. Set `REPORTING_GA4_WEBSITE_PROPERTY_ID=527672086` and `REPORTING_GA4_CENTRAL_PROPERTY_ID=545111768`. |
| YouTube Analytics | Channel views, likes, shares, comments, subscribers gained, lost and net | Enable YouTube Analytics API and YouTube Data API v3 for channel verification. Set `REPORTING_YOUTUBE_CHANNEL_ID` to the church channel and `REPORTING_YOUTUBE_CLIENT_ID` to its OAuth client ID. Use an offline channel-owner grant for `youtube.readonly` and `yt-analytics.readonly`. |
| Facebook | Page views and gross new follows, each requiring all daily readings | Set `REPORTING_FACEBOOK_PAGE_ID`. Use a Page token with `read_insights`, `pages_read_engagement` and the Page’s ANALYZE task. The tracker supplies content interactions because post engagements include additional actions. |
| Instagram | Page-linked total views and gross new follows when Meta returns a complete follow breakdown | Set `REPORTING_INSTAGRAM_ACCOUNT_ID` and `REPORTING_INSTAGRAM_TIME_ZONE` to the professional account ID and reporting timezone. For CrossPointe Scoreboard use `UTC` with the Facebook login route below. The tracker supplies interactions. |
| TikTok | Video views, likes, comments, shares, new followers and net follower change. Scoreboard calculates engagement. | Follow [TikTok setup](#tiktok-setup) to compare the previous UTC month with the tracker and enable verified figures individually. |
| Clearstream | All SMS keyword uses, including repeat uses | Set `REPORTING_CLEARSTREAM_ACCOUNT_ID` and `REPORTING_CLEARSTREAM_TIME_ZONE` to match the account report. The tracker supplies the newsletter and list subscription figures. |

Store provider credentials in the Firebase project’s Secret Manager under `REPORTING_YOUTUBE_CLIENT_SECRET`, `REPORTING_YOUTUBE_REFRESH_TOKEN`, `REPORTING_FACEBOOK_PAGE_ACCESS_TOKEN`, `REPORTING_INSTAGRAM_ACCESS_TOKEN` and `REPORTING_CLEARSTREAM_API_KEY` for the sources you enable. Grant the function service identity Secret Accessor on those individual secrets. The Sheets and GA4 readers use the runtime service identity with read-only scopes. Leave a source’s ID empty to disable it. Compare the first complete month with the source tracker before enabling that source for staff reporting.

For a Page-linked account using Facebook Login or Unified Login, set `REPORTING_INSTAGRAM_LOGIN=facebook`. Use the professional account ID from the Page’s `instagram_business_account` field and a separate Instagram reporting credential for the chosen login method. Request `instagram_basic` and `instagram_manage_insights`, plus `pages_read_engagement` for Facebook Login. Check [Meta’s login requirements](https://developers.facebook.com/documentation/instagram-platform/insights) for additional permissions based on how Page access was granted. Leaving the setting blank or using `instagram` selects direct Instagram Login with `instagram_business_basic` and `instagram_business_manage_insights`.

For a check inside the scheduled function, set `REPORTING_CREATIVE_VERIFY_MONTH` to a closed calendar month such as `2026-11`. The function reads the tracker, both GA4 properties and any configured Clearstream, YouTube, Facebook and Instagram accounts under its runtime identity. The **Central Reporting Creative verification** log shows each tracker value beside its API value. The function makes no scoreboard writes in this mode. Check each Meta comparison before enabling scheduled writes. Current follower totals cannot supply monthly new follows. Clear the setting and redeploy the collector to resume scheduled reporting. Remove unverified source IDs before resuming writes.

The Page-linked collector uses `total_views` to include cross-posts. It compares Instagram interactions in verification mode only, because the API totals differed from the tracker during the pilot. Direct Instagram Login still collects interactions and leaves views to the tracker. If switching login methods, review previously synced cells first. The sheet reader cannot replace a cell already owned by a native source. For months longer than 30 days, views can be summed across separate date ranges. Follows require a complete breakdown for the month. If Meta declines that range, the tracker supplies the count.

The release workflow carries forward the connected collector’s source IDs, login method and timezones. An explicit deployment setting takes precedence. Provider credentials stay in Secret Manager. Verification mode applies only to the deployment where it is set.

From a workstation with Node 22+ and an authenticated Google Cloud CLI, run the two checks below from the repository root.

- To compare the tracker and both GA4 properties, set the three Google source IDs in `functions/.env.crosspointe-central` and run `node --env-file=functions/.env.crosspointe-central functions/scripts/check-creative-google.mjs YYYY-MM` with a completed month. The check uses a five-minute token for the collector identity, reads five GA4 figures, compares them with the same month in the tracker, and prints the differences. It requires the IAM Service Account Credentials API and permission to impersonate the collector. It leaves the scoreboard untouched.
- For a new desktop-based YouTube enrollment, download a dedicated **Central Reporting – YouTube Analytics** desktop client JSON on the workstation. Run `node functions/scripts/setup-creative-youtube.mjs /path/to/client.json`, open the local URL it prints, and select the church channel. The helper tests a refresh, checks channel ownership, reads a channel analytics report and then saves the credentials in Secret Manager. It adds the public client and channel IDs to the project environment file. Use those settings when deploying the collector. The current browser enrollment uses a dedicated Web application client with Google’s OAuth Playground redirect. Renew its offline grant with that same client and the two read-only scopes. Verify the channel and token refresh before adding new secret versions.

Provider references are available in the [Google Sheets API](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/get), [GA4 Data API](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runReport), [YouTube channel reports](https://developers.google.com/youtube/analytics/channel_reports), [Facebook Page Insights](https://developers.facebook.com/docs/graph-api/reference/insights/), [Instagram account insights](https://developers.facebook.com/documentation/instagram-platform/api-reference/instagram-user/insights) and [Clearstream API](https://api-docs.clearstream.io/).

### TikTok setup

Leave the three TikTok settings blank until Accounts API access is approved. The usual Creative tracker sync continues independently.

1. Configure [TikTok Accounts API authorization](https://business-api.tiktok.com/portal/docs/accounts-api-authorization/v1.3) for the account holder. Use the exact redirect `https://central.crosspointe.tv/scoreboard/tiktok/` including the trailing slash. Request `user.insights`. The integration also accepts `user.info.basic` if required. Confirm the generated account holder link uses TikTok’s `/v2/auth/authorize/` endpoint with a code response.
2. Store one JSON secret named `REPORTING_TIKTOK_APP` in Secret Manager. Use string fields `clientId`, `clientSecret`, `authorizationUrl` (the generated account holder link) and `grantKey` (a dedicated random 32-byte key in standard base64). Give the runtime identities of `centralReportingApi` and `centralReportingCreativeSync` read access to that secret. Keep credentials out of environment files and browser code.
3. Set `REPORTING_TIKTOK_ADMIN_UID` to one verified staff member’s Firebase UID. That person needs Reporting Admin and Scoreboard access. Deploy both functions with matching settings and publish the rebuilt Reporting UI. In production, go to **Scoreboard → Creative → Coach Mode → TikTok connection**. Choose **Connect TikTok** and authorize the church account in the same tab within ten minutes.
4. Confirm the account owner selected the church profile. Copy the displayed `open_id` to `REPORTING_TIKTOK_ACCOUNT_ID` and redeploy both functions. Leave `REPORTING_TIKTOK_METRICS` blank. The scheduled run now logs **Central Reporting TikTok comparison** against the tracker without writing TikTok API values. The optional `REPORTING_CREATIVE_VERIFY_MONTH` check also includes TikTok and pauses all Creative observation writes.
5. Review each [daily metric](https://business-api.tiktok.com/portal/docs/get-profile-data-of-a-tiktok-account/v1.3) against the same completed month. The reader waits 48 hours after month-end, requires a full month within 60 days and skips incomplete totals. Check that daily follower change agrees with the tracker’s signed net growth. Follower fields may require additional access. Enable only confirmed fields by setting `REPORTING_TIKTOK_METRICS` to a comma-separated subset of `views,likes,comments,shares,new,net` without spaces. Clear global verification mode and redeploy both functions. Check the next run and source labels in Coach Mode.

The server encrypts the rotating grant in `centralReportingIntegrations/tiktok`. It saves [replacement tokens](https://business-api.tiktok.com/portal/docs/renew-a-short-term-access-token/v1.3) together before collecting data. Use **Disconnect** before changing apps or encryption keys. If renewal fails or revocation cannot be confirmed, remove the app in TikTok settings and reconnect. Clearing the metric list returns the collector to comparison mode. Disconnecting stops future imports. Neither operation erases earlier readings or staff corrections.

## Active giving units

In **Reporting → Enter figures → Stewardship**, enter the distinct number of giving units with at least one completed positive gift in the 90 days ending on the selected date. Count a joint unit once. Exclude anonymous and fully refunded gifts. Save a dated count when a reliable report is available. Leave missing dates blank. The Stewardship card uses the latest entry in the selected month, and Coach Mode shows the dated series. Central does not collect donor names.

## Groups

**Groups** sits between Worship and Children’s Ministry. Player Mode shows unique members, recorded meeting visits and active groups. Whole Church also features unique group members. Coach Mode includes membership records, active groups by Planning Center type, meeting coverage, Small Groups participation and the adult 90-day measure.

- **Unique Group Members** counts each rostered person once across the in-scope active groups, including leaders. **Group Memberships** counts a person once per group. Report the roster on the date it was observed.
- **New Group Members** counts people observed for the first time since the preceding roster snapshot, including leaders. The first run seeds current and available archived rosters without publishing a count. A private set of keyed identifiers per reporting scope prevents subsequent transfers, second memberships and known rejoiners from counting. A scope change starts a fresh baseline. PCO may lack removed members, and someone who joins and leaves between snapshots may be missed. Treat this as first observed since tracking began.
- **Group Meeting Attendance** counts recorded visits within a Sunday–Saturday week, including visitor headcounts. A person attending two meetings contributes two visits. Record the cumulative week-to-date total through the selected date, together with meetings having attendance records and eligible non-canceled meetings through that date. Enter zero only when a report establishes zero visits. Missing meetings leave attendance incomplete. Partial-week changes compare reports from the same weekday. Visit changes receive color only when both sides have complete meeting coverage. Monthly and yearly attendance averages use weeks closed on a Saturday in the selected period.
- **Group Roster vs. Average Worship** divides the unique group roster by the average reported Combined Worship Attendance on Sundays in the same calendar year through the roster date. It compares the size of two populations and can exceed 100%.
- **Small Groups** is a Planning Center category alongside Campus Studies, Community Groups, Support Groups and Unique Groups. Its 90-day attendee measure deduplicates named people marked present. Its visits also include anonymous visitor counts.
- **Active Adults in Pointe Groups** is a separate 90-day measure. It counts eligible adults once across groups, uses the adult roster when a group has no attendance data for the window, and excludes children, youth, Pastor’s Study, Men’s Whetstone and Ladies Connect. Enter this measure after the adult eligibility review.

### Weekly Planning Center Groups reports

Every Monday at 6:30 a.m. Chicago time, Central reads Planning Center Groups. It saves the active roster, memberships, category totals and Small Groups figures on the date it observed them. It also refreshes the last three closed Sunday–Saturday weeks of meeting visits and coverage. While the current week is open, the Groups card shows the latest completed week and its closing date if the current week has no reading. Select a past week to see its own report. Group leaders still record attendance in Planning Center. The Scoreboard picks up late reports in that three-week window. A production release that updates a weekly collector also runs it once to populate and verify its reports.

Groups defaults to the churchwide scope visible to the connected Planning Center account. Set `REPORTING_PCO_GROUP_TYPE_IDS` or `REPORTING_PCO_GROUP_IDS` to limit the scope to the union of the listed categories and groups. The account needs access to every group in scope, its roster, meetings and attendance. Central stores aggregate figures and preserves staff corrections. A week with no recorded attendance shows its meeting coverage and leaves visits blank. **Active Adults in Pointe Groups** still requires the ministry’s adult eligibility review.

## First visits and retention

Open **Reporting → Guest retention** or select **Children’s Ministry** or **Students** in Scoreboard. Player Mode shows weekly and year-to-date first visits plus 30-day returns. Coach Mode adds the first-visit month selector, 60- and 90-day returns and the progression from visits one through five. The default period covers 365 days of first visits. For each window, only people with a complete follow-up period by the selected date enter the denominator. Progression uses the people with 90 complete days. Each step shows the percentage of the preceding step who reached it. The largest drop counts people who did not advance within 90 days. Continued engagement means four or more visits, including one on days 61–90.

The first recorded attendee check-in across available history in the configured rooms and events establishes the first visit. A first visit to a ministry may be from an existing church family. Exclude volunteers, volunteer rooms, label-only guests without profiles and deleted links. Count one person per Chicago date. Students combines Sunday and Wednesday by default. The day filters recalculate first visits within the chosen event. The combined report also shows how many new students have previous Children’s visits and how many students attended both days in the selected week.

**Scoreboard → Guest Engagement** summarizes Plan A Visit submissions over 24 prior weeks and the elapsed portion of the current week. A submission opens a household window through 30 days after the planned date, falling back to the submission date. Additional plans in that window count once. The match uses current PCO household links, with individual matching for absent or ambiguous households. Unmatched plans stay in the denominator. A Children’s or Students attendee check-in from the submission date through the window end is household evidence. It does not confirm the submitting adult attended. Only closed windows contribute to conversion. I’m New and Next Steps show separate, potentially overlapping subsequent online actions. Missing evidence leaves attendance unknown.

The scheduled `centralReportingEngagementSync` runs Mondays and Thursdays at 7:30 a.m. Chicago time using completed local days. It reads the three Check-Ins events and People forms 335256 (Plan A Visit, date field 2428662), 340881 (I’m New) and 324465 (Next Steps). It requires read access to those forms and the relevant household memberships. It processes identities in memory and stores aggregate visit cohorts for the current and two previous years and a dated Plan A Visit summary. New reports require a successful sync. An incomplete read leaves the previous results available with their original date. Check-Ins refreshes independently of People errors. Staff edits to attendance totals cannot alter individual return histories.

### Children’s Ministry Check-Ins

Open **Scoreboard → Children’s Ministry** to compare Sunday attendance with check-ins for the same Sunday. Report attendance as usual, including adults serving. Central collects **Children’s Ministry Check-Ins** on Mondays at 6:45 a.m. Chicago time from **Kingdom Kids Sunday Morning**. It adds regular and guest check-ins across the child rooms and services. A child checked in to both services contributes twice. Volunteer check-ins and the two volunteer rooms are excluded. Total Sunday continues to use the reported Children’s Ministry Attendance.

**Children’s Volunteer Check-Ins** counts everyone checked in with PCO’s Volunteer category, plus regular and guest check-ins in **Kids Church Assistants (7th grade and up)** and **Children’s Ministry Leader**. Counting only the Volunteer category would miss leaders and assistants recorded as regular attendees in those rooms. Each service counts separately. The volunteer figure is independent of both the child count and the reported attendance total.

Each run revisits the last three completed Sundays. A missing Sunday stays blank. A confirmed zero displays as zero. **Reporting → Weekly history → Sunday attendance** shows the figures together. Use **Correct** on a saved figure when needed. A staff correction takes priority over later automated updates.

The defaults use event `505265`, its twelve child rooms, and volunteer rooms `1046133` and `1046136`. To update volunteer rooms, set `REPORTING_PCO_CHILDREN_CHECK_INS_VOLUNTEER_LOCATION_IDS` to a comma-separated list of room IDs that do not overlap the child classrooms. For a different event, only PCO’s Volunteer category counts unless you supply the volunteer rooms. When rooms change, update `REPORTING_PCO_CHILDREN_CHECK_INS_LOCATION_IDS` with the comma-separated IDs of all child classrooms. To change events, set that list together with `REPORTING_PCO_CHILDREN_CHECK_INS_EVENT_ID`. Set `REPORTING_PCO_CHILDREN_CHECK_INS_LOOKBACK_WEEKS` to refresh one to eight completed Sundays. The Planning Center account needs read access to the event and its Check-Ins reports.

### Students Check-Ins

**Scoreboard → Students** and the **Students** report group show **Sunday Student Check-Ins** and **Wednesday Student Check-Ins** separately. Central counts regular and guest check-ins across the event’s session times, excluding volunteer check-ins. A student who attends two sessions contributes two visits. These figures do not change Total Sunday. Weekly history uses the actual date in Chicago, including Wednesday evenings that fall on Thursday in UTC. Monthly and annual averages also use the session date.

**Sunday Volunteer Check-Ins** and **Wednesday Volunteer Check-Ins** count the Volunteer category in the corresponding CSM event. Each appears alongside the student figure for its day.

The scheduled `centralReportingStudentCheckInsSync` runs Mondays and Thursdays at 7 a.m. Chicago time. Each run refreshes the latest three completed Sundays and Wednesdays. The defaults are CSM Sunday Morning (`896600`) and CSM Wednesday Night (`675962`). Both use event-wide session totals. Central saves aggregate counts only. A missing session leaves the reading alone, while an explicit zero is a report. **Correct** lets an editor change a collected value. Staff corrections take priority over later refreshes.

To change events, set `REPORTING_PCO_STUDENTS_SUNDAY_CHECK_INS_EVENT_ID` or `REPORTING_PCO_STUDENTS_WEDNESDAY_CHECK_INS_EVENT_ID`. Set `REPORTING_PCO_STUDENTS_CHECK_INS_LOOKBACK_WEEKS` to refresh one to eight completed dates per day. The Planning Center account needs read access to both events and their Check-Ins reports.

### Tracking volunteer participation

The Children’s Ministry and Students tabs show weekly volunteer counts, trends and monthly and yearly averages. In Coach Mode select a volunteer measure to see its dated history. One person serving at two sessions contributes two check-ins, so these counts measure how often people served. Neither ministry’s volunteer check-ins are added to Total Sunday.

When both measures are visible, the volunteer card divides that day’s child or student check-ins by volunteer check-ins. For example, 30 student check-ins and five volunteer check-ins give six student check-ins per volunteer check-in. This reflects the whole day and can vary by room and service. The ratio stays blank when either count is missing, the volunteer count is zero or the two counts come from different attendance configurations. A missing volunteer count from PCO leaves the existing volunteer report untouched.

## Planning Center People workflow counts

In Scoreboard, open the destination tab, switch to Coach Mode, and expand **Planning Center workflows**. A Reporting Admin can choose an active workflow and add a weekly count for entries, completions, or exits. Exits count removed cards. Each addition appears as a featured measure on that tab. Pause or resume a measure in the same panel. Pausing retains history.

The daily refresh runs at 6:15 a.m. Chicago time. It counts cards in Sunday–Saturday weeks using the recorded creation, completion, or removal time. Entries include ready, snoozed, completed and removed cards. Completion and exit counts reflect the cards currently in those stages. Reopening or restoring cards can revise a recent count. The collector refreshes the open week and the last three closed weeks by default. Only aggregate counts are saved. A detected source error leaves existing counts in place. If a card moves between stages during collection, the next successful refresh can correct the count within the lookback window. Staff corrections retain priority. Until the first successful refresh, the measure has no reading. The source account needs access to the workflow and its cards.

The existing deployment-configured pilot can run alongside these measures. `REPORTING_PCO_WORKFLOW_ID` and `REPORTING_PCO_METRIC_ID` continue to send completions to one existing nonfinancial weekly count measure for closed weeks. `REPORTING_PCO_LOOKBACK_WEEKS` selects 1–8 closed weeks for both sources.

Run `npm run test:reporting` for reporting, workbook and workflow tests. Run `npm run test:reporting-emulator` to verify that staff changes survive a second sign-in and are recorded in Firestore.

## Read the scoreboard

In Player Mode, each reported weekly value can show the signed change from the prior week and from the same reporting week last year. Sundays are matched by their order in the year. Holidays such as Easter can fall in different reporting weeks. A missing comparison report leaves that change blank.

Attendance and Weekly Giving default to the average of the latest four reporting Sundays through the selected cutoff, compared with the same four reporting Sundays last year. Each Sunday is matched by its ordinal within its own year. A comparison needs all four reports on both sides. A recorded zero counts. With missing Sundays the card shows the coverage and leaves the change unscored.

The Sunday figure stays neutral. In the four-week view, the change between the averages uses the existing 5% comparison band. Prior-Sunday and single-Sunday year-over-year changes remain visible in neutral text. On Whole Church the attendance total carries the trend color when featured, and its component breakdown stays neutral. **Compare weekly values with** also offers the prior week, monthly average and yearly average. Budget status continues to compare giving with the actual reported budget.

Open **Monthly and yearly averages** on an attendance or Weekly Giving card for the underlying averages, comparison with last year and number of weeks reported. A recorded zero contributes to the average. A missing report is excluded. Use **Previous month** to view the last completed calendar month.

By default, **Weekly Giving** appears on Whole Church and Stewardship with its own trend. **Giving vs. budget** uses the most recent offering and budget totals when both are dated the same day. Green indicates budget met, amber indicates 95% to under 100%, and red indicates below 95%. The signed budget variance uses those thresholds.

Baptisms is the latest confirmed total for the selected year. Its change compares with a prior-year total when available. Custom measures display their values and changes with neutral styling. Giving, budget and baptism year-to-date figures are dated snapshots.

Historical attendance totals from a documented single-service Sunday can be imported as `archived-worship` or `archived-sunday`. This preserves the church total without creating a figure for a service that did not meet. When all components are present, Central computes the totals from the component reports.

An offline private review can be generated with `npm run build:reporting -- /private/path/review.html /private/path/history.json`. Its JSON contains validated `observations` and a per-year `coverage` note. The historical file and review belong outside Hosting and version control. This review includes the supplied actuals and keeps practice edits in memory. The ordinary preview continues to use sample giving figures.
