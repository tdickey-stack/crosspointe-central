# Central Approvals

Implemented on `codex/central-approvals`. The restricted cloud pilot is deployed;
the branch has not been merged into `main` and live Hosting is unchanged.

## What is included

Approvals is a dedicated Central workspace at `/approvals`. A creator builds a
package with a shared brief, optional deadline, and individually assigned review
items. Items can be images, videos, copy, PDF proofs, or webpage screenshots with
an HTTPS link. Ready items can be sent independently of the rest of the package.
Light and dark themes follow the device's system appearance automatically,
including changes while the workspace is open. Proof images and PDFs retain
their original colors.

Reviewers can leave image pins, PDF page pins, exact copy selections, video time
comments, and general comments. Comments refresh live. **Submit review** sends a
reviewer's selected decisions together. Every assigned reviewer must approve the
current sent version; revisions reset that item while retaining prior feedback.
Unsent versions remain private to package managers.

Central sends invitations, revision notices, review results, and grouped reply
notifications through its existing email and linked Pumble transports. Email is
the default and fallback. Failed deliveries are visible to the package manager
and can be retried. Only the requester and relevant reviewers receive messages.

Guests open their review directly from a private link in the invitation, without
typing an email address or access code. Links work for seven days and can be
reopened; expired links offer a replacement by email. Each link signs into an
isolated guest identity limited to that package, without a Central Admin account.
Guest proof lasts seven days from exchange, requires current membership on every
request, and stops granting access thirty days after closure. Staff can use their existing Google
sign-in. `pageAccess.approvals` controls creation and management: `edit` and
`approve` manage owned packages; `admin` manages all packages. No permission is
granted to existing users automatically.

New submissions to Planning Center Creative Request form `1138857` are imported
through the existing signed People form webhook. Intake preserves an allowlisted
brief and original request reference. Manual packages are also supported. This
release does not backfill historical submissions or write approval state to PCO.

## Video and storage behavior

- MP4 and MOV: up to 1 GiB and twenty minutes. JPEG, PNG, WebP and PDF: up to
  25 MiB. Still images must be at most forty megapixels and 16,384 pixels on
  either side. Stored bytes are inspected independently of browser metadata;
  images are fully decoded to reject corrupt or animated uploads.
- Efficient browser-compatible H.264/AAC MP4s, including silent MP4s, are copied
  without re-encoding. The normal pass-through ceiling is 1080p, thirty frames
  per second, and a bitrate target scaled from 4 Mb/s. Compatible clips under
  five seconds also use this path because Transcoder has a minimum duration.
- Other supported videos queue for Cloud Transcoder in `us-central1`, producing
  an H.264/AAC MP4 at up to 1080p with aspect ratio and source timing preserved.
  CRF 22 is the initial quality setting; inspect real church footage during the
  cloud pilot before treating it as a settled visual-quality choice.
- Original video uploads are removed only after the output is validated. Ready
  videos expire thirty days after package approval or cancellation. Comments,
  decisions, and nonvideo files remain. Reopening cancels scheduled deletion,
  but cannot restore files already deleted.
- Playback uses authorized URLs lasting thirty minutes, refreshed by the client.
  A previously issued URL remains usable until expiration even after access is
  removed. Firebase permanent download tokens are revoked before publishing.
- Cleanup removes abandoned uploads after twenty-four hours and failed video
  sources after seven days. Cleanup and reopening coordinate through a package
  lock to prevent deleting a newly reopened package's video.

## Local verification

Install root and Functions dependencies, then run:

```sh
pnpm run build:approvals
pnpm run test:approvals
pnpm run test:approvals-rules
pnpm run test:approvals-setup
pnpm run test:admin-access
pnpm run test:planner
pnpm run check:syntax
```

The rules command uses the isolated `demo-central-approvals` Auth, Firestore and
Storage emulators. It exercises a real upload, one-click link authentication, staged
send, versioned review, notifications, and efficient video copying. Messages are
captured in memory; cloud transcoding credentials are forbidden in the test.

For a UI-only preview, serve `public` locally and visit
`/approvals.html?preview=1`. The preview contains synthetic packages and supports
creator/reviewer switching. It only activates on loopback hosts, does not sign
in, and does not send messages. Use a server with HTTP Range support when testing
video seeking. The included short MP4 was generated locally for this preview.

Desktop and 390px phone layouts were checked in a rendered browser, including
PDF page pins, text selection, timestamp context, mixed review submission,
staged sending, and stale-version rejection. Backend and media unit tests cover
authorization, retry behavior, cleanup, and malformed uploads. See also
`central-approvals-security-audit.json` for the independent rules review.
Targeted Approvals ESLint checks pass. The repository-wide Functions lint has
pre-existing parser/style failures in `index.js` and `helpers/helpers.js`;
the existing JavaScript syntax and regression checks pass.

## Delivery configuration

Approvals uses the existing `central@crosspointe.tv` Gmail sender and linked
Pumble accounts. Reviewer notifications and replacement-link emails use
`CENTRAL_APPROVALS_BASE_URL`. Reviewer links contain a package ID and a random
bearer token in the fragment; they contain no recipient address. Only a hash of
the token is stored. The browser removes the fragment before loading Firebase,
then signs in automatically. Links are reusable to tolerate email scanners.
Owner notifications retain ordinary staff links. A forwarded link grants that
reviewer's access, so keep it private. Link expiry/revocation prevents new sign-ins;
current assignment and session expiry still govern an already-open session.

`CENTRAL_APPROVALS_DELIVERY_MODE` defaults to `disabled`. `pilot` requires an
explicit Central or Approvals preview origin and a nonempty
`CENTRAL_APPROVALS_ALLOWED_RECIPIENTS` comma-separated list. Both Gmail and Pumble
are checked against exact normalized addresses before delivery. Other Central
notifications are unaffected. `live` enables delivery to assigned reviewers and
requesters. Emulator messages are always captured locally.

Notifications recheck current assignment, sent version, and review decision
before delivery. Removed or superseded parts of a batch are omitted without
suppressing the remaining valid items. Long lists fit Pumble's message limit;
HTML emails retain the full visible list. Per-channel success is preserved
across retries, and a Pumble failure falls back to email.

## Cloud pilot — deployed December 3, 2026

The user approved the temporary preview and required backend setup. The pilot is
available at [Central Approvals preview](https://crosspointe-central--approvals-xw483i0w.web.app/approvals).
The channel expires January 2, 2027 at 10:14 p.m. America/Chicago. Its five
functions are active on the dedicated service account, all five indexes are
ready, the reviewed Firestore/Storage rules are deployed, and the preview
origin is authorized for Firebase sign-in and Storage CORS. Transcoder and IAM
Credentials are enabled. Bucket ACL/public-access settings were preserved.

The pilot uses the existing Firebase project `crosspointe-central` and a
30-day `approvals` Hosting channel. This is a temporary frontend, **not an
isolated backend**: its five new functions, security rules, indexes, storage,
and Auth belong to the shared project. Delivery is restricted to the
user-selected test inbox, `tdickey@crosspointe.tv`. The pilot deploy does not
publish live Hosting, modify the existing Planning Center webhook, or merge the
feature branch. Access to approval content still requires authentication and
current assignment or an Approvals management permission.

The prepared setup is reviewable without making any changes:

```sh
node scripts/approvals-cloud-setup.mjs --origin=https://central.crosspointe.tv
pnpm run test:approvals-setup
```

The cloud script defaults to read-only. With explicit `--apply`, it enables
Transcoder, creates `central-approvals@crosspointe-central.iam.gserviceaccount.com`,
and adds the required runtime permissions. Project grants are Datastore User,
Firebase Authentication Viewer, Eventarc Event Receiver, Logs Writer, and
Transcoder Admin. Bucket Object User is scoped to the existing bucket; secret
access is scoped to the four existing Gmail/Pumble secrets. The account can sign
its own short-lived Storage URLs and guest custom tokens. IAM bindings,
conditions and concurrency tokens are preserved. CORS adds GET/HEAD and Range
support for the selected origin while preserving existing rules. It does not
change object ACLs or make the bucket public.

The repeatable deployment procedure is:

1. Create the `approvals` channel with the Firebase CLI and record its actual
   HTTPS origin. Build the assets with `pnpm run build:approvals`.
2. Run `node scripts/prepare-approvals-pilot.mjs --origin=ACTUAL_ORIGIN
   --recipient=tdickey@crosspointe.tv --write` as one command. This only writes
   ignored local files: a Functions source snapshot, a private environment file
   with pilot overrides, an Approvals-only Hosting directory, a Firebase config,
   and an ordered deployment plan. It never changes `functions/.env` or the live
   Hosting configuration, and never runs a cloud command. Regenerate it after
   any subsequent source changes.
3. Review the generated `.firebase/approvals-pilot/plan.json`, then execute its
   argv commands after approval. These apply cloud setup, deploy the outbox
   trigger with retries, deploy the four remaining new functions plus rules and
   indexes, and publish only the `approvals` preview channel. Wait for indexes
   to be ready. Keep the generated environment file private.
4. Verify the Transcoder service agent's automatic provisioning and bucket
   access before the first transcode. Google notes that first use can take up to
   seven minutes. Check keyless signing, Firebase Auth authorized domains, PDF
   fetches, and video seeking against the real preview origin.
5. Grant the initial creator's Approvals permission through Central Admin if
   needed. Send the first invitation and one-click link test to the approved
   inbox. Exercise feedback, changes requested, revised items, approval, linked
   Pumble, and email fallback. Adding an external tester requires deliberately
   extending the pilot allowlist; being assigned alone cannot bypass it.
6. Test an ordinary landscape video and a portrait short that actually require
   transcoding, plus an intentionally failed test job and retry. Check visual
   quality, orientation, audio, seeking, source removal, and private outputs.
   Record actual provider and media results before expanding the pilot.

Verification so far:

- The live sign-in screen renders with the approved neutral dark theme. The API
  returns 401 without a session and 403 for an unapproved browser origin.
- The original live Hosting release is still `d931c25c2ca161b8`; only the preview
  was published. Creator permission `pageAccess.approvals=edit` was added to the
  approved target account without modifying other permissions.
- A clearly labeled five-item test package was created using the workflow
  service. The synthetic invitation outbox entry reached the approved inbox
  once, with populated text/HTML bodies and the correct preview package link.
  The original verification-code email also reached the inbox; the user confirmed
  that flow worked, then requested its replacement with one-click email links.
- The one-click update passed 79 unit/client tests and nine Auth, Firestore and
  Storage emulator tests. Independent access review found no actionable issues;
  see `central-approvals-magic-link-security-audit.json`. The five pilot functions
  and Firestore rules were updated, and preview version `2632757f37b92197` was
  published. The main Hosting version was rechecked and remains unchanged.
- A fresh one-click invitation and a replacement-link email reached the approved
  inbox through the deployed Central transports. Both contained the correct
  package-scoped fragment link; invitation text and HTML were populated. A
  separate temporary test link opened the deployed review automatically, reopened
  successfully, and retained its guest session after reload. Desktop and 390px
  phone rendering were inspected, including the invalid/expired link fallback
  and its working replacement-email request. The browser test link is revoked
  after verification; the links emailed to the user remain valid.
- The two untagged H.264/AAC test videos exposed a real Transcoder failure caused
  by forced SDR conversion. The worker now leaves color conversion unset to use
  passthrough, while retaining H.264/AAC MP4 output. Both unchanged originals
  succeeded on retry. Landscape output is 2,166,961 bytes (35.3% smaller) and
  portrait output is 2,153,314 bytes (35.7% smaller); each source was 3,349,430
  bytes. Both preserved eight seconds, thirty fps, display orientation, and
  measured audio levels. Full audio/video decoding passed, sampled frames
  showed no color shift, and SSIM was approximately 0.9926. This is synthetic
  test evidence; review real church footage before settling the quality preset.
  Authenticated byte-range requests returned 206 with the exact preview CORS
  origin; anonymous object reads returned 403. The worker published both staged
  items and removed their original uploads. See [Google's color conversion behavior](https://docs.cloud.google.com/transcoder/docs/how-to/convert-to-hdr).
- Pumble transport and fallback have passed automated checks. The pilot has sent
  email only; a live Pumble message has not been sent.

The existing signed Planning Center integration is implemented and locally
tested, but excluded from the initial email/media pilot deployment. Before the
main release, confirm the People form-submission subscription includes Creative
Request form `1138857` and deploy the updated `planningCenterPlannerWebhook`.
No historical backfill or real PCO submission is needed for the initial pilot.
For the approved main release, update the deployment environment secret
`FIREBASE_FUNCTIONS_ENV` with `CENTRAL_APPROVALS_DELIVERY_MODE=live` and the
production base URL, add the production origin to CORS, then merge/deploy using
the usual workflow. Preview channel expiration does not remove shared functions
or disable scheduled work; pause notification delivery explicitly if the pilot
is abandoned.

References: [Storage signed URL permissions](https://docs.cloud.google.com/storage/docs/access-control/signing-urls-with-helpers),
[Transcoder runtime and service-agent access](https://docs.cloud.google.com/transcoder/docs/access-control).

## Implementation notes

- Primary records are server-only. Browser Firestore subscriptions can fetch
  only per-package revision signals after current-membership checks. Storage
  rules permit only exact, reserved, write-once uploads; browser reads are denied.
- Commands carry UUID receipt IDs to make retrying mutations safe. Notifications
  use transactional outbox records, per-channel progress, leases and retries.
  A provider send followed by a process crash before recording success can still
  duplicate a message; external email/Pumble delivery is at least once.
- The first workspace list is bounded to the latest 200 matching packages.
  Large archives will need pagination. Webpage reviews are snapshots plus links;
  arbitrary websites are not embedded.
- Source modules are in `src/approvals` and `functions/approvals`. Rebuild the
  committed `public/approvals*` assets after frontend changes. PDF.js is bundled
  locally with its worker, fonts and license.
- The detailed API and behavior contract is in `central-approvals-contract.md`.
