import React, {useId, useMemo, useState} from "react";
import {MAX_SAVE_ENTRIES, isReportingSunday} from "../../functions/reporting/model.js";
import {
  MAX_WORKBOOK_BYTES,
  currentReportingDate,
  eligibleWorkbookObservations,
  extractWorkbookObservations,
  readReportingWorkbook,
  workbookImportDiff,
} from "./import.mjs";

const PREVIEW_PAGE_SIZE = 50;
const formatDate = new Intl.DateTimeFormat("en-US", {dateStyle: "medium", timeZone: "UTC"});
const formatNumber = new Intl.NumberFormat("en-US", {maximumFractionDigits: 8});
const formatCurrency = new Intl.NumberFormat("en-US", {style: "currency", currency: "USD"});
const plural = (count, noun) => `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`;

function displayValue(value, unit) {
  if (value === undefined) return "—";
  if (unit === "currency") return formatCurrency.format(value);
  return formatNumber.format(value) + (unit === "percent" ? "%" : "");
}

function PreviewTable({rows, approvals, batchKeys, onApprovalChange}) {
  return (
    <div className="reporting-import-table-scroll">
      <table className="reporting-import-table">
        <thead>
          <tr><th scope="col">Date</th><th scope="col">Metric</th><th scope="col">Saved value</th><th scope="col">Workbook value</th><th scope="col">Import action</th></tr>
        </thead>
        <tbody>
          {rows.map(({key, metric, values, sources, previous, action, approvalKey, entry}) => {
            const date = formatDate.format(new Date(entry.date + "T12:00:00Z"));
            return (
              <tr key={key}>
                <td><time dateTime={entry.date}>{date}</time></td>
                <th scope="row">{metric.name}</th>
                <td>{displayValue(previous?.value, metric.unit)}</td>
                <td>{values.map((value) => displayValue(value, metric.unit)).join(" / ")}
                  {sources.map((source) => <div key={source}><small>{source}</small></div>)}
                </td>
                <td>
                  {action === "add" && (batchKeys.has(key) ? "Add" : "Next batch")}
                  {action === "same" && "Already saved"}
                  {action === "ambiguous" && (sources.length > 1 ? "Workbook sources disagree" : "Workbook values disagree")}
                  {action === "replace" && (
                    <label className="reporting-import-replacement">
                      <input
                        type="checkbox"
                        aria-label={`Replace ${metric.name} on ${date}`}
                        checked={approvals.has(approvalKey)}
                        onChange={(event) => onApprovalChange(approvalKey, event.target.checked)}
                      />
                      {approvals.has(approvalKey) && !batchKeys.has(key) ? "Next batch" : "Replace"}
                    </label>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function ImportPanel({
  access,
  metrics,
  observations,
  selectedDate,
  today = currentReportingDate(),
  observationsYear = selectedDate.slice(0, 4),
  observationsReady = true,
  onDateChange,
  onSave,
}) {
  const titleId = useId();
  const [workbook, setWorkbook] = useState(null);
  const [fileName, setFileName] = useState("");
  const [weeklyDate, setWeeklyDate] = useState("");
  const [approvals, setApprovals] = useState(() => new Set());
  const [page, setPage] = useState(0);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [savedMessage, setSavedMessage] = useState("");
  const validWeeklyDate = isReportingSunday(weeklyDate) && weeklyDate <= today;
  const eligible = useMemo(() => workbook && eligibleWorkbookObservations(workbook, {
    metrics,
    financeEdit: access?.financeEdit === true,
    weeklyDate: validWeeklyDate ? weeklyDate : undefined,
  }), [workbook, metrics, access?.financeEdit, validWeeklyDate, weeklyDate]);
  const years = useMemo(() => {
    const dates = new Map();
    for (const {date} of eligible?.entries ?? []) dates.set(date.slice(0, 4), date);
    return dates;
  }, [eligible]);
  const year = selectedDate.slice(0, 4);
  const ready = observationsReady && String(observationsYear) === year;
  const rows = useMemo(() => {
    const entries = eligible?.entries.filter(({date}) => date.startsWith(year)) ?? [];
    return ready ? workbookImportDiff(entries, observations) : [];
  }, [eligible, observations, ready, year]);

  const staged = rows.filter(({action, approvalKey}) => action === "add" || (action === "replace" && approvals.has(approvalKey)));
  const batch = staged.slice(0, MAX_SAVE_ENTRIES);
  const batchKeys = new Set(batch.map(({key}) => key));
  const differences = rows.filter(({action}) => action === "replace").length;
  const same = rows.filter(({action}) => action === "same").length;
  const workbookConflicts = rows.filter(({action}) => action === "ambiguous").length;
  const additions = rows.filter(({action}) => action === "add").length;
  const pageCount = Math.ceil(rows.length / PREVIEW_PAGE_SIZE);
  const visiblePage = Math.min(page, Math.max(0, pageCount - 1));

  async function openWorkbook(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setReading(true);
    setWorkbook(null);
    setFileName("");
    setWeeklyDate("");
    setApprovals(new Set());
    setPage(0);
    setError("");
    setSavedMessage("");
    try {
      if (!/\.xls[xm]$/i.test(file.name)) throw new Error("Choose an .xlsx or .xlsm Excel workbook.");
      if (file.size > MAX_WORKBOOK_BYTES) throw new Error("Choose an Excel workbook under 20 MB.");
      const contents = readReportingWorkbook(await file.arrayBuffer());
      const imported = extractWorkbookObservations(contents, today);
      if (!imported.recognized) {
        throw new Error("This workbook doesn’t match a supported attendance, budget, Creative, or metric worksheet.");
      }
      setWorkbook(imported);
      setFileName(file.name);
      const preview = eligibleWorkbookObservations(imported, {metrics, financeEdit: access?.financeEdit === true});
      if (preview.entries.length && !preview.entries.some(({date}) => date.startsWith(year))) {
        onDateChange(preview.entries.at(-1).date);
      }
    } catch (issue) {
      setError(issue.message || "The workbook could not be read.");
    } finally {
      setReading(false);
    }
  }

  function changeWeeklyDate(value) {
    setWeeklyDate(value);
    setApprovals(new Set());
    setPage(0);
    setError("");
    setSavedMessage("");
    if (isReportingSunday(value) && value <= today) onDateChange(value);
  }

  function chooseYear(value) {
    setPage(0);
    setError("");
    setSavedMessage("");
    if (years.has(value)) onDateChange(years.get(value));
  }

  function changeApproval(key, checked) {
    setApprovals((existing) => {
      const next = new Set(existing);
      if (checked) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  async function saveBatch() {
    if (!ready || !batch.length || saving || access?.edit === false) return;
    setSaving(true);
    setError("");
    setSavedMessage("");
    try {
      const result = await onSave(batch.map(({entry}) => entry));
      setSavedMessage(`Saved ${plural(result.added, "new value")} and updated ${plural(result.changed, "value")}.` +
        (result.skipped ? ` ${plural(result.skipped, "value")} already matched.` : ""));
      setPage(0);
      setApprovals((existing) => {
        const next = new Set(existing);
        for (const {approvalKey} of batch) next.delete(approvalKey);
        return next;
      });
    } catch (issue) {
      setError(issue.message || "The import could not be saved. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="reporting-import" aria-labelledby={titleId} aria-busy={reading || saving}>
      <h2 id={titleId}>Import Excel</h2>
      <div className="reporting-import-controls">
        <label>
          <span>Excel workbook</span>
          <input type="file" accept=".xlsx,.xlsm" onChange={openWorkbook} disabled={reading || saving} />
        </label>
        {!!workbook?.weekly.length && (
          <label>
            <span>Sunday of the attendance report</span>
            <input
              type="date"
              value={weeklyDate}
              max={today}
              onChange={(event) => changeWeeklyDate(event.target.value)}
              disabled={saving}
              aria-invalid={!!weeklyDate && !validWeeklyDate}
            />
          </label>
        )}
        {years.size > 0 && (years.size > 1 || !years.has(year)) && (
          <label>
            <span>Workbook year</span>
            <select value={years.has(year) ? year : ""} onChange={(event) => chooseYear(event.target.value)} disabled={saving}>
              <option value="" disabled>Choose a year</option>
              {Array.from(years.keys()).reverse().map((sourceYear) => <option key={sourceYear}>{sourceYear}</option>)}
            </select>
          </label>
        )}
      </div>
      {!workbook && !reading && <p>Choose a weekly attendance report, an annual budget and attendance workbook, the Creative tracker, or a worksheet with Date, Metric, and Value in the first row. An optional Source column identifies the original report. Creative imports use completed months from the Monthly history tab. Use a metric’s name or ID. For percentages, enter an Excel percentage or a number from 0 to 100.</p>}
      {reading && <p role="status">Reading workbook…</p>}
      {!!workbook?.correctedYears?.length && <p>Dates use the budget year in the workbook header. The month and day sequence was verified against that year's Sundays.</p>}
      {!!fileName && <p>Previewing <strong>{fileName}</strong></p>}
      {!!workbook?.weekly.length && !validWeeklyDate && (
        <p>{weeklyDate ? "Choose a Sunday that has already occurred." : "Choose the Sunday covered by the attendance report to see its values."}</p>
      )}
      {years.size > 1 && <p>Review and save each workbook year separately.</p>}
      {years.has(year) && !ready && <p role="status">Loading saved values for {year}…</p>}
      {eligible?.invalid > 0 && <p>{plural(eligible.invalid, "workbook entry")} had missing or invalid report data.</p>}
      {eligible?.unavailable > 0 && <p>{plural(eligible.unavailable, "workbook value")} matched a metric unavailable for import.</p>}
      {eligible?.openMonth > 0 && <p>{plural(eligible.openMonth, "Creative value")} can be imported after the month closes.</p>}
      {eligible && !eligible.entries.length && (!workbook.weekly.length || validWeeklyDate) && <p>No report values are available to import.</p>}
      {rows.length > 0 && (
        <>
          <p>{plural(additions, "new value")} · {same.toLocaleString()} already saved · {plural(differences, "possible replacement")}{workbookConflicts > 0 && ` · ${plural(workbookConflicts, "workbook conflict")}`}</p>
          {differences > 0 && <p>Check Replace for each saved value you want to update.</p>}
          <PreviewTable
            rows={rows.slice(visiblePage * PREVIEW_PAGE_SIZE, (visiblePage + 1) * PREVIEW_PAGE_SIZE)}
            approvals={approvals}
            batchKeys={batchKeys}
            onApprovalChange={changeApproval}
          />
          {pageCount > 1 && (
            <div className="reporting-import-actions">
              <button type="button" onClick={() => setPage(visiblePage - 1)} disabled={visiblePage === 0}>Previous</button>
              <span>Page {visiblePage + 1} of {pageCount}</span>
              <button type="button" onClick={() => setPage(visiblePage + 1)} disabled={visiblePage === pageCount - 1}>Next</button>
            </div>
          )}
          {staged.length > MAX_SAVE_ENTRIES && <p>{plural(staged.length - MAX_SAVE_ENTRIES, "value")} will be available in the next batch.</p>}
          {staged.length > 0 && (
            <div className="reporting-import-actions">
              <button type="button" className="reporting-primary" onClick={saveBatch} disabled={saving || access?.edit === false}>
                {saving ? "Saving…" : `Confirm import of ${plural(batch.length, "value")}`}
              </button>
            </div>
          )}
        </>
      )}
      {savedMessage && <p role="status">{savedMessage}</p>}
      {error && <p className="reporting-error" role="alert">{error}</p>}
    </section>
  );
}
