# Central Reporting and Central Scoreboard

The staff workspaces live at `/reporting` and `/scoreboard`. Both use the same metric definitions and dated observations. A Central admin can grant Scoreboard viewing, Reporting editing or management, and Stewardship access individually in Admin Users. Giving figures require the Reporting stewardship permission. Coach Mode shows the metrics assigned to the selected tab and available to the signed-in staff member.

## Try the working model

Run `npm run build:reporting -- /tmp/central-scoreboard-preview.html` from the repository root with dependencies installed. Open the resulting HTML file locally. Its Reporting and Scoreboard screens share practice data in the browser. Giving numbers in the preview are illustrative. On a local Hosting emulator the same preview is available at `/scoreboard?preview=1`. Authenticated Hosting uses the reporting API and Firestore. The live store starts empty.

## Enter and import figures

Select a date and enter a value or a correction. Attendance and weekly financial entries use the Sunday starting that week. Baptisms are a dated year-to-date total, so enter 53 as of December 4, 2026 to establish the confirmed starting point. The scoreboard uses the latest baptism report through the selected date in that year.

Reporting accepts Cathy’s weekly attendance layout, Don’s annual budget and attendance layout, and Excel sheets with Date, Metric, and Value headers. For Cathy’s file, confirm its Sunday in the import preview. Combined Worship adds the two worship services. Total Sunday adds Children’s, which includes adults serving as reported. Weekly event totals and the separate youth line stay out of that calculation. Import retains Don’s weekly offering as **Weekly Giving**, along with the reported year-to-date offering and budget. A blank weekly offering stays blank. An explicit zero counts as a report. For custom workbooks, use metric names or IDs and percentage values on a 0–100 scale.

Review the preview and select specific corrections before confirming. Identical values are skipped. Each confirmation accepts up to 200 observations atomically. Larger imports remain open for the next batch. The selected year limits the displayed history. A conflict requires reviewing the current saved value. Manage Measures controls the ministry, frequency and unit at creation and allows subsequent changes to board placement.

## Optional Planning Center pilot

A scheduled Function checks for `REPORTING_PCO_WORKFLOW_ID` and `REPORTING_PCO_METRIC_ID`. To configure a pilot, select one People workflow, create a nonfinancial weekly count measure, and use its saved metric ID as the destination. The source account behind Central’s PCO secrets needs read access to that workflow and its completed cards. With no configuration the function performs no source requests or writes.

The daily check uses America/Chicago and counts unique workflow cards by completion timestamp for the most recent three closed Sunday–Saturday reporting weeks. `REPORTING_PCO_LOOKBACK_WEEKS` accepts 1–8. An incomplete source read cannot publish a partial count. Manual corrections take precedence over subsequent synchronizations. Verify the first weekly count against Planning Center before relying on this measure at staff meeting.

Run `npm run test:reporting` for reporting, workbook and workflow tests.

## Read the scoreboard

In Player Mode, each reported weekly value can show the signed change from the prior week and from the same reporting week last year. Sundays are matched by their order in the year. Holidays such as Easter can fall in different reporting weeks. A missing comparison report leaves that change blank.

Attendance and Weekly Giving use the year-to-date weekly average as their default benchmark. Green **Good** means more than 5% above the benchmark. Yellow **Monitor** includes both ends of the 5% band. Red **Bad** means more than 5% below. Use **Compare weekly values with** to switch to the monthly average or prior week. The headline color follows that selection, and each signed change shows its own comparison status. A missing or nonpositive reference leaves the number neutral. An average needs at least two reports before it can color a weekly reading. The period follows the reporting Sunday, so a Friday in early December can still show the last Sunday in November against the November average. The same-week-last-year difference appears when both reports exist.

Open **Monthly and yearly averages** on an attendance or Weekly Giving card for the underlying averages, comparison with last year and number of weeks reported. A recorded zero contributes to the average. A missing report is excluded. Use **Previous month** to view the last completed calendar month.

By default, **Weekly Giving** appears on Whole Church and Stewardship with its own trend. **Giving vs. budget** uses the most recent offering and budget totals when both are dated the same day. Green indicates budget met, amber indicates 95% to under 100%, and red indicates below 95%. The year-to-date giving figure and percentage use those budget thresholds in every comparison view.

Baptisms is the latest confirmed total for the selected year. Its status uses a comparable prior-year total when available. Custom measures display their values and changes with neutral styling. Giving, budget and baptism year-to-date figures are dated snapshots.

Historical attendance totals from a documented single-service Sunday can be imported as `archived-worship` or `archived-sunday`. This preserves the church total without creating a figure for a service that did not meet. When all components are present, Central computes the totals from the component reports.

An offline private review can be generated with `npm run build:reporting -- /private/path/review.html /private/path/history.json`. Its JSON contains validated `observations` and a per-year `coverage` note. The historical file and review belong outside Hosting and version control. This review includes the supplied actuals and keeps practice edits in memory. The ordinary preview continues to use sample giving figures.
