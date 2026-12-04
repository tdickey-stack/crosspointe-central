# Central Approvals implementation contract

Status: branch implementation, not deployed. Target: `codex/central-approvals`.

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
- Guests verify their email with an expiring code and only access assigned sent
  items plus the shared brief; access ends 30 days after closure/cancellation.
- Videos are processed in the background into H.264/AAC MP4 review copies.
  Already-efficient, compatible MP4s are copied without re-encoding.
  Delete temporary sources after validated processing; delete review videos
  30 days after closure, retaining comments, decisions and nonvideo assets.
  Reopening cancels pending cleanup. Media cleanup must recheck package state.
- No deployment, live messages, migration, main merge, or cloud provisioning as
  part of this branch implementation. Local/emulator notifications are captured.

## Shared API

Same-origin `/api/approvals` accepts bearer Firebase ID tokens. Client handles
Google staff sign-in and `signInWithCustomToken` for isolated guest identities.
The server constructs actor `{uid,email,name,canCreate,isAdmin,guest}` from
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
- `sendItems`: itemIds. Processing items wait; the backend dispatches only once
  the selected version's assets are ready. A processing failure remains visible.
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

POST `/api/approvals/access` `{action:'requestCode',packageId,email}` returns a
generic success for unknown/unassigned addresses; rate limit by email/package
and IP, hash short-lived codes, cap attempts, never log codes. Verify with
`{action:'verifyCode',packageId,email,code}` returns `{customToken}`. Mint a
separate `approval-<email hash>` Firebase identity with server claims
`approvalsGuest:true,approvalsEmail:email,approvalsVerifiedAtMs`; proof lasts
seven days. Do not promote a guest into an admin.
Use session persistence for guest auth, enforce membership on every API call.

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
