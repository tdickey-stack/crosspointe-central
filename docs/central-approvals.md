# Central Approvals

Implemented on `codex/central-approvals`; not deployed or merged into `main`.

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

Guests use an emailed six-digit code without gaining a Central Admin account.
Codes expire after ten minutes and have attempt/rate limits. Guest proof lasts
seven days, requires current package membership on every request, and stops
granting access thirty days after closure. Staff can use their existing Google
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
pnpm run test:admin-access
pnpm run test:planner
pnpm run check:syntax
```

The rules command uses the isolated `demo-central-approvals` Auth, Firestore and
Storage emulators. It exercises a real upload, email-code authentication, staged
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

## Cloud pilot setup still required

This branch does not enable services, change IAM, configure the live bucket,
send real messages, or deploy. The following work belongs to the cloud pilot:

1. Deploy the API, outbox trigger, three scheduled functions, Firestore indexes,
   Firestore/Storage rules, and Hosting together. New indexes must be ready
   before reviewers use the workspace. The API needs the existing Gmail secrets;
   notification functions use the existing Gmail/Pumble secrets.
2. Verify the actual runtime service account can sign short-lived Storage URLs
   (`iam.serviceAccounts.signBlob`) and can read/write/delete the review objects.
   The Service Account Credentials API must be enabled for keyless signing.
   [Google's signed URL setup](https://docs.cloud.google.com/storage/docs/access-control/signing-urls-with-helpers)
   describes the signing and object permissions.
3. Enable Transcoder, grant the processing runtime job create/get/list access,
   and verify its service agent can read sources and create review objects in
   the bucket. Keep bucket access private.
   [Transcoder access control](https://docs.cloud.google.com/transcoder/docs/access-control)
   documents the runtime and service-agent roles.
4. Add the actual Central origin to bucket CORS for signed-URL GET/HEAD and
   Range requests, preserving any existing CORS configuration. Confirm PDF
   fetches and video seeking work in browsers against the deployed bucket.
5. Confirm the Planning Center People form-submission webhook subscription
   delivers form `1138857` events to the existing endpoint. Historical requests
   need a separate deliberate import if desired.
6. Grant the initial creator's Approvals permission through Central Admin.
   Test one staff reviewer and one external email address using a mixed package.
   Verify real email, linked Pumble, fallback delivery, and feedback notifications.
7. Test a typical landscape video and a portrait short that actually require
   transcoding. Confirm orientation, audio, legibility, seeking, and retry after
   a deliberately failed test job. Live Cloud Transcoder has not yet been run.

`CENTRAL_APPROVALS_BASE_URL` defaults to `https://central.crosspointe.tv`. A
separate pilot environment must set its own canonical origin and use a separate
Firebase project; the existing `dev` Hosting channel shares production services.
Do not assume a Hosting preview isolates notifications or scheduled cleanup.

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
