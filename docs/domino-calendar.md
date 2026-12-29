# Domino Calendar

Open `/domino` to view published dates. The year menu includes older publications. Use `/domino?year=2027` to link to a specific year. The original 2027 Annual Plan remains available until the first publication for that year.

## Editing

Sign in with a Central account that can edit Annual Planner. Each year has one shared draft. When you return, the calendar opens your last saved draft on this browser if it’s still available. A link to a specific year or a selection from the year menu opens that year’s draft when one exists. **Exit** shows the published calendar. Choose **Resume draft** to return to the draft or **Edit calendar** to start one.

Edits autosave to that shared draft shortly after you apply them. Open forms stay private until you apply the changes. The toolbar shows when the draft is **Saved**. Choose **Save draft** to save immediately. **Publish** replaces that year's public calendar, including its admin notes and full planning schedule. Anyone with the link can read the publication. Keep private information out of it.

- Use **+ Key date** in the toolbar or **Add key date or note** in any group. To enter several dates, **Add another** applies the current entry to the draft and opens a fresh form. Each entry can be undone separately. A duplicate title and start date trigger a warning.
- Adding a key date or changing its start date selects the first Domino on or after that day. Dates beyond the last Domino stay with the last group. The same rule applies to admin key dates and linked schedule edits. To override the suggestion, choose **Group under** after setting the date.
- Changing a Domino’s start date regroups affected key dates and admin key dates under the next Domino, or the last one of the year. The preview shows each move before you apply it. The dates themselves stay fixed. Keys on the new start date, undated notes and custom groupings outside the normal date order stay put. Changing only the end date keeps groups intact.
- Use **Add Domino date** to create a Domino or **Promote** to turn a key date into one. Both preview and move all key dates and admin key dates starting after the previous Domino and before the new one. If the new Domino comes first, it gets all earlier key dates. Same-day items and undated notes stay put.
- Choose **History** to see the latest saved changes, who saved them and when in Central time. Search by editor or event and expand a save to see related changes. Opening History checks for newer saves without changing your open draft. Edits saved together appear in one entry. Earlier edits from the Undo stack may have no recorded editor or time. Only draft editors can see this list. Publishing or discarding clears it.
- In **History**, choose **Name** on the current or any restorable saved version. Give it a unique name of up to 80 characters, such as “Staff review”. Search by name or open **Named** to find, preview and restore it. Use **Rename** to change or remove the name.
- Each shared draft can keep up to 20 named versions. They remain available as older autosaves expire. Removing a name also removes the protected copy. Publishing or discarding clears all named versions for that draft.
- In **History**, choose **Preview** next to a saved version to review the changes. **Restore version** creates a new shared draft revision containing the selected dates, groupings, notes and planning schedule. Published dates stay the same. To reverse a restore, choose **Undo** or restore the prior version from History.
- **Undo points** lets you preview and restore the draft just before an individual edit, even if multiple edits were saved together. **Summary only** means there’s no exact saved version for that entry. Older drafts may still have Undo points. Wait for pending changes to save first. If another editor saved in the meantime, reload the latest draft before restoring.
- Choose **Undo** or press **⌘Z** or **Ctrl+Z** to reverse an edit. One undo reverses an addition, deletion, date change, promotion or demotion along with any regrouping. Choose **Redo** or press **⇧⌘Z**, **Ctrl+Shift+Z** or **Ctrl+Y** to restore an undone edit. A new edit clears Redo. Undo and Redo autosave with the draft and are shared by everyone who can edit that year. Reopening the draft restores up to 50 steps, including edits by other contributors. Large edits may leave room for fewer steps. Publishing or discarding clears that year’s history. Older drafts start tracking history with their next edit.
- Choose **Demote** to turn a Domino into a key date. It moves with all its key dates and notes to the next Domino. You can change the destination before confirming. If there’s no later Domino, choose a destination yourself.
- Choose **Edit date** and then **Remove** to delete a Domino. Its key dates, admin key dates and notes move to the next Domino. The confirmation names the destination. You can override it before clicking **Remove**. If there is no later Domino, choose another group first. Removing a Domino also removes its own linked schedule row.
- A linked schedule row and its calendar entry share dates. Edit either to move both. Check planning meetings, related dates and wording separately.
- **Exit** and switching years save pending changes first. Wait for **Saved** before closing the tab. If saving fails, keep the tab open and choose **Retry save**. The editor also retries when the connection returns. **Discard draft** deletes the whole shared draft and leaves the publication intact. If another editor saved first, preserve your unsaved changes separately and reload before reapplying them.

## Making a year

Choose **New year** while viewing a published calendar. Set the year and choose a starting point. A draft or publication for that year must be opened from the year menu instead.

- Copy the displayed publication to propose similar weekdays or the same month and day. The original Easter and Christmas entries follow Easter Sunday and the first Sunday of Advent. Full months stay intact. Review dates and notes before publishing. Old schedule rows are omitted.
- Select Annual Planner events and classify each as Domino, key date, or skipped. The first active phase or milestone supplies the dates. The full schedule is optional. The import is a one-time copy and never changes Annual Planner.
- Start blank and add Domino dates, then key dates and staff notes.

## Development

Run `pnpm build:domino`, `pnpm test:domino` and `pnpm test:domino-emulator`. On a local static server rooted at `public/`, open `/domino.html?preview=1`. Preview saves stay in browser storage and the maker uses sample events when local Annual Planner is empty.

Hosting serves the client and rewrites `/api/domino` to `centralDominoCalendar`. Release both together. The function owns `centralDominoYears/{year}`, which is denied to direct clients. GET returns published calendars only. Authenticated POST checks active Annual Planner access and a per-year revision. Legacy propose access permits shared drafting. Publishing requires edit, approve or admin. Discard retains the revision to reject stale writes. The original calendar requires no database migration.

The draft and both history stacks save in one revision. Each stack stores row changes starting at the saved calendar, with the next action first. History is stored as a private JSON string capped at 160,000 UTF-8 bytes. Older clients that save without history clear it so stale steps cannot be applied to a different version.

Each successful draft save adds an activity entry derived from the previously stored calendar and the submitted calendar. The server supplies the signed-in editor’s name and save time. The local preview labels saves **Local preview**. The most recent 50 entries fit within a 48,000-byte limit. Large saves may shorten the list or summarize additional changes.

The private document `centralDominoYears/{year}/history/versions` stores reverse changes between committed drafts, independently of the Undo stack. The archive retains up to 49 previous versions plus the current draft, subject to a 900,000-byte limit on the archived changes. The `version` and `restore` requests require the active draft revision and either a prior revision number or an Undo step count. The server reconstructs the target. Restoring, recording the change, and archiving the previous draft are atomic. Publishing or discarding deletes the archive.

The `nameVersion` request checks the draft revision and expected previous name. It records the name and original save details on the year document and protects the calendar in `centralDominoYears/{year}/namedVersions/{revision}`. The server obtains the snapshot from the current draft or archive. Naming does not create another save or Undo step. Public reads exclude names and snapshots. Removing a name, publishing or discarding deletes the corresponding snapshots in the same transaction.
