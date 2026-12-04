# Central Approvals implementation contract

Status: Central Approvals was released to main and live Hosting on December 4,
2026. This contract includes the Studio revision integration.

## Product decisions

- Native Central Admin permission `pageAccess.approvals`: `edit`, `approve`, or
  `admin` can create/manage their own packages; `admin` can manage all packages.
  Missing permission grants no management access. Review assignment is separate.
- Manual packages and new Planning Center Creative Request form `1138857`
  submissions. Preserve source brief; no automatic PCO writeback or backfill.
- Packages contain individually assigned image, video, copy, PDF, or webpage
  items. Every assigned reviewer must approve the current sent version.
- Send selected ready items at different times. Changed content creates a new
  version and invalidates only that item's approvals. Historical comments and
  decisions retain their exact version. Draft versions are private to managers.
- Comments appear live; Submit review bundles decisions into one owner
  notification. Follow-up replies notify the counterpart with batching.
- Central sends all invitations and updates. Default email, optional linked
  Pumble preference. External guests use email. No designer assignment system.
- Guests open a private one-click email link and only access that package's
  assigned sent items plus the shared brief. Access ends 30 days after closure.
- Videos are processed in the background into H.264/AAC MP4 review copies.
  Already-efficient, compatible MP4s are copied without re-encoding.
  Delete temporary sources after validated processing; delete review videos
  30 days after closure, retaining comments, decisions and nonvideo assets.
  Reopening cancels pending cleanup. Media cleanup must recheck package state.
- The authorized pilot uses only the Approvals preview and the approved test
  inbox. Main merge and live Hosting publication remain outside this pilot.
  Local/emulator notifications are captured.

## Shared API

Same-origin `/api/approvals` accepts bearer Firebase ID tokens. Client handles
Google staff sign-in and `signInWithCustomToken` for isolated guest identities.
The server constructs actor `{uid,email,name,canCreate,isAdmin,guest,guestPackageId?}` from
verified auth plus current Central permissions; never accept actor from body.

GET without packageId returns `{actor,packages,sources,preferences}`. `packages`
are summaries visible to the actor, sources only to creators. GET with
`?packageId=ID` returns `{package,canManage}`. Package detail contains:

```js
{
  id, title, brief, dueDate, source, ownerUid, ownerEmail, ownerName,
  status, createdAtMs, updatedAtMs, closedAtMs, purgeAfterMs, revision,
  items: [{
    id, title, type, reviewers: [{email,name}], currentVersion, sentVersion,
    sendRequested, status,
    versions: [{version, type, text, url, assetIds, assets, createdAtMs, sentAtMs}],
    decisions: [{email,version,decision,summary,createdAtMs}],
    comments: [{id,version,authorEmail,authorName,text,anchor,parentId,
      resolved,createdAtMs}]
  }]
}
```

Types: `image`, `video`, `copy`, `pdf`, `webpage`. Dates: dueDate is YYYY-MM-DD
or empty; instants are integer milliseconds. Package statuses: `draft`,
`in_review`, `changes_requested`, `approved`, `canceled`. Item statuses additionally
include `processing`. Review decisions: `approved`, `changes_requested`.
Nonmanagers receive only their assigned sent versions/items and relevant history.
Source record: `{id,title,brief,submittedAtMs,formId,submissionId}`.

POST commands include a UUID `actionId` for safe retries and `packageId` where
applicable. Return `{package,canManage}` for package mutations. Commands:

- `createPackage`: title, brief, dueDate, optional sourceId.
- `updatePackage`: title, brief, dueDate.
- `saveItem`: optional itemId, title, type, reviewers, `content:{text,url,assetIds}`.
- `saveStudioItems`: projectId, entries (1–9) with unique source `key`, type,
  title, content, and SHA-256 fingerprint. Existing entries specify itemId and
  expectedVersion; their title and reviewers are retained. New entries specify
  reviewers. The server rejects stale versions, conflicting source associations,
  closed packages, and invalid assets before committing the entire batch. This
  command prepares drafts and never sends notifications.
- `sendItems`: itemIds, optional expectedVersions map `{itemId: positiveInteger}`
  with exactly the selected IDs. When provided, every version must match before
  any item is dispatched; stale batches fail atomically. Exact receipt retries
  remain successful after later edits. Studio supplies this map for direct send.
  Processing items wait; the backend dispatches only once the selected version's
  assets are ready. A processing failure remains visible.
- `comment`: itemId, version, text, optional parentId, anchor.
- `resolveComment`: itemId, commentId, resolved (manager only).
- `submitReview`: reviews array `{itemId,version,decision,summary}`; stale version
  decisions must fail atomically. No approvals on drafts or unsent revisions.
- `reopenPackage`, `cancelPackage`.
- `setPreferences`: email boolean, pumble boolean (at least one).
- `createUpload`: fileName, contentType, size. Returns
  `{assetId,storagePath,maxBytes}`; browser uploads with Firebase Storage SDK.
- `completeUpload`: assetId, optional metadata `{duration,width,height,frameRate}`.
  Server validates stored metadata independently; video triggers processing.
- `retryAsset`: assetId (owner/manager only).
- `retryNotification`: eventId (failed delivery, owner/manager only).

GET `?studioProjectId=ID` returns package summaries linked to a Studio project
and currently manageable by the caller. `studioProjectIds` on package headers
and `studioSource:{projectId,key,fingerprint}` on items are manager-only metadata,
not access grants. Keys identify a stable Studio slide or `caption` for copy.
Normal manual `saveItem` revisions clear the current fingerprint while retaining
the association. The browser skips identical linked content; the server still
enforces authorization, asset validation, and optimistic version checks.

Asset views: `{id,fileName,contentType,size,status,url,thumbnailUrl,error,
duration,width,height}` with private storage paths never serving as public URLs.
`url` is short-lived, authorized playback; support range requests/video seeking.
Accept JPEG/PNG/WebP, PDF, MP4/MOV. Initial limits 1 GiB/video, 25 MiB/image/PDF;
duration validation at 20 minutes. Preserve aspect ratio and source timing.

Anchors: `{kind:'general'}`; `{kind:'pin',x,y,page,assetId}` (x/y normalized 0..1,
page 1-based); `{kind:'time',seconds}`; `{kind:'text',start,end,quote}` offsets into
that immutable version's plain text. Validate against the version on the server.
Webpage content has an HTTPS preview url and one or more screenshot assets.
PDF renderer pins anchor to a rendered PDF page. No arbitrary website embedding.

## Guest access

Reviewer notifications contain `/approvals?packageId=ID#review=TOKEN`. The
256-bit random bearer token is stored only as a SHA-256 hash, expires in seven
days, and is reusable so email scanners cannot consume it. The browser removes
the fragment before loading SDKs, exchanges it automatically, and never persists
or logs the raw token. Only the invited package is accessible through that link.

POST `/api/approvals/access` `{action:'requestLink',packageId,email}` emails a
replacement link and returns generic success for unknown/unassigned addresses;
rate limit by email/package and IP. `{action:'exchangeLink',packageId,token}`
returns `{customToken}` after checking expiry, revocation, current membership,
cancellation and retention. Exchange is IP rate limited. Old code actions are
unsupported. Create a separate `approval-<package and email hash>` identity with
claims `approvalsGuest:true,approvalsEmail,approvalsPackageId,approvalsVerifiedAtMs`.
The verification timestamp must be a positive integer; proof lasts seven days
from exchange. Old unscoped guest sessions are rejected. Staff identity is
separate, and a guest can never inherit Central Admin privileges.

Use session persistence for guest auth, enforce package scope and membership on
every API/media request and Firestore signal read. Expiry or revocation prevents
new exchanges; it does not revoke an already-issued session. Existing sessions
can read canceled history within retention, but canceled packages issue no new
links. These are bearer links: anyone receiving a forwarded link can act as that
reviewer in that package. Owner notifications retain ordinary staff links.

## Data and responsibility boundaries

Use the existing Standard `(default)` database in `crosspointe-central`,
`us-central1`. Primary data is server-only; shared browser reads are confined
to revision signals, whose rules independently check current membership.

Collections: `centralApprovalPackages` (headers and current participantEmails),
items/versions/comments/decisions subcollections as appropriate;
`centralApprovalSources`; `centralApprovalAssets`; `centralApprovalEvents`
(notification outbox); `centralApprovalAccess` (OTP/rate limits);
`centralApprovalSignals/{packageId}` (only revision/updatedAtMs).
Storage prefix: `approval-assets/{packageId}/{assetId}/source.ext` and generated
outputs under the same asset prefix. All reads authorized; no permanent download
tokens. Upload authorization is server-created asset metadata, owner, size/type,
and write-once source path. Outputs are server-only.

Backend workflow module exports `createApprovalsService({firestore,now,resolveAssets})`
with `list(actor)`, `get(actor,packageId)`, `execute(actor,command)`,
`resumePending(packageId)`, and `importSource(source)` methods. resolveAssets
accepts `(actor,packageId,assetIds)` and returns validated asset views (URLs may
be empty while processing). Backend events are transactional, deterministic
outbox documents `{id,packageId,kind,recipientEmail,recipientName,actorName,
title,itemTitles,createdAtMs,notBeforeMs,status:'pending',attempts:0}`. Event kinds
`invitation`, `revision`, `review_submitted`, `reply`, `completed`.
State mutations and events commit atomically; event dispatch checks access again.

Frontend owns src/approvals, public/approvals.html, scripts/build-approvals.mjs,
and its tests. Backend workflow owns functions/approvals/domain.js, service.js,
and their tests. Parent owns HTTP/auth/media/notifications adapters, shared
functions/index.js, permissions/navigation, manifests/config/rules and integration.
Use localhost-only `?preview=1` for realistic fixtures without auth or delivery.
Preview must never activate on production hosts. Browser verification includes
desktop and phone, reviewer and creator, mixed items and stale-version behavior.
