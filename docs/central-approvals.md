# Central Approvals

Merged into `main` in PR #20 and deployed December 4, 2026. Central Approvals is
live at https://central.crosspointe.tv/approvals. The pilot and launch evidence
below records the checks completed before production release.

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

## Starting from Studio

Admin, Promotion Planner, Annual Planner, and Studio link to Approvals for users
with an explicit Approvals permission. Studio graphic and social-post editors
also show **Submit for Approval** to users who can create approval packages.

The Studio dialog collects a package title, reviewer emails, an optional brief,
and optional social-post copy. It renders the current artwork using Studio's PNG
exporter and uploads it privately. A carousel becomes one review item per slide,
in slide order; post copy becomes a separate copy item. Artwork checks must pass
before submission. The original Studio project stays open and editable.

**Send for review** saves and sends the artwork directly from Studio using the
existing automatic email/Pumble notification flow. **Save draft** prepares the
items without sending invitations; the success screen also lets you send later
without leaving Studio. **Open in Approvals** remains available for individual
assignments, additional items, and review history. Retrying an interrupted handoff
reuses the same draft, versions, and send receipt; expired uploads are replaced.
Studio remembers the association on the approval package. Opening the dialog
again selects the linked package; **Send revisions for review** adds immutable
versions and sends them to their existing reviewers. Identical PNG bytes and unchanged copy are skipped, so
unchanged approvals stay valid. Existing item assignments and feedback remain.
New slides may be added; omitted slides and blank copy do not delete review items.
Revisions are committed as one batch with a version check, so a concurrent edit
cannot be silently overwritten. Closed packages must first be reopened in Approvals.
Sending includes unsent drafts for the selected Studio artwork and included copy,
but excludes omitted or unrelated package items and already sent/queued versions.
Every send checks the exact versions prepared, so an edit made elsewhere between
saving and sending cannot accidentally be published by Studio. Notification
delivery continues asynchronously through the shared outbox.

For requests created before Studio associations existed, select the existing
request and explicitly match each graphic to its review item. This first update
records the association. Selecting **Create a new request** remains available.
Studio stays the editable working copy; previous rendered proofs are available
through the item version selector in Approvals. This does not add editable
project-history restoration to Studio.

Carousel slide identities now survive reordering, deletion, and reload using the
existing cloud `slideOrder` field. Deploy the updated Firestore rules before the
Studio bundle. Refresh existing Studio tabs after deployment before continuing
carousel work; older editors assumed the first slide was always called `primary`.

Local emulator browser checks covered a single graphic with post copy, a
carousel, private image rendering, desktop and 390px layouts, and Planner links.
The revision browser check changed Saturday to Sunday, moved the slide, reloaded
Studio, and verified V2 updated the correct item while V1 remained available.
Unchanged resubmission created no version, and explicit legacy matching retained
one package throughout. These draft operations produced no notification events.
Unit tests cover partial retries, upload recovery, permission gating, stale
batches, preserved feedback and assignments, and stable item ordering.
Direct-send browser checks also covered a new request, saving then sending a
revision inside Studio, and unchanged resubmission at desktop and 390px widths.
The local outbox delivered one invitation and one revision notice into a test
capture, with the image at sent V2 and unchanged copy at sent V1. Re-draining
created no duplicate delivery; no external email or Pumble transport was used.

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
and Auth belong to the shared project. Delivery is restricted to the approved
test inboxes, `tdickey@crosspointe.tv` and `rbaker@crosspointe.tv`. The initial
pilot excluded the Planning Center webhook; its Creative Request update was
deployed during the authorized launch checks below. The pilot does not publish
live Hosting or merge the feature branch. Access still requires authentication and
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
   --recipient=tdickey@crosspointe.tv --write` as one command. Add explicit
   `--additional-recipient=ADDRESS` flags for approved test participants. This writes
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
  test evidence; the real CATM footage check below also validates the preset.
  Authenticated byte-range requests returned 206 with the exact preview CORS
  origin; anonymous object reads returned 403. The worker published both staged
  items and removed their original uploads. See [Google's color conversion behavior](https://docs.cloud.google.com/transcoder/docs/how-to/convert-to-hdr).
- A labeled Pumble smoke-test invitation succeeded on both Pumble and email;
  the deployed outbox records both channels as sent. Provider-failure fallback
  remains covered by automated tests.

## Launch verification — December 3, 2026

- All six frontend builds passed without generated-file drift. The main workflow's
  unit/client/backend commands passed 909 tests before the final setup changes;
  the setup suite increased from nine to seventeen passing tests. All six emulator
  suites passed 95 tests. Three emulator-only Home Promotions tests skip in the
  unit command and pass in the emulator command. Node 22.23.5 checks passed the
  final setup (17), Approvals (79), and Planner (207) suites plus syntax.
- Production-domain media CORS is applied and verified; no APIs, IAM grants, or
  service accounts remain to provision. Existing CORS and private object
  permissions were preserved.
- Planning Center subscription `887360` is active for Form Submission creation,
  uses the direct `planningCenterPlannerWebhook` callback, and has the matching
  signing secret. Its account can read Creative Request `1138857`. The updated
  receiver is deployed. User-approved submission `48334106` created source
  `pco_1138857_48334106` with the correct title and answers. No history was imported.
- That source created labeled test package `pkg_ddd3a80c775e59783b18b7a7e108f79e`.
  Riley Baker received the initial copy and image review invitation. A separate
  Tyler-only item was approved by the test harness and explicitly labeled as an
  automated assignment check. Riley's actual review and the revision checks are
  recorded below; his decisions have not been simulated.
- Tyler's Approvals preference was temporarily email plus Pumble for this test
  and was restored to email-only after completion. Riley has no linked Pumble
  account and receives email.
- Real CATM footage passed the deployed pipeline and browser checks described below.

### Revision cycle verification — December 4, 2026

- Riley submitted a combined review: copy v1 requested changes and image v1 was
  approved. The copy comment selects exactly `Saturday` and requests `Sunday`;
  the image comment retains its normalized pin location. Both decisions were
  saved together, while the Tyler-only item remained approved.
- The requester notification was delivered once, on its first attempt, through
  both email and Pumble. The actual Gmail message and Pumble message were inspected:
  both report changes requested and name the copy and image items. No unrelated
  reviewer was notified. Delivery was verified before revising, since obsolete
  notification content is intentionally suppressed after a version changes.
- At 10:00 a.m. Central, only the copy was revised from `Saturday` to `Sunday` and
  sent as v2. A before/after comparison confirmed the image and Tyler-only item,
  including their decisions and versions, were identical. Copy v1 and its comment
  and changes-requested decision remain in history.
- Exactly one revision event was created for Riley, containing only copy v2.
  Email delivery succeeded on attempt one at 10:00:34 a.m. Central. Riley then
  genuinely approved v2 at 10:04:33 a.m. Central, completing the package. His
  image v1 approval and the complete copy v1 feedback history were preserved.
- Exactly one completion event notified Tyler through both email and Pumble on
  attempt one at 10:05:27 a.m. Central. Both actual messages were inspected and
  correctly list the three current items. No redundant review-submitted event
  or completion message to Riley was created. The package contains all three
  current approvals; cleanup is scheduled for exactly 30 days after closure.
  Tyler's original email-only preference has been restored.
- Independent code review found no actionable delivery issue; six focused existing
  tests passed. These cover revision isolation, stale-version rejection, notification
  routing, and completion behavior. An original invitation link stays package-scoped
  and reusable; submitting an obsolete item version must be rejected.
- Clicking the completion notice exposed a Pumble bare-URL parsing issue: it
  truncated the preview hostname at its double hyphen. Approval notifications
  now use an explicit Pumble link while email retains ordinary URLs. A labeled
  bot-message test and native Pumble click verified the complete preview URL
  opens Central. The regression covers guest fragments, plain email bodies,
  dispatcher routing, and message limits. All 80 Approvals tests pass, including
  under Node 22.23.5, along with the focused lint/syntax checks. Independent review
  of the fix found no material issue and independently passed all 19 notification
  tests. Both notification functions were updated in the restricted pilot;
  live Hosting and the two-person recipient allowlist were unchanged.
- The separate requester/reviewer cycle is complete. Main/dev run the deploy
  workflow; this feature branch has no required CI status rollup. Merging still
  requires the normal final PR review and release decision.

### Real CATM video verification

- Used the authorized Drive original `CATM01_A-CHRISTMAS-CAROL_VENUE_CLIP_20261125.mov`
  in its own labeled package `pkg_6300690d497664c1652f69f72f5accb8`. The download's
  MD5 matched Drive (`c33587eadca96655b8ddae1e7355df6a`). The source is a 144.978-second,
  1920×1080 HEVC MOV with stereo AAC; this exercised real transcoding, not copying
  an already compatible MP4. Riley's separate test package was not changed.
- The deployed worker succeeded on attempt one. Cloud encoding took 70 seconds;
  scheduled validation then made the staged item available automatically. The
  H.264/AAC MP4 is 50,617,968 bytes versus the 357,148,779-byte source: 85.83% smaller.
  The current CRF 22 preset was retained.
- Both files fully decoded with 4,345 frames, preserved 1080p framing and SDR
  BT.709 color, and measured approximately 29.97 fps. The maximum paired video
  timestamp difference was 0.119 ms; movie duration differed by 3.833 ms. The
  parser's rounded 30 fps output value reflects the shortest sample interval,
  not cumulative playback drift.
- Full-clip SSIM was 0.991125. Samples at 15, 72, and 126 seconds preserved framing
  and color. Fine texture softened in the closing red curtain (minimum frame
  SSIM 0.8551); this is a lossy review copy, not an archival master. Stereo audio
  retained −27.4 LUFS integrated loudness and 13.7 LU loudness range. Three waveform
  checkpoints measured no audio lag at 12 kHz resolution; true peak changed from
  −6.3 to −6.1 dBFS.
- In the deployed preview, Chrome loaded and played the private video, sought
  forward, saved a test comment at exactly 24.15577 seconds, and returned to that
  position when its timestamp was clicked. The comment and jump survived reload.
  Anonymous video reads returned 403. Central removed its temporary source after
  validating the output; the original file in Drive was untouched.
- The technical test was explicitly labeled and closed through the reviewer UI.
  Its cleanup due time equals closure plus exactly 30 days. Actual future deletion
  has not elapsed; cleanup behavior is covered by the existing automated tests.
  The temporary browser-test magic link was revoked after use.
- This real source was landscape. Portrait orientation and rotation remain covered
  by the separately verified synthetic portrait upload; an authored portrait short
  was not part of this CATM quality sample.

## Production release

The workflow writes existing provider settings from `FIREBASE_FUNCTIONS_ENV`,
then runs `node scripts/prepare-approvals-release.mjs --write`. The helper preserves
unrelated settings, sets the canonical Central URL and live delivery, and removes
the pilot recipient restriction. Both main and dev use the same configuration
because they deploy the same backend. Competing Approvals settings in
`functions/.env.crosspointe-central` are rejected. Without `--write`, it reports
a read-only plan; it never deploys anything. The provider secret does not need
to be replaced to activate Approvals delivery.

The separate reviewer cycle and initial production deployment are complete.
Main runs the checks and deploys automatically. Tyler currently
has creator permission; additional creators can receive Approvals access through
Central Admin. The Planning Center runbook is `planning-center-form-requests.md`.

Preview channel expiration does not remove shared functions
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
