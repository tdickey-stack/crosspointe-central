# Central Connect 0.2.0 · Local administration preview

## Try it

Open **Start-Admin.command** on a Mac with Node 24 or newer. Visit [Administration](http://127.0.0.1:43883/admin) and enter the 10-digit code shown in that Terminal window. Keep the code private. Each launch creates a new code. A sign-in lasts 30 minutes, and a new sign-in replaces the previous session. Reloading the page requires entering the code again. Press Control+C in Terminal to stop the preview. Your settings stay on this Mac.

1. **Overview** starts with 56 adults, 64 devices and 93 person-days in a fictional Chicago week. Open **Scoreboard sample** to see the same weekly aggregates in Player and Coach views.
2. In **Devices**, search for 056. Pause Phone 056 and confirm. The weekly count drops to 55. **Visits** still shows the paused sessions. Resume that phone to restore 56.
3. In **System**, save a minimum visit of 45 minutes. Reopen the Scoreboard sample for 41 adults. The old Scoreboard tab keeps its selected threshold. Use **Download JSON** to inspect the six measures. Restore 20 minutes to return to the starting totals.
4. In **History**, review the device and settings changes. Stop and restart the preview to check persistence. The database initializes once. It never reseeds an existing versioned database.

This preview uses its own fictional data. It has no connection to Gringotts, UniFi, Planning Center or live Reporting. The existing NAS viewer on port 43882 is separate. Pausing a simulated enrollment recalculates the fictional week and never changes Wi-Fi access.

## Storage and calculation

The Mac launcher uses a dedicated directory under `~/Library/Application Support/CrossPointe Central Connect/admin-preview`. The directory must be private (0700). The service checks ownership and file permissions. SQLite uses a private `admin.sqlite` file (0600) with rollback journaling, foreign keys, strict tables and transactional migrations. The existing `simulation.json` start counter is independent. The preview relies on the Mac for disk protection. SQLite does not encrypt the file itself.

| Table | Purpose |
| --- | --- |
| participants | Opaque sample adult ID and adult eligibility flag |
| enrollments | One sample device token per enrollment, related participant, eligibility interval, sample consent and pause status |
| visits | Sample device sessions keyed by device and first observation, with last observation in UTC milliseconds |
| settings | One minimum duration, restricted to 10, 20, 30 or 45 minutes |
| audit | Timestamped pause, resume and threshold changes. A matching audit row commits in the same transaction as each effective change. |

Schema 1 uses SQLite application ID 0x43434e54 and user_version 1. Unknown databases and future versions fail closed. First run seeds 56 participants, 64 devices and 116 derived sessions. Every session is fictional. There are no contact details, hardware addresses, credentials or PCO IDs. No route accepts new participants or raw network samples. Simulation settings and history persist until this local preview data is removed.

The service rebuilds five-minute readings from the stored intervals and the known fictional coverage calendar. The existing presence calculator applies duration per device, then counts a participant once each local day across devices. A missing reading withholds the affected day and weekly report. The aggregate API and Scoreboard remain available independently on loopback. The protected admin API requires a short-lived in-memory session for row-level data and changes. The code is shown only with an interactive terminal on loopback. The default container starts without administration or SQLite initialization.

## Before a NAS administration release

This launcher is for one local operator. Remote administration needs authenticated HTTPS, named staff identities, role checks and per-actor audit records. Keep any future PCO mapping separate from device tokens. Design withdrawal, consent history, review and retention rules, record actual coverage explicitly, and verify encrypted backups and recovery before loading real data. Never infer a successful live reading from an empty set of visits. Test a separate deployment with its own private directory before upgrading the existing pilot. Reserve the Gringotts service identity 43781 and keep the parent dataset root-only.

## Development

From the checkout root, run `node --test tools/central-connect/*.test.mjs tools/central-connect/truenas/*.test.mjs`. Run `node tools/central-connect/truenas/build.mjs /path/to/new-context` with repository dependencies installed and copy Start-Admin.command next to the generated app directory. Keep the app folder and launcher together. The existing 0.1.0 NAS archive and configuration describe the deployed pilot and must not be retagged as this preview.
