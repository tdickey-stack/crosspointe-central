# Central Reporting and Central Scoreboard

The staff workspaces live at `/reporting` and `/scoreboard`. Both use the same metric definitions and dated observations. A Central admin can grant Scoreboard viewing, Reporting editing or management, and financial access individually in Admin Users. Financial data requires an explicit finance grant. Coach Mode shows the metrics assigned to the selected tab and available to the signed-in staff member.

## Try the working model

Run `npm run build:reporting -- /tmp/central-scoreboard-preview.html` from the repository root with dependencies installed. Open the resulting HTML file locally. Its Reporting and Scoreboard screens share practice data in the browser. Giving numbers in the preview are illustrative. On a local Hosting emulator the same preview is available at `/scoreboard?preview=1`. Authenticated Hosting uses the reporting API and Firestore. The live store starts empty.

## Enter and import figures

Select a date and enter a value or a correction. Attendance and weekly financial entries use the Sunday starting that week. Baptisms are a dated year-to-date total, so enter 53 as of December 4, 2026 to establish the confirmed starting point. The scoreboard uses the latest baptism report through the selected date in that year.

Reporting accepts Cathy’s weekly attendance layout, Don’s annual budget and attendance layout, and Excel sheets with Date, Metric, and Value headers. For Cathy’s file, confirm its Sunday in the import preview. Combined Worship adds the two worship services. Total Sunday adds Children’s, which includes adults serving as reported. Weekly event totals and the separate youth line stay out of that calculation. Import retains weekly offering, the reported year-to-date offering, and the year-to-date budget. For custom workbooks, use metric names or IDs and percentage values on a 0–100 scale.

Review the preview and select specific corrections before confirming. Identical values are skipped. Each confirmation accepts up to 200 observations atomically. Larger imports remain open for the next batch. The selected year limits the displayed history. A conflict requires reviewing the current saved value. Manage Measures controls the ministry, frequency and unit at creation and allows subsequent changes to board placement.

## Optional Planning Center pilot

A scheduled Function checks for `REPORTING_PCO_WORKFLOW_ID` and `REPORTING_PCO_METRIC_ID`. To configure a pilot, select one People workflow, create a nonfinancial weekly count measure, and use its saved metric ID as the destination. The source account behind Central’s PCO secrets needs read access to that workflow and its completed cards. With no configuration the function performs no source requests or writes.

The daily check uses America/Chicago and counts unique workflow cards by completion timestamp for the most recent three closed Sunday–Saturday reporting weeks. `REPORTING_PCO_LOOKBACK_WEEKS` accepts 1–8. An incomplete source read cannot publish a partial count. Manual corrections take precedence over subsequent synchronizations. Verify the first weekly count against Planning Center before relying on this measure at staff meeting.

Run `npm run test:reporting` for reporting, workbook and workflow tests.
