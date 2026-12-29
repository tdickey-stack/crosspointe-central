# CrossPointe Central

CrossPointe Central is a Firebase-hosted church hub app with:

- Firebase Hosting for the public app and admin dashboard
- Cloud Functions for the API, approvals, invites, and integrations
- Firestore for published content, admin data, and settings
- Planning Center and YouVersion integrations

## Source Of Truth

This repository is intended to be the source of truth for the project.

- `main` should represent production-ready code
- pushes to `main` can deploy automatically through GitHub Actions
- the live deploy target is `crosspointe-central`

## Project Structure

- `public/`: public site and admin dashboard assets
- `functions/`: Firebase Cloud Functions backend
- `src/`: source for generated frontend assets like the YouVersion reader
- `docs/`: project notes and bootstrap docs

## Backend Data Reference

The canonical Firestore path map, document shapes, and content/admin upsert
flows are documented in:

- `docs/backend-data-schema.md`
- `docs/planning-center-registrations.md`

First-admin setup and older editor-specific examples remain in:

- `docs/admin-firestore-bootstrap.md`

## Local Development

Install the web dependencies:

```bash
pnpm install
```

Install the Functions dependencies:

```bash
npm ci --prefix functions
```

Start the local emulators:

```bash
pnpm run emulators:full
```

With Firestore running, copy the currently visible live Campaigns and Serve
Needs into the local emulator for Print Mode testing:

```bash
pnpm run seed:print-mode-live
```

This reads the public live API and writes only to a loopback Firestore emulator
(port 8080 by default). Rerun it to refresh the copied entries. It preserves
local-only entries and does not remove items that have since disappeared from
the live site. It does not copy interest submissions or change production data.

### Everyday Bible and READ

The Bible tab opens the standalone reader. Share a passage with
`/bible?passage=ACT.21.27-22.22` or a plan with
`/bible?devotional=unashamed`. A passage can span up to five chapters in one
book. The devotional reader defaults to ESV and keeps its translation and
reading progress on this device. The regular reader keeps its own bookmark.

Open **Central Admin → Content → Devotionals** at `/admin/devotionals`.
The READ card in Keyword Manager links there. Existing Keyword Manager
permissions control access. Edit a day’s Read,
Reflect and Respond sections, customize the reply, then choose Linked posts.
Saving a draft leaves current replies unchanged. Publishing makes that plan
current for Facebook and Instagram DMs. A READ comment receives the plan
published for that specific post. Unassigned comments receive no READ reply.
Create a new plan for each week to preserve historical links. Republishing an
older plan makes it current again.

Use **Duplicate** for a new week with fresh progress and no linked posts.
**Publishing** uses America/Chicago time. Scheduling freezes a copy of the
plan, reply and post assignments. Later draft saves leave the scheduled copy
alone. Reschedule to replace it. The API and READ webhook compare the
publication time with the server clock on every request. Unpublish removes
the release and retains the draft and participation totals.

**Overview → Reader participation** counts one browser per plan starting
with its first assigned passage open or explicit completion. It shows how
many browsers have marked at least one day, all days and each individual day.
Undo updates the counts. Completion rate is finished divided by started.
The browser stores a random token per plan. The progress endpoint receives
that token, and Firestore stores a hash and progress group under
`centralDevotionalMetrics`. Only the staff endpoint returns totals. Counts
are estimates and are unavailable when browser storage is disabled.

The example plan in `functions/devotional-seed.js` starts as a staff-only draft.
Admin saves draft, scheduled and published snapshots in `centralDevotionals`
and records the current and per-post routes in `centralDevotionalRouting`.
The public endpoint `GET /api/devotionals` returns published readings.
Meta delivery uses the existing social keyword and live delivery settings.

Build both browser bundles with `pnpm run build:youversion` and
`pnpm run build:sermon-links`. Run `pnpm run test:public-navigation` and
`pnpm run test:social-replies` before releasing.

Quick syntax check:

```bash
pnpm run check:syntax
```

## Functions Configuration

Non-sensitive local Functions settings live in:

- `functions/.env.example`
- `functions/.env` for local values

Sensitive local emulator values live in:

- `functions/.secret.local.example`
- `functions/.secret.local` for real local values

Deployed sensitive values live in Google Cloud Secret Manager. Do not commit
either local values file. See `docs/functions-secrets.md` for setup, rotation,
and developer handoff instructions.

## GitHub Deployment

[Deploy Firebase](.github/workflows/firebase-deploy.yml) runs on pushes to
`main` and `dev` and supports manual dispatch on those branches.

- `main` deploys live Hosting, Functions, Firestore and Storage. Pushes with
  the `Deploy Next Steps pilot` prefix run the existing targeted release.
- `dev` publishes only the 30-day Firebase Hosting preview. **The preview
  still uses production services and data.** Use local emulators for test
  writes, notifications or backend changes.
- [Deploy Firebase Hosting](.github/workflows/firebase-hosting-deploy.yml)
  publishes Hosting manually, live on `main` or preview on `dev`.

See [GitHub Actions setup](docs/github-actions-firebase-setup.md) for
deployment settings and verification. The local `deploy:live` and
`deploy:firestore` commands target production regardless of Git branch.

## Manual Live Deploy

If you ever need to deploy from a local machine:

```bash
pnpm run deploy:live
```
